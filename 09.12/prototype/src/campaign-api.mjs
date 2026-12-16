import { generateCampaign } from './campaign.mjs';
import { createCampaignStore } from './campaign-store.mjs';
import { BODY_LIMIT, readBody, sendJson } from './http.mjs';

async function readBrief(request) {
  if (Number(request.headers['content-length']) > BODY_LIMIT) {
    request.resume?.();
    return { status: 413, error: 'Бриф слишком длинный.' };
  }
  try {
    // Vercel may have parsed the body before invoking the Node handler.
    const raw = 'body' in request ? request.body : await readBody(request);
    const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : raw;
    if (Buffer.byteLength(typeof text === 'string' ? text : JSON.stringify(text)) > BODY_LIMIT) {
      return { status: 413, error: 'Бриф слишком длинный.' };
    }
    const brief = typeof text === 'string' ? JSON.parse(text.replace(/^\uFEFF/, '')) : text;
    if (brief && typeof brief === 'object' && !Array.isArray(brief)) return { brief };
  } catch (error) {
    if (error.code === 'too-large') return { status: 413, error: 'Бриф слишком длинный.' };
  }
  return { status: 400, error: 'Передайте бриф в формате JSON.' };
}

export function createCampaignHandler({ generate = generateCampaign, store } = {}) {
  // Keep the pool across requests in the same Vercel function instance.
  function getStore() {
    if (store === undefined) store = createCampaignStore();
    return store;
  }

  return async function handleCampaign(request, response) {
    if (request.method === 'GET') {
      const id = new URL(request.url, 'http://localhost').searchParams.get('id');
      if (id && /^[A-Za-z0-9_-]{32}$/.test(id)) {
        try {
          const campaign = await getStore()?.find(id);
          if (campaign) return sendJson(response, 200, { campaign, storage: 'postgres', id });
        } catch {
          return sendJson(response, 503, { error: 'Не удалось открыть кампанию. Попробуйте позже.' });
        }
      }
      return sendJson(response, 404, { error: 'Кампания не найдена.' });
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return sendJson(response, 405, { error: 'Используйте GET или POST.' });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      return sendJson(response, 415, { error: 'Передайте бриф в формате application/json.' });
    }
    const { brief, error, status } = await readBrief(request);
    if (error) return sendJson(response, status, { error });

    let campaign;
    try {
      campaign = await generate(brief);
    } catch {
      return sendJson(response, 502, { error: 'Не удалось подготовить кампанию. Повторите попытку.' });
    }
    if (campaign.errors) return sendJson(response, 422, { errors: campaign.errors });

    const local = { campaign, storage: 'browser', id: null };
    try {
      const db = getStore();
      if (!db) return sendJson(response, 200, local);
      const id = await db.save(campaign);
      return sendJson(response, 201, { campaign, storage: 'postgres', id });
    } catch {
      return sendJson(response, 200, {
        ...local, storageNotice: 'База временно недоступна. Кампанию можно сохранить в этом браузере.',
      });
    }
  };
}
