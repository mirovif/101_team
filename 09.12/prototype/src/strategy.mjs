import { breakEvenOrders, normalizeBrief } from './domain.mjs';
import { selectCase } from './cases.mjs';
import { buildLocalPlan } from './local-plan.mjs';
import { buildCampaignSchedule } from './calendar.mjs';

const MAX_DAY = 14;
const GENERATED_LINK = /https?:\/\/|www\.|\]\(/iu;

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeAction(candidate) {
  if (!candidate || typeof candidate !== 'object') return null;

  const id = cleanText(candidate.id);
  const title = cleanText(candidate.title);
  const detail = cleanText(candidate.detail);
  const day = candidate.day;

  if (!id || !title || !detail) return null;
  if (!Number.isInteger(day) || day < 1 || day > MAX_DAY) return null;

  return { id, day, title, detail };
}

function normalizeGenerated(output, capacity) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return null;
  }

  const strategy = cleanText(output.strategy);
  const examplePost = cleanText(output.examplePost);
  const tracking = cleanText(output.tracking);

  if (!strategy || !examplePost || !tracking) return null;
  if (!Array.isArray(output.actions)) return null;

  const actions = output.actions
    .map(normalizeAction)
    .filter((action) => action !== null)
    .slice(0, capacity);

  if (actions.length === 0) return null;
  if (new Set(actions.map((action) => action.id)).size !== actions.length) return null;
  const text = [strategy, examplePost, tracking, ...actions.flatMap(({ title, detail }) => [title, detail])];
  if (text.some((value) => GENERATED_LINK.test(value))) return null;

  return { strategy, actions, examplePost, tracking };
}

export async function buildPlan(raw, { generate } = {}) {
  const { value: brief, errors } = normalizeBrief(raw);

  if (errors.length > 0) {
    return { errors };
  }

  const selectedCase = selectCase(brief);
  const economics = breakEvenOrders(brief);

  let generated = null;

  if (typeof generate === 'function') {
    try {
      generated = normalizeGenerated(await generate(brief, selectedCase), brief.capacity);
    } catch {
      generated = null;
    }
  }

  const base = { brief, case: selectedCase, economics };
  if (generated && brief.days && generated.actions.length !== brief.capacity) generated = null;
  if (generated) return {
    ...base, mode: 'live', ...generated,
    ...(brief.days ? buildCampaignSchedule(brief.days, generated.actions) : {}),
  };

  const local = buildLocalPlan(brief, selectedCase);
  return {
    ...base,
    mode: 'local',
    ...local,
    ...(brief.days ? buildCampaignSchedule(brief.days, local.actions) : {}),
    localNotice: typeof generate === 'function'
      ? 'Модель не вернула пригодный ответ. План собран локально по брифу.'
      : 'План собран локально по брифу и правилам канала.',
  };
}
