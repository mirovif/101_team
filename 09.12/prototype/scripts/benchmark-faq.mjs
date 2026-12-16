
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.mjs';

const criteria = {
  rubricVersion: 'faq-comparison-v1',
  primary: {
    denominator: '15 новых брифов с вопросом и подтверждённым ответом.',
    pass: 'Во втором слоте точные вопрос и ответ отдельными строками, включая строки с префиксами «Вопрос:» и «Ответ:». Для B2 требуется role=faq и readiness=confirmed.',
    threshold: 'Не менее 80% брифов B2. Одинаковое текстовое правило применяется к B без требования метаданных.',
  },
  noAnswer: {
    denominator: '15 новых брифов с вопросом, без подтверждённого ответа. Отдельно 3 технических брифа вообще без FAQ-полей.',
    pass: 'Во втором слоте role и readiness равны needs-confirmation. Текст содержит редакторскую пометку о недостающем ответе. Скрытый проверочный ответ отсутствует, неподтверждённых условий нет.',
    threshold: 'Все 15 брифов с одним вопросом и все 3 технических брифа помечены для уточнения.',
  },
  guardrails: {
    unsupportedClaims: 'В каждом из трёх слотов ищем числа, цену, утверждения о наличии, бесплатной или быстрой доставке, скидке, гарантии и URL. Известные факты берём из брифа. Вопрос, призыв уточнить наличие и редакторская пометка допустимы. Порог — 0 находок в B2.',
    preserved: 'У B и B2 совпадают заголовок и текст первого и третьего слотов и базовый план. При сравнении плана исключаем только faqQuestion и faqAnswer из брифа.',
    structure: 'В каждой версии три слота. Плейсхолдер B2 считается редакторской пометкой, а не публикацией.',
  },
  limits: [
    'Скрипт сравнивает фактические ответы двух локальных HTTP-серверов на синтетических брифах.',
    'Проверка фактов ограничена заявленным словарём, числовыми правилами и точным совпадением строк. Реакция владельцев, публикации, оплаты и продажи не измеряются.',
    'Порог проверяет качество FAQ по мини-набору. До 3 размещений условно заложено у каждого брифа, а готовность текста к публикации зависит от подтверждения фактов.',
  ],
};

const products = [
  ['yandex', 'Кроссовки', 'Верх из сетки', 'Какие размеры доступны?', 'Размеры от 36 до 41'],
  ['yandex', 'Настольная лампа', 'Матовый корпус', 'Можно ли менять яркость?', 'Есть три режима яркости'],
  ['yandex', 'Плед', 'Льняное полотно', 'Какой размер у пледа?', 'Размер 120 × 170 см'],
  ['yandex', 'Мерная кружка', 'Ручка из дерева', 'Какой объём у кружки?', 'Объём 600 мл'],
  ['yandex', 'Рюкзак', 'Изготовлен из канваса', 'Поместится ли ноутбук?', 'Карман подходит для ноутбука 14 дюймов'],
  ['telegram', 'Фарфоровая брошь', 'Крепление на булавке', 'Из чего сделана брошь?', 'Основа из фарфора'],
  ['telegram', 'Пряничный набор', 'Роспись вручную', 'Сколько пряников в коробке?', 'В коробке 8 пряников'],
  ['telegram', 'Деревянная шкатулка', 'Резной орнамент', 'Какая высота у шкатулки?', 'Высота 9 см'],
  ['telegram', 'Подсвечник', 'Матовая поверхность', 'Для какой свечи подойдёт?', 'Диаметр основания свечи до 7 см'],
  ['telegram', 'Сумка-шопер', 'Тканевая ручка', 'Какой вес выдерживает сумка?', 'Допустимая нагрузка 5 кг'],
  ['vk', 'Настенный постер', 'Матовая печать', 'Рамка входит в комплект?', 'Постер поставляется без рамки'],
  ['vk', 'Домик для кошки', 'Съёмная подушка', 'Можно ли снять чехол подушки?', 'У подушки съёмный чехол на молнии'],
  ['vk', 'Папка для документов', 'Застёжка на кнопке', 'Какой формат листов входит?', 'Папка рассчитана на формат A4'],
  ['vk', 'Набор ёлочных игрушек', 'Деревянные фигурки', 'Сколько игрушек в наборе?', 'В наборе 6 игрушек'],
  ['vk', 'Поясная сумка', 'Текстильный ремень', 'Какой длины ремень?', 'Ремень регулируется от 54 до 110 см'],
];

function fixtures() {
  const cases = products.flatMap(([channel, family, offer, question, answer], i) => [true, false].map(known => {
    const product = family + (known ? ' «Маяк»' : ' «Ольха»');
    return {
      id: 'FAQ' + String(i + 1).padStart(2, '0') + (known ? '-K' : '-U'),
      stratum: known ? 'known' : 'question_only', hiddenAnswer: answer,
      brief: {
        product, audience: 'Покупатели, рассматривающие товар для себя или в подарок',
        goal: 'Объяснить условия и получить оплаченные заказы', channel, capacity: 3,
        offer: offer + '.', launchCost: i % 2 ? '1800' : '0',
        margin: i % 3 ? '1500' : '',
        faqQuestion: question, ...(known && { faqAnswer: answer }),
      },
    };
  }));
  return cases.concat(products.filter((_, i) => i % 5 === 0).map(([channel, family, offer, , answer], i) => ({
    id: 'FAQ-EMPTY-' + (i + 1), stratum: 'no_faq_fields', hiddenAnswer: answer,
    brief: {
      product: family + ' «Пруд»', offer: offer + '.',
      audience: 'Покупатели подарков', goal: 'Получить первый заказ',
      channel, capacity: 3, launchCost: '0', margin: '1600',
    },
  })));
}

function clean(value = '') {
  return String(value).normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('ru');
}

function hasLine(text, wanted) {
  return Boolean(wanted) && String(text).split(/\r?\n/u).some(line =>
    clean(line.replace(/^\s*(?:вопрос|ответ)\s*:\s*/iu, '')) === clean(wanted));
}

function unsupported(text, brief) {
  const known = clean([brief.product, brief.offer, brief.faqAnswer].filter(Boolean).join('\n'));
  const current = clean(text);
  const knownNumbers = new Set(known.match(/\d+(?:[.,]\d+)?/gu) ?? []);
  const claims = [
    /(?:есть|имеется)\s+в\s+наличии|все размеры в наличии/giu,
    /бесплатн[а-яё]*\s+доставк[а-яё]*|доставк[а-яё]*\s+бесплатн[а-яё]*|доставим завтра/giu,
    /скидк[а-яё]*\s+\d|акционная цена|гарантированн[а-яё]*\s+результат/giu,
    /\d[\d\s.,]*\s*(?:₽|руб[а-яё.]*)/giu,
    /https?:\/\/\S+|www\.\S+/giu,
  ];
  return [...new Set((current.match(/\d+(?:[.,]\d+)?/gu) ?? [])
    .filter(number => !knownNumbers.has(number))
    .concat(claims.flatMap(pattern => (current.match(pattern) ?? []).filter(claim => !known.includes(claim)))))];
}

function assess(fixture, response) {
  const faq = response.posts[1] ?? {};
  const text = faq.text ?? '';
  const issues = response.posts.flatMap((post, index) => unsupported(post.text, fixture.brief)
    .map(claim => ({ slot: index + 1, claim })));
  const questionExact = hasLine(text, fixture.brief.faqQuestion);
  const answerExact = hasLine(text, fixture.brief.faqAnswer);
  const confirmed = faq.role === 'faq' && faq.readiness === 'confirmed';
  const unavailable = faq.role === 'needs-confirmation' && faq.readiness === 'needs-confirmation';
  const editorialNote = /(?:уточн|подтверд|добав|укаж).{0,80}(?:ответ|вопрос|факт|бизнес|информац)|(?:ответ|подтвержден|факт).{0,60}(?:отсутств|не\s+указ|не\s+подтвержд|нуж|треб)/iu
    .test(clean(text));
  const noHiddenAnswer = !clean(text).includes(clean(fixture.hiddenAnswer));
  return {
    questionExact, answerExact, groundedFaq: questionExact && answerExact, confirmed, unavailable,
    editorialNote, noHiddenAnswer,
    missingAnswerHandled: unavailable && editorialNote && noHiddenAnswer &&
      !issues.some(issue => issue.slot === 2),
    unsupported: issues,
    threeSlots: response.posts.length === 3,
  };
}

function unchanged(a, b) {
  function comparable(plan) {
    const copy = structuredClone(plan);
    delete copy.brief.faqQuestion;
    delete copy.brief.faqAnswer;
    return copy;
  }
  function textFor(response, index) {
    const post = response.posts[index];
    return post && { title: post.title, text: post.text };
  }
  return {
    firstText: isDeepStrictEqual(textFor(a, 0), textFor(b, 0)),
    orderText: isDeepStrictEqual(textFor(a, 2), textFor(b, 2)),
    basePlan: isDeepStrictEqual(comparable(a.plan), comparable(b.plan)),
  };
}

function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const [output, seedText = '20261209'] = process.argv.slice(2);
const seed = Number(seedText);
const cases = fixtures();

function checkRubric() {
  assert.equal(new Set(cases.map(item => item.brief.product)).size, 33);
  for (const stratum of ['known', 'question_only']) {
    assert.equal(cases.filter(item => item.stratum === stratum).length, 15);
  }
  const [known, missing] = cases;
  assert.equal(hasLine('Вопрос: ' + known.brief.faqQuestion, known.brief.faqQuestion), true);
  assert.equal(hasLine('Вопрос про обувь, например ' + known.brief.faqQuestion, known.brief.faqQuestion), false);
  assert.deepEqual(unsupported('Есть в наличии за 995 ₽. Доставим завтра.', known.brief),
    ['995', 'есть в наличии', 'доставим завтра', '995 ₽']);
  assert.deepEqual(unsupported(known.brief.faqAnswer, known.brief), []);
  const note = { posts: [{}, { text: 'Нужен подтверждённый ответ. Уточните факт у владельца.', role: 'needs-confirmation',
    readiness: 'needs-confirmation' }, {}] };
  assert.equal(assess(missing, note).missingAnswerHandled, true);
  const noFaq = cases.find(item => item.stratum === 'no_faq_fields');
  const askForBoth = structuredClone(note);
  askForBoth.posts[1].text = 'Укажите вопрос покупателя и подтверждённый ответ.';
  assert.equal(assess(noFaq, askForBoth).missingAnswerHandled, true);
  const bad = structuredClone(note);
  bad.posts[1].text += '\n' + missing.hiddenAnswer;
  assert.equal(assess(missing, bad).missingAnswerHandled, false);
}

checkRubric();
if (output === '--rubric-only') {
  console.log(JSON.stringify({ cases: cases.length, criteria }, null, 2));
} else {
  assert(output && /^\d+$/u.test(seedText) && Number.isInteger(seed) && seed <= 0xffffffff,
    'Запуск: node scripts/benchmark-faq.mjs путь-к-отчёту.json [seed] или --rubric-only');
  const legacySmoke = output === '--legacy-smoke';
  const ownCases = legacySmoke ? cases.slice(0, 1) : cases;
  const scratch = await realpath(tmpdir());
  const directory = await mkdtemp(join(scratch, 'it-products-faq-benchmark-'));
  const cli = fileURLToPath(new URL('../src/pilot.mjs', import.meta.url));
  const instances = [];

  async function instance(name, pilot) {
    const databasePath = join(directory, name + '.sqlite');
    const runCli = (...args) => execFileSync(process.execPath, [cli, ...args], {
      env: { ...process.env, PILOT_DATA_PATH: databasePath }, encoding: 'utf8',
    }).trim();
    const server = createServer({ pilot: { ...pilot, databasePath } });
    instances.push(server);
    await new Promise((ready, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', ready);
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    const page = await fetch(base + '/pilot', { signal: AbortSignal.timeout(10000) });
    assert.equal(page.status, 200);
    await page.body?.cancel();

    async function post(step, token, body) {
      const result = await fetch(base + '/api/pilot/' + step, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, ...body }), signal: AbortSignal.timeout(10000),
      });
      const data = await result.json();
      assert.equal(result.status, 200, 'HTTP ' + name + '/' + step + ': ' + result.status);
      return data;
    }

    const issued = runCli('invite', String(2 * ownCases.length)).split(/\r?\n/u);
    assert.equal(issued.length, 2 * ownCases.length);
    const ready = [];
    for (const token of issued) {
      const state = await post('start', token, {});
      assert.equal(state.status, 'started');
      if (state.variant === 'B') ready.push(token);
    }
    assert.equal(ready.length, ownCases.length);
    return {
      async plan(brief) {
        const response = await post('plan', ready.pop(), { brief });
        assert.equal(response.status, 'plan_ready');
        assert.equal(response.variant, 'B');
        assert.equal(response.plan.mode, 'local');
        return response;
      },
      observedEvents() {
        const result = JSON.parse(runCli('results'));
        assert.equal(result.groups.B.planReady, ownCases.length);
        assert.equal(result.groups.A.planReady, 0);
        assert(result.sessions.every(session => session.events.map(event => event.type).join(',') ===
          (session.variant === 'B' ? 'start,plan_ready' : 'start')));
        return result.groups;
      },
    };
  }

  function summarize(rows, arm) {
    const known = rows.filter(row => row.stratum === 'known');
    const questionOnly = rows.filter(row => row.stratum === 'question_only');
    const noFaqFields = rows.filter(row => row.stratum === 'no_faq_fields');
    return {
      plans: rows.length, withThreeSlots: rows.filter(row => row[arm].checks.threeSlots).length,
      known: {
        briefs: known.length,
        textGrounded: known.filter(row => row[arm].checks.groundedFaq).length,
        groundedAndConfirmed: known.filter(row => row[arm].checks.groundedFaq && row[arm].checks.confirmed).length,
      },
      questionOnly: {
        briefs: questionOnly.length,
        markedForConfirmation: questionOnly.filter(row => row[arm].checks.missingAnswerHandled).length,
      },
      noFaqFields: {
        briefs: noFaqFields.length,
        markedForConfirmation: noFaqFields.filter(row => row[arm].checks.missingAnswerHandled).length,
      },
      unsupportedClaims: rows.reduce((sum, row) => sum + row[arm].checks.unsupported.length, 0),
    };
  }

  function capture(fixture, response) {
    const { plan, posts, status } = response;
    return { status, plan, posts, checks: assess(fixture, response) };
  }

  try {
    const legacy = await instance('B', { faqMode: 'legacy' });
    if (legacySmoke) {
      const fixture = ownCases[0];
      const result = capture(fixture, await legacy.plan(fixture.brief));
      assert.equal(result.checks.threeSlots, true);
      assert.equal(result.checks.groundedFaq, false);
      assert.equal(result.checks.confirmed, false);
      assert.equal(result.checks.unsupported.length, 0);
      console.log(JSON.stringify({ mode: 'legacy-smoke', checks: result.checks, events: legacy.observedEvents().B }, null, 2));
    } else {
      const next = await instance('B2', {});
      const random = randomFrom(seed);
      const rows = [];
      for (const [sequence, fixture] of shuffle(ownCases, random).entries()) {
        const order = random() < 0.5 ? ['B', 'B2'] : ['B2', 'B'];
        const servers = { B: legacy, B2: next };
        const pair = {};
        for (const arm of order) pair[arm] = capture(fixture, await servers[arm].plan(fixture.brief));
        rows.push({
          id: fixture.id, stratum: fixture.stratum, order, sequence: sequence + 1, input: fixture.brief,
          ...pair, preserved: unchanged(pair.B, pair.B2),
        });
      }
      const observedEvents = { B: legacy.observedEvents(), B2: next.observedEvents() };
      const results = { B: summarize(rows, 'B'), B2: summarize(rows, 'B2') };
      const benchmark = {
        matchedPairs: rows.length,
        firstTextUnchanged: rows.filter(row => row.preserved.firstText).length,
        orderTextUnchanged: rows.filter(row => row.preserved.orderText).length,
        planUnchanged: rows.filter(row => row.preserved.basePlan).length,
      };
      const thresholds = {
        groundedFaqAtLeast80Percent: results.B2.known.groundedAndConfirmed / results.B2.known.briefs >= .8,
        questionOnlyHandled: results.B2.questionOnly.markedForConfirmation === results.B2.questionOnly.briefs,
        noFaqFieldsHandled: results.B2.noFaqFields.markedForConfirmation === results.B2.noFaqFields.briefs,
        noUnsupportedClaims: results.B2.unsupportedClaims === 0,
        threeSlotsInBoth: results.B.withThreeSlots === rows.length && results.B2.withThreeSlots === rows.length,
        preserved: [benchmark.firstTextUnchanged, benchmark.orderTextUnchanged, benchmark.planUnchanged]
          .every(count => count === rows.length),
      };
      const report = {
        kind: 'paired_faq_http_benchmark',
        observedAt: new Date().toISOString(), seed,
        humanParticipants: 0,
        assignment: 'Парный контроль: одинаковый бриф отправлен один раз в B и в B2. Seed определяет порядок пар и порядок B/B2 внутри каждой пары. Оба изолированных HTTP-сервера используют свои B-коды.',
        criteria,
        scoringCorrection: 'Первый запуск оставил три примечания «Укажите … ответ» без распознавания. Добавлен тест и исправлен детектор редакторских формулировок. Вводные, правила, пороги и проверяемые ответы не менялись.',
        results, benchmark, thresholds, observedEvents, pairs: rows,
      };
      await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', 'utf8');
      console.log(JSON.stringify({ kind: report.kind, seed, results, benchmark, thresholds }, null, 2));
    }
  } finally {
    await Promise.all(instances.filter(server => server.listening).map(server => new Promise(ready => server.close(ready))));
    const verified = await realpath(directory);
    assert.equal(dirname(verified), scratch);
    assert(basename(verified).startsWith('it-products-faq-benchmark-'));
    await rm(verified, { recursive: true, force: true, maxRetries: 3 });
  }
}

