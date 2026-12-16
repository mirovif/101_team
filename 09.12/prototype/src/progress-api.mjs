import { generateCampaign } from './campaign.mjs';
import { createCampaignStore } from './campaign-store.mjs';
import { BODY_LIMIT, readBody, sendJson } from './http.mjs';
import { normalizeProgressEntry, recordProgress, optimizeCampaign } from './progress.mjs';

export function createProgressHandler({ store, generate = generateCampaign } = {}) {
  function getStore() {
    if (store === undefined) store = createCampaignStore();
    return store;
  }
  return async function handleProgress(request, response) {
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      return sendJson(response, 405, { error: 'Используйте POST.' });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      return sendJson(response, 415, { error: 'Передайте данные в формате application/json.' });
    }
    let input;
    try {
      const body = 'body' in request ? request.body : await readBody(request);
      const text = Buffer.isBuffer(body) ? body.toString('utf8') : body;
      if (Buffer.byteLength(typeof text === 'string' ? text : JSON.stringify(text)) > BODY_LIMIT) {
        return sendJson(response, 413, { error: 'Слишком большой отчёт.' });
      }
      input = typeof text === 'string' ? JSON.parse(text.replace(/^\uFEFF/, '')) : text;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('json');
    } catch (error) {
      return sendJson(response, error.code === 'too-large' ? 413 : 400, { error: 'Передайте отчёт в формате JSON.' });
    }
    const errors = [];
    if (typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(input.id)) errors.push({ field: 'id', message: 'Откройте сохранённую кампанию.' });
    if (!Number.isSafeInteger(input.revision) || input.revision < 0) errors.push({ field: 'revision', message: 'Обновите кампанию перед сохранением результата.' });
    if (errors.length) return sendJson(response, 422, { errors });
    const action = new URL(request.url, 'http://localhost').searchParams.get('action');
    if (action && action !== 'optimize') return sendJson(response, 400, { error: 'Неизвестное действие.' });
    try {
      const db = getStore();
      if (!db) return sendJson(response, 503, { error: 'Для учёта прогресса нужна сохранённая кампания. База временно недоступна.' });
      let updated;
      if (action === 'optimize') {
        const current = await db.find(input.id);
        if (!current) return sendJson(response, 404, { error: 'Кампания не найдена.' });
        if ((current.revision ?? 0) !== input.revision) throw Object.assign(new Error(), { code: 'conflict' });
        const optimized = await optimizeCampaign(current, { generate });
        updated = await db.mutate(input.id, input.revision, () => optimized);
      } else {
        updated = await db.mutate(input.id, input.revision, current => {
          const result = normalizeProgressEntry(input, current);
          if (result.errors.length) throw Object.assign(new Error(), { code: 'validation', errors: result.errors });
          return recordProgress(current, result.entry);
        });
      }
      return sendJson(response, 200, { campaign: updated, id: input.id, storage: 'postgres' });
    } catch (error) {
      if (error.code === 'validation') return sendJson(response, 422, { errors: error.errors });
      if (error.code === 'invalid') return sendJson(response, 422, { error: error.message });
      if (error.code === 'conflict') return sendJson(response, 409, { code: 'conflict', error: 'Кампания уже обновлена. Откройте свежую версию перед сохранением.' });
      if (error.code === 'not-found') return sendJson(response, 404, { error: 'Кампания не найдена.' });
      return sendJson(response, 503, { error: 'Не удалось сохранить результат. Повторите попытку позже.' });
    }
  };
}
