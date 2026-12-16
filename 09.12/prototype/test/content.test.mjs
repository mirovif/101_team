import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { generateContentPost } from '../src/content.mjs';
import { createContentHandler } from '../src/content-api.mjs';
import { createHiggsfieldProvider } from '../src/higgsfield.mjs';

const brief = {
  product: 'Кружка ручной росписи', audience: 'Покупатели подарков',
  price: 1800, quantity: 15, days: 10, budget: 6500, channel: 'telegram',
  details: 'Объём 250 мл.', orderPath: 'Заказ на https://shop.example/order',
};
const post = { day: 2, title: 'Подарок к встрече', text: 'Кружка ручной росписи объёмом 250 мл стоит 1800 рублей. Посмотрите на детали росписи и уточните условия заказа на нашем сайте.', channel: 'telegram' };

test('a failed video can release its unused budget reservation', async t => {
  const store=memoryStore({brief,posts:[post],videoPlan:[{id:'failed-clip',day:2,limitRub:80,status:'failed'}]});
  const api=await serverFor(t,{store});
  const response=await api.post({action:'remove-video',id:'a'.repeat(32),revision:0,videoId:'failed-clip'});
  assert.equal(response.status,200);
  assert.equal((await response.json()).campaign.videoPlan.length,0);
});

function memoryStore(campaign = { brief, posts: [post] }) {
  let saved = structuredClone(campaign);
  return {
    find: async id => id === 'a'.repeat(32) ? structuredClone(saved) : null,
    async mutate(id, revision, update) {
      if (id !== 'a'.repeat(32)) throw Object.assign(new Error(), { code: 'not-found' });
      if ((saved.revision ?? 0) !== revision) throw Object.assign(new Error(), { code: 'conflict' });
      saved = { ...update(structuredClone(saved)), revision: revision + 1 };
      return structuredClone(saved);
    },
  };
}
async function serverFor(t, options) {
  const handler = createContentHandler(options);
  const server = createServer((request, response) => handler(request, response));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/content';
  return {
    get: () => fetch(url),
    post: body => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  };
}

test('single-post generation uses actual brief and instruction, fallback preserves the original copy', async () => {
  const fallback = await generateContentPost({ brief, post, instruction: 'Сделай короче' }, { apiKey: '' });
  assert.equal(fallback.mode, 'demo');
  assert.equal(fallback.post.day, post.day);
  assert.equal(fallback.post.text, '☕ ' + post.text);
  let sent;
  const result = await generateContentPost({ brief, post, instruction: 'Сделай короче' }, {
    apiKey: 'secret',
    fetchImpl: async (url, init) => {
      sent = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ title: 'Детали подарка', text: post.text }) } }] });
    },
  });
  assert.equal(result.mode, 'live');
  assert.equal(result.post.day, 2);
  assert.ok(sent.messages[1].content.includes('Сделай короче'));
  assert.ok(sent.messages[1].content.includes(brief.orderPath));
  assert.ok(!JSON.stringify(result).includes('secret'));
});

test('video config stays unconfigured without credentials and never calls the provider', async t => {
  const provider = createHiggsfieldProvider({ credentials: '', fetchImpl: assert.fail });
  assert.equal(provider.configuration().configured, false);
  await assert.rejects(provider.submit({ prompt: 'A product shot', limitRub: 100 }, { idempotencyKey: 'one' }));
  const { get, post: send } = await serverFor(t, { store: memoryStore(), videoProvider: provider });
  const config = await (await get()).json();
  assert.equal(config.video.provider, 'higgsfield');
  assert.equal(config.video.configured, false);
  const response = await send({ action: 'generate-video', id: 'a'.repeat(32), revision: 0, videoId: 'v' });
  assert.equal(response.status, 503);
});

test('plan video reserves budget, replaces the same day and rejects excessive cost or stale revision', async t => {
  const store = memoryStore({ brief: { ...brief, budget: 500 }, posts: [post], progress: [{ day: 1, spend: 300 }] });
  const { post: send } = await serverFor(t, { store });
  const request = { action: 'plan-video', id: 'a'.repeat(32), revision: 0, day: 2, prompt: 'Крупный план кружки', limitRub: 100, durationSeconds: 5, aspectRatio: '9:16' };
  const response = await send(request);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.campaign.videoPlan.length, 1);
  assert.equal(saved.campaign.videoPlan[0].status, 'planned');
  assert.equal(saved.campaign.revision, 1);
  assert.equal((await send(request)).status, 409);
  assert.equal((await send({ ...request, revision: 1, limitRub: 201 })).status, 422);
  const replaced = await (await send({ ...request, revision: 1, limitRub: 150 })).json();
  assert.equal(replaced.campaign.videoPlan.length, 1);
  assert.equal(replaced.campaign.videoPlan[0].limitRub, 150);
  const removed = await send({ action: 'remove-video', id: request.id, revision: 2, videoId: replaced.campaign.videoPlan[0].id });
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).campaign.videoPlan, []);
});

test('saving an edited post preserves its day and other campaign data', async t => {
  const { post: send } = await serverFor(t, { store: memoryStore() });
  const changed = { ...post, title: 'Новый ракурс', text: post.text + ' Можно посмотреть на роспись поближе.' };
  const response = await send({ action: 'save-post', id: 'a'.repeat(32), revision: 0, post: changed });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.campaign.brief, brief);
  assert.equal(body.campaign.posts[0].title, changed.title);
  assert.equal(body.campaign.revision, 1);
});

test('unsupported input types, missing JSON and absent days are rejected before mutations', async t => {
  const { post: send } = await serverFor(t, { store: memoryStore() });
  const request = { action: 'plan-video', id: 'a'.repeat(32), revision: 0, day: 2, prompt: 'Крупный план кружки', limitRub: 100, durationSeconds: 5, aspectRatio: '9:16' };
  assert.equal((await send({ ...request, day: true })).status, 422);
  assert.equal((await send({ ...request, limitRub: true })).status, 422);
  assert.equal((await send({ ...request, day: 3 })).status, 422);
  assert.equal((await send({ ...request, prompt: 'а'.repeat(4001) })).status, 422);
  assert.equal((await send({ action: 'save-post', id: request.id, revision: 0, post: { ...post, text: '' } })).status, 422);
});

test('a submitted video cannot be sent twice, polling merges status with concurrent progress changes', async t => {
  let submitCount = 0;
  const store = memoryStore({
    brief, posts: [post], videoPlan: [{ id: 'video-one', day: 2, prompt: 'Крупный план кружки', limitRub: 100, aspectRatio: '9:16', status: 'planned' }],
  });
  const videoProvider = {
    configuration: () => ({ provider: 'higgsfield', configured: true, estimatedCostRub: 20 }),
    async submit() {
      submitCount++;
      const current = await store.find('a'.repeat(32));
      await store.mutate('a'.repeat(32), current.revision, saved => ({ ...saved, progress: [{ day: 1, orders: 2, spend: 10 }] }));
      return { requestId: 'provider-request', statusUrl: 'https://api.higgsfield.ai/requests/provider-request/status', status: 'submitted' };
    },
    poll: async () => ({ status: 'completed', outputUrl: 'https://cdn.example/video.mp4' }),
  };
  const { post: send } = await serverFor(t, { store, videoProvider });
  const request = { action: 'generate-video', id: 'a'.repeat(32), revision: 0, videoId: 'video-one' };
  const accepted = await send(request);
  assert.equal(accepted.status, 200);
  const saved = await accepted.json();
  assert.equal(saved.campaign.videoPlan[0].status, 'submitted');
  assert.equal(saved.campaign.progress[0].orders, 2);
  assert.equal(submitCount, 1);
  assert.equal((await send({ ...request, revision: saved.campaign.revision })).status, 409);
  assert.equal(submitCount, 1);
  const finished = await send({ action: 'poll-video', id: request.id, videoId: 'video-one' });
  assert.equal(finished.status, 200);
  assert.equal((await finished.json()).campaign.videoPlan[0].status, 'completed');
});

test('ambiguous provider failure retains the budget reservation and blocks another paid submission', async t => {
  const videoProvider = {
    configuration: () => ({ configured: true, estimatedCostRub: 20 }),
    submit: async () => { throw new Error('test network timeout'); },
  };
  const { post: send } = await serverFor(t, {
    store: memoryStore({ brief, posts: [post], videoPlan: [{ id: 'video-one', day: 2, prompt: 'Крупный план кружки', limitRub: 100, aspectRatio: '9:16', status: 'planned' }] }),
    videoProvider,
  });
  const request = { action: 'generate-video', id: 'a'.repeat(32), revision: 0, videoId: 'video-one' };
  const response = await send(request);
  assert.equal(response.status, 202);
  const body = await response.json();
  assert.equal(body.campaign.videoPlan[0].status, 'uncertain');
  assert.equal(body.campaign.videoPlan[0].limitRub, 100);
  assert.equal((await send({ ...request, revision: body.campaign.revision })).status, 409);
});

test('Higgsfield uses documented fixed-cost 480P request, safe status URL and idempotency key', async () => {
  const calls = [];
  const provider = createHiggsfieldProvider({
    credentials: 'id:secret', usdRub: 100,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return Response.json({ request_id: 'request-1', status: 'queued', status_url: 'https://api.higgsfield.ai/requests/request-1/status' });
    },
  });
  const config = provider.configuration();
  assert.equal(config.configured, true);
  assert.equal(config.estimatedUsd, 0.2);
  assert.equal(config.estimatedCostRub, 20);
  await assert.rejects(provider.submit({ prompt: 'Product close up', limitRub: 19, aspectRatio: '9:16' }, { idempotencyKey: 'one' }));
  assert.equal(calls.length, 0);
  const result = await provider.submit({ prompt: 'Product close up', limitRub: 30, aspectRatio: '9:16' }, { idempotencyKey: 'one' });
  assert.equal(result.requestId, 'request-1');
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/minimax/h3-highspeed/text-to-video');
  assert.equal(calls[0].init.headers.authorization, 'Key id:secret');
  assert.equal(calls[0].init.headers['idempotency-key'], 'one');
  assert.deepEqual(JSON.parse(calls[0].init.body), { prompt: 'Product close up', duration: 5, resolution: '480P', aspect_ratio: '9:16', aigc_watermark: false });
  await assert.rejects(provider.poll('https://attacker.example/status'));
  assert.equal(calls.length, 1);
});
