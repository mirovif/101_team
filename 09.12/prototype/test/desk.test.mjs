import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { campaignMarkdown, videoBrief, chooseDesign, dayLabel } from '../deploy/vercel/public/desk-data.mjs';

const demoUrl = new URL('../deploy/vercel/public/sample.json', import.meta.url);
test('the first visit includes ten full editable-source publications for the bakery example', async () => {
  const demo = JSON.parse(await readFile(demoUrl, 'utf8'));
  assert.equal(demo.posts.length, 10);
  assert.equal(demo.brief.budget, 5000);
  assert.deepEqual(demo.posts.map(post => post.day), Array.from({length: 10}, (_, i) => i + 1));
  assert.ok(demo.posts.every(post => post.text.length > 65));
  assert.equal(new Set(demo.posts.map(post => post.text)).size, 10);
  const markdown = campaignMarkdown(demo);
  assert.ok(markdown.includes(demo.strategy));
  for (const post of demo.posts) assert.ok(markdown.includes(post.text));
  const brief = videoBrief(demo, 4);
  assert.ok(brief.includes(demo.posts[3].text));
  assert.ok(brief.includes(demo.brief.product));
  assert.equal(brief.includes(demo.posts[0].text), false);
});

test('every design has a stable route and invalid design uses the editorial layout', () => {
  for (const id of ['editorial','archive','studio','garden','poster']) assert.equal(chooseDesign(id), id);
  assert.equal(chooseDesign('../sample.json'), 'editorial');
  assert.deepEqual([1, 2, 5, 11, 14].map(dayLabel), ['1 день','2 дня','5 дней','11 дней','14 дней']);
});

test('expanded campaign export preserves the business context, launch actions and measurement', async () => {
  const saved = JSON.parse(await readFile(demoUrl, 'utf8'));
  const expanded = {
    ...saved,
    brief: {
      ...saved.brief, objective: 'inquiries', quantity: 12, location: 'Москва, Сокол',
      orderPath: 'Заказ на сайте https://bakery.example/order', channelState: 'new',
      customerConcern: 'Можно ли забрать утром?', resources: 'Собственные фото',
      timeMinutes: 15, capacity: 30, currentVolume: 0,
    },
    launchPlan: {
      steps: [{ title: 'Подготовить страницу', detail: 'Добавить подтверждённый способ заказа.' }],
      metric: 'Считать обращения по каждому размещению.',
      checks: ['Уточнить условия первой публикации.'],
    },
  };
  const markdown = campaignMarkdown(expanded);
  for (const value of [
    '12 обращений', expanded.brief.location, expanded.brief.orderPath,
    expanded.brief.customerConcern, expanded.launchPlan.steps[0].detail,
    expanded.launchPlan.metric, expanded.launchPlan.checks[0],
  ]) assert.ok(markdown.includes(value), value);
  const video = videoBrief(expanded, 1);
  assert.ok(video.includes(expanded.brief.location));
  assert.ok(video.includes(expanded.brief.orderPath));
  assert.ok(campaignMarkdown(saved).includes(saved.posts[0].text));
});

test('download includes planned video limits and day reports with real zeros', async () => {
  const saved = JSON.parse(await readFile(demoUrl, 'utf8'));
  const campaign = {
    ...saved,
    videoPlan: [{id:'clip-1',day:3,provider:'higgsfield',prompt:'Показать набор на столе',limitRub:80,durationSeconds:5,aspectRatio:'9:16',status:'planned'}],
    progress: [{day:1,orders:0,inquiries:3,visits:null,spend:150,note:'Спрашивали о самовывозе'}],
  };
  const markdown = campaignMarkdown(campaign);
  for (const text of ['Higgsfield','Показать набор на столе','80','Спрашивали о самовывозе','Заказы — 0','Визиты — не указано']) {
    assert.ok(markdown.includes(text), text);
  }
});
