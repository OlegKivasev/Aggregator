export function normalizeBrandNamePreview(value) {
  const cleaned = String(value ?? "").replace(/\u00a0/g, " ").trim();
  if (!cleaned) return "";
  // Mirrors 1C ТРег(НРег(...)): capitalize the first letter of each word (delimited by non-letter/digit chars).
  return cleaned
    .toLocaleLowerCase("ru-RU")
    .replace(/(^|[^0-9A-Za-zА-Яа-яЁё])([A-Za-zА-Яа-яЁё])/g, (_, sep, ch) => sep + ch.toLocaleUpperCase("ru-RU"));
}

export function replaceBrandSuffix(rawName, oldBrand, newBrand, maxLength = 100) {
  const result = String(rawName ?? "").replace(/\u00a0/g, " ").trim();
  const prev = String(oldBrand ?? "").trim();
  const next = String(newBrand ?? "").trim();
  if (!result || !prev || !next) return result;
  const oldSuffix = ` | ${prev}`;
  if (!result.endsWith(oldSuffix)) return result;
  let base = result.slice(0, result.length - oldSuffix.length).trim();
  const newSuffix = ` | ${next}`;
  if (maxLength > 0) {
    const maxBase = maxLength - newSuffix.length;
    if (maxBase < 1) return result;
    base = base.slice(0, maxBase).trim();
  }
  if (!base) return result;
  return `${base}${newSuffix}`;
}

export function createBrandEditorForm({
  mode = "create",
  initialBrand = null,
  getSignal,
  onSaved,
  onCancel,
  classPrefix = "brand-editor",
  createEndpoint = "/api/nomenclature/brands",
} = {}) {
  const isEdit = mode === "edit";
  const originalName = isEdit ? String(initialBrand?.name ?? "").trim() : "";

  const container = document.createElement("div");
  container.className = `${classPrefix}-form`;

  const title = document.createElement("p");
  title.className = `${classPrefix}-title`;
  title.textContent = isEdit ? "Редактирование бренда в 1С" : "Новый бренд в 1С";

  const nameLabel = document.createElement("label");
  nameLabel.className = "product-card-edit-field";
  const nameCaption = document.createElement("span");
  nameCaption.className = "product-card-edit-label";
  nameCaption.textContent = "Наименование бренда";
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.maxLength = 100;
  nameInput.autocomplete = "off";
  nameInput.placeholder = "Например: MANN-FILTER";
  nameInput.value = initialBrand?.name ?? "";
  nameLabel.append(nameCaption, nameInput);

  const synonymsLabel = document.createElement("label");
  synonymsLabel.className = "product-card-edit-field";
  const synonymsCaption = document.createElement("span");
  synonymsCaption.className = "product-card-edit-label";
  synonymsCaption.textContent = isEdit ? "Синонимы" : "Синонимы (необязательно)";
  const synonymsInput = document.createElement("input");
  synonymsInput.type = "text";
  synonymsInput.maxLength = 500;
  synonymsInput.autocomplete = "off";
  synonymsInput.placeholder = "Через запятую, например: MANN, MANN FILTER";
  synonymsInput.value = initialBrand?.synonyms ?? "";
  synonymsLabel.append(synonymsCaption, synonymsInput);

  const normalizeLabel = document.createElement("label");
  normalizeLabel.className = `product-card-picker-chain ${classPrefix}-normalize`;
  const normalizeInput = document.createElement("input");
  normalizeInput.type = "checkbox";
  normalizeInput.checked = initialBrand?.normalizeName === undefined ? true : Boolean(initialBrand.normalizeName);
  const normalizeText = document.createElement("span");
  const normalizeStrong = document.createElement("strong");
  normalizeStrong.textContent = "Нормализация наименования";
  const normalizeSmall = document.createElement("small");
  normalizeSmall.textContent = "Первая буква слов заглавная, остальные строчные. Снимите для аббревиатур (KYB, NGK, VAG).";
  normalizeText.append(normalizeStrong, normalizeSmall);
  normalizeLabel.append(normalizeInput, normalizeText);

  const renameNote = document.createElement("p");
  renameNote.className = "brand-editor-rename-note";
  renameNote.hidden = true;

  const status = document.createElement("p");
  status.className = "product-card-muted product-card-edit-hint";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.hidden = true;

  const actions = document.createElement("div");
  actions.className = `${classPrefix}-actions`;
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "product-card-action";
  cancelBtn.textContent = "Отмена";
  const submitBtn = document.createElement("button");
  submitBtn.type = "button";
  submitBtn.className = "product-card-action product-card-picker-add";
  submitBtn.textContent = isEdit ? "Сохранить бренд" : "Создать бренд";
  actions.append(cancelBtn, submitBtn);

  container.append(title, nameLabel, synonymsLabel, normalizeLabel, renameNote, status, actions);

  let saving = false;

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? "product-card-error product-card-edit-hint" : "product-card-muted product-card-edit-hint";
    status.setAttribute("role", isError ? "alert" : "status");
    status.hidden = !message;
  };

  const updateRenameNote = () => {
    if (!isEdit || !originalName) {
      renameNote.hidden = true;
      return;
    }
    const raw = nameInput.value.trim();
    const effective = normalizeInput.checked ? normalizeBrandNamePreview(raw) : raw;
    if (effective && effective !== originalName) {
      renameNote.textContent = `При сохранении бренд «${originalName}» будет переименован в «${effective}» и обновится в названии всех товаров с этим брендом в 1С.`;
      renameNote.hidden = false;
    } else {
      renameNote.hidden = true;
    }
  };

  nameInput.addEventListener("input", updateRenameNote);
  normalizeInput.addEventListener("change", updateRenameNote);
  updateRenameNote();

  const setControlsDisabled = (disabled) => {
    submitBtn.disabled = disabled;
    cancelBtn.disabled = disabled;
    nameInput.disabled = disabled;
    synonymsInput.disabled = disabled;
    normalizeInput.disabled = disabled;
  };

  const submit = async () => {
    if (saving) return;
    const name = nameInput.value.trim();
    const synonyms = synonymsInput.value.trim();
    if (!name || name.length > 100) {
      setStatus("Укажите наименование бренда длиной до 100 символов.", true);
      nameInput.focus();
      return;
    }
    if (!/[0-9A-Za-zА-Яа-яЁё]/.test(name)) {
      setStatus("Наименование бренда должно содержать хотя бы одну букву или цифру.", true);
      nameInput.focus();
      return;
    }
    if (synonyms.length > 500) {
      setStatus("Синонимы бренда должны содержать не более 500 символов.", true);
      synonymsInput.focus();
      return;
    }
    saving = true;
    setControlsDisabled(true);
    const effective = normalizeInput.checked ? normalizeBrandNamePreview(name) : name;
    setStatus(isEdit && effective !== originalName
      ? "Сохраняем бренд и обновляем товары в 1С…"
      : isEdit ? "Сохраняем бренд в 1С…" : "Создаём бренд в 1С…");
    try {
      const parentSignal = getSignal?.();
      const timeoutMs = isEdit ? 95_000 : 35_000;
      const signal = parentSignal
        ? AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const endpoint = isEdit
        ? `/api/nomenclature/brands/${encodeURIComponent(initialBrand.id)}`
        : createEndpoint;
      const response = await fetch(endpoint, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          synonyms,
          normalizeName: normalizeInput.checked,
        }),
        cache: "no-store",
        signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok || !payload?.brand) {
        throw new Error(typeof payload?.message === "string"
          ? payload.message
          : isEdit ? "Не удалось сохранить бренд в 1С." : "Не удалось создать бренд в 1С.");
      }
      setStatus("");
      onSaved?.({
        brand: payload.brand,
        previousName: typeof payload.previousName === "string" ? payload.previousName : originalName,
        updatedProductsCount: Number.isSafeInteger(payload.updatedProductsCount) ? payload.updatedProductsCount : 0,
      });
    } catch (error) {
      if (error?.name === "AbortError") return;
      setStatus(error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте бренд в 1С перед повтором."
        : error instanceof Error ? error.message
          : isEdit ? "Не удалось сохранить бренд в 1С." : "Не удалось создать бренд в 1С.", true);
    } finally {
      saving = false;
      setControlsDisabled(false);
    }
  };

  cancelBtn.addEventListener("click", () => {
    if (!saving) onCancel?.();
  });
  submitBtn.addEventListener("click", () => { void submit(); });
  for (const input of [nameInput, synonymsInput]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void submit();
      }
    });
  }

  return {
    element: container,
    nameInput,
    synonymsInput,
    normalizeInput,
    submitBtn,
    cancelBtn,
    focus() {
      nameInput.focus();
      nameInput.select();
    },
    isSaving() {
      return saving;
    },
    setValues(brand) {
      nameInput.value = brand?.name ?? "";
      synonymsInput.value = brand?.synonyms ?? "";
      normalizeInput.checked = brand?.normalizeName === undefined ? true : Boolean(brand.normalizeName);
      setStatus("");
      updateRenameNote();
    },
  };
}

export function createInlineBrandCreator({ onCreated, getSignal, createEndpoint = "/api/nomenclature/brands" } = {}) {
  const triggerButton = document.createElement("button");
  triggerButton.type = "button";
  triggerButton.className = "product-card-action brand-creator-trigger";
  triggerButton.hidden = true;

  const panel = document.createElement("div");
  panel.className = "brand-creator-panel";
  panel.hidden = true;

  let currentQuery = "";

  const form = createBrandEditorForm({
    mode: "create",
    classPrefix: "brand-creator",
    createEndpoint,
    getSignal,
    onSaved: ({ brand }) => {
      currentQuery = "";
      panel.hidden = true;
      triggerButton.hidden = true;
      onCreated?.(brand);
    },
    onCancel: () => {
      panel.hidden = true;
      if (currentQuery) triggerButton.hidden = false;
    },
  });
  panel.append(form.element);

  const openPanel = (initialName) => {
    const nextName = typeof initialName === "string" ? initialName.trim() : currentQuery;
    currentQuery = nextName;
    form.setValues({ name: nextName, synonyms: "", normalizeName: true });
    triggerButton.hidden = true;
    panel.hidden = false;
    form.nameInput.focus();
  };

  triggerButton.addEventListener("click", () => openPanel());

  return {
    triggerButton,
    panel,
    open(initialName = "") {
      openPanel(initialName);
    },
    syncQuery(query, items = []) {
      const trimmed = (query || "").trim();
      const hasAlnum = /[0-9A-Za-zА-Яа-яЁё]/.test(trimmed);
      const exactMatch = trimmed && items.some((item) => item.name.toLocaleLowerCase("ru-RU") === trimmed.toLocaleLowerCase("ru-RU"));
      currentQuery = hasAlnum && !exactMatch ? trimmed : "";
      if (!panel.hidden) {
        triggerButton.hidden = true;
        return;
      }
      if (currentQuery) {
        triggerButton.textContent = `+ Создать бренд «${currentQuery}»`;
        triggerButton.hidden = false;
      } else {
        triggerButton.hidden = true;
      }
    },
    reset() {
      currentQuery = "";
      panel.hidden = true;
      triggerButton.hidden = true;
    },
  };
}

export function createInlineBrandEditor({ onUpdated, getSignal } = {}) {
  const panel = document.createElement("div");
  panel.className = "brand-editor-panel";
  panel.hidden = true;

  let loadController = null;
  let activeForm = null;

  const close = () => {
    loadController?.abort();
    loadController = null;
    activeForm = null;
    panel.hidden = true;
    panel.replaceChildren();
  };

  const renderForm = (brand) => {
    panel.replaceChildren();
    activeForm = createBrandEditorForm({
      mode: "edit",
      initialBrand: brand,
      classPrefix: "brand-editor",
      getSignal,
      onSaved: (result) => {
        close();
        onUpdated?.(result);
      },
      onCancel: close,
    });
    panel.append(activeForm.element);
    activeForm.focus();
  };

  const open = async (brand) => {
    if (!brand?.id) return;
    loadController?.abort();
    panel.hidden = false;
    if (typeof brand.synonyms === "string" && typeof brand.normalizeName === "boolean") {
      renderForm(brand);
      return;
    }
    const ctrl = new AbortController();
    loadController = ctrl;
    const loading = document.createElement("p");
    loading.className = "product-card-muted product-card-edit-hint";
    loading.textContent = "Загружаем данные бренда из 1С…";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "product-card-action";
    cancelBtn.textContent = "Отмена";
    cancelBtn.addEventListener("click", close);
    panel.replaceChildren(loading, cancelBtn);
    try {
      const parentSignal = getSignal?.();
      const signals = [ctrl.signal, AbortSignal.timeout(35_000)];
      if (parentSignal) signals.push(parentSignal);
      const response = await fetch(`/api/nomenclature/brands/${encodeURIComponent(brand.id)}`, {
        cache: "no-store",
        signal: AbortSignal.any(signals),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !payload?.ok || !payload?.brand) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить бренд из 1С.");
      }
      renderForm(payload.brand);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      const err = document.createElement("p");
      err.className = "product-card-error product-card-edit-hint";
      err.setAttribute("role", "alert");
      err.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Повторите попытку."
        : error instanceof Error ? error.message : "Не удалось загрузить бренд из 1С.";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "product-card-action";
      retryBtn.textContent = "Повторить";
      retryBtn.addEventListener("click", () => { void open(brand); });
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "product-card-action";
      closeBtn.textContent = "Закрыть";
      closeBtn.addEventListener("click", close);
      const actions = document.createElement("div");
      actions.className = "brand-editor-actions";
      actions.append(closeBtn, retryBtn);
      panel.replaceChildren(err, actions);
    }
  };

  return {
    panel,
    open,
    close,
    isOpen: () => !panel.hidden,
    isSaving: () => Boolean(activeForm?.isSaving()),
  };
}
