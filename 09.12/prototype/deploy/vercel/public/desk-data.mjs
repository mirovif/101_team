export function chooseDesign(value) {
  return ["editorial", "archive", "studio", "garden", "poster"].includes(value)
    ? value
    : "editorial";
}
export function dayLabel(number) {
  const last = number % 10;
  const teen = number % 100 >= 11 && number % 100 <= 14;
  const word =
    teen || last === 0 || last >= 5 ? "дней" : last === 1 ? "день" : "дня";
  return `${number} ${word}`;
}
export const channelNames = {
  telegram: "Telegram",
  vk: "ВКонтакте",
  yandex: "Яндекс",
};
export const money = (value) =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);

export const objectiveCopy = {
  orders: {
    forms: ["заказ", "заказа", "заказов"],
    question: "Сколько заказов хотите получить?",
    baseline: "Сколько заказов обычно получаете за такой же период?",
  },
  inquiries: {
    forms: ["обращение", "обращения", "обращений"],
    question: "Сколько обращений хотите получить?",
    baseline: "Сколько обращений обычно получаете за такой же период?",
  },
  visits: {
    forms: ["визит", "визита", "визитов"],
    question: "Сколько визитов хотите получить?",
    baseline: "Сколько визитов обычно бывает за такой же период?",
  },
};

export function targetText(brief) {
  const { forms } = objectiveCopy[brief.objective] || objectiveCopy.orders;
  const last = brief.quantity % 10;
  const teen = brief.quantity % 100 >= 11 && brief.quantity % 100 <= 14;
  const form =
    teen || last === 0 || last >= 5
      ? forms[2]
      : last === 1
        ? forms[0]
        : forms[1];
  return brief.quantity + " " + form;
}

export function campaignMarkdown(campaign) {
  const { brief, strategy, posts, budgetPlan } = campaign;
  const context = [
    "Цель — " + targetText(brief),
    brief.location && "География — " + brief.location,
    brief.orderPath && "Следующий шаг покупателя — " + brief.orderPath,
    brief.customerConcern && "Вопрос покупателя — " + brief.customerConcern,
    brief.resources && "Готовые материалы — " + brief.resources,
    brief.timeMinutes &&
      "Время на продвижение в день — " + brief.timeMinutes + " мин",
    brief.capacity && "Возможности за период — " + brief.capacity + " заказов",
    brief.currentVolume != null &&
      "Текущий результат за такой же период — " + brief.currentVolume,
  ].filter(Boolean);
  return [
    "# " + brief.product,
    "",
    `${dayLabel(brief.days)} · ${channelNames[brief.channel]} · Бюджет ${money(brief.budget)}`,
    ...context,
    "",
    "## Стратегия",
    "",
    strategy,
    "",
    ...(campaign.launchPlan?.steps || []).flatMap((step) => [
      "### " + step.title,
      "",
      step.detail,
      "",
    ]),
    ...(campaign.launchPlan?.metric
      ? ["### Что отслеживать", "", campaign.launchPlan.metric, ""]
      : []),
    ...(campaign.launchPlan?.checks?.length
      ? [
          "### Проверить перед запуском",
          "",
          ...campaign.launchPlan.checks.map((text) => "- " + text),
        ]
      : []),
    "",
    ...budgetPlan.map((item) => `- ${item.label} — ${money(item.amount)}`),
    "",
    ...posts.flatMap((post) => [
      `## День ${post.day}. ${post.title}`,
      "",
      post.text,
      "",
    ]),
    ...(campaign.videoPlan?.length
      ? [
          "## ИИ-видео в плане",
          "",
          ...campaign.videoPlan.flatMap((video) => [
            `### День ${video.day} · Higgsfield`,
            `Лимит — ${money(video.limitRub)} · ${video.durationSeconds} с · ${video.aspectRatio} · ${video.status}`,
            video.prompt,
            "",
          ]),
        ]
      : []),
    ...(campaign.progress?.length
      ? [
          "## Результаты по дням",
          "",
          ...campaign.progress.flatMap((report) => [
            "### День " + report.day,
            "Заказы — " + (report.orders ?? "не указано"),
            "Обращения — " + (report.inquiries ?? "не указано"),
            "Визиты — " + (report.visits ?? "не указано"),
            "Расходы на размещения — " +
              (report.spend == null ? "не указано" : money(report.spend)),
            report.note || "",
            "",
          ]),
        ]
      : []),
  ].join("\n");
}
export function videoBrief(campaign, day) {
  const post = campaign.posts.find((post) => post.day === day);
  if (!post) return "";
  return [
    "Бриф для видеогенерации",
    "",
    "Товар — " + campaign.brief.product,
    "Аудитория — " + campaign.brief.audience,
    "Площадка — " + channelNames[campaign.brief.channel],
    ...(campaign.brief.location
      ? ["География — " + campaign.brief.location]
      : []),
    ...(campaign.brief.orderPath
      ? ["Следующий шаг покупателя — " + campaign.brief.orderPath]
      : []),
    `День ${day}. ${post.title}`,
    "",
    post.text,
    "",
    "Факты о товаре — " +
      (campaign.brief.details || "Только название и цена из брифа"),
    "Используйте факты из брифа. Согласуйте формат, хронометраж, сценарий и стоимость перед генерацией.",
  ].join("\n");
}
