import { timingSafeEqual } from "node:crypto";
import { createCampaignStore } from "./campaign-store.mjs";
import { readBody, sendJson, BODY_LIMIT } from "./http.mjs";

const escape = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}
export function createTelegramHandler({
  store,
  fetchImpl = globalThis.fetch,
  token = process.env.TELEGRAM_BOT_TOKEN || "",
  channelId = process.env.TELEGRAM_CHANNEL_ID || "",
  publishKey = process.env.TELEGRAM_PUBLISH_KEY || "",
  channelName = process.env.TELEGRAM_CHANNEL_NAME || channelId,
} = {}) {
  const configured = !!(
    token &&
    publishKey &&
    /^(?:@[A-Za-z0-9_]{5,}|-100\d+)$/.test(channelId)
  );
  function getStore() {
    if (store === undefined) store = createCampaignStore();
    if (!store) fail("База временно недоступна.", "unavailable");
    return store;
  }
  async function finish(id, day, changes) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await getStore().find(id);
      if (!current) fail("Кампания не найдена.", "not-found");
      try {
        return await getStore().mutate(
          id,
          current.revision ?? 0,
          (campaign) => ({
            ...campaign,
            telegramPublications: (campaign.telegramPublications || []).map(
              (item) => (item.day === day ? { ...item, ...changes } : item),
            ),
          }),
        );
      } catch (error) {
        if (error.code !== "conflict") throw error;
      }
    }
    fail("Статус отправки требует проверки в канале.", "conflict");
  }
  return async function handle(request, response) {
    if (request.method === "GET")
      return sendJson(response, 200, {
        configured,
        channelName: channelId ? channelName : null,
        notice: configured
          ? "Подключён ваш Telegram-канал. Публикация отправляется по кнопке."
          : "Для публикации подключите своего бота и канал в настройках проекта.",
      });
    if (request.method !== "POST") {
      response.setHeader("Allow", "GET, POST");
      return sendJson(response, 405, { error: "Используйте GET или POST." });
    }
    if (!configured)
      return sendJson(response, 503, {
        error:
          "Telegram пока не подключён. Нужны бот, свой канал и код публикации в настройках проекта.",
      });
    const received = Buffer.from(
      String(request.headers["x-publish-key"] || ""),
    );
    const expected = Buffer.from(publishKey);
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    )
      return sendJson(response, 403, {
        error: "Введите код публикации для этого канала.",
      });
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers["content-type"] || "",
      )
    )
      return sendJson(response, 415, { error: "Передайте JSON." });
    try {
      const raw = "body" in request ? request.body : await readBody(request);
      const text = typeof raw === "string" ? raw : JSON.stringify(raw);
      if (Buffer.byteLength(text) > BODY_LIMIT)
        return sendJson(response, 413, { error: "Слишком большой запрос." });
      const input = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (
        !input ||
        !/^[A-Za-z0-9_-]{32}$/.test(input.id || "") ||
        !Number.isSafeInteger(input.revision) ||
        input.revision < 0 ||
        !Number.isInteger(input.day)
      )
        fail("Откройте сохранённую кампанию и выберите день.", "validation");
      let selected;
      await getStore().mutate(input.id, input.revision, (campaign) => {
        selected = campaign.posts.find((post) => post.day === input.day);
        if (!selected) fail("Пост не найден.", "not-found");
        if (
          (campaign.telegramPublications || []).some(
            (item) =>
              item.day === input.day &&
              ["sending", "sent", "uncertain"].includes(item.status),
          )
        )
          fail(
            "Этот пост уже отправлялся. Проверьте его статус в канале.",
            "conflict",
          );
        return {
          ...campaign,
          telegramPublications: [
            ...(campaign.telegramPublications || []).filter(
              (item) => item.day !== input.day,
            ),
            { day: input.day, status: "sending", channelId },
          ],
        };
      });
      let result;
      try {
        const upstream = await fetchImpl(
          "https://api.telegram.org/bot" + token + "/sendMessage",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
              chat_id: channelId,
              text:
                "<b>" +
                escape(selected.title) +
                "</b>\n\n" +
                escape(selected.text),
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
            }),
          },
        );
        result = await upstream.json();
        if (result.ok === false) {
          const campaign = await finish(input.id, input.day, {
            status: "failed",
            notice:
              "Telegram отклонил публикацию. Проверьте канал и право бота публиковать сообщения.",
          });
          return sendJson(response, 202, {
            campaign,
            id: input.id,
            storage: "postgres",
            notice:
              "Telegram отклонил публикацию. После настройки прав отправку можно повторить.",
          });
        }
        if (
          !upstream.ok ||
          !result.ok ||
          !Number.isInteger(result.result?.message_id)
        )
          throw new Error("unconfirmed");
      } catch {
        const campaign = await finish(input.id, input.day, {
          status: "uncertain",
          notice:
            "Telegram не подтвердил отправку. Проверьте канал перед повторными действиями.",
        });
        return sendJson(response, 202, {
          campaign,
          id: input.id,
          storage: "postgres",
          notice: "Статус публикации требует проверки в канале.",
        });
      }
      const campaign = await finish(input.id, input.day, {
        status: "sent",
        messageId: result.result.message_id,
        sentAt: new Date().toISOString(),
        url: result.result.chat?.username
          ? "https://t.me/" +
            result.result.chat.username +
            "/" +
            result.result.message_id
          : null,
      });
      return sendJson(response, 200, {
        campaign,
        id: input.id,
        storage: "postgres",
      });
    } catch (error) {
      const status =
        {
          validation: 422,
          conflict: 409,
          "not-found": 404,
          unavailable: 503,
          "too-large": 413,
        }[error.code] || (error instanceof SyntaxError ? 400 : 503);
      return sendJson(response, status, {
        error:
          status === 409
            ? "Кампания изменилась или пост уже отправлялся. Обновите страницу и проверьте канал."
            : error.code
              ? error.message
              : "Не удалось выполнить публикацию. Повторите проверку позже.",
      });
    }
  };
}
