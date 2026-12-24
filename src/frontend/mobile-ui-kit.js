/**
 * Mobile & Tablet UI Kit — shared JS primitives & viewport tier helpers.
 * Companion stylesheet: src/frontend/mobile-ui-kit.css (.mt-*, --mt-*)
 * Standard: docs/mobile-tablet-ui.md
 */

export const PHONE_MAX_WIDTH = 880;
export const TABLET_MAX_WIDTH = 1200;

export const PHONE_MEDIA = `(max-width: ${PHONE_MAX_WIDTH}px)`;
export const TABLET_MEDIA = `(min-width: ${PHONE_MAX_WIDTH + 1}px) and (max-width: ${TABLET_MAX_WIDTH}px)`;
export const COMPACT_MEDIA = `(max-width: ${TABLET_MAX_WIDTH}px)`;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/**
 * Returns the active layout tier: "phone" (<= 880px), "tablet" (881..1200px),
 * or "desktop" (html.desktop-workspace or > 1200px).
 */
export function getViewportTier() {
  if (typeof window === "undefined") return "desktop";
  if (document.documentElement?.classList.contains("desktop-workspace")) return "desktop";
  const width = window.innerWidth || document.documentElement?.clientWidth || 0;
  if (width <= PHONE_MAX_WIDTH) return "phone";
  if (width <= TABLET_MAX_WIDTH) return "tablet";
  return "desktop";
}

export const isPhoneViewport = () => getViewportTier() === "phone";
export const isTabletViewport = () => getViewportTier() === "tablet";
export const isCompactViewport = () => getViewportTier() !== "desktop";

/**
 * Subscribes to phone / tablet / desktop tier changes using matchMedia.
 * Returns an unsubscribe function.
 */
export function watchViewportTier(onChange) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let lastTier = getViewportTier();
  const phoneMql = window.matchMedia(PHONE_MEDIA);
  const compactMql = window.matchMedia(COMPACT_MEDIA);
  const handle = () => {
    const next = getViewportTier();
    if (next !== lastTier) {
      lastTier = next;
      onChange(next);
    }
  };
  phoneMql.addEventListener("change", handle);
  compactMql.addEventListener("change", handle);
  return () => {
    phoneMql.removeEventListener("change", handle);
    compactMql.removeEventListener("change", handle);
  };
}

/**
 * Formats an ISO timestamp as compact "DD.MM.YYYY HH:MM" for stacked cells.
 */
export function formatCompactDateTime(value) {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(value).trim());
  if (!match) return String(value).trim();
  const [, year, month, day, hours, minutes] = match;
  return hours && minutes ? `${day}.${month}.${year} ${hours}:${minutes}` : `${day}.${month}.${year}`;
}

/**
 * Creates a responsive table header label that shows `shortText` on tablet
 * (881..1200px) and `fullText` on desktop/mobile, with full text in `title`.
 */
export function createResponsiveHeaderLabel(fullText, shortText) {
  const frag = document.createDocumentFragment();
  if (!shortText || shortText === fullText) {
    frag.append(document.createTextNode(fullText));
    return frag;
  }
  frag.append(
    el("span", fullText, "mt-head-full"),
    Object.assign(el("span", shortText, "mt-head-short"), { title: fullText }),
  );
  return frag;
}

/**
 * Creates a vertical 2-line cell (e.g. Seller on top + Added timestamp below)
 * to save horizontal table width on tablets.
 */
export function createStackedCell(primaryText, secondaryText, { primaryClass = "", secondaryClass = "" } = {}) {
  const stack = el("div", undefined, "mt-cell-stack");
  if (primaryText) {
    stack.append(el("span", primaryText, primaryClass ? `mt-cell-stack__primary ${primaryClass}` : "mt-cell-stack__primary"));
  }
  if (secondaryText) {
    stack.append(el("span", secondaryText, secondaryClass ? `mt-cell-stack__secondary ${secondaryClass}` : "mt-cell-stack__secondary"));
  }
  return stack;
}

/**
 * Creates a touch-friendly button aligned with the active theme (--mt-primary).
 */
export function createTouchButton({
  label,
  variant = "default",
  ariaLabel,
  title,
  disabled = false,
  className = "",
  onClick,
} = {}) {
  const variantClass = variant && variant !== "default" ? ` mt-btn--${variant}` : "";
  const btn = el("button", label, `mt-btn${variantClass}${className ? ` ${className}` : ""}`);
  btn.type = "button";
  if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
  if (title) btn.title = title;
  btn.disabled = Boolean(disabled);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Creates a compact square touch icon button (34px tablet / 38px phone).
 */
export function createTouchIconButton({
  icon,
  label,
  variant = "default",
  disabled = false,
  className = "",
  onClick,
} = {}) {
  const variantClass = variant && variant !== "default" ? ` mt-icon-btn--${variant}` : "";
  const btn = el("button", icon, `mt-icon-btn${variantClass}${className ? ` ${className}` : ""}`);
  btn.type = "button";
  if (label) {
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  btn.disabled = Boolean(disabled);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Creates a status pill badge matching PC UI Kit & 1C semantic tones.
 */
export function createStatusBadge(text, tone = "neutral") {
  const toneClass = tone && tone !== "neutral" ? ` mt-badge--${tone}` : "";
  return el("span", text, `mt-badge${toneClass}`);
}

/**
 * Creates a horizontal underline tablist for mobile & tablet detail screens.
 */
export function createMobileTabs(items = []) {
  const bar = el("div", undefined, "mt-tabs");
  bar.setAttribute("role", "tablist");
  for (const item of items) {
    const btn = el("button", undefined, "mt-tab");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(Boolean(item.active)));
    if (item.id) btn.dataset.tabId = item.id;
    btn.append(el("span", item.label));
    if (item.sumText) btn.append(el("span", item.sumText, "mt-tab__sum"));
    if (item.badge) btn.append(createStatusBadge(item.badge.text, item.badge.tone || "warn"));
    if (item.onClick) btn.addEventListener("click", () => item.onClick(item.id));
    bar.append(btn);
  }
  return bar;
}

/**
 * Creates a wrapping row of toggle filter chips (e.g. performers, status filters).
 */
export function createFilterChips(items = []) {
  const wrap = el("div", undefined, "mt-chips");
  for (const item of items) {
    const btn = el("button", item.label, "mt-chip");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(Boolean(item.active)));
    if (item.id) btn.dataset.chipId = item.id;
    if (item.onClick) btn.addEventListener("click", () => item.onClick(item.id));
    wrap.append(btn);
  }
  return wrap;
}

/**
 * Creates a segmented 2-3 option toggle (e.g. Наличными / Картой, Юр. / Физ.).
 */
export function createSegmentedControl(items = [], { ariaLabel } = {}) {
  const group = el("div", undefined, "mt-segmented");
  group.setAttribute("role", "group");
  if (ariaLabel) group.setAttribute("aria-label", ariaLabel);
  for (const item of items) {
    const btn = el("button", item.label, "mt-segmented__btn");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(Boolean(item.active)));
    if (item.id) btn.dataset.segmentId = item.id;
    if (item.onClick) btn.addEventListener("click", () => item.onClick(item.id));
    group.append(btn);
  }
  return group;
}

/**
 * Creates a mobile/tablet sticky save bar for staged edits or drafts.
 */
export function createMobileSaveBar({
  summary = "",
  note = "",
  submitLabel = "Сохранить",
  cancelLabel = "Отменить",
  disabled = false,
  onSubmit,
  onCancel,
} = {}) {
  const bar = el("div", undefined, "mt-save-bar");
  const row = el("div", undefined, "mt-save-bar__row");
  const info = el("div", undefined, "mt-save-bar__info");
  info.append(el("strong", summary, "mt-save-bar__summary"));
  if (note) info.append(el("span", note, "mt-save-bar__note"));

  const actions = el("div", undefined, "mt-save-bar__actions");
  if (onCancel) {
    actions.append(createTouchButton({ label: cancelLabel, variant: "ghost", disabled, onClick: onCancel }));
  }
  actions.append(createTouchButton({ label: submitLabel, variant: "primary", disabled, onClick: onSubmit }));

  row.append(info, actions);
  bar.append(row);
  return bar;
}

/**
 * Creates an inline touch-friendly confirmation strip (replaces window.confirm).
 */
export function createMobileConfirmBar({
  text,
  confirmLabel = "Подтвердить",
  cancelLabel = "Отмена",
  danger = false,
  onConfirm,
  onCancel,
} = {}) {
  const box = el("div", undefined, "mt-confirm");
  box.setAttribute("role", "alertdialog");
  box.append(el("p", text, "mt-confirm__text"));
  const actions = el("div", undefined, "mt-confirm__actions");
  actions.append(
    createTouchButton({ label: cancelLabel, variant: "default", onClick: onCancel }),
    createTouchButton({ label: confirmLabel, variant: danger ? "danger" : "primary", onClick: onConfirm }),
  );
  box.append(actions);
  return box;
}

/**
 * Creates a unified picker footer action button ("+ Создать ...") for mobile/tablet
 * searchable dropdowns, matching PC UI Kit's createPickerCreateAction.
 */
export function createMobilePickerCreateAction({
  title = "+ Создать",
  hint = "",
  dataset = {},
  onClick,
} = {}) {
  const wrap = el("div", undefined, "mt-picker-create-footer");
  const btn = el("button", undefined, "mt-picker-create-btn");
  btn.type = "button";
  for (const [k, v] of Object.entries(dataset)) {
    if (v !== undefined && v !== null) btn.dataset[k] = String(v);
  }
  btn.append(el("span", title, "mt-picker-create-btn__title"));
  if (hint) btn.append(el("span", hint, "mt-picker-create-btn__hint"));
  btn.addEventListener("mousedown", (ev) => ev.preventDefault());
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onClick?.(ev);
  });
  wrap.append(btn);
  return wrap;
}

/**
 * Touch-friendly searchable combobox for mobile & tablet forms (Brand, Category, etc.).
 * Supports local options filtering or async remoteSearch, clear button, and footer create action.
 */
export function createMobileSearchableCombobox({
  id = "",
  placeholder = "Начните ввод или выберите…",
  ariaLabel = "Выбор значения",
  emptyText = "Ничего не найдено",
  emptyOptionLabel = "",
  value = "",
  displayValue = "",
  options = [],
  remoteSearch = null,
  debounceMs = 220,
  allowClear = true,
  maxLength = 120,
  className = "",
  renderFooter = null,
  onSelect,
  onClear,
  onInputText,
} = {}) {
  const wrap = el("div", undefined, `mt-combo${className ? ` ${className}` : ""}`);
  const control = el("div", undefined, "mt-combo__control");
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  if (id) input.id = id;
  if (maxLength) input.maxLength = maxLength;
  input.className = "mt-input mt-combo__input";
  input.placeholder = placeholder;
  input.setAttribute("aria-label", ariaLabel);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.value = displayValue || "";

  let clearBtn = null;
  if (allowClear) {
    clearBtn = el("button", "×", "mt-combo__clear");
    clearBtn.type = "button";
    clearBtn.setAttribute("aria-label", `Очистить поле «${ariaLabel}»`);
    clearBtn.hidden = !input.value.trim();
  }

  const chevron = el("span", "▾", "mt-combo__chevron");
  chevron.setAttribute("aria-hidden", "true");
  control.append(input);
  if (clearBtn) control.append(clearBtn);
  control.append(chevron);

  const menu = el("div", undefined, "mt-picker-dropdown mt-combo__menu");
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  wrap.append(control, menu);

  let selectedId = value || "";
  let selectedName = displayValue || "";
  let cachedOptions = Array.isArray(options) ? [...options] : [];
  let loaded = cachedOptions.length > 0;
  let loading = false;
  let loadError = "";
  let destroyed = false;
  let remoteTimer = null;
  let remoteAbort = null;
  let lastRemoteQuery = null;

  const syncClear = () => {
    if (clearBtn) clearBtn.hidden = !input.value.trim() && !selectedId;
  };

  const closeMenu = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    wrap.classList.remove("is-open");
    input.setAttribute("aria-expanded", "false");
  };

  const pickOption = (opt) => {
    selectedId = opt?.id || "";
    selectedName = opt?.name || "";
    input.value = selectedName;
    syncClear();
    closeMenu();
    onSelect?.(selectedId, selectedName, opt || null);
  };

  const renderMenu = () => {
    const rawQuery = input.value.trim();
    const q = rawQuery.toLocaleLowerCase("ru-RU");
    const isShowingSelected = Boolean(selectedId && q && selectedName.toLocaleLowerCase("ru-RU") === q);
    const matches = !q || isShowingSelected
      ? [...cachedOptions]
      : cachedOptions.filter((o) => `${o.name || ""} ${o.meta || o.synonyms || ""}`.toLocaleLowerCase("ru-RU").includes(q));

    menu.replaceChildren();
    if (loading) {
      menu.append(el("div", "Загрузка списка…", "mt-picker-empty"));
    } else if (loadError) {
      menu.append(el("div", loadError, "mt-picker-empty mt-picker-empty--error"));
    } else {
      if (emptyOptionLabel && (!q || isShowingSelected)) {
        const isNone = !selectedId;
        const noneBtn = el("button", undefined, `mt-picker-option mt-picker-option--none${isNone ? " is-selected" : ""}`);
        noneBtn.type = "button";
        noneBtn.setAttribute("role", "option");
        noneBtn.setAttribute("aria-selected", String(isNone));
        const main = el("span", undefined, "mt-picker-option__main");
        main.append(el("span", emptyOptionLabel, "mt-picker-option__name"));
        noneBtn.append(main);
        if (isNone) noneBtn.append(el("span", "✓", "mt-picker-option__check"));
        noneBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
        noneBtn.addEventListener("click", () => {
          selectedId = "";
          selectedName = "";
          input.value = "";
          syncClear();
          closeMenu();
          onSelect?.("", "", null);
          onClear?.();
        });
        menu.append(noneBtn);
      }
      if (!matches.length) {
        menu.append(el("div", emptyText, "mt-picker-empty"));
      } else {
        const frag = document.createDocumentFragment();
        for (const opt of matches) {
          const isSel = Boolean(selectedId && opt.id === selectedId);
          const btn = el("button", undefined, `mt-picker-option${isSel ? " is-selected" : ""}`);
          btn.type = "button";
          btn.setAttribute("role", "option");
          btn.setAttribute("aria-selected", String(isSel));
          btn.dataset.comboOptionId = opt.id;
          const main = el("span", undefined, "mt-picker-option__main");
          main.append(el("span", opt.name, "mt-picker-option__name"));
          const metaText = opt.meta || opt.synonyms || "";
          if (metaText) main.append(el("span", metaText, "mt-picker-option__meta"));
          btn.append(main);
          if (isSel) btn.append(el("span", "✓", "mt-picker-option__check"));
          btn.addEventListener("mousedown", (ev) => ev.preventDefault());
          btn.addEventListener("click", () => pickOption(opt));
          frag.append(btn);
        }
        menu.append(frag);
      }
      if (typeof renderFooter === "function") {
        const footer = renderFooter(rawQuery, matches, { closeMenu });
        if (footer) menu.append(footer);
      }
    }
  };

  const runRemote = async (query) => {
    if (destroyed || typeof remoteSearch !== "function") return;
    remoteAbort?.abort();
    const ctrl = new AbortController();
    remoteAbort = ctrl;
    loading = true;
    loadError = "";
    lastRemoteQuery = query;
    if (!menu.hidden) renderMenu();
    try {
      const list = await remoteSearch(query, ctrl.signal);
      if (ctrl.signal.aborted || destroyed) return;
      cachedOptions = Array.isArray(list) ? list : [];
      loaded = true;
    } catch (err) {
      if (ctrl.signal.aborted || destroyed) return;
      cachedOptions = [];
      loadError = err?.message || "Не удалось загрузить список";
    } finally {
      if (!ctrl.signal.aborted && !destroyed) {
        loading = false;
        if (!menu.hidden) renderMenu();
      }
    }
  };

  const openMenu = ({ forceRemote = false } = {}) => {
    if (destroyed) return;
    menu.hidden = false;
    wrap.classList.add("is-open");
    input.setAttribute("aria-expanded", "true");
    if (typeof remoteSearch === "function") {
      const q = input.value.trim();
      const searchQ = (selectedId && q === selectedName) ? "" : q;
      if (forceRemote || !loaded || lastRemoteQuery !== searchQ) {
        void runRemote(searchQ);
        return;
      }
    }
    renderMenu();
  };

  if (clearBtn) {
    clearBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
    clearBtn.addEventListener("click", () => {
      selectedId = "";
      selectedName = "";
      input.value = "";
      syncClear();
      onSelect?.("", "", null);
      onClear?.();
      input.focus();
      openMenu({ forceRemote: true });
    });
  }

  input.addEventListener("focus", () => openMenu());
  input.addEventListener("click", () => { if (menu.hidden) openMenu(); });
  input.addEventListener("input", () => {
    const raw = input.value.trim();
    syncClear();
    onInputText?.(raw);
    if (typeof remoteSearch === "function") {
      if (!raw || raw !== selectedName) {
        selectedId = "";
        selectedName = "";
        onSelect?.("", "", null);
        if (!raw) onClear?.();
      }
      clearTimeout(remoteTimer);
      menu.hidden = false;
      wrap.classList.add("is-open");
      input.setAttribute("aria-expanded", "true");
      remoteTimer = setTimeout(() => void runRemote(raw), raw ? debounceMs : 0);
      return;
    }
    const exact = cachedOptions.find((o) => String(o.name || "").toLocaleLowerCase("ru-RU") === raw.toLocaleLowerCase("ru-RU"));
    if (exact) {
      selectedId = exact.id;
      selectedName = exact.name;
      onSelect?.(selectedId, selectedName, exact);
    } else {
      selectedId = "";
      selectedName = "";
      onSelect?.("", "", null);
      onClear?.();
    }
    openMenu();
  });

  const onDocDown = (ev) => {
    if (!menu.hidden && !wrap.contains(ev.target)) closeMenu();
  };
  document.addEventListener("pointerdown", onDocDown, true);

  return {
    el: wrap,
    input,
    menu,
    getValue: () => ({ id: selectedId, name: selectedName }),
    getInputValue: () => input.value,
    setValue(id, name = "") {
      selectedId = id || "";
      selectedName = name || "";
      input.value = selectedName;
      syncClear();
    },
    setOptions(nextOptions = [], nextValue, nextLabel) {
      cachedOptions = Array.isArray(nextOptions) ? [...nextOptions] : [];
      loaded = cachedOptions.length > 0;
      if (nextValue !== undefined) {
        const found = cachedOptions.find((o) => o.id === nextValue);
        selectedId = nextValue || "";
        selectedName = nextLabel !== undefined ? nextLabel : (found?.name || "");
        input.value = selectedName;
        syncClear();
      }
      if (!menu.hidden) renderMenu();
    },
    close: closeMenu,
    destroy() {
      destroyed = true;
      clearTimeout(remoteTimer);
      remoteAbort?.abort();
      closeMenu();
      document.removeEventListener("pointerdown", onDocDown, true);
    },
  };
}

/**
 * Creates a touch-friendly disclosure toggle button (e.g. "Все цены (5) ▾").
 */
export function createMobileDisclosure({ label, count = null, expanded = false, className = "", onToggle } = {}) {
  const btn = el("button", undefined, `mt-disclosure${className ? ` ${className}` : ""}`);
  btn.type = "button";
  btn.setAttribute("aria-expanded", String(Boolean(expanded)));
  const textSpan = el("span", count !== null && count !== undefined ? `${label} (${count})` : label, "mt-disclosure__label");
  const caret = el("span", "▾", "mt-disclosure__caret");
  caret.setAttribute("aria-hidden", "true");
  btn.append(textSpan, caret);
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", String(next));
    onToggle?.(next);
  });
  return {
    el: btn,
    setExpanded(next) {
      btn.setAttribute("aria-expanded", String(Boolean(next)));
    },
    setLabel(nextLabel, nextCount = null) {
      textSpan.textContent = nextCount !== null && nextCount !== undefined ? `${nextLabel} (${nextCount})` : nextLabel;
    },
  };
}
