import test from 'node:test';
import assert from 'node:assert/strict';

import { createServer } from '../src/server.mjs';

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

async function withServer(generate, run) {
  const server = createServer({ generate });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;

  try {
    await run(base);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function postPlan(base, payload) {
  return fetch(`${base}/api/plan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

test('POST /api/plan возвращает 200 и 20 заказов для валидного брифа', async () => {
  await withServer(
    async () => modelOutput(),
    async (base) => {
      const response = await postPlan(base, rawBrief());

      assert.equal(response.status, 200);
      const plan = await response.json();
      assert.equal(plan.economics.status, 'computed');
      assert.equal(plan.economics.orders, 20);
      assert.equal(plan.case.url, CASE_URL);
      assert.ok(Array.isArray(plan.actions));
      assert.ok(plan.actions.length > 0);
      assert.ok(plan.actions.length <= 2);
    },
  );
});

test('POST /api/plan с неполным брифом возвращает 422 и ошибку поля', async () => {
  await withServer(
    async () => modelOutput(),
    async (base) => {
      const { product, ...incomplete } = rawBrief();
      const response = await postPlan(base, incomplete);

      assert.equal(response.status, 422);
      const body = await response.json();
      assert.ok(fieldError(body.errors, 'product'));
    },
  );
});

test('POST /api/plan с синтаксически неверным JSON возвращает 400', async () => {
  await withServer(
    async () => modelOutput(),
    async (base) => {
      const response = await postPlan(base, '{"product":');

      assert.equal(response.status, 400);
    },
  );
});

test('неизвестный путь возвращает 404', async () => {
  await withServer(
    async () => modelOutput(),
    async (base) => {
      const response = await fetch(`${base}/api/unknown`);

      assert.equal(response.status, 404);
    },
  );
});

test('POST /api/plan при таймауте модели возвращает локальный план', async () => {
  await withServer(
    async () => {
      throw new Error('timeout');
    },
    async (base) => {
      const response = await postPlan(base, rawBrief());

      assert.equal(response.status, 200);
      const plan = await response.json();
      assert.equal(plan.mode, 'local');
      assert.equal(plan.economics.status, 'computed');
      assert.equal(plan.economics.orders, 20);
      assert.ok(Array.isArray(plan.actions));
      assert.ok(plan.actions.length > 0);
      assert.ok(plan.actions.length <= 2);
    },
  );
});

test('POST /api/plan при неполном ответе модели возвращает локальный план', async () => {
  await withServer(
    async () => ({ strategy: 42, actions: 'нет' }),
    async (base) => {
      const response = await postPlan(base, rawBrief());

      assert.equal(response.status, 200);
      const plan = await response.json();
      assert.equal(plan.mode, 'local');
      assert.equal(plan.economics.orders, 20);
    },
  );
});
