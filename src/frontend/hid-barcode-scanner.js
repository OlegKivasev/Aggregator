const MAX_INTER_KEY_MS = 120;
const MAX_SEARCH_INTER_KEY_MS = 80;
const MAX_SEARCH_AVG_MS = 50;
const TERMINATOR_GRACE_MS = 200;
const F7_PREFIX_WINDOW_MS = 300;
const F7_IDLE_FLUSH_MS = 180;
const MIN_BARCODE_LENGTH_GLOBAL = 4;
const MIN_BARCODE_LENGTH_IN_SEARCH = 6;
const MAX_BARCODE_LENGTH = 200;

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock", "ScrollLock"]);

const CODE_TO_CHAR = {
  Backquote: ["`", "~"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Space: [" ", " "],
  NumpadAdd: ["+", "+"],
  NumpadSubtract: ["-", "-"],
  NumpadMultiply: ["*", "*"],
  NumpadDivide: ["/", "/"],
  NumpadDecimal: [".", "."],
};

const DIGIT_SHIFT_SYMBOLS = [")", "!", "@", "#", "$", "%", "^", "&", "*", "("];

// Fallback mapping for virtual/driver HID scanners that omit event.code while Windows is on Russian layout.
const RU_TO_EN = {
  "й": "q", "ц": "w", "у": "e", "к": "r", "е": "t", "н": "y", "г": "u", "ш": "i", "щ": "o", "з": "p",
  "х": "[", "ъ": "]", "ф": "a", "ы": "s", "в": "d", "а": "f", "п": "g", "р": "h", "о": "j", "л": "k",
  "д": "l", "ж": ";", "э": "'", "я": "z", "ч": "x", "с": "c", "м": "v", "и": "b", "т": "n", "ь": "m",
  "б": ",", "ю": ".",
  "Й": "Q", "Ц": "W", "У": "E", "К": "R", "Е": "T", "Н": "Y", "Г": "U", "Ш": "I", "Щ": "O", "З": "P",
  "Х": "{", "Ъ": "}", "Ф": "A", "Ы": "S", "В": "D", "А": "F", "П": "G", "Р": "H", "О": "J", "Л": "K",
  "Д": "L", "Ж": ":", "Э": '"', "Я": "Z", "Ч": "X", "С": "C", "М": "V", "И": "B", "Т": "N", "Ь": "M",
  "Б": "<", "Ю": ">",
  "№": "#",
};

export function decodeHidScannerKey(event) {
  if (!event || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return null;
  if (MODIFIER_KEYS.has(event.key)) return null;

  const code = typeof event.code === "string" ? event.code : "";
  if (code) {
    const digit = /^Digit([0-9])$/.exec(code);
    if (digit) {
      const idx = Number(digit[1]);
      return event.shiftKey ? DIGIT_SHIFT_SYMBOLS[idx] : digit[1];
    }
    const numpad = /^Numpad([0-9])$/.exec(code);
    if (numpad) return numpad[1];
    const letter = /^Key([A-Z])$/.exec(code);
    if (letter) {
      return event.shiftKey ? letter[1] : letter[1].toLowerCase();
    }
    if (Object.prototype.hasOwnProperty.call(CODE_TO_CHAR, code)) {
      const [normal, shifted] = CODE_TO_CHAR[code];
      return event.shiftKey ? shifted : normal;
    }
  }

  if (typeof event.key === "string" && event.key.length === 1) {
    if (Object.prototype.hasOwnProperty.call(RU_TO_EN, event.key)) {
      return RU_TO_EN[event.key];
    }
    return event.key;
  }
  return null;
}

export function normalizeScannedBarcode(raw) {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim()
    .slice(0, MAX_BARCODE_LENGTH);
}

function isEditableElement(element) {
  if (!element || !(element instanceof Element)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  if (tag === "SELECT") return true;
  if (tag === "TEXTAREA") return !element.readOnly && !element.disabled;
  if (tag !== "INPUT") return false;
  if (element.readOnly || element.disabled) return false;
  const type = (element.getAttribute("type") || "text").toLowerCase();
  return !["button", "submit", "reset", "checkbox", "radio", "file", "image", "range", "color"].includes(type);
}

export function createHidBarcodeScanner({
  isActive,
  searchInput,
  isScannableInput,
  canScanWhenDialogOpen,
  onCancelSearchInput,
  onCancelInput,
  onScan,
  now = () => performance.now(),
}) {
  let buffer = "";
  let inSearchInput = false;
  let searchValueBeforeBurst = "";
  let allFast = true;
  let firstKeyAt = 0;
  let lastKeyAt = 0;
  let f7PrefixAt = 0;
  let f7FlushTimer = null;
  let f7InEditableInput = false;

  const clearF7Timer = () => {
    if (f7FlushTimer !== null) {
      clearTimeout(f7FlushTimer);
      f7FlushTimer = null;
    }
  };

  const reset = () => {
    clearF7Timer();
    buffer = "";
    inSearchInput = false;
    searchValueBeforeBurst = "";
    allFast = true;
    firstKeyAt = 0;
    lastKeyAt = 0;
    f7PrefixAt = 0;
    f7InEditableInput = false;
  };

  const resolveSearchInput = () => {
    const el = typeof searchInput === "function" ? searchInput() : searchInput;
    return el instanceof Element ? el : null;
  };

  const isContextAllowed = (target) => {
    if (!isActive()) return { allowed: false, blockedByOverlay: true, editable: false, inSearch: false, searchEl: null };

    // Ignore when settings drawer or blocking modal dialogs are open.
    const settingsDrawer = document.querySelector("#settings-drawer");
    if (settingsDrawer && !settingsDrawer.hidden) {
      return { allowed: false, blockedByOverlay: true, editable: false, inSearch: false, searchEl: null };
    }

    const openDialogs = [...document.querySelectorAll("dialog[open]")];
    if (openDialogs.length > 0) {
      const blocked = openDialogs.some((openDialog) => !canScanWhenDialogOpen?.(openDialog));
      if (blocked) return { allowed: false, blockedByOverlay: true, editable: false, inSearch: false, searchEl: null };
    }

    const activeElement = target instanceof Element ? target : document.activeElement;
    const currentSearch = resolveSearchInput();
    if (currentSearch && activeElement === currentSearch) {
      return { allowed: true, blockedByOverlay: false, editable: false, inSearch: true, searchEl: currentSearch };
    }
    if (typeof isScannableInput === "function" && activeElement && isScannableInput(activeElement)) {
      return { allowed: true, blockedByOverlay: false, editable: false, inSearch: true, searchEl: activeElement };
    }
    if (isEditableElement(activeElement)) {
      return { allowed: false, blockedByOverlay: false, editable: true, inSearch: false, searchEl: null };
    }
    return { allowed: true, blockedByOverlay: false, editable: false, inSearch: false, searchEl: null };
  };

  let burstSearchEl = null;

  const finishScan = (rawCode, wasInSearch, previousSearchValue, targetSearchEl) => {
    const barcode = normalizeScannedBarcode(rawCode);
    reset();
    if (!barcode) return false;
    if (wasInSearch) {
      if (typeof onCancelInput === "function" && targetSearchEl) {
        onCancelInput(targetSearchEl, previousSearchValue);
      } else {
        onCancelSearchInput?.(previousSearchValue);
      }
    }
    onScan(barcode);
    return true;
  };

  const onKeyDown = (event) => {
    const ctx = isContextAllowed(event.target);
    const ts = now();

    // 1C-style F7 prefix: prevent browser Caret Browsing popup and arm scanner capture
    // even when focus happens to sit inside a form input (e.g. Customer/Date on a new order).
    if (!ctx.blockedByOverlay && event.key === "F7" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      reset();
      f7PrefixAt = ts;
      lastKeyAt = ts;
      f7InEditableInput = ctx.editable;
      inSearchInput = ctx.inSearch;
      burstSearchEl = ctx.searchEl;
      if (ctx.inSearch && ctx.searchEl) searchValueBeforeBurst = ctx.searchEl.value;
      return;
    }

    const activeF7Editable = ctx.editable && f7InEditableInput && f7PrefixAt > 0 && (
      buffer.length === 0
        ? (ts - f7PrefixAt) <= F7_PREFIX_WINDOW_MS
        : (ts - lastKeyAt) <= MAX_INTER_KEY_MS
    );

    if (!ctx.allowed && !activeF7Editable) {
      if (isActive() && event.key === "F7" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
      }
      if (buffer || f7PrefixAt > 0) reset();
      return;
    }

    if (event.repeat) {
      if (buffer) reset();
      return;
    }

    const isTerminator = event.key === "Enter" || event.code === "NumpadEnter" || event.key === "Tab";
    if (isTerminator) {
      const minLen = ctx.inSearch && f7PrefixAt === 0 ? MIN_BARCODE_LENGTH_IN_SEARCH : MIN_BARCODE_LENGTH_GLOBAL;
      const withinGrace = lastKeyAt > 0 && (ts - lastKeyAt) <= TERMINATOR_GRACE_MS;
      const intervals = Math.max(1, buffer.length - 1);
      const avgMs = firstKeyAt > 0 ? (lastKeyAt - firstKeyAt) / intervals : Infinity;
      const searchScanOk = !ctx.inSearch
        || f7PrefixAt > 0
        || (avgMs <= MAX_SEARCH_AVG_MS && /\d/.test(buffer));
      const validBurst = buffer.length >= minLen && allFast && withinGrace && searchScanOk;
      if (validBurst && (!ctx.inSearch || f7PrefixAt > 0 || event.key !== "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        finishScan(buffer, inSearchInput, searchValueBeforeBurst, burstSearchEl);
        return;
      }
      reset();
      return;
    }

    if (MODIFIER_KEYS.has(event.key)) return;

    const ch = decodeHidScannerKey(event);
    if (ch === null) {
      if (buffer) reset();
      return;
    }

    const hasActiveF7 = f7PrefixAt > 0 && (ts - f7PrefixAt) <= F7_PREFIX_WINDOW_MS;
    const maxGap = ctx.inSearch && f7PrefixAt === 0 ? MAX_SEARCH_INTER_KEY_MS : MAX_INTER_KEY_MS;
    const isContinuation = buffer.length > 0 && (ts - lastKeyAt) <= maxGap && inSearchInput === ctx.inSearch;

    if (!isContinuation) {
      clearF7Timer();
      buffer = ch;
      inSearchInput = ctx.inSearch;
      burstSearchEl = ctx.searchEl;
      searchValueBeforeBurst = ctx.inSearch && ctx.searchEl ? ctx.searchEl.value : "";
      allFast = true;
      firstKeyAt = ts;
      if (!hasActiveF7) {
        f7PrefixAt = 0;
        f7InEditableInput = false;
      }
    } else {
      if (buffer.length < MAX_BARCODE_LENGTH) {
        buffer += ch;
      }
    }
    lastKeyAt = ts;

    // When armed via 1C F7 prefix inside a search box or editable header input, suppress typing
    // into the input directly so the field is neither overwritten nor re-queried.
    if (f7PrefixAt > 0 && (ctx.inSearch || f7InEditableInput)) {
      event.preventDefault();
    }

    // Prevent Space from activating a focused button during an active fast scan burst outside inputs.
    if (!ctx.inSearch && ch === " " && buffer.length >= 2) {
      event.preventDefault();
    }

    // If F7 prefix was received, also support scanners configured without an Enter suffix.
    if (f7PrefixAt > 0) {
      clearF7Timer();
      if (buffer.length >= MIN_BARCODE_LENGTH_GLOBAL) {
        const snapshotBuffer = buffer;
        const snapshotInSearch = inSearchInput;
        const snapshotSearchPrev = searchValueBeforeBurst;
        const snapshotSearchEl = burstSearchEl;
        f7FlushTimer = setTimeout(() => {
          f7FlushTimer = null;
          if (buffer === snapshotBuffer && buffer.length >= MIN_BARCODE_LENGTH_GLOBAL) {
            finishScan(snapshotBuffer, snapshotInSearch, snapshotSearchPrev, snapshotSearchEl);
          }
        }, F7_IDLE_FLUSH_MS);
      }
    }
  };

  document.addEventListener("keydown", onKeyDown, { capture: true });

  return {
    reset,
    destroy() {
      reset();
      document.removeEventListener("keydown", onKeyDown, { capture: true });
    },
  };
}
