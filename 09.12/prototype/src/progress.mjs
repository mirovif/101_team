import { generateCampaign } from './campaign.mjs';

const metricFields = ['orders', 'inquiries', 'visits'];
const metricNames = { orders: 'заказам', inquiries: 'обращениям', visits: 'визитам' };
const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2 });

function optionalNumber(source, integer, maximum) {
  if (source == null || (typeof source === 'string' && !source.trim())) return null;
  if (!['string', 'number'].includes(typeof source)) return NaN;
  const text = String(source).trim().replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return NaN;
  const value = Number(text);
  return value <= maximum && (!integer || Number.isInteger(value)) ? value : NaN;
}

export function normalizeProgressEntry(input, campaign) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];
  const day = optionalNumber(raw.day, true, campaign.brief.days);
  if (day == null || !Number.isFinite(day) || day < 1) {
    errors.push({ field: 'day', message: 'Выберите день кампании.' });
  }
  const entry = { day };
  for (const field of [...metricFields, 'spend']) {
    const value = optionalNumber(raw[field], field !== 'spend', field === 'spend' ? 1_000_000_000 : 1_000_000);
    if (value !== null && !Number.isFinite(value)) {
      errors.push({ field, message: field === 'spend' ? 'Укажите расходы в рублях от 0 до 1 000 000 000.' : 'Укажите целое число от 0 до 1 000 000.' });
    }
    entry[field] = value;
  }
  const note = raw.note ?? '';
  if (typeof note !== 'string' || note.length > 1200) {
    errors.push({ field: 'note', message: 'Комментарий должен быть текстом до 1 200 символов.' });
  }
  entry.note = typeof note === 'string' ? note.trim() : '';
  if (!errors.length && !entry.note && [...metricFields, 'spend'].every(field => entry[field] === null)) {
    errors.push({ field: 'progress', message: 'Укажите хотя бы один результат, расход или комментарий за день.' });
  }
  return { entry, errors };
}

export function summarizeProgress(campaign) {
  const reports = campaign.progress ?? [];
  const totals = {};
  const knownCounts = {};
  for (const field of metricFields) {
    const known = reports.filter(row => Number.isFinite(row[field]));
    totals[field] = known.reduce((sum, row) => sum + row[field], 0);
    knownCounts[field] = known.length;
  }
  const spending = reports.filter(row => Number.isFinite(row.spend));
  const spentCents = spending.reduce((sum, row) => sum + Math.round(row.spend * 100), 0);
  const videoCents = (campaign.videoPlan ?? []).reduce((sum, item) => {
    return sum + (Number.isFinite(item.limitRub) ? Math.max(0, Math.round(item.limitRub * 100)) : 0);
  }, 0);
  const budgetCents = Math.round(campaign.brief.budget * 100);
  const lastDay = reports.reduce((last, row) => Math.max(last, row.day), 0);
  return {
    totals, knownCounts,
    spent: spentCents / 100,
    videoReserved: videoCents / 100,
    remaining: Math.max(0, budgetCents - spentCents - videoCents) / 100,
    overBudget: spentCents + videoCents > budgetCents,
    unknownSpendDays: reports.length - spending.length,
    lastDay,
    reportedDays: reports.length,
    unreportedDays: lastDay - reports.length,
    objective: campaign.brief.objective ?? 'orders',
  };
}

export function recordProgress(campaign, entry) {
  const progress = [...(campaign.progress ?? []).filter(row => row.day !== entry.day), entry].sort((a, b) => a.day - b.day);
  const updated = { ...campaign, progress };
  return { ...updated, progressSummary: summarizeProgress(updated) };
}

function resultText(campaign, summary) {
  const metric = summary.objective;
  const known = summary.knownCounts[metric];
  if (!known) return 'По выбранной цели пока нет числовых данных. Сначала отметьте результаты и проверьте, как узнаёте источник обращений.';
  if (metric === 'orders' && summary.totals.inquiries > 0 && summary.totals.orders === 0 && summary.knownCounts.orders > 0) {
    return 'Обращения есть, оплаченные заказы пока не зафиксированы. Проверьте путь заказа с телефона, ответы на вопросы и доступность контакта перед следующим выходом.';
  }
  if (summary.totals[metric] === 0) {
    return 'В отмеченные дни отклик по выбранной цели пока не зафиксирован. Упростите сообщение до товара, цены и одного понятного следующего шага. Проверьте доступ к нужной аудитории.';
  }
  return `По ${metricNames[metric]} отмечено ${summary.totals[metric]} из целевых ${campaign.brief.quantity}. Сравните источники этих результатов перед повтором размещения.`;
}

function fallbackPost(campaign, post) {
  const { brief } = campaign;
  const objective = brief.objective ?? 'orders';
  const action = brief.orderPath
    ? 'Следующий шаг — ' + brief.orderPath
    : 'Подробности можно уточнить у продавца перед покупкой.';
  const title = objective === 'visits' ? 'Как нас найти' : objective === 'inquiries' ? 'Что хотите узнать о предложении?' : 'Как оформить заказ';
  const facts = [brief.product + ' — ' + currency.format(brief.price) + '.', brief.details].filter(Boolean).join(' ');
  return { ...post, title, text: facts + '\n\n' + action + '\n\nЕсли выбираете впервые, начните с тех условий, которые важны именно вам.' };
}

export async function optimizeCampaign(campaign, { generate = generateCampaign } = {}) {
  const progressSummary = summarizeProgress(campaign);
  if (!progressSummary.reportedDays) {
    throw Object.assign(new Error('Сначала отметьте результаты хотя бы одного дня.'), { code: 'invalid' });
  }
  const { lastDay, remaining, objective, totals, knownCounts } = progressSummary;
  const publishedDays = new Set((campaign.telegramPublications || [])
    .filter(item => ['sending','sent','uncertain'].includes(item.status)).map(item => item.day));
  const pastPosts = campaign.posts.filter(post => post.day <= lastDay || publishedDays.has(post.day));
  const futurePosts = campaign.posts.filter(post => post.day > lastDay && !publishedDays.has(post.day));
  const diagnostic = resultText(campaign, progressSummary);
  if (!futurePosts.length) {
    const summary = 'Кампания завершена. Итог по отмеченным данным. ' + diagnostic;
    return {
      ...campaign, progressSummary, strategy: summary,
      budgetPlan: [{ label: 'Остаток бюджета по указанным фактам', amount: remaining }],
      launchPlan: {
        steps: [
          { title: 'Сопоставить результаты', detail: diagnostic },
          { title: 'Зафиксировать расходы', detail: 'По указанным расходам и лимитам видео осталось ' + currency.format(remaining) + '.' },
        ],
        metric: 'Сведите результаты по источникам и отметьте неизвестные показатели перед следующим запуском.',
        checks: progressSummary.unreportedDays ? ['Дополнить записи за пропущенные дни для полного итога.'] : [],
      },
      optimization: { throughDay: lastDay, mode: 'complete', notice: 'Период завершён. Подготовлен итог по вашим записям.', summary, updatedDays: [] },
    };
  }
  const feedback = {
    throughDay: lastDay, originalDays: campaign.brief.days,
    originalTarget: campaign.brief.quantity, objective, totals, knownCounts,
    remainingTargetKnown: Math.max(0, campaign.brief.quantity - totals[objective]),
    remainingBudget: remaining, spentKnown: progressSummary.spent,
    videoReserved: progressSummary.videoReserved,
    unknownSpendDays: progressSummary.unknownSpendDays,
    dailyReports: campaign.progress,
    futureDays: futurePosts.map(post => post.day),
    diagnostic,
  };
  let generated;
  try {
    generated = await generate({ ...campaign.brief, days: futurePosts.length, budget: remaining }, { feedback });
  } catch { /* The full original plan remains available when the model fails. */ }
  const valid = generated?.mode === 'live' && Array.isArray(generated.posts)
    && generated.posts.length === futurePosts.length
    && generated.posts.every((post, index) => post.day === index + 1 && typeof post.text === 'string' && typeof post.title === 'string');
  const adapted = valid
    ? generated.posts.map((post, index) => ({ ...post, day: futurePosts[index].day }))
    : [fallbackPost(campaign, futurePosts[0]), ...futurePosts.slice(1)];
  const budgetText = `По указанным расходам и лимитам видео осталось ${currency.format(remaining)}.`;
  const checks = [];
  if (progressSummary.unreportedDays) checks.push('Дополнить записи за пропущенные дни. Их расходы и результаты пока неизвестны.');
  if (progressSummary.unknownSpendDays) checks.push('Уточнить расходы за дни без указанной суммы. Остаток рассчитан только по известным расходам.');
  if (knownCounts[objective] < progressSummary.reportedDays) checks.push('Дополнить неизвестные результаты по выбранной цели. Пустое поле не считается нулём.');
  const summary = diagnostic + ' ' + budgetText;
  return {
    ...campaign,
    posts: [...pastPosts, ...adapted].sort((a,b) => a.day - b.day),
    strategy: valid ? generated.strategy + '\n\n' + summary : summary,
    budgetPlan: [{ label: remaining ? 'Остаток на будущие действия после проверки отклика' : 'Доступный бюджет на новые действия', amount: remaining }],
    launchPlan: {
      steps: [
        { title: 'Проверить фактический отклик', detail: diagnostic },
        { title: 'Подготовить следующий выход', detail: 'Используйте будущие тексты и подтверждённый способ обращения. Сопоставьте следующее размещение с вопросами из ваших записей.' },
        { title: 'Контролировать оставшийся бюджет', detail: remaining ? budgetText + ' Согласуйте цену и полезность следующего действия перед расходом.' : 'Для новых действий используйте свою площадку и доступные бесплатные рекомендации. Сначала проверьте сообщение и путь клиента.' },
      ],
      metric: `Общая цель кампании на ${campaign.brief.days} дней — ${campaign.brief.quantity}. По ${metricNames[objective]} известно ${totals[objective]}. Числовые данные указаны за ${knownCounts[objective]} дн. из ${progressSummary.reportedDays} отмеченных. Продолжайте записывать источник каждого результата.`,
      checks,
    },
    progressSummary,
    optimization: {
      throughDay: lastDay, mode: valid ? 'live' : 'rules',
      notice: valid ? 'Будущие тексты и стратегия обновлены нейросетью по вашим результатам.' : 'Будущий первый текст и рекомендации обновлены по правилам. Нейросеть не вернула полный ответ.',
      summary, updatedDays: valid ? adapted.map(post => post.day) : [adapted[0].day],
    },
  };
}
