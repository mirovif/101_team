
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createServer } from '../src/server.mjs';

const cli = fileURLToPath(new URL('../src/pilot.mjs', import.meta.url));
const initialTime = Date.parse('2026-12-07T21:02:15Z');
const brief = {
  product: 'Керамическая кружка',
  audience: 'Покупатели подарков',
  goal: 'Оплаченные заказы',
  offer: 'Ручная работа',
  channel: 'telegram',
  capacity: 2,
  strategyCost: '7900',
  launchCost: '2000',
  margin: '3000',
};

function runCli(databasePath, ...args) {
  return execFileSync(process.execPath, [cli, ...args], {
    env: { ...process.env, PILOT_DATA_PATH: databasePath },
    encoding: 'utf8',
  }).trim();
}

async function startServer(t, pilot) {
  const server = createServer({ pilot });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const base = 'http://127.0.0.1:' + server.address().port;
  return async (step, body) => {
    const response = await fetch(base + '/api/pilot/' + step, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
}

async function setup(t, count = 2) {
  const directory = await mkdtemp(join(tmpdir(), 'it-products-pilot-test-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const databasePath = join(directory, 'pilot.sqlite');
  let currentTime = initialTime;
  const config = { databasePath, now: () => currentTime };
  const request = await startServer(t, config);
  const tokens = runCli(databasePath, 'invite', String(count), 'referral').split(/\r?\n/);
  assert.equal(tokens.length, count);
  assert.equal(new Set(tokens).size, count);
  return {
    databasePath,
    request,
    tokens,
    config,
    advance: milliseconds => { currentTime = initialTime + milliseconds; },
    results: () => JSON.parse(runCli(databasePath, 'results')),
  };
}

async function startVariantB(request, tokens) {
  for (const token of tokens) {
    const started = await request('start', { token });
    assert.equal(started.status, 200);
    if (started.data.variant === 'B') return token;
  }
  assert.fail('Из двух сбалансированных приглашений ни одно не назначило B.');
}

test('неизвестный invite не создаёт пилотную сессию', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'it-products-pilot-test-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const request = await startServer(t, { databasePath: join(directory, 'pilot.sqlite') });
  const result = await request('start', { token: 'A'.repeat(43) });
  assert.equal(result.status, 404);
  assert.match(result.data.error, /приглашен/iu);
});

test('пилот сохраняет календарь и принимает выбор на последнем дне заданного срока', async t => {
  const { request, tokens } = await setup(t);
  const token = tokens[0];
  await request('start', { token });
  const ready = await request('plan', { token, brief: { ...brief, days: 15, capacity: 10 } });
  assert.equal(ready.status, 200);
  assert.equal(ready.data.plan.calendar.length, 15);
  const actionId = ready.data.plan.actions.at(-1).id;
  assert.equal(ready.data.plan.actions.at(-1).day, 15);
  const decide = actionDate => request('decision', { token, decision: 'approved', actionId, actionDate });

  assert.equal((await decide('2026-12-23')).status, 422);
  assert.equal((await decide('2026-12-22')).status, 200);
});

test('приглашения дают две случайно распределённые выдачи с одной ценой и одним базовым планом', async t => {
  const { request, tokens, results } = await setup(t);
  const unstarted = results();
  assert.equal(unstarted.invited, 2);
  assert.equal(unstarted.groups.A.started + unstarted.groups.B.started, 0);
  assert.deepEqual(unstarted.sessions, []);

  const started = await Promise.all(tokens.map(token => request('start', { token, variant: 'B' })));
  assert(started.every(response => response.status === 200));
  assert.deepEqual(started.map(response => response.data.variant).sort(), ['A', 'B']);
  assert(started.every(response =>
    response.data.status === 'started' &&
    response.data.startedAt === '2026-12-07T21:02:15.000Z' &&
    response.data.deadlineAt === '2026-12-07T21:17:15.000Z' &&
    response.data.plan === null && response.data.posts.length === 0
  ));

  const ready = await Promise.all(tokens.map(token => request('plan', { token, brief })));
  assert(ready.every(response => response.status === 200 && response.data.status === 'plan_ready'));
  const [a, b] = ready.map(response => response.data).sort((left, right) =>
    left.variant.localeCompare(right.variant)
  );
  assert.equal(a.plan.brief.strategyCost, 299000);
  assert.equal(a.plan.economics.orders, 2);
  assert.equal(a.plan.mode, 'local');
  assert.deepEqual(a.plan, b.plan);
  assert.equal(a.posts.length, 1);
  assert.equal(b.posts.length, 3);
  assert.deepEqual(a.posts[0], b.posts[0]);
  assert.equal(a.posts[0].text, a.plan.examplePost);
  assert.equal(new Set(b.posts.map(post => post.text)).size, 3);
  for (const post of [b.posts[0], b.posts[2]]) {
    assert(post.text.includes('Керамическая кружка'));
    assert.match(post.text, /личные сообщения/iu);
  }
  assert.equal(b.posts[1].role, 'needs-confirmation');
  assert.equal(b.posts[1].readiness, 'needs-confirmation');
});

test('B выдаёт подтверждённый FAQ из брифа и восстанавливает его после повторного запроса', async t => {
  const { request, tokens, config } = await setup(t);
  const token = await startVariantB(request, tokens);
  const faqQuestion = 'Поместится ли кружка под рожок кофемашины?';
  const faqAnswer = 'Высота 9 см.  Верхний диаметр 8 см.';
  const rawQuestion = ` \t${faqQuestion} \n`;
  const rawAnswer = ` \n${faqAnswer} \t`;
  const first = await request('plan', {
    token,
    brief: { ...brief, faqQuestion: rawQuestion, faqAnswer: rawAnswer },
  });

  assert.equal(first.status, 200);
  const { title, text, role, readiness } = first.data.posts[1];
  assert.equal(title, 'Ответ на вопрос');
  assert.equal(role, 'faq');
  assert.equal(readiness, 'confirmed');
  assert(text.includes(faqQuestion));
  assert(text.includes(faqAnswer));
  assert(!text.includes(rawQuestion));
  assert(!text.includes(rawAnswer));
  assert.match(text, /напишите в личные сообщения/iu);

  const resumed = await startServer(t, config);
  assert.deepEqual(await resumed('start', { token }), first);
  assert.deepEqual(await resumed('plan', {
    token,
    brief: { ...brief, faqQuestion, faqAnswer: 'Высота 7 см.' },
  }), first);
});

test('вопрос без подтверждённого ответа оставляет слот B на проверке', async t => {
  const { request, tokens } = await setup(t);
  const token = await startVariantB(request, tokens);
  const faqQuestion = 'Можно ли мыть кружку в посудомоечной машине?';
  const result = await request('plan', { token, brief: { ...brief, faqQuestion } });

  assert.equal(result.status, 200);
  const { text, role, readiness } = result.data.posts[1];
  assert.equal(role, 'needs-confirmation');
  assert.equal(readiness, 'needs-confirmation');
  assert.match(text, /подтверд|уточн/iu);
  assert.doesNotMatch(text, /можно мыть|нельзя мыть|подходит для посудомоечной/iu);
});

test('пилот отклоняет ответ без вопроса, неверные типы и слишком длинный FAQ', async t => {
  const { request, tokens } = await setup(t);
  const token = await startVariantB(request, tokens);
  const invalidFields = [
    { faqQuestion: ' \t', faqAnswer: 'Высота 9 см.' },
    { faqQuestion: 9, faqAnswer: 'Высота 9 см.' },
    { faqQuestion: 'Какая высота?', faqAnswer: ['9 см'] },
    { faqQuestion: 'в'.repeat(161), faqAnswer: 'Высота 9 см.' },
    { faqQuestion: 'Какая высота?', faqAnswer: 'о'.repeat(401) },
  ];
  for (const fields of invalidFields) {
    assert.equal((await request('plan', { token, brief: { ...brief, ...fields } })).status, 422);
  }
  assert.equal((await request('plan', { token, brief })).status, 200);
});

test('старый план B сохраняет исходные тексты после перехода на выдачу с FAQ', async t => {
  const { request, tokens, config } = await setup(t, 4);
  const legacy = await startServer(t, { ...config, faqMode: 'legacy' });
  const legacyToken = await startVariantB(legacy, tokens);
  const initial = await legacy('plan', { token: legacyToken, brief });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.posts.length, 3);
  assert.deepEqual(initial.data.posts[1], {
    title: 'Ответ на вопрос',
    text: 'Как уточнить условия заказа на товар «Керамическая кружка»? ' +
      'Напишите в личные сообщения, чтобы проверить актуальное наличие и способы получения.',
  });
  assert.deepEqual(await request('start', { token: legacyToken }), initial);

  const currentToken = await startVariantB(request, tokens.filter(token => token !== legacyToken));
  const current = await request('plan', { token: currentToken, brief });
  assert.equal(current.status, 200);
  assert.deepEqual(current.data.posts[0], initial.data.posts[0]);
  assert.deepEqual(current.data.posts[2], initial.data.posts[2]);
  assert.equal(current.data.posts[1].readiness, 'needs-confirmation');
});

test('повторные start, plan и решение после перезапуска сохраняют один факт каждого типа', async t => {
  const { request, tokens: [token], config, advance, results } = await setup(t);
  const concurrentStarts = await Promise.all(Array.from({ length: 4 }, () =>
    request('start', { token })
  ));
  const [{ data: started }] = concurrentStarts;
  assert(concurrentStarts.every(response =>
    response.status === 200 && response.data.startedAt === started.startedAt &&
    response.data.variant === started.variant
  ));

  advance(120_000);
  const firstPlan = await request('plan', { token, brief });
  assert.equal(firstPlan.status, 200);
  const resumed = await startServer(t, config);
  const repeat = await resumed('plan', { token, brief: { ...brief, product: 'Другой продукт' } });
  assert.deepEqual(repeat, firstPlan);
  assert.deepEqual(await resumed('start', { token }), firstPlan);

  advance(900_000);
  const actionId = firstPlan.data.plan.actions[0].id;
  const payload = { token, decision: 'approved', actionId, actionDate: '2026-12-08' };
  const approval = await resumed('decision', payload);
  assert.equal(approval.status, 200);
  assert.equal(approval.data.status, 'approved');
  assert.equal(approval.data.elapsedMs, 900_000);
  assert.equal(approval.data.within15Minutes, true);
  assert.deepEqual(approval.data.decision, { actionId, actionDate: '2026-12-08' });
  advance(901_000);
  assert.deepEqual(await request('decision', payload), approval);
  assert.deepEqual(await request('start', { token }), approval);
  assert.equal((await request('decision', { token, decision: 'rejected' })).status, 409);

  const report = results();
  assert.equal(report.groups[started.variant].approvedWithin15Minutes, 1);
  assert.equal(report.sessions.length, 1);
  assert.equal(report.sessions[0].source, 'referral');
  assert.deepEqual(report.sessions[0].events.map(event => event.type), ['start', 'plan_ready', 'approved']);
  assert(!JSON.stringify(report).includes(token));
  assert(!JSON.stringify(report).includes('Керамическая кружка'));
});

test('границы процесса и московского окна дат проверяются сервером', async t => {
  const { request, tokens: [token], advance, results } = await setup(t);
  assert.equal((await request('plan', { token, brief })).status, 409);
  await request('start', { token });
  assert.equal((await request('decision', { token, decision: 'rejected' })).status, 409);
  assert.equal((await request('plan', { token, brief: {} })).status, 422);
  const ready = await request('plan', { token, brief });
  assert.equal(ready.status, 200);
  const actionId = ready.data.plan.actions[0].id;

  for (const actionDate of ['2026-12-07', '2026-12-22', '2026-12-32', '']) {
    assert.equal((await request('decision', { token, decision: 'approved', actionId, actionDate })).status, 422);
  }
  assert.equal((await request('decision', {
    token, decision: 'approved', actionId: 'absent', actionDate: '2026-12-08',
  })).status, 422);

  advance(900_001);
  const approval = await request('decision', { token, decision: 'approved', actionId, actionDate: '2026-12-21' });
  assert.equal(approval.status, 200);
  assert.equal(approval.data.within15Minutes, false);
  assert.equal(results().groups[ready.data.variant].approvedWithin15Minutes, 0);
});

test('отказ фиксируется с необязательной причиной и не считается утверждением', async t => {
  const { request, tokens: [token], results } = await setup(t);
  await request('start', { token });
  await request('plan', { token, brief });
  const payload = { token, decision: 'rejected', reason: 'Не подходит тон' };
  const rejected = await request('decision', payload);
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.status, 'rejected');
  assert.equal(rejected.data.decision.reason, 'Не подходит тон');
  assert.deepEqual(await request('decision', payload), rejected);
  assert.equal(results().groups[rejected.data.variant].rejected, 1);
  assert.deepEqual(results().sessions[0].events.map(event => event.type), ['start', 'plan_ready', 'rejected']);
});
