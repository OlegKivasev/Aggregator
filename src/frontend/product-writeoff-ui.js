import { createBatterySerialsBanner } from "./battery-serials-banner.js?v=bat-2";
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

export function renderProductWriteOffView({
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
    body.replaceChildren(statusNode("Загружаем остатки и причины списания из 1С…"));
    try {
      const context = await read(
        `/api/nomenclature/products/${encodeURIComponent(productId)}/write-off-context`,
        combinedSignal(),
      );
      if (viewAbort.signal.aborted || !isCurrent()) return;
      mountForm(context);
    } catch (error) {
      if (viewAbort.signal.aborted || !isCurrent()) return;
      const box = el("div", undefined, "product-receipt-form");
      const errBanner = el("div", error instanceof Error ? error.message : "Не удалось загрузить данные для списания.", "product-card-replacements-feedback product-card-replacements-error");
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
    const reasons = Array.isArray(context.reasons) ? context.reasons : [];
    const suppliers = Array.isArray(context.suppliers) ? context.suppliers : [];
    const orderItems = Array.isArray(context.orderItems) ? context.orderItems : [];
    const ordersCheckSupported = context.ordersCheckSupported !== false;
    const unit = product.unit || card.unit || "шт.";
    const fmtQty = (value) => `${quantityFormat.format(normalizeQty(value))} ${unit}`;

    if (!product.canWriteOff || !locations.length) {
      const box = el("div", undefined, "product-receipt-form");
      const msg = !product.canWriteOff
        ? (product.blockedReason || "Списание этого товара через агрегатор недоступно.")
        : "Нет доступных свободных остатков для списания.";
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

    const form = el("form", undefined, "product-receipt-form product-writeoff-form");
    form.noValidate = true;

    // Live stock summary bar (consistent with receipt & split views)
    const summaryBar = el("div", undefined, "product-split-summary product-writeoff-summary");
    const metrics = el("div", undefined, "product-split-metrics");
    const freeMetric = el("div", undefined, "product-split-metric");
    const freeValue = el("strong", "—");
    freeMetric.append(el("span", "Свободно на складе"), freeValue);

    const qtyMetric = el("div", undefined, "product-split-metric");
    const qtyValue = el("strong", "—");
    qtyMetric.append(el("span", "Спишется"), qtyValue);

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

    // Card 1: Location & Quantity
    const stockCard = el("section", undefined, "product-receipt-card");
    stockCard.append(el("h3", "Склад и количество списания", "product-receipt-section-title"));

    const locField = el("label", undefined, "product-card-edit-field");
    locField.append(el("span", "Организация и склад", "product-card-edit-label"));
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
    qtyInput.setAttribute("aria-label", "Количество списания");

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

    // Card 2: Reason, Supplier (conditional), Comment
    const detailsCard = el("section", undefined, "product-receipt-card");
    detailsCard.append(el("h3", "Параметры документа «Списание запасов»", "product-receipt-section-title"));

    const detailsGrid = el("div", undefined, "product-receipt-place-grid");
    const reasonField = el("label", undefined, "product-card-edit-field");
    reasonField.append(el("span", "Причина списания", "product-card-edit-label"));
    const reasonSelect = el("select");
    for (const r of reasons) {
      const opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = r.name;
      reasonSelect.append(opt);
    }
    if (context.defaultReasonId && reasons.some((r) => r.id === context.defaultReasonId)) {
      reasonSelect.value = context.defaultReasonId;
    }
    reasonField.append(reasonSelect);

    const supplierField = el("label", undefined, "product-card-edit-field");
    supplierField.append(el("span", "Поставщик возврата", "product-card-edit-label"));
    const supplierSelect = el("select");
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = "Выберите поставщика…";
    supplierSelect.append(emptyOpt);
    for (const s of suppliers) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.name;
      supplierSelect.append(opt);
    }
    supplierField.append(supplierSelect);
    detailsGrid.append(reasonField, supplierField);

    const syncSupplierVisibility = () => {
      const selected = reasons.find((r) => r.id === reasonSelect.value);
      const required = Boolean(selected?.requiresSupplier);
      supplierField.hidden = !required;
      supplierSelect.required = required;
    };
    syncSupplierVisibility();

    const commentField = el("label", undefined, "product-card-edit-field");
    commentField.append(el("span", "Комментарий", "product-card-edit-label"));
    const commentInput = el("input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.placeholder = "Необязательно, например: трещина корпуса, дефект при осмотре";
    commentField.append(commentInput);

    detailsCard.append(detailsGrid, commentField);

    // Card 3 (conditional): Active customer orders / repair orders containing this product (mirrors 1C dialog)
    const orderRows = [];
    let ordersCard = null;
    let ordersBadge = null;
    let ordersUncheckedHint = null;
    let ordersUnsupportedNote = null;

    const getValidWriteOffQty = () => {
      const parsed = parseNumericInput(qtyInput.value);
      return Number.isFinite(parsed) && parsed > 0 ? normalizeQty(parsed) : 0;
    };

    const clampOrderQty = (raw) => {
      const norm = normalizeQty(Math.max(0, raw));
      return product.integerOnly ? Math.floor(norm) : norm;
    };

    const selectedOrderQtyExcluding = (excludeRow) => {
      let total = 0;
      for (const row of orderRows) {
        if (row === excludeRow || !row.selected) continue;
        total = normalizeQty(total + row.removeQty);
      }
      return total;
    };

    const syncOrderRowDom = (row) => {
      row.checkbox.checked = row.selected;
      row.qtyInput.value = row.selected && row.removeQty > 0 ? String(row.removeQty) : "0";
      row.rowEl.classList.toggle("is-selected", row.selected && row.removeQty > 0);
    };

    const refreshOrdersSummary = () => {
      if (!ordersCard) return;
      const writeOffQty = getValidWriteOffQty();
      let selectedTotal = 0;
      let selectedCount = 0;
      for (const row of orderRows) {
        if (row.selected && row.removeQty > 0) {
          selectedTotal = normalizeQty(selectedTotal + row.removeQty);
          selectedCount += 1;
        }
      }
      if (ordersBadge) {
        ordersBadge.textContent = selectedCount > 0
          ? `К удалению: ${fmtQty(selectedTotal)} из ${fmtQty(writeOffQty)}`
          : "Без изменения заказов";
        ordersBadge.classList.toggle("is-active", selectedCount > 0);
      }
      if (ordersUncheckedHint) {
        ordersUncheckedHint.hidden = selectedCount > 0;
      }
    };

    const syncOrdersToWriteOffQty = () => {
      if (!orderRows.length) return;
      const writeOffQty = getValidWriteOffQty();
      if (orderRows.length === 1 && orderRows[0].selected && !orderRows[0].manuallyEdited) {
        const autoQty = clampOrderQty(Math.min(orderRows[0].item.orderQuantity, writeOffQty));
        orderRows[0].removeQty = autoQty;
        syncOrderRowDom(orderRows[0]);
        refreshOrdersSummary();
        return;
      }
      let remaining = writeOffQty;
      for (const row of orderRows) {
        if (!row.selected) continue;
        const allowed = clampOrderQty(Math.min(row.item.orderQuantity, remaining));
        if (row.removeQty > allowed) {
          row.removeQty = allowed;
          if (row.removeQty <= 0) row.selected = false;
          syncOrderRowDom(row);
        }
        remaining = normalizeQty(Math.max(0, remaining - row.removeQty));
      }
      refreshOrdersSummary();
    };

    if (orderItems.length > 0) {
      ordersCard = el("section", undefined, "product-receipt-card product-writeoff-orders");
      const ordersHead = el("div", undefined, "product-writeoff-orders-head");
      ordersHead.append(
        el(
          "h3",
          orderItems.length === 1
            ? "Товар есть в активном заказе"
            : `Товар найден в активных заказах (${orderItems.length})`,
          "product-receipt-section-title",
        ),
      );
      ordersBadge = el("span", "", "product-writeoff-orders-badge");
      ordersHead.append(ordersBadge);

      const single = orderItems.length === 1 ? orderItems[0] : null;
      const hintText = single
        ? (single.hasSupplierOrder
          ? `Товар был заказан через заказ поставщику (${single.supplierOrderLabel}) для контрагента «${single.counterpartyName || "Не указан"}» (${single.orderLabel}). Отметьте галочку, чтобы при списании удалить (уменьшить) его из заказа.`
          : `Товар находится в заказе контрагента «${single.counterpartyName || "Не указан"}» (${single.orderLabel}). Отметьте галочку, чтобы при списании удалить (уменьшить) его из заказа.`)
        : "Отметьте галочками заказы, из которых нужно удалить (уменьшить) товар при списании. Если снять галочки, товар спишется со склада без изменения заказов.";
      const ordersHint = el("p", hintText, "product-writeoff-orders-hint");

      const ordersList = el("div", undefined, "product-writeoff-orders-list");
      const initialWriteOffQty = getValidWriteOffQty();
      const autoSelectSingle = orderItems.length === 1;

      for (const item of orderItems) {
        const rowEl = el("div", undefined, "product-writeoff-order-row");
        const checkLabel = el("label", undefined, "product-writeoff-order-check");
        const checkbox = el("input");
        checkbox.type = "checkbox";

        const info = el("div", undefined, "product-writeoff-order-info");
        info.append(el("strong", item.orderLabel, "product-writeoff-order-title"));
        const sourceText = item.hasSupplierOrder ? item.supplierOrderLabel : "Со склада";
        const metaParts = [
          item.counterpartyName || "Контрагент не указан",
          sourceText,
          `В заказе: ${fmtQty(item.orderQuantity)}`,
        ];
        info.append(el("span", metaParts.join(" · "), "product-writeoff-order-meta"));
        checkLabel.append(checkbox, info);

        const qtyWrap = el("label", undefined, "product-writeoff-order-qty");
        qtyWrap.append(el("span", "К удалению", "product-writeoff-order-qty-label"));
        const orderQtyInput = el("input", undefined, "product-writeoff-order-qty-input");
        orderQtyInput.type = "number";
        orderQtyInput.min = "0";
        orderQtyInput.max = String(item.orderQuantity);
        orderQtyInput.step = product.integerOnly ? "1" : "any";
        orderQtyInput.inputMode = product.integerOnly ? "numeric" : "decimal";
        orderQtyInput.setAttribute("aria-label", `Количество к удалению из заказа ${item.orderLabel}`);
        qtyWrap.append(orderQtyInput);

        const initialQty = autoSelectSingle
          ? clampOrderQty(Math.min(item.orderQuantity, initialWriteOffQty))
          : 0;
        const row = {
          item,
          selected: autoSelectSingle && initialQty > 0,
          removeQty: autoSelectSingle ? initialQty : 0,
          manuallyEdited: false,
          checkbox,
          qtyInput: orderQtyInput,
          rowEl,
        };
        syncOrderRowDom(row);

        checkbox.addEventListener("change", () => {
          dirty = true;
          showFeedback("");
          if (!checkbox.checked) {
            row.selected = false;
            row.removeQty = 0;
            row.manuallyEdited = true;
            syncOrderRowDom(row);
            refreshSummary();
            return;
          }
          const writeOffQty = getValidWriteOffQty();
          const already = selectedOrderQtyExcluding(row);
          const available = normalizeQty(writeOffQty - already);
          const next = clampOrderQty(Math.min(row.item.orderQuantity, available));
          if (next <= 0) {
            row.selected = false;
            row.removeQty = 0;
            syncOrderRowDom(row);
            showFeedback(
              `По товару уже распределено всё списываемое количество (${fmtQty(writeOffQty)}). Сначала снимите галочку или уменьшите «К удалению» в другом заказе.`,
              true,
            );
            refreshSummary();
            return;
          }
          row.selected = true;
          row.removeQty = next;
          row.manuallyEdited = false;
          syncOrderRowDom(row);
          refreshSummary();
        });

        const applyOrderQtyInput = (commit) => {
          dirty = true;
          showFeedback("");
          const parsed = parseNumericInput(orderQtyInput.value);
          if (!Number.isFinite(parsed) || parsed <= 0) {
            row.selected = false;
            row.removeQty = 0;
            row.manuallyEdited = true;
            row.checkbox.checked = false;
            row.rowEl.classList.remove("is-selected");
            if (commit) orderQtyInput.value = "0";
            refreshSummary();
            return;
          }
          const writeOffQty = getValidWriteOffQty();
          const already = selectedOrderQtyExcluding(row);
          const available = Math.max(0, normalizeQty(writeOffQty - already));
          const maxForRow = clampOrderQty(Math.min(row.item.orderQuantity, available));
          let value = product.integerOnly ? Math.round(parsed) : normalizeQty(parsed);
          if (value > maxForRow) {
            value = maxForRow;
            if (maxForRow <= 0) {
              row.selected = false;
              row.removeQty = 0;
              row.manuallyEdited = true;
              syncOrderRowDom(row);
              showFeedback(`По товару уже распределено всё списываемое количество (${fmtQty(writeOffQty)}).`, true);
              refreshSummary();
              return;
            }
            showFeedback(`Нельзя указать к удалению из заказа больше ${fmtQty(maxForRow)}.`, true);
          }
          row.removeQty = value;
          row.selected = value > 0;
          row.manuallyEdited = true;
          row.checkbox.checked = row.selected;
          row.rowEl.classList.toggle("is-selected", row.selected);
          if (commit || parsed > maxForRow) orderQtyInput.value = String(value);
          refreshSummary();
        };

        orderQtyInput.addEventListener("input", () => applyOrderQtyInput(false));
        orderQtyInput.addEventListener("change", () => applyOrderQtyInput(true));

        rowEl.append(checkLabel, qtyWrap);
        ordersList.append(rowEl);
        orderRows.push(row);
      }

      ordersUncheckedHint = el(
        "p",
        "Галочки сняты — товар спишется только со склада, заказы не изменятся.",
        "product-writeoff-orders-unchecked",
      );
      ordersCard.append(ordersHead, ordersHint, ordersList, ordersUncheckedHint);
    } else if (!ordersCheckSupported) {
      ordersUnsupportedNote = el(
        "p",
        "Проверка наличия товара в активных заказах станет доступна после обновления расширения 1С.",
        "product-card-muted product-writeoff-orders-unsupported",
      );
    }

    // Actions footer (Cancel left, Primary right — matches receipt/split/edit)
    const actions = el("div", undefined, "product-card-edit-actions");
    const cancelBtn = btn("Отмена", onCancel, "product-card-action");
    const submitBtn = el("button", "Списать товар", "product-card-action is-danger-primary");
    submitBtn.type = "submit";
    actions.append(cancelBtn, submitBtn);

    const batteryBanner = product.isBattery
      ? createBatterySerialsBanner({
          mode: "writeoff",
          documentType: "writeOff",
          onChange: () => { dirty = true; showFeedback(""); },
        })
      : null;
    if (batteryBanner) {
      if (context.batterySerials) {
        batteryBanner.applyContext(context.batterySerials, { resetDirty: true, checkedIds: [productId] });
      }
      viewAbort.signal.addEventListener("abort", () => batteryBanner.destroy(), { once: true });
    }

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
      syncOrdersToWriteOffQty();
      if (batteryBanner) {
        void batteryBanner.syncItems(
          [{ productId, name: product.name || card.name || "Аккумулятор", quantity: Math.max(1, Math.round(validQty || 1)), isBattery: true }],
          { fetchMissing: !context.batterySerials },
        );
      }
      const selectedOrdersCount = orderRows.filter((row) => row.selected && row.removeQty > 0).length;
      if (!submitting) {
        if (validQty <= 0) {
          submitBtn.textContent = "Списать товар";
        } else if (selectedOrdersCount === 1) {
          submitBtn.textContent = `Списать ${fmtQty(validQty)} и убрать из заказа`;
        } else if (selectedOrdersCount > 1) {
          submitBtn.textContent = `Списать ${fmtQty(validQty)} и убрать из ${selectedOrdersCount} заказов`;
        } else {
          submitBtn.textContent = `Списать ${fmtQty(validQty)}`;
        }
        submitBtn.disabled = free <= 0;
      }
    };

    locSelect.addEventListener("change", () => { dirty = true; showFeedback(""); refreshSummary(); });
    reasonSelect.addEventListener("change", () => { dirty = true; showFeedback(""); syncSupplierVisibility(); });
    supplierSelect.addEventListener("change", () => { dirty = true; showFeedback(""); });
    qtyInput.addEventListener("input", () => { dirty = true; showFeedback(""); refreshSummary(); });
    commentInput.addEventListener("input", () => { dirty = true; });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      const loc = locations[Number(locSelect.value)];
      if (!loc) return showFeedback("Выберите склад списания.", true);
      const quantity = parseNumericInput(qtyInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) return showFeedback("Укажите количество больше нуля.", true);
      if (product.integerOnly && !Number.isInteger(quantity)) return showFeedback("Для этого товара разрешено только целое количество.", true);
      if (quantity > loc.freeStock) {
        return showFeedback(`Недостаточно свободного остатка (доступно ${fmtQty(loc.freeStock)}).`, true);
      }
      const selectedReason = reasons.find((r) => r.id === reasonSelect.value);
      if (!selectedReason) return showFeedback("Выберите причину списания.", true);
      if (selectedReason.requiresSupplier && !supplierSelect.value) {
        return showFeedback("Для причины «Возврат» выберите поставщика.", true);
      }

      const orderRemovals = [];
      let totalOrderRemoval = 0;
      for (const row of orderRows) {
        if (!row.selected || row.removeQty <= 0) continue;
        if (product.integerOnly && !Number.isInteger(row.removeQty)) {
          return showFeedback("Для этого товара количество к удалению из заказа должно быть целым.", true);
        }
        if (row.removeQty > row.item.orderQuantity) {
          return showFeedback(`В заказе ${row.item.orderLabel} доступно только ${fmtQty(row.item.orderQuantity)}.`, true);
        }
        totalOrderRemoval = normalizeQty(totalOrderRemoval + row.removeQty);
        orderRemovals.push({ orderId: row.item.orderId, quantity: row.removeQty });
      }
      if (totalOrderRemoval > normalizeQty(quantity)) {
        return showFeedback("Количество к удалению из заказов превышает количество списания.", true);
      }
      if (batteryBanner) {
        const batErr = batteryBanner.validateForPost();
        if (batErr) return showFeedback(batErr, true);
      }

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = orderRemovals.length > 0 ? "Списываем и обновляем заказы…" : "Проводим списание…";
      showFeedback("");
      const postingOverlay = showDocPostingOverlay(body, {
        title: "Проведение списания",
        subtitle: orderRemovals.length > 0
          ? "Списание и обновление заказов в 1С…"
          : "Проведение документа в 1С…",
      });

      try {
        const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/write-off`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: loc.organizationId,
            warehouseId: loc.warehouseId,
            cellId: loc.cellId || null,
            quantity,
            reasonId: selectedReason.id,
            supplierId: selectedReason.requiresSupplier ? supplierSelect.value : null,
            comment: commentInput.value.trim(),
            ...(orderRemovals.length > 0 ? { orderRemovals } : {}),
            ...(batteryBanner ? { batterySerials: batteryBanner.getSlotsPayload() } : {}),
          }),
          signal: combinedSignal(),
        });
        const payload = await response.json().catch(() => ({}));
        if (viewAbort.signal.aborted || !isCurrent()) return;
        if (!response.ok || !payload.ok) {
          throw new Error(payload?.message || "Не удалось провести списание товара.");
        }
        dirty = false;
        onCompleted?.(payload);
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error instanceof Error ? error.message : "Не удалось провести списание.", true);
      } finally {
        postingOverlay.close();
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        refreshSummary();
      }
    });

    refreshSummary();
    form.append(summaryBar, feedback);
    if (batteryBanner) form.append(batteryBanner.element);
    form.append(stockCard, detailsCard);
    if (ordersCard) form.append(ordersCard);
    else if (ordersUnsupportedNote) form.append(ordersUnsupportedNote);
    form.append(actions);
    body.replaceChildren(form);
  };

  void loadContext();

  return {
    hasDraft: () => dirty,
    getDraftLabel: () => "Списание",
    pause: () => {},
    destroy: () => viewAbort.abort(),
  };
}
