import { randomBytes } from 'node:crypto';
import { createCampaignStore } from './campaign-store.mjs';
import { generateContentPost, normalizeContentPost } from './content.mjs';
import { createHiggsfieldProvider } from './higgsfield.mjs';
import { summarizeProgress } from './progress.mjs';
import { BODY_LIMIT, readBody, sendJson } from './http.mjs';

function fail(message, code = 'validation') {
  throw Object.assign(new Error(message), { code });
}
function campaignId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value);
}
function revisionNumber(value) {
  return Number.isInteger(value) && value >= 0;
}
function numericInput(value) {
  if (!['number', 'string'].includes(typeof value)) return NaN;
  const text = String(value).trim().replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
  return /^\d+(?:\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
}
function sumVideoLimits(campaign, exceptDay) {
  return (campaign.videoPlan ?? []).filter(video => video.day !== exceptDay)
    .reduce((sum, video) => sum + Math.round(100 * video.limitRub), 0);
}
function remainingKopecks(campaign, exceptDay) {
  const spent = (campaign.progress ?? [])
    .reduce((sum, row) => sum + Math.round(100 * (row.spend ?? 0)), 0);
  return Math.round(100 * campaign.brief.budget) - spent - sumVideoLimits(campaign, exceptDay);
}
function updateBudgetSummary(campaign) {
  return { ...campaign, progressSummary: summarizeProgress(campaign) };
}
async function jsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    fail('Передайте данные в формате application/json.', 'media');
  }
  const body = 'body' in request ? request.body : await readBody(request);
  const raw = Buffer.isBuffer(body) ? body.toString('utf8') : body;
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  if (typeof text !== 'string') fail('Передайте JSON-объект.', 'json');
  const size = Buffer.byteLength(text);
  if (size > BODY_LIMIT) fail('Слишком большой запрос.', 'too-large');
  const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Передайте JSON-объект.', 'json');
  return input;
}

export function createContentHandler({
  store,
  generatePost = generateContentPost,
  videoProvider = createHiggsfieldProvider(),
} = {}) {
  function getStore() {
    if (store === undefined) store = createCampaignStore();
    if (!store) fail('Для сохранения контента подключите базу данных.', 'unavailable');
    return store;
  }
  async function mutate(input, update) {
    if (!campaignId(input.id) || !revisionNumber(input.revision)) fail('Откройте сохранённую кампанию и повторите действие.');
    return getStore().mutate(input.id, input.revision, update);
  }
  function result(response, campaign, id) {
    return sendJson(response, 200, { campaign, id, storage: 'postgres' });
  }
  async function finishVideo(id, videoId, changes) {
    const database = getStore();
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await database.find(id);
      if (!current) fail('Кампания не найдена.', 'not-found');
      try {
        return await database.mutate(id, current.revision ?? 0, campaign => ({
          ...campaign,
          videoPlan: (campaign.videoPlan ?? []).map(video => video.id === videoId ? { ...video, ...changes } : video),
        }));
      } catch (error) {
        if (error.code !== 'conflict') throw error;
      }
    }
    fail('Статус ролика пока не сохранён. Обновите кампанию перед следующим действием.', 'unavailable');
  }

  return async function handleContent(request, response) {
    if (request.method === 'GET') return sendJson(response, 200, { video: videoProvider.configuration() });
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return sendJson(response, 405, { error: 'Используйте GET или POST.' });
    }
    try {
      const input = await jsonBody(request);
      if (input.action === 'text') {
        const generated = await generatePost(input);
        return sendJson(response, generated.errors ? 422 : 200, generated);
      }
      if (input.action === 'save-post') {
        const campaign = await mutate(input, current => {
          const revised = normalizeContentPost(input.post, current.brief);
          if (!revised || !current.posts.some(post => post.day === revised.day)) {
            fail('Выберите существующий день и полный текст публикации.');
          }
          const publication = current.telegramPublications?.find(item => item.day === revised.day);
          if (publication && ['sent', 'sending', 'uncertain'].includes(publication.status)) {
            fail('Этот пост уже отправлен или отправляется в Telegram. Для изменения подготовьте публикацию на другой день.', 'conflict');
          }
          return { ...current, posts: current.posts.map(post => post.day === revised.day ? revised : post) };
        });
        return result(response, campaign, input.id);
      }
      if (input.action === 'plan-video') {
        const campaign = await mutate(input, current => {
          const day = numericInput(input.day);
          const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
          const limitRub = numericInput(input.limitRub);
          if (!Number.isInteger(day) || !current.posts.some(post => post.day === day)
            || prompt.length < 5 || prompt.length > 4000
            || !Number.isFinite(limitRub) || limitRub < 1
            || Math.abs(limitRub * 100 - Math.round(limitRub * 100)) > 1e-6
            || input.durationSeconds !== 5 || !['9:16', '1:1', '16:9'].includes(input.aspectRatio)) {
            fail('Проверьте день, сценарий, лимит от 1 ₽ и формат пятисекундного ролика.');
          }
          const existing = (current.videoPlan ?? []).find(video => video.day === day);
          if (existing && existing.status !== 'planned') fail('Для этого дня ролик уже отправлен. Обновите его статус.', 'conflict');
          if (Math.round(limitRub * 100) > remainingKopecks(current, day)) {
            fail('Лимит ролика превышает остаток бюджета после расходов и других запланированных видео.');
          }
          const video = {
            id: existing?.id ?? randomBytes(12).toString('base64url'),
            day, provider: 'higgsfield', prompt, limitRub, durationSeconds: 5,
            aspectRatio: input.aspectRatio, status: 'planned',
          };
          return updateBudgetSummary({
            ...current, videoPlan: [...(current.videoPlan ?? []).filter(item => item.day !== day), video]
              .sort((a, b) => a.day - b.day),
          });
        });
        return result(response, campaign, input.id);
      }
      if (input.action === 'remove-video') {
        const campaign = await mutate(input, current => {
          const video = (current.videoPlan ?? []).find(item => item.id === input.videoId);
          if (!video) fail('Ролик не найден.', 'not-found');
          if (!['planned','failed','canceled'].includes(video.status)) fail('Удалить можно запланированный, отменённый или неудавшийся ролик.');
          return updateBudgetSummary({ ...current, videoPlan: current.videoPlan.filter(item => item.id !== video.id) });
        });
        return result(response, campaign, input.id);
      }
      if (input.action === 'generate-video') {
        if (!videoProvider.configuration().configured) fail(videoProvider.configuration().notice, 'unavailable');
        let selected;
        const pending = await mutate(input, current => {
          selected = (current.videoPlan ?? []).find(video => video.id === input.videoId);
          if (!selected) fail('Сначала включите ролик в план.', 'not-found');
          if (selected.status !== 'planned') fail('Этот ролик уже отправлялся. Проверьте его статус.', 'conflict');
          const estimate = videoProvider.configuration().estimatedCostRub;
          if (!Number.isFinite(estimate) || estimate > selected.limitRub
            || Math.round(estimate * 100) > remainingKopecks(current, selected.day)) {
            fail('Оценка стоимости API превышает лимит ролика или остаток бюджета.');
          }
          return { ...current, videoPlan: current.videoPlan.map(video => video.id === selected.id ? { ...video, status: 'submitting' } : video) };
        });
        try {
          const submission = await videoProvider.submit(selected, { idempotencyKey: input.id + '-' + selected.id });
          const completed = await finishVideo(input.id, selected.id, submission);
          return result(response, completed, input.id);
        } catch {
          const uncertain = await finishVideo(input.id, selected.id, {
            status: 'uncertain',
            notice: 'Провайдер не подтвердил приём запроса. Повторная платная отправка заблокирована до выяснения статуса.',
          });
          return sendJson(response, 202, {
            campaign: uncertain ?? pending, id: input.id, storage: 'postgres',
            notice: 'Статус отправки требует проверки в Higgsfield API.',
          });
        }
      }
      if (input.action === 'poll-video') {
        if (!campaignId(input.id)) fail('Откройте сохранённую кампанию.');
        const current = await getStore().find(input.id);
        const video = current?.videoPlan?.find(item => item.id === input.videoId);
        if (!video) fail('Ролик не найден.', 'not-found');
        if (!video.statusUrl) fail('Higgsfield ещё не вернул идентификатор запроса. Проверьте запрос в API-консоли.');
        const status = await videoProvider.poll(video.statusUrl);
        return result(response, await finishVideo(input.id, video.id, status), input.id);
      }
      fail('Выберите действие с контентом.');
    } catch (error) {
      const statuses = { validation: 422, conflict: 409, 'not-found': 404, unavailable: 503, media: 415, 'too-large': 413, json: 400 };
      if (error instanceof SyntaxError) return sendJson(response, 400, { error: 'Передайте корректный JSON.' });
      const status = statuses[error.code] ?? 500;
          const message = status === 500 ? 'Не удалось сохранить контент. Попробуйте позже.'
        : error.code === 'conflict' ? error.message || 'Кампания изменилась или действие уже выполняется. Обновите данные и повторите.'
          : error.code === 'not-found' ? 'Кампания или выбранный материал не найдены.'
            : error.message;
      return sendJson(response, status, { error: message });
    }
  };
}
