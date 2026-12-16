import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { makeDemoCampaign } from '../src/campaign.mjs';
import { normalizeProgressEntry, recordProgress, summarizeProgress, optimizeCampaign } from '../src/progress.mjs';
import { createProgressHandler } from '../src/progress-api.mjs';
import { createCampaignStore } from '../src/campaign-store.mjs';

const brief = {
  product: 'Кружка из глины', audience: 'Покупатели подарков', price: 1800,
  quantity: 15, days: 10, budget: 6500, channel: 'telegram', details: 'Объём 250 мл',
  objective: 'orders', orderPath: 'Заказать на сайте https://shop.example/order',
};
const makeCampaign = () => makeDemoCampaign(brief);
const campaignId = 'a'.repeat(32);

test('optimization preserves an already published future post and calendar order', async () => {
  const campaign=recordProgress(makeCampaign(),{day:1,orders:0,inquiries:2,visits:null,spend:0,note:''});
  campaign.telegramPublications=[{day:5,status:'sent',messageId:123}];
  const original=structuredClone(campaign.posts[4]);
  const result=await optimizeCampaign(campaign,{generate:async input=>({...makeDemoCampaign(input),mode:'live'})});
  assert.deepEqual(result.posts.find(post=>post.day===5),original);
  assert.deepEqual(result.posts.map(post=>post.day),Array.from({length:10},(_,i)=>i+1));
});

test('daily report distinguishes unknown and zero, accepts actual overspend, and rejects malformed values', () => {
  const { entry, errors } = normalizeProgressEntry({ day: '2', orders: '0', inquiries: '', visits: null, spend: '7 001,25', note: 'Ответил на вопросы' }, makeCampaign());
  assert.deepEqual(errors, []);
  assert.deepEqual(entry, { day: 2, orders: 0, inquiries: null, visits: null, spend: 7001.25, note: 'Ответил на вопросы' });
  const invalid = normalizeProgressEntry({ day: 11, orders: true, inquiries: -1, spend: 'Infinity' }, makeCampaign());
  assert.deepEqual(invalid.errors.map(error => error.field), ['day', 'orders', 'inquiries', 'spend']);
  assert.ok(normalizeProgressEntry({ day: 1 }, makeCampaign()).errors.length);
});

test('recording the same day replaces it and sums known spending once with video reservations', () => {
  let campaign = { ...makeCampaign(), videoPlan: [{ limitRub: 500 }] };
  const entry = normalizeProgressEntry({ day: 1, orders: 2, inquiries: 5, spend: 300 }, campaign).entry;
  campaign = recordProgress(campaign, entry);
  campaign = recordProgress(campaign, { ...entry, orders: 3, spend: 400 });
  campaign = recordProgress(campaign, { day: 3, orders: null, inquiries: 0, visits: null, spend: null, note: 'Данных пока нет' });
  const summary = summarizeProgress(campaign);
  assert.equal(campaign.progress.length, 2);
  assert.equal(summary.totals.orders, 3);
  assert.equal(summary.knownCounts.orders, 1);
  assert.equal(summary.unknownSpendDays, 1);
  assert.equal(summary.spent, 400);
  assert.equal(summary.videoReserved, 500);
  assert.equal(summary.remaining, 5600);
  assert.equal(summary.lastDay, 3);
  assert.equal(summary.reportedDays, 2);
  assert.equal(summarizeProgress(recordProgress(campaign, { ...entry, spend: 7000 })).remaining, 0);
});

test('optimization preserves elapsed posts and original objective and passes facts explicitly to the model', async () => {
  const campaign = recordProgress(makeCampaign(), normalizeProgressEntry({ day: 3, orders: 0, inquiries: 7, spend: 500, note: 'Не нашли кнопку заказа' }, makeCampaign()).entry);
  let supplied;
  const optimized = await optimizeCampaign(campaign, { generate: async (input, options) => {
    supplied = { input, options };
    const generated = makeDemoCampaign(input);
    return { ...generated, mode: 'live', strategy: 'Исправьте путь заказа по фактическим обращениям и проверьте его с телефона.' };
  } });
  assert.deepEqual(optimized.brief, campaign.brief);
  assert.deepEqual(optimized.posts.slice(0, 3), campaign.posts.slice(0, 3));
  assert.equal(optimized.posts.length, 10);
  assert.deepEqual(optimized.posts.map(post => post.day), Array.from({ length: 10 }, (_, i) => i + 1));
  assert.equal(optimized.optimization.mode, 'live');
  assert.equal(optimized.optimization.throughDay, 3);
  assert.deepEqual(optimized.optimization.updatedDays, [4,5,6,7,8,9,10]);
  assert.equal(supplied.input.days, 7);
  assert.equal(supplied.input.budget, 6000);
  assert.equal(supplied.options.feedback.totals.inquiries, 7);
  assert.equal(supplied.options.feedback.dailyReports[0].note, 'Не нашли кнопку заказа');
  assert.match(optimized.optimization.summary, /путь|заказ/iu);
});

test('provider failure produces a truthful rules-based change and zero budget stays free', async () => {
  const base = { ...makeCampaign(), brief: { ...brief, budget: 0 } };
  const campaign = recordProgress(base, normalizeProgressEntry({ day: 2, orders: 0, inquiries: 0, spend: 0 }, base).entry);
  const optimized = await optimizeCampaign(campaign, { generate: async () => { throw new Error('offline'); } });
  assert.equal(optimized.optimization.mode, 'rules');
  assert.match(optimized.optimization.notice, /правил|шаблон/iu);
  assert.deepEqual(optimized.posts.slice(0, 2), campaign.posts.slice(0, 2));
  assert.notDeepEqual(optimized.posts[2], campaign.posts[2]);
  assert.equal(optimized.progressSummary.remaining, 0);
  assert.doesNotMatch(optimized.launchPlan.steps.map(step => step.detail).join(' '), /платн\p{L}* размещени/iu);
});

test('completed campaign gets an outcome summary and no new generation', async () => {
  const campaign = recordProgress(makeCampaign(), normalizeProgressEntry({ day: 10, orders: 4, spend: 100 }, makeCampaign()).entry);
  const optimized = await optimizeCampaign(campaign, { generate: assert.fail });
  assert.deepEqual(optimized.posts, campaign.posts);
  assert.deepEqual(optimized.brief, campaign.brief);
  assert.deepEqual(optimized.optimization.updatedDays, []);
  assert.equal(optimized.optimization.mode, 'complete');
  assert.match(optimized.optimization.summary, /итог|заверш/iu);
  assert.equal(optimized.budgetPlan.reduce((sum, item) => sum + item.amount, 0), 6400);
  assert.doesNotMatch(optimized.launchPlan.steps.map(step => step.title).join(' '), /первое размещение/iu);
});

test('optimization follows the chosen metric when visits or inquiries are the goal', async () => {
  const base = { ...makeCampaign(), brief: { ...brief, objective: 'visits' } };
  const campaign = recordProgress(base, normalizeProgressEntry({ day: 2, orders: 0, inquiries: 4, visits: 3 }, base).entry);
  const optimized = await optimizeCampaign(campaign, { generate: async () => { throw new Error('offline'); } });
  assert.match(optimized.optimization.summary, /визит/iu);
  assert.doesNotMatch(optimized.optimization.summary, /оплаченные заказы пока/iu);
});

function memoryStore(initial = makeCampaign()) {
  let saved = structuredClone(initial);
  return {
    async find(id) { return id === campaignId ? structuredClone(saved) : null; },
    async mutate(id, revision, update) {
      if (id !== campaignId) throw Object.assign(new Error(), { code: 'not-found' });
      if ((saved.revision ?? 0) !== revision) throw Object.assign(new Error(), { code: 'conflict' });
      saved = { ...update(structuredClone(saved)), revision: (saved.revision ?? 0) + 1 };
      return structuredClone(saved);
    },
  };
}
async function withApi(t, options) {
  const handle = createProgressHandler(options);
  const server = http.createServer(handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (input, action = '') => fetch('http://127.0.0.1:' + server.address().port + '/api/progress' + action, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
}
test('progress API validates, persists, replaces a day, detects stale revisions and needs storage', async t => {
  const post = await withApi(t, { store: memoryStore() });
  assert.equal((await post({ id: campaignId, revision: 0, day: 0, orders: 2 })).status, 422);
  assert.equal((await post({ id: campaignId, day: 1, orders: 2 })).status, 422);
  const first = await post({ id: campaignId, revision: 0, day: 1, orders: 2 });
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.equal(result.campaign.revision, 1);
  assert.equal(result.campaign.progress[0].orders, 2);
  assert.equal((await post({ id: campaignId, revision: 0, day: 1, orders: 5 })).status, 409);
  const corrected = await post({ id: campaignId, revision: 1, day: 1, orders: 5 });
  assert.equal((await corrected.json()).campaign.progress.length, 1);
  const offline = await withApi(t, { store: null });
  assert.equal((await offline({ id: campaignId, revision: 0, day: 1, orders: 1 })).status, 503);
});

test('concurrent report arriving during model generation prevents stale optimization from overwriting it', async t => {
  const store = memoryStore(recordProgress(makeCampaign(), normalizeProgressEntry({ day: 1, orders: 1 }, makeCampaign()).entry));
  const post = await withApi(t, { store, generate: async input => {
    await store.mutate(campaignId, 0, current => recordProgress(current, { day: 2, orders: 4, inquiries: null, visits: null, spend: 10, note: '' }));
    return { ...makeDemoCampaign(input), mode: 'live' };
  } });
  const response = await post({ id: campaignId, revision: 0 }, '?action=optimize');
  assert.equal(response.status, 409);
  assert.equal((await store.find(campaignId)).progress.length, 2);
});

test('PostgreSQL mutate is atomic and stale requests preserve the winning version', { skip: !process.env.CAMPAIGN_TEST_DATABASE_URL }, async () => {
  const store = createCampaignStore(process.env.CAMPAIGN_TEST_DATABASE_URL);
  try {
    await store.initialize();
    const id = await store.save(makeCampaign());
    const updates = await Promise.allSettled([
      store.mutate(id, 0, current => recordProgress(current, { day: 1, orders: 1, inquiries: null, visits: null, spend: 50, note: '' })),
      store.mutate(id, 0, current => recordProgress(current, { day: 2, orders: 2, inquiries: null, visits: null, spend: 70, note: '' })),
    ]);
    assert.equal(updates.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(updates.find(item => item.status === 'rejected').reason.code, 'conflict');
    const saved = await store.find(id);
    assert.equal(saved.revision, 1);
    assert.equal(saved.progress.length, 1);
    await assert.rejects(store.mutate(id, 1, () => { throw new Error('rollback'); }));
    assert.equal((await store.find(id)).revision, 1);
  } finally { await store.close(); }
});
