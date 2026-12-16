const objectives = {
  orders: { forms: ['заказ', 'заказа', 'заказов'], count: 'оплаченные заказы' },
  inquiries: { forms: ['обращение', 'обращения', 'обращений'], count: 'новые обращения о товаре' },
  visits: { forms: ['визит', 'визита', 'визитов'], count: 'визиты, которые удалось связать с публикацией' },
};

function countForm(number, forms) {
  const last = number % 10;
  const teens = number % 100 >= 11 && number % 100 <= 14;
  if (!teens && last === 1) return forms[0];
  if (!teens && last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

export function campaignObjective(brief) {
  const { forms, count } = objectives[brief.objective ?? 'orders'];
  return { target: countForm(brief.quantity, forms), count };
}

export function campaignBudget(brief) {
  const total = Math.round(100 * brief.budget);
  if (total === 0) return [{ label: 'Органическое продвижение и проверка отклика', amount: 0 }];
  if (brief.channelState !== 'existing') {
    return [{ label: 'Резерв до выбора площадки и проверки её аудитории', amount: total / 100 }];
  }
  const trial = Math.min(Math.round(total / 2), 200000);
  return [
    { label: 'Лимит на пробное размещение после согласования цены', amount: trial / 100 },
    { label: 'Резерв до оценки отклика первого размещения', amount: (total - trial) / 100 },
  ];
}

export function campaignLaunchPlan(brief) {
  const { count, target } = campaignObjective(brief);
  const geography = brief.location ? `Ориентируйтесь на покупателей в зоне «${brief.location}».` : 'Сначала уточните, откуда бизнес может принять покупателя или заказ.';
  const route = brief.orderPath ? `Следующий шаг покупателя — ${brief.orderPath}.` : 'До размещения выберите и проверьте следующий шаг покупателя.';
  const distribution = brief.channelState === 'existing'
    ? 'Начните со своей площадки. Выберите один материал для пробного размещения там, где есть подходящие покупатели.'
    : 'Сначала найдите доступ к аудитории. Выберите подходящее сообщество или предложите партнёру взаимную рекомендацию, проверьте условия размещения.';
  const materials = brief.resources
    ? `Материалы по вашему описанию — ${brief.resources}. Используйте доступное, недостающее подготовьте перед публикацией.`
    : 'Подготовьте одно понятное фото или описание продукта, цену и способ заказа.';
  const time = brief.timeMinutes == null
    ? 'Заранее выделите время на публикацию и ответы покупателям.'
    : `Ориентир — ${brief.timeMinutes} ${countForm(brief.timeMinutes, ['минута', 'минуты', 'минут'])} в день. Используйте готовые тексты. Выделите доступное время на размещение и ответы покупателям.`;
  const concern = brief.customerConcern
    ? `Разберите сомнение покупателя «${brief.customerConcern}» через подтверждённые условия. Если точного ответа пока нет, узнайте его у владельца до публикации.`
    : 'Соберите вопросы после первого выхода и используйте подтверждённые ответы в следующих публикациях.';
  const capacity = brief.capacity == null
    ? ''
    : `За период бизнес может выполнить до ${brief.capacity} заказов. Учитывайте этот предел при согласовании новых заказов.`;
  const baseline = brief.currentVolume == null
    ? 'Зафиксируйте стартовые показатели перед первым выходом.'
    : `Для сравнения за предыдущий такой же период указано ${brief.currentVolume}.`;
  const metric = `Цель за период (${brief.days} дн.) — ${brief.quantity} ${target}. Считайте ${count}. ${baseline} Записывайте источник каждого результата. Цель служит ориентиром для проверки.`;
  const followup = brief.budget === 0
    ? 'После первого выхода сопоставьте обращения и результаты с источником. Выберите бесплатный повтор темы, которая вызвала полезный отклик. Продолжайте учитывать результаты по каждому выходу.'
    : 'После первого выхода сопоставьте обращения и результаты с источником. Платное размещение согласуйте по фактической цене. Резерв используйте после проверки, что площадка и сообщение дают полезный отклик.';
  const checks = [];
  if (!brief.location) checks.push('Уточнить географию и доступный способ получения товара.');
  if (!brief.orderPath) checks.push('Выбрать следующий шаг покупателя и пройти его с телефона до конца.');
  if (brief.channelState !== 'existing') checks.push('Проверить, где уже есть нужные покупатели и на каких условиях можно разместиться.');
  if (!brief.resources) checks.push('Подтвердить, какие фото и материалы можно использовать.');
  if (brief.timeMinutes == null) checks.push('Определить, кто публикует материалы и отвечает покупателям.');
  if (brief.capacity == null && (brief.objective ?? 'orders') === 'orders') checks.push('Уточнить, сколько заказов бизнес сможет выполнить за период.');
  if (brief.currentVolume == null) checks.push('Записать исходное число результатов за сопоставимый период.');
  return {
    steps: [
      { title: 'Проверить предложение и следующий шаг', detail: [geography, route, capacity].filter(Boolean).join(' ') },
      { title: 'Найти первое размещение', detail: distribution },
      { title: 'Подготовить посильную серию', detail: `${materials} ${time} ${concern}` },
      { title: 'Сверить отклик перед повтором', detail: followup },
    ],
    metric,
    checks,
  };
}
