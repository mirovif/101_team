const byId = (id) => document.getElementById(id);
const inviteField = byId('invite');
const startForm = byId('pilot-start');
const briefForm = byId('pilot-brief');
const decisionForm = byId('pilot-decision');
const errorNode = byId('pilot-error');
const statusNode = byId('pilot-status');
const actionField = byId('pilot-action');
const dateField = byId('pilot-date');
const reasonField = byId('pilot-reason');

inviteField.value = new URLSearchParams(location.search).get('invite') ?? '';
let token = '';
let inFlight = false;

function showError(message) {
  errorNode.textContent = message;
  errorNode.hidden = !message;
  if (message) errorNode.scrollIntoView({ block: 'nearest' });
}

function textNode(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function render(state) {
  startForm.hidden = true;
  byId('pilot-intro').hidden = true;
  briefForm.hidden = state.status !== 'started';
  statusNode.textContent = state.status === 'started'
    ? 'Задание началось. Заполните бриф и оцените, сможете ли выполнить предложенный план.'
    : 'Бриф обработан.';
  if (!state.plan) return;

  const { plan, posts } = state;
  byId('pilot-placeholder').hidden = true;
  byId('pilot-plan').hidden = false;
  byId('pilot-strategy').textContent = plan.strategy;
  const caseNode = byId('pilot-case');
  caseNode.replaceChildren();
  if (plan.case?.url?.startsWith('https://')) {
    const link = textNode('a', plan.case.title);
    link.href = plan.case.url;
    caseNode.append(link);
  }
  byId('pilot-economics').textContent = plan.economics.status === 'computed'
    ? `Порог окупаемости в учебном расчёте — ${plan.economics.orders} доп. заказов.`
    : 'Порог окупаемости можно рассчитать при положительной марже с заказа.';
  byId('pilot-actions').replaceChildren(...plan.actions.map((action) => {
    const item = textNode('li', '', 'action-item');
    const detail = document.createElement('div');
    detail.append(textNode('strong', action.title), textNode('p', action.detail));
    item.append(textNode('span', `День ${action.day}`, 'day-chip'), detail);
    return item;
  }));
  byId('pilot-posts').replaceChildren(...posts.map(({ title, text, readiness }) => {
    const article = document.createElement('article');
    if (readiness === 'needs-confirmation') article.className = 'notice';
    article.append(textNode('h4', title), textNode('p', text, 'text-block'));
    return article;
  }));
  byId('pilot-tracking').textContent = plan.tracking;
  actionField.replaceChildren(...plan.actions.map((action) => {
    const option = textNode('option', action.title);
    option.value = action.id;
    return option;
  }));
  decisionForm.hidden = state.status !== 'plan_ready';
  if (state.status === 'approved') {
    byId('pilot-outcome').textContent = `План утверждён. Дата первого действия — ${state.decision.actionDate.split('-').reverse().join('.')}.`;
  } else if (state.status === 'rejected') {
    byId('pilot-outcome').textContent = 'Ответ сохранён.';
  }
  byId('pilot-result').focus();
}

async function submit(path, payload) {
  if (inFlight) return;
  inFlight = true;
  showError('');
  const buttons = [...document.querySelectorAll('form button')];
  for (const button of buttons) button.disabled = true;
  try {
    const response = await fetch(`/api/pilot/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, ...payload }),
    });
    const data = await response.json();
    if (!response.ok) {
      const details = data.errors?.map?.(({ message }) => message).filter(Boolean).join(' ');
      throw new Error(details || data.error || 'Проверьте данные и повторите.');
    }
    render(data);
    if (path === 'start') {
      const address = new URL(location.href);
      address.searchParams.set('invite', token);
      history.replaceState(null, '', address);
      try { sessionStorage.setItem('pilot-invite', token); } catch { /* Optional on refresh. */ }
    }
  } catch (error) {
    showError(error.message);
  } finally {
    for (const button of buttons) button.disabled = false;
    inFlight = false;
  }
}

startForm.addEventListener('submit', (event) => {
  event.preventDefault();
  token = inviteField.value.trim();
  if (token) submit('start');
});

briefForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submit('plan', { brief: Object.fromEntries(new FormData(briefForm)) });
});

decisionForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!dateField.value) {
    showError('Укажите дату первого действия.');
    dateField.focus();
    return;
  }
  submit('decision', {
    decision: 'approved', actionId: actionField.value, actionDate: dateField.value,
  });
});

byId('pilot-reject').addEventListener('click', () => {
  submit('decision', { decision: 'rejected', reason: reasonField.value.trim() });
});

try {
  if (inviteField.value && sessionStorage.getItem('pilot-invite') === inviteField.value) {
    token = inviteField.value;
    submit('start');
  }
} catch { /* Use the start button if browser storage is unavailable. */ }
