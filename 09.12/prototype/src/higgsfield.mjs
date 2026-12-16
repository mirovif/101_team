const API_ORIGIN = 'https://api.higgsfield.ai';
const MODEL = 'minimax/h3-highspeed/text-to-video';
const DOCUMENTATION = 'https://open.higgsfield.ai/models/minimax/h3-highspeed/text-to-video/api-reference';
const DURATION_SECONDS = 5;
const RESOLUTION = '480P';
const ESTIMATED_USD = 0.2;

function providerError(message, code = 'unavailable') {
  return Object.assign(new Error(message), { code });
}

function safeStatusUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === API_ORIGIN && url.pathname.startsWith('/requests/')
      && url.pathname.endsWith('/status') && !url.username && !url.password;
  } catch { return false; }
}

export function createHiggsfieldProvider({
  credentials = process.env.HF_CREDENTIALS
    || (process.env.HF_API_KEY_ID && process.env.HF_API_KEY_SECRET
      ? process.env.HF_API_KEY_ID + ':' + process.env.HF_API_KEY_SECRET : ''),
  usdRub = process.env.HIGGSFIELD_USD_RUB,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
} = {}) {
  const key = typeof credentials === 'string' ? credentials.trim() : '';
  const hasCredentials = /^[^\s:]+:[^\s]+$/.test(key);
  const rate = Number(usdRub);
  const hasRate = Number.isFinite(rate) && rate > 0;
  const estimatedCostRub = hasRate ? Math.ceil(ESTIMATED_USD * rate * 100) / 100 : null;
  const configured = hasCredentials && hasRate;
  function configuration() {
    return {
      provider: 'higgsfield', configured, model: MODEL,
      durationSeconds: DURATION_SECONDS, resolution: RESOLUTION,
      estimatedUsd: ESTIMATED_USD, estimatedCostRub,
      pricingCheckedAt: '2026-12-09', documentationUrl: DOCUMENTATION,
      notice: !hasCredentials
        ? 'Higgsfield API пока не подключён. Можно подготовить сценарий и включить ролик в план.'
        : !hasRate
          ? 'Укажите серверный курс HIGGSFIELD_USD_RUB для оценки стоимости в рублях.'
          : 'API настроен. Стоимость в рублях рассчитана по серверному курсу и остаётся оценкой.',
    };
  }
  function headers() {
    return { authorization: 'Key ' + key, 'content-type': 'application/json' };
  }
  return {
    configuration,
    async submit(video, { idempotencyKey } = {}) {
      if (!configured) throw providerError(configuration().notice);
      if (!Number.isFinite(video.limitRub) || video.limitRub < estimatedCostRub) {
        throw providerError('Лимит ролика меньше оценки стоимости API.', 'budget');
      }
      if (!video.prompt?.trim() || video.prompt.length > 7000
        || !['9:16', '1:1', '16:9'].includes(video.aspectRatio)) {
        throw providerError('Проверьте сценарий и формат ролика.', 'validation');
      }
      if (!idempotencyKey) throw providerError('Отсутствует идентификатор отправки.', 'validation');
      const response = await fetchImpl(API_ORIGIN + '/' + MODEL, {
        method: 'POST',
        headers: { ...headers(), 'idempotency-key': idempotencyKey },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          prompt: video.prompt.trim(), duration: DURATION_SECONDS,
          resolution: RESOLUTION, aspect_ratio: video.aspectRatio, aigc_watermark: false,
        }),
      });
      if (!response.ok) throw providerError('Провайдер не подтвердил приём запроса.');
      const result = await response.json();
      if (typeof result.request_id !== 'string' || !safeStatusUrl(result.status_url)) {
        throw providerError('Провайдер вернул неполное подтверждение запроса.');
      }
      return { requestId: result.request_id, statusUrl: result.status_url, status: 'submitted' };
    },
    async poll(statusUrl) {
      if (!configured) throw providerError(configuration().notice);
      if (!safeStatusUrl(statusUrl)) throw providerError('Некорректный адрес статуса.', 'validation');
      const response = await fetchImpl(statusUrl, {
        headers: headers(), signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw providerError('Не удалось проверить статус ролика.');
      const result = await response.json();
      const states = {
        queued: 'submitted', in_progress: 'submitted', completed: 'completed',
        failed: 'failed', nsfw: 'failed', canceled: 'canceled',
      };
      const status = states[result.status];
      if (!status) throw providerError('Получен неизвестный статус ролика.');
      let outputUrl;
      if (result.video?.url) {
        try {
          const output = new URL(result.video.url);
          if (output.protocol === 'https:') outputUrl = output.href;
        } catch { /* An incomplete output remains unavailable. */ }
      }
      if (status === 'completed' && !outputUrl) throw providerError('Ролик готов, но ссылка пока недоступна.');
      return { status, ...(outputUrl && { outputUrl }) };
    },
  };
}
