export function createInlineBrandCreator({ onCreated, getSignal } = {}) {
  const triggerButton = document.createElement("button");
  triggerButton.type = "button";
  triggerButton.className = "product-card-action brand-creator-trigger";
  triggerButton.hidden = true;

  const panel = document.createElement("div");
  panel.className = "brand-creator-panel";
  panel.hidden = true;

  const title = document.createElement("p");
  title.className = "brand-creator-title";
  title.textContent = "Новый бренд в 1С";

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
  nameLabel.append(nameCaption, nameInput);

  const synonymsLabel = document.createElement("label");
  synonymsLabel.className = "product-card-edit-field";
  const synonymsCaption = document.createElement("span");
  synonymsCaption.className = "product-card-edit-label";
  synonymsCaption.textContent = "Синонимы (необязательно)";
  const synonymsInput = document.createElement("input");
  synonymsInput.type = "text";
  synonymsInput.maxLength = 500;
  synonymsInput.autocomplete = "off";
  synonymsInput.placeholder = "Через запятую, например: MANN, MANN FILTER";
  synonymsLabel.append(synonymsCaption, synonymsInput);

  const normalizeLabel = document.createElement("label");
  normalizeLabel.className = "product-card-picker-chain brand-creator-normalize";
  const normalizeInput = document.createElement("input");
  normalizeInput.type = "checkbox";
  normalizeInput.checked = true;
  const normalizeText = document.createElement("span");
  const normalizeStrong = document.createElement("strong");
  normalizeStrong.textContent = "Нормализация наименования";
  const normalizeSmall = document.createElement("small");
  normalizeSmall.textContent = "Первая буква слов заглавная, остальные строчные. Снимите для аббревиатур (KYB, NGK, VAG).";
  normalizeText.append(normalizeStrong, normalizeSmall);
  normalizeLabel.append(normalizeInput, normalizeText);

  const status = document.createElement("p");
  status.className = "product-card-muted product-card-edit-hint";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.hidden = true;

  const actions = document.createElement("div");
  actions.className = "brand-creator-actions";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "product-card-action";
  cancelBtn.textContent = "Отмена";
  const submitBtn = document.createElement("button");
  submitBtn.type = "button";
  submitBtn.className = "product-card-action product-card-picker-add";
  submitBtn.textContent = "Создать бренд";
  actions.append(cancelBtn, submitBtn);

  panel.append(title, nameLabel, synonymsLabel, normalizeLabel, status, actions);

  let currentQuery = "";
  let saving = false;

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? "product-card-error product-card-edit-hint" : "product-card-muted product-card-edit-hint";
    status.setAttribute("role", isError ? "alert" : "status");
    status.hidden = !message;
  };

  const closePanel = () => {
    panel.hidden = true;
    setStatus("");
    if (currentQuery) triggerButton.hidden = false;
  };

  const openPanel = () => {
    nameInput.value = currentQuery;
    synonymsInput.value = "";
    normalizeInput.checked = true;
    setStatus("");
    triggerButton.hidden = true;
    panel.hidden = false;
    nameInput.focus();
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
    submitBtn.disabled = true;
    cancelBtn.disabled = true;
    nameInput.disabled = true;
    synonymsInput.disabled = true;
    normalizeInput.disabled = true;
    setStatus("Создаём бренд в 1С…");
    try {
      const parentSignal = getSignal?.();
      const signal = parentSignal
        ? AbortSignal.any([parentSignal, AbortSignal.timeout(35_000)])
        : AbortSignal.timeout(35_000);
      const response = await fetch("/api/nomenclature/brands", {
        method: "POST",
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
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось создать бренд в 1С.");
      }
      currentQuery = "";
      panel.hidden = true;
      triggerButton.hidden = true;
      setStatus("");
      onCreated?.(payload.brand);
    } catch (error) {
      if (error?.name === "AbortError") return;
      setStatus(error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Повторите попытку."
        : error instanceof Error ? error.message : "Не удалось создать бренд в 1С.", true);
    } finally {
      saving = false;
      submitBtn.disabled = false;
      cancelBtn.disabled = false;
      nameInput.disabled = false;
      synonymsInput.disabled = false;
      normalizeInput.disabled = false;
    }
  };

  triggerButton.addEventListener("click", openPanel);
  cancelBtn.addEventListener("click", closePanel);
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
    triggerButton,
    panel,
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
      setStatus("");
    },
  };
}
