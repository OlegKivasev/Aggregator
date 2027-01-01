// ============================================================================
// Unified 1C UI Kit for Aggregator (Single Source of Truth)
// Used across all 1C-style document journals, forms, goods/work tables,
// context menus (ПКМ), status icons, dialogs, and column settings.
// Visual tokens & styles live in /documents.css (--dg-*, .dg-*).
// ============================================================================

import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";

export const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const qtyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
export const pctFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
export const amount = (value) => Math.round(value * 100) / 100;

/**
 * Compact Russian FIO formatter for PC UI Kit tables:
 * "Захаров Павел Анатольевич" -> "Захаров П.А."
 * "Петров Алексей" -> "Петров А."
 * "Администратор" -> "Администратор"
 */
export function formatShortFio(raw) {
  const text = String(raw || "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  const parts = text.split(" ");
  if (parts.length < 2) return text;
  const surname = parts[0];
  const initials = parts.slice(1, 3)
    .map((p) => p.replace(/\.+$/, ""))
    .filter(Boolean)
    .map((p) => `${p[0].toLocaleUpperCase("ru-RU")}.`)
    .join("");
  return initials ? `${surname} ${initials}` : text;
}

// --- Shared Cross-Document Clipboard (Receipts <-> Work Orders <-> Customer Orders) ---
export const SHARED_CLIPBOARD_KEY = "aggregator_order_clipboard_v1";
export const SHARED_CLIPBOARD_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function readSharedClipboard() {
  try {
    const raw = window.localStorage?.getItem(SHARED_CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    if (parsed.itemType !== "goods" && parsed.itemType !== "work") return null;
    if (!Array.isArray(parsed.items) || parsed.items.length === 0) return null;
    const ts = typeof parsed.copiedAt === "number"
      ? parsed.copiedAt
      : (typeof parsed.copiedAt === "string" ? Date.parse(parsed.copiedAt) : NaN);
    if (!Number.isFinite(ts) || (Date.now() - ts) > SHARED_CLIPBOARD_TTL_MS) {
      window.localStorage?.removeItem(SHARED_CLIPBOARD_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeSharedClipboard(payload) {
  try {
    const stamped = payload && typeof payload === "object"
      ? { version: 1, ...payload, copiedAt: Date.now() }
      : payload;
    window.localStorage?.setItem(SHARED_CLIPBOARD_KEY, JSON.stringify(stamped));
    window.dispatchEvent(new CustomEvent("aggregator-clipboard-changed"));
  } catch { /* ignore */ }
}

// --- 1C Local Date & Ledger Time Formatters ---
export const localDate = () => {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
};

export const localDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export const monthStartDay = () => {
  const d = new Date();
  d.setDate(1);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export const formatShortDate = (iso) => {
  if (!iso || typeof iso !== "string") return "—";
  const parts = iso.slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : iso;
};

/** 1C ledger convention: show HH:MM for today's documents, DD.MM.YYYY for earlier days. */
export const formatLedgerDate = (iso, todayIso = localDay(0)) => {
  if (!iso || typeof iso !== "string") return "—";
  if (iso.slice(0, 10) === todayIso && iso.length >= 16) {
    return iso.slice(11, 16);
  }
  return formatShortDate(iso);
};

// --- DOM & Unified SVG Icon Library ---
export const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};

export function svgIcon(paths, className = "dg-icon", viewBox = "0 0 16 16") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

export const BOX_ICON_PATHS = [
  "M8 1.8 13.6 4.8v6.4L8 14.2 2.4 11.2V4.8L8 1.8Z",
  "M8 14.2V7.8",
  "M13.6 4.8 8 7.8 2.4 4.8",
  "M5.2 3.3 10.8 6.3",
];

export const DOC_ICON_PATHS = [
  "M3.5 2h6.5l3 3v9a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z",
  "M9.5 2v3.5H13",
];

export const WRENCH_ICON_PATHS = [
  "M13.8 4.2a3.8 3.8 0 0 1-4.8 4.8l-4.6 4.6a1.3 1.3 0 0 1-1.9-1.9l4.6-4.6a3.8 3.8 0 0 1 4.8-4.8L9.6 4.5l1.9 1.9 2.3-2.2Z",
];

export const ICONS = {
  box: BOX_ICON_PATHS,
  doc: DOC_ICON_PATHS,
  wrench: WRENCH_ICON_PATHS,
  openDoc: ["M4 3h8v10H4Z", "M6.5 6.5h3", "M6.5 9h3"],
  check: ["M3.5 8.5 6.5 11.5 12.5 5"],
  close: ["M4 4l8 8", "M12 4l-8 8"],
  trash: ["M3.5 5h9", "M5.5 5V3.5h5V5", "M5 5v7.5h6V5"],
  copy: ["M5.5 5.5h7v8h-7Z", "M3.5 10.5v-7h7"],
  paste: ["M5 3.5h6v2H5Z", "M4 4.5H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"],
  refresh: ["M13 8a5 5 0 1 1-1.4-3.5", "M13 3v2.5h-2.5"],
  tree: ["M3 3h4v3H3Z", "M9 6.5h4v3H9Z", "M9 11h4v3H9Z", "M5 6v6.5h4", "M5 8h4"],
  priceTag: ["M2.5 8.5 8.5 2.5h5v5l-6 6Z", "M10.5 5.5h.01"],
  chevronDown: ["M4.5 6.5 8 10l3.5-3.5"],
  arrowUp: ["M8 12.5V3.5", "M4.5 7 8 3.5 11.5 7"],
  arrowDown: ["M8 3.5v9", "M4.5 9 8 12.5 11.5 9"],
  pencil: ["M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-3 .8.8-3Z"],
  externalLink: ["M6 3.5h6.5V10", "M12.5 3.5 5 11", "M11 12.5H3.5V5"],
  warn: ["M8 2.5 14 13H2L8 2.5Z", "M8 6.5v3", "M8 11.2h.01"],
  barcode: ["M2 4.5V3h2.5M14 4.5V3h-2.5M2 11.5V13h2.5M14 11.5V13h-2.5", "M4.5 5v6M6.5 5v6M8.5 5v6M11 5v6"],
  navTop: ["M3.5 4h9", "M8 6.5 4.2 11.5h7.6Z"],
  navUp: ["M8 5 4.2 10.5h7.6Z"],
  navDown: ["M8 11 4.2 5.5h7.6Z"],
  navEnd: ["M3.5 12h9", "M8 9.5 4.2 4.5h7.6Z"],
  plus: ["M8 3.2v9.6", "M3.2 8h9.6"],
  search: ["M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M13.8 13.8l-3-3"],
  checkCircle: ["M8 2.2a5.8 5.8 0 1 0 0 11.6 5.8 5.8 0 0 0 0-11.6Z", "M5.4 8.2l1.8 1.8 3.4-3.6"],
  download: ["M8 2.8v7.4", "M5 7.4 8 10.4 11 7.4", "M3 12.6h10"],
  filter: ["M2.2 3h11.6L9.4 8.2v4.3L6.6 13.8V8.2L2.2 3Z"],
  clock: ["M8 2.2a5.8 5.8 0 1 0 0 11.6 5.8 5.8 0 0 0 0-11.6Z", "M8 4.8V8l2.2 1.4"],
  checkAll: ["M2.5 4.5h5v5h-5Z", "M4 7l1 1 2-2.2", "M9.5 5h4", "M9.5 8h4", "M3 12h10.5"],
  uncheckAll: ["M2.5 4.5h5v5h-5Z", "M9.5 5h4", "M9.5 8h4", "M3 12h10.5"],
  columns: ["M2.5 3h11v10h-11Z", "M6.5 3v10", "M10.5 3v10"],
  lock: ["M4.5 7.2V5.4a3.5 3.5 0 0 1 7 0v1.8", "M3.5 7.2h9a1 1 0 0 1 1 1v4.6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8.2a1 1 0 0 1 1-1Z", "M8 10.1v1.4"],
  money: ["M8 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z", "M6.3 5h2.2a1.7 1.7 0 0 1 0 3.4H6.3V5Z", "M6.3 8.4v3.1", "M5.3 9.9h3.4"],
  printer: ["M4.5 5.5V2.5h7v3", "M4.5 11.5H3a1 1 0 0 1-1-1V7a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 14 7v3.5a1 1 0 0 1-1 1h-1.5", "M4.5 9.5h7v4h-7Z"],
};

/** 1C receipt / shipment completion indicator circle (full green / half-filled / empty red / empty). */
export function receiptStatusIcon(status) {
  const s = status || "empty";
  const titles = {
    full: "Товар поступил полностью",
    partial: "Поступила часть товара",
    none: "Товар не поступил",
    empty: "Нет активных позиций",
  };
  const title = titles[s] || titles.empty;
  const wrap = node("span", undefined, `dg-receipt-status is-${s}`);
  wrap.title = title;
  wrap.setAttribute("aria-label", title);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "dg-receipt-status__svg");

  if (s === "full") {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "8");
    circle.setAttribute("cy", "8");
    circle.setAttribute("r", "6");
    circle.setAttribute("fill", "#15803d");
    const check = document.createElementNS(ns, "path");
    check.setAttribute("d", "M5.3 8.1 7.1 9.9 10.8 6.1");
    check.setAttribute("fill", "none");
    check.setAttribute("stroke", "#ffffff");
    check.setAttribute("stroke-width", "1.7");
    check.setAttribute("stroke-linecap", "round");
    check.setAttribute("stroke-linejoin", "round");
    svg.append(circle, check);
  } else if (s === "overpaid") {
    // 1C overpaid icon: two overlapping green circles
    const c1 = document.createElementNS(ns, "circle");
    c1.setAttribute("cx", "5.5");
    c1.setAttribute("cy", "8");
    c1.setAttribute("r", "4.3");
    c1.setAttribute("fill", "#15803d");
    const c2 = document.createElementNS(ns, "circle");
    c2.setAttribute("cx", "10.5");
    c2.setAttribute("cy", "8");
    c2.setAttribute("r", "4.3");
    c2.setAttribute("fill", "#15803d");
    c2.setAttribute("stroke", "#ffffff");
    c2.setAttribute("stroke-width", "1.1");
    svg.append(c1, c2);
  } else if (s === "partial") {
    const ring = document.createElementNS(ns, "circle");
    ring.setAttribute("cx", "8");
    ring.setAttribute("cy", "8");
    ring.setAttribute("r", "5.5");
    ring.setAttribute("fill", "#ffffff");
    ring.setAttribute("stroke", "#15803d");
    ring.setAttribute("stroke-width", "1.4");
    const half = document.createElementNS(ns, "path");
    half.setAttribute("d", "M8 2.5A5.5 5.5 0 0 0 8 13.5Z");
    half.setAttribute("fill", "#15803d");
    svg.append(ring, half);
  } else if (s === "none") {
    const ring = document.createElementNS(ns, "circle");
    ring.setAttribute("cx", "8");
    ring.setAttribute("cy", "8");
    ring.setAttribute("r", "5.5");
    ring.setAttribute("fill", "#ffffff");
    ring.setAttribute("stroke", "#dc2626");
    ring.setAttribute("stroke-width", "1.5");
    svg.append(ring);
  } else {
    const ring = document.createElementNS(ns, "circle");
    ring.setAttribute("cx", "8");
    ring.setAttribute("cy", "8");
    ring.setAttribute("r", "4.8");
    ring.setAttribute("fill", "none");
    ring.setAttribute("stroke", "#cbd5e1");
    ring.setAttribute("stroke-width", "1.3");
    svg.append(ring);
  }
  wrap.append(svg);
  return wrap;
}

/** 1C payment status circle indicator (paid / overpaid / partially_paid / payment_required / cancelled / unknown). */
export function paymentStatusIcon(status, customTitle = "") {
  const s = status || "unknown";
  const mapped = s === "overpaid" ? "overpaid" : s === "paid" ? "full" : s === "partially_paid" ? "partial" : s === "payment_required" ? "none" : "empty";
  const titles = {
    paid: "Оплачен",
    overpaid: "Переплата",
    partially_paid: "Частично оплачен",
    payment_required: "Не оплачен",
    cancelled: "Отменён",
    unknown: "Оплата не проверена",
  };
  const title = customTitle || titles[s] || titles.unknown;
  const wrap = receiptStatusIcon(mapped);
  wrap.classList.add("dg-payment-status");
  wrap.dataset.paymentStatus = s;
  wrap.title = title;
  wrap.setAttribute("aria-label", title);
  return wrap;
}

/** 1C Inventory deviations indicator icon (none / surplus / shortage / both). */
export function inventoryDeviationIcon(status) {
  const s = status || "none";
  const titles = {
    none: "Отклонений нет",
    surplus: "Есть излишки",
    shortage: "Есть недостачи",
    both: "Есть излишки и недостачи",
  };
  const title = titles[s] || titles.none;
  const wrap = node("span", undefined, `dg-inv-dev-icon is-${s}`);
  wrap.title = title;
  wrap.setAttribute("aria-label", title);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "dg-inv-dev-icon__svg");
  if (s === "none") {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M4 8.5 6.8 11.2 12.2 5.2");
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "#15803d");
    p.setAttribute("stroke-width", "1.7");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.append(p);
  } else {
    if (s === "surplus" || s === "both") {
      const up = document.createElementNS(ns, "path");
      up.setAttribute("d", s === "both" ? "M5 12V4.5M2.6 7 5 4.5 7.4 7" : "M8 12.5V3.5M4.5 7 8 3.5 11.5 7");
      up.setAttribute("fill", "none");
      up.setAttribute("stroke", "#15803d");
      up.setAttribute("stroke-width", "1.7");
      up.setAttribute("stroke-linecap", "round");
      up.setAttribute("stroke-linejoin", "round");
      svg.append(up);
    }
    if (s === "shortage" || s === "both") {
      const dn = document.createElementNS(ns, "path");
      dn.setAttribute("d", s === "both" ? "M11 4v7.5M8.6 9 11 11.5 13.4 9" : "M8 3.5v9M4.5 9 8 12.5 11.5 9");
      dn.setAttribute("fill", "none");
      dn.setAttribute("stroke", "#dc2626");
      dn.setAttribute("stroke-width", "1.7");
      dn.setAttribute("stroke-linecap", "round");
      dn.setAttribute("stroke-linejoin", "round");
      svg.append(dn);
    }
  }
  wrap.append(svg);
  return wrap;
}

let sharedAudioCtx = null;

/** Audible Web Audio error alert tone (1C-style double low beep for unknown barcode / error). */
export function playScanErrorSound() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
    const now = sharedAudioCtx.currentTime;
    const playTone = (startOffset, freq, duration) => {
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };
    playTone(0, 320, 0.14);
    playTone(0.17, 230, 0.22);
  } catch { /* Audio blocked or unsupported */ }
}

export function postedStatusIcon(posted, deletionMark = false) {
  const cls = deletionMark
    ? "dg-status-icon is-deleted"
    : posted ? "dg-status-icon is-posted" : "dg-status-icon is-draft";
  const title = deletionMark
    ? "Помечен на удаление"
    : posted ? "Документ проведён" : "Документ не проведён";
  const wrap = node("span", undefined, cls);
  wrap.title = title;
  wrap.setAttribute("aria-label", title);
  if (deletionMark) {
    wrap.append(svgIcon([
      ...DOC_ICON_PATHS,
      "M5.8 8.2l4.4 4.4",
      "M10.2 8.2l-4.4 4.4",
    ], "dg-status-svg"));
  } else if (posted) {
    wrap.append(svgIcon([
      ...DOC_ICON_PATHS,
      "M5.5 9.6l1.7 1.7 3.6-3.8",
    ], "dg-status-svg"));
  } else {
    wrap.append(svgIcon(DOC_ICON_PATHS, "dg-status-svg"));
  }
  return wrap;
}

export async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      return true;
    } catch { return false; }
  }
}

// --- Unified In-App Confirm / Alert Dialog (replaces window.confirm / window.alert) ---
export function dgConfirmDialog({
  title = "Подтверждение",
  text,
  confirmLabel = "Подтвердить",
  cancelLabel = "Отмена",
  danger = false,
  alertOnly = false,
}) {
  return new Promise((resolve) => {
    const dialog = node("dialog", undefined, "dg-confirm-dialog");
    const head = node("header", undefined, "dg-confirm-dialog__head");
    const closeBtn = node("button", "×", "dg-confirm-dialog__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    head.append(node("h3", title, "dg-confirm-dialog__title"), closeBtn);

    const body = node("div", text, "dg-confirm-dialog__body");
    const actions = node("footer", undefined, "dg-confirm-dialog__actions");

    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(answer);
    };

    if (!alertOnly) {
      const cancelBtn = node("button", cancelLabel, "dg-btn dg-btn--outline");
      cancelBtn.type = "button";
      cancelBtn.onclick = () => finish(false);
      actions.append(cancelBtn);
    }
    const okBtn = node("button", confirmLabel, danger ? "dg-btn dg-btn--danger" : "dg-btn dg-btn--primary");
    okBtn.type = "button";
    okBtn.onclick = () => finish(true);
    actions.append(okBtn);

    closeBtn.onclick = () => finish(false);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) finish(false);
    });
    dialog.append(head, body, actions);
    document.body.append(dialog);
    dialog.showModal();
    if (!alertOnly) actions.querySelector(".dg-btn--outline")?.focus();
    else okBtn.focus();
  });
}

// --- Unified Context Menu Renderer & Positioner (ПКМ-меню) ---
export function createContextMenu() {
  const el = node("div", undefined, "dg-ctx-menu");
  el.setAttribute("role", "menu");
  el.hidden = true;

  let activeSubEl = null;
  let activeSubBtn = null;
  let subRequestSeq = 0;

  const closeSub = () => {
    subRequestSeq += 1;
    if (activeSubEl) {
      activeSubEl.remove();
      activeSubEl = null;
    }
    if (activeSubBtn) {
      activeSubBtn.classList.remove("is-sub-open");
      activeSubBtn.setAttribute("aria-expanded", "false");
      activeSubBtn = null;
    }
  };

  const close = () => {
    closeSub();
    if (el.hidden) return;
    el.hidden = true;
    el.replaceChildren();
  };

  document.addEventListener("pointerdown", (event) => {
    if (!el.hidden && !el.contains(event.target)) {
      close();
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.hidden) {
      event.preventDefault();
      close();
    }
  });

  const buildMenuItem = (entry, isSub = false) => {
    if (entry.divider) {
      return node("div", undefined, "dg-ctx-menu__divider");
    }
    const hasSub = !isSub && (Array.isArray(entry.children) || typeof entry.loadChildren === "function");
    const cls = [
      "dg-ctx-menu__item",
      entry.danger ? "is-danger" : "",
      entry.active ? "is-current" : "",
      hasSub ? "dg-ctx-menu__item--sub" : "",
    ].filter(Boolean).join(" ");
    const btn = node("button", undefined, cls);
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.disabled = Boolean(entry.disabled);
    if (entry.dataAttr && typeof entry.dataAttr === "object") {
      for (const [k, v] of Object.entries(entry.dataAttr)) {
        if (v !== undefined && v !== null) btn.dataset[k] = String(v);
      }
    }
    if (entry.icon) {
      btn.append(svgIcon(entry.icon, "dg-ctx-menu__icon"));
    } else if (isSub) {
      const marker = node("span", entry.active ? "●" : "", "dg-ctx-menu__dot");
      marker.setAttribute("aria-hidden", "true");
      btn.append(marker);
    }
    btn.append(node("span", entry.label, "dg-ctx-menu__label"));
    if (entry.kbd) btn.append(node("span", entry.kbd, "dg-ctx-menu__kbd"));
    if (hasSub) {
      btn.setAttribute("aria-haspopup", "menu");
      btn.setAttribute("aria-expanded", "false");
      const arrow = node("span", "▸", "dg-ctx-menu__arrow");
      arrow.setAttribute("aria-hidden", "true");
      btn.append(arrow);

      const openSubmenu = () => {
        if (btn.disabled) return;
        if (activeSubBtn === btn && activeSubEl) return;
        closeSub();
        activeSubBtn = btn;
        btn.classList.add("is-sub-open");
        btn.setAttribute("aria-expanded", "true");

        const sub = node("div", undefined, "dg-ctx-menu dg-ctx-submenu");
        sub.setAttribute("role", "menu");
        if (entry.submenuName) sub.dataset.ctxSubmenu = entry.submenuName;
        activeSubEl = sub;
        el.append(sub);

        const positionSub = () => {
          if (!sub.isConnected) return;
          const br = btn.getBoundingClientRect();
          const sr = sub.getBoundingClientRect();
          let left = br.right - 2;
          if (left + sr.width + 8 > window.innerWidth) {
            left = Math.max(8, br.left - sr.width + 2);
          }
          const top = Math.max(8, Math.min(br.top - 5, window.innerHeight - sr.height - 8));
          sub.style.left = `${left}px`;
          sub.style.top = `${top}px`;
        };

        const fillSub = (subItems) => {
          const sf = document.createDocumentFragment();
          for (const child of subItems) sf.append(buildMenuItem(child, true));
          sub.replaceChildren(sf);
          positionSub();
          requestAnimationFrame(positionSub);
        };

        if (Array.isArray(entry.children)) {
          fillSub(entry.children);
        } else if (typeof entry.loadChildren === "function") {
          const mySeq = ++subRequestSeq;
          sub.replaceChildren(node("div", "Загрузка…", "dg-ctx-submenu__loading"));
          requestAnimationFrame(positionSub);
          Promise.resolve(entry.loadChildren())
            .then((loaded) => {
              if (mySeq !== subRequestSeq || !sub.isConnected) return;
              if (!Array.isArray(loaded) || !loaded.length) {
                sub.replaceChildren(node("div", "Нет доступных вариантов", "dg-ctx-submenu__loading"));
                requestAnimationFrame(positionSub);
                return;
              }
              fillSub(loaded);
            })
            .catch(() => {
              if (mySeq !== subRequestSeq || !sub.isConnected) return;
              sub.replaceChildren(node("div", "Не удалось загрузить", "dg-ctx-submenu__loading"));
              requestAnimationFrame(positionSub);
            });
        }
      };

      btn.addEventListener("pointerenter", openSubmenu);
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openSubmenu();
      });
    } else {
      if (!isSub) {
        btn.addEventListener("pointerenter", () => closeSub());
      }
      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
      });
      btn.onclick = () => {
        close();
        (entry.run || entry.onClick)?.();
      };
    }
    return btn;
  };

  const open = (event, items) => {
    closeSub();
    const frag = document.createDocumentFragment();
    for (const entry of items) {
      frag.append(buildMenuItem(entry, false));
    }
    el.replaceChildren(frag);
    el.hidden = false;
    el.style.left = `${event.clientX}px`;
    el.style.top = `${event.clientY}px`;
    requestAnimationFrame(() => {
      if (el.hidden) return;
      const mr = el.getBoundingClientRect();
      const x = Math.max(8, Math.min(event.clientX, window.innerWidth - mr.width - 8));
      const y = Math.max(8, Math.min(event.clientY, window.innerHeight - mr.height - 8));
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    });
  };

  return {
    el,
    open,
    close,
    isOpen: () => !el.hidden,
  };
}

// --- Unified 1C 4-Button List Navigation Cluster (В начало / Вверх / Вниз / В конец) ---
export function createListNavCluster({ onTop, onUp, onDown, onEnd }) {
  const el = node("div", undefined, "dg-nav-cluster");
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", "Навигация по списку");

  const makeBtn = (label, paths, onClick) => {
    const btn = node("button", undefined, "dg-nav-btn");
    btn.type = "button";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.append(svgIcon(paths, "dg-icon"));
    btn.onclick = onClick;
    return btn;
  };

  const buttons = [
    makeBtn("В начало списка", ICONS.navTop, onTop),
    makeBtn("Строка вверх", ICONS.navUp, onUp),
    makeBtn("Строка вниз", ICONS.navDown, onDown),
    makeBtn("В конец списка", ICONS.navEnd, onEnd),
  ];
  el.append(...buttons);
  return {
    el,
    setDisabled(disabled) {
      for (const b of buttons) b.disabled = Boolean(disabled);
    },
  };
}

// --- Per-User Column Width Persistence & Resizable DataGrid Table ---
const DG_WIDTHS_PREFIX = "autoservice.dgWidths.v1";
const DG_STRETCH_PREFIX = "autoservice.dgStretch.v1";
const DG_MIN_WIDTH = 12;
const DG_MAX_WIDTH = 720;

let activeColWidthsPanelCleanup = null;

function dgStretchKey(tableId) {
  const userId = window.aggregatorAuthState?.user?.id || "default";
  return `${DG_STRETCH_PREFIX}.${tableId}.${userId}`;
}

export function isPcDesktopWorkspace() {
  return typeof document !== "undefined" && document.documentElement.classList.contains("desktop-workspace");
}

export function loadDgStretch(tableId) {
  if (!isPcDesktopWorkspace()) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(dgStretchKey(tableId)) || "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "boolean") out[k] = v;
    }
    return out;
  } catch { return {}; }
}

export function saveDgStretch(tableId, map) {
  try {
    if (!map || !Object.keys(map).length) localStorage.removeItem(dgStretchKey(tableId));
    else localStorage.setItem(dgStretchKey(tableId), JSON.stringify(map));
  } catch { /* ignore */ }
}

let sharedColWidthMenu = null;
function getSharedColWidthMenu() {
  if (sharedColWidthMenu && sharedColWidthMenu.el.isConnected) return sharedColWidthMenu;
  sharedColWidthMenu = createContextMenu();
  sharedColWidthMenu.el.classList.add("dg-col-width-ctx-menu");
  document.body.append(sharedColWidthMenu.el);
  const closeIfOpen = () => {
    if (sharedColWidthMenu?.isOpen()) sharedColWidthMenu.close();
  };
  document.addEventListener("pointerdown", (e) => {
    if (sharedColWidthMenu?.isOpen() && !sharedColWidthMenu.el.contains(e.target)) sharedColWidthMenu.close();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sharedColWidthMenu?.isOpen()) {
      e.preventDefault();
      sharedColWidthMenu.close();
    }
  }, true);
  window.addEventListener("resize", closeIfOpen);
  document.addEventListener("scroll", closeIfOpen, true);
  return sharedColWidthMenu;
}

/**
 * Unified PC UI Kit Floating Dynamic Column Widths Editor ("Настройка столбцов").
 * Non-blocking, draggable floating panel so the live table stays clearly visible behind it.
 * Supports live px/slider sizing AND per-column "Растягивать" (stretch vs fixed size).
 */
export function openColumnWidthsDialog({
  title = "Настройка ширины столбцов",
  tableEl = null,
  columns = [],
  initialWidths = {},
  savedWidths = {},
  savedStretch = {},
  minWidth = DG_MIN_WIDTH,
  maxWidth = DG_MAX_WIDTH,
  focusKey = "",
  onPreview,
  onApply,
  onReset,
}) {
  const resizableCols = columns.filter((c) => c && c.key && c.resizable !== false);
  if (!resizableCols.length) return;

  if (typeof activeColWidthsPanelCleanup === "function") {
    activeColWidthsPanelCleanup(false);
  }

  const defaultStretchFor = (col) => (typeof col.stretch === "boolean" ? col.stretch : !col.width);

  const panel = node("aside", undefined, "dg-col-widths-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "false");
  panel.setAttribute("aria-label", title);

  const head = node("header", undefined, "dg-col-widths-panel__head");
  const headLeft = node("div", undefined, "dg-col-widths-panel__head-left");
  headLeft.append(
    node("span", "Режим настройки таблицы", "dg-col-widths-panel__badge"),
    node("h3", title, "dg-col-widths-panel__title"),
  );
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(headLeft, closeBtn);

  const hint = node(
    "p",
    `Меняйте ширину (${minWidth}–${maxWidth} px) или «Растягивать» — таблица обновляется сразу. Панель можно перетаскивать за шапку.`,
    "dg-col-widths-hint",
  );

  const originalSaved = { ...savedWidths };
  const originalStretch = { ...savedStretch };
  const workingWidths = { ...savedWidths };
  const workingStretch = { ...savedStretch };
  const listWrap = node("div", undefined, "dg-col-widths-list");
  const errorEl = node("p", "", "dg-col-widths-error");
  errorEl.setAttribute("role", "alert");
  errorEl.hidden = true;

  const highlightTableCol = (colKey) => {
    if (!tableEl) return;
    for (const th of tableEl.querySelectorAll("thead th.is-col-editing")) {
      th.classList.remove("is-col-editing");
    }
    if (colKey) {
      const target = tableEl.querySelector(`thead th[data-dg-col="${CSS.escape(colKey)}"], thead th[data-col-key="${CSS.escape(colKey)}"]`);
      if (target) target.classList.add("is-col-editing");
    }
  };

  if (tableEl) tableEl.classList.add("dg-table--col-editing");

  const controlsByKey = new Map();
  let focusedInput = null;
  let focusedRow = null;

  for (const col of resizableCols) {
    const isFocused = Boolean(focusKey) && col.key === focusKey;
    const row = node("div", undefined, `dg-col-widths-item${isFocused ? " is-focused" : ""}`);
    row.dataset.dgWidthRow = col.key;

    const labelText = col.label || col.key;
    const nameEl = node("span", labelText, "dg-col-widths-item__name");
    nameEl.title = labelText;

    const startVal = Math.min(
      maxWidth,
      Math.max(minWidth, Math.round(Number(workingWidths[col.key] ?? initialWidths[col.key] ?? col.width) || 120)),
    );
    const startStretch = typeof workingStretch[col.key] === "boolean"
      ? workingStretch[col.key]
      : defaultStretchFor(col);

    const rangeEl = document.createElement("input");
    rangeEl.type = "range";
    rangeEl.className = "dg-col-widths-item__range";
    rangeEl.min = String(minWidth);
    rangeEl.max = String(maxWidth);
    rangeEl.step = "2";
    rangeEl.value = String(startVal);
    rangeEl.setAttribute("aria-label", `Ползунок ширины: ${labelText}`);

    const numEl = document.createElement("input");
    numEl.type = "number";
    numEl.className = "dg-col-widths-item__input";
    numEl.min = String(minWidth);
    numEl.max = String(maxWidth);
    numEl.step = "1";
    numEl.inputMode = "numeric";
    numEl.value = String(startVal);
    numEl.dataset.dgWidthCol = col.key;
    numEl.setAttribute("aria-label", `Ширина: ${labelText}`);

    const unitEl = node("span", "px", "dg-col-widths-item__unit");

    const stretchLabel = node("label", undefined, "dg-col-widths-item__stretch");
    stretchLabel.title = "Если включено — столбец растягивается на свободное место; если выключено — зафиксирован в px";
    const stretchChk = document.createElement("input");
    stretchChk.type = "checkbox";
    stretchChk.checked = startStretch;
    stretchChk.dataset.dgWidthStretch = col.key;
    stretchChk.setAttribute("aria-label", `Растягивать: ${labelText}`);
    stretchLabel.append(stretchChk, node("span", "Растяг."));

    const resetColBtn = node("button", "↺", "dg-btn dg-btn--ghost dg-col-widths-item__reset");
    resetColBtn.type = "button";
    resetColBtn.title = `Сбросить «${labelText}»`;
    resetColBtn.setAttribute("aria-label", `Сбросить ширину: ${labelText}`);
    resetColBtn.dataset.dgWidthReset = col.key;

    const triggerLive = (val, stretchBool) => {
      const clamped = val === null ? null : Math.min(maxWidth, Math.max(minWidth, Math.round(val)));
      if (clamped === null) delete workingWidths[col.key];
      else workingWidths[col.key] = clamped;
      workingStretch[col.key] = Boolean(stretchBool);
      if (clamped !== null) {
        rangeEl.value = String(clamped);
        if (document.activeElement !== numEl) numEl.value = String(clamped);
      }
      errorEl.hidden = true;
      onPreview?.(col.key, clamped, workingWidths, workingStretch);
    };

    row.addEventListener("pointerenter", () => highlightTableCol(col.key));
    numEl.addEventListener("focus", () => highlightTableCol(col.key));
    rangeEl.addEventListener("focus", () => highlightTableCol(col.key));

    rangeEl.addEventListener("input", () => {
      const val = Number(rangeEl.value);
      if (Number.isFinite(val)) {
        numEl.value = String(Math.round(val));
        triggerLive(val, stretchChk.checked);
      }
    });
    numEl.addEventListener("input", () => {
      const raw = numEl.value.trim();
      if (!raw) return;
      const val = Number(raw);
      if (Number.isFinite(val) && val >= minWidth && val <= maxWidth) {
        triggerLive(val, stretchChk.checked);
      }
    });
    numEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commit();
      }
    });
    stretchChk.addEventListener("change", () => {
      const val = Number(numEl.value);
      const validVal = Number.isFinite(val) && val >= minWidth && val <= maxWidth ? val : startVal;
      triggerLive(validVal, stretchChk.checked);
    });
    resetColBtn.addEventListener("click", () => {
      const defStretch = defaultStretchFor(col);
      delete workingWidths[col.key];
      delete workingStretch[col.key];
      const defVal = Math.min(
        maxWidth,
        Math.max(minWidth, Math.round(Number(col.width || initialWidths[col.key]) || 120)),
      );
      rangeEl.value = String(defVal);
      numEl.value = String(defVal);
      stretchChk.checked = defStretch;
      errorEl.hidden = true;
      onPreview?.(col.key, null, workingWidths, workingStretch);
    });

    controlsByKey.set(col.key, { rangeEl, numEl, stretchChk, col });
    if (isFocused) {
      focusedInput = numEl;
      focusedRow = row;
    }

    row.append(nameEl, rangeEl, numEl, unitEl, stretchLabel, resetColBtn);
    listWrap.append(row);
  }

  // Draggable header so user can move the floating panel out of the way
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest("button"))) return;
    e.preventDefault();
    const rect = panel.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    panel.style.right = "auto";
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    head.classList.add("is-dragging");
    const onMove = (me) => {
      const x = Math.max(8, Math.min(window.innerWidth - rect.width - 8, me.clientX - offsetX));
      const y = Math.max(8, Math.min(window.innerHeight - 60, me.clientY - offsetY));
      panel.style.left = `${x}px`;
      panel.style.top = `${y}px`;
    };
    const onUp = () => {
      head.classList.remove("is-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  let closed = false;
  const onDocKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }
  };

  const finish = (committed = false) => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onDocKeyDown, true);
    if (activeColWidthsPanelCleanup === finish) activeColWidthsPanelCleanup = null;
    if (tableEl) {
      tableEl.classList.remove("dg-table--col-editing");
      highlightTableCol("");
    }
    if (!committed) {
      onReset?.(originalSaved, originalStretch);
    }
    panel.remove();
  };
  activeColWidthsPanelCleanup = finish;

  const commit = () => {
    const nextWidths = { ...workingWidths };
    const nextStretch = { ...workingStretch };
    for (const [key, { numEl, stretchChk, col }] of controlsByKey) {
      const raw = numEl.value.trim();
      const val = Number(raw);
      if (!raw || !Number.isFinite(val) || val < minWidth || val > maxWidth) {
        errorEl.textContent = `Укажите ширину от ${minWidth} до ${maxWidth} px.`;
        errorEl.hidden = false;
        numEl.focus();
        numEl.select();
        return;
      }
      const rounded = Math.round(val);
      const origInitial = Math.round(Number(initialWidths[key] ?? 0));
      if (key in workingWidths || rounded !== origInitial) {
        nextWidths[key] = rounded;
      }
      if (stretchChk.checked !== defaultStretchFor(col)) {
        nextStretch[key] = stretchChk.checked;
      } else {
        delete nextStretch[key];
      }
    }
    onApply?.(nextWidths, nextStretch);
    finish(true);
  };

  const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-col-order-footer");
  const resetAllBtn = node("button", "По умолчанию", "dg-btn dg-btn--ghost");
  resetAllBtn.type = "button";
  resetAllBtn.dataset.dgWidthsResetAll = "true";
  resetAllBtn.onclick = () => {
    for (const key of Object.keys(workingWidths)) delete workingWidths[key];
    for (const key of Object.keys(workingStretch)) delete workingStretch[key];
    onReset?.({}, {});
    for (const [key, { rangeEl, numEl, stretchChk, col }] of controlsByKey) {
      const defVal = Math.min(
        maxWidth,
        Math.max(minWidth, Math.round(Number(col.width || initialWidths[key]) || 120)),
      );
      rangeEl.value = String(defVal);
      numEl.value = String(defVal);
      stretchChk.checked = defaultStretchFor(col);
    }
    errorEl.hidden = true;
  };
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  const okBtn = node("button", "Сохранить", "dg-btn dg-btn--primary");
  okBtn.type = "button";
  okBtn.dataset.dgWidthsApply = "true";

  okBtn.onclick = commit;
  closeBtn.onclick = () => finish(false);
  cancelBtn.onclick = () => finish(false);
  document.addEventListener("keydown", onDocKeyDown, true);

  actions.append(resetAllBtn, cancelBtn, okBtn);
  panel.append(head, hint, listWrap, errorEl, actions);
  document.body.append(panel);

  if (focusKey) highlightTableCol(focusKey);
  const targetInput = focusedInput || listWrap.querySelector("input[type='number']");
  if (focusedRow) focusedRow.scrollIntoView({ block: "nearest" });
  if (targetInput) {
    targetInput.focus();
    targetInput.select();
  }
}

/**
 * Attaches unified PC UI Kit column width adjustment controls to any table:
 * - Right-click (ПКМ) on any resizable <th> opens a UI Kit menu to adjust/reset column widths
 * - Left-click (ЛКМ) on non-sortable resizable <th> directly opens the floating dynamic width editor
 */
export function attachTableColumnWidthControls({
  tableEl,
  columns = [],
  colMap,
  loadWidths,
  saveWidths,
  loadStretch = () => ({}),
  saveStretch = () => {},
  minWidth = DG_MIN_WIDTH,
  maxWidth = DG_MAX_WIDTH,
  onAfterChange,
  title = "Настройка ширины столбцов",
  getLastResizeAt = () => 0,
}) {
  const thead = tableEl?.tHead;
  if (!thead || !Array.isArray(columns) || !columns.length) return;
  const colByKey = new Map();
  for (const col of columns) {
    if (col && col.key && col.resizable !== false) colByKey.set(col.key, col);
  }
  if (!colByKey.size) return;

  const findThKey = (th) => th?.dataset?.dgCol || th?.dataset?.colKey || "";
  const defaultStretchFor = (col) => (typeof col.stretch === "boolean" ? col.stretch : !col.width);

  const measureCurrentWidths = () => {
    const measured = {};
    for (const th of thead.querySelectorAll("th")) {
      const key = findThKey(th);
      if (!key || !colByKey.has(key)) continue;
      const w = Math.round(th.getBoundingClientRect().width);
      if (w > 0) measured[key] = Math.min(maxWidth, Math.max(minWidth, w));
    }
    return measured;
  };

  const applyWidthAndStretchMap = (widthMap, stretchMap) => {
    for (const [key, col] of colByKey) {
      const colEl = colMap.get(key);
      if (!colEl) continue;
      const th = thead.querySelector(`th[data-dg-col="${CSS.escape(key)}"], th[data-col-key="${CSS.escape(key)}"]`);
      const isStretch = typeof stretchMap?.[key] === "boolean" ? stretchMap[key] : defaultStretchFor(col);
      const w = widthMap?.[key];
      const hasCustomW = w && Number.isFinite(Number(w));
      if (isStretch) {
        colEl.style.width = "";
        colEl.dataset.dgStretch = "1";
        if (th) {
          th.style.minWidth = hasCustomW ? `${Math.round(Number(w))}px` : (col.minWidth ? `${col.minWidth}px` : "");
          th.style.maxWidth = "";
        }
      } else {
        colEl.dataset.dgStretch = "0";
        const px = hasCustomW ? `${Math.round(Number(w))}px` : (col.width ? `${col.width}px` : "");
        colEl.style.width = px;
        if (th) {
          th.style.minWidth = px;
          th.style.maxWidth = px;
        }
      }
    }
    onAfterChange?.(widthMap || {}, stretchMap || {});
  };

  // Apply persisted stretch flags on initial mount
  const initStretch = loadStretch();
  if (Object.keys(initStretch).length > 0) {
    applyWidthAndStretchMap(loadWidths(), initStretch);
  }

  const openWidthsFor = (focusKey = "") => {
    const saved = loadWidths();
    const savedSt = loadStretch();
    const initialWidths = measureCurrentWidths();
    const scopedSaved = {};
    const scopedStretch = {};
    for (const key of colByKey.keys()) {
      if (saved[key]) scopedSaved[key] = saved[key];
      if (typeof savedSt[key] === "boolean") scopedStretch[key] = savedSt[key];
    }
    openColumnWidthsDialog({
      title,
      tableEl,
      columns: [...colByKey.values()],
      initialWidths,
      savedWidths: scopedSaved,
      savedStretch: scopedStretch,
      minWidth,
      maxWidth,
      focusKey,
      onPreview: (_key, _width, liveWidths, liveStretch) => {
        applyWidthAndStretchMap(liveWidths, liveStretch);
      },
      onApply: (nextScoped, nextStretchScoped) => {
        const storedW = { ...loadWidths() };
        const storedS = { ...loadStretch() };
        for (const key of colByKey.keys()) {
          if (nextScoped[key]) storedW[key] = nextScoped[key];
          else delete storedW[key];
          if (typeof nextStretchScoped?.[key] === "boolean") storedS[key] = nextStretchScoped[key];
          else delete storedS[key];
        }
        saveWidths(storedW);
        saveStretch(storedS);
        applyWidthAndStretchMap(storedW, storedS);
      },
      onReset: (restoreW, restoreS) => {
        const storedW = { ...loadWidths() };
        const storedS = { ...loadStretch() };
        for (const key of colByKey.keys()) {
          if (restoreW?.[key]) storedW[key] = restoreW[key];
          else delete storedW[key];
          if (typeof restoreS?.[key] === "boolean") storedS[key] = restoreS[key];
          else delete storedS[key];
        }
        applyWidthAndStretchMap(storedW, storedS);
      },
    });
  };

  const resetColumnWidth = (key) => {
    const storedW = { ...loadWidths() };
    const storedS = { ...loadStretch() };
    delete storedW[key];
    delete storedS[key];
    saveWidths(storedW);
    saveStretch(storedS);
    applyWidthAndStretchMap(storedW, storedS);
  };

  const resetAllWidths = () => {
    const storedW = { ...loadWidths() };
    const storedS = { ...loadStretch() };
    for (const key of colByKey.keys()) {
      delete storedW[key];
      delete storedS[key];
    }
    saveWidths(storedW);
    saveStretch(storedS);
    applyWidthAndStretchMap(storedW, storedS);
  };

  // Widths and column visibility/order are configured via the unified "Изменить форму" dialog
  // (no separate header contextmenu).
}

/**
 * Enhances a manually constructed .dg-table (e.g. grouped multi-row headers) with
 * drag column resizers + click/ПКМ UI Kit column width adjustment.
 * Each entry in leafCols: { th, key, label, width?, resizable? }
 */
export function attachManualTableColumnResizers(tableEl, tableId, leafCols, { title = "Ширина столбцов" } = {}) {
  if (!tableEl || !Array.isArray(leafCols) || !leafCols.length) return;
  const saved = loadDgWidths(tableId);
  const colgroup = document.createElement("colgroup");
  const colMap = new Map();
  let lastResizeAt = 0;

  for (const col of leafCols) {
    const colEl = document.createElement("col");
    colEl.dataset.dgCol = col.key;
    const w = saved[col.key] ?? col.width;
    if (w) colEl.style.width = `${w}px`;
    colgroup.append(colEl);
    colMap.set(col.key, colEl);
  }
  const existingCg = tableEl.querySelector(":scope > colgroup");
  if (existingCg) existingCg.replaceWith(colgroup);
  else tableEl.prepend(colgroup);

  for (const col of leafCols) {
    const th = col.th;
    if (!th) continue;
    th.dataset.dgCol = col.key;
    if (col.resizable === false) continue;
    th.classList.add("dg-th-resizable");
    if (th.querySelector(".dg-col-resizer")) continue;
    const handle = node("span", undefined, "dg-col-resizer");
    handle.setAttribute("aria-hidden", "true");
    handle.title = "Потяните, чтобы изменить ширину (ПКМ по заголовку — точная настройка)";
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = Math.max(DG_MIN_WIDTH, Math.round(th.getBoundingClientRect().width));
      let curW = startW;
      handle.classList.add("is-active");
      tableEl.classList.add("is-resizing");
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const onMove = (me) => {
        curW = Math.min(DG_MAX_WIDTH, Math.max(DG_MIN_WIDTH, Math.round(startW + (me.clientX - startX))));
        const c = colMap.get(col.key);
        if (c) c.style.width = `${curW}px`;
      };
      const finish = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        handle.classList.remove("is-active");
        tableEl.classList.remove("is-resizing");
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        try { handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        lastResizeAt = Date.now();
        const stored = loadDgWidths(tableId);
        stored[col.key] = curW;
        saveDgWidths(tableId, stored);
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
    });
    th.append(handle);
  }

  attachTableColumnWidthControls({
    tableEl,
    columns: leafCols,
    colMap,
    loadWidths: () => loadDgWidths(tableId),
    saveWidths: (map) => saveDgWidths(tableId, map),
    loadStretch: () => loadDgStretch(tableId),
    saveStretch: (map) => saveDgStretch(tableId, map),
    minWidth: DG_MIN_WIDTH,
    maxWidth: DG_MAX_WIDTH,
    title,
    getLastResizeAt: () => lastResizeAt,
  });
}

function dgStorageKey(tableId) {
  const userId = window.aggregatorAuthState?.user?.id || "default";
  return `${DG_WIDTHS_PREFIX}.${tableId}.${userId}`;
}

export function loadDgWidths(tableId) {
  if (!isPcDesktopWorkspace()) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(dgStorageKey(tableId)) || "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Math.round(Number(v));
      if (Number.isFinite(n) && n >= DG_MIN_WIDTH && n <= DG_MAX_WIDTH) out[k] = n;
    }
    return out;
  } catch { return {}; }
}

export function saveDgWidths(tableId, map) {
  try {
    if (!Object.keys(map).length) localStorage.removeItem(dgStorageKey(tableId));
    else localStorage.setItem(dgStorageKey(tableId), JSON.stringify(map));
  } catch { /* ignore */ }
}

export function compareGridValues(a, b, direction = "asc") {
  const mul = direction === "desc" ? -1 : 1;
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  if (typeof a === "number" && typeof b === "number") {
    return (a - b) * mul;
  }
  const sa = String(a);
  const sb = String(b);
  return sa.localeCompare(sb, "ru", { numeric: true, sensitivity: "base" }) * mul;
}

export function createDataGridTable(tableId, columns, extraClass = "", options = {}) {
  const tableEl = node("table", undefined, extraClass ? `dg-table ${extraClass}` : "dg-table");
  const saved = loadDgWidths(tableId);
  const colgroup = document.createElement("colgroup");
  const colMap = new Map();
  let activeSortKey = options.sortKey || "";
  let activeSortDir = options.sortDirection === "asc" ? "asc" : "desc";
  let lastResizeAt = 0;
  const sortControls = new Map();
  for (const col of columns) {
    const colEl = document.createElement("col");
    colEl.dataset.dgCol = col.key;
    const w = saved[col.key] ?? col.width;
    if (w) colEl.style.width = `${w}px`;
    if (col.optional) colEl.dataset.dgOptional = "1";
    colgroup.append(colEl);
    colMap.set(col.key, colEl);
  }
  tableEl.append(colgroup);

  const syncTableMinWidth = () => {
    let total = 0;
    const curSaved = loadDgWidths(tableId);
    for (const col of columns) {
      const colEl = colMap.get(col.key);
      if (!colEl || colEl.parentNode !== colgroup) continue;
      const w = Number(curSaved[col.key] ?? col.width);
      total += w > 0 ? w : (Number(col.minWidth) || 220);
    }
    if (total > 0) tableEl.style.minWidth = `${total}px`;
  };
  syncTableMinWidth();

  const syncOptionalCols = (show) => {
    tableEl.classList.toggle("dg-show-optional", show);
    const curSaved = loadDgWidths(tableId);
    for (const col of columns) {
      if (!col.optional) continue;
      const colEl = colMap.get(col.key);
      if (!colEl) continue;
      if (show) {
        if (colEl.parentNode !== colgroup) {
          const nextSibling = columns.slice(columns.indexOf(col) + 1).map(c => colMap.get(c.key)).find(el => el?.parentNode === colgroup);
          if (nextSibling) colgroup.insertBefore(colEl, nextSibling);
          else colgroup.append(colEl);
        }
        const w = curSaved[col.key] ?? col.width;
        colEl.style.width = w ? `${w}px` : "";
      } else {
        colEl.remove();
      }
    }
    syncTableMinWidth();
  };

  const thead = tableEl.createTHead();
  const hr = thead.insertRow();
  columns.forEach((col) => {
    const th = node("th", undefined, col.className || "");
    th.scope = "col";
    th.dataset.dgCol = col.key;
    if (col.optional) th.dataset.dgOptional = "1";
    if (col.align === "right") th.classList.add("dg-align-right");
    else if (col.align === "center") th.classList.add("dg-align-center");

    const colSortKey = col.sortKey || (col.sortable ? col.key : "");
    const makeSortBtn = (contentEl, isIcon = false) => {
      const sortBtn = node("button", undefined, isIcon ? "dg-th-sort-btn dg-th-sort-btn--icon" : "dg-th-sort-btn");
      sortBtn.type = "button";
      sortBtn.dataset.dgSort = colSortKey;
      if (options.sortDataAttr) sortBtn.setAttribute(options.sortDataAttr, colSortKey);
      if (isIcon) {
        sortBtn.title = `${col.label} — сортировать`;
        sortBtn.setAttribute("aria-label", col.label);
      }
      const arrow = node("span", "", "dg-th-sort-arrow");
      arrow.setAttribute("aria-hidden", "true");
      sortBtn.append(contentEl, arrow);
      sortBtn.onclick = () => {
        const nextDir = activeSortKey === colSortKey
          ? (activeSortDir === "asc" ? "desc" : "asc")
          : (col.defaultSortDir || "asc");
        setSort(colSortKey, nextDir);
        options.onSort(colSortKey, nextDir);
      };
      sortControls.set(colSortKey, { th, btn: sortBtn, arrow });
      return sortBtn;
    };

    if (col.iconHeader) {
      const iconPaths = col.iconHeader === "box"
        ? BOX_ICON_PATHS
        : col.iconHeader === "receipt"
          ? ICONS.checkCircle
          : col.iconHeader === "money"
            ? ICONS.money
            : col.iconHeader === "wrench"
              ? WRENCH_ICON_PATHS
              : col.iconHeader === "deviation"
                ? ["M5 12V4.5M2.6 7 5 4.5 7.4 7", "M11 4v7.5M8.6 9 11 11.5 13.4 9"]
                : DOC_ICON_PATHS;
      const iconEl = svgIcon(iconPaths, "dg-head-icon");
      th.title = col.label;
      if (colSortKey && typeof options.onSort === "function") {
        th.append(makeSortBtn(iconEl, true));
      } else {
        th.setAttribute("aria-label", col.label);
        th.append(iconEl);
      }
    } else if (colSortKey && typeof options.onSort === "function") {
      th.append(makeSortBtn(node("span", col.label, "dg-th-label"), false));
    } else {
      th.append(node("span", col.label, "dg-th-label"));
    }

    if (col.resizable !== false) {
      th.classList.add("dg-th-resizable");
      const handle = node("span", undefined, "dg-col-resizer");
      handle.setAttribute("aria-hidden", "true");
      handle.title = "Потяните, чтобы изменить ширину (ПКМ по заголовку — точная настройка)";
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = Math.max(DG_MIN_WIDTH, Math.round(th.getBoundingClientRect().width));
        let curW = startW;
        handle.classList.add("is-active");
        tableEl.classList.add("is-resizing");
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        const onMove = (me) => {
          curW = Math.min(DG_MAX_WIDTH, Math.max(DG_MIN_WIDTH, Math.round(startW + (me.clientX - startX))));
          const c = colMap.get(col.key);
          if (c) c.style.width = `${curW}px`;
        };
        const finish = () => {
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", finish);
          handle.removeEventListener("pointercancel", finish);
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", finish);
          handle.classList.remove("is-active");
          tableEl.classList.remove("is-resizing");
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          try { handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
          lastResizeAt = Date.now();
          const stored = loadDgWidths(tableId);
          stored[col.key] = curW;
          saveDgWidths(tableId, stored);
          syncTableMinWidth();
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", finish);
      });
      th.append(handle);
    }
    hr.append(th);
  });

  function setSort(sortKey, direction = "desc") {
    activeSortKey = sortKey || "";
    activeSortDir = direction === "asc" ? "asc" : "desc";
    for (const [key, ctrl] of sortControls) {
      const isActive = key === activeSortKey;
      ctrl.th.setAttribute("aria-sort", isActive ? (activeSortDir === "asc" ? "ascending" : "descending") : "none");
      ctrl.arrow.textContent = isActive ? (activeSortDir === "asc" ? "▲" : "▼") : "";
      ctrl.btn.classList.toggle("is-active", isActive);
    }
  }
  if (sortControls.size) setSort(activeSortKey, activeSortDir);

  attachTableColumnWidthControls({
    tableEl,
    columns,
    colMap,
    loadWidths: () => loadDgWidths(tableId),
    saveWidths: (map) => saveDgWidths(tableId, map),
    loadStretch: () => loadDgStretch(tableId),
    saveStretch: (map) => saveDgStretch(tableId, map),
    minWidth: DG_MIN_WIDTH,
    maxWidth: DG_MAX_WIDTH,
    onAfterChange: () => syncTableMinWidth(),
    title: options.widthDialogTitle || "Настройка ширины столбцов",
    getLastResizeAt: () => lastResizeAt,
  });

  const tbody = tableEl.createTBody();
  attachPcRowSelectionGuard(tbody);
  return { tableEl, tbody, syncOptionalCols, setSort };
}

// --- Unified 1C VAT Mode Link Dropdown ("без НДС" / "НДС в сумме" / "НДС сверху") ---
export function createVatModeDropdown({ getState, onChange }) {
  const wrap = node("div", undefined, "dg-dropdown dg-vat-dropdown");
  const linkBtn = node("button", "", "dg-vat-toggle-link");
  linkBtn.type = "button";
  const menu = node("div", undefined, "dg-dropdown__menu dg-vat-menu");
  menu.setAttribute("role", "menu");
  menu.hidden = true;

  const close = () => { menu.hidden = true; };
  const sync = () => {
    const st = getState();
    linkBtn.textContent = !st.vat ? "без НДС" : (st.vatIncluded ? "НДС в сумме" : "НДС сверху");
    linkBtn.disabled = st.editable === false;
  };
  for (const opt of [
    { label: "Без НДС", vat: false, inc: false },
    { label: "НДС в сумме", vat: true, inc: true },
    { label: "НДС сверху", vat: true, inc: false },
  ]) {
    const item = node("button", opt.label, "dg-ctx-menu__item");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.onclick = () => {
      close();
      onChange(opt.vat, opt.inc);
      sync();
    };
    menu.append(item);
  }
  linkBtn.onclick = (e) => {
    e.stopPropagation();
    if (linkBtn.disabled) return;
    menu.hidden = !menu.hidden;
  };
  wrap.append(linkBtn, menu);
  sync();
  return { el: wrap, button: linkBtn, menu, sync, close };
}

/**
 * Unified PC UI Kit Custom Select Dropdown (replaces native OS blue <select> popups).
 * Renders a crisp .dg-select-btn trigger + floating .dg-dropdown__menu.dg-select-menu
 * with flat .dg-ctx-menu__item options, optional section headers/dividers, and keyboard navigation.
 */
export function createUiKitSelect({
  ariaLabel = "",
  placeholder = "Выберите…",
  options = [],
  value = "",
  disabled = false,
  className = "",
  dataset = null,
  onBeforeOpen = null,
  onChange = null,
} = {}) {
  const wrap = node("div", undefined, `dg-dropdown dg-uiselect${className ? ` ${className}` : ""}`);
  const trigger = node("button", undefined, "dg-select-btn");
  trigger.type = "button";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  if (ariaLabel) trigger.setAttribute("aria-label", ariaLabel);
  if (dataset && typeof dataset === "object") {
    for (const [k, v] of Object.entries(dataset)) {
      if (v !== undefined && v !== null) trigger.dataset[k] = String(v);
    }
  }
  const labelEl = node("span", "", "dg-select-btn__label");
  const arrowEl = svgIcon(ICONS.chevronDown, "dg-select-btn__arrow");
  trigger.append(labelEl, arrowEl);

  const menu = node("div", undefined, "dg-dropdown__menu dg-select-menu");
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  wrap.append(trigger, menu);

  let currentOptions = Array.isArray(options) ? [...options] : [];
  let currentValue = value ?? "";
  let isDisabled = Boolean(disabled);
  let destroyed = false;

  const findLabel = (val) => {
    const found = currentOptions.find((o) => !o.divider && !o.group && String(o.value) === String(val));
    return found ? found.label : (val || placeholder);
  };

  const syncTrigger = () => {
    trigger.disabled = isDisabled;
    trigger.dataset.value = String(currentValue ?? "");
    const lbl = findLabel(currentValue);
    labelEl.textContent = lbl;
    trigger.title = lbl;
    trigger.classList.toggle("is-placeholder", !currentValue && lbl === placeholder);
  };

  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };

  const renderMenu = () => {
    const frag = document.createDocumentFragment();
    for (const entry of currentOptions) {
      if (entry.divider) {
        frag.append(node("div", undefined, "dg-ctx-menu__divider"));
        continue;
      }
      if (entry.group) {
        frag.append(node("div", entry.group, "dg-select-menu__group"));
        continue;
      }
      const selected = String(entry.value) === String(currentValue);
      const cls = [
        "dg-ctx-menu__item",
        "dg-select-menu__opt",
        selected ? "is-current" : "",
        entry.danger ? "is-danger" : "",
      ].filter(Boolean).join(" ");
      const optBtn = node("button", undefined, cls);
      optBtn.type = "button";
      optBtn.setAttribute("role", "option");
      optBtn.setAttribute("aria-selected", String(selected));
      optBtn.dataset.value = String(entry.value ?? "");
      if (entry.disabled) optBtn.disabled = true;
      const dot = node("span", selected ? "●" : "", "dg-ctx-menu__dot");
      dot.setAttribute("aria-hidden", "true");
      optBtn.append(dot, node("span", entry.label, "dg-ctx-menu__label"));
      optBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
      optBtn.onclick = (ev) => {
        ev.stopPropagation();
        if (optBtn.disabled) return;
        const nextVal = String(entry.value ?? "");
        const prevVal = String(currentValue ?? "");
        close();
        if (nextVal !== prevVal) {
          currentValue = nextVal;
          syncTrigger();
          onChange?.(nextVal, entry, prevVal);
        }
      };
      frag.append(optBtn);
    }
    menu.replaceChildren(frag);
  };

  const open = async () => {
    if (isDisabled || destroyed) return;
    renderMenu();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const minW = Math.max(180, Math.round(trigger.getBoundingClientRect().width));
    positionFloatingDropdown(menu, trigger, { minWidth: minW, maxWidth: 420, preferredMaxHeight: 300 });
    if (typeof onBeforeOpen === "function") {
      try {
        await onBeforeOpen();
      } catch { /* non-critical */ }
      if (!menu.hidden && !destroyed) {
        renderMenu();
        positionFloatingDropdown(menu, trigger, { minWidth: minW, maxWidth: 420, preferredMaxHeight: 300 });
      }
    }
  };

  const onDocPointerDown = (ev) => {
    if (!menu.hidden && !wrap.contains(ev.target)) close();
  };
  const onDocKeyDown = (ev) => {
    if (menu.hidden) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      trigger.focus();
    } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      const opts = [...menu.querySelectorAll('button[role="option"]:not(:disabled)')];
      if (!opts.length) return;
      ev.preventDefault();
      const idx = opts.indexOf(document.activeElement);
      const next = ev.key === "ArrowDown"
        ? (idx < 0 || idx >= opts.length - 1 ? 0 : idx + 1)
        : (idx <= 0 ? opts.length - 1 : idx - 1);
      opts[next].focus();
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKeyDown, true);

  trigger.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (menu.hidden) void open();
    else close();
  });
  trigger.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "Enter" || ev.key === " ") {
      if (menu.hidden) {
        ev.preventDefault();
        void open();
      }
    }
  });

  syncTrigger();

  return {
    el: wrap,
    trigger,
    menu,
    getValue: () => String(currentValue ?? ""),
    setValue(nextVal) {
      currentValue = nextVal ?? "";
      syncTrigger();
      if (!menu.hidden) renderMenu();
    },
    setOptions(nextOpts, nextValue) {
      currentOptions = Array.isArray(nextOpts) ? [...nextOpts] : [];
      if (nextValue !== undefined) currentValue = nextValue;
      syncTrigger();
      if (!menu.hidden) renderMenu();
    },
    setDisabled(nextDisabled) {
      isDisabled = Boolean(nextDisabled);
      if (isDisabled) close();
      syncTrigger();
    },
    open,
    close,
    destroy() {
      destroyed = true;
      close();
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
    },
  };
}

// --- Global Admin-Default Form Layouts (order, visibility, widths) ---
let globalFormLayoutsCache = null;
let globalFormLayoutsPromise = null;

export function getCachedGlobalFormLayout(formKey) {
  if (!isPcDesktopWorkspace() || !formKey || !globalFormLayoutsCache) return null;
  return globalFormLayoutsCache[formKey] || null;
}

export async function loadGlobalFormLayoutsOnce() {
  if (globalFormLayoutsCache) return globalFormLayoutsCache;
  if (!globalFormLayoutsPromise) {
    globalFormLayoutsPromise = fetch("/api/ui-preferences/form-layouts", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.layouts && typeof data.layouts === "object") {
          globalFormLayoutsCache = data.layouts;
          document.dispatchEvent(new CustomEvent("aggregator-form-layouts-loaded", { detail: globalFormLayoutsCache }));
        }
        return globalFormLayoutsCache || {};
      })
      .catch(() => globalFormLayoutsCache || {})
      .finally(() => {
        if (!globalFormLayoutsCache) globalFormLayoutsPromise = null;
      });
  }
  return globalFormLayoutsPromise;
}

export async function saveGlobalFormLayout(formKey, layout) {
  const res = await fetch("/api/ui-preferences/form-layouts", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ formKey, layout }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || "Не удалось сохранить настройки формы по умолчанию.");
  if (data && data.layouts && typeof data.layouts === "object") {
    globalFormLayoutsCache = data.layouts;
    document.dispatchEvent(new CustomEvent("aggregator-form-layouts-loaded", { detail: globalFormLayoutsCache }));
  }
  return globalFormLayoutsCache?.[formKey] || null;
}

if (typeof document !== "undefined") {
  document.addEventListener("aggregator-auth-ready", () => {
    globalFormLayoutsCache = null;
    globalFormLayoutsPromise = null;
    void loadGlobalFormLayoutsOnce();
  });
  if (typeof window !== "undefined" && window.aggregatorAuthState?.ready) {
    void loadGlobalFormLayoutsOnce();
  }
}

function canSaveGlobalFormLayout() {
  const auth = typeof window !== "undefined" ? window.aggregatorAuthState : null;
  if (!auth?.ready) return false;
  if (!auth.user) return true;
  return Boolean(auth.user.isAdmin);
}

// --- Unified 1C Form Settings Dialog ("Настройка формы": draggable 2-pane, order, visibility of ANY column, title, width >= 12px, stretch, personal & global defaults) ---
export function openColumnOrderDialog({
  title = "Настройка формы",
  formKey = "",
  items,
  defaultItems,
  hiddenIds = [],
  defaultHiddenIds = [],
  widths = {},
  defaultWidths = {},
  labels = {},
  stretch = {},
  searchPlaceholder = "Поиск поля…",
  onPreview,
  onCancel,
  onApply,
  onSaveForAll,
}) {
  // Close any previously open form settings dialog to avoid duplicates
  for (const existing of document.querySelectorAll("dialog.dg-col-order-dialog")) {
    existing.remove();
  }

  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-col-order-dialog dg-form-settings-dialog");
  const head = node("header", undefined, "dg-confirm-dialog__head dg-form-settings-head");
  head.title = "Перетащите окно за заголовок в удобное место";
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(node("h3", title, "dg-confirm-dialog__title"), closeBtn);

  // Draggable header so user can move the dialog anywhere on screen to inspect live changes
  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) return;
    event.preventDefault();
    const rect = dialog.getBoundingClientRect();
    dialog.style.margin = "0";
    dialog.style.left = `${rect.left}px`;
    dialog.style.top = `${rect.top}px`;
    dialog.style.transform = "none";
    const startX = event.clientX;
    const startY = event.clientY;
    const origLeft = rect.left;
    const origTop = rect.top;
    const onMove = (e) => {
      const maxL = Math.max(0, window.innerWidth - 120);
      const maxT = Math.max(0, window.innerHeight - 60);
      const nextL = Math.max(-rect.width + 120, Math.min(maxL, origLeft + (e.clientX - startX)));
      const nextT = Math.max(0, Math.min(maxT, origTop + (e.clientY - startY)));
      dialog.style.left = `${nextL}px`;
      dialog.style.top = `${nextT}px`;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });

  const normalizeItem = (it) => ({
    ...it,
    name: it.name || it.label || it.id,
    conditionallyHidden: Boolean(it.conditionallyHidden),
    hiddenReason: typeof it.hiddenReason === "string" ? it.hiddenReason : "",
  });
  let working = items.map(normalizeItem);
  const normalizedDefaults = (defaultItems || items).map(normalizeItem);
  const hiddenSet = new Set(hiddenIds);
  const tempVisibleSet = new Set();
  let workingWidths = { ...(widths || {}) };
  let workingLabels = { ...(labels || {}) };
  let workingStretch = { ...(stretch || {}) };
  const defaultNameById = new Map(normalizedDefaults.map((it) => [it.id, it.name]));
  const conditionalMetaById = new Map(
    working
      .filter((it) => it.conditionallyHidden)
      .map((it) => [it.id, { conditionallyHidden: true, hiddenReason: it.hiddenReason }]),
  );
  let selectedId = working[0]?.id || "";
  let searchVal = "";
  let activeStretchCtrl = null;

  const tools = node("div", undefined, "dg-col-order-tools");
  const upBtn = node("button", "↑", "dg-btn dg-btn--outline dg-col-order-icon");
  upBtn.type = "button";
  upBtn.title = "Переместить выше";
  const downBtn = node("button", "↓", "dg-btn dg-btn--outline dg-col-order-icon");
  downBtn.type = "button";
  downBtn.title = "Переместить ниже";
  const sortAscBtn = node("button", "А→Я", "dg-btn dg-btn--outline dg-col-order-sort");
  sortAscBtn.type = "button";
  sortAscBtn.title = "Сортировать по возрастанию";
  const sortDescBtn = node("button", "Я→А", "dg-btn dg-btn--outline dg-col-order-sort");
  sortDescBtn.type = "button";
  sortDescBtn.title = "Сортировать по убыванию";
  const searchEl = document.createElement("input");
  searchEl.type = "search";
  searchEl.placeholder = searchPlaceholder;
  searchEl.className = "dg-col-order-search";
  searchEl.oninput = () => { searchVal = searchEl.value; renderList(); };
  tools.append(upBtn, downBtn, sortAscBtn, sortDescBtn, searchEl);

  const hintEl = node("div", "", "dg-col-order-hint");
  hintEl.hidden = true;
  const setHint = (msg, isError = false) => {
    hintEl.textContent = msg || "";
    hintEl.classList.toggle("is-error", Boolean(isError));
    hintEl.hidden = !msg;
  };

  const conditionalIds = [...conditionalMetaById.keys()];
  let tempAllChk = null;
  const tempBar = node("div", undefined, "dg-form-settings-tempbar");
  tempBar.hidden = conditionalIds.length === 0;
  const syncTempAllCheckbox = () => {
    if (!tempAllChk) return;
    const shownCount = conditionalIds.filter((id) => tempVisibleSet.has(id)).length;
    tempAllChk.checked = conditionalIds.length > 0 && shownCount === conditionalIds.length;
    tempAllChk.indeterminate = shownCount > 0 && shownCount < conditionalIds.length;
  };
  if (conditionalIds.length > 0) {
    const tempAllLabel = node("label", undefined, "dg-form-settings-tempbar__check");
    tempAllChk = document.createElement("input");
    tempAllChk.type = "checkbox";
    tempAllChk.dataset.formSettingsTempAll = "true";
    tempAllChk.onchange = () => {
      if (tempAllChk.checked) {
        for (const id of conditionalIds) {
          tempVisibleSet.add(id);
          hiddenSet.delete(id);
        }
      } else {
        tempVisibleSet.clear();
      }
      syncTempAllCheckbox();
      renderList();
      renderProps();
      emitPreview();
    };
    tempAllLabel.append(
      tempAllChk,
      node("span", `Временно показать скрытые по условию столбцы (${conditionalIds.length})`),
    );
    tempBar.append(tempAllLabel);
  }

  const splitBody = node("div", undefined, "dg-form-settings-split");
  const leftPane = node("div", undefined, "dg-form-settings-pane dg-form-settings-pane--left");
  leftPane.append(node("div", "Элементы формы", "dg-form-settings-pane__title"));
  const listWrap = node("div", undefined, "dg-col-order-list");
  leftPane.append(listWrap);

  const rightPane = node("div", undefined, "dg-form-settings-pane dg-form-settings-pane--right");
  rightPane.append(node("div", "Свойства элемента формы", "dg-form-settings-pane__title"));
  const propsWrap = node("div", undefined, "dg-form-settings-props");
  rightPane.append(propsWrap);

  splitBody.append(leftPane, rightPane);

  const buildPayload = ({ includeTempVisible = false } = {}) => {
    const cleanWidths = {};
    for (const [k, v] of Object.entries(workingWidths)) {
      const n = Math.round(Number(v));
      if (Number.isFinite(n) && n >= 12 && n <= 900) cleanWidths[k] = n;
    }
    const cleanLabels = {};
    for (const [k, v] of Object.entries(workingLabels)) {
      const trimmed = typeof v === "string" ? v.trim().slice(0, 60) : "";
      const defName = defaultNameById.get(k) || "";
      if (trimmed && trimmed !== defName) cleanLabels[k] = trimmed;
    }
    const cleanStretch = {};
    for (const [k, v] of Object.entries(workingStretch)) {
      if (typeof v === "boolean") cleanStretch[k] = v;
    }
    return {
      order: working.map(it => it.id),
      hidden: [...hiddenSet],
      widths: cleanWidths,
      labels: cleanLabels,
      stretch: cleanStretch,
      tempVisible: includeTempVisible ? [...tempVisibleSet] : [],
    };
  };
  const emitPreview = () => {
    onPreview?.(buildPayload({ includeTempVisible: true }));
  };

  const renderProps = () => {
    activeStretchCtrl?.destroy?.();
    activeStretchCtrl = null;
    const it = working.find((x) => x.id === selectedId);
    if (!it) {
      propsWrap.replaceChildren(node("div", "Выберите столбец слева для настройки.", "dg-form-settings-empty"));
      return;
    }
    const defaultName = defaultNameById.get(it.id) || it.name;
    const frag = document.createDocumentFragment();

    // 1. Заголовок
    const titleField = node("label", undefined, "dg-form-settings-field");
    titleField.append(node("span", "Заголовок", "dg-form-settings-field__label"));
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.maxLength = 60;
    labelInput.className = "dg-form-settings-input";
    labelInput.value = workingLabels[it.id] || defaultName;
    labelInput.placeholder = defaultName;
    labelInput.oninput = () => {
      const val = labelInput.value.trim();
      if (!val || val === defaultName) delete workingLabels[it.id];
      else workingLabels[it.id] = val;
      const nameSpan = listWrap.querySelector(`.dg-col-order-item[data-col-id="${CSS.escape(it.id)}"] .dg-col-order-item__name`);
      if (nameSpan) nameSpan.textContent = workingLabels[it.id] || defaultName;
      emitPreview();
    };
    titleField.append(labelInput);
    frag.append(titleField);

    // 2. Отображать в таблице
    const visField = node("label", undefined, "dg-form-settings-check");
    const visChk = document.createElement("input");
    visChk.type = "checkbox";
    visChk.checked = !hiddenSet.has(it.id);
    visChk.onchange = () => {
      if (visChk.checked) {
        hiddenSet.delete(it.id);
        setHint("");
      } else {
        const visibleAfter = working.filter((col) => col.id !== it.id && !hiddenSet.has(col.id)).length;
        if (visibleAfter < 1) {
          visChk.checked = true;
          setHint("Должна остаться хотя бы одна видимая колонка.", true);
          return;
        }
        hiddenSet.add(it.id);
        tempVisibleSet.delete(it.id);
        syncTempAllCheckbox();
        setHint("");
      }
      renderList();
      emitPreview();
    };
    visField.append(visChk, node("span", "Отображать в таблице"));
    frag.append(visField);

    // 2b. Временное отображение скрытого по условию столбца
    if (it.conditionallyHidden) {
      const condBox = node("div", undefined, "dg-form-settings-cond-box");
      condBox.append(node(
        "div",
        it.hiddenReason || "Столбец скрыт автоматически по условиям текущего документа.",
        "dg-form-settings-cond-box__reason",
      ));
      const tempField = node("label", undefined, "dg-form-settings-check dg-form-settings-cond-box__check");
      const tempChk = document.createElement("input");
      tempChk.type = "checkbox";
      tempChk.dataset.formSettingsTempCol = it.id;
      tempChk.checked = tempVisibleSet.has(it.id);
      tempChk.onchange = () => {
        if (tempChk.checked) {
          tempVisibleSet.add(it.id);
          if (hiddenSet.has(it.id)) {
            hiddenSet.delete(it.id);
            visChk.checked = true;
          }
        } else {
          tempVisibleSet.delete(it.id);
        }
        syncTempAllCheckbox();
        renderList();
        emitPreview();
      };
      tempField.append(tempChk, node("span", "Временно показать в таблице (для настройки)"));
      condBox.append(tempField);
      frag.append(condBox);
    }

    // 3. Ширина, px (от 12 до 900)
    const widthField = node("div", undefined, "dg-form-settings-field");
    widthField.append(node("span", "Ширина, px", "dg-form-settings-field__label"));
    const widthRow = node("div", undefined, "dg-form-settings-width-row");
    const widthInput = document.createElement("input");
    widthInput.type = "number";
    widthInput.min = "12";
    widthInput.max = "900";
    widthInput.step = "2";
    widthInput.className = "dg-form-settings-input dg-form-settings-input--num";
    const curW = workingWidths[it.id];
    widthInput.value = Number.isFinite(Number(curW)) && Number(curW) >= 12 ? String(Math.round(Number(curW))) : "";
    const defW = defaultWidths?.[it.id] || it.width || "";
    widthInput.placeholder = defW ? String(defW) : "Авто";
    const clearWidthBtn = node("button", "Авто", "dg-btn dg-btn--ghost dg-btn--xs");
    clearWidthBtn.type = "button";
    clearWidthBtn.title = "Сбросить ширину столбца на значение по умолчанию";
    widthInput.oninput = () => {
      const raw = widthInput.value.trim();
      if (!raw) {
        delete workingWidths[it.id];
        updateMetaBadge(it.id);
        emitPreview();
        return;
      }
      const num = Math.round(Number(raw));
      if (Number.isFinite(num) && num >= 12 && num <= 900) {
        workingWidths[it.id] = num;
        updateMetaBadge(it.id);
        emitPreview();
      }
    };
    clearWidthBtn.onclick = () => {
      delete workingWidths[it.id];
      widthInput.value = "";
      updateMetaBadge(it.id);
      emitPreview();
    };
    widthRow.append(widthInput, clearWidthBtn);
    widthField.append(widthRow);
    frag.append(widthField);

    // 4. Растягивать по горизонтали (Нет / Да — как в 1С, единый UI Kit select)
    const stretchField = node("div", undefined, "dg-form-settings-field");
    stretchField.append(node("span", "Растягивать по горизонтали", "dg-form-settings-field__label"));
    activeStretchCtrl = createUiKitSelect({
      ariaLabel: "Растягивать по горизонтали",
      options: [
        { value: "false", label: "Нет" },
        { value: "true", label: "Да" },
      ],
      value: workingStretch[it.id] === true ? "true" : "false",
      onChange: (val) => {
        workingStretch[it.id] = val === "true";
        updateMetaBadge(it.id);
        emitPreview();
      },
    });
    activeStretchCtrl.el.classList.add("dg-form-settings-select");
    stretchField.append(activeStretchCtrl.el);
    frag.append(stretchField);

    // Hint for default name
    frag.append(node("div", `Исходное имя: ${defaultName}`, "dg-form-settings-subhint"));

    propsWrap.replaceChildren(frag);
  };

  const formatMetaBadge = (id) => {
    const parts = [];
    if (workingStretch[id] === true) parts.push("↔");
    if (Number.isFinite(Number(workingWidths[id])) && Number(workingWidths[id]) >= 12) {
      parts.push(`${Math.round(Number(workingWidths[id]))}px`);
    }
    return parts.join(" ");
  };

  const updateMetaBadge = (id) => {
    const meta = listWrap.querySelector(`.dg-col-order-item[data-col-id="${CSS.escape(id)}"] .dg-col-order-item__meta`);
    if (meta) meta.textContent = formatMetaBadge(id);
  };

  const renderList = () => {
    const q = searchVal.trim().toLocaleLowerCase("ru-RU");
    const shown = q
      ? working.filter((it) => {
        const displayName = workingLabels[it.id] || it.name;
        return displayName.toLocaleLowerCase("ru-RU").includes(q) || it.name.toLocaleLowerCase("ru-RU").includes(q);
      })
      : working;
    const frag = document.createDocumentFragment();
    for (const it of shown) {
      const defaultName = defaultNameById.get(it.id) || it.name;
      const isCond = Boolean(it.conditionallyHidden);
      const isTempOn = isCond && tempVisibleSet.has(it.id);
      const row = node(
        "div",
        undefined,
        `dg-col-order-item${it.id === selectedId ? " is-selected" : ""}${isCond ? " is-conditional" : ""}${isTempOn ? " is-temp-visible" : ""}`,
      );
      row.dataset.colId = it.id;
      if (isCond && it.hiddenReason) row.title = it.hiddenReason;
      row.onclick = (e) => {
        if (e.target.tagName === "INPUT") return;
        selectedId = it.id;
        renderList();
        renderProps();
      };
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = !hiddenSet.has(it.id);
      chk.setAttribute("aria-label", `Показывать колонку ${defaultName}`);
      chk.onchange = () => {
        selectedId = it.id;
        if (chk.checked) {
          hiddenSet.delete(it.id);
          setHint("");
        } else {
          const visibleAfter = working.filter((col) => col.id !== it.id && !hiddenSet.has(col.id)).length;
          if (visibleAfter < 1) {
            chk.checked = true;
            setHint("Должна остаться хотя бы одна видимая колонка.", true);
            renderList();
            renderProps();
            return;
          }
          hiddenSet.add(it.id);
          tempVisibleSet.delete(it.id);
          syncTempAllCheckbox();
          setHint("");
        }
        renderList();
        renderProps();
        emitPreview();
      };
      const condBadge = isCond
        ? node("span", isTempOn ? "показ." : "скрыт", `dg-col-order-item__cond${isTempOn ? " is-active" : ""}`)
        : null;
      if (condBadge && it.hiddenReason) condBadge.title = it.hiddenReason;
      row.append(
        chk,
        node("span", workingLabels[it.id] || defaultName, "dg-col-order-item__name"),
        ...(condBadge ? [condBadge] : []),
        node("span", formatMetaBadge(it.id), "dg-col-order-item__meta"),
      );
      frag.append(row);
    }
    listWrap.replaceChildren(frag);
    const idx = working.findIndex(it => it.id === selectedId);
    upBtn.disabled = Boolean(q) || idx <= 0;
    downBtn.disabled = Boolean(q) || idx < 0 || idx >= working.length - 1;
  };

  const moveSelected = (delta) => {
    const idx = working.findIndex(it => it.id === selectedId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= working.length) return;
    const tmp = working[idx];
    working[idx] = working[target];
    working[target] = tmp;
    renderList();
    emitPreview();
  };
  upBtn.onclick = () => moveSelected(-1);
  downBtn.onclick = () => moveSelected(1);
  sortAscBtn.onclick = () => {
    working.sort((a, b) => (workingLabels[a.id] || a.name).localeCompare(workingLabels[b.id] || b.name, "ru"));
    renderList();
    emitPreview();
  };
  sortDescBtn.onclick = () => {
    working.sort((a, b) => (workingLabels[b.id] || b.name).localeCompare(workingLabels[a.id] || a.name, "ru"));
    renderList();
    emitPreview();
  };

  const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-col-order-footer");
  const resetBtn = node("button", "По умолчанию", "dg-btn dg-btn--ghost");
  resetBtn.type = "button";
  resetBtn.onclick = () => {
    const globalDef = formKey ? getCachedGlobalFormLayout(formKey) : null;
    const isAdmin = canSaveGlobalFormLayout();
    const baseItems = normalizedDefaults.map(it => ({ ...it }));
    if (!isAdmin && globalDef?.order?.length) {
      const byId = new Map(baseItems.map((it) => [it.id, it]));
      working = [];
      for (const id of globalDef.order) {
        if (byId.has(id)) { working.push(byId.get(id)); byId.delete(id); }
      }
      for (const it of baseItems) if (byId.has(it.id)) working.push(it);
      hiddenSet.clear();
      for (const id of globalDef.hidden || []) hiddenSet.add(id);
      workingWidths = { ...(globalDef.widths || {}) };
      workingLabels = { ...(globalDef.labels || {}) };
      workingStretch = { ...(globalDef.stretch || {}) };
    } else {
      working = baseItems;
      hiddenSet.clear();
      for (const id of defaultHiddenIds) hiddenSet.add(id);
      workingWidths = {};
      workingLabels = {};
      workingStretch = {};
    }
    selectedId = working[0]?.id || "";
    setHint("");
    renderList();
    renderProps();
    emitPreview();
  };

  let committed = false;
  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      finish(true);
    }
  };
  const finish = (wasCancelled = false) => {
    activeStretchCtrl?.destroy?.();
    activeStretchCtrl = null;
    tempVisibleSet.clear();
    document.removeEventListener("keydown", onKeyDown);
    if (wasCancelled && !committed) onCancel?.();
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  const showAdminGlobal = Boolean(formKey) && canSaveGlobalFormLayout();

  let saveAllBtn = null;
  if (showAdminGlobal) {
    saveAllBtn = node("button", "Для всех (по умолчанию)", "dg-btn dg-btn--outline");
    saveAllBtn.type = "button";
    saveAllBtn.title = "Сохранить этот порядок, видимость, заголовки, ширину и растяжение для ПК-версии по умолчанию для всех пользователей (мобильная версия не затрагивается)";
    saveAllBtn.onclick = async () => {
      const next = buildPayload({ includeTempVisible: false });
      saveAllBtn.disabled = true;
      okBtn.disabled = true;
      setHint("Сохраняем настройки по умолчанию для всех пользователей…");
      try {
        await saveGlobalFormLayout(formKey, next);
        committed = true;
        if (typeof onSaveForAll === "function") onSaveForAll(next);
        else onApply?.(next, { scope: "all" });
        finish(false);
      } catch (err) {
        saveAllBtn.disabled = false;
        okBtn.disabled = false;
        setHint(err?.message || "Не удалось сохранить настройки для всех.", true);
      }
    };
  }

  const okBtn = node("button", showAdminGlobal ? "Сохранить для себя" : "ОК", "dg-btn dg-btn--primary");
  okBtn.type = "button";
  okBtn.onclick = () => {
    committed = true;
    onApply?.(buildPayload({ includeTempVisible: false }), { scope: "self" });
    finish(false);
  };

  closeBtn.onclick = () => finish(true);
  cancelBtn.onclick = () => finish(true);
  document.addEventListener("keydown", onKeyDown);

  actions.append(resetBtn, ...(saveAllBtn ? [saveAllBtn] : []), cancelBtn, okBtn);
  dialog.append(head, tools, hintEl, tempBar, splitBody, actions);
  document.body.append(dialog);
  renderList();
  renderProps();
  // Non-modal floating dialog positioned on screen so user can move it freely and see/scroll the table live!
  dialog.show();
  const rect = dialog.getBoundingClientRect();
  dialog.style.margin = "0";
  dialog.style.left = `${Math.max(16, Math.round((window.innerWidth - rect.width) / 2))}px`;
  dialog.style.top = `${Math.max(48, Math.round((window.innerHeight - rect.height) / 2))}px`;
}

/** Unified top-right close button ("×") mandatory on every open form/document. */
export function createFormCloseButton({
  id = "",
  title = "Закрыть форму",
  ariaLabel = "Закрыть форму",
  className = "",
  onClick,
} = {}) {
  const btn = node("button", undefined, `dg-btn dg-btn--ghost dg-btn--icon-only dg-form-close-btn${className ? ` ${className}` : ""}`);
  btn.type = "button";
  if (id) btn.id = id;
  btn.title = title;
  btn.setAttribute("aria-label", ariaLabel);
  btn.append(svgIcon(ICONS.close, "dg-btn__icon"));
  if (typeof onClick === "function") btn.addEventListener("click", onClick);
  return btn;
}

/** Icon-only refresh button (kept for modal footers; toolbars use createMoreMenuButton). */
export function createRefreshIconButton({
  id = "",
  title = "Обновить список из 1С",
  ariaLabel = "Обновить список",
  className = "",
  onClick,
} = {}) {
  const btn = node("button", undefined, `dg-btn dg-btn--ghost dg-btn--icon-only${className ? ` ${className}` : ""}`);
  btn.type = "button";
  if (id) btn.id = id;
  btn.title = title;
  btn.setAttribute("aria-label", ariaLabel);
  btn.append(svgIcon(ICONS.refresh, "dg-btn__icon"));
  if (typeof onClick === "function") btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Builds a unified "Пометить на удаление" / "Снять пометку на удаление" entry
 * for createMoreMenuButton(...) in every open PC document and reference card form.
 */
export function createMoreMenuDeletionItem({
  deletionMark = false,
  disabled = false,
  onClick,
} = {}) {
  const isDeleted = Boolean(deletionMark);
  return {
    label: isDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
    icon: ICONS.trash,
    danger: !isDeleted,
    disabled: Boolean(disabled),
    onClick,
  };
}

/**
 * Unified 1C "Ещё ▾" dropdown menu button for UI Kit toolbars.
 * Always includes "Обновить" (when onRefresh is provided) instead of a standalone
 * refresh icon button hanging to the right of search.
 */
export function createMoreMenuButton({
  id = "",
  label = "Ещё",
  title = "Ещё команды",
  ariaLabel = "Ещё",
  className = "",
  refreshLabel = "Обновить",
  onRefresh,
  items = [],
} = {}) {
  const wrap = node("div", undefined, `dg-dropdown dg-more-menu${className ? ` ${className}` : ""}`);
  const btn = node("button", undefined, "dg-btn dg-btn--outline dg-more-menu__btn");
  btn.type = "button";
  if (id) btn.id = id;
  btn.title = title;
  btn.setAttribute("aria-label", ariaLabel);
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  btn.append(
    node("span", label, "dg-more-menu__label"),
    svgIcon(ICONS.chevronDown, "dg-btn__icon dg-more-menu__arrow"),
  );

  const menu = node("div", undefined, "dg-dropdown__menu dg-more-menu__list");
  menu.setAttribute("role", "menu");
  menu.hidden = true;

  let refreshDisabled = false;
  let refreshHandler = typeof onRefresh === "function" ? onRefresh : null;

  const closeMenu = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };

  const resolveAllItems = () => {
    const resolvedItems = typeof items === "function" ? items() : items;
    const allItems = [];
    if (refreshHandler) {
      allItems.push({
        label: refreshLabel,
        icon: ICONS.refresh,
        disabled: refreshDisabled,
        onClick: refreshHandler,
      });
    }
    if (Array.isArray(resolvedItems) && resolvedItems.length) {
      const actionable = resolvedItems.filter((e) => e && !e.divider);
      if (actionable.length) {
        if (allItems.length && !resolvedItems[0]?.divider) {
          allItems.push({ divider: true });
        }
        allItems.push(...resolvedItems);
      }
    }
    return allItems;
  };

  const buildMenuItems = () => {
    const allItems = resolveAllItems();
    const frag = document.createDocumentFragment();
    let actionableCount = 0;
    for (const entry of allItems) {
      if (!entry) continue;
      if (entry.divider) {
        frag.append(node("div", undefined, "dg-more-menu__divider"));
        continue;
      }
      actionableCount += 1;
      const itemCls = `dg-dropdown__item dg-more-menu__item${entry.danger ? " is-danger" : ""}`;
      const itemBtn = node("button", undefined, itemCls);
      itemBtn.type = "button";
      itemBtn.setAttribute("role", "menuitem");
      if (entry.disabled) itemBtn.disabled = true;
      if (entry.icon) itemBtn.append(svgIcon(entry.icon, "dg-icon"));
      itemBtn.append(node("span", entry.label || ""));
      itemBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeMenu();
        entry.onClick?.(e);
      });
      frag.append(itemBtn);
    }
    menu.replaceChildren(frag);
    return actionableCount;
  };

  const syncVisibility = () => {
    const hasAny = resolveAllItems().some((e) => e && !e.divider);
    wrap.hidden = !hasAny;
    if (!hasAny) closeMenu();
    return hasAny;
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!menu.hidden) {
      closeMenu();
      return;
    }
    const count = buildMenuItems();
    if (count === 0) {
      closeMenu();
      return;
    }
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
  });

  document.addEventListener("pointerdown", (e) => {
    if (!menu.hidden && !wrap.contains(e.target)) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      e.preventDefault();
      closeMenu();
      btn.focus({ preventScroll: true });
    }
  });

  wrap.append(btn, menu);
  wrap.trigger = btn;
  wrap.menu = menu;
  wrap.close = closeMenu;
  wrap.syncVisibility = syncVisibility;
  wrap.setRefreshDisabled = (disabled) => {
    refreshDisabled = Boolean(disabled);
  };
  wrap.setOnRefresh = (fn) => {
    refreshHandler = typeof fn === "function" ? fn : null;
    if (typeof items !== "function") syncVisibility();
  };
  if (typeof items !== "function") syncVisibility();
  return wrap;
}

/**
 * Unified action button for document table toolbars (Добавить, Изменить, Заполнить, etc.).
 * Guarantees identical height (30px), icon size (14px), and visual style across all UI Kit tables.
 */
export function createTableActionButton({
  label = "",
  icon = null,
  trailingIcon = null,
  variant = "outline",
  iconOnly = false,
  title = "",
  ariaLabel = "",
  className = "",
  disabled = false,
  onClick,
} = {}) {
  const variantClass = variant === "primary"
    ? "dg-btn--primary"
    : variant === "ghost"
      ? "dg-btn--ghost"
      : "dg-btn--outline";
  const cls = [
    "dg-btn",
    variantClass,
    iconOnly ? "dg-btn--icon-only" : "",
    className,
  ].filter(Boolean).join(" ");
  const btn = node("button", undefined, cls);
  btn.type = "button";
  btn.disabled = Boolean(disabled);
  if (title) btn.title = title;
  if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
  if (icon) btn.append(svgIcon(icon, "dg-btn__icon"));
  if (label && !iconOnly) btn.append(node("span", label, "dg-btn__label"));
  if (trailingIcon) btn.append(svgIcon(trailingIcon, "dg-icon dg-icon--xs"));
  if (typeof onClick === "function") btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Unified paired Copy / Paste buttons for document table toolbars (placed on the left side of the table).
 * Shares identical 30x30 button sizing, icons, border-radius grouping, and count badge across all documents.
 */
export function createClipboardButtons({
  copyTitle = "Копировать выделенные строки (F9)",
  pasteTitle = "Вставить строки из буфера обмена",
  copyAriaLabel = "Копировать строки",
  pasteAriaLabel = "Вставить строки",
  onCopy,
  onPaste,
} = {}) {
  const group = node("div", undefined, "dg-btn-group dg-clip-group");

  const copyBtn = createTableActionButton({
    icon: ICONS.copy,
    variant: "outline",
    iconOnly: true,
    title: copyTitle,
    ariaLabel: copyAriaLabel,
    className: "dg-clip-btn",
    onClick: onCopy,
  });

  const pasteBtn = createTableActionButton({
    icon: ICONS.paste,
    variant: "outline",
    iconOnly: true,
    title: pasteTitle,
    ariaLabel: pasteAriaLabel,
    className: "dg-clip-btn",
    onClick: onPaste,
  });
  const pasteBadge = node("span", "", "dg-clip-badge");
  pasteBadge.hidden = true;
  pasteBtn.append(pasteBadge);

  group.append(copyBtn, pasteBtn);

  return {
    el: group,
    copyBtn,
    pasteBtn,
    pasteBadge,
    setCopyActive(active, title) {
      copyBtn.classList.toggle("is-active", Boolean(active));
      if (title) copyBtn.title = title;
    },
    setPasteState({ count = 0, disabled = false, title = "" } = {}) {
      const n = Number(count) || 0;
      pasteBtn.disabled = Boolean(disabled);
      pasteBtn.classList.toggle("is-active", !disabled && n > 0);
      pasteBadge.textContent = n > 0 ? String(n) : "";
      pasteBadge.hidden = n <= 0;
      if (title) pasteBtn.title = title;
    },
  };
}

/**
 * Unified document table section folder tabs (.dg-tabs > .dg-tab[aria-pressed="true"]),
 * matching Receipts ("Товары (N) 144,00 ₽"). Placed directly above createTableToolbar()
 * inside a .dg-doc-section container — NEVER put row count badges inside the button toolbar.
 */
export function createTableSectionTabs(tabDefs = []) {
  const nav = node("nav", undefined, "dg-tabs");
  const map = new Map();
  for (const def of tabDefs) {
    const id = def.id || def.label || String(map.size);
    const btn = node("button", undefined, "dg-tab");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(def.active !== false));
    const iconEl = svgIcon(def.icon || BOX_ICON_PATHS, "dg-tab__icon");
    const labelEl = node("span", def.label || "");
    const sumEl = node("span", def.sumText || "", "dg-tab__sum");
    sumEl.hidden = !def.sumText;
    btn.append(iconEl, labelEl, sumEl);
    if (typeof def.onClick === "function") btn.addEventListener("click", def.onClick);
    nav.append(btn);
    map.set(id, {
      btn,
      labelEl,
      sumEl,
      setLabel(text) {
        labelEl.textContent = text || "";
      },
      setSum(text) {
        sumEl.textContent = text || "";
        sumEl.hidden = !text;
      },
      setActive(active) {
        btn.setAttribute("aria-pressed", String(Boolean(active)));
      },
    });
  }
  return { el: nav, tabs: map };
}

/**
 * Unified document table command bar (.dg-panel-toolbar):
 * - Left (.dg-panel-toolbar__left): ALL table action buttons (Добавить, Изменить, Копировать/Вставить, Заполнить, Фильтр, etc.)
 * - Right (.dg-panel-toolbar__right): table search + icon-only refresh / column settings.
 */
export function createTableToolbar({ left = [], right = [], className = "" } = {}) {
  const bar = node("div", undefined, `dg-panel-toolbar${className ? ` ${className}` : ""}`);
  const leftGroup = node("div", undefined, "dg-panel-toolbar__left");
  const rightGroup = node("div", undefined, "dg-panel-toolbar__right");
  if (left.length) leftGroup.append(...left);
  if (right.length) rightGroup.append(...right);
  bar.append(leftGroup, rightGroup);
  return { el: bar, left: leftGroup, right: rightGroup };
}

/**
 * Unified 1C Group Row Modification Bar (".dg-batch-bar") — shown below table toolbar
 * when the interactive "Изменить" toggle button is active.
 * Contains: toggle-all checkboxes button, "Что сделать:" UI Kit select, parameter slot,
 * "Выполнить" (primary) and "Отмена" (outline).
 */
export function createBatchModifyBar({
  actions = [],
  initialAction = "",
  allChecked = false,
  renderParam,
  onActionChange,
  onToggleAll,
  onExecute,
  onCancel,
  className = "",
} = {}) {
  const bar = node("div", undefined, `dg-batch-bar${className ? ` ${className}` : ""}`);
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Групповое изменение строк");

  let isAllChecked = Boolean(allChecked);
  const toggleAllBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--icon-only dg-batch-bar__toggle-all");
  toggleAllBtn.type = "button";
  toggleAllBtn.dataset.dgBatchToggleAll = "true";
  const syncToggleAllIcon = () => {
    toggleAllBtn.title = isAllChecked ? "Снять выделение со всех строк" : "Выделить все строки";
    toggleAllBtn.setAttribute("aria-label", toggleAllBtn.title);
    toggleAllBtn.replaceChildren(svgIcon(isAllChecked ? ICONS.uncheckAll : ICONS.checkAll, "dg-btn__icon"));
  };
  syncToggleAllIcon();
  toggleAllBtn.addEventListener("click", () => {
    isAllChecked = !isAllChecked;
    syncToggleAllIcon();
    onToggleAll?.(isAllChecked);
  });

  let activeAction = initialAction || actions[0]?.value || "";
  const actionLabel = node("span", "Что сделать:", "dg-batch-bar__label");
  const actionSelect = createUiKitSelect({
    ariaLabel: "Что сделать",
    options: actions,
    value: activeAction,
    onChange: (nextVal) => {
      activeAction = nextVal;
      paintParam();
      onActionChange?.(activeAction);
    },
  });
  actionSelect.el.classList.add("dg-batch-bar__action-select");

  const paramHost = node("div", undefined, "dg-batch-bar__param");

  const execBtn = node("button", "Выполнить", "dg-btn dg-btn--primary dg-batch-bar__exec");
  execBtn.type = "button";
  execBtn.dataset.dgBatchExecute = "true";
  let busyState = false;
  let canExecState = false;
  const syncExecBtn = () => {
    execBtn.disabled = busyState || !canExecState;
  };
  execBtn.addEventListener("click", () => {
    if (execBtn.disabled) return;
    onExecute?.(activeAction);
  });

  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline dg-batch-bar__cancel");
  cancelBtn.type = "button";
  cancelBtn.dataset.dgBatchCancel = "true";
  cancelBtn.addEventListener("click", () => onCancel?.());

  const feedbackEl = node("span", "", "dg-batch-bar__feedback");
  feedbackEl.hidden = true;

  const setCanExecute = (can) => {
    canExecState = Boolean(can);
    syncExecBtn();
  };
  const setBusy = (busy, label = "Выполнить") => {
    busyState = Boolean(busy);
    execBtn.textContent = busyState ? (label || "Выполняем…") : "Выполнить";
    syncExecBtn();
  };
  const setFeedback = (text, isError = false) => {
    feedbackEl.textContent = text || "";
    feedbackEl.classList.toggle("is-error", Boolean(isError));
    feedbackEl.hidden = !text;
  };

  const paintParam = () => {
    paramHost.replaceChildren();
    setFeedback("");
    if (typeof renderParam === "function") {
      const content = renderParam(activeAction, { setCanExecute, setBusy, setFeedback });
      if (content) paramHost.append(content);
    }
  };
  paintParam();

  bar.append(toggleAllBtn, actionLabel, actionSelect.el, paramHost, execBtn, cancelBtn, feedbackEl);

  return {
    el: bar,
    execBtn,
    cancelBtn,
    getAction: () => activeAction,
    setCanExecute,
    setBusy,
    setFeedback,
    setAllChecked(checked) {
      isAllChecked = Boolean(checked);
      syncToggleAllIcon();
    },
    destroy() {
      actionSelect.destroy?.();
    },
  };
}

/**
 * Unified searchable autocomplete combobox (input + floating dropdown suggestions),
 * Unified searchable combobox (UI Kit): combines a styled text input with a
 * floating dropdown list (local filtering or async remote search), optional
 * clear button, chevron indicator, metadata line (e.g. synonyms), and optional
 * footer action (e.g. "+ Создать бренд" in the same style as repair-order pickers).
 */
export function createSearchableCombobox({
  id = "",
  placeholder = "Начните ввод или выберите…",
  ariaLabel = "Выбор значения",
  emptyText = "Ничего не найдено",
  emptyOptionLabel = "",
  initialValue = "",
  initialLabel = "",
  value,
  displayValue,
  loadOptions,
  remoteSearch,
  debounceMs = 200,
  options = [],
  allowClear = false,
  showChevron = true,
  maxLength = 120,
  className = "",
  inputClassName = "",
  renderFooter = null,
  onSelect,
  onClear,
  onInputText,
} = {}) {
  const initVal = value !== undefined ? value : initialValue;
  const initLbl = displayValue !== undefined ? displayValue : initialLabel;
  const wrap = node("div", undefined, `dg-uiselect dg-combo${className ? ` ${className}` : ""}`);
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  if (id) input.id = id;
  if (maxLength) input.maxLength = maxLength;
  input.className = `dg-input dg-combo__input${inputClassName ? ` ${inputClassName}` : ""}`;
  input.placeholder = placeholder;
  input.setAttribute("aria-label", ariaLabel);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.value = initLbl || "";

  let clearBtn = null;
  if (allowClear) {
    clearBtn = node("button", undefined, "dg-combo__clear");
    clearBtn.type = "button";
    clearBtn.title = "Очистить";
    clearBtn.setAttribute("aria-label", `Очистить поле «${ariaLabel}»`);
    clearBtn.append(svgIcon(ICONS.close, "dg-combo__icon"));
    clearBtn.hidden = !input.value.trim();
  }

  let chevronBtn = null;
  if (showChevron) {
    chevronBtn = node("button", undefined, "dg-combo__chevron");
    chevronBtn.type = "button";
    chevronBtn.tabIndex = -1;
    chevronBtn.setAttribute("aria-hidden", "true");
    chevronBtn.append(svgIcon(ICONS.chevronDown, "dg-combo__icon"));
  }

  const drop = node("div", undefined, "doc-choices dg-dropdown__menu dg-select-menu dg-combo__menu");
  drop.setAttribute("role", "listbox");
  drop.hidden = true;
  wrap.append(input);
  if (clearBtn) wrap.append(clearBtn);
  if (chevronBtn) wrap.append(chevronBtn);
  wrap.classList.toggle("has-clear", Boolean(clearBtn));
  wrap.classList.toggle("has-chevron", Boolean(chevronBtn));

  let selectedId = initVal || "";
  let selectedName = initLbl || "";
  let cachedOptions = Array.isArray(options) ? [...options] : [];
  let loaded = cachedOptions.length > 0;
  let loading = false;
  let loadError = "";
  let activeIndex = -1;
  let currentMatches = [];
  let isTyping = false;
  let destroyed = false;
  let remoteTimer = null;
  let remoteAbort = null;
  let lastRemoteQuery = null;

  const syncClearVisibility = () => {
    if (clearBtn) clearBtn.hidden = !input.value.trim() && !selectedId;
  };

  const getDropHost = () => wrap.closest("dialog[open]") || document.body;

  const closeMenu = () => {
    isTyping = false;
    if (drop.hidden) return;
    drop.hidden = true;
    input.setAttribute("aria-expanded", "false");
    wrap.classList.remove("is-open");
    activeIndex = -1;
    if (drop.parentElement) drop.remove();
  };

  const pickOption = (opt) => {
    isTyping = false;
    selectedId = opt?.id || "";
    selectedName = opt?.name || "";
    input.value = selectedName;
    syncClearVisibility();
    closeMenu();
    onSelect?.(selectedId, selectedName, opt || null);
  };

  const normComboText = (s) => String(s || "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");

  const renderMenu = () => {
    const rawQuery = input.value.trim();
    const q = normComboText(rawQuery);
    const isShowingSelected = Boolean(!isTyping && selectedId && q && normComboText(selectedName) === q);
    const filterOpts = (list) => {
      if (!q || isShowingSelected) return [...list];
      const matched = list.filter((o) => {
        const hay = normComboText(`${o.name || ""} ${o.meta || ""} ${o.synonyms || ""} ${o.searchText || ""}`);
        return hay.includes(q);
      });
      matched.sort((a, b) => {
        const an = normComboText(a.name);
        const bn = normComboText(b.name);
        const aExact = an === q ? 0 : an.startsWith(q) ? 1 : an.includes(q) ? 2 : 3;
        const bExact = bn === q ? 0 : bn.startsWith(q) ? 1 : bn.includes(q) ? 2 : 3;
        return aExact - bExact;
      });
      return matched;
    };
    currentMatches = filterOpts(cachedOptions);
    drop.replaceChildren();
    if (loading) {
      drop.append(node("div", "Загрузка списка…", "dg-select-menu__empty dg-picker-empty"));
    } else if (loadError) {
      drop.append(node("div", loadError, "dg-select-menu__empty dg-picker-empty is-error"));
    } else {
      if (emptyOptionLabel && (!q || isShowingSelected)) {
        const isNone = !selectedId;
        const noneBtn = node(
          "button",
          undefined,
          `btn dg-picker-option dg-ctx-menu__item dg-select-menu__opt dg-combo__opt-none${isNone ? " is-current is-selected" : ""}`,
        );
        noneBtn.type = "button";
        noneBtn.setAttribute("role", "option");
        noneBtn.setAttribute("aria-selected", String(isNone));
        noneBtn.dataset.comboOptionId = "";
        const main = node("span", undefined, "dg-picker-option__main");
        main.append(node("span", emptyOptionLabel, "dg-picker-option__name"));
        noneBtn.append(main);
        if (isNone) noneBtn.append(node("span", "✓", "dg-select-menu__check"));
        noneBtn.onmousedown = (ev) => {
          ev.preventDefault();
          selectedId = "";
          selectedName = "";
          input.value = "";
          syncClearVisibility();
          closeMenu();
          onSelect?.("", "", null);
          onClear?.();
        };
        drop.append(noneBtn);
      }
      if (!currentMatches.length) {
        drop.append(node("div", emptyText, "dg-select-menu__empty dg-picker-empty"));
      } else {
        if (activeIndex >= currentMatches.length) activeIndex = 0;
        const frag = document.createDocumentFragment();
        currentMatches.forEach((opt, idx) => {
          const isSel = Boolean(selectedId && opt.id === selectedId);
          const btn = node(
            "button",
            undefined,
            `btn dg-picker-option dg-ctx-menu__item dg-select-menu__opt${isSel ? " is-current is-selected" : ""}${idx === activeIndex ? " is-active" : ""}`,
          );
          btn.type = "button";
          btn.setAttribute("role", "option");
          btn.setAttribute("aria-selected", String(isSel));
          btn.dataset.comboOptionId = opt.id;
          const main = node("span", undefined, "dg-picker-option__main");
          main.append(node("span", opt.name, "dg-picker-option__name dg-ctx-menu__label"));
          const metaText = opt.meta || "";
          if (metaText) {
            main.append(node("span", metaText, "dg-picker-option__meta"));
          }
          btn.append(main);
          if (isSel) btn.append(node("span", "✓", "dg-select-menu__check"));
          btn.onmousedown = (ev) => {
            ev.preventDefault();
            pickOption(opt);
          };
          frag.append(btn);
        });
        drop.append(frag);
      }
      if (typeof renderFooter === "function") {
        const footerNode = renderFooter(rawQuery, currentMatches, { closeMenu });
        if (footerNode) drop.append(footerNode);
      }
    }
    if (!drop.hidden) {
      positionFloatingDropdown(drop, wrap, {
        minWidth: Math.max(220, Math.round(wrap.getBoundingClientRect().width)),
        maxWidth: Math.max(460, Math.round(wrap.getBoundingClientRect().width)),
        preferredMaxHeight: 280,
      });
    }
  };

  const runRemoteSearch = async (query) => {
    if (destroyed || typeof remoteSearch !== "function") return;
    remoteAbort?.abort();
    const ctrl = new AbortController();
    remoteAbort = ctrl;
    loading = true;
    loadError = "";
    lastRemoteQuery = query;
    if (!drop.hidden) renderMenu();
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
        if (!drop.hidden) renderMenu();
      }
    }
  };

  const openMenu = async ({ forceRemote = false } = {}) => {
    if (destroyed || input.disabled) return;
    const host = getDropHost();
    if (drop.parentElement !== host) host.append(drop);
    drop.hidden = false;
    input.setAttribute("aria-expanded", "true");
    wrap.classList.add("is-open");
    if (typeof remoteSearch === "function") {
      const q = input.value.trim();
      const searchQ = (selectedId && q === selectedName) ? "" : q;
      if (forceRemote || !loaded || lastRemoteQuery !== searchQ) {
        void runRemoteSearch(searchQ);
        return;
      }
      renderMenu();
      return;
    }
    if (!loaded && typeof loadOptions === "function" && !loading) {
      loading = true;
      loadError = "";
      renderMenu();
      try {
        const list = await loadOptions();
        if (!destroyed) {
          cachedOptions = Array.isArray(list) ? list : [];
          loaded = cachedOptions.length > 0;
        }
      } catch (err) {
        if (!destroyed) {
          loaded = false;
          loadError = err?.message || "Не удалось загрузить список";
        }
      } finally {
        loading = false;
        if (!destroyed && !drop.hidden) renderMenu();
      }
      return;
    }
    renderMenu();
  };

  if (clearBtn) {
    clearBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
    clearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectedId = "";
      selectedName = "";
      input.value = "";
      syncClearVisibility();
      onSelect?.("", "", null);
      onClear?.();
      input.focus();
      if (typeof remoteSearch === "function") void openMenu({ forceRemote: true });
      else void openMenu();
    });
  }

  if (chevronBtn) {
    chevronBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
    chevronBtn.addEventListener("click", () => {
      if (!drop.hidden) {
        closeMenu();
      } else {
        input.focus();
        void openMenu();
      }
    });
  }

  input.addEventListener("focus", () => { isTyping = false; void openMenu(); });
  input.addEventListener("click", () => { if (drop.hidden) { isTyping = false; void openMenu(); } });
  input.addEventListener("input", () => {
    isTyping = true;
    const raw = input.value.trim();
    syncClearVisibility();
    onInputText?.(raw);
    if (typeof remoteSearch === "function") {
      if (!raw || raw !== selectedName) {
        selectedId = "";
        selectedName = "";
        onSelect?.("", "", null);
        if (!raw) onClear?.();
      }
      clearTimeout(remoteTimer);
      if (drop.hidden) {
        const host = getDropHost();
        if (drop.parentElement !== host) host.append(drop);
        drop.hidden = false;
        input.setAttribute("aria-expanded", "true");
        wrap.classList.add("is-open");
      }
      remoteTimer = setTimeout(() => void runRemoteSearch(raw), raw ? debounceMs : 0);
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
    activeIndex = 0;
    if (drop.hidden) void openMenu();
    else renderMenu();
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (drop.hidden) { void openMenu(); return; }
      if (currentMatches.length) {
        activeIndex = activeIndex < currentMatches.length - 1 ? activeIndex + 1 : 0;
        renderMenu();
        drop.querySelector(".dg-select-menu__opt.is-active")?.scrollIntoView({ block: "nearest" });
      }
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (currentMatches.length) {
        activeIndex = activeIndex > 0 ? activeIndex - 1 : currentMatches.length - 1;
        renderMenu();
        drop.querySelector(".dg-select-menu__opt.is-active")?.scrollIntoView({ block: "nearest" });
      }
    } else if (ev.key === "Enter") {
      if (!drop.hidden && currentMatches.length) {
        ev.preventDefault();
        const target = currentMatches[activeIndex >= 0 ? activeIndex : 0];
        if (target) pickOption(target);
      }
    } else if (ev.key === "Escape") {
      if (!drop.hidden) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu();
      }
    }
  });
  input.addEventListener("blur", () => {
    setTimeout(() => {
      if (!destroyed && document.activeElement !== input && !drop.contains(document.activeElement)) {
        closeMenu();
      }
    }, 140);
  });

  const onDocPointerDown = (ev) => {
    if (!drop.hidden && !wrap.contains(ev.target) && !drop.contains(ev.target)) {
      closeMenu();
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown, true);

  return {
    el: wrap,
    input,
    dropdown: drop,
    getValue: () => ({ id: selectedId, name: selectedName }),
    getInputValue: () => input.value,
    setValue(id, name = "") {
      selectedId = id || "";
      selectedName = name || "";
      input.value = selectedName;
      syncClearVisibility();
    },
    setOptions(nextOptions = [], nextValue, nextLabel) {
      cachedOptions = Array.isArray(nextOptions) ? [...nextOptions] : [];
      loaded = cachedOptions.length > 0;
      if (nextValue !== undefined) {
        const found = cachedOptions.find((o) => o.id === nextValue);
        selectedId = nextValue || "";
        selectedName = nextLabel !== undefined ? nextLabel : (found?.name || "");
        input.value = selectedName;
        syncClearVisibility();
      }
      if (!drop.hidden) renderMenu();
    },
    setDisabled(disabled) {
      const isDisabled = Boolean(disabled);
      input.disabled = isDisabled;
      if (clearBtn) clearBtn.disabled = isDisabled;
      if (chevronBtn) chevronBtn.disabled = isDisabled;
      if (isDisabled) closeMenu();
    },
    open: () => openMenu(),
    close: closeMenu,
    destroy() {
      destroyed = true;
      clearTimeout(remoteTimer);
      remoteAbort?.abort();
      closeMenu();
      document.removeEventListener("pointerdown", onDocPointerDown, true);
    },
  };
}

/** Unified right-aligned search control for UI Kit toolbars. */
export function createToolbarSearch({
  id = "",
  formId = "",
  placeholder = "Поиск…",
  ariaLabel = "Поиск",
  maxLength = 100,
  asForm = false,
  className = "",
  onInput,
  onClear,
  onSubmit,
} = {}) {
  const wrap = node(asForm ? "form" : "div", undefined, `dg-search${className ? ` ${className}` : ""}`);
  if (asForm) {
    if (formId) wrap.id = formId;
    wrap.setAttribute("role", "search");
    wrap.addEventListener("submit", (e) => {
      e.preventDefault();
      onSubmit?.(inputEl.value);
    });
  }
  const icon = svgIcon(ICONS.search, "dg-search__icon");
  const inputEl = node("input", undefined, "dg-search__input");
  if (id) inputEl.id = id;
  inputEl.type = "search";
  inputEl.maxLength = maxLength;
  inputEl.autocomplete = "off";
  inputEl.placeholder = placeholder;
  inputEl.setAttribute("aria-label", ariaLabel);

  const clearBtn = node("button", "×", "dg-search__clear");
  clearBtn.type = "button";
  clearBtn.hidden = true;
  clearBtn.setAttribute("aria-label", "Очистить поиск");

  inputEl.addEventListener("input", () => {
    clearBtn.hidden = !inputEl.value;
    onInput?.(inputEl.value);
  });
  clearBtn.addEventListener("click", () => {
    inputEl.value = "";
    clearBtn.hidden = true;
    if (typeof onClear === "function") onClear();
    else onInput?.("");
    inputEl.focus();
  });

  wrap.append(icon, inputEl, clearBtn);
  return {
    el: wrap,
    input: inputEl,
    clearBtn,
    setValue(v) {
      const next = v == null ? "" : String(v);
      inputEl.value = next;
      clearBtn.hidden = !next;
    },
  };
}

/**
 * Unified collapsible & draggable right-side filter rail (like Garage in Pricing).
 * - Drag left edge right past threshold -> collapses rail.
 * - Right-click (or left-click / drag left) on collapsed filter handle -> reopens rail.
 * - Never requires a separate "Фильтры" button in the top toolbar.
 */
export function createCollapsibleFilterRail({
  storageKey = "",
  defaultWidth = 280,
  minWidth = 180,
  maxWidth = 420,
  defaultOpen = true,
  ariaLabel = "Фильтры",
  toggleTitle = "Открыть фильтры (ПКМ или клик)",
  railClassName = "",
} = {}) {
  const collapsedKey = storageKey ? `${storageKey}.collapsed` : "";
  const widthKey = storageKey ? `${storageKey}.width` : "";

  let open = defaultOpen;
  if (collapsedKey) {
    try {
      const saved = localStorage.getItem(collapsedKey);
      if (saved === "1" || saved === "0") open = saved === "0";
    } catch { /* ignore */ }
  }

  let width = defaultWidth;
  if (widthKey) {
    try {
      const savedW = Number(localStorage.getItem(widthKey));
      if (Number.isFinite(savedW) && savedW >= minWidth && savedW <= maxWidth) width = savedW;
    } catch { /* ignore */ }
  }

  const wrap = node("div", undefined, "dg-rail-control");
  const toggleBtn = node("button", undefined, "dg-rail-toggle");
  toggleBtn.type = "button";
  toggleBtn.setAttribute("aria-label", `Открыть ${ariaLabel.toLowerCase()}`);
  toggleBtn.title = toggleTitle;
  const badge = node("span", "", "dg-rail-toggle__badge");
  badge.hidden = true;
  toggleBtn.append(svgIcon(ICONS.filter, "dg-rail-toggle__icon"), badge);

  const resizeHandle = node("div", undefined, "dg-rail__resize");
  resizeHandle.setAttribute("role", "separator");
  resizeHandle.setAttribute("aria-orientation", "vertical");
  resizeHandle.setAttribute("aria-label", "Изменить ширину панели фильтров (сдвиньте вправо, чтобы скрыть)");
  resizeHandle.title = "Потяните для изменения ширины · сдвиньте вправо, чтобы скрыть · двойной клик — сбросить";
  resizeHandle.tabIndex = 0;

  const rail = node("aside", undefined, `dg-rail${railClassName ? ` ${railClassName}` : ""}`);
  rail.setAttribute("aria-label", ariaLabel);

  const applyWidth = (val, persist = true) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    width = Math.min(maxWidth, Math.max(minWidth, Math.round(num / 10) * 10));
    rail.style.setProperty("--dg-rail-width", `${width}px`);
    if (persist && widthKey) {
      try { localStorage.setItem(widthKey, String(width)); } catch { /* ignore */ }
    }
  };

  const setOpen = (nextOpen, persist = true) => {
    open = Boolean(nextOpen);
    rail.hidden = !open;
    resizeHandle.hidden = !open;
    wrap.dataset.railOpen = open ? "true" : "false";
    toggleBtn.setAttribute("aria-expanded", String(open));
    if (persist && collapsedKey) {
      try { localStorage.setItem(collapsedKey, open ? "0" : "1"); } catch { /* ignore */ }
    }
  };

  applyWidth(width, false);
  setOpen(open, false);

  // Open on right-click (ПКМ) AND left-click on collapsed filter handle
  toggleBtn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    setOpen(true);
  });
  let dragOpenStart = null;
  let suppressToggleClick = false;
  toggleBtn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragOpenStart = { pointerId: e.pointerId, startX: e.clientX };
    try { toggleBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  toggleBtn.addEventListener("pointermove", (e) => {
    if (!dragOpenStart || e.pointerId !== dragOpenStart.pointerId) return;
    if (dragOpenStart.startX - e.clientX >= 14) {
      dragOpenStart = null;
      suppressToggleClick = true;
      try { toggleBtn.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      setOpen(true);
    }
  });
  const endDragOpen = (e) => {
    if (dragOpenStart && e.pointerId === dragOpenStart.pointerId) dragOpenStart = null;
  };
  toggleBtn.addEventListener("pointerup", endDragOpen);
  toggleBtn.addEventListener("pointercancel", endDragOpen);
  toggleBtn.addEventListener("lostpointercapture", () => { dragOpenStart = null; });
  toggleBtn.addEventListener("click", () => {
    if (suppressToggleClick) {
      suppressToggleClick = false;
      return;
    }
    setOpen(!open);
  });

  // Resize & drag-right-to-close on left edge of open rail
  let resizeState = null;
  const getCloseThreshold = () => {
    const containerW = wrap.parentElement?.getBoundingClientRect().width || window.innerWidth || 1200;
    return Math.max(96, Math.min(136, containerW * 0.1));
  };
  resizeHandle.addEventListener("contextmenu", (e) => e.preventDefault());
  resizeHandle.addEventListener("dblclick", (e) => {
    e.preventDefault();
    applyWidth(defaultWidth, true);
  });
  resizeHandle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizeState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: rail.getBoundingClientRect().width || width,
    };
    resizeHandle.classList.add("is-active");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    try { resizeHandle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  const stopResize = () => {
    if (!resizeState) return;
    const pid = resizeState.pointerId;
    resizeState = null;
    resizeHandle.classList.remove("is-active");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    try { resizeHandle.releasePointerCapture(pid); } catch { /* ignore */ }
  };
  resizeHandle.addEventListener("pointermove", (e) => {
    if (!resizeState || e.pointerId !== resizeState.pointerId) return;
    const nextW = resizeState.startWidth + (resizeState.startX - e.clientX);
    if (nextW <= getCloseThreshold()) {
      stopResize();
      setOpen(false);
      return;
    }
    applyWidth(nextW, true);
  });
  resizeHandle.addEventListener("pointerup", (e) => {
    if (resizeState && e.pointerId === resizeState.pointerId) stopResize();
  });
  resizeHandle.addEventListener("pointercancel", (e) => {
    if (resizeState && e.pointerId === resizeState.pointerId) stopResize();
  });
  resizeHandle.addEventListener("lostpointercapture", stopResize);
  resizeHandle.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const curW = rail.getBoundingClientRect().width || width;
    if (e.key === "ArrowRight" && curW <= minWidth) {
      setOpen(false);
      toggleBtn.focus({ preventScroll: true });
      return;
    }
    applyWidth(curW + (e.key === "ArrowLeft" ? 10 : -10), true);
  });

  wrap.append(toggleBtn, resizeHandle, rail);
  return {
    el: wrap,
    rail,
    toggleBtn,
    resizeHandle,
    setOpen,
    isOpen: () => open,
    setWidth: (val) => applyWidth(val, true),
    setActiveCount(count) {
      const n = Number(count) || 0;
      badge.textContent = String(n);
      badge.hidden = n <= 0;
      toggleBtn.classList.toggle("has-active-filters", n > 0);
    },
  };
}

// --- Unified Document Presence Warning (informs about concurrent open sessions without blocking) ---
const DOC_LOCK_HEARTBEAT_MS = 15_000;

function generateLockTabId() {
  try {
    if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  } catch { /* fallback below */ }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatLockTime(iso) {
  if (!iso || typeof iso !== "string") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return ` (с ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })})`;
}

function othersSignature(list) {
  if (!Array.isArray(list) || !list.length) return "";
  return list.map((item) => `${item?.userName || ""}|${item?.source || ""}|${item?.sameUser ? 1 : 0}|${item?.editing ? 1 : 0}|${item?.acquiredAt || ""}`).join(";");
}

/**
 * Registers non-blocking presence for an open document across Aggregator and 1C.
 * Never blocks editing; tracks other open sessions (and their `editing` status) live via heartbeat.
 * New unsaved documents (empty documentId) immediately return a no-op session.
 */
export async function acquireDocumentLock({ documentType, documentId, getEditing, onOthersChanged } = {}) {
  const type = String(documentType || "").trim();
  const id = String(documentId || "").trim();
  if (!type || !id) {
    return {
      owned: true,
      lock: null,
      others: [],
      hasOthers: false,
      tabId: "",
      isOwned: () => true,
      getLockInfo: () => null,
      getOthers: () => [],
      setCallbacks: () => {},
      retry: async () => ({ owned: true, lock: null, others: [], hasOthers: false }),
      release: () => {},
    };
  }

  const tabId = generateLockTabId();
  let registered = false;
  let lockInfo = null;
  let others = [];
  let lastOthersSig = "";
  let released = false;
  let heartbeatTimer = null;
  let getEditingFn = typeof getEditing === "function" ? getEditing : null;
  let onOthersChangedFn = typeof onOthersChanged === "function" ? onOthersChanged : null;

  const stopHeartbeat = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const readEditingFlag = () => {
    try {
      return Boolean(getEditingFn?.());
    } catch {
      return false;
    }
  };

  const applyOthers = (nextOthers, notify = true) => {
    const normalized = Array.isArray(nextOthers) ? nextOthers : [];
    const nextSig = othersSignature(normalized);
    others = normalized;
    if (nextSig !== lastOthersSig) {
      lastOthersSig = nextSig;
      if (notify) {
        try {
          onOthersChangedFn?.(others);
        } catch { /* ignore listener errors */ }
      }
    }
  };

  const sendBeaconRelease = () => {
    if (!registered || released) return;
    released = true;
    stopHeartbeat();
    const payload = JSON.stringify({ documentType: type, documentId: id, tabId });
    try {
      if (typeof navigator?.sendBeacon === "function") {
        navigator.sendBeacon("/api/document-locks/release", new Blob([payload], { type: "application/json" }));
        return;
      }
    } catch { /* fallback below */ }
    try {
      void fetch("/api/document-locks/release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    } catch { /* ignore */ }
  };

  const detachUnload = () => {
    window.removeEventListener("pagehide", sendBeaconRelease);
    window.removeEventListener("beforeunload", sendBeaconRelease);
  };

  const doRenew = async (notify = true) => {
    if (released) return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
    try {
      const res = await fetch("/api/document-locks/renew", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentType: type,
          documentId: id,
          tabId,
          reacquireIfFree: true,
          editing: readEditingFlag(),
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
      const data = await res.json().catch(() => null);
      if (!data || released) return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
      registered = true;
      lockInfo = data.lock || lockInfo;
      applyOthers(data.others, notify);
      return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
    } catch {
      return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
    }
  };

  const startHeartbeat = () => {
    stopHeartbeat();
    window.addEventListener("pagehide", sendBeaconRelease);
    window.addEventListener("beforeunload", sendBeaconRelease);
    heartbeatTimer = setInterval(() => {
      if (released) {
        stopHeartbeat();
        return;
      }
      void doRenew(true);
    }, DOC_LOCK_HEARTBEAT_MS);
  };

  const doAcquire = async () => {
    if (released) return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
    try {
      const res = await fetch("/api/document-locks/acquire", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentType: type,
          documentId: id,
          tabId,
          editing: readEditingFlag(),
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        return { owned: true, lock: null, others: [], hasOthers: false };
      }
      const data = await res.json().catch(() => null);
      if (!data) {
        return { owned: true, lock: null, others: [], hasOthers: false };
      }
      if (released) {
        void fetch("/api/document-locks/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentType: type, documentId: id, tabId }),
          keepalive: true,
        }).catch(() => {});
        return { owned: true, lock: null, others: [], hasOthers: false };
      }
      registered = true;
      lockInfo = data.lock || null;
      applyOthers(data.others, false);
      startHeartbeat();
      return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
    } catch {
      return { owned: true, lock: null, others: [], hasOthers: false };
    }
  };

  await doAcquire();

  const session = {
    get owned() { return true; },
    get lock() { return others[0] || lockInfo; },
    get others() { return others; },
    get hasOthers() { return others.length > 0; },
    tabId,
    isOwned: () => true,
    getLockInfo: () => others[0] || lockInfo,
    getOthers: () => others,
    setCallbacks: ({ getEditing: nextGetEditing, onOthersChanged: nextOnOthersChanged } = {}) => {
      if (nextGetEditing !== undefined) getEditingFn = typeof nextGetEditing === "function" ? nextGetEditing : null;
      if (nextOnOthersChanged !== undefined) onOthersChangedFn = typeof nextOnOthersChanged === "function" ? nextOnOthersChanged : null;
    },
    retry: async () => {
      if (released) return { owned: true, lock: lockInfo, others, hasOthers: others.length > 0 };
      return doRenew(true);
    },
    release: () => {
      if (released) return;
      const wasRegistered = registered;
      released = true;
      registered = false;
      stopHeartbeat();
      detachUnload();
      if (wasRegistered) {
        void fetch("/api/document-locks/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentType: type, documentId: id, tabId }),
          keepalive: true,
        }).catch(() => {});
      }
    },
  };
  return session;
}

/**
 * Renders the standardized non-blocking concurrent-open warning banner (`.dg-doc-lock-banner`).
 * Informs the user who else currently has the document open (in Aggregator or 1C) without locking the form.
 */
export function createDocumentLockBanner({ others, lockInfo, documentLabel = "Документ", onRetry } = {}) {
  const list = Array.isArray(others) && others.length
    ? others
    : (lockInfo ? [lockInfo] : []);
  const anyEditing = list.some((item) => Boolean(item?.editing));
  const allSameUser = list.length > 0 && list.every((item) => Boolean(item?.sameUser));

  const wrap = node("div", undefined, `dg-doc-lock-banner${anyEditing ? " is-editing" : ""}`);
  wrap.setAttribute("role", "status");

  const iconWrap = node("span", undefined, "dg-doc-lock-banner__icon");
  iconWrap.append(svgIcon(ICONS.warn, "dg-doc-lock-banner__svg"));

  const body = node("div", undefined, "dg-doc-lock-banner__body");
  const head = node("div", undefined, "dg-doc-lock-banner__head");
  const titleText = anyEditing
    ? "Документ открыт и редактируется"
    : allSameUser
      ? "Документ уже открыт в другом окне"
      : "Документ открыт у другого сотрудника";
  const pillText = anyEditing ? "Идёт редактирование" : "Внимание";
  head.append(
    node("strong", titleText, "dg-doc-lock-banner__title"),
    node("span", pillText, "dg-doc-lock-banner__pill"),
  );

  let msgText = "";
  if (list.length <= 1) {
    const first = list[0] || {};
    const timeSuffix = formatLockTime(first.acquiredAt);
    const from1C = first.source === "1c";
    const where = from1C ? " в 1С" : "";
    if (first.sameUser) {
      msgText = from1C
        ? `${documentLabel} сейчас также открыт у вас в 1С${timeSuffix}. Будьте внимательны и убедитесь перед тем, как его редактировать.`
        : `Этот документ уже открыт у вас в другой вкладке или на другом устройстве${timeSuffix}. Будьте внимательны и убедитесь перед тем, как его редактировать.`;
    } else if (first.editing) {
      msgText = `${documentLabel} сейчас открыт и редактируется у «${first.userName || "другого сотрудника"}»${where}${timeSuffix}. Будьте внимательны и убедитесь перед редактированием, чтобы не потерять изменения.`;
    } else {
      msgText = `${documentLabel} сейчас открыт у «${first.userName || "другого сотрудника"}»${where}${timeSuffix}. Будьте внимательны и убедитесь перед тем, как его редактировать.`;
    }
  } else {
    const parts = list.map((item) => {
      const name = item?.sameUser ? "вы (другое окно)" : `«${item?.userName || "сотрудник"}»`;
      const meta = [
        item?.source === "1c" ? "в 1С" : "в Агрегаторе",
        item?.editing ? "редактирует" : "",
        item?.acquiredAt ? formatLockTime(item.acquiredAt).replace(/^\s*\(|\)\s*$/g, "") : "",
      ].filter(Boolean).join(", ");
      return `${name} (${meta})`;
    });
    msgText = `${documentLabel} сейчас также открыт у: ${parts.join(", ")}. Будьте внимательны и убедитесь перед тем, как его редактировать.`;
  }

  const desc = node("div", msgText, "dg-doc-lock-banner__text");
  body.append(head, desc);

  wrap.append(iconWrap, body);

  if (typeof onRetry === "function") {
    const actions = node("div", undefined, "dg-doc-lock-banner__actions");
    const retryBtn = node("button", "Проверить снова", "dg-btn dg-doc-lock-banner__retry");
    retryBtn.type = "button";
    retryBtn.onclick = async () => {
      if (retryBtn.disabled) return;
      retryBtn.disabled = true;
      retryBtn.textContent = "Проверка…";
      try {
        await onRetry();
      } finally {
        if (retryBtn.isConnected) {
          retryBtn.disabled = false;
          retryBtn.textContent = "Проверить снова";
        }
      }
    };
    actions.append(retryBtn);
    wrap.append(actions);
  }

  return wrap;
}

/** Kept as compatibility helper; concurrent-open notice is non-blocking so containers stay editable. */
export function applyDocumentLockState(containerEl, hasWarning = false) {
  if (!containerEl) return;
  containerEl.classList.remove("is-doc-locked");
  delete containerEl.dataset.docLocked;
  containerEl.classList.toggle("has-doc-presence-warning", Boolean(hasWarning));
}

/**
 * Semantic header group block for open document forms (.dg-doc-header-group).
 * Document headers must group fields by meaning (e.g. Client, Vehicle/Object, Document & Status)
 * instead of dumping all fields into a single flat horizontal row.
 */
export function createDocHeaderGroup({
  title = "",
  headerRight = null,
  fields = [],
  className = "",
  gridClassName = "",
} = {}) {
  const group = node("section", undefined, `dg-doc-header-group${className ? ` ${className}` : ""}`);
  if (title || headerRight) {
    const head = node("div", undefined, "dg-doc-header-group__head");
    if (title) head.append(node("h3", title, "dg-doc-header-group__title"));
    if (headerRight) {
      const rightWrap = node("div", undefined, "dg-doc-header-group__right");
      rightWrap.append(headerRight);
      head.append(rightWrap);
    }
    group.append(head);
  }
  const grid = node("div", undefined, `dg-doc-header-group__grid${gridClassName ? ` ${gridClassName}` : ""}`);
  for (const fieldEl of fields) {
    if (fieldEl) grid.append(fieldEl);
  }
  group.append(grid);
  return { el: group, grid };
}

/**
 * Positions an inline autocomplete/picker dropdown using fixed viewport coordinates
 * so it is never clipped by overflow:auto / overflow:hidden table containers,
 * even when the document table has only 1-2 rows.
 */
export function positionFloatingDropdown(dropdownEl, anchorEl, {
  minWidth = 360,
  maxWidth = 620,
  preferredMaxHeight = 320,
  gap = 3,
} = {}) {
  if (!dropdownEl || !anchorEl || dropdownEl.hidden) return;
  const rect = anchorEl.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return;
  const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  const margin = 12;
  const availWidth = Math.max(220, vw - margin * 2);
  const anchorWidth = Math.round(rect.width);
  const effectiveMaxWidth = Math.max(maxWidth, anchorWidth);
  const width = Math.min(effectiveMaxWidth, availWidth, Math.max(minWidth, anchorWidth));
  const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
  const spaceBelow = vh - rect.bottom - margin - gap;
  const spaceAbove = rect.top - margin - gap;
  const openUp = spaceBelow < 210 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(140, Math.min(preferredMaxHeight, Math.floor(openUp ? spaceAbove : spaceBelow)));

  dropdownEl.style.position = "fixed";
  dropdownEl.style.left = `${Math.round(left)}px`;
  dropdownEl.style.right = "auto";
  dropdownEl.style.width = `${Math.round(width)}px`;
  dropdownEl.style.minWidth = `${Math.round(width)}px`;
  dropdownEl.style.maxWidth = `${Math.round(availWidth)}px`;
  dropdownEl.style.maxHeight = `${maxHeight}px`;
  dropdownEl.style.zIndex = "1300";
  if (openUp) {
    dropdownEl.style.top = "auto";
    dropdownEl.style.bottom = `${Math.round(vh - rect.top + gap)}px`;
  } else {
    dropdownEl.style.bottom = "auto";
    dropdownEl.style.top = `${Math.round(rect.bottom + gap)}px`;
  }
}

/**
 * Unified UI Kit footer action for any searchable picker dropdown
 * (nomenclature, brands, etc.) so "+ Создать ..." buttons share one look everywhere.
 */
export function createPickerCreateAction({
  title = "+ Создать",
  hint = "",
  variant = "primary",
  dataset = {},
  onClick = null,
} = {}) {
  const wrap = node("div", undefined, "dg-picker-create-footer");
  const variantClass = variant === "secondary"
    ? " dg-picker-create-btn--secondary"
    : variant === "temporary"
      ? " dg-picker-create-btn--temporary"
      : "";
  const btn = node("button", undefined, `dg-picker-create-btn${variantClass}`);
  btn.type = "button";
  for (const [k, v] of Object.entries(dataset)) {
    if (v !== undefined && v !== null) btn.dataset[k] = String(v);
  }
  btn.append(node("span", title, "dg-picker-create-btn__title"));
  if (hint) btn.append(node("span", hint, "dg-picker-create-btn__hint"));
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick?.(event);
  });
  wrap.append(btn);
  return wrap;
}

/**
 * Unified UI Kit footer action for EVERY nomenclature/product picker dropdown:
 * lets users with nomenclature permission create a new product in 1C right from the dropdown
 * (prefilled with the typed query) and automatically selects it back into the picker/row.
 */
export function createPickerCreateProductAction({
  query = "",
  trigger = null,
  apiBase = "/api/nomenclature",
  onBeforeOpen = null,
  onPick = null,
} = {}) {
  const user = window.aggregatorAuthState?.user;
  if (user && !user.isAdmin && !user.permissions?.includes("nomenclature")) {
    return null;
  }
  const trimmed = String(query || "").trim();
  return createPickerCreateAction({
    title: trimmed ? `+ Создать товар «${trimmed}» в 1С` : "+ Создать новый товар в 1С",
    hint: "Откроет карточку создания номенклатуры и подставит в эту строку",
    dataset: { dgPickerCreateProduct: "true" },
    onClick: () => {
      onBeforeOpen?.();
      const toPicked = (p) => ({
        id: p.id,
        name: p.name,
        article: p.article || "",
        brand: p.brand || "",
        price: 0,
        stock: 0,
        unitId: p.unitId || "",
        unitName: p.unitName || "",
      });
      openCreateNomenclatureDialog({
        initialName: trimmed,
        apiBase,
        trigger,
        onCreated: (created) => {
          if (created?.id) onPick?.(toPicked(created));
        },
        onOpenExisting: (existing) => {
          if (existing?.id) onPick?.(toPicked(existing));
        },
      });
    },
  });
}

const stockDetailsLazyCache = new Map();
const stockDetailsInflight = new Map();
const STOCK_DETAILS_CACHE_TTL = 60_000;

async function fetchStockDetailsByProductId(productId) {
  if (!productId) return null;
  const cached = stockDetailsLazyCache.get(productId);
  if (cached && Date.now() - cached.ts < STOCK_DETAILS_CACHE_TTL) return cached.details;
  if (stockDetailsInflight.has(productId)) return stockDetailsInflight.get(productId);
  const promise = (async () => {
    try {
      const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}`, { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      const details = data?.stockDetails
        ?? (Array.isArray(data?.replacements)
          ? {
            original: Number(data.stock) || 0,
            replacements: data.replacements.map((r) => ({
              id: r.id,
              name: r.name,
              article: r.article || "",
              quantity: Number(r.quantity) || 0,
            })),
          }
          : null);
      if (details) stockDetailsLazyCache.set(productId, { ts: Date.now(), details });
      return details;
    } catch {
      return null;
    } finally {
      stockDetailsInflight.delete(productId);
    }
  })();
  stockDetailsInflight.set(productId, promise);
  return promise;
}

/**
 * Unified UI Kit interactive popover for stock replacements ("Остаток -> Замены") in any table.
 * Opens on hover (180 ms debounce) or click (pins until outside click / Esc) and lets the user
 * click any replacement nomenclature to open its Product Card.
 */
export function createStockReplacementsPopover({
  id = "dg-stock-repl-popover",
  resolveCardUrl = null,
  onOpenProduct = null,
  loadDetails = null,
} = {}) {
  const panel = node("section", undefined, "dg-stock-repl-popover");
  panel.id = id;
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", `${id}-title`);

  const header = node("header", undefined, "dg-stock-repl-popover__head");
  const headText = node("div", undefined, "dg-stock-repl-popover__titles");
  const titleEl = node("h3", "Остаток с учётом замен", "dg-stock-repl-popover__title");
  titleEl.id = `${id}-title`;
  titleEl.tabIndex = -1;
  const subEl = node("p", "", "dg-stock-repl-popover__sub");
  headText.append(titleEl, subEl);
  const closeBtn = node("button", "×", "dg-stock-repl-popover__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть расшифровку замен");
  header.append(headText, closeBtn);

  const body = node("div", undefined, "dg-stock-repl-popover__body");
  panel.append(header, body);
  document.body.append(panel);

  let anchor = null;
  let pinned = false;
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let loadSeq = 0;
  let frame = null;

  const clearTimers = () => {
    if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
  };

  const close = (restoreFocus = false) => {
    clearTimers();
    loadSeq += 1;
    pinned = false;
    if (!anchor) return;
    const prev = anchor;
    prev.setAttribute("aria-expanded", "false");
    anchor = null;
    panel.hidden = true;
    body.replaceChildren();
    if (restoreFocus && prev.isConnected) prev.focus({ preventScroll: true });
  };

  const reposition = () => {
    if (!anchor || frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (!anchor || panel.hidden) return;
      const rect = anchor.getBoundingClientRect();
      if (!anchor.isConnected || rect.bottom <= 0 || rect.top >= window.innerHeight) {
        close(false);
        return;
      }
      const { width, height } = panel.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const below = rect.bottom + 8;
      const above = rect.top - height - 8;
      const top = below + height <= vh - 8 ? below : (above >= 8 ? above : Math.max(8, vh - height - 8));
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 8));
      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;
    });
  };

  const defaultOpenProduct = async (line, trigger, cardUrlResolver) => {
    const productId = line?.id || line?.productId;
    if (!productId) return;
    const mod = await import("./product-card.js?v=pcard-redesign-3");
    const url = typeof cardUrlResolver === "function"
      ? cardUrlResolver({ ...line, id: productId })
      : (typeof resolveCardUrl === "function"
        ? resolveCardUrl({ ...line, id: productId })
        : mod.catalogueUrl({ id: productId }));
    if (!url) return;
    await mod.openProductCard({ id: productId, name: line.name || "", article: line.article || "" }, trigger, url);
  };

  const renderDetails = (product, details, cardUrlResolver) => {
    const groups = [];
    const orig = Number(details?.original) || 0;
    if (orig > 0) {
      groups.push(["Оригинал", [{
        id: product?.id || product?.productId || "",
        name: product?.name || "Товар",
        article: product?.article || "",
        quantity: orig,
      }]]);
    }
    const repls = Array.isArray(details?.replacements)
      ? details.replacements.filter((line) => Number(line?.quantity) > 0)
      : [];
    if (repls.length) {
      groups.push(["Замены (аналоги)", repls]);
    } else if (Array.isArray(details?.replacements) && details.replacements.length) {
      groups.push(["Связанные замены", details.replacements]);
    }
    if (!groups.length) {
      body.replaceChildren(node("p", "Нет данных о заменах на складе.", "dg-stock-repl-popover__empty"));
      reposition();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const [headingText, lines] of groups) {
      const sec = node("section", undefined, "dg-stock-repl-popover__group");
      sec.append(node("p", headingText, "dg-stock-repl-popover__group-title"));
      const list = node("ul", undefined, "dg-stock-repl-popover__list");
      for (const line of lines) {
        const li = node("li", undefined, "dg-stock-repl-popover__item");
        const left = node("div", undefined, "dg-stock-repl-popover__item-main");
        const lineId = line?.id || line?.productId || "";
        const canOpen = Boolean(lineId) && (
          typeof onOpenProduct === "function"
          || typeof cardUrlResolver !== "function"
          || Boolean(cardUrlResolver({ ...line, id: lineId }))
        );
        if (canOpen) {
          const linkBtn = node("button", line.name || line.article || "Номенклатура", "dg-stock-repl-popover__link");
          linkBtn.type = "button";
          linkBtn.onclick = (ev) => {
            ev.stopPropagation();
            const returnAnchor = anchor;
            close(false);
            if (typeof onOpenProduct === "function") {
              onOpenProduct({ ...line, id: lineId }, returnAnchor || linkBtn);
            } else {
              void defaultOpenProduct({ ...line, id: lineId }, returnAnchor || linkBtn, cardUrlResolver);
            }
          };
          left.append(linkBtn);
        } else {
          left.append(node("span", line.name || line.article || "Номенклатура", "dg-stock-repl-popover__name"));
        }
        if (line.article) {
          left.append(node("small", line.article, "dg-stock-repl-popover__art"));
        }
        const qtySpan = node("span", qtyFmt.format(Number(line.quantity) || 0), "dg-stock-repl-popover__qty");
        li.append(left, qtySpan);
        list.append(li);
      }
      sec.append(list);
      frag.append(sec);
    }
    body.replaceChildren(frag);
    reposition();
  };

  const openInternal = async (button, product, total, cardUrlResolver, pin) => {
    clearTimers();
    if (button === anchor && !panel.hidden) {
      if (pin && !pinned) {
        pinned = true;
        return;
      }
      if (pin) {
        close(true);
        return;
      }
      return;
    }
    close(false);
    anchor = button;
    pinned = pin;
    const seq = ++loadSeq;
    const tot = Number.isFinite(Number(total)) ? Number(total) : (
      (Number(product?.stockDetails?.original) || 0)
      + (Array.isArray(product?.stockDetails?.replacements)
        ? product.stockDetails.replacements.reduce((s, r) => s + (Number(r.quantity) > 0 ? Number(r.quantity) : 0), 0)
        : 0)
    );
    subEl.textContent = `Всего ${qtyFmt.format(tot)}`;
    panel.hidden = false;
    anchor.setAttribute("aria-expanded", "true");
    if (pin) titleEl.focus({ preventScroll: true });

    const preloaded = product?.stockDetails;
    if (preloaded && Array.isArray(preloaded.replacements) && (preloaded.replacements.length > 0 || (Number(product?.stockRepl) || 0) <= 0)) {
      renderDetails(product, preloaded, cardUrlResolver);
      return;
    }
    const productId = product?.id || product?.productId || "";
    if (!productId) {
      renderDetails(product, preloaded || { original: 0, replacements: [] }, cardUrlResolver);
      return;
    }
    body.replaceChildren(node("p", "Загружаем список замен…", "dg-stock-repl-popover__empty"));
    reposition();
    const loader = typeof loadDetails === "function" ? loadDetails : fetchStockDetailsByProductId;
    const loaded = await loader(productId);
    if (seq !== loadSeq || anchor !== button || panel.hidden) return;
    if (loaded && product && typeof product === "object") product.stockDetails = loaded;
    renderDetails(product, loaded || preloaded || { original: 0, replacements: [] }, cardUrlResolver);
  };

  panel.addEventListener("pointerenter", () => {
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
  });
  panel.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !pinned && anchor) {
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
      hoverCloseTimer = setTimeout(() => {
        hoverCloseTimer = null;
        if (!pinned) close(false);
      }, 220);
    }
  });
  closeBtn.addEventListener("click", (e) => { e.stopPropagation(); close(true); });

  const onDocClick = (event) => {
    if (!anchor || panel.hidden) return;
    if (panel.contains(event.target) || anchor.contains(event.target)) return;
    close(false);
  };
  const onDocKeyDown = (event) => {
    if (anchor && !panel.hidden && event.key === "Escape") {
      event.preventDefault();
      close(true);
    }
  };
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKeyDown);
  window.addEventListener("scroll", reposition, { capture: true, passive: true });
  window.addEventListener("resize", reposition);

  return {
    id,
    el: panel,
    open(button, product, cardUrlResolver) {
      void openInternal(button, product, product?.quantity ?? product?.stock, cardUrlResolver, true);
    },
    openStock(button, product, total, _event, cardUrlResolver) {
      void openInternal(button, product, total, cardUrlResolver, true);
    },
    scheduleHoverStock(button, product, total, cardUrlResolver) {
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      if (anchor === button && !panel.hidden) return;
      if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
      hoverOpenTimer = setTimeout(() => {
        hoverOpenTimer = null;
        if (!button.isConnected) return;
        void openInternal(button, product, total, cardUrlResolver, false);
      }, 180);
    },
    scheduleHoverClose() {
      if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
      if (pinned || !anchor) return;
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
      hoverCloseTimer = setTimeout(() => {
        hoverCloseTimer = null;
        if (!pinned) close(false);
      }, 220);
    },
    close,
    destroy() {
      close(false);
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKeyDown);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      panel.remove();
    },
  };
}

/**
 * Unified interactive trigger button for a replacement stock number ("З") inside any table cell.
 */
export function createStockReplacementTrigger({
  product,
  total,
  replacement,
  popover,
  cardUrl = null,
  className = "dg-stock-repl-trigger",
} = {}) {
  const replText = qtyFmt.format(Number(replacement) || 0);
  const btn = node("button", replText, className);
  btn.type = "button";
  btn.title = `Свободный остаток замен: ${replText} — наведите или нажмите для просмотра`;
  btn.setAttribute("aria-label", `Остаток замен ${replText}. ${product?.name || ""}`);
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  if (popover?.id) btn.setAttribute("aria-controls", popover.id);
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    popover?.openStock?.(btn, product, total, event, cardUrl);
  });
  btn.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") {
      popover?.scheduleHoverStock?.(btn, product, total, cardUrl);
    }
  });
  btn.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") {
      popover?.scheduleHoverClose?.();
    }
  });
  return btn;
}

/**
 * Unified PC list keyboard navigation (1C standard):
 * - ArrowDown / ArrowUp / Home / End: move row selection (scrolling into view)
 * - Enter (and optionally F2): open the currently selected document/card
 * Works whenever the list is active on desktop, even if focus is outside tbody (e.g. after switching tabs),
 * while safely ignoring text inputs, selects, open modals, and open context menus.
 */
export function isPcSelectAllShortcut(event) {
  return Boolean(
    event
    && (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && (event.code === "KeyA" || String(event.key || "").toLowerCase() === "a" || String(event.key || "").toLowerCase() === "ф"),
  );
}

/**
 * Unified 1C PC table Ctrl+A / Cmd+A select-all shortcut:
 * Works on desktop whenever the table is active, intercepts Ctrl+A (including Russian layout Ctrl+Ф)
 * before the browser selects page text, clears any residual text selection, and calls onSelectAll().
 * Safely ignores text inputs, textareas, selects, contenteditable elements, open context/dropdown menus,
 * and blocking modal dialogs (unless allowInsideDialog or isDialogAllowed permits the open dialog).
 */
export function attachPcSelectAllShortcut({
  isActive,
  onSelectAll,
  allowInsideDialog = false,
  isDialogAllowed = null,
} = {}) {
  if (typeof onSelectAll !== "function") return { destroy() {} };
  const onKeyDown = (event) => {
    if (event.defaultPrevented || !isPcSelectAllShortcut(event)) return;
    const isDesktop = document.documentElement.classList.contains("desktop-workspace")
      || (typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1201px)").matches);
    if (!isDesktop) return;
    if (typeof isActive === "function" && !isActive()) return;
    const openDialogs = [...document.querySelectorAll("dialog[open]")];
    if (openDialogs.length > 0 && !allowInsideDialog) {
      const blocked = openDialogs.some((d) => !(typeof isDialogAllowed === "function" && isDialogAllowed(d)));
      if (blocked) return;
    }
    if (document.querySelector(".dg-ctx-menu:not([hidden]), .dg-select-menu:not([hidden])")) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) return;
    const handled = onSelectAll(event);
    if (handled !== false) {
      event.preventDefault();
      try { window.getSelection?.()?.removeAllRanges?.(); } catch { /* ignore */ }
    }
  };
  document.addEventListener("keydown", onKeyDown);
  return {
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
    },
  };
}

export function attachPcListKeyboardNav({
  isActive,
  moveSelection,
  openSelected,
  onDelete = null,
  onSelectAll = null,
  openOnF2 = true,
  allowInsideDialog = false,
} = {}) {
  const onKeyDown = (event) => {
    if (event.defaultPrevented) return;
    if (event.altKey) return;
    const isSelectAll = isPcSelectAllShortcut(event);
    if ((event.ctrlKey || event.metaKey) && !isSelectAll) return;
    const isDesktop = document.documentElement.classList.contains("desktop-workspace")
      || (typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1201px)").matches);
    if (!isDesktop) return;
    if (typeof isActive === "function" && !isActive()) return;
    if (!allowInsideDialog && document.querySelector("dialog[open]")) return;
    if (document.querySelector(".dg-ctx-menu:not([hidden]), .dg-select-menu:not([hidden])")) return;

    const target = event.target;
    if (target instanceof Element) {
      if (target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Enter" && target.closest("button, a") && !target.closest("tbody tr, li[data-customer-id]")) {
        return;
      }
    }

    if (isSelectAll) {
      if (typeof onSelectAll === "function") {
        const handled = onSelectAll(event);
        if (handled !== false) {
          event.preventDefault();
          try { window.getSelection?.()?.removeAllRanges?.(); } catch { /* ignore */ }
        }
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveSelection?.("down", event);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection?.("up", event);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveSelection?.("top", event);
    } else if (event.key === "End") {
      event.preventDefault();
      moveSelection?.("end", event);
    } else if (event.key === "Enter" || (openOnF2 && event.key === "F2")) {
      const handled = openSelected?.(event);
      if (handled !== false) event.preventDefault();
    } else if (event.key === "Delete" && typeof onDelete === "function") {
      const handled = onDelete(event);
      if (handled !== false) event.preventDefault();
    }
  };
  document.addEventListener("keydown", onKeyDown);
  return {
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
    },
  };
}

/**
 * Unified 1C PC table cell inline-edit trigger:
 * - Single click bubbles up to select the row (1C standard; no separate checkboxes needed on PC).
 * - Double click (dblclick) opens inline cell editing, clearing accidental browser text selection.
 */
export function attachPcCellEditTrigger(
  cell,
  onEdit,
  {
    isDisabled = null,
    ignoreSelector = "input, button, a, select, textarea, .doc-picker, .dg-uiselect, .dg-ro-picker, .dg-ed-open-card, .order-performer-combo",
  } = {},
) {
  if (!cell || typeof onEdit !== "function") return () => {};
  const open = (event) => {
    if (typeof isDisabled === "function" && isDisabled()) return;
    if (cell.classList.contains("dg-cell-editing")) return;
    onEdit(event);
  };
  cell._dgOpenCellEdit = open;
  const handler = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (ignoreSelector && event.target instanceof Element && event.target.closest(ignoreSelector)) return;
    event.stopPropagation();
    window.getSelection?.()?.removeAllRanges?.();
    open(event);
  };
  cell.addEventListener("dblclick", handler);
  return () => {
    cell.removeEventListener("dblclick", handler);
    if (cell._dgOpenCellEdit === open) delete cell._dgOpenCellEdit;
  };
}

export function triggerPcCellEdit(cell) {
  if (!cell) return false;
  if (typeof cell._dgOpenCellEdit === "function") {
    cell._dgOpenCellEdit();
    return true;
  }
  cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  return true;
}

/**
 * Unified 1C PC table inline cell stepping:
 * Moves inline editing from currentKey to the next/previous editable cell in the same row
 * (following an optional explicit fieldOrder, e.g. ["name", "performer", "price", "multiplier"],
 * or DOM order of [data-dg-edit-cell] cells). When wrapToNextRow is true, wraps across rows.
 */
export function stepPcRowCellEditor(
  tr,
  currentKey,
  dir = 1,
  {
    fieldOrder = null,
    wrapToNextRow = true,
    skipRowSelector = ".is-removing, .order-inline-subrow, .dg-inline-add-row",
    siblingFilter = null,
  } = {},
) {
  if (!tr || !tr.isConnected) return false;
  const domCells = [...tr.querySelectorAll("[data-dg-edit-cell]")];
  const cellByKey = new Map(domCells.map((c) => [c.dataset.dgEditCell, c]));
  const orderedCells = Array.isArray(fieldOrder) && fieldOrder.length
    ? fieldOrder.map((key) => cellByKey.get(key)).filter(Boolean)
    : domCells;
  const pos = orderedCells.findIndex((c) => c.dataset.dgEditCell === currentKey);
  if (pos >= 0) {
    const next = orderedCells[pos + dir];
    if (next) return triggerPcCellEdit(next);
  } else if (Array.isArray(fieldOrder) && fieldOrder.length) {
    const keyPos = fieldOrder.indexOf(currentKey);
    if (keyPos >= 0) {
      for (let i = keyPos + dir; i >= 0 && i < fieldOrder.length; i += dir) {
        const candidate = cellByKey.get(fieldOrder[i]);
        if (candidate) return triggerPcCellEdit(candidate);
      }
    }
  }
  if (!wrapToNextRow) return false;
  let sibling = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling;
  while (sibling) {
    const skipped = (skipRowSelector && sibling.matches?.(skipRowSelector))
      || (typeof siblingFilter === "function" && !siblingFilter(sibling));
    if (!skipped) {
      const sibDom = [...sibling.querySelectorAll("[data-dg-edit-cell]")];
      const sibMap = new Map(sibDom.map((c) => [c.dataset.dgEditCell, c]));
      const sibOrdered = Array.isArray(fieldOrder) && fieldOrder.length
        ? fieldOrder.map((key) => sibMap.get(key)).filter(Boolean)
        : sibDom;
      if (sibOrdered.length) {
        const target = dir > 0
          ? (sibOrdered.find((c) => c.dataset.dgEditCell !== "name") || sibOrdered[0])
          : sibOrdered[sibOrdered.length - 1];
        return triggerPcCellEdit(target);
      }
    }
    sibling = dir > 0 ? sibling.nextElementSibling : sibling.previousElementSibling;
  }
  return false;
}

/**
 * Returns true if the user currently has a non-empty native text selection inside containerEl
 * (e.g. after dragging mouse across a product name or article to copy it).
 */
export function hasActiveTextSelectionIn(containerEl) {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
  if (containerEl instanceof Node) {
    return containerEl.contains(sel.anchorNode) || containerEl.contains(sel.focusNode);
  }
  return true;
}

/**
 * Unified 1C PC table multi-row mousedown guard:
 * Prevents native browser range text selection on Shift+Click, Ctrl/Cmd+Click,
 * or active selectionMode, while leaving normal mouse drag-selection of text
 * inside cells completely intact.
 */
export function attachPcRowSelectionGuard(
  containerEl,
  {
    isSelectionMode = null,
    ignoreSelector = "input, textarea, select, [contenteditable='true']",
  } = {},
) {
  if (!containerEl || containerEl._dgRowSelectionGuardAttached) return () => {};
  containerEl._dgRowSelectionGuardAttached = true;
  const onMouseDown = (event) => {
    if (event.button !== 0) return;
    if (ignoreSelector && event.target instanceof Element && event.target.closest(ignoreSelector)) return;
    const isMultiGesture = Boolean(
      event.shiftKey
      || event.ctrlKey
      || event.metaKey
      || (typeof isSelectionMode === "function" && isSelectionMode()),
    );
    if (!isMultiGesture) return;
    event.preventDefault();
    const active = document.activeElement;
    if (
      active instanceof HTMLElement
      && active.matches("input, textarea, select")
      && !(event.target instanceof Node && active.contains(event.target))
    ) {
      active.blur();
    }
  };
  containerEl.addEventListener("mousedown", onMouseDown);
  return () => {
    containerEl.removeEventListener("mousedown", onMouseDown);
    delete containerEl._dgRowSelectionGuardAttached;
  };
}

/**
 * Unified 1C PC table row click selection helper:
 * - Click: select single row (sets anchor); preserves targeted text drag-selection
 * - Ctrl/Cmd+Click (or selectionMode): toggle row in multi-selection (sets anchor, clears text selection)
 * - Shift+Click: select contiguous range [anchor..key] (preserves prior selection if Ctrl/Cmd or selectionMode held, clears text selection)
 */
export function applyPcRowSelectionClick(
  event,
  {
    key,
    orderedKeys = [],
    selectedSet,
    anchorKey = null,
    selectionMode = false,
  } = {},
) {
  if (!selectedSet || key === undefined || key === null) {
    return { changed: false, anchorKey };
  }
  const hasCtrl = Boolean(event?.ctrlKey || event?.metaKey);
  const hasShift = Boolean(event?.shiftKey);
  const isToggleMode = Boolean(selectionMode);
  let nextAnchor = anchorKey;

  if (hasShift) {
    event?.preventDefault?.();
    window.getSelection?.()?.removeAllRanges?.();
    if (nextAnchor !== null && nextAnchor !== undefined && orderedKeys.length > 0) {
      const a = orderedKeys.indexOf(nextAnchor);
      const b = orderedKeys.indexOf(key);
      if (a >= 0 && b >= 0) {
        if (!hasCtrl && !isToggleMode) selectedSet.clear();
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i += 1) selectedSet.add(orderedKeys[i]);
        return { changed: true, anchorKey: nextAnchor };
      }
    }
  }

  if (hasCtrl || isToggleMode) {
    event?.preventDefault?.();
    window.getSelection?.()?.removeAllRanges?.();
    if (selectedSet.has(key)) selectedSet.delete(key);
    else selectedSet.add(key);
    nextAnchor = key;
    return { changed: true, anchorKey: nextAnchor };
  }

  if (hasActiveTextSelectionIn(event?.currentTarget instanceof Node ? event.currentTarget : null)) {
    return { changed: false, anchorKey: nextAnchor, textSelected: true };
  }

  const alreadySingle = selectedSet.size === 1 && selectedSet.has(key);
  selectedSet.clear();
  selectedSet.add(key);
  nextAnchor = key;
  return { changed: !alreadySingle, anchorKey: nextAnchor };
}

/**
 * Attaches a 1C-style PC context menu on empty space inside a document table scroll area
 * (below rows, on empty-state placeholder rows, or outside data rows / thead / interactive controls).
 * Shows actions like «Добавить товар» / «Добавить работу» / «Добавить услугу».
 */
export function attachPcTableEmptyContextMenu(containerEl, {
  ctxCtrl,
  getItems,
  dataRowSelector = "tbody tr[data-dg-row], tbody tr[data-row-idx], tbody tr.dg-row, tbody tr.dg-ed-row, tbody tr.order-committed-row, tbody tr.order-inline-row",
} = {}) {
  if (!containerEl || !ctxCtrl || typeof getItems !== "function") return () => {};
  const onContextMenu = (event) => {
    if (!isPcDesktopWorkspace()) return;
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest("thead, input, textarea, select, button, a")) return;
    if (target.closest(dataRowSelector)) return;
    const items = getItems(event);
    if (!Array.isArray(items) || !items.length) return;
    event.preventDefault();
    event.stopPropagation();
    ctxCtrl.open(event, items);
  };
  containerEl.addEventListener("contextmenu", onContextMenu);
  return () => containerEl.removeEventListener("contextmenu", onContextMenu);
}

// --- Shared 1C Vehicle Brand/Model Synonym & Plate-Layout Search (UI Kit) ---
const _VS_CYR = "авекмнорстух";
const _VS_LAT = "abekmhopctyx";
const _VS_CYR_TO_LAT = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch",
  ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};
const _VS_LAT_DIGRAPHS = [
  ["shch", "щ"], ["sch", "щ"], ["zh", "ж"], ["kh", "х"],
  ["ts", "ц"], ["ch", "ч"], ["sh", "ш"], ["yu", "ю"], ["ya", "я"], ["yo", "е"],
];
const _VS_LAT_TO_CYR = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х",
  i: "и", j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п",
  q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс",
  y: "и", z: "з",
};
let _vehicleSynonymsMap = new Map();
let _vehicleSynonymsPromise = null;
let _vehicleSynonymsLoaded = false;

function _normVehicleSearch(str) {
  return String(str || "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
}

function _translitCyrToLat(word) {
  let out = "";
  for (const ch of word) out += _VS_CYR_TO_LAT[ch] ?? ch;
  return out;
}

function _translitLatToCyr(word) {
  let out = "";
  for (let i = 0; i < word.length; ) {
    let matched = false;
    for (const [lat, cyr] of _VS_LAT_DIGRAPHS) {
      if (word.startsWith(lat, i)) {
        out += cyr;
        i += lat.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const ch = word[i];
      out += _VS_LAT_TO_CYR[ch] ?? ch;
      i += 1;
    }
  }
  return out;
}

function _plateLayoutVariants(word) {
  const w = _normVehicleSearch(word);
  if (!w) return [];
  let toCyr = "";
  let toLat = "";
  for (const ch of w) {
    const li = _VS_LAT.indexOf(ch);
    const ci = _VS_CYR.indexOf(ch);
    toCyr += li >= 0 ? _VS_CYR[li] : ch;
    toLat += ci >= 0 ? _VS_LAT[ci] : ch;
  }
  const out = new Set([w]);
  if (toCyr !== w) out.add(toCyr);
  if (toLat !== w) out.add(toLat);

  // Phonetic transliteration fallback (e.g. "лада" <-> "lada", "приора" <-> "priora")
  const hasCyr = /[а-я]/i.test(w);
  const hasLat = /[a-z]/i.test(w);
  if (hasCyr && !hasLat) {
    const lat = _translitCyrToLat(w);
    if (lat && lat !== w) {
      out.add(lat);
      if (lat.includes("k")) out.add(lat.replaceAll("k", "c"));
      if (lat.includes("sh")) out.add(lat.replaceAll("sh", "s"));
    }
  } else if (hasLat && !hasCyr) {
    const cyr = _translitLatToCyr(w);
    if (cyr && cyr !== w) {
      out.add(cyr);
      if (w.includes("c")) out.add(_translitLatToCyr(w.replaceAll("c", "s")));
    }
  }
  return [...out];
}

function _expandVehicleTerm(raw) {
  const norm = _normVehicleSearch(raw);
  if (!norm) return [];
  const out = [norm];
  // Extract base name and parenthetical aliases, e.g. "Lada (ВАЗ)" -> "lada", "ваз"
  if (norm.includes("(")) {
    const base = norm.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    if (base && base !== norm) out.push(base);
    for (const m of norm.matchAll(/\(([^)]+)\)/g)) {
      for (const part of m[1].split(/[,;/]+/g)) {
        const clean = part.trim();
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}

export function loadVehicleSynonymsIndex() {
  if (_vehicleSynonymsLoaded) return Promise.resolve(false);
  if (_vehicleSynonymsPromise) return _vehicleSynonymsPromise;
  _vehicleSynonymsPromise = fetch("/api/customers/vehicle-options?kind=synonyms", {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((payload) => {
      if (!payload) {
        _vehicleSynonymsPromise = null;
        return false;
      }
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const map = new Map();
      for (const item of items) {
        const rawTerms = [
          item?.name || "",
          ...String(item?.synonyms || "").split(/[,;\r\n]+/g),
        ];
        const terms = [...new Set(rawTerms.flatMap(_expandVehicleTerm))];
        if (terms.length < 2) continue;
        for (const term of terms) {
          let set = map.get(term);
          if (!set) {
            set = new Set();
            map.set(term, set);
          }
          for (const equiv of terms) set.add(equiv);
        }
      }
      _vehicleSynonymsMap = map;
      _vehicleSynonymsLoaded = true;
      return map.size > 0;
    })
    .catch(() => {
      _vehicleSynonymsPromise = null;
      return false;
    });
  return _vehicleSynonymsPromise;
}

export function matchesVehicleSynonymQuery(haystack, query) {
  const q = _normVehicleSearch(query);
  if (!q) return true;
  const hay = _normVehicleSearch(haystack);
  const tokens = q.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const variants = new Set(_plateLayoutVariants(token));
    if (_vehicleSynonymsMap.size > 0) {
      const exact = _vehicleSynonymsMap.get(token);
      if (exact) {
        for (const eq of exact) variants.add(eq);
      }
      if (token.length >= 3) {
        for (const [key, eqs] of _vehicleSynonymsMap) {
          if (key.startsWith(token)) {
            for (const eq of eqs) {
              variants.add(eq);
              if (variants.size >= 16) break;
            }
          }
          if (variants.size >= 16) break;
        }
      }
    }
    let matched = false;
    for (const v of variants) {
      if (hay.includes(v)) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }
  return true;
}

// --- Shared Russian Phone Dynamic Auto-Formatting: "8 (917) 103-31-11" ---
export function formatRuPhone(raw) {
  const str = String(raw || "");
  let digits = str.replace(/\D/g, "");
  if (!digits) return "";
  const first = digits[0];
  if (first === "7") {
    digits = "8" + digits.slice(1);
  } else if (first === "9") {
    digits = "8" + digits;
  } else if (first !== "8") {
    if (digits.length === 10) {
      digits = "8" + digits;
    } else {
      return str;
    }
  }
  digits = digits.slice(0, 11);
  let out = digits[0];
  if (digits.length > 1) out += ` (${digits.slice(1, 4)}`;
  if (digits.length > 4) out += `) ${digits.slice(4, 7)}`;
  if (digits.length > 7) out += `-${digits.slice(7, 9)}`;
  if (digits.length > 9) out += `-${digits.slice(9, 11)}`;
  return out;
}

export function attachRuPhoneMask(inputEl) {
  if (!inputEl) return inputEl;
  const onInput = () => {
    const raw = inputEl.value;
    const formatted = formatRuPhone(raw);
    if (formatted === raw) return;

    const selStart = inputEl.selectionStart;
    let newPos = formatted.length;
    if (selStart !== null && selStart < raw.length) {
      const rawBefore = raw.slice(0, selStart);
      let digitsBefore = rawBefore.replace(/\D/g, "").length;
      const allDigits = raw.replace(/\D/g, "");
      if (allDigits && allDigits[0] === "9" && digitsBefore > 0) {
        digitsBefore += 1;
      }
      if (digitsBefore === 0) {
        newPos = 0;
      } else {
        let seen = 0;
        newPos = formatted.length;
        for (let i = 0; i < formatted.length; i += 1) {
          if (/\d/.test(formatted[i])) {
            seen += 1;
            if (seen === digitsBefore) {
              newPos = i + 1;
              break;
            }
          }
        }
      }
    }
    inputEl.value = formatted;
    if (document.activeElement === inputEl && typeof inputEl.setSelectionRange === "function") {
      try { inputEl.setSelectionRange(newPos, newPos); } catch {}
    }
  };
  inputEl.addEventListener("input", onInput, true);
  return inputEl;
}

// --- Shared PC UI Kit Document Posting Blur Overlay ---
const _postingOverlayByHost = (globalThis.__dgPostingOverlayByHost ??= new WeakMap());
const _loadingOverlayByHost = (globalThis.__dgLoadingOverlayByHost ??= new WeakMap());

export function showDocPostingOverlay(containerEl, {
  title = "Проведение документа",
  subtitle = "Синхронизация с 1С…",
} = {}) {
  const noop = { update() {}, close() {} };
  if (!containerEl || !isPcDesktopWorkspace()) return noop;

  _loadingOverlayByHost.get(containerEl)?.close();

  const existing = _postingOverlayByHost.get(containerEl);
  if (existing) {
    existing.update({ title, subtitle });
    return existing;
  }

  const prevInlinePos = containerEl.style.position;
  const computedPos = window.getComputedStyle(containerEl).position;
  const patchedPos = computedPos === "static";
  if (patchedPos) containerEl.style.position = "relative";

  containerEl.classList.add("dg-posting-host");
  containerEl.setAttribute("aria-busy", "true");

  const overlay = document.createElement("div");
  overlay.className = "dg-posting-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");

  const viewport = document.createElement("div");
  viewport.className = "dg-posting-overlay__viewport";

  const card = document.createElement("div");
  card.className = "dg-posting-card";

  const visual = document.createElement("div");
  visual.className = "dg-posting-visual";
  visual.setAttribute("aria-hidden", "true");
  visual.innerHTML = `
    <span class="dg-posting-visual__pulse"></span>
    <span class="dg-posting-visual__ring"></span>
    <svg class="dg-posting-visual__doc" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path class="dg-posting-visual__sheet" d="M10 5.5h10.5L26 11v19.5a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 9 30.5V7A1.5 1.5 0 0 1 10.5 5.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M20 5.5V11h5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path class="dg-posting-visual__line dg-posting-visual__line--1" d="M13 16.5h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      <path class="dg-posting-visual__line dg-posting-visual__line--2" d="M13 21h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      <path class="dg-posting-visual__line dg-posting-visual__line--3" d="M13 25.5h6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `;

  const titleEl = document.createElement("div");
  titleEl.className = "dg-posting-card__title";
  titleEl.textContent = title;

  const subEl = document.createElement("div");
  subEl.className = "dg-posting-card__sub";
  subEl.textContent = subtitle;

  const track = document.createElement("div");
  track.className = "dg-posting-progress";
  const bar = document.createElement("div");
  bar.className = "dg-posting-progress__bar";
  track.append(bar);

  card.append(visual, titleEl, subEl, track);
  viewport.append(card);
  overlay.append(viewport);
  containerEl.append(overlay);

  // Trigger smooth CSS entrance on next frame
  requestAnimationFrame(() => {
    if (overlay.isConnected) overlay.classList.add("is-visible");
  });

  let closed = false;
  const handle = {
    update(next = {}) {
      if (closed) return;
      if (typeof next.title === "string") titleEl.textContent = next.title;
      if (typeof next.subtitle === "string") subEl.textContent = next.subtitle;
    },
    close() {
      if (closed) return;
      closed = true;
      if (_postingOverlayByHost.get(containerEl) === handle) {
        _postingOverlayByHost.delete(containerEl);
      }
      containerEl.classList.remove("dg-posting-host");
      containerEl.removeAttribute("aria-busy");
      if (patchedPos) containerEl.style.position = prevInlinePos;
      overlay.classList.remove("is-visible");
      overlay.classList.add("is-leaving");
      const removeNow = () => {
        if (overlay.parentNode) overlay.remove();
      };
      setTimeout(removeNow, 170);
    },
  };

  _postingOverlayByHost.set(containerEl, handle);
  return handle;
}

export function syncDocPostingOverlay(containerEl, active, opts = {}) {
  if (!containerEl) return;
  if (active) {
    showDocPostingOverlay(containerEl, opts);
  } else {
    _postingOverlayByHost.get(containerEl)?.close();
  }
}

/**
 * Unified PC UI Kit — Document / Card Opening & Loading Overlay (.dg-loading-*).
 * Visually distinct from showDocPostingOverlay (vertical card + spinning ring = save/post/close):
 * uses the active theme palette (var(--dg-primary)), a horizontal card with an opening-folder/sheet
 * peek icon, and animated document-skeleton shimmer bars so opening a document from 1C is
 * immediately recognizable and always matches the active site theme.
 */
export function showDocLoadingOverlay(containerEl, {
  title = "Открытие документа",
  subtitle = "Загрузка данных из 1С…",
} = {}) {
  const noop = { update() {}, close() {} };
  if (!containerEl || !isPcDesktopWorkspace()) return noop;

  _postingOverlayByHost.get(containerEl)?.close();

  const existing = _loadingOverlayByHost.get(containerEl);
  if (existing) {
    existing.update({ title, subtitle });
    return existing;
  }

  const prevInlinePos = containerEl.style.position;
  const computedPos = window.getComputedStyle(containerEl).position;
  const patchedPos = computedPos === "static";
  if (patchedPos) containerEl.style.position = "relative";

  containerEl.classList.add("dg-loading-host");
  containerEl.setAttribute("aria-busy", "true");

  const overlay = document.createElement("div");
  overlay.className = "dg-loading-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");

  const viewport = document.createElement("div");
  viewport.className = "dg-loading-overlay__viewport";

  const card = document.createElement("div");
  card.className = "dg-loading-card";

  const head = document.createElement("div");
  head.className = "dg-loading-card__head";

  const badge = document.createElement("div");
  badge.className = "dg-loading-visual";
  badge.setAttribute("aria-hidden", "true");
  badge.innerHTML = `
    <svg class="dg-loading-visual__svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path class="dg-loading-visual__back" d="M5 10.5A2.5 2.5 0 0 1 7.5 8h6.4l2.4 2.5H28.5A2.5 2.5 0 0 1 31 13v14a2.5 2.5 0 0 1-2.5 2.5h-21A2.5 2.5 0 0 1 5 27V10.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
      <g class="dg-loading-visual__sheet">
        <rect x="11" y="6.5" width="14" height="17" rx="2" fill="#ffffff" stroke="currentColor" stroke-width="1.6"/>
        <path class="dg-loading-visual__lines" d="M14.5 11.5h7M14.5 15h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </g>
      <path class="dg-loading-visual__flap" d="M5 15.5h26l-1.8 11.8a2 2 0 0 1-2 1.7H8.8a2 2 0 0 1-2-1.7L5 15.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>
  `;

  const textWrap = document.createElement("div");
  textWrap.className = "dg-loading-card__text";

  const titleEl = document.createElement("div");
  titleEl.className = "dg-loading-card__title";
  titleEl.textContent = title;

  const subEl = document.createElement("div");
  subEl.className = "dg-loading-card__sub";
  subEl.textContent = subtitle;

  textWrap.append(titleEl, subEl);
  head.append(badge, textWrap);

  const skeleton = document.createElement("div");
  skeleton.className = "dg-loading-skeleton";
  skeleton.setAttribute("aria-hidden", "true");
  skeleton.innerHTML = `
    <span class="dg-loading-skeleton__bar dg-loading-skeleton__bar--head"></span>
    <span class="dg-loading-skeleton__bar dg-loading-skeleton__bar--row1"></span>
    <span class="dg-loading-skeleton__bar dg-loading-skeleton__bar--row2"></span>
  `;

  card.append(head, skeleton);
  viewport.append(card);
  overlay.append(viewport);
  containerEl.append(overlay);

  requestAnimationFrame(() => {
    if (overlay.isConnected) overlay.classList.add("is-visible");
  });

  let closed = false;
  const handle = {
    update(next = {}) {
      if (closed) return;
      if (typeof next.title === "string") titleEl.textContent = next.title;
      if (typeof next.subtitle === "string") subEl.textContent = next.subtitle;
    },
    close() {
      if (closed) return;
      closed = true;
      if (_loadingOverlayByHost.get(containerEl) === handle) {
        _loadingOverlayByHost.delete(containerEl);
      }
      containerEl.classList.remove("dg-loading-host");
      if (!_postingOverlayByHost.has(containerEl)) {
        containerEl.removeAttribute("aria-busy");
      }
      if (patchedPos) containerEl.style.position = prevInlinePos;
      overlay.classList.remove("is-visible");
      overlay.classList.add("is-leaving");
      setTimeout(() => {
        if (overlay.parentNode) overlay.remove();
      }, 150);
    },
  };

  _loadingOverlayByHost.set(containerEl, handle);
  return handle;
}

export function syncDocLoadingOverlay(containerEl, active, opts = {}) {
  if (!containerEl) return;
  if (active) {
    showDocLoadingOverlay(containerEl, opts);
  } else {
    _loadingOverlayByHost.get(containerEl)?.close();
  }
}

/**
 * Unified UI Kit rule: hide empty auxiliary subforms, tables, and picker baskets
 * so they do not waste screen space when count === 0.
 * Never hides a container if `hasTriggerInside === true` (so the add-button stays accessible).
 */
export function syncAutoHideEmptyContainer(containerEl, count, { hasTriggerInside = false, onToggle } = {}) {
  if (!containerEl) return false;
  containerEl.classList.add("dg-auto-hide-empty");
  const isEmpty = !(Number(count) > 0);
  const shouldHide = isEmpty && !hasTriggerInside;
  const changed = containerEl.hidden !== shouldHide;
  containerEl.hidden = shouldHide;
  containerEl.dataset.dgEmpty = isEmpty ? "1" : "0";
  if (changed && typeof onToggle === "function") onToggle(!shouldHide);
  return !shouldHide;
}

/**
 * Unified UI Kit non-row empty-state notice rendered outside <table> inside its scroll container.
 * Empty/loading messages MUST NEVER be rendered as <tr><td> inside <tbody> so they never get
 * row hover highlights, row cursors, selection styling, or interfere with empty-area ПКМ menus.
 *
 * @param {HTMLElement|null} containerOrTable - The .dg-scroll host OR the <table> element itself
 * @param {boolean|{ visible?: boolean, title?: string, hint?: string, text?: string, compact?: boolean }} state
 */
export function syncTableEmptyState(containerOrTable, state) {
  if (!containerOrTable) return null;
  const host = containerOrTable.tagName === "TABLE" ? containerOrTable.parentElement : containerOrTable;
  if (!host) return null;

  const opts = typeof state === "boolean" ? { visible: state } : (state || {});
  const visible = Boolean(opts.visible);
  let el = host.querySelector(":scope > .dg-table-empty");

  if (!visible) {
    if (el) el.hidden = true;
    host.classList.remove("has-dg-empty");
    return el;
  }

  if (!el) {
    el = node("div", undefined, "dg-table-empty");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    host.append(el);
  }
  el.classList.toggle("dg-table-empty--compact", Boolean(opts.compact));

  const title = typeof opts.title === "string" ? opts.title.trim() : "";
  const hint = typeof opts.hint === "string" ? opts.hint.trim() : "";
  const text = typeof opts.text === "string" ? opts.text.trim() : "";

  el.replaceChildren();
  if (title) el.append(node("div", title, "dg-table-empty__title"));
  if (hint) el.append(node("div", hint, "dg-table-empty__hint"));
  if (!title && !hint && text) el.append(node("div", text, "dg-table-empty__hint"));

  el.hidden = false;
  host.classList.add("has-dg-empty");
  return el;
}

export const UI_DRAFT_STORAGE_PREFIX = "autoservice.uiDraft.";

/**
 * Unified UI Kit per-user draft persistence for local working forms & tables
 * (e.g. Label Printing), ensuring added goods survive F5 / page reloads and
 * are automatically cleared on logout / account switch.
 */
export function createPersistedFormDraft(draftKey, { ttlMs = 7 * 24 * 60 * 60 * 1000 } = {}) {
  const resolveUserId = () => {
    try {
      return window.aggregatorAuthState?.user?.id
        || window.localStorage?.getItem("autoservice.activeUserId")
        || "default";
    } catch {
      return "default";
    }
  };
  const storageKey = () => `${UI_DRAFT_STORAGE_PREFIX}${draftKey}.${resolveUserId()}`;

  return {
    getKey: storageKey,
    load() {
      try {
        const raw = window.localStorage?.getItem(storageKey());
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") return null;
        const savedAt = Number(parsed.savedAt);
        if (ttlMs > 0 && Number.isFinite(savedAt) && (Date.now() - savedAt) > ttlMs) {
          window.localStorage?.removeItem(storageKey());
          return null;
        }
        return parsed.data ?? null;
      } catch {
        return null;
      }
    },
    save(data) {
      if (window.__aggregatorSuppressStateSave) return;
      try {
        const isEmptyArray = Array.isArray(data) && data.length === 0;
        if (data === null || data === undefined || isEmptyArray) {
          window.localStorage?.removeItem(storageKey());
          return;
        }
        window.localStorage?.setItem(storageKey(), JSON.stringify({
          savedAt: Date.now(),
          data,
        }));
      } catch { /* ignore quota / storage errors */ }
    },
    clear() {
      try {
        window.localStorage?.removeItem(storageKey());
      } catch { /* ignore */ }
    },
  };
}

/**
 * Единый UI Kit-загрузчик списка сотрудников для выбора в формах (ответственные, исполнители, механики).
 * 1С возвращает только активных сотрудников из разрешённых групп:
 * «Автомеханики», «Сотрудники магазина» и «Упрвление» («Управление»).
 * Кэш общий на вкладку браузера, чтобы разные формы не дублировали запрос `/api/repairs/performers`.
 */
const ALLOWED_EMPLOYEES_CACHE_KEY = "__aggregatorAllowedEmployeesState";

function getAllowedEmployeesState() {
  const host = typeof window !== "undefined" ? window : globalThis;
  if (!host[ALLOWED_EMPLOYEES_CACHE_KEY]) {
    host[ALLOWED_EMPLOYEES_CACHE_KEY] = { items: null, promise: null };
  }
  return host[ALLOWED_EMPLOYEES_CACHE_KEY];
}

export function getCachedAllowedEmployees() {
  const state = getAllowedEmployeesState();
  return Array.isArray(state.items) ? state.items : null;
}

export function resetAllowedEmployeesCache() {
  const state = getAllowedEmployeesState();
  state.items = null;
  state.promise = null;
}

export async function loadAllowedEmployees({ signal, force = false } = {}) {
  const state = getAllowedEmployeesState();
  if (!force && Array.isArray(state.items)) return state.items;
  if (force || !state.promise) {
    state.promise = fetch("/api/repairs/performers", { cache: "no-store", signal })
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok) return [];
        const list = Array.isArray(payload?.items)
          ? payload.items
          : (Array.isArray(payload?.performers) ? payload.performers : []);
        if (list.length > 0) state.items = list;
        return list;
      })
      .catch(() => [])
      .finally(() => {
        if (!Array.isArray(state.items)) state.promise = null;
      });
  }
  return state.promise;
}
