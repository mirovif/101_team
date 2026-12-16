import {
  chooseDesign,
  dayLabel,
  channelNames,
  money,
  campaignMarkdown,
  targetText,
  objectiveCopy,
} from "./desk-data.mjs";
import { createContentUI } from "./content-ui.mjs";
import { createProgressUI } from "./progress-ui.mjs";
import { createTelegramUI } from "./telegram-ui.mjs";
import { decorateVariant } from "./variants.mjs";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const design = chooseDesign(params.get("design"));
document.body.dataset.design = design;
let campaign;
let sample;
let savedId = null;
let selectedDay = 1;
let isExample = true;
let toastTimeout;
let busy = false;
let currentStep = 1;
let currentTab = "calendar";
const cacheKey = "plan-zapuska-campaign-v1";

function toast(message) {
  clearTimeout(toastTimeout);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimeout = setTimeout(() => {
    $("toast").hidden = true;
  }, 4500);
}
function setUrl(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set("campaign", id);
  else url.searchParams.delete("campaign");
  history.replaceState(null, "", url);
}
function download(content, name, type = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(content) {
  try {
    await navigator.clipboard.writeText(content);
    toast("Скопировано");
  } catch {
    toast(
      "Браузер ограничил копирование. Скачайте кампанию или выделите текст.",
    );
  }
}
function switchTab(name) {
  if (!["calendar", "strategy", "content", "progress"].includes(name))
    name = "calendar";
  currentTab = name;
  document.body.dataset.section = name;
  $("workspace-context").hidden = name === "calendar";
  for (const button of document.querySelectorAll("[data-tab]")) {
    const active = button.dataset.tab === name;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    $("panel-" + button.dataset.tab).hidden = !active;
  }
  for (const link of document.querySelectorAll("[data-open-tab]")) {
    const active = link.dataset.openTab === name;
    link.classList.toggle("nav-current", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const url = new URL(location.href);
  if (name === "calendar") url.searchParams.delete("tab");
  else url.searchParams.set("tab", name);
  history.replaceState(null, "", url);
}
function selectDay(day) {
  selectedDay = day;
  const post = campaign.posts.find((post) => post.day === day);
  if (!post) return;
  $("post-day").textContent = "День " + String(day).padStart(2, "0");
  $("post-title").textContent = post.title;
  $("post-text").textContent = post.text;
  $("post-channel").textContent = channelNames[campaign.brief.channel];
  for (const button of $("day-list").querySelectorAll("button")) {
    if (Number(button.dataset.day) === day)
      button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  contentUI.setDay(day);
  telegramUI.render();
}
function renderCampaign(storage = "browser", storageNotice = "") {
  const { brief, posts } = campaign;
  $("workspace-context").textContent =
    brief.product + " · " + dayLabel(brief.days) + " · " + money(brief.budget);
  $("campaign-source").textContent = isExample
    ? "Пример кампании"
    : campaign.mode === "live"
      ? "Кампания готова"
      : "Кампания по шаблонам";
  $("campaign-channel").textContent = channelNames[brief.channel];
  $("campaign-title").replaceChildren();
  if (isExample) {
    const italic = document.createElement("em");
    italic.textContent = "Большие планы.";
    $("campaign-title").append(
      "Маленькая пекарня.",
      document.createElement("br"),
      italic,
    );
  } else $("campaign-title").textContent = brief.product;
  $("campaign-description").textContent = isExample
    ? "Знакомим соседей с булочками с кардамоном. Десять дней, десять поводов заглянуть за выпечкой."
    : brief.audience +
      ". Цель — " +
      targetText(brief) +
      " за " +
      dayLabel(brief.days) +
      ".";
  document.querySelector(".cover-image").hidden = !isExample;
  document
    .querySelector(".campaign-cover")
    .classList.toggle("without-photo", !isExample);
  $("period-label").textContent = dayLabel(brief.days);
  $("budget-label").textContent = money(brief.budget) + " на продвижение";
  $("posts-count").textContent = String(posts.length);
  $("days-total").textContent = dayLabel(brief.days);
  const list = document.createDocumentFragment();
  for (const post of posts) {
    const button = document.createElement("button");
    button.className = "day-row";
    button.type = "button";
    button.dataset.day = post.day;
    const number = document.createElement("span");
    number.className = "day-number";
    number.textContent = String(post.day).padStart(2, "0");
    const title = document.createElement("span");
    title.className = "day-title";
    title.textContent = post.title;
    const excerpt = document.createElement("span");
    excerpt.className = "day-excerpt";
    excerpt.textContent = post.text.slice(0, 100);
    button.append(number, title, excerpt);
    if (campaign.videoPlan?.some((video) => video.day === post.day)) {
      const badge = document.createElement("span");
      badge.className = "day-video";
      badge.textContent = "видео";
      button.append(badge);
    }
    const published = campaign.telegramPublications?.find(
      (item) => item.day === post.day,
    );
    if (published) button.dataset.publication = published.status;
    button.addEventListener("click", () => selectDay(post.day));
    list.append(button);
  }
  $("day-list").replaceChildren(list);
  selectedDay = 1;
  decorateVariant({ design, posts, selectedDay, selectDay });
  selectDay(1);
  $("strategy-text").textContent = campaign.strategy;
  $("launch-plan").replaceChildren();
  for (const step of campaign.launchPlan?.steps || []) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = step.title;
    const detail = document.createElement("p");
    detail.textContent = step.detail;
    section.append(heading, detail);
    $("launch-plan").append(section);
  }
  $("measurement-text").textContent =
    campaign.launchPlan?.metric ||
    "Записывайте результат каждого размещения и расходы. Сравните их перед повторной публикацией.";
  $("checks-list").replaceChildren();
  for (const text of campaign.launchPlan?.checks || []) {
    const item = document.createElement("li");
    item.textContent = text;
    $("checks-list").append(item);
  }
  $("launch-checks").hidden = !campaign.launchPlan?.checks?.length;
  $("budget-plan").replaceChildren();
  for (const item of campaign.budgetPlan) {
    const row = document.createElement("div");
    row.className = "budget-item";
    const label = document.createElement("span");
    label.textContent = item.label;
    const amount = document.createElement("strong");
    amount.textContent = money(item.amount);
    row.append(label, amount);
    $("budget-plan").append(row);
  }
  $("storage-status").textContent = isExample
    ? "Пример для знакомства с сервисом"
    : storage === "postgres"
      ? "Кампания сохранена · доступна по ссылке"
      : storageNotice || "Кампания сохранена в этом браузере";
  $("share-campaign").hidden = !savedId;
  $("brief-view").hidden = true;
  $("campaign-view").hidden = false;
  const reserved =
    (campaign.videoPlan || []).reduce(
      (sum, video) => sum + Math.round(video.limitRub * 100),
      0,
    ) / 100;
  $("video-budget-summary").hidden = !reserved;
  $("video-budget-summary").textContent =
    "В видеоплане зарезервировано " +
    money(reserved) +
    ". Эта сумма учитывается в остатке бюджета.";
  contentUI.render();
  progressUI.render();
  telegramUI.render();
  switchTab(currentTab);
}
function setStep(step) {
  currentStep = step;
  for (let index = 1; index <= 4; index++) {
    $("brief-step-" + index).hidden = step !== index;
    const item = $("progress-" + index);
    item.removeAttribute("aria-current");
    item.classList.toggle("step-complete", index < step);
  }
  $("progress-" + currentStep).setAttribute("aria-current", "step");
}
function clearErrors() {
  $("form-error").textContent = "";
  for (const error of document.querySelectorAll('.field-error[id^="error-"]'))
    error.textContent = "";
  for (const field of $("brief-form").elements)
    field.removeAttribute("aria-invalid");
}
function showErrors(errors) {
  const first = errors[0];
  if (first)
    setStep(Number($(first.field)?.closest("fieldset")?.dataset.step || 4));
  for (const { field, message } of errors) {
    if ($("error-" + field)) $("error-" + field).textContent = message;
    const input = $(field);
    if (input) {
      const extra = input.closest("details");
      if (extra) extra.open = true;
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "error-" + field);
    }
  }
  if (first) $(first.field)?.focus();
}
function validateFields(ids) {
  const errors = [];
  for (const id of ids) {
    const input = $(id);
    if (!input.checkValidity() || (input.required && !input.value.trim())) {
      const label = document.querySelector(
        'label[for="' + id + '"]',
      ).textContent;
      const message =
        input.validity.valueMissing || !input.value.trim()
          ? "Заполните поле «" + label + "»."
          : "Проверьте значение. " +
            (id === "budget"
              ? "Бюджет от 0 до 7 000 ₽."
              : input.validationMessage);
      errors.push({ field: id, message });
    }
  }
  if (errors.length) showErrors(errors);
  return errors.length === 0;
}
function openBrief(edit) {
  if (busy) return;
  $("brief-form").reset();
  clearErrors();
  if (edit) {
    for (const [key, value] of Object.entries(campaign.brief)) {
      if (!$(key)) continue;
      if (
        key === "timeMinutes" &&
        value != null &&
        ![...$(key).options].some((option) => option.value === String(value))
      ) {
        $(key).add(new Option(value + " минут", String(value)));
      }
      $(key).value = value == null ? "" : String(value);
    }
    if (!$("channelState").value) $("channelState").value = "unknown";
  } else $("days").value = "10";
  updateObjective();
  setStep(1);
  $("campaign-view").hidden = true;
  $("brief-view").hidden = false;
  $("product").focus({ preventScroll: true });
  scrollTo({ top: 0 });
}
for (let day = 1; day <= 14; day++)
  $("days").append(
    new Option(dayLabel(day), String(day), day === 10, day === 10),
  );
document
  .querySelectorAll(".new-campaign")
  .forEach((button) =>
    button.addEventListener("click", () => openBrief(false)),
  );
$("edit-brief").addEventListener("click", () => openBrief(true));
$("close-brief").addEventListener("click", () => {
  if (busy) return;
  $("brief-view").hidden = true;
  $("campaign-view").hidden = false;
});
function stepFields(step) {
  return [
    ...$("brief-step-" + step).querySelectorAll("input, textarea, select"),
  ].map((input) => input.id);
}
function goToStep(step) {
  setStep(step);
  const first = $("brief-step-" + step).querySelector(
    "input, textarea, select",
  );
  first?.focus({ preventScroll: true });
  if (matchMedia("(max-width:760px)").matches) {
    $("brief-form").scrollIntoView({ block: "start" });
  }
}
document.querySelectorAll("[data-next]").forEach((button) =>
  button.addEventListener("click", () => {
    clearErrors();
    if (validateFields(stepFields(currentStep)))
      goToStep(Number(button.dataset.next));
  }),
);
document.querySelectorAll("[data-previous]").forEach((button) =>
  button.addEventListener("click", () => {
    clearErrors();
    goToStep(Number(button.dataset.previous));
  }),
);
function updateObjective() {
  const copy = objectiveCopy[$("objective").value] || objectiveCopy.orders;
  $("quantity-label").textContent = copy.question;
  $("baseline-label").textContent = copy.baseline;
}
$("objective").addEventListener("change", updateObjective);

function clearFieldError(id) {
  const field = $(id);
  if (!field) return;
  field.removeAttribute("aria-invalid");
  if ($("error-" + id)) $("error-" + id).textContent = "";
}
$("brief-form").addEventListener("input", (event) => {
  clearFieldError(event.target.id);
  if (["objective", "capacity"].includes(event.target.id))
    clearFieldError("quantity");
  $("form-error").textContent = "";
});
$("objective").addEventListener("change", () => clearFieldError("quantity"));
document.querySelectorAll("[data-tab]").forEach((button) => {
  button.addEventListener("click", () => switchTab(button.dataset.tab));
  button.addEventListener("keydown", (event) => {
    const tabs = [...document.querySelectorAll("[data-tab]")];
    let target;
    if (event.key === "ArrowRight")
      target = tabs[(tabs.indexOf(button) + 1) % tabs.length];
    if (event.key === "ArrowLeft")
      target = tabs[(tabs.indexOf(button) + tabs.length - 1) % tabs.length];
    if (event.key === "Home") target = tabs[0];
    if (event.key === "End") target = tabs.at(-1);
    if (target) {
      event.preventDefault();
      target.click();
      target.focus();
    }
  });
});
$("copy-post").addEventListener("click", () =>
  copy(campaign.posts.find((post) => post.day === selectedDay).text),
);
$("download").addEventListener("click", () =>
  download(
    campaignMarkdown(campaign),
    "plan-zapuska.md",
    "text/markdown;charset=utf-8",
  ),
);
$("make-video").addEventListener("click", () => {
  switchTab("content");
  contentUI.setDay(selectedDay);
  contentUI.showKind("video");
});
$("share-campaign").addEventListener("click", () => copy(location.href));
$("show-example").addEventListener("click", async () => {
  try {
    await openExample();
  } catch {
    toast("Не удалось открыть пример. Попробуйте ещё раз.");
  }
});
$("brief-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  clearErrors();
  if (currentStep < 4) {
    $("brief-step-" + currentStep)
      .querySelector("[data-next]")
      .click();
    return;
  }
  if (!validateFields([1, 2, 3, 4].flatMap(stepFields))) return;
  const capacity = $("capacity").value;
  if (
    $("objective").value === "orders" &&
    capacity &&
    Number($("quantity").value) > Number(capacity)
  ) {
    showErrors([
      {
        field: "quantity",
        message:
          "Цель превышает указанное число заказов, которое вы сможете выполнить. Скорректируйте цель или возможности.",
      },
    ]);
    return;
  }
  const brief = Object.fromEntries(new FormData($("brief-form")));
  busy = true;
  $("generation-status").hidden = false;
  $("brief-form").setAttribute("aria-busy", "true");
  for (const button of document.querySelectorAll(
    ".new-campaign, #close-brief, #brief-form button",
  ))
    button.disabled = true;
  try {
    const response = await fetch("/api/campaign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(brief),
      signal: AbortSignal.timeout(65000),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.errors) showErrors(result.errors);
      else
        $("form-error").textContent =
          result.error ||
          "Не удалось подготовить кампанию. Попробуйте ещё раз.";
      return;
    }
    if (!Array.isArray(result.campaign?.posts) || !result.campaign.posts.length)
      throw new Error("incomplete");
    campaign = result.campaign;
    savedId = result.id;
    isExample = false;
    setUrl(savedId);
    let storageNotice = result.storageNotice;
    try {
      localStorage.setItem(cacheKey, JSON.stringify(result));
    } catch {
      storageNotice = savedId
        ? ""
        : "Сохранение в браузере недоступно. Скачайте кампанию.";
    }
    renderCampaign(result.storage, storageNotice);
    toast(campaign.notice);
    scrollTo({ top: 0, behavior: "smooth" });
  } catch {
    $("form-error").textContent =
      "Не удалось получить ответ. Проверьте соединение и попробуйте ещё раз. Ваш бриф сохранён в форме.";
  } finally {
    busy = false;
    $("generation-status").hidden = true;
    $("brief-form").removeAttribute("aria-busy");
    for (const button of document.querySelectorAll(
      ".new-campaign, #close-brief, #brief-form button",
    ))
      button.disabled = false;
  }
});
async function openExample() {
  if (!sample) {
    const response = await fetch("/sample.json");
    if (!response.ok) throw new Error("sample");
    sample = await response.json();
  }
  campaign = sample;
  savedId = null;
  isExample = true;
  setUrl(null);
  renderCampaign();
}

async function start() {
  const id = params.get("campaign");
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(cacheKey));
  } catch {
    /* Browser storage is optional. */
  }
  if (id) {
    try {
      const saved = await fetch("/api/campaign?id=" + encodeURIComponent(id), {
        signal: AbortSignal.timeout(10000),
      });
      if (!saved.ok) throw new Error("restore");
      const result = await saved.json();
      campaign = result.campaign;
      savedId = result.id;
      isExample = false;
      renderCampaign(result.storage);
      return;
    } catch {
      /* A matching local copy can restore the same campaign. */
    }
  }
  if (
    cached?.campaign?.posts?.length &&
    cached.campaign.brief?.product &&
    (!id || cached.id === id)
  ) {
    campaign = cached.campaign;
    savedId = cached.id;
    isExample = false;
    setUrl(savedId);
    renderCampaign(
      "browser",
      id
        ? "База временно недоступна. Показываем сохранённую копию из этого браузера."
        : cached.storageNotice,
    );
    return;
  }
  try {
    await openExample();
    if (id)
      toast("Не удалось открыть сохранённую кампанию. Показываем пример.");
  } catch {
    toast("Не удалось загрузить кампанию. Обновите страницу.");
  }
}
async function requestJSON(url, body, headers = {}) {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(65000),
  });
  const result = await response.json();
  if (!response.ok) {
    const message =
      result.error ||
      result.errors?.map((error) => error.message).join(" ") ||
      "Не удалось выполнить действие.";
    const error = new Error(message);
    error.status = response.status;
    error.payload = result;
    throw error;
  }
  return result;
}
function getState() {
  return { campaign, id: savedId, isExample, selectedDay };
}
function onCampaignChange(result, tab = currentTab) {
  const previousDay = selectedDay;
  campaign = result.campaign;
  savedId = result.id;
  isExample = false;
  setUrl(savedId);
  try {
    localStorage.setItem(cacheKey, JSON.stringify(result));
  } catch {
    /* Download remains available. */
  }
  renderCampaign(result.storage);
  selectDay(previousDay);
  switchTab(tab);
}
const contentUI = createContentUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
  download,
  copy,
  onSelectDay: selectDay,
});
const progressUI = createProgressUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
});
const telegramUI = createTelegramUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
});
for (const link of document.querySelectorAll("[data-open-tab]"))
  link.addEventListener("click", (event) => {
    event.preventDefault();
    $("brief-view").hidden = true;
    $("campaign-view").hidden = false;
    switchTab(link.dataset.openTab);
  });
await start();
switchTab(params.get("tab") || "calendar");
