import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCampaign, normalizeCampaignBrief } from '../src/campaign.mjs';

const brief = {
  product: 'Кружка «Волна»', audience: 'Покупатели подарков',
  price: 1800, quantity: 20, budget: 6500, days: 10, channel: 'telegram',
  details: 'Объём 300 мл. Ручная роспись.',
};
const context = {
  location: 'Казань, район Азино', orderPath: 'Заказ на https://shop.example/order',
  channelState: 'new', objective: 'inquiries', customerConcern: 'Можно ли забрать вечером',
  resources: 'Есть 6 фото товара', timeMinutes: 15, currentVolume: 0, capacity: 10,
};

test('дополнительные ответы нормализуются, неизвестные числа остаются null, старый бриф не получает новых ключей', () => {
  assert.deepEqual(normalizeCampaignBrief(brief).value, brief);
  const { value, errors } = normalizeCampaignBrief({
    ...brief, ...context, location: '  Казань  ', timeMinutes: '', currentVolume: '0', capacity: null,
  });
  assert.deepEqual(errors, []);
  assert.equal(value.location, 'Казань');
  assert.equal(value.timeMinutes, null);
  assert.equal(value.currentVolume, 0);
  assert.equal(value.capacity, null);
});

test('границы и типы дополнительных ответов проверяются до обращения к модели', async () => {
  const invalid = {
    location: 'x'.repeat(301), orderPath: [], channelState: 'maybe', objective: 'followers',
    customerConcern: {}, resources: 5, timeMinutes: 4, currentVolume: -1, capacity: 0,
  };
  const result = await generateCampaign({ ...brief, ...invalid }, { apiKey: 'key', fetchImpl: assert.fail });
  assert.deepEqual(result.errors.map(item => item.field).sort(), Object.keys(invalid).sort());
  const tooMany = normalizeCampaignBrief({ ...brief, capacity: 10, objective: 'orders' });
  assert.ok(tooMany.errors.some(item => item.field === 'quantity'));
  assert.deepEqual(normalizeCampaignBrief({ ...brief, capacity: 10, objective: 'inquiries' }).errors, []);
});

test('стратегия использует географию, путь заказа, реальные ресурсы и время без подмены обращений продажами', async () => {
  const campaign = await generateCampaign({ ...brief, ...context }, { apiKey: '' });
  const content = JSON.stringify(campaign.launchPlan) + campaign.strategy;
  for (const value of [context.location, context.orderPath, context.resources, context.customerConcern]) assert.ok(content.includes(value));
  assert.match(content, /15 минут/);
  assert.match(campaign.launchPlan.metric, /обращен/);
  assert.match(campaign.launchPlan.metric, /0/);
  assert.ok(campaign.posts.some(post => post.text.includes(context.orderPath)));
  assert.ok(campaign.posts.every(post => !post.text.includes('Напишите нам в Telegram')));
  assert.ok(campaign.launchPlan.steps.length >= 3);
  assert.ok(campaign.launchPlan.checks.every(check => typeof check === 'string'));
});

test('новая и неизвестная площадка сначала требуют найти аудиторию, деньги остаются в резерве', async () => {
  for (const channelState of ['new', 'unknown', undefined]) {
    const request = { ...brief, ...context, channelState };
    if (channelState === undefined) delete request.channelState;
    const campaign = await generateCampaign(request, { apiKey: '' });
    assert.equal(campaign.budgetPlan.length, 1);
    assert.equal(campaign.budgetPlan[0].amount, brief.budget);
    assert.match(campaign.budgetPlan[0].label, /резерв/iu);
    assert.match(JSON.stringify(campaign.launchPlan), /найти|выбрать|проверить|площадк/iu);
  }
  const existing = await generateCampaign({ ...brief, ...context, channelState: 'existing' }, { apiKey: '' });
  assert.equal(existing.budgetPlan.length, 2);
  assert.notDeepEqual(existing.budgetPlan.map(item => item.amount), [2600, 3900]);
  assert.equal(existing.budgetPlan.reduce((total, item) => total + Math.round(item.amount * 100), 0), 650000);
});

test('модель получает все ответы, этапы запуска и выбранную метрику', async () => {
  const input = { ...brief, ...context, days: 1 };
  const demo = await generateCampaign(input, { apiKey: '' });
  const campaign = await generateCampaign(input, {
    apiKey: 'test',
    fetchImpl: async (url, init) => {
      const request = JSON.parse(init.body);
      const payload = JSON.parse(request.messages[1].content);
      const text = JSON.stringify(payload);
      for (const value of [context.location, context.orderPath, context.resources, context.customerConcern]) assert.ok(text.includes(value));
      assert.ok(text.includes(demo.launchPlan.metric));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ strategy: demo.strategy, posts: demo.posts }) } }] });
    },
  });
  assert.equal(campaign.mode, 'live');
});

test('подтвержденная ссылка заказа разрешена, выдуманная ссылка отклоняется', async () => {
  const input = { ...brief, ...context, days: 1 };
  const demo = await generateCampaign(input, { apiKey: '' });
  for (const allowed of [true, false]) {
    const post = { ...demo.posts[0], text: demo.posts[0].text + '\n' + (allowed ? 'https://shop.example/order' : 'https://fake.example/order') };
    const campaign = await generateCampaign(input, {
      apiKey: 'test',
      fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({ strategy: demo.strategy, posts: [post] }) } }] }),
    });
    assert.equal(campaign.mode, allowed ? 'live' : 'demo');
  }
});

test('способ заказа подтверждает получение товара, а неизвестные ответы остаются проверками', async () => {
  const input = { ...brief, days: 1, orderPath: 'Заказ на сайте с доставкой курьером', objective: 'visits' };
  const demo = await generateCampaign(input, { apiKey: '' });
  const result = await generateCampaign(input, {
    apiKey: 'key',
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: JSON.stringify({
        strategy: demo.strategy,
        posts: [{ ...demo.posts[0], text: demo.posts[0].text + '\nПредусмотрена доставка курьером.' }],
      }) } }],
    }),
  });
  assert.equal(result.mode, 'live');
  assert.match(result.launchPlan.metric, /визит/);
  assert.ok(result.launchPlan.checks.some(check => /географ/iu.test(check)));
  assert.ok(result.launchPlan.checks.some(check => /исходн/iu.test(check)));
  assert.equal(normalizeCampaignBrief({ ...brief, location: null }).errors[0].field, 'location');
});

test('призыв и единица цели соответствуют заказам, обращениям и визитам', async () => {
  for (const [objective, quantity, target, label] of [
    ['orders', 1, '1 заказ.', 'Как заказать'],
    ['orders', 2, '2 заказа.', 'Как заказать'],
    ['orders', 25, '25 заказов.', 'Как заказать'],
    ['inquiries', 11, '11 обращений.', 'Связаться'],
    ['visits', 21, '21 визит.', 'Как нас найти'],
  ]) {
    const campaign = await generateCampaign({
      ...brief, objective, quantity, orderPath: 'Через сайт', timeMinutes: 15,
    }, { apiKey: '' });
    assert.ok(campaign.launchPlan.metric.includes(target));
    assert.ok(campaign.posts[0].text.includes(label + ' — Через сайт'));
    assert.doesNotMatch(JSON.stringify(campaign.launchPlan), /одной короткой сессией/iu);
  }
});

test('при нулевом бюджете план предлагает бесплатный повтор и учёт результатов', async () => {
  for (const channelState of ['existing', 'new', 'unknown']) {
    const campaign = await generateCampaign({ ...brief, budget: 0, channelState }, { apiKey: '' });
    const plan = JSON.stringify(campaign.launchPlan);
    assert.doesNotMatch(plan, /платн\p{L}* размещени|резерв/iu);
    assert.match(plan, /бесплатн/iu);
    assert.match(plan, /источник/iu);
  }
});

test('описание отсутствующих материалов не выдаётся за наличие готовых материалов', async () => {
  const campaign = await generateCampaign({
    ...brief, resources: 'Пока нет материалов',
  }, { apiKey: '' });
  const preparation = campaign.launchPlan.steps[2].detail;
  assert.ok(preparation.includes('Материалы по вашему описанию — Пока нет материалов'));
  assert.doesNotMatch(preparation, /Начните с доступных материалов/iu);
  assert.match(preparation, /недостающее подготовьте/iu);
});

test('публикации для визитов по адресу зовут познакомиться с продуктом без просьбы написать или оформить заказ', async () => {
  const campaign = await generateCampaign({
    ...brief, product: 'Набор булочек с кардамоном', price: 640, days: 14,
    details: 'Четыре булочки в наборе. Самовывоз из пекарни.',
    objective: 'visits', orderPath: 'Казань, улица Пушкина, 10',
  }, { apiKey: '' });
  assert.equal(campaign.posts.length, 14);
  assert.equal(new Set(campaign.posts.map(post => post.text)).size, 14);
  for (const post of campaign.posts) {
    assert.ok(post.text.includes(campaign.brief.orderPath));
    assert.doesNotMatch(post.text, /напиш|напишите|писать|оформ\p{L}* заказ|закаж|заказать|свяжит/iu);
    assert.ok(post.text.length >= 80);
  }
});

test('публикации для обращений приглашают задать вопрос через указанный путь и сохраняют все темы', async () => {
  const campaign = await generateCampaign({
    ...brief, days: 14, objective: 'inquiries', orderPath: 'Форма вопроса на https://shop.example/ask',
  }, { apiKey: '' });
  assert.equal(campaign.posts.length, 14);
  assert.equal(new Set(campaign.posts.map(post => post.title)).size, 14);
  for (const post of campaign.posts) {
    assert.ok(post.text.includes(campaign.brief.orderPath));
    assert.match(post.text, /вопрос|уточн|обсуд|интерес|узна/iu);
    assert.doesNotMatch(post.text, /оформ\p{L}* заказ|закаж|заказать|как заказать/iu);
    assert.ok(post.text.length >= 80);
  }
});
