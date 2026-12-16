import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPlan } from '../src/strategy.mjs';

function rawBrief(overrides = {}) {
  return {
    product: 'Кроссовки',
    audience: 'Покупатели',
    goal: 'Заказы',
    channel: 'yandex',
    capacity: 2,
    strategyCost: '50 000',
    launchCost: '0',
    margin: '2 500',
    ...overrides,
  };
}

function planText(plan) {
  return [
    plan.strategy,
    plan.examplePost,
    plan.tracking,
    ...plan.actions.flatMap(({ title, detail }) => [title, detail]),
  ].join('\n');
}

test('buildPlan без модели собирает локальный план по точным данным брифа', async () => {
  const brief = rawBrief({
    product: 'Кроссовки для бега',
    audience: 'Бегуны 25–40 лет',
    goal: 'Заказы с сайта',
    offer: 'Самовывоз у метро и примерка перед покупкой',
    channel: 'yandex',
    capacity: 2,
    strategyCost: '7900',
    launchCost: '12500',
    margin: '2400',
  });

  const plan = await buildPlan(brief);

  assert.equal(plan.mode, 'local');
  assert.equal(plan.actions[0].day, 1);
  assert.equal(plan.economics.orders, 9);

  const text = planText(plan);
  assert.ok(
    text.includes(brief.audience),
    `в плане должна быть точная аудитория «${brief.audience}»`,
  );
  assert.ok(
    text.includes(brief.goal),
    `в плане должна быть точная цель «${brief.goal}»`,
  );

  assert.ok(plan.examplePost.includes(brief.product));
  assert.ok(plan.examplePost.includes(brief.offer));
  assert.ok(
    !/(?:демонстрацион|условн|заглушк|шаблон|укажите|проверьте|добавьте)/iu.test(
      plan.examplePost,
    ),
    `пример публикации не должен содержать заглушек: ${plan.examplePost}`,
  );
});

test('buildPlan различает один товар в VK и Telegram и соблюдает capacity', async () => {
  const product = 'Кроссовки для бега';
  const vk = await buildPlan(rawBrief({ product, channel: 'vk', capacity: 2 }));
  const telegram = await buildPlan(
    rawBrief({ product, channel: 'telegram', capacity: 1 }),
  );

  for (const [channel, plan, capacity] of [
    ['vk', vk, 2],
    ['telegram', telegram, 1],
  ]) {
    assert.equal(plan.mode, 'local', `план для ${channel} должен быть локальным`);
    assert.ok(plan.actions.length > 0, `в плане для ${channel} нет действий`);
    assert.ok(
      plan.actions.length <= capacity,
      `действий ${plan.actions.length} больше capacity ${capacity} для ${channel}`,
    );
  }

  assert.notDeepEqual(
    vk.actions,
    telegram.actions,
    'действия для одного товара в VK и Telegram должны различаться',
  );
  assert.notEqual(
    vk.tracking,
    telegram.tracking,
    'учёт по одному товару в VK и Telegram должен различаться',
  );
});

test('календарь на 15 дней содержит 10 публикаций и задачи на оставшиеся дни', async () => {
  const plan = await buildPlan(rawBrief({ channel: 'telegram', days: '15', capacity: 10 }));

  assert.equal(plan.brief.days, 15);
  assert.equal(plan.actions.length, 10);
  assert.deepEqual(plan.calendar.map(entry => entry.day), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.deepEqual(
    plan.calendar.filter(entry => entry.kind === 'publication').map(entry => entry.id),
    plan.actions.map(action => action.id),
  );
  assert.equal(plan.calendar.filter(entry => entry.kind === 'work').length, 5);
  assert.equal(new Set(plan.calendar.map(entry => entry.id)).size, 15);
  assert.equal(new Set(plan.calendar.map(entry => entry.title)).size, 15);
  assert.equal(plan.actions[0].day, 1);
  assert.equal(plan.actions.at(-1).day, 15);
});

test('диапазон календаря и число доступных размещений проверяются независимо', async () => {
  const short = await buildPlan(rawBrief({ days: 1, capacity: 1 }));
  const full = await buildPlan(rawBrief({ days: 30, capacity: 30 }));
  const overbooked = await buildPlan(rawBrief({ days: 15, capacity: 16 }));
  const tooLong = await buildPlan(rawBrief({ days: 31, capacity: 3 }));

  assert.deepEqual(short.calendar.map(action => action.day), [1]);
  assert.equal(full.actions.length, 30);
  assert.equal(new Set(full.actions.map(action => action.title)).size, 30);
  assert.ok(overbooked.errors.some(error => error.field === 'capacity'));
  assert.ok(tooLong.errors.some(error => error.field === 'days'));
});
