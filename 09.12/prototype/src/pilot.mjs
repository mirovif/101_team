
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildPlan } from './strategy.mjs';

const PILOT_PRICE_RUBLES = 2990;
const TIME_LIMIT = 15 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const SOURCES = new Set(['referral', 'community', 'yandex', 'sofp_event', 'avito_listing', 'vk_ads']);
const VARIANTS = ['A', 'B'];
const CONTACT_BY_CHANNEL = new Map([
  ['telegram', 'Напишите в личные сообщения'],
  ['vk', 'Напишите в сообщения сообщества'],
  ['yandex', 'Откройте карточку товара'],
]);
const REPOSITORY = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const DATE_FORMAT = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function databaseLocation() {
  const localState = process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME ||
    join(homedir(), '.local', 'state');
  return process.env.PILOT_DATA_PATH || join(localState, 'IT Products', 'pilot.sqlite');
}

function outsideRepository(path) {
  const fromRepository = relative(REPOSITORY, path);
  return fromRepository === '..' || fromRepository.startsWith('..' + sep) ||
    isAbsolute(fromRepository);
}

function openDatabase(databasePath) {
  if (!isAbsolute(databasePath) || !outsideRepository(databasePath)) {
    throw new Error('Для базы пилота нужен абсолютный путь вне репозитория.');
  }

  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  const absolutePath = join(realpathSync(dirname(databasePath)), basename(databasePath));
  if (!outsideRepository(absolutePath) || lstatSync(absolutePath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('База пилота должна находиться вне репозитория и не быть ссылкой.');
  }

  const database = new DatabaseSync(absolutePath);
  try {
    database.exec([
      'PRAGMA busy_timeout = 5000;',
      'CREATE TABLE IF NOT EXISTS pilot_session (',
      '  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, source TEXT,',
      "  variant TEXT NOT NULL CHECK (variant IN ('A', 'B')),",
      '  started_at INTEGER, plan_ready_at INTEGER, plan_json TEXT,',
      "  decision TEXT CHECK (decision IN ('approved', 'rejected')),",
      '  decided_at INTEGER, action_id TEXT, action_date TEXT, reason TEXT',
      ') STRICT;',
    ].join('\n'));
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function checkedToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function reply(status, error, errors) {
  return { status, body: { error, ...(errors && { errors }) } };
}

function readFaqText(value, field, label, maxLength, errors) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    errors.push({ field, message: `${label}: нужен текст до ${maxLength} символов.` });
    return '';
  }
  return value.trim();
}

function normalizeFaqBrief(brief) {
  const errors = [];
  const question = readFaqText(brief?.faqQuestion, 'faqQuestion', 'Вопрос покупателя', 160, errors);
  const answer = readFaqText(brief?.faqAnswer, 'faqAnswer', 'Подтверждённый ответ', 400, errors);
  if (errors.length === 0 && answer && !question) {
    errors.push({ field: 'faqQuestion', message: 'Укажите вопрос покупателя для этого ответа.' });
  }
  return { question, answer, errors };
}

function contactFor(channel) {
  return CONTACT_BY_CHANNEL.get(channel) ?? 'Свяжитесь с продавцом';
}

function buildFaqPost({ question, answer }, channel) {
  if (question && answer) {
    return {
      title: 'Ответ на вопрос',
      text: `${question}\n\n${answer}\n\n${contactFor(channel)}, если нужно уточнить детали.`,
      role: 'faq',
      readiness: 'confirmed',
    };
  }

  return {
    title: 'Уточнить перед публикацией',
    text: question
      ? `${question}\n\nУточните и подтвердите ответ по данным о товаре.`
      : 'Укажите частый вопрос покупателя и подтверждённый ответ.',
    role: 'needs-confirmation',
    readiness: 'needs-confirmation',
  };
}

function postsFor(plan, variant, pilotFaq) {
  const posts = [{ title: 'Первый пост', text: plan.examplePost }];
  if (variant === 'A') return posts;

  const product = plan.brief.product;
  const contact = contactFor(plan.brief.channel);
  return posts.concat(
    pilotFaq ?? {
      title: 'Ответ на вопрос',
      text: `Как уточнить условия заказа на товар «${product}»? ${contact}, чтобы проверить актуальное наличие и способы получения.`,
    },
    {
      title: 'Напоминание о товаре',
      text: 'Присматриваетесь к товару «' + product + '»?\n\n' +
        (plan.brief.offer ? plan.brief.offer + '\n\n' : '') +
        `${contact}, чтобы оформить заказ.`,
    },
  );
}

function responseFor(row, now) {
  const storedPlan = row.plan_json === null ? null : JSON.parse(row.plan_json);
  const { pilotFaq, ...plan } = storedPlan ?? {};
  const elapsedMs = Math.max(0, (row.decided_at ?? now) - row.started_at);
  const decision = row.decision === 'approved'
    ? { actionId: row.action_id, actionDate: row.action_date }
    : row.decision === 'rejected'
      ? { ...(row.reason && { reason: row.reason }) }
      : null;

  return {
    status: 200,
    body: {
      status: row.decision ?? (storedPlan ? 'plan_ready' : 'started'),
      variant: row.variant,
      startedAt: new Date(row.started_at).toISOString(),
      deadlineAt: new Date(row.started_at + TIME_LIMIT).toISOString(),
      elapsedMs,
      within15Minutes: elapsedMs <= TIME_LIMIT,
      plan: storedPlan ? plan : null,
      posts: storedPlan ? postsFor(plan, row.variant, pilotFaq) : [],
      decision,
    },
  };
}

function validActionDate(date, timestamp, days = 14) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) return false;

  const earliest = DATE_FORMAT.format(timestamp);
  const latest = DATE_FORMAT.format(timestamp + (days - 1) * DAY);
  return date >= earliest && date <= latest;
}

function recordDecision(database, row, payload, timestamp) {
  if (row.plan_ready_at === null) return reply(409, 'Сначала получите план.');

  const { decision, actionId, actionDate } = payload;
  if (decision !== 'approved' && decision !== 'rejected') {
    return reply(422, 'Выберите утверждение или отказ.');
  }

  const reason = typeof payload.reason === 'string' ? payload.reason.trim() || null : null;
  if (row.decision !== null) {
    const same = decision === row.decision && (
      decision === 'approved' ? actionId === row.action_id && actionDate === row.action_date
        : reason === row.reason
    );
    return same ? responseFor(row, timestamp) : reply(409, 'Решение уже сохранено.');
  }

  if (decision === 'approved') {
    const plan = JSON.parse(row.plan_json);
    if (!plan.actions.some(action => action.id === actionId)) {
      return reply(422, 'Выберите первое действие из плана.');
    }
    if (!validActionDate(actionDate, timestamp, plan.brief.days)) {
      return reply(422, `Выберите действительную дату в пределах ${plan.brief.days ?? 14} дней по Москве.`);
    }
  } else if (
    (payload.reason !== undefined && typeof payload.reason !== 'string') ||
    (reason && reason.length > 240)
  ) {
    return reply(422, 'Укажите причину текстом длиной до 240 символов.');
  }

  const updated = database.prepare([
    'UPDATE pilot_session',
    'SET decision = ?, decided_at = ?, action_id = ?, action_date = ?, reason = ?',
    'WHERE id = ? AND decision IS NULL RETURNING *',
  ].join(' ')).get(
    decision,
    timestamp,
    decision === 'approved' ? actionId : null,
    decision === 'approved' ? actionDate : null,
    decision === 'rejected' ? reason : null,
    row.id,
  );

  if (updated) return responseFor(updated, timestamp);
  const recorded = database.prepare('SELECT * FROM pilot_session WHERE id = ?').get(row.id);
  return recordDecision(database, recorded, payload, timestamp);
}

export function createPilot({ databasePath = databaseLocation(), now = Date.now, faqMode = 'grounded' } = {}) {
  return async (step, payload) => {
    const token = checkedToken(payload?.token);
    if (!token) return reply(404, 'Приглашение не найдено.');

    const database = openDatabase(databasePath);
    try {
      const byToken = database.prepare('SELECT * FROM pilot_session WHERE token_hash = ?');
      const hash = hashToken(token);
      const row = byToken.get(hash);
      if (!row) return reply(404, 'Приглашение не найдено.');

      const timestamp = now();
      if (step === 'start') {
        if (row.started_at !== null) return responseFor(row, timestamp);
        const started = database.prepare([
          'UPDATE pilot_session SET started_at = ?',
          'WHERE id = ? AND started_at IS NULL RETURNING *',
        ].join(' ')).get(timestamp, row.id);
        return responseFor(started ?? byToken.get(hash), timestamp);
      }

      if (row.started_at === null) return reply(409, 'Сначала начните участие.');
      if (step === 'decision') return recordDecision(database, row, payload, timestamp);
      if (row.plan_ready_at !== null) return responseFor(row, timestamp);

      const faq = faqMode === 'legacy' ? null : normalizeFaqBrief(payload.brief);
      if (faq?.errors.length) return reply(422, 'Проверьте бриф.', faq.errors);

      const plan = await buildPlan({ ...payload.brief, strategyCost: PILOT_PRICE_RUBLES });
      if (plan.errors) return reply(422, 'Проверьте бриф.', plan.errors);

      const storedPlan = faq && row.variant === 'B'
        ? { ...plan, pilotFaq: buildFaqPost(faq, plan.brief.channel) }
        : plan;
      const ready = database.prepare([
        'UPDATE pilot_session SET plan_ready_at = ?, plan_json = ?',
        'WHERE id = ? AND plan_ready_at IS NULL RETURNING *',
      ].join(' ')).get(timestamp, JSON.stringify(storedPlan), row.id);
      return responseFor(ready ?? byToken.get(hash), timestamp);
    } finally {
      database.close();
    }
  };
}

function issueInvites(database, count, source) {
  const assignments = Array.from({ length: count }, (_, index) => VARIANTS[index % 2]);
  if (count % 2) assignments[count - 1] = VARIANTS[randomInt(2)];
  for (let index = count - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [assignments[index], assignments[other]] = [assignments[other], assignments[index]];
  }

  database.exec('BEGIN IMMEDIATE');
  try {
    const insert = database.prepare('INSERT INTO pilot_session (id, token_hash, source, variant) VALUES (?, ?, ?, ?)');
    const tokens = assignments.map(variant => {
      const token = randomBytes(32).toString('base64url');
      insert.run(randomUUID(), hashToken(token), source, variant);
      return token;
    });
    database.exec('COMMIT');
    return tokens;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function aggregateResults(database, timestamp) {
  const rows = database.prepare([
    'SELECT id, source, variant, started_at, plan_ready_at, decision, decided_at,',
    'action_id, action_date, reason FROM pilot_session ORDER BY started_at, id',
  ].join(' ')).all();
  const groups = Object.fromEntries(VARIANTS.map(variant => [variant, {
    started: 0, planReady: 0, approvedWithin15Minutes: 0, lateApprovals: 0, rejected: 0,
  }]));
  const sessions = [];

  for (const row of rows) {
    if (row.started_at === null) continue;
    const counts = groups[row.variant];
    const elapsedMs = Math.max(0, (row.decided_at ?? timestamp) - row.started_at);
    const within15Minutes = elapsedMs <= TIME_LIMIT;

    counts.started++;
    if (row.plan_ready_at !== null) counts.planReady++;
    if (row.decision === 'approved') {
      if (within15Minutes) counts.approvedWithin15Minutes++;
      else counts.lateApprovals++;
    }
    if (row.decision === 'rejected') counts.rejected++;

    const events = [{ type: 'start', at: new Date(row.started_at).toISOString() }];
    if (row.plan_ready_at !== null) {
      events.push({ type: 'plan_ready', at: new Date(row.plan_ready_at).toISOString() });
    }
    if (row.decision !== null) {
      events.push({
        type: row.decision,
        at: new Date(row.decided_at).toISOString(),
        elapsedMs,
        within15Minutes,
        ...(row.action_id && { actionId: row.action_id, actionDate: row.action_date }),
        ...(row.reason && { reason: row.reason }),
      });
    }
    sessions.push({ id: row.id, source: row.source, variant: row.variant, events });
  }

  return { invited: rows.length, groups, sessions };
}

function runCli(args) {
  const [command, count, source, ...extras] = args;
  const invite = command === 'invite' &&
    typeof count === 'string' && /^(?:[1-9]|[1-9]\d|100)$/.test(count) &&
    (source === undefined || SOURCES.has(source)) && extras.length === 0;
  const results = command === 'results' && args.length === 1;
  if (!invite && !results) {
    throw new Error('Команды: invite N [referral|community|yandex|sofp_event|avito_listing|vk_ads] (1–100) или results.');
  }

  const database = openDatabase(databaseLocation());
  try {
    if (invite) console.log(issueInvites(database, Number(count), source ?? null).join('\n'));
    else console.log(JSON.stringify(aggregateResults(database, Date.now()), null, 2));
  } finally {
    database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
