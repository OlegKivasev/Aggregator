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
      const box = el("div", undefined, "product-receipt-wrap");
      box.append(statusNode(error instanceof Error ? error.message : "Не удалось загрузить данные для перемещения на расходы.", true));
      const actions = el("div", undefined, "product-card-edit-actions");
      actions.append(btn("Повторить", () => void loadContext(), "product-card-action"), btn("Назад", onCancel, "product-card-action"));
      box.append(actions);
      body.replaceChildren(box);
    }
  };

  const mountForm = (context) => {
    const product = context.product || {};
    const locations = Array.isArray(context.locations) ? context.locations : [];
    const accounts = Array.isArray(context.expenseAccounts) ? context.expenseAccounts : [];
    const directions = Array.isArray(context.directions) ? context.directions : [];

    const wrap = el("div", undefined, "product-receipt-wrap");
    const intro = el("div", undefined, "product-receipt-intro");
    const title = el("strong", product.name || card.name || "Товар");
    const meta = el("span", "Документ «Перемещение запасов» · Операция «Списание на расходы»", "product-card-muted");
    intro.append(title, meta);
    wrap.append(intro);

    if (!product.canTransfer) {
      wrap.append(statusNode(product.blockedReason || "Перемещение на расходы для этого товара недоступно.", true));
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

    // 1. Source location
    const locField = el("label", undefined, "product-card-field");
    locField.append(el("span", "Отправитель (организация / склад)", "product-card-field-label"));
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

    // 2. Expense account (default "Расходные материалы")
    const accountField = el("label", undefined, "product-card-field");
    accountField.append(el("span", "Счёт затрат", "product-card-field-label"));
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

    // 3. Direction (default "Автосервис")
    const dirField = el("label", undefined, "product-card-field");
    dirField.append(el("span", "Направление деятельности", "product-card-field-label"));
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

    // 4. Quantity
    const qtyField = el("label", undefined, "product-card-field");
    qtyField.append(el("span", `Количество (${product.unit || "шт."})`, "product-card-field-label"));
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
    qtyField.append(qtyInput, qtyHint);

    // 5. Comment
    const commentField = el("label", undefined, "product-card-field");
    commentField.append(el("span", "Комментарий (необязательно)", "product-card-field-label"));
    const commentInput = el("input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.placeholder = "Например: в цех для обслуживания подъёмника";
    commentField.append(commentInput);

    locSelect.addEventListener("change", () => { dirty = true; syncQtyHint(); });
    accountSelect.addEventListener("change", () => { dirty = true; });
    dirSelect.addEventListener("change", () => { dirty = true; });
    qtyInput.addEventListener("input", () => { dirty = true; });
    commentInput.addEventListener("input", () => { dirty = true; });

    const submitBtn = el("button", "Переместить на расходы", "product-card-action is-service-primary");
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
      if (!loc) return setNotice("Выберите склад отправитель.", true);
      const quantity = parseNumericInput(qtyInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) return setNotice("Укажите количество больше нуля.", true);
      if (product.integerOnly && !Number.isInteger(quantity)) return setNotice("Для этого товара разрешено только целое количество.", true);
      if (quantity > loc.freeStock) {
        return setNotice(`Недостаточно свободного остатка (доступно ${quantityFormat.format(loc.freeStock)}).`, true);
      }
      if (!accountSelect.value) return setNotice("Выберите счёт затрат.", true);

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = "Проводим перемещение…";
      setNotice("");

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
        setNotice(error instanceof Error ? error.message : "Не удалось провести перемещение.", true);
      } finally {
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = "Переместить на расходы";
      }
    });

    form.append(locField, accountField, dirField, qtyField, commentField, notice, actions);
    wrap.append(form);
    body.replaceChildren(wrap);
  };

  void loadContext();

  return {
    hasDraft: () => dirty,
    getDraftLabel: () => "На расходы сервиса",
    pause: () => {},
    destroy: () => viewAbort.abort(),
  };
}
