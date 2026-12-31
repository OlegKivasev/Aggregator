import { showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-29";

const quantityFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function btn(text, onClick, className = "product-card-action") {
  const node = el("button", text, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function parseNumericInput(raw) {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (!normalized) return NaN;
  return Number(normalized);
}

function normalizeQty(value) {
  return Math.round(value * 1000) / 1000;
}

export function renderProductServiceExpenseView({
  body,
  productId,
  card,
  read,
  signal,
  isCurrent,
  onCompleted,
  onCancel,
}) {
  const viewAbort = new AbortController();
  const combinedSignal = () => AbortSignal.any([signal, viewAbort.signal]);
  signal.addEventListener("abort", () => viewAbort.abort(), { once: true });

  let dirty = false;
  let submitting = false;

  const statusNode = (text, isError = false) => {
    const node = el("p", text, isError ? "product-card-error" : "product-card-muted");
    node.setAttribute("role", isError ? "alert" : "status");
    return node;
  };

  const loadContext = async () => {
    body.replaceChildren(statusNode("Загружаем остатки, счета затрат и направления из 1С…"));
    try {
      const context = await read(
        `/api/nomenclature/products/${encodeURIComponent(productId)}/service-expense-context`,
        combinedSignal(),
      );
      if (viewAbort.signal.aborted || !isCurrent()) return;
      mountForm(context);
    } catch (error) {
      if (viewAbort.signal.aborted || !isCurrent()) return;
      const box = el("div", undefined, "product-receipt-form");
      const errBanner = el("div", error instanceof Error ? error.message : "Не удалось загрузить данные для перемещения на расходы.", "product-card-replacements-feedback product-card-replacements-error");
      errBanner.setAttribute("role", "alert");
      const actions = el("div", undefined, "product-card-edit-actions");
      actions.append(btn("Назад", onCancel, "product-card-action"), btn("Повторить", () => void loadContext(), "product-card-action is-primary"));
      box.append(errBanner, actions);
      body.replaceChildren(box);
    }
  };

  const mountForm = (context) => {
    const product = context.product || {};
    const locations = Array.isArray(context.locations) ? context.locations : [];
    const accounts = Array.isArray(context.expenseAccounts) ? context.expenseAccounts : [];
    const directions = Array.isArray(context.directions) ? context.directions : [];
    const unit = product.unit || card.unit || "шт.";
    const fmtQty = (value) => `${quantityFormat.format(normalizeQty(value))} ${unit}`;

    if (!product.canTransfer || !locations.length) {
      const box = el("div", undefined, "product-receipt-form");
      const msg = !product.canTransfer
        ? (product.blockedReason || "Перемещение на расходы для этого товара недоступно.")
        : "Нет доступных свободных остатков для перемещения на расходы сервиса.";
      const banner = el("div", msg, "product-card-replacements-feedback product-card-replacements-error");
      banner.setAttribute("role", "alert");
      const actions = el("div", undefined, "product-card-edit-actions");
      actions.append(btn("Вернуться в карточку", onCancel, "product-card-action"));
      box.append(banner, actions);
      body.replaceChildren(box);
      return;
    }

    const firstWithFree = locations.findIndex((l) => l.freeStock > 0);
    const defaultLocIdx = firstWithFree >= 0 ? firstWithFree : 0;

    const form = el("form", undefined, "product-receipt-form product-service-expense-form");
    form.noValidate = true;

    // Live stock summary bar
    const summaryBar = el("div", undefined, "product-split-summary product-service-expense-summary");
    const metrics = el("div", undefined, "product-split-metrics");
    const freeMetric = el("div", undefined, "product-split-metric");
    const freeValue = el("strong", "—");
    freeMetric.append(el("span", "Свободно на складе"), freeValue);

    const qtyMetric = el("div", undefined, "product-split-metric");
    const qtyValue = el("strong", "—");
    qtyMetric.append(el("span", "На расходы сервиса"), qtyValue);

    const afterMetric = el("div", undefined, "product-split-metric");
    const afterValue = el("strong", "—");
    afterMetric.append(el("span", "Останется"), afterValue);

    metrics.append(freeMetric, qtyMetric, afterMetric);
    summaryBar.append(metrics);

    const feedback = el("p", "", "product-card-replacements-feedback");
    feedback.hidden = true;
    const showFeedback = (text, isError = false) => {
      feedback.textContent = text;
      feedback.hidden = !text;
      feedback.classList.toggle("product-card-replacements-error", isError);
      feedback.classList.toggle("product-card-replacements-notice", !isError && Boolean(text));
      feedback.setAttribute("role", isError ? "alert" : "status");
    };

    // Card 1: Source warehouse & Quantity
    const stockCard = el("section", undefined, "product-receipt-card");
    stockCard.append(el("h3", "Склад отправитель и количество", "product-receipt-section-title"));

    const locField = el("label", undefined, "product-card-edit-field");
    locField.append(el("span", "Отправитель (организация / склад)", "product-card-edit-label"));
    const locSelect = el("select");
    locations.forEach((loc, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      const cellPart = loc.cellName ? ` · яч. ${loc.cellName}` : "";
      opt.textContent = `${loc.organizationName} — ${loc.warehouseName}${cellPart} (свободно ${fmtQty(loc.freeStock)})`;
      locSelect.append(opt);
    });
    locSelect.value = String(defaultLocIdx);
    locField.append(locSelect);

    const qtyField = el("div", undefined, "product-card-edit-field");
    const qtyHead = el("div", undefined, "product-receipt-price-head");
    qtyHead.append(el("span", `Количество (${unit})`, "product-card-edit-label"));
    const takeAllBtn = btn("Весь остаток", () => {
      const loc = locations[Number(locSelect.value)] || locations[0];
      if (!loc || loc.freeStock <= 0) return;
      const next = product.integerOnly ? Math.floor(loc.freeStock) : normalizeQty(loc.freeStock);
      if (next > 0) {
        qtyInput.value = String(next);
        dirty = true;
        refreshSummary();
      }
    }, "product-card-link product-stock-take-all");
    qtyHead.append(takeAllBtn);

    const stepper = el("div", undefined, "product-split-stepper");
    const qtyInput = el("input");
    qtyInput.type = "number";
    qtyInput.min = product.integerOnly ? "1" : "0.001";
    qtyInput.step = product.integerOnly ? "1" : "any";
    qtyInput.inputMode = product.integerOnly ? "numeric" : "decimal";
    qtyInput.value = "1";
    qtyInput.required = true;
    qtyInput.setAttribute("aria-label", "Количество для перемещения на расходы");

    const stepQty = (delta) => {
      const loc = locations[Number(locSelect.value)] || locations[0];
      const maxVal = loc ? loc.freeStock : Infinity;
      const current = parseNumericInput(qtyInput.value);
      const base = Number.isFinite(current) ? current : 0;
      const raw = normalizeQty(base + delta);
      const clamped = Math.max(product.integerOnly ? 1 : 0.001, Math.min(maxVal > 0 ? maxVal : raw, raw));
      qtyInput.value = String(product.integerOnly ? Math.max(1, Math.round(clamped)) : clamped);
      dirty = true;
      refreshSummary();
    };
    const decBtn = btn("−", () => stepQty(-1), "product-split-step");
    decBtn.setAttribute("aria-label", "Уменьшить количество");
    const incBtn = btn("+", () => stepQty(1), "product-split-step");
    incBtn.setAttribute("aria-label", "Увеличить количество");
    stepper.append(decBtn, qtyInput, incBtn);
    qtyField.append(qtyHead, stepper);

    stockCard.append(locField, qtyField);

    // Card 2: Expense account, Direction, Comment
    const detailsCard = el("section", undefined, "product-receipt-card");
    detailsCard.append(el("h3", "Счёт затрат и направление («Перемещение запасов»)", "product-receipt-section-title"));

    const detailsGrid = el("div", undefined, "product-receipt-place-grid");
    const accountField = el("label", undefined, "product-card-edit-field");
    accountField.append(el("span", "Счёт затрат", "product-card-edit-label"));
    const accountSelect = el("select");
    for (const acc of accounts) {
      const opt = document.createElement("option");
      opt.value = acc.id;
      opt.textContent = acc.name;
      accountSelect.append(opt);
    }
    if (context.defaultExpenseAccountId && accounts.some((a) => a.id === context.defaultExpenseAccountId)) {
      accountSelect.value = context.defaultExpenseAccountId;
    }
    accountField.append(accountSelect);

    const dirField = el("label", undefined, "product-card-edit-field");
    dirField.append(el("span", "Направление деятельности", "product-card-edit-label"));
    const dirSelect = el("select");
    const emptyDir = document.createElement("option");
    emptyDir.value = "";
    emptyDir.textContent = "Не указано";
    dirSelect.append(emptyDir);
    for (const dir of directions) {
      const opt = document.createElement("option");
      opt.value = dir.id;
      opt.textContent = dir.name;
      dirSelect.append(opt);
    }
    if (context.defaultDirectionId && directions.some((d) => d.id === context.defaultDirectionId)) {
      dirSelect.value = context.defaultDirectionId;
    }
    dirField.append(dirSelect);
    detailsGrid.append(accountField, dirField);

    const commentField = el("label", undefined, "product-card-edit-field");
    commentField.append(el("span", "Комментарий", "product-card-edit-label"));
    const commentInput = el("input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.placeholder = "Необязательно, например: в цех для обслуживания подъёмника";
    commentField.append(commentInput);

    detailsCard.append(detailsGrid, commentField);

    // Actions footer (Cancel left, Primary right)
    const actions = el("div", undefined, "product-card-edit-actions");
    const cancelBtn = btn("Отмена", onCancel, "product-card-action");
    const submitBtn = el("button", "Переместить на расходы", "product-card-action is-service-primary");
    submitBtn.type = "submit";
    actions.append(cancelBtn, submitBtn);

    const refreshSummary = () => {
      const loc = locations[Number(locSelect.value)] || locations[0];
      const free = loc ? normalizeQty(loc.freeStock) : 0;
      const qty = parseNumericInput(qtyInput.value);
      const validQty = Number.isFinite(qty) && qty > 0 ? normalizeQty(qty) : 0;
      const over = validQty > free;
      freeValue.textContent = fmtQty(free);
      qtyValue.textContent = validQty > 0 ? `−${fmtQty(validQty)}` : "—";
      afterValue.textContent = validQty > 0 ? fmtQty(Math.max(0, free - validQty)) : fmtQty(free);
      afterMetric.classList.toggle("is-over", over);
      qtyMetric.classList.toggle("is-over", over);
      takeAllBtn.hidden = free <= 0;
      if (!submitting) {
        submitBtn.textContent = validQty > 0 ? `Переместить ${fmtQty(validQty)}` : "Переместить на расходы";
        submitBtn.disabled = free <= 0;
      }
    };

    locSelect.addEventListener("change", () => { dirty = true; showFeedback(""); refreshSummary(); });
    accountSelect.addEventListener("change", () => { dirty = true; showFeedback(""); });
    dirSelect.addEventListener("change", () => { dirty = true; showFeedback(""); });
    qtyInput.addEventListener("input", () => { dirty = true; showFeedback(""); refreshSummary(); });
    commentInput.addEventListener("input", () => { dirty = true; });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      const loc = locations[Number(locSelect.value)];
      if (!loc) return showFeedback("Выберите склад отправитель.", true);
      const quantity = parseNumericInput(qtyInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) return showFeedback("Укажите количество больше нуля.", true);
      if (product.integerOnly && !Number.isInteger(quantity)) return showFeedback("Для этого товара разрешено только целое количество.", true);
      if (quantity > loc.freeStock) {
        return showFeedback(`Недостаточно свободного остатка (доступно ${fmtQty(loc.freeStock)}).`, true);
      }
      if (!accountSelect.value) return showFeedback("Выберите счёт затрат.", true);

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = "Проводим перемещение…";
      showFeedback("");
      const postingOverlay = showDocPostingOverlay(body, {
        title: "Проведение перемещения",
        subtitle: "Списание на расходы сервиса в 1С…",
      });

      try {
        const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/service-expense`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: loc.organizationId,
            warehouseId: loc.warehouseId,
            cellId: loc.cellId || null,
            quantity,
            expenseAccountId: accountSelect.value,
            directionId: dirSelect.value || null,
            comment: commentInput.value.trim(),
          }),
          signal: combinedSignal(),
        });
        const payload = await response.json().catch(() => ({}));
        if (viewAbort.signal.aborted || !isCurrent()) return;
        if (!response.ok || !payload.ok) {
          throw new Error(payload?.message || "Не удалось провести перемещение на расходы.");
        }
        dirty = false;
        onCompleted?.(payload);
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error instanceof Error ? error.message : "Не удалось провести перемещение.", true);
      } finally {
        postingOverlay.close();
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        refreshSummary();
      }
    });

    refreshSummary();
    form.append(summaryBar, feedback, stockCard, detailsCard, actions);
    body.replaceChildren(form);
  };

  void loadContext();

  return {
    hasDraft: () => dirty,
    getDraftLabel: () => "На расходы сервиса",
    pause: () => {},
    destroy: () => viewAbort.abort(),
  };
}
