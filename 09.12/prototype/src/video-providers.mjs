export function buildVideoBrief(campaign, day) {
  const post = campaign.posts.find(post => post.day === day);
  if (!post) throw new RangeError('На этот день нет поста.');
  const { product, audience } = campaign.brief;
  const { title, text, channel } = post;
  return { product, audience, day, title, text, channel };
}

export function createVideoRegistry() {
  const providers = new Map();
  return {
    register(id, adapter) {
      if (!id || typeof adapter?.submit !== 'function') throw new TypeError('Нужны имя и метод submit.');
      if (providers.has(id)) throw new Error('Видеосервис уже зарегистрирован.');
      providers.set(id, adapter);
    },
    async submit(id, brief) {
      const provider = providers.get(id);
      if (!provider) throw new Error('Видеосервис пока не подключён.');
      return provider.submit(brief);
    },
  };
}
