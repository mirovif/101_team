import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeBrief } from '../src/domain.mjs';
import { selectCase } from '../src/cases.mjs';
import { buildPlan } from '../src/strategy.mjs';
import { createModelGenerator } from '../src/model.mjs';

const CASE_URL =
  'https://b2b.yandex.ru/adv/solutions/cases/kc-nemeckaya-obuv-povysil-effektivnost-reklamy-uluchshiv-fid';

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

function modelOutput(overrides = {}) {
  return {
    strategy:
      'Проверить полноту карточек товара: размер, материал и цвет должны быть указаны явно.',
    actions: [
      {
        id: 'audit',
        day: 1,
        title: 'Сверить карточки',
        detail: 'Проверить размер, материал и цвет у выбранной модели.',
      },
      {
        id: 'post',
        day: 3,
        title: 'Опубликовать пост',
        detail: 'Показать кроссовки и условия заказа.',
      },
    ],
    examplePost: 'Кроссовки: размеры, материал и условия заказа.',
    tracking: 'Промокод SNEAKERS в описании публикации.',
    ...overrides,
  };
}

function fieldError(errors, field) {
  if (!errors) return undefined;
  if (Array.isArray(errors)) {
    return errors.find((entry) => entry && entry.field === field);
  }
  return errors[field];
}

function assertActions(actions, capacity) {
  assert.ok(Array.isArray(actions), 'actions должен быть массивом');
  assert.ok(actions.length > 0, 'в плане должно быть хотя бы одно действие');
  assert.ok(
    actions.length <= capacity,
    `действий ${actions.length} больше доступного capacity ${capacity}`,
  );

  for (const action of actions) {
    assert.equal(typeof action.id, 'string');
    assert.ok(action.id.length > 0);
    assert.ok(Number.isInteger(action.day));
    assert.ok(action.day >= 1 && action.day <= 14, `день ${action.day} вне 14-дневного плана`);
    assert.equal(typeof action.title, 'string');
    assert.ok(action.title.length > 0);
    assert.equal(typeof action.detail, 'string');
    assert.ok(action.detail.length > 0);
  }
}

test('selectCase возвращает проверенную карточку для канала yandex', () => {
  const card = selectCase(rawBrief());

  assert.ok(card, 'для канала yandex должна найтись карточка');
  assert.equal(card.url, CASE_URL);
  for (const field of ['id', 'title', 'observation', 'transfer', 'limitation']) {
    assert.equal(typeof card[field], 'string', `поле ${field} должно быть строкой`);
    assert.ok(card[field].trim().length > 0, `поле ${field} не должно быть пустым`);
  }
});

test('selectCase возвращает null для несовместимого канала telegram', () => {
  assert.equal(selectCase(rawBrief({ channel: 'telegram' })), null);
});

test('selectCase возвращает null для товара из другой ниши', () => {
  assert.equal(selectCase(rawBrief({ product: 'Репетиторство' })), null);
});

test('buildPlan при пустой марже сохраняет действия и статус missing-margin', async () => {
  const plan = await buildPlan(rawBrief({ margin: '' }), {
    generate: async () => modelOutput(),
  });

  assert.equal(plan.economics.status, 'missing-margin');
  assert.equal(plan.economics.orders, null);
  assert.equal(plan.case.url, CASE_URL);
  assertActions(plan.actions, 2);
});

test('buildPlan использует корректный ответ генератора в режиме live', async () => {
  const expected = modelOutput();
  const calls = [];
  const generate = async (brief, selectedCase) => {
    calls.push({ brief, selectedCase });
    return expected;
  };

  const plan = await buildPlan(rawBrief(), { generate });

  assert.equal(plan.mode, 'live');
  assert.equal(plan.strategy, expected.strategy);
  assert.equal(plan.examplePost, expected.examplePost);
  assert.equal(plan.tracking, expected.tracking);
  assertActions(plan.actions, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].brief.product, 'Кроссовки');
  assert.equal(calls[0].brief.strategyCost, 5_000_000);
  assert.equal(calls[0].brief.margin, 250_000);
  assert.equal(calls[0].selectedCase.url, CASE_URL);
});

test('календарь учитывает полный корректный ответ модели и заполняет пропуски через локальный план', async () => {
  const requested = rawBrief({ days: 15, capacity: 4 });
  const output = modelOutput({
    actions: Array.from({ length: 4 }, (_, i) => ({
      id: 'model-post-' + i,
      day: 2 + i * 4,
      title: 'Опубликовать материал ' + i,
      detail: 'Показать подтверждённое свойство товара.',
    })),
  });
  const live = await buildPlan(requested, { generate: async () => output });
  const fallback = await buildPlan(requested, { generate: async () => modelOutput() });
  assert.equal(live.mode, 'live');
  assert.deepEqual(live.actions.map(action => action.day), [1, 6, 10, 15]);
  assert.equal(live.calendar.length, 15);
  assert.equal(fallback.mode, 'local');
  assert.equal(fallback.actions.length, 4);
  assert.equal(fallback.calendar.length, 15);
});

test('buildPlan при неполном ответе генератора возвращает локальный план', async () => {
  const plan = await buildPlan(rawBrief(), {
    generate: async () => ({ strategy: 'Короткий ответ без плана' }),
  });

  assert.equal(plan.mode, 'local');
  assert.match(plan.localNotice, /Модель не вернула/iu);
  assert.equal(typeof plan.strategy, 'string');
  assert.ok(plan.strategy.length > 0);
  assertActions(plan.actions, 2);
});

test('buildPlan при отклонении промиса генератора возвращает локальный план', async () => {
  const plan = await buildPlan(rawBrief(), {
    generate: async () => {
      throw new Error('timeout');
    },
  });

  assert.equal(plan.mode, 'local');
  assert.equal(plan.economics.status, 'computed');
  assert.equal(plan.economics.orders, 20);
  assertActions(plan.actions, 2);
});

test('buildPlan игнорирует подложные URL и экономику генератора', async () => {
  const generate = async () => ({
    ...modelOutput(),
    case: {
      id: 'fake',
      title: 'Вымышленный кейс',
      url: 'https://fake.example/case',
      observation: 'Вымышленное наблюдение',
      transfer: 'Вымышленный перенос',
      limitation: 'Вымышленное ограничение',
    },
    sources: [{ url: 'https://fake.example/source' }],
    economics: { status: 'computed', orders: 999 },
  });

  const plan = await buildPlan(rawBrief(), { generate });

  assert.equal(plan.case.url, CASE_URL);
  assert.equal(plan.economics.status, 'computed');
  assert.equal(plan.economics.orders, 20);
  assert.ok(
    !JSON.stringify(plan).includes('fake.example'),
    'подложный URL не должен попадать в план',
  );
});

test('buildPlan ограничивает число действий ресурсом capacity', async () => {
  const actions = Array.from({ length: 5 }, (_, index) => ({
    id: `action-${index + 1}`,
    day: index + 1,
    title: `Действие ${index + 1}`,
    detail: `Описание действия ${index + 1}.`,
  }));

  const plan = await buildPlan(rawBrief({ capacity: 2 }), {
    generate: async () => modelOutput({ actions }),
  });

  assertActions(plan.actions, 2);
});

test('buildPlan не выводит выдуманную ссылку внутри текста модели', async () => {
  const plan = await buildPlan(rawBrief(), {
    generate: async () => modelOutput({ strategy: 'Источник https://fake.example/case' }),
  });

  assert.equal(plan.mode, 'local');
  assert.ok(!JSON.stringify(plan).includes('fake.example'));
});

test('buildPlan сохраняет однозначный выбор действия при дублирующихся ID модели', async () => {
  const output = modelOutput();
  output.actions[1].id = output.actions[0].id;
  const plan = await buildPlan(rawBrief(), { generate: async () => output });

  assert.equal(new Set(plan.actions.map((action) => action.id)).size, plan.actions.length);
});

test('локальный план доводит первый шаг до публикации даже при ресурсе в одну запись', async () => {
  const plan = await buildPlan(rawBrief({ capacity: 1 }));

  assert.equal(plan.actions.length, 1);
  assert.match(`${plan.actions[0].title} ${plan.actions[0].detail}`, /опубликов|размест|запуст/iu);
});

test('buildPlan возвращает ошибки брифа вместо плана', async () => {
  const plan = await buildPlan(rawBrief({ product: '' }), {
    generate: async () => modelOutput(),
  });

  assert.ok(fieldError(plan.errors, 'product'));
  assert.equal(plan.actions, undefined);
  assert.equal(plan.economics, undefined);
});

test('createModelGenerator без ключа отключает модель', () => {
  const fetchImpl = async () => new Response('{}', { status: 200 });

  assert.equal(createModelGenerator({ fetchImpl }), undefined);
  assert.equal(createModelGenerator({ apiKey: '', fetchImpl }), undefined);
});

test('createModelGenerator использует подменённый fetch и разбирает ответ', async () => {
  const expected = modelOutput();
  let calls = 0;
  let requestBody;

  const fetchImpl = async (url, init = {}) => {
    calls += 1;
    requestBody = JSON.parse(String(init.body));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(expected) } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const generate = createModelGenerator({ apiKey: 'test-key', fetchImpl });
  assert.equal(typeof generate, 'function');

  const { value: brief } = normalizeBrief(rawBrief({ offer: '  Оплата при получении  ' }));
  const card = selectCase(rawBrief());
  const output = await generate(brief, card);

  assert.equal(calls, 1);
  assert.deepEqual(output, expected);
  assert.equal(requestBody.model, 'deepseek/deepseek-v4.1-flash-1017');
  const requestText = JSON.stringify(requestBody);
  assert.ok(requestText.includes('Кроссовки'));
  assert.equal(JSON.parse(requestBody.messages[1].content).brief.offer, 'Оплата при получении');
  assert.ok(requestText.includes(CASE_URL));
});
