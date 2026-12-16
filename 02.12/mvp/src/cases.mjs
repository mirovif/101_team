const CASE_URL =
  'https://b2b.yandex.ru/adv/solutions/cases/kc-nemeckaya-obuv-povysil-effektivnost-reklamy-uluchshiv-fid';

const CASE_LIBRARY = [
  {
    id: 'kc-nemeckaya-obuv',
    channel: 'yandex',
    title: 'KC-Немецкая обувь: полнота сведений в товарных объявлениях',
    url: CASE_URL,
    observation:
      'Автор кейса описывает повышение эффективности рекламы за счёт работы с полнотой сведений о товаре: размер, материал и цвет указаны явно.',
    transfer:
      'Для одной модели приём переносится так: сверить размер, материал и цвет в карточке товара, затем использовать эти же сведения в публикации и рекламном объявлении.',
    limitation:
      'Это кейс товарных объявлений крупного обувного магазина. Перенос в другой канал и в небольшой магазин требует собственной проверки, а результаты кампании остаются результатами автора кейса.',
  },
];

function publicCard(card) {
  const { channel, ...rest } = card;
  return { ...rest };
}

export function selectCase(brief = {}) {
  const channel =
    typeof brief.channel === 'string' ? brief.channel.trim().toLowerCase() : '';
  const product = typeof brief.product === 'string' ? brief.product : '';
  if (!/обув|кроссов|ботин|кеды|туфл|сапог|лофер|сандал/iu.test(product)) return null;

  const card = CASE_LIBRARY.find((entry) => entry.channel === channel);
  return card ? publicCard(card) : null;
}
