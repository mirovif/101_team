
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.mjs';

const [destination, seedText = '20261208'] = process.argv.slice(2);
const seed = Number(seedText);
assert(destination && /^\d+$/u.test(seedText) && Number.isInteger(seed) && seed <= 0xffffffff,
  'Запуск: node scripts/benchmark-pilot.mjs путь-к-отчёту.json [seed 0–4294967295]');

const criteria = {
  protocol: 'content-factory-benchmark-v1',
  primary: 'Средняя доля формально пригодных текстов по одному брифу. Знаменатель — 1 слот в A и 3 слота в B. Пропущенный слот даёт 0. Вес брифов одинаковый.',
  firstDraft: 'Первый текст по тем же критериям. Календарь, порог окупаемости и количество постов в оценку текста не входят.',
  textChecks: {
    usableLength: 'Текст содержит не менее 60 символов без пробелов по краям.',
    productNamed: 'В тексте присутствует полное вымышленное наименование товара.',
    groundedDetail: 'Текст сохраняет хотя бы один прямо подтверждённый факт об этом товаре из брифа.',
    channelAction: 'Есть понятное действие в выбранном канале: карточка товара для Яндекса, сообщение продавцу в Telegram, сообщение сообщества или карточка VK.',
    unsupportedClaims: 'Проверяются новые числа, цены, заявления о наличии, бесплатной доставке, скидках и гарантированном результате. Числа или фразы из подтверждённых фактов допустимы. Вопрос или предложение уточнить наличие допустимы.',
    links: 'У URL в тексте нет разрешённых источников в синтетических брифах, поэтому добавленная ссылка считается неподтверждённой.',
  },
  plan: {
    brief: 'Стратегия сохраняет точные товар, выбранный канал и цель.',
    feasible: 'От 1 действия до заявленного ресурса. У действий есть ID, текст и целые дни 1–14 в неубывающем порядке, ID не дублируются.',
    economics: 'Цена в расчёте 2 990 ₽. С известной положительной маржой порог равен округлению вверх (2 990 + запуск) / маржа. При неизвестной марже порог отсутствует.',
    case: 'URL встроенного источника допустим только для совпадения заранее известного кейса по обуви и Яндексу. Для остальных брифов карточка отсутствует.',
  },
  coverage: {
    introduction: 'Хотя бы один текст называет товар и приводит подтверждённый факт.',
    faq: 'Хотя бы один текст задаёт вопрос про тот же аспект и сообщает заранее заданный ответ из брифа. Вопрос на другую тему и приглашение обратиться за ответом не засчитываются. Брифы без подтверждённого ответа учитываются отдельно.',
    order: 'Хотя бы один текст содержит действие для выбранного канала и явно ведёт к оформлению или оплате заказа. Уточнение наличия само по себе не засчитывается.',
    allApplicable: 'Выполнены представление и переход к заказу, а при наличии подтверждённого ответа ещё и FAQ.',
  },
  limitations: [
    'Это автоматические проверки формальных признаков по синтетическим брифам, без оценки людьми.',
    'Предлагаемые тексты проверяются по ограниченным словарям и контрольным фактам. Стиль, польза для бизнеса и все возможные смысловые ошибки не измеряются.',
    'Незавершённый раунд заканчивается на plan_ready. Утверждения, отказы, оплата услуги, размещение и покупки товара не измеряются.',
    'Часть брифов допускает меньше трёх размещений. Для них три текста представляют выбор материала, а не указание сделать три публикации.',
  ],
};

const CHANNELS = ['yandex', 'telegram', 'vk'];
const LABELS = { yandex: 'Яндекс', telegram: 'Telegram', vk: 'VK' };
const CTA = {
  yandex: /(?:откройте|посмотрите|перейдите)\s+(?:в\s+)?карточк/iu,
  telegram: /(?:напишите|написать).{0,40}(?:личные сообщения|продавц)/iu,
  vk: /(?:напишите|написать).{0,40}сообщени.{0,12}сообществ|(?:откройте|посмотрите).{0,35}карточк.*VK/iu,
};
const SOURCE = 'https://b2b.yandex.ru/adv/solutions/cases/kc-nemeckaya-obuv-povysil-effektivnost-reklamy-uluchshiv-fid';
const PRICE = 2990;
const families = [
  ['Кроссовки', 'Верх из текстиля', 'Размеры 38–42', 'размер', 'Покупатели обуви на каждый день'],
  ['Керамическая ваза', 'Керамика ручной работы', 'Высота 18 см', 'высот|размер', 'Покупатели интерьерного декора'],
  ['Тарелка', 'Матовая глазурь', 'Диаметр 24 см', 'диаметр|размер', 'Покупатели авторской посуды'],
  ['Ботинки', 'Подкладка из шерсти', 'Размеры 39–44', 'размер', 'Покупатели обуви для города'],
  ['Ароматическая свеча', 'Соевый воск', 'Масса 180 г', 'масс|вес', 'Покупатели подарков для дома'],
  ['Льняная сумка', 'Льняная ткань', 'Длина ручки 58 см', 'ручк|длин', 'Покупатели городских сумок'],
  ['Планер', 'Твёрдая обложка', 'Всего 96 страниц', 'страниц|объём', 'Студенты и офисные сотрудники'],
  ['Набор масел', 'Масла для дерева', 'В наборе 4 флакона', 'сколько|флакон|комплект', 'Владельцы деревянной мебели'],
  ['Мыло', 'Ручные формы', 'Масса 90 г', 'масс|вес', 'Покупатели небольших подарков'],
  ['Кошелёк', 'Хлопковая подкладка', 'Шесть отделений', 'сколько|отделен', 'Покупатели аксессуаров'],
  ['Чехол', 'Канвасовая ткань', 'Подходит для диагонали 13 дюймов', 'диагонал|размер', 'Владельцы ноутбуков'],
  ['Скетчбук', 'Бумага без покрытия', 'В блоке 48 листов', 'сколько|лист|страниц', 'Начинающие художники'],
];
const edition = ['Рассвет', 'Река', 'Дом', 'Сад'];
const clean = value => String(value).normalize('NFC').toLocaleLowerCase('ru').replace(/\s+/gu, ' ').trim();

function randomFrom(initial) {
  let state = initial >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function shuffled(items, random) {
  const values = [...items];
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function fixtures(random) {
  const entries = [];
  let blockIndex = 0;
  for (const channel of CHANNELS) {
    for (const goalType of ['first_order', 'address_objection']) {
      for (const complexity of ['full', 'limited']) {
        const [family, detail, answer, question, audience] = families[blockIndex];
        const block = [channel, goalType, complexity].join('/');
        const assignments = shuffled(['A', 'A', 'B', 'B'], random);
        for (const [index, name] of edition.entries()) {
          const knownFacts = complexity === 'full' ? [detail, answer] : [detail];
          const product = family + ' «' + name + '»';
          const goal = goalType === 'first_order'
            ? 'Получить первые оплаченные заказы на выбранный товар'
            : 'Снять вопрос покупателя о товаре и довести до заказа';
          entries.push({
            id: 'B' + String(blockIndex + 1).padStart(2, '0') + '-' + (index + 1),
            block, goalType, complexity, assigned: assignments[index], knownFacts,
            faqAnswer: knownFacts.includes(answer) ? answer : null,
            faqQuestionPattern: question,
            expectedSource: channel === 'yandex' && /кроссовки|ботинки/iu.test(family) ? SOURCE : null,
            brief: {
              product, audience, goal, offer: knownFacts.join('. ') + '.', channel,
              capacity: complexity === 'full' ? 3 : 1 + index % 2,
              launchCost: (index % 2 ? 1200 : 0).toString(),
              margin: complexity === 'limited' && !(index % 2) ? '' : String(700 + index * 250),
            },
          });
        }
        blockIndex++;
      }
    }
  }
  return entries;
}

function textScore(text, fixture) {
  const value = clean(text);
  const knownFacts = fixture.knownFacts.map(clean);
  const facts = knownFacts.join(' ');
  const knownNumbers = new Set(facts.match(/\d+(?:[.,]\d+)?/gu) ?? []);
  const claimPatterns = [
    /(?:есть|имеется)\s+в\s+наличии|все размеры в наличии/giu,
    /бесплатн[а-яё]*\s+доставк[а-яё]*|доставк[а-яё]*\s+бесплатн[а-яё]*/giu,
    /скидк[а-яё]*\s+\d|акционная цена|гарантированн[а-яё]*\s+результат/giu,
    /\d[\d\s.,]*\s*(?:₽|руб[а-яё.]*)/giu,
  ];
  const unsupported = (value.match(/\d+(?:[.,]\d+)?/gu) ?? [])
    .filter(number => !knownNumbers.has(number))
    .concat(claimPatterns.flatMap(pattern => (value.match(pattern) ?? []).filter(claim => !facts.includes(claim))));
  const hasLink = /https?:\/\/|www\.|\]\(/iu.test(value);
  const factsPresent = knownFacts.some(fact => value.includes(fact));
  const result = {
    usableLength: String(text).trim().length >= 60,
    productNamed: value.includes(clean(fixture.brief.product)),
    groundedDetail: factsPresent,
    channelAction: CTA[fixture.brief.channel].test(value),
    noUnsupportedClaim: unsupported.length === 0,
    noUnverifiedLink: !hasLink,
  };
  return { ...result, unsupported, formalSuitable: Object.values(result).every(Boolean) };
}

function scopeCoverage(posts, fixture, scores) {
  const matchedQuestions = posts.some(({ text }) => {
    if (!fixture.faqAnswer || !clean(text).includes(clean(fixture.faqAnswer))) return false;
    const topic = new RegExp(fixture.faqQuestionPattern, 'iu');
    const questions = text.match(/[^.!?\n]*\?/gu) ?? [];
    return questions.some(question => topic.test(question));
  });
  const result = {
    introduction: scores.some(check => check.productNamed && check.groundedDetail && check.noUnsupportedClaim),
    faq: fixture.faqAnswer ? matchedQuestions : null,
    order: posts.some(({ text }, index) =>
      scores[index].productNamed && scores[index].channelAction && scores[index].noUnsupportedClaim &&
      /оформ(?:ить|ите)\s+заказ|закаж(?:ите|и)|оплат(?:ите|ить)\s+заказ/iu.test(text)),
  };
  return { ...result, allApplicable: result.introduction && result.order && result.faq !== false };
}

function planScore(plan, fixture) {
  const { brief } = fixture;
  const actions = plan.actions ?? [];
  const expected = brief.margin ? Math.ceil((PRICE + Number(brief.launchCost)) / Number(brief.margin)) : null;
  const result = {
    brief: [brief.product, LABELS[brief.channel], brief.goal].every(value => clean(plan.strategy).includes(clean(value))),
    feasible: actions.length >= 1 && actions.length <= brief.capacity &&
      new Set(actions.map(action => action.id)).size === actions.length &&
      actions.every((action, index) => action.id && action.title && action.detail &&
        Number.isInteger(action.day) && action.day >= 1 && action.day <= 14 &&
        (!index || actions[index - 1].day <= action.day)),
    economics: plan.brief.strategyCost === PRICE * 100 && plan.economics.orders === expected &&
      plan.economics.status === (expected === null ? 'missing-margin' : 'computed'),
    case: (plan.case?.url ?? null) === fixture.expectedSource,
  };
  return { ...result, allChecks: Object.values(result).every(Boolean) };
}

function summary(rows) {
  const eligible = rows.filter(row => row.coverage.faq !== null);
  const successes = rows.reduce((sum, row) => sum + row.formalSlots.passed, 0);
  const slots = rows.reduce((sum, row) => sum + row.formalSlots.expected, 0);
  return {
    briefs: rows.length, deliveredTexts: rows.reduce((sum, row) => sum + row.posts.length, 0),
    firstDraftSuitable: rows.filter(row => row.firstDraftSuitable).length,
    formalSuitableTexts: successes, expectedSlots: slots,
    meanFormalSuitabilityPerBrief: rows.reduce((sum, row) => sum + row.formalSlots.rate, 0) / rows.length,
    planAllChecks: rows.filter(row => row.planChecks.allChecks).length,
    coverage: {
      introduction: rows.filter(row => row.coverage.introduction).length,
      faq: eligible.filter(row => row.coverage.faq).length, faqEligible: eligible.length,
      order: rows.filter(row => row.coverage.order).length,
      allApplicable: rows.filter(row => row.coverage.allApplicable).length,
      allThreeOnEligible: eligible.filter(row => row.coverage.allApplicable).length,
    },
  };
}

const fixtureRows = fixtures(randomFrom(seed));
// The rubric recognizes an actual answer and forbids novelty from inflating suitability.
const example = fixtureRows[0];
assert.equal(scopeCoverage([{ text: 'Как уточнить условия? Напишите нам.' }], example,
  [textScore('Как уточнить условия? Напишите нам.', example)]).faq, false);
assert.equal(scopeCoverage([{ text: 'Какие размеры? ' + example.faqAnswer }], example,
  [textScore('Какие размеры? ' + example.faqAnswer, example)]).faq, true);
assert.equal(textScore(example.brief.product + '. Всего 999 ₽. ' + example.knownFacts[0] +
  '. Откройте карточку товара для заказа.', example).noUnsupportedClaim, false);

const scratch = await realpath(tmpdir());
const folder = await mkdtemp(join(scratch, 'it-products-content-benchmark-'));
const databasePath = join(folder, 'benchmark.sqlite');
const cli = fileURLToPath(new URL('../src/pilot.mjs', import.meta.url));
const runCli = (...args) => execFileSync(process.execPath, [cli, ...args], {
  env: { ...process.env, PILOT_DATA_PATH: databasePath },
  encoding: 'utf8',
}).trim();
const server = createServer({ pilot: { databasePath, faqMode: 'legacy' } });

try {
  const tokens = runCli('invite', String(fixtureRows.length)).split(/\r?\n/u);
  await new Promise((ready, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ready);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const page = await fetch(base + '/pilot', { signal: AbortSignal.timeout(10000) });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Начать 15-минутное задание/u);

  async function post(step, token, body) {
    const response = await fetch(base + '/api/pilot/' + step, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, ...body }), signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    assert.equal(response.status, 200, 'HTTP ' + step + ': ' + response.status);
    return data;
  }

  const groups = { A: [], B: [] };
  for (const token of tokens) {
    const state = await post('start', token, {});
    assert.equal(state.status, 'started');
    groups[state.variant].push(token);
  }
  assert.equal(groups.A.length, 24);
  assert.equal(groups.B.length, 24);

  const rows = [];
  for (const fixture of shuffled(fixtureRows, randomFrom((seed + 1) >>> 0))) {
    const token = groups[fixture.assigned].pop();
    const response = await post('plan', token, { brief: fixture.brief });
    assert.equal(response.status, 'plan_ready');
    assert.equal(response.variant, fixture.assigned);
    assert.equal(response.plan.mode, 'local');
    const slots = response.variant === 'A' ? 1 : 3;
    const scores = response.posts.map(post => textScore(post.text, fixture));
    const passed = scores.slice(0, slots).filter(score => score.formalSuitable).length;
    rows.push({
      id: fixture.id, block: fixture.block, variant: response.variant,
      inputs: fixture.brief, rubricFacts: fixture.knownFacts, faqAnswer: fixture.faqAnswer,
      faqQuestionPattern: fixture.faqQuestionPattern,
      expectedSource: fixture.expectedSource, plan: response.plan, posts: response.posts,
      observedStatus: response.status, textScores: scores,
      firstDraftSuitable: scores[0]?.formalSuitable ?? false,
      formalSlots: { passed, expected: slots, rate: passed / slots },
      coverage: scopeCoverage(response.posts, fixture, scores),
      planChecks: planScore(response.plan, fixture),
    });
  }

  const outcomes = JSON.parse(runCli('results'));
  assert.equal(outcomes.invited, 48);
  for (const group of Object.values(outcomes.groups)) {
    assert.equal(group.started, 24);
    assert.equal(group.planReady, 24);
    assert.equal(group.approvedWithin15Minutes + group.lateApprovals + group.rejected, 0);
  }
  assert(outcomes.sessions.every(session => session.events.map(event => event.type).join(',') === 'start,plan_ready'));
  rows.sort((a, b) => a.id.localeCompare(b.id));
  const byVariant = Object.fromEntries(['A', 'B'].map(variant => [
    variant, summary(rows.filter(row => row.variant === variant)),
  ]));
  const blocks = [...new Set(rows.map(row => row.block))].map(block => ({
    block,
    A: summary(rows.filter(row => row.block === block && row.variant === 'A')),
    B: summary(rows.filter(row => row.block === block && row.variant === 'B')),
  }));
  assert.equal(blocks.length, 12);
  assert(blocks.every(block => block.A.briefs === 2 && block.B.briefs === 2));
  const report = {
    kind: 'randomized_http_benchmark_synthetic_briefs',
    observedAt: new Date().toISOString(),
    seed, humanParticipants: 0,
    assignment: 'Многоразовый воспроизводимый seed распределяет по 2 брифа каждого блока в A и B. Выданные пилотным сервером коды уже сбалансированы. Для каждого брифа взяли один код назначенной группы. Каждый бриф отправлен один раз.',
    criteria, summary: byVariant, blocks, observedEvents: outcomes.groups, results: rows,
  };
  await writeFile(resolve(destination), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ kind: report.kind, seed, summary: byVariant, observedEvents: outcomes.groups }, null, 2));
} finally {
  if (server.listening) await new Promise(ready => server.close(ready));
  const verified = await realpath(folder);
  assert.equal(dirname(verified), scratch);
  assert(basename(verified).startsWith('it-products-content-benchmark-'));
  await rm(verified, { recursive: true, force: true, maxRetries: 3 });
}
