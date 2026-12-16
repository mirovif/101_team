import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.mjs';

const outputPath = process.argv[2];
if (!outputPath) throw new Error('Укажите путь к JSON-отчёту.');

const profiles = [
  { id: 'S01', product: 'Керамическая кружка «Иней»', audience: 'Покупатели подарков', offer: 'Объём 300 мл, ручная роспись', channel: 'telegram', margin: 850, minTexts: 1 },
  { id: 'S02', product: 'Деревянная подставка «Линия»', audience: 'Покупатели товаров для дома', offer: 'Массив ясеня, длина 30 см', channel: 'vk', margin: 940, minTexts: 1 },
  { id: 'S03', product: 'Кроссовки «Мост»', audience: 'Городские покупатели', offer: 'Размеры 38–42, примерка при получении', channel: 'yandex', margin: 1100, minTexts: 1 },
  { id: 'S04', product: 'Набор свечей «Тихий вечер»', audience: 'Покупатели интерьерных подарков', offer: 'Три свечи из соевого воска', channel: 'telegram', margin: 700, minTexts: 3 },
  { id: 'S05', product: 'Текстильный органайзер «Полка»', audience: 'Покупатели товаров для хранения', offer: 'Шесть секций, хлопковый чехол', channel: 'vk', margin: '', minTexts: 1 },
  { id: 'S06', product: 'Сумка «Север»', audience: 'Покупатели городских сумок', offer: 'Хлопковый канвас, застёжка на молнии', channel: 'vk', margin: 1200, minTexts: 1, elapsedMs: 960_000 },
];

const directory = await mkdtemp(join(tmpdir(), 'it-products-synthetic-pilot-'));
const databasePath = join(directory, 'simulation.sqlite');
const cli = fileURLToPath(new URL('../src/pilot.mjs', import.meta.url));
const runCli = (...args) => execFileSync(process.execPath, [cli, ...args], {
  env: { ...process.env, PILOT_DATA_PATH: databasePath },
  encoding: 'utf8',
}).trim();
const tokens = runCli('invite', String(profiles.length * 2), 'referral').split(/\r?\n/);
const startTime = Date.parse('2026-12-07T10:00:00+03:00');
let clock = startTime;
const server = createServer({ pilot: { databasePath, now: () => clock, faqMode: 'legacy' } });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const site = `http://127.0.0.1:${server.address().port}`;

async function post(step, token, body) {
  const response = await fetch(`${site}/api/pilot/${step}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, ...body }),
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

try {
  const page = await fetch(`${site}/pilot`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Начать 15-минутное задание/u);

  const teams = { A: [], B: [] };
  for (const token of tokens) {
    const state = await post('start', token);
    teams[state.variant].push(token);
  }
  assert.equal(teams.A.length, profiles.length);
  assert.equal(teams.B.length, profiles.length);

  const results = [];
  for (const [index, profile] of profiles.entries()) {
    clock = startTime + 120_000 + index * 10_000;
    const brief = {
      product: profile.product,
      audience: profile.audience,
      offer: profile.offer,
      goal: 'Оплаченные заказы на выбранный товар',
      channel: profile.channel,
      capacity: 3,
      launchCost: '1000',
      margin: String(profile.margin),
    };
    const a = await post('plan', teams.A[index], { brief });
    const b = await post('plan', teams.B[index], { brief });
    assert.deepEqual(a.plan, b.plan);
    assert.deepEqual(a.posts[0], b.posts[0]);
    assert.equal(a.posts.length, 1);
    assert.equal(b.posts.length, 3);

    for (const entry of [a, b]) {
      const { variant, posts, plan } = entry;
      const flags = {
        productAndFacts: posts.every(post => post.text.includes(brief.product)) && posts[0].text.includes(brief.offer),
        nonemptyDistinctTexts: new Set(posts.map(({ text }) => text.trim())).size === posts.length && posts.every(post => post.text.trim().length > 20),
        sameEconomics: plan.brief.strategyCost === 299000 &&
          (profile.margin ? plan.economics.orders === Math.ceil(3990 / profile.margin) : plan.economics.orders === null),
        usableActions: plan.actions.length <= brief.capacity && plan.actions.every(({ day, title }) => day >= 1 && day <= 14 && title),
      };
      assert(Object.values(flags).every(Boolean), JSON.stringify(flags));
      const reason = !profile.margin ? 'Нужна маржа для решения о запуске'
        : posts.length < profile.minTexts ? 'Нужно три готовых текста для трёх размещений'
        : '';
      results.push({ profile: profile.id, variant, brief, posts, flags, reason, orderThreshold: plan.economics.orders, action: plan.actions[0].id, index, scriptedElapsedMs: profile.elapsedMs ?? 300_000 + index * 20_000 });
    }
  }

  for (const result of results.sort((a, b) => a.scriptedElapsedMs - b.scriptedElapsedMs)) {
    clock = startTime + result.scriptedElapsedMs;
    const token = teams[result.variant][result.index];
    const payload = result.reason
      ? { decision: 'rejected', reason: result.reason }
      : { decision: 'approved', actionId: result.action, actionDate: '2026-12-08' };
    const decision = await post('decision', token, payload);
    const restored = await post('start', token);
    assert.deepEqual(restored, decision);
    result.decision = decision.status;
    result.within15Minutes = decision.within15Minutes;
    delete result.index;
  }

  const summary = JSON.parse(runCli('results')).groups;
  const report = {
    mode: 'synthetic_functional_replay',
    date: '2026-12-07',
    humanParticipants: 0,
    humanDurationsMeasured: false,
    summary,
    results,
  };
  await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ date: report.date, summary, syntheticScenarios: results.length }, null, 2));
} finally {
  await new Promise(resolve => server.close(resolve));
}
