const stageNames = ['Начало', 'Середина', 'Финал'];

export function groupDays(days) {
  const stages = stageNames.map(label => ({ label, days: [] }));
  for (const [index, day] of days.entries()) {
    const position = index / Math.max(1, days.length - 1);
    stages[Math.round(position * 2)].days.push(day);
  }
  return stages.filter(stage => stage.days.length);
}

function dayKeydown(event) {
  const row = event.target.closest('.day-row');
  if (!row || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  const list = event.currentTarget;
  const rows = [...list.querySelectorAll('.day-row')];
  const index = rows.indexOf(row);
  const destinations = {
    ArrowUp: index - 1, ArrowLeft: index - 1,
    ArrowDown: index + 1, ArrowRight: index + 1,
    Home: 0, End: rows.length - 1,
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  const next = rows[Math.max(0, Math.min(destinations[event.key], rows.length - 1))];
  const day = next.dataset.day;
  next.click();
  const current = [...list.querySelectorAll('.day-row')].find(button => button.dataset.day === day);
  current?.focus({ preventScroll: true });
  current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function decorateVariant({ design, selectedDay }) {
  const list = document.getElementById('day-list');
  if (!list) return;
  const rows = [...list.querySelectorAll('.day-row')];
  if (design === 'studio' || design === 'garden') {
    const fragment = document.createDocumentFragment();
    for (const { label, days } of groupDays(rows)) {
      const section = document.createElement('div');
      section.className = 'variant-stage';
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', label);
      const title = document.createElement('p');
      title.className = 'variant-stage-title';
      title.textContent = label;
      title.setAttribute('aria-hidden', 'true');
      section.append(title, ...days);
      fragment.append(section);
    }
    list.replaceChildren(fragment);
  } else if (list.querySelector('.variant-stage')) {
    list.replaceChildren(...rows);
  }
  for (const row of rows) {
    if (Number(row.dataset.day) === Number(selectedDay)) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
  list.addEventListener('keydown', dayKeydown);
}
