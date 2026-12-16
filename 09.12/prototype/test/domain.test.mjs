import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeBrief, breakEvenOrders } from '../src/domain.mjs';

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

function fieldError(errors, field) {
  if (!errors) return undefined;
  if (Array.isArray(errors)) {
    return errors.find((entry) => entry && entry.field === field);
  }
  return errors[field];
}

function hasNoErrors(errors) {
  if (errors == null) return true;
  if (Array.isArray(errors)) return errors.length === 0;
  return Object.keys(errors).length === 0;
}

test('normalizeBrief переводит рубли в целые копейки', () => {
  const { value, errors } = normalizeBrief(rawBrief());

  assert.ok(hasNoErrors(errors), `не ожидались ошибки: ${JSON.stringify(errors)}`);
  assert.equal(value.product, 'Кроссовки');
  assert.equal(value.audience, 'Покупатели');
  assert.equal(value.goal, 'Заказы');
  assert.equal(value.channel, 'yandex');
  assert.equal(value.capacity, 2);
  assert.equal(value.strategyCost, 5_000_000);
  assert.equal(value.launchCost, 0);
  assert.equal(value.margin, 250_000);
});

test('normalizeBrief понимает рубли с копейками и пробелом', () => {
  const { value, errors } = normalizeBrief(rawBrief({ strategyCost: '50 000,01' }));

  assert.ok(hasNoErrors(errors), `не ожидались ошибки: ${JSON.stringify(errors)}`);
  assert.equal(value.strategyCost, 5_000_001);
});

test('normalizeBrief оставляет пустую маржу как null', () => {
  const { value, errors } = normalizeBrief(rawBrief({ margin: '' }));

  assert.ok(hasNoErrors(errors), `не ожидались ошибки: ${JSON.stringify(errors)}`);
  assert.equal(value.margin, null);
});

test('normalizeBrief указывает поля с ошибками', () => {
  const invalid = [
    { field: 'product', override: { product: '   ' } },
    { field: 'audience', override: { audience: '' } },
    { field: 'goal', override: { goal: '' } },
    { field: 'channel', override: { channel: '' } },
    { field: 'capacity', override: { capacity: 0 } },
    { field: 'strategyCost', override: { strategyCost: '' } },
    { field: 'strategyCost', override: { strategyCost: '-1' } },
    { field: 'strategyCost', override: { strategyCost: '1000abc' } },
    { field: 'launchCost', override: { launchCost: '' } },
    { field: 'launchCost', override: { launchCost: '-1' } },
    { field: 'launchCost', override: { launchCost: '1000abc' } },
  ];

  for (const { field, override } of invalid) {
    const { errors } = normalizeBrief(rawBrief(override));
    assert.ok(
      fieldError(errors, field),
      `ожидалась ошибка поля ${field} для ${JSON.stringify(override)}`,
    );
  }
});

test('normalizeBrief отклоняет суммы за безопасным числовым диапазоном', () => {
  const { errors } = normalizeBrief(
    rawBrief({ strategyCost: '999999999999999999999' }),
  );

  assert.ok(fieldError(errors, 'strategyCost'));
});

test('breakEvenOrders считает 20, 24 и 21 заказ', () => {
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_000, launchCost: 0, margin: 250_000 }),
    { status: 'computed', orders: 20 },
  );
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 6_000_000, launchCost: 0, margin: 250_000 }),
    { status: 'computed', orders: 24 },
  );
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_001, launchCost: 0, margin: 250_000 }),
    { status: 'computed', orders: 21 },
  );
});

test('breakEvenOrders учитывает дополнительные расходы на запуск', () => {
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_000, launchCost: 1_000_000, margin: 250_000 }),
    { status: 'computed', orders: 24 },
  );
});

test('normalizeBrief и breakEvenOrders вместе дают 20 и 21 заказ', () => {
  const base = normalizeBrief(rawBrief());
  const withKopecks = normalizeBrief(rawBrief({ strategyCost: '50 000,01' }));

  assert.ok(hasNoErrors(base.errors));
  assert.ok(hasNoErrors(withKopecks.errors));
  assert.equal(breakEvenOrders(base.value).orders, 20);
  assert.equal(breakEvenOrders(withKopecks.value).orders, 21);
});

test('breakEvenOrders сохраняет нулевые расходы', () => {
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 0, launchCost: 0, margin: 250_000 }),
    { status: 'computed', orders: 0 },
  );
});

test('breakEvenOrders различает отсутствующую и неположительную маржу', () => {
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_000, launchCost: 0, margin: null }),
    { status: 'missing-margin', orders: null },
  );
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_000, launchCost: 0, margin: 0 }),
    { status: 'nonpositive-margin', orders: null },
  );
  assert.deepEqual(
    breakEvenOrders({ strategyCost: 5_000_000, launchCost: 0, margin: -250_000 }),
    { status: 'nonpositive-margin', orders: null },
  );
});

test('normalizeBrief отклоняет общую сумму за точным диапазоном копеек', () => {
  const { errors } = normalizeBrief(rawBrief({
    strategyCost: '90071992547409,91',
    launchCost: '0,02',
  }));

  assert.ok(fieldError(errors, 'launchCost'));
});
