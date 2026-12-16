import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createServer } from '../src/server.mjs';
import { createCampaignStore } from '../src/campaign-store.mjs';
import { buildVideoBrief, createVideoRegistry } from '../src/video-providers.mjs';

const brief = {
  product: 'Кружка из глины', audience: 'Покупатели подарков',
  price: 1800, quantity: 15, days: 10, budget: 6500, channel: 'telegram', details: 'Объём 250 мл',
};
const campaign = { brief, posts: [{ title: 'Утро с керамикой', text: 'Чай в глиняной кружке.', day: 1, channel: 'telegram' }] };
const databaseUrl = process.env.CAMPAIGN_TEST_DATABASE_URL;

async function start(t, options) {
  const server = createServer({ campaign: options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    base,
    post: (body, type = 'application/json') => fetch(base + '/api/campaign', {
      method: 'POST', headers: { 'content-type': type }, body,
    }),
    get: (id) => fetch(base + '/api/campaign?id=' + encodeURIComponent(id)),
  };
}

test('локальная главная совпадает с главной Vercel, старый пилот доступен', async t => {
  const { base } = await start(t, { store: null });
  const page = await fetch(base);
  const deployed = await readFile(new URL('../deploy/vercel/public/index.html', import.meta.url), 'utf8');
  assert.equal(await page.text(), deployed);
  assert.equal((await fetch(base + '/pilot')).status, 200);
  assert.equal((await fetch(base + '/legacy')).status, 200);
  assert.equal((await fetch(base + '/src/server.mjs')).status, 404);
});

test('выдача без базы явно указывает хранение только в браузере', async t => {
  const { post, get } = await start(t, { generate: async () => campaign, store: null });
  const response = await post(JSON.stringify(brief));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { campaign, storage: 'browser', id: null });
  assert.equal((await get('bad')).status, 404);
  assert.equal((await get('a'.repeat(32))).status, 404);
});

test('API проверяет тип запроса, размер, JSON и передает ошибки полей', async t => {
  const errors = [{ field: 'product', message: 'Введите товар.' }];
  const { base, post } = await start(t, { generate: async () => ({ errors }), store: null });
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('[]')).status, 400);
  assert.equal((await post('1'.repeat(16385))).status, 413);
  assert.equal((await post('{}', 'text/plain')).status, 415);
  const invalid = await post('{}');
  assert.equal(invalid.status, 422);
  assert.deepEqual(await invalid.json(), { errors });
  const method = await fetch(base + '/api/campaign', { method: 'DELETE' });
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('allow'), 'GET, POST');
});

test('временный сбой записи оставляет весь подготовленный результат в выдаче', async t => {
  const offline = async () => { throw new Error('test db fault'); };
  const { post, get } = await start(t, { generate: async () => campaign, store: { save: offline, find: offline } });
  const response = await post(JSON.stringify(brief));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.id, null);
  assert.equal(body.storage, 'browser');
  assert.ok(body.storageNotice);
  assert.deepEqual(body.campaign, campaign);
  assert.equal((await get('a'.repeat(32))).status, 503);
});

test('PostgreSQL сохраняет кириллицу и возвращает кампанию после закрытия пула', { skip: !databaseUrl }, async t => {
  const writer = createCampaignStore(databaseUrl);
  try {
    await writer.initialize();
    await writer.initialize();
    const { post } = await start(t, { generate: async () => campaign, store: writer });
    const created = await post(JSON.stringify(brief));
    assert.equal(created.status, 201);
    const saved = await created.json();
    assert.match(saved.id, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(saved.storage, 'postgres');
    await writer.close();

    const reader = createCampaignStore(databaseUrl);
    try {
      const { get } = await start(t, { store: reader });
      const recovered = await get(saved.id);
      assert.equal(recovered.status, 200);
      assert.deepEqual(await recovered.json(), saved);
      assert.equal((await get('x'.repeat(32))).status, 404);
    } finally { await reader.close(); }
  } finally { await writer.close(); }
});

test('из поста собирается бриф для выбранного видеоадаптера', async () => {
  const input = buildVideoBrief(campaign, 1);
  assert.deepEqual(input, { product: brief.product, audience: brief.audience, ...campaign.posts[0] });
  assert.throws(() => buildVideoBrief(campaign, 2));
  const providers = createVideoRegistry();
  await assert.rejects(providers.submit('demo', input));
  providers.register('demo', { submit: async brief => ({ jobId: brief.title }) });
  assert.throws(() => providers.register('demo', { submit: async () => 1 }));
  assert.deepEqual(await providers.submit('demo', input), { jobId: input.title });
});
