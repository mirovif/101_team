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
