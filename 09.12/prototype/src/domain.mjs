const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const SPACE_PATTERN = /[\s\u00a0\u2009\u202f]/g;
export const DEFAULT_PLAN_DAYS = 14;
export const MAX_PLAN_DAYS = 30;

function parseRubles(input) {
  let text;

  if (input == null) return { empty: true };

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { error: true };
    text = String(input);
  } else if (typeof input === 'string') {
    text = input.trim();
  } else {
    return { error: true };
  }

  if (text === '') return { empty: true };

  const normalized = text.replace(SPACE_PATTERN, '').replace(',', '.');
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) return { error: true };

  const negative = normalized.startsWith('-');
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [whole, fraction = ''] = unsigned.split('.');
  const kopecks =
    BigInt(whole) * 100n + BigInt(`${fraction}00`.slice(0, 2));

  if (kopecks > MAX_SAFE_INTEGER_BIGINT) return { error: true };

  return { value: Number(negative ? -kopecks : kopecks) };
}

function parseCapacity(input) {
  if (typeof input === 'number') {
    return Number.isSafeInteger(input) && input >= 1 ? input : null;
  }

  if (typeof input === 'string' && /^\d+$/.test(input.trim())) {
    const value = Number(input.trim());
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }

  return null;
}

function readText(raw, field, errors, label) {
  const value = typeof raw[field] === 'string' ? raw[field].trim() : '';

  if (!value) {
    errors.push({ field, message: `Укажите ${label}.` });
    return null;
  }

  return value;
}

function readMoney(raw, field, errors, { required, allowNegative = false }) {
  const parsed = parseRubles(raw[field]);

  if (parsed.empty) {
    if (required) {
      errors.push({ field, message: 'Укажите сумму в рублях.' });
    }
    return null;
  }

  if (parsed.error) {
    errors.push({ field, message: 'Сумма должна быть числом в рублях.' });
    return null;
  }

  if (!allowNegative && parsed.value < 0) {
    errors.push({ field, message: 'Сумма не может быть отрицательной.' });
    return null;
  }

  return parsed.value;
}

export function normalizeBrief(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const errors = [];

  const product = readText(source, 'product', errors, 'название товара');
  const audience = readText(source, 'audience', errors, 'аудиторию');
  const goal = readText(source, 'goal', errors, 'цель');
  const offer = typeof source.offer === 'string' ? source.offer.trim() : '';
  const channelText = readText(source, 'channel', errors, 'канал');
  const channel = channelText ? channelText.toLowerCase() : null;

  const capacity = parseCapacity(source.capacity);
  if (capacity === null) {
    errors.push({
      field: 'capacity',
      message: 'Укажите целое число публикаций не меньше одной.',
    });
  }
  const days = source.days === undefined ? undefined : parseCapacity(source.days);
  if (days === null || days > MAX_PLAN_DAYS) {
    errors.push({
      field: 'days',
      message: `Укажите целое число дней от 1 до ${MAX_PLAN_DAYS}.`,
    });
  } else if (days !== undefined && capacity > days) {
    errors.push({
      field: 'capacity',
      message: 'Число публикаций должно помещаться в выбранный период. Уменьшите число публикаций или увеличьте период.',
    });
  }

  const strategyCost = readMoney(source, 'strategyCost', errors, {
    required: true,
  });
  const launchCost = readMoney(source, 'launchCost', errors, { required: true });
  if (
    strategyCost !== null &&
    launchCost !== null &&
    !Number.isSafeInteger(strategyCost + launchCost)
  ) {
    errors.push({ field: 'launchCost', message: 'Уменьшите общую сумму расходов.' });
  }
  const margin = readMoney(source, 'margin', errors, {
    required: false,
    allowNegative: true,
  });

  return {
    value: {
      product,
      audience,
      goal,
      ...(offer && { offer }),
      channel,
      capacity,
      ...(days !== undefined && { days }),
      strategyCost,
      launchCost,
      margin,
    },
    errors,
  };
}

export function breakEvenOrders({ strategyCost, launchCost, margin } = {}) {
  if (margin == null) {
    return { status: 'missing-margin', orders: null };
  }

  if (!(margin > 0)) {
    return { status: 'nonpositive-margin', orders: null };
  }

  const total = (strategyCost ?? 0) + (launchCost ?? 0);
  const orders = Math.floor(total / margin) + (total % margin === 0 ? 0 : 1);

  return { status: 'computed', orders };
}
