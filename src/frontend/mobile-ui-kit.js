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
