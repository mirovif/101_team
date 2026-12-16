import { money, videoBrief } from "./desk-data.mjs";

const $ = (id) => document.getElementById(id);
const statusNames = {
  planned: "В плане",
  submitting: "Отправляем",
  submitted: "В очереди",
  completed: "Готово",
  failed: "Ошибка генерации",
  uncertain: "Требует проверки",
  canceled: "Отменено",
};

export function createContentUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
  download,
  copy,
  onSelectDay,
}) {
  let selectedDay = 1;
  let provider = {
    configured: false,
    notice: "Higgsfield API пока не подключён.",
  };
  let activeKind = "text";
  let working = false;
  function currentPost() {
    return getState().campaign?.posts.find((post) => post.day === selectedDay);
  }
  function setDay(day) {
    selectedDay = Number(day);
    const post = currentPost();
    if (!post) return;
    $("content-day").value = String(selectedDay);
    $("content-title").value = post.title;
    $("content-text").value = post.text;
    const video = getState().campaign.videoPlan?.find(
      (item) => item.day === selectedDay,
    );
    $("video-prompt").value =
      video?.prompt ||
      "Короткий ролик о продукте «" +
        getState().campaign.brief.product +
        "». " +
        post.text +
        "\nПокажите только подтверждённые особенности. Без надписей и выдуманных свойств.";
    $("video-limit").value = String(video?.limitRub ?? 80);
    $("video-ratio").value = video?.aspectRatio || "9:16";
  }
  function showKind(kind) {
    activeKind = kind;
    $("content-text-panel").hidden = kind !== "text";
    $("content-video-panel").hidden = kind !== "video";
    for (const button of document.querySelectorAll("[data-content-kind]"))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.contentKind === kind),
      );
  }
  function renderKeepingDraft() {
    const ids = [
      "content-title",
      "content-text",
      "content-instruction",
      "video-prompt",
      "video-limit",
      "video-ratio",
    ];
    const values = getState().campaign
      ? ids.map((id) => [id, $(id).value])
      : [];
    render();
    for (const [id, value] of values) $(id).value = value;
  }
  function render() {
    const { campaign, id } = getState();
    if (!campaign) return;
    $("content-day").replaceChildren(
      ...campaign.posts.map(
        (post) =>
          new Option("День " + post.day + " · " + post.title, String(post.day)),
      ),
    );
    if (!campaign.posts.some((post) => post.day === selectedDay))
      selectedDay = 1;
    setDay(selectedDay);
    $("content-lock").hidden = !!id;
    $("save-content").disabled = !id || working;
    $("plan-video").disabled = !id || working;
    $("video-provider-status").textContent = provider.notice;
    $("video-estimate").textContent =
      provider.estimatedCostRub == null
        ? ""
        : "Оценка API — " +
          money(provider.estimatedCostRub) +
          " за ролик по настроенному курсу. Фактический платёж производится в валюте API.";
    $("video-plans").replaceChildren();
    const plans = campaign.videoPlan || [];
    $("video-plans-empty").hidden = plans.length > 0;
    for (const video of plans) {
      const row = document.createElement("div");
      row.className = "video-plan-row";
      const info = document.createElement("div");
      info.className = "video-plan-info";
      const heading = document.createElement("strong");
      heading.textContent = "День " + video.day + " · Higgsfield";
      const text = document.createElement("p");
      text.textContent =
        (statusNames[video.status] || video.status) +
        " · резерв " +
        money(video.limitRub) +
        " · " +
        video.aspectRatio;
      info.append(heading, text);
      if (video.notice) {
        const notice = document.createElement("p");
        notice.className = "muted";
        notice.textContent = video.notice;
        info.append(notice);
      }
      const actions = document.createElement("div");
      actions.className = "video-plan-actions";
      if (video.status === "planned") {
        const generate = document.createElement("button");
        generate.type = "button";
        generate.className = "button button-dark";
        generate.textContent = provider.configured
          ? "Сгенерировать видео"
          : "Ожидает подключения API";
        generate.disabled = !provider.configured || working;
        generate.addEventListener("click", () =>
          videoAction("generate-video", video.id),
        );
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "text-button";
        remove.textContent = "Убрать из плана";
        remove.disabled = working;
        remove.addEventListener("click", () =>
          videoAction("remove-video", video.id),
        );
        actions.append(generate, remove);
      }
      if (
        video.statusUrl &&
        ["submitting", "submitted", "uncertain"].includes(video.status)
      ) {
        const poll = document.createElement("button");
        poll.type = "button";
        poll.className = "text-button";
        poll.textContent = "Проверить готовность";
        poll.disabled = working;
        poll.addEventListener("click", () =>
          videoAction("poll-video", video.id),
        );
        actions.append(poll);
      }
      if (["failed", "canceled"].includes(video.status)) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "text-button";
        remove.textContent = "Убрать и освободить резерв";
        remove.disabled = working;
        remove.addEventListener("click", () =>
          videoAction("remove-video", video.id),
        );
        actions.append(remove);
      }
      if (video.outputUrl?.startsWith("https://")) {
        const link = document.createElement("a");
        link.textContent = "Открыть ролик ↗";
        link.href = video.outputUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        actions.append(link);
      }
      row.append(info, actions);
      $("video-plans").append(row);
    }
    showKind(activeKind);
  }
  function draft() {
    return {
      day: selectedDay,
      title: $("content-title").value.trim(),
      text: $("content-text").value.trim(),
      channel: getState().campaign.brief.channel,
    };
  }
  async function videoAction(action, videoId) {
    if (working) return;
    working = true;
    $("video-error").textContent = "";
    try {
      const state = getState();
      const result = await requestJSON("/api/content", {
        action,
        id: state.id,
        revision: state.campaign.revision ?? 0,
        videoId,
      });
      onCampaignChange(result, "content");
      toast(result.notice || "Видеоплан обновлён");
    } catch (error) {
      $("video-error").textContent = error.message;
    } finally {
      working = false;
      render();
    }
  }
  $("content-day").addEventListener("change", () =>
    onSelectDay(Number($("content-day").value)),
  );
  document
    .querySelectorAll("[data-content-kind]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        showKind(button.dataset.contentKind),
      ),
    );
  $("content-text-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (working || !$("content-text-form").reportValidity()) return;
    working = true;
    $("generate-content").disabled = true;
    $("content-error").textContent = "";
    $("content-status").textContent = "Пишем новый вариант по вашему брифу…";
    try {
      const result = await requestJSON("/api/content", {
        action: "text",
        brief: getState().campaign.brief,
        post: draft(),
        instruction: $("content-instruction").value,
      });
      $("content-title").value = result.post.title;
      $("content-text").value = result.post.text;
      $("content-status").textContent = result.notice;
    } catch (error) {
      $("content-error").textContent = error.message;
      $("content-status").textContent = "";
    } finally {
      working = false;
      $("generate-content").disabled = false;
      renderKeepingDraft();
    }
  });
  $("save-content").addEventListener("click", async () => {
    if (working || !$("content-text-form").reportValidity()) return;
    working = true;
    $("save-content").disabled = true;
    $("content-error").textContent = "";
    try {
      const state = getState();
      const result = await requestJSON("/api/content", {
        action: "save-post",
        id: state.id,
        revision: state.campaign.revision ?? 0,
        post: draft(),
      });
      onCampaignChange(result, "content");
      toast("Текст сохранён в план");
    } catch (error) {
      $("content-error").textContent = error.message;
    } finally {
      working = false;
      renderKeepingDraft();
    }
  });
  $("copy-content").addEventListener("click", () =>
    copy($("content-text").value),
  );
  $("video-plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (working || !$("video-plan-form").reportValidity()) return;
    working = true;
    $("plan-video").disabled = true;
    $("video-error").textContent = "";
    let saved = false;
    try {
      const state = getState();
      const result = await requestJSON("/api/content", {
        action: "plan-video",
        id: state.id,
        revision: state.campaign.revision ?? 0,
        day: selectedDay,
        prompt: $("video-prompt").value,
        limitRub: $("video-limit").value,
        durationSeconds: 5,
        aspectRatio: $("video-ratio").value,
      });
      onCampaignChange(result, "content");
      saved = true;
      toast("Ролик добавлен в план. Сумма зарезервирована.");
    } catch (error) {
      $("video-error").textContent = error.message;
    } finally {
      working = false;
      if (saved) render();
      else $("plan-video").disabled = !getState().id;
    }
  });
  $("download-video").addEventListener("click", () =>
    download(
      videoBrief(getState().campaign, selectedDay) +
        "\n\nЗамысел ролика\n" +
        $("video-prompt").value,
      "video-brief.txt",
    ),
  );
  requestJSON("/api/content")
    .then((result) => {
      provider = result.video;
      renderKeepingDraft();
    })
    .catch(() => {
      $("video-provider-status").textContent =
        "Не удалось проверить подключение API. Подготовка видеоплана доступна.";
    });
  return { render, setDay, showKind };
}
