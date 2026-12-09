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
      const box = el("div", undefined, "product-receipt-wrap");
      box.append(statusNode(error instanceof Error ? error.message : "Не удалось загрузить данные для списания.", true));
      const actions = el("div", undefined, "product-card-edit-actions");
      actions.append(btn("Повторить", () => void loadContext(), "product-card-action"), btn("Назад", onCancel, "product-card-action"));
      box.append(actions);
      body.replaceChildren(box);
    }
  };

  const mountForm = (context) => {
    const product = context.product || {};
    const locations = Array.isArray(context.locations) ? context.locations : [];
    const reasons = Array.isArray(context.reasons) ? context.reasons : [];
    const suppliers = Array.isArray(context.suppliers) ? context.suppliers : [];

    const wrap = el("div", undefined, "product-receipt-wrap");
    const intro = el("div", undefined, "product-receipt-intro");
    const title = el("strong", product.name || card.name || "Товар");
    const meta = el("span", [product.brand, product.article].filter(Boolean).join(" · "), "product-card-muted");
    intro.append(title, meta);
    wrap.append(intro);

    if (!product.canWriteOff) {
      wrap.append(statusNode(product.blockedReason || "Списание этого товара через агрегатор недоступно.", true));
      const actions = el("div", undefined, "product-card-edit-actions");
      actions.append(btn("Вернуться в карточку", onCancel, "product-card-action"));
      wrap.append(actions);
      body.replaceChildren(wrap);
      return;
    }

    const form = el("form", undefined, "product-card-edit-form");
    const notice = el("p", "", "product-card-muted");
    notice.hidden = true;
    notice.setAttribute("role", "status");

    // 1. Stock location
    const locField = el("label", undefined, "product-card-field");
    locField.append(el("span", "Организация / склад списания", "product-card-field-label"));
    const locSelect = el("select");
    locations.forEach((loc, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      const cellPart = loc.cellName ? ` · яч. ${loc.cellName}` : "";
      opt.textContent = `${loc.organizationName} — ${loc.warehouseName}${cellPart} (свободно ${quantityFormat.format(loc.freeStock)} ${product.unit || "шт"})`;
      locSelect.append(opt);
    });
    const firstWithFree = locations.findIndex((l) => l.freeStock > 0);
    if (firstWithFree >= 0) locSelect.value = String(firstWithFree);
    locField.append(locSelect);

    // 2. Reason (default "Брак")
    const reasonField = el("label", undefined, "product-card-field");
    reasonField.append(el("span", "Причина списания", "product-card-field-label"));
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

    // 3. Supplier (shown only when reason requires supplier, e.g. "Возврат")
    const supplierField = el("label", undefined, "product-card-field");
    supplierField.append(el("span", "Поставщик возврата", "product-card-field-label"));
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

    const syncSupplierVisibility = () => {
      const selected = reasons.find((r) => r.id === reasonSelect.value);
      const required = Boolean(selected?.requiresSupplier);
      supplierField.hidden = !required;
      supplierSelect.required = required;
    };
    syncSupplierVisibility();

    // 4. Quantity
    const qtyField = el("label", undefined, "product-card-field");
    const qtyLabel = el("span", `Количество (${product.unit || "шт."})`, "product-card-field-label");
    const qtyInput = el("input");
    qtyInput.type = "text";
    qtyInput.inputMode = product.integerOnly ? "numeric" : "decimal";
    qtyInput.value = "1";
    qtyInput.required = true;
    const qtyHint = el("span", "", "product-card-muted");
    const syncQtyHint = () => {
      const loc = locations[Number(locSelect.value)] || locations[0];
      qtyHint.textContent = loc ? `Свободно на складе: ${quantityFormat.format(loc.freeStock)} ${product.unit || "шт."}` : "";
    };
    syncQtyHint();
    qtyField.append(qtyLabel, qtyInput, qtyHint);

    // 5. Comment
    const commentField = el("label", undefined, "product-card-field");
    commentField.append(el("span", "Комментарий (необязательно)", "product-card-field-label"));
    const commentInput = el("input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.placeholder = "Например: трещина корпуса, дефект при осмотре";
    commentField.append(commentInput);

    locSelect.addEventListener("change", () => { dirty = true; syncQtyHint(); });
    reasonSelect.addEventListener("change", () => { dirty = true; syncSupplierVisibility(); });
    supplierSelect.addEventListener("change", () => { dirty = true; });
    qtyInput.addEventListener("input", () => { dirty = true; });
    commentInput.addEventListener("input", () => { dirty = true; });

    const submitBtn = el("button", "Списать товар", "product-card-action is-danger-primary");
    submitBtn.type = "submit";
    const cancelBtn = btn("Отмена", onCancel, "product-card-action");
    const actions = el("div", undefined, "product-card-edit-actions");
    actions.append(submitBtn, cancelBtn);

    const setNotice = (msg, isError = false) => {
      notice.textContent = msg;
      notice.hidden = !msg;
      notice.className = isError ? "product-card-error" : "product-card-muted";
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      const loc = locations[Number(locSelect.value)];
      if (!loc) return setNotice("Выберите склад списания.", true);
      const quantity = parseNumericInput(qtyInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) return setNotice("Укажите количество больше нуля.", true);
      if (product.integerOnly && !Number.isInteger(quantity)) return setNotice("Для этого товара разрешено только целое количество.", true);
      if (quantity > loc.freeStock) {
        return setNotice(`Недостаточно свободного остатка (доступно ${quantityFormat.format(loc.freeStock)}).`, true);
      }
      const selectedReason = reasons.find((r) => r.id === reasonSelect.value);
      if (!selectedReason) return setNotice("Выберите причину списания.", true);
      if (selectedReason.requiresSupplier && !supplierSelect.value) {
        return setNotice("Для причины «Возврат» выберите поставщика.", true);
      }

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = "Проводим списание…";
      setNotice("");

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
        setNotice(error instanceof Error ? error.message : "Не удалось провести списание.", true);
      } finally {
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = "Списать товар";
      }
    });

    form.append(locField, reasonField, supplierField, qtyField, commentField, notice, actions);
    wrap.append(form);
    body.replaceChildren(wrap);
  };

  void loadContext();

  return {
    hasDraft: () => dirty,
    getDraftLabel: () => "Списание",
    pause: () => {},
    destroy: () => viewAbort.abort(),
  };
}
