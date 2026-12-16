import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCampaign, makeDemoCampaign, normalizeCampaignBrief } from '../src/campaign.mjs';

const brief = {
  product: 'Кружка «Волна»',
  audience: 'Люди, которые выбирают подарок для друга',
  price: 1800,
  quantity: 20,
  budget: 6500,
  days: 10,
  channel: 'telegram',
  details: 'Объём 300 мл. Ручная роспись.',
};

test('бриф понимает русскую запись цены и бюджета, сохраняет нулевой бюджет, ставит десять дней по умолчанию', () => {
  const { value, errors } = normalizeCampaignBrief({
    ...brief, price: '1 800,50', budget: '0', days: undefined, quantity: '20', details: undefined,
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(value, { ...brief, price: 1800.5, budget: 0, days: 10, details: '' });
});

test('невалидный бриф возвращает ошибки с привязкой к полям до обращения к модели', async () => {
  const bad = { product: '  ', audience: [], price: 0, quantity: 2.5, budget: 7001, days: 0, channel: 'unknown', details: {} };
  const result = await generateCampaign(bad, { apiKey: 'key', fetchImpl: assert.fail });
  assert.deepEqual(result.errors.map(e => e.field).sort(), Object.keys(bad).sort());
  assert.ok(result.errors.every(e => e.message));
});

test('деморежим работает без API, отражает бриф и возвращает N различных готовых публикаций', async () => {
  for (const days of [1, 7, 10, 14]) {
    const request = { ...brief, days };
    const campaign = await generateCampaign(request, { apiKey: '', fetchImpl: assert.fail });
    assert.deepEqual(campaign, makeDemoCampaign(request));
    assert.equal(campaign.mode, 'demo');
    assert.match(campaign.notice, /шаблон/iu);
    assert.ok(campaign.strategy.includes(brief.audience));
    assert.ok(campaign.posts.some(p => p.text.includes(brief.product)));
    assert.ok(campaign.posts.some(p => p.text.includes(brief.details)));
    assert.equal(campaign.posts.length, days);
    assert.equal(new Set(campaign.posts.map(p => p.title)).size, days);
    assert.equal(new Set(campaign.posts.map(p => p.text)).size, days);
    for (const [i, post] of campaign.posts.entries()) {
      assert.equal(post.day, i + 1);
      assert.equal(post.channel, brief.channel);
      assert.ok(post.text.length >= 80);
    }
  }
});

test('бюджет можно проверить независимо от режима, включая бесплатную кампанию', async () => {
  for (const budget of [0, 0.01, 124.55, 6500, 7000]) {
    const { budgetPlan, errors } = await generateCampaign({ ...brief, budget }, { apiKey: '' });
    assert.equal(errors, undefined);
    assert.ok(budgetPlan.every(line => line.label && line.amount >= 0));
    assert.equal(budgetPlan.reduce((sum, line) => sum + Math.round(100 * line.amount), 0), Math.round(budget * 100));
  }
});

test('пример пекарни говорит о подтверждённом составе и самовывозе, подставляет цену и бережёт внутреннюю цель', () => {
  const bakery = { ...brief, product: 'Набор булочек с кардамоном', audience: 'Жители района, которые берут выпечку к завтраку', quantity: 25, price: 640, details: 'Четыре булочки в наборе. Самовывоз из пекарни.' };
  const { posts, strategy } = makeDemoCampaign(bakery);
  assert.ok(posts.every(post => /булоч|кардамон|пекарн/iu.test(post.text)));
  assert.ok(posts.some(post => post.text.includes('160') && /булоч/iu.test(post.text)));
  assert.ok(posts.every(post => !post.text.includes('25')));
  assert.match(strategy, /пекарн|завтрак/iu);
  const changed = makeDemoCampaign({ ...bakery, price: 800, details: 'Две булочки в наборе. Только доставка.' });
  assert.ok(changed.posts.every(post => !/самовывоз|четыре|160|640/iu.test(post.text)));
});

function providerResponse(data) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
}

test('сервер передаёт бриф в модель и публикует валидный ответ в порядке календаря', async () => {
  const demo = makeDemoCampaign({ ...brief, days: 2 });
  const result = await generateCampaign({ ...brief, days: 2 }, {
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      assert.match(url, /^https:\/\/polza\.ai\//);
      assert.equal(init.headers.authorization, 'Bearer test-key');
      const request = JSON.parse(init.body);
      assert.ok(request.messages.find(m => m.role === 'user').content.includes(brief.product.replaceAll('"', '\\"')));
      assert.ok(init.signal instanceof AbortSignal);
      return providerResponse({ strategy: demo.strategy, posts: [...demo.posts].reverse() });
    },
  });
  assert.equal(result.mode, 'live');
  assert.deepEqual(result.posts, demo.posts);
  assert.ok(!JSON.stringify(result).includes('test-key'));
});

test('ошибка провайдера, пропущенный день и дубли текста дают явно обозначенный полный шаблон', async () => {
  const demo = makeDemoCampaign({ ...brief, days: 2 });
  const [first, second] = demo.posts;
  for (const response of [
    () => new Response('provider-key: private', { status: 503 }),
    () => providerResponse({ strategy: demo.strategy, posts: [first] }),
    () => providerResponse({ strategy: demo.strategy, posts: [first, { ...second, text: first.text }] }),
    () => providerResponse({ strategy: demo.strategy, posts: [first, { ...second, day: 1 }] }),
  ]) {
    const result = await generateCampaign({ ...brief, days: 2 }, { apiKey: 'test', fetchImpl: response });
    assert.equal(result.mode, 'demo');
    assert.match(result.notice, /модел|нейросет/iu);
    assert.doesNotMatch(result.notice, /private|test-key/);
    assert.equal(result.posts.length, 2);
  }
});

test('выдача отбрасывает служебные поля, явную тавтологию и неподтверждённое обещание доставки', async () => {
  const demo = makeDemoCampaign({ ...brief, days: 1 });
  const [post] = demo.posts;
  for (const bad of [
    { strategy: demo.strategy + ' Расходуйте деньги по budgetPlan.', posts: [post] },
    { strategy: demo.strategy, posts: [{ ...post, text: post.text + ' Можно купить без повода и без повода ждать.' }] },
    { strategy: demo.strategy, posts: [{ ...post, text: post.text + ' Мы доставим заказ бесплатно.' }] },
  ]) {
    const result = await generateCampaign(demo.brief, { apiKey: 'key', fetchImpl: () => providerResponse(bad) });
    assert.equal(result.mode, 'demo');
  }
});
