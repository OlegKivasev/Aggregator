const STORAGE_PREFIX = "autoservice.repairOrderColumnWidths.v1";
const STRETCH_PREFIX = "autoservice.repairOrderColumnStretch.v1";
const MIN_COL_WIDTH = 12;
const MAX_COL_WIDTH = 900;

function getStorageKey() {
  const userId = window.aggregatorAuthState?.user?.id || "default";
  return `${STORAGE_PREFIX}.${userId}`;
}

function getStretchStorageKey() {
  const userId = window.aggregatorAuthState?.user?.id || "default";
  return `${STRETCH_PREFIX}.${userId}`;
}

function isPcDesktopWorkspace() {
  return typeof document !== "undefined" && document.documentElement.classList.contains("desktop-workspace");
}

export function loadRepairOrderColumnStretch() {
  if (!isPcDesktopWorkspace()) return {};
  try {
    const raw = localStorage.getItem(getStretchStorageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "boolean") clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveRepairOrderColumnStretch(map) {
  try {
    if (!map || !Object.keys(map).length) localStorage.removeItem(getStretchStorageKey());
    else localStorage.setItem(getStretchStorageKey(), JSON.stringify(map));
  } catch { /* ignore */ }
}

export function loadRepairOrderColumnWidths() {
  if (!isPcDesktopWorkspace()) return {};
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [key, val] of Object.entries(parsed)) {
      const num = Math.round(Number(val));
      if (Number.isFinite(num) && num >= MIN_COL_WIDTH && num <= MAX_COL_WIDTH) {
        clean[key] = num;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveRepairOrderColumnWidths(widths) {
  try {
    const clean = {};
    for (const [key, val] of Object.entries(widths || {})) {
      const num = Math.round(Number(val));
      if (Number.isFinite(num) && num >= MIN_COL_WIDTH && num <= MAX_COL_WIDTH) {
        clean[key] = num;
      }
    }
    if (Object.keys(clean).length === 0) {
      localStorage.removeItem(getStorageKey());
    } else {
      localStorage.setItem(getStorageKey(), JSON.stringify(clean));
    }
  } catch {
    // Unavailable storage must not block order tables.
  }
}

const DEFAULT_RO_COL_WIDTHS = {
  batchCheck: 36,
  line: 32,
  name: 280,
  article: 120,
  quantity: 74,
  hours: 96,
  multiplier: 78,
  price: 88,
  stock: 80,
  incoming: 112,
  supply: 112,
  returnDays: 84,
  discount: 78,
  doNotWriteOff: 78,
  noWriteOff: 78,
  doNotAccount: 78,
  noAccounting: 78,
  sum: 96,
  vatRate: 76,
  tax: 82,
  total: 96,
  performer: 150,
  seller: 130,
  actions: 52,
};

const COL_KEY_ALIASES = {
  supply: "incoming",
  incoming: "supply",
  noWriteOff: "doNotWriteOff",
  doNotWriteOff: "noWriteOff",
  noAccounting: "doNotAccount",
  doNotAccount: "noAccounting",
};

export function attachRepairOrderColumnResizers(table, columns, { globalWidths = null, globalStretch = null, pcOnly = true } = {}) {
  if (!table || !Array.isArray(columns) || !columns.length) return;
  if (typeof window === "undefined") return;
  if (pcOnly && !isPcDesktopWorkspace()) return;

  const saved = loadRepairOrderColumnWidths();
  const savedStretch = { ...(globalStretch || {}), ...loadRepairOrderColumnStretch() };
  const colgroup = document.createElement("colgroup");
  const colElements = new Map();

  let hasAnyStretched = false;
  let totalMinWidth = 0;
  let totalFixedWidth = 0;

  for (const col of columns) {
    const colEl = document.createElement("col");
    colEl.dataset.colKey = col.key;
    const aliasKey = COL_KEY_ALIASES[col.key] || col.key;
    const explicitStretch = typeof savedStretch[col.key] === "boolean"
      ? savedStretch[col.key]
      : (typeof savedStretch[aliasKey] === "boolean" ? savedStretch[aliasKey] : undefined);
    const isStretched = explicitStretch !== undefined ? explicitStretch : (col.key === "name");
    const explicitW = saved[col.key]
      || saved[aliasKey]
      || (globalWidths && Number.isFinite(Number(globalWidths[col.key])) ? Math.round(Number(globalWidths[col.key])) : 0)
      || (globalWidths && Number.isFinite(Number(globalWidths[aliasKey])) ? Math.round(Number(globalWidths[aliasKey])) : 0)
      || (Number.isFinite(Number(col.width)) ? Math.round(Number(col.width)) : 0)
      || DEFAULT_RO_COL_WIDTHS[col.key]
      || 0;
    if (isStretched) {
      hasAnyStretched = true;
      colEl.style.width = "";
      colEl.dataset.dgStretch = "1";
      const minW = explicitW >= MIN_COL_WIDTH ? explicitW : 180;
      colEl.style.minWidth = `${minW}px`;
      totalMinWidth += minW;
    } else if (explicitW >= MIN_COL_WIDTH) {
      colEl.dataset.dgStretch = "0";
      colEl.style.width = `${explicitW}px`;
      totalFixedWidth += explicitW;
      totalMinWidth += explicitW;
    } else {
      colEl.dataset.dgStretch = "0";
      totalMinWidth += 60;
      totalFixedWidth += 60;
    }
    colgroup.append(colEl);
    colElements.set(col.key, colEl);
  }

  const existingColgroup = table.querySelector(":scope > colgroup");
  if (existingColgroup) existingColgroup.replaceWith(colgroup);
  else table.prepend(colgroup);

  table.classList.add("has-custom-col-widths");
  table.style.tableLayout = "fixed";
  if (hasAnyStretched) {
    table.style.width = "100%";
    table.style.minWidth = totalMinWidth > 0 ? `${totalMinWidth}px` : "";
  } else if (totalFixedWidth > 0) {
    table.style.width = `${totalFixedWidth}px`;
    table.style.minWidth = `${totalFixedWidth}px`;
  }

  const headerCells = [...table.querySelectorAll(":scope > thead > tr > th")];
  let lastResizeAt = 0;
  headerCells.forEach((th, index) => {
    const col = columns[index];
    if (!col || col.key === "actions" || col.key === "batchCheck" || col.resizable === false) return;
    th.dataset.colKey = col.key;
    th.classList.add("ro-col-resizable");

    const handle = document.createElement("span");
    handle.className = "ro-col-resizer";
    handle.setAttribute("aria-hidden", "true");
    handle.title = "Потяните, чтобы изменить ширину столбца";
    handle.dataset.colResizer = col.key;

    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      // Lock all column widths to their current rendered pixel widths so resizing one column doesn't jump siblings.
      const measuredWidths = new Map();
      headerCells.forEach((cell, cellIdx) => {
        const c = columns[cellIdx];
        if (!c) return;
        const w = Math.max(MIN_COL_WIDTH, Math.round(cell.getBoundingClientRect().width));
        measuredWidths.set(c.key, w);
        const targetCol = colElements.get(c.key);
        if (targetCol && !targetCol.style.width) {
          targetCol.style.width = `${w}px`;
        }
      });
      const startWidth = measuredWidths.get(col.key) ?? Math.max(MIN_COL_WIDTH, Math.round(th.getBoundingClientRect().width));
      let currentWidth = startWidth;

      table.classList.add("has-custom-col-widths", "is-col-resizing");
      handle.classList.add("is-active");
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }

      const startTableWidth = Math.round(table.getBoundingClientRect().width);
      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        currentWidth = Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, Math.round(startWidth + dx)));
        const targetCol = colElements.get(col.key);
        if (targetCol) targetCol.style.width = `${currentWidth}px`;
        if (!hasAnyStretched) {
          const nextTableW = Math.max(MIN_COL_WIDTH, startTableWidth + (currentWidth - startWidth));
          table.style.width = `${nextTableW}px`;
          table.style.minWidth = `${nextTableW}px`;
        }
      };

      const finish = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        handle.classList.remove("is-active");
        table.classList.remove("is-col-resizing");
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        try {
          handle.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore.
        }
        lastResizeAt = Date.now();
        const stored = loadRepairOrderColumnWidths();
        stored[col.key] = currentWidth;
        saveRepairOrderColumnWidths(stored);
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
    });

    th.append(handle);
  });
}
