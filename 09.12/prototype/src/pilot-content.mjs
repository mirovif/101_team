export const PILOT_PRICE_RUBLES = 2990;

const CONTACT_BY_CHANNEL = new Map([
  ['telegram', 'Напишите в личные сообщения'],
  ['vk', 'Напишите в сообщения сообщества'],
  ['yandex', 'Откройте карточку товара'],
]);

function readFaqText(value, field, label, maxLength, errors) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    errors.push({ field, message: `${label}: нужен текст до ${maxLength} символов.` });
    return '';
  }
  return value.trim();
}

export function normalizeFaqBrief(brief) {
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

export function buildFaqPost({ question, answer }, channel) {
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

export function postsFor(plan, variant, pilotFaq) {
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
