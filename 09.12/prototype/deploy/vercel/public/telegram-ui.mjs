const $ = (id) => document.getElementById(id);
export function createTelegramUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
}) {
  let connection = {
    configured: false,
    channelName: null,
    notice: "Проверяем подключение Telegram…",
  };
  let sending = false;
  function render() {
    const { campaign, id, selectedDay } = getState();
    $("telegram-destination").textContent =
      connection.channelName || "Канал пока не подключён";
    $("telegram-notice").textContent = connection.notice;
    $("preview-destination").textContent =
      connection.channelName || "Предпросмотр публикации";
    const publication = campaign?.telegramPublications?.find(
      (item) => item.day === selectedDay,
    );
    const button = $("publish-telegram");
    button.disabled =
      !id ||
      !connection.configured ||
      sending ||
      (!!publication && publication.status !== "failed");
    button.textContent =
      publication?.status === "sent"
        ? "Опубликовано в Telegram"
        : publication?.status === "failed"
          ? "Повторить публикацию →"
          : publication
            ? "Отправка требует проверки"
            : sending
              ? "Отправляем…"
              : "Опубликовать в Telegram →";
    $("telegram-post-status").replaceChildren();
    if (publication?.status === "sent") {
      $("telegram-post-status").textContent =
        "Публикация отправлена в ваш канал.";
      if (publication.url?.startsWith("https://t.me/")) {
        const link = document.createElement("a");
        link.href = publication.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = " Открыть сообщение ↗";
        $("telegram-post-status").append(link);
      }
    } else if (publication)
      $("telegram-post-status").textContent =
        publication.notice || "Проверьте канал перед повторной отправкой.";
    else if (!connection.configured)
      $("telegram-post-status").textContent =
        "Подключите своего бота и канал в блоке выше. Текст уже можно скопировать.";
    else if (!id)
      $("telegram-post-status").textContent =
        "Создайте свою кампанию, чтобы публиковать её посты.";
  }
  $("publish-telegram").addEventListener("click", async () => {
    if (sending) return;
    const state = getState();
    sending = true;
    render();
    try {
      const result = await requestJSON(
        "/api/telegram",
        {
          id: state.id,
          revision: state.campaign.revision ?? 0,
          day: state.selectedDay,
        },
        { "x-publish-key": $("telegram-publish-key").value },
      );
      onCampaignChange(result, "calendar");
      toast(result.notice || "Пост опубликован в вашем канале");
    } catch (error) {
      $("telegram-post-status").textContent = error.message;
    } finally {
      sending = false;
      $("publish-telegram").disabled =
        !getState().id ||
        !connection.configured ||
        !!getState().campaign?.telegramPublications?.find(
          (item) =>
            item.day === getState().selectedDay && item.status !== "failed",
        );
    }
  });
  requestJSON("/api/telegram")
    .then((result) => {
      connection = result;
      render();
    })
    .catch(() => {
      $("telegram-notice").textContent =
        "Не удалось проверить подключение Telegram. Обновите страницу.";
    });
  return { render };
}
