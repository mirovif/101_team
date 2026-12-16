const EXAMPLE_BRIEF = {
  product: 'Кроссовки «Город 01»',
  audience: 'Горожане, которые ищут кроссовки на каждый день',
  goal: 'Получить заказы на выбранную модель',
  offer: 'Самовывоз у метро и примерка перед покупкой',
  channel: 'yandex',
  capacity: '2',
  strategyCost: '7900',
  launchCost: '12500',
  margin: '2400',
};

const FIELD_NAMES = [
  'product',
  'audience',
  'goal',
  'offer',
  'channel',
  'capacity',
  'strategyCost',
  'launchCost',
  'margin',
];

const STORAGE_KEY = 'advertising-agent.plan.v1';

const form = document.querySelector('#brief-form');
const fillExampleButton = document.querySelector('#fill-example');
const buildButton = document.querySelector('#build-plan');
const formStatus = document.querySelector('#form-status');
const formError = document.querySelector('#form-error');
const resultStatus = document.querySelector('#result-status');
const resultHeading = document.querySelector('#result-heading');
const planEl = document.querySelector('#plan');
const emptyState = document.querySelector('#empty-state');
const modeBadge = document.querySelector('#mode-badge');
const demoNotice = document.querySelector('#demo-notice');
const strategyText = document.querySelector('#strategy-text');
const caseBlock = document.querySelector('#case-block');
const marginStatus = document.querySelector('#margin-status');
const breakEven = document.querySelector('#break-even');
const actionsList = document.querySelector('#actions-list');
const examplePost = document.querySelector('#example-post');
const tracking = document.querySelector('#tracking');
const firstAction = document.querySelector('#firstAction');
const actionDate = document.querySelector('#actionDate');
const saveActionButton = document.querySelector('#save-action');
const actionStatus = document.querySelector('#action-status');
const actionError = document.querySelector('#action-error');
const savedAction = document.querySelector('#saved-action');
const exportButton = document.querySelector('#export-markdown');

let currentPlan = null;
let savedChoice = null;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;

    if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'class') {
      node.className = String(value);
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }

  for (const child of children.flat()) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  return node;
}

function formatRub(kopecks) {
  if (typeof kopecks !== 'number' || !Number.isFinite(kopecks)) return '—';

  const rubles = kopecks / 100;
  const formatted = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: Number.isInteger(rubles) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rubles);

  return `${formatted} ₽`;
}

function formatDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ''));
  if (!match) return String(isoDate ?? '');
  return `${match[3]}.${match[2]}.${match[1]}`;
}

function pluralOrders(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;

  if (mod10 === 1 && mod100 !== 11) return 'заказ';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'заказа';
  return 'заказов';
}

function rubInput(kopecks) {
  if (typeof kopecks !== 'number' || !Number.isFinite(kopecks)) return '';
  const rubles = kopecks / 100;
  return Number.isInteger(rubles) ? String(rubles) : rubles.toFixed(2).replace('.', ',');
}

function formFromBrief(brief) {
  if (!brief || typeof brief !== 'object') return null;

  return {
    product: brief.product ?? '',
    audience: brief.audience ?? '',
    goal: brief.goal ?? '',
    offer: brief.offer ?? '',
    channel: brief.channel ?? '',
    capacity: brief.capacity == null ? '' : String(brief.capacity),
    strategyCost: rubInput(brief.strategyCost),
    launchCost: rubInput(brief.launchCost),
    margin: rubInput(brief.margin),
  };
}

function collectBrief() {
  const data = new FormData(form);
  const brief = {};

  for (const name of FIELD_NAMES) {
    const value = data.get(name);
    brief[name] = typeof value === 'string' ? value.trim() : '';
  }

  return brief;
}

function fillForm(values) {
  if (!values || typeof values !== 'object') return;

  for (const name of FIELD_NAMES) {
    const field = form.elements.namedItem(name);
    if (!field || values[name] == null) continue;
    field.value = String(values[name]);
  }
}

function clearFieldErrors() {
  for (const name of FIELD_NAMES) {
    const errorEl = document.querySelector(`#${name}-error`);
    const field = form.elements.namedItem(name);

    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }

    if (field && typeof field.removeAttribute === 'function') {
      field.removeAttribute('aria-invalid');
    }
  }

  formError.textContent = '';
  formError.hidden = true;
}

function showFieldErrors(errors) {
  const entries = [];

  if (Array.isArray(errors)) {
    for (const entry of errors) {
      if (entry && typeof entry === 'object') {
        entries.push([String(entry.field ?? ''), String(entry.message ?? '')]);
      }
    }
  } else if (errors && typeof errors === 'object') {
    for (const [field, value] of Object.entries(errors)) {
      const message = Array.isArray(value)
        ? value[0]
        : value && typeof value === 'object'
          ? value.message
          : value;
      entries.push([field, String(message ?? '')]);
    }
  }

  const leftovers = [];
  let firstInvalid = null;

  for (const [fieldName, message] of entries) {
    const errorEl = document.querySelector(`#${fieldName}-error`);
    const field = form.elements.namedItem(fieldName);

    if (errorEl && FIELD_NAMES.includes(fieldName)) {
      errorEl.textContent = message || 'Проверьте значение.';
      errorEl.hidden = false;

      if (field) {
        field.setAttribute('aria-invalid', 'true');
        firstInvalid ??= field;
      }
    } else if (message) {
      leftovers.push(message);
    }
  }

  formError.textContent =
    leftovers.length > 0 ? leftovers.join(' ') : 'Проверьте выделенные поля брифа.';
  formError.hidden = false;

  if (firstInvalid) {
    firstInvalid.focus();
  }
}

function setLoading(isLoading) {
  form.setAttribute('aria-busy', String(isLoading));
  buildButton.disabled = isLoading;
  buildButton.setAttribute('aria-busy', String(isLoading));
  planEl.closest('.result-panel')?.setAttribute('aria-busy', String(isLoading));
}

function populateActions(actions, selectedId) {
  firstAction.replaceChildren(
    ...actions.map((action) =>
      el('option', { value: action.id }, `День ${action.day}: ${action.title}`),
    ),
  );

  const selected = actions.find((action) => action.id === selectedId);
  firstAction.value = selected ? selected.id : (actions[0]?.id ?? '');
  saveActionButton.disabled = actions.length === 0;
}

const PLAN_MODES = {
  live: { label: 'DeepSeek', status: 'Стратегию подготовила модель DeepSeek.' },
  local: { label: 'Локальная сборка', status: 'Стратегия собрана приложением по брифу.' },
  demo: { label: 'Деморежим', status: 'Открыт ранее сохранённый шаблонный план.' },
};

function renderMode(plan) {
  const mode = PLAN_MODES[plan.mode] ?? PLAN_MODES.demo;
  const notice = plan.localNotice ?? plan.demoNotice ?? '';

  modeBadge.hidden = false;
  modeBadge.className = `badge ${plan.mode === 'demo' ? 'demo' : 'live'}`;
  modeBadge.textContent = mode.label;
  modeBadge.title = mode.status;
  demoNotice.textContent = notice;
  demoNotice.hidden = !notice;
}

function renderCase(card) {
  caseBlock.replaceChildren();

  if (!card || typeof card !== 'object' || !card.title) {
    caseBlock.append(
      el(
        'p',
        { class: 'text-block' },
        'Для выбранного канала проверенной карточки кейса нет. План показан без источника, чтобы не подставлять вымышленный кейс.',
      ),
    );
    return;
  }

  caseBlock.append(el('h4', {}, card.title));

  const details = [
    ['Наблюдение', card.observation],
    ['Перенос на товар', card.transfer],
    ['Ограничение', card.limitation],
  ];

  for (const [label, value] of details) {
    if (!value) continue;
    caseBlock.append(el('p', {}, el('strong', {}, `${label}: `), String(value)));
  }

  if (typeof card.url === 'string' && card.url.trim() !== '') {
    const link = el(
      'a',
      {
        class: 'case-link',
        href: card.url,
        target: '_blank',
        rel: 'noopener noreferrer',
      },
      card.url,
    );

    caseBlock.append(el('p', { class: 'source-line' }, el('strong', {}, 'Источник: '), link));
  }
}

function renderEconomics(economics, brief) {
  const status = economics?.status;
  const orders = economics?.orders;

  breakEven.replaceChildren();
  breakEven.hidden = true;

  if (status === 'computed' && Number.isInteger(orders)) {
    const total = (brief?.strategyCost ?? 0) + (brief?.launchCost ?? 0);

    breakEven.hidden = false;
    breakEven.append(
      el(
        'p',
        { class: 'break-even-value' },
        el('strong', {}, `${orders} ${pluralOrders(orders)}`),
        ' нужно для окупаемости.',
      ),
      el(
        'p',
        { class: 'break-even-formula' },
        `⌈${formatRub(total)} ÷ ${formatRub(brief?.margin)}⌉ = ${orders}`,
      ),
      el(
        'p',
        { class: 'hint' },
        'Порог считает стоимость стратегии и расходы на запуск, округляя вверх. Это необходимый результат, а не прогноз продаж.',
      ),
    );

    marginStatus.textContent = `Маржа в брифе: ${formatRub(brief?.margin)} с заказа.`;
    return;
  }

  if (status === 'missing-margin') {
    marginStatus.textContent =
      'Маржа не указана, поэтому порог окупаемости не рассчитан. План остаётся доступным: добавьте маржу и соберите стратегию снова, чтобы увидеть число заказов.';
    return;
  }

  if (status === 'nonpositive-margin') {
    marginStatus.textContent =
      'Маржа равна нулю или отрицательная: дополнительные заказы не создают положительного вклада и не покрывают затраты. Порог окупаемости не рассчитывается, но план остаётся доступным.';
    return;
  }

  marginStatus.textContent =
    'Недостаточно данных для расчёта порога окупаемости. План остаётся доступным.';
}

function renderActions(actions) {
  actionsList.replaceChildren(
    ...actions.map((action) =>
      el(
        'li',
        { class: 'action-item' },
        el('span', { class: 'day-chip' }, `День ${action.day}`),
        el(
          'div',
          {},
          el('strong', {}, action.title),
          el('p', {}, action.detail),
        ),
      ),
    ),
  );
}

function updateSavedAction(plan, choice) {
  if (!choice || !choice.actionDate) {
    savedAction.textContent = '';
    savedAction.hidden = true;
    return;
  }

  const action = (plan.actions ?? []).find((entry) => entry.id === choice.actionId);
  const title = action?.title || choice.actionTitle || choice.actionId || 'действие';
  const day = action?.day ?? choice.actionDay;

  savedAction.textContent = `Сохранено: «${title}»${day ? `, день ${day}` : ''}, дата ${formatDate(choice.actionDate)}.`;
  savedAction.hidden = false;
}

function renderPlan(plan, choice = null) {
  currentPlan = plan;
  savedChoice = choice;

  const actions = Array.isArray(plan.actions) ? plan.actions : [];

  planEl.hidden = false;
  emptyState.hidden = true;
  exportButton.disabled = false;

  renderMode(plan);
  strategyText.textContent = plan.strategy ?? '';
  renderCase(plan.case);
  renderEconomics(plan.economics, plan.brief);
  renderActions(actions);
  examplePost.textContent = plan.examplePost ?? '';
  tracking.textContent = plan.tracking ?? '';

  populateActions(actions, choice?.actionId);
  actionDate.value = choice?.actionDate ?? '';
  updateSavedAction(plan, choice);

  actionError.textContent = '';
  actionError.hidden = true;
  actionStatus.textContent = '';
}

function readStoredState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const data = JSON.parse(raw);
    if (!data || !data.plan || !Array.isArray(data.plan.actions)) return null;
    return data;
  } catch {
    return null;
  }
}

function normalizeSaved(choice) {
  if (!choice || typeof choice !== 'object') return null;
  if (typeof choice.actionDate !== 'string' || choice.actionDate === '') return null;

  return {
    actionId: typeof choice.actionId === 'string' ? choice.actionId : '',
    actionTitle: typeof choice.actionTitle === 'string' ? choice.actionTitle : '',
    actionDay: Number.isInteger(choice.actionDay) ? choice.actionDay : null,
    actionDate: choice.actionDate,
  };
}

function storeState() {
  if (!currentPlan) return false;

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        plan: currentPlan,
        saved: savedChoice,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function refreshSavedStatus() {
  if (!currentPlan) return;

  updateSavedAction(currentPlan, savedChoice);

  if (savedChoice) {
    firstAction.value = savedChoice.actionId;
    actionDate.value = savedChoice.actionDate;
  }
}

function handleExample() {
  fillForm(EXAMPLE_BRIEF);
  clearFieldErrors();
  formStatus.textContent = 'Пример заполнен. Нажмите «Собрать стратегию».';
}

async function handleSubmit(event) {
  event.preventDefault();

  clearFieldErrors();
  formStatus.textContent = 'Собираем стратегию…';
  setLoading(true);

  try {
    const response = await fetch('/api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(collectBrief()),
    });

    const text = await response.text();
    let payload = null;

    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }

    if (response.status === 422 && payload?.errors) {
      formStatus.textContent = '';
      showFieldErrors(payload.errors);
      return;
    }

    if (!response.ok) {
      throw new Error(payload?.error || `Сервер ответил HTTP ${response.status}.`);
    }

    if (
      !payload ||
      typeof payload.strategy !== 'string' ||
      !Array.isArray(payload.actions) ||
      !payload.economics
    ) {
      throw new Error('Сервер вернул неполный план.');
    }

    renderPlan(payload, null);
    storeState();

    formStatus.textContent = 'План готов.';
    resultStatus.textContent = (PLAN_MODES[payload.mode] ?? PLAN_MODES.demo).status;

    resultHeading.focus();
  } catch (error) {
    formStatus.textContent = '';
    formError.textContent = `Не удалось собрать план: ${error.message} Проверьте, что сервер запущен, и повторите попытку.`;
    formError.hidden = false;
  } finally {
    setLoading(false);
  }
}

function handleSaveAction() {
  if (!currentPlan) return;

  actionError.textContent = '';
  actionError.hidden = true;
  firstAction.removeAttribute('aria-invalid');
  actionDate.removeAttribute('aria-invalid');

  const actionId = firstAction.value;
  const date = actionDate.value;
  const action = (currentPlan.actions ?? []).find((entry) => entry.id === actionId);

  if (!actionId) {
    actionError.textContent = 'Выберите первое действие из плана.';
    actionError.hidden = false;
    firstAction.setAttribute('aria-invalid', 'true');
    firstAction.focus();
    return;
  }

  if (!date) {
    actionError.textContent = 'Укажите дату первого действия.';
    actionError.hidden = false;
    actionDate.setAttribute('aria-invalid', 'true');
    actionDate.focus();
    return;
  }

  savedChoice = {
    actionId,
    actionTitle: action?.title ?? '',
    actionDay: action?.day ?? null,
    actionDate: date,
  };

  updateSavedAction(currentPlan, savedChoice);
  const persisted = storeState();

  actionStatus.textContent = persisted
    ? 'Действие и дата сохранены. После перезагрузки план откроется с этим выбором.'
    : 'Действие и дата сохранены на странице, но браузер не разрешил запись в хранилище.';
}

function buildMarkdown(plan, choice) {
  const brief = plan.brief ?? {};
  const lines = [];

  lines.push(`# План запуска — ${brief.product || 'товар'}`, '');
  lines.push(`Режим: ${(PLAN_MODES[plan.mode] ?? PLAN_MODES.demo).label}`, '');
  lines.push('## Бриф', '');
  lines.push(`- Товар: ${brief.product || '—'}`);
  lines.push(`- Аудитория: ${brief.audience || '—'}`);
  lines.push(`- Цель: ${brief.goal || '—'}`);
  if (brief.offer) lines.push(`- Подтверждённые характеристики и условия: ${brief.offer}`);
  lines.push(`- Канал: ${brief.channel || '—'}`);
  lines.push(`- Публикаций на 14 дней: ${brief.capacity ?? '—'}`);
  lines.push(`- Стоимость стратегии: ${formatRub(brief.strategyCost)}`);
  lines.push(`- Дополнительные расходы на запуск: ${formatRub(brief.launchCost)}`);
  lines.push(
    `- Маржинальный доход с заказа: ${typeof brief.margin === 'number' ? formatRub(brief.margin) : 'не указан'}`,
  );

  lines.push('', '## Источник', '');

  if (plan.case?.url) {
    lines.push(`- Кейс: ${plan.case.title}`);
    lines.push(`- URL: ${plan.case.url}`);
    lines.push(`- Наблюдение: ${plan.case.observation}`);
    lines.push(`- Перенос на товар: ${plan.case.transfer}`);
    lines.push(`- Ограничение: ${plan.case.limitation}`);
  } else {
    lines.push('Подходящий проверенный кейс для выбранного канала не найден. Источник не подставлялся.');
  }

  lines.push('', '## Стратегия', '', plan.strategy || '—');

  lines.push('', '## Действия на 14 дней', '');
  for (const action of plan.actions ?? []) {
    lines.push(`- День ${action.day} — ${action.title}: ${action.detail}`);
  }

  lines.push('', '## Пример публикации', '', plan.examplePost || '—');
  lines.push('', '## Как отметить заказы', '', plan.tracking || '—');

  lines.push('', '## Порог окупаемости', '');

  if (plan.economics?.status === 'computed') {
    const total = (brief.strategyCost ?? 0) + (brief.launchCost ?? 0);
    lines.push(
      `- Нужно дополнительных заказов: ${plan.economics.orders}`,
      `- Формула: ⌈${formatRub(total)} ÷ ${formatRub(brief.margin)}⌉ = ${plan.economics.orders}`,
    );
  } else if (plan.economics?.status === 'missing-margin') {
    lines.push('Маржа не указана, поэтому порог окупаемости не рассчитан. План доступен.');
  } else if (plan.economics?.status === 'nonpositive-margin') {
    lines.push('Маржа равна нулю или отрицательная, поэтому порог окупаемости не рассчитывается.');
  } else {
    lines.push('Недостаточно данных для расчёта порога окупаемости.');
  }

  lines.push('', '## Первое действие', '');

  if (choice?.actionDate) {
    const action = (plan.actions ?? []).find((entry) => entry.id === choice.actionId);
    const title = action?.title || choice.actionTitle || choice.actionId;
    const day = action?.day ?? choice.actionDay;
    lines.push(`- Действие: ${title}${day ? ` (день ${day})` : ''}`);
    lines.push(`- Дата: ${choice.actionDate}`);
  } else {
    lines.push('Действие и дата пока не сохранены.');
  }

  const notice = plan.localNotice ?? plan.demoNotice;
  if (notice) {
    lines.push('', '## Режим сборки', '', notice);
  }

  return `${lines.join('\n')}\n`;
}

function safeFilename(product) {
  const base = String(product || 'plan')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

  return base || 'plan';
}

function handleExport() {
  if (!currentPlan) return;

  const markdown = buildMarkdown(currentPlan, savedChoice);
  const filename = `plan-${safeFilename(currentPlan.brief?.product)}.md`;

  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    resultStatus.textContent = 'Браузер не поддерживает скачивание Markdown.';
    return;
  }

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = objectUrl;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();

  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  resultStatus.textContent = `Markdown скачан: ${filename}. Источник и режим включены в файл.`;
}

function restore() {
  const stored = readStoredState();
  if (!stored) return;

  const choice = normalizeSaved(stored.saved);
  fillForm(formFromBrief(stored.plan.brief) ?? stored.form);
  renderPlan(stored.plan, choice);
  resultStatus.textContent = 'Показан последний сохранённый план из этого браузера.';
}

fillExampleButton.addEventListener('click', handleExample);
form.addEventListener('submit', handleSubmit);
saveActionButton.addEventListener('click', handleSaveAction);
exportButton.addEventListener('click', handleExport);

restore();
