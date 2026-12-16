import { money } from "./desk-data.mjs";

const metrics = ["orders", "inquiries", "visits"];
const metricLabels = {
  orders: "Заказы",
  inquiries: "Обращения",
  visits: "Визиты",
};

function isKnown(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function summarizeProgress(campaign) {
  const progress = campaign.progress || [];
  const totals = { orders: 0, inquiries: 0, visits: 0 };
  const knownCounts = { orders: 0, inquiries: 0, visits: 0, spend: 0 };
  let spentCents = 0;
  for (const report of progress) {
    for (const metric of metrics) {
      if (!isKnown(report[metric])) continue;
      totals[metric] += report[metric];
      knownCounts[metric]++;
    }
    if (isKnown(report.spend)) {
      spentCents += Math.round(report.spend * 100);
      knownCounts.spend++;
    }
  }
  const videoCents = (campaign.videoPlan || []).reduce(
    (sum, video) => sum + Math.round((video.limitRub || 0) * 100),
    0,
  );
  const availableCents =
    Math.round(campaign.brief.budget * 100) - spentCents - videoCents;
  return {
    totals,
    knownCounts,
    spent: spentCents / 100,
    videoReserved: videoCents / 100,
    remaining: Math.max(0, availableCents) / 100,
    overspent: Math.max(0, -availableCents) / 100,
    reportedDays: progress.length,
    lastDay: Math.max(0, ...progress.map((report) => report.day)),
  };
}

export function createProgressUI({
  getState,
  onCampaignChange,
  toast,
  requestJSON,
}) {
  const $ = (id) => document.getElementById(id);
  const form = $("progress-form");
  let busy = false;
  let selectedDay = null;
  let activeCampaign = null;
  let dirty = false;

  function updateButtons() {
    const { campaign, id } = getState();
    $("save-progress").disabled = busy || !id;
    $("optimize-plan").disabled = busy || !id || !campaign?.progress?.length;
    $("progress-lock").hidden = Boolean(id);
    const finished = campaign?.progress?.some(
      (report) => report.day >= campaign.brief.days,
    );
    $("optimize-plan").textContent = finished
      ? "Обновить итоги кампании"
      : "Оптимизировать будущие дни";
  }

  function loadDay(day) {
    const { campaign } = getState();
    selectedDay = Number(day);
    const report = campaign.progress?.find(
      (entry) => entry.day === selectedDay,
    );
    $("report-day").value = String(selectedDay);
    for (const field of [...metrics, "spend"]) {
      $("report-" + field).value = isKnown(report?.[field])
        ? String(report[field])
        : "";
    }
    $("report-note").value = report?.note || "";
    $("progress-error").textContent = "";
    dirty = false;
  }

  function summaryRow(label, value, detail) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const result = document.createElement("dd");
    result.textContent = value;
    row.append(term, result);
    if (detail) {
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = detail;
      row.append(note);
    }
    return row;
  }

  function renderSummary(campaign, summary) {
    const objective = campaign.brief.objective || "orders";
    const known = summary.knownCounts[objective];
    const reported = summary.reportedDays;
    const rows = [
      summaryRow(
        metricLabels[objective],
        known
          ? summary.totals[objective] + " из " + campaign.brief.quantity
          : "Пока нет данных",
        known < reported
          ? "Показатель указан за " +
              known +
              " из " +
              reported +
              " отмеченных дней."
          : "",
      ),
      summaryRow(
        "Расходы на размещения",
        summary.knownCounts.spend ? money(summary.spent) : "Пока нет данных",
        summary.knownCounts.spend < reported
          ? "Сумма включает только дни с указанными расходами."
          : "",
      ),
      summaryRow("Резерв на видео", money(summary.videoReserved)),
      summaryRow(
        "Доступный бюджет",
        money(summary.remaining),
        summary.overspent > 0
          ? "Расходы и резерв выше бюджета на " + money(summary.overspent) + "."
          : summary.knownCounts.spend < reported
            ? "Уточните расходы за все отмеченные дни для полного расчёта."
            : "",
      ),
      summaryRow("Дней с отчётом", reported + " из " + campaign.brief.days),
    ];
    $("progress-summary").replaceChildren(...rows);
  }

  function renderHistory(campaign) {
    const reports = [...(campaign.progress || [])].sort(
      (a, b) => a.day - b.day,
    );
    const fragment = document.createDocumentFragment();
    for (const report of reports) {
      const row = document.createElement("tr");
      const day = document.createElement("th");
      day.scope = "row";
      day.textContent = "День " + String(report.day).padStart(2, "0");
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "text-button report-edit";
      edit.textContent = "Изменить";
      edit.setAttribute("aria-label", "Изменить отчёт за день " + report.day);
      edit.addEventListener("click", () => {
        loadDay(report.day);
        $("report-day").focus();
        form.scrollIntoView({ block: "nearest" });
      });
      row.append(day);
      for (const metric of metrics) {
        const cell = document.createElement("td");
        cell.textContent = isKnown(report[metric])
          ? String(report[metric])
          : "Нет данных";
        row.append(cell);
      }
      const spend = document.createElement("td");
      spend.textContent = isKnown(report.spend)
        ? money(report.spend)
        : "Нет данных";
      const note = document.createElement("td");
      note.textContent = report.note || "—";
      const action = document.createElement("td");
      action.append(edit);
      row.append(spend, note, action);
      fragment.append(row);
    }
    $("progress-history").replaceChildren(fragment);
    $("progress-empty").hidden = reports.length > 0;
    $("progress-history").closest(".table-scroll").hidden = reports.length === 0;
  }

  function render() {
    const { campaign, id } = getState();
    if (!campaign) return;
    const identity = id || campaign;
    if (identity !== activeCampaign) {
      selectedDay = null;
      activeCampaign = identity;
      dirty = false;
    }
    const summary = summarizeProgress(campaign);
    const day = Math.min(
      selectedDay || summary.lastDay + 1,
      campaign.brief.days,
    );
    const options = [];
    for (let index = 1; index <= campaign.brief.days; index++) {
      options.push(new Option("День " + index, String(index)));
    }
    $("report-day").replaceChildren(...options);
    if (dirty) $("report-day").value = String(day);
    else loadDay(day);
    renderSummary(campaign, summary);
    renderHistory(campaign);
    const optimization = campaign.optimization;
    $("optimization-note").hidden = !optimization;
    $("optimization-note").textContent = optimization
      ? [optimization.summary, optimization.notice]
          .filter((value) => typeof value === "string")
          .join(" ")
      : "";
    updateButtons();
  }

  function showError(error) {
    $("progress-error").textContent =
      error.status === 409
        ? "Кампания обновилась в другом окне. Обновите страницу перед сохранением новых данных."
        : error.payload?.errors?.map((item) => item.message).join(" ") ||
          error.message ||
          "Не удалось сохранить результат. Попробуйте ещё раз.";
  }

  $("report-day").addEventListener("change", (event) =>
    loadDay(event.target.value),
  );
  form.addEventListener("input", () => {
    dirty = true;
    $("progress-error").textContent = "";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { campaign, id } = getState();
    if (busy || !id || !form.reportValidity()) return;
    const report = {
      id,
      revision: campaign.revision ?? 0,
      day: Number($("report-day").value),
      note: $("report-note").value.trim(),
    };
    for (const metric of [...metrics, "spend"]) {
      const value = $("report-" + metric).value.trim();
      report[metric] = value === "" ? null : Number(value);
    }
    busy = true;
    updateButtons();
    $("progress-error").textContent = "";
    $("optimization-status").textContent = "Сохраняем результаты дня…";
    try {
      const result = await requestJSON("/api/progress", report);
      dirty = false;
      await onCampaignChange(result, "progress");
      toast("Результаты дня сохранены");
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      $("optimization-status").textContent = "";
      updateButtons();
    }
  });

  $("optimize-plan").addEventListener("click", async () => {
    const { campaign, id } = getState();
    if (busy || !id || !campaign.progress?.length) return;
    busy = true;
    updateButtons();
    $("progress-error").textContent = "";
    $("optimization-status").textContent =
      "Сопоставляем результаты и обновляем план будущих дней. Это займёт до минуты.";
    try {
      const result = await requestJSON("/api/progress?action=optimize", {
        id,
        revision: campaign.revision ?? 0,
      });
      await onCampaignChange(result, "progress");
      toast(
        result.campaign.optimization?.notice || "План обновлён по результатам",
      );
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      $("optimization-status").textContent = "";
      updateButtons();
    }
  });
  return { render };
}
