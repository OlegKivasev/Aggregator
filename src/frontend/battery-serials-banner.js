// ============================================================================
// Reusable Battery Serial Numbers Banner Component
// Styled to match .dg-doc-lock-banner (warm amber warning -> soft emerald ready)
// Supports two modes:
//   - "sale" / "writeoff" / "rmk": pick serial from stock with live local search,
//     shows manufacture date ("15 августа 2026"), prevents duplicates, allows
//     "Без серийника" ONLY when serial-less stock is available.
//   - "receipt": enter serial number + mandatory manufacture date (or "Без серийника").
// ============================================================================

import {
  node,
  positionFloatingDropdown,
  svgIcon,
} from "./onec-ui-kit.js";

const MONTHS_GENITIVE = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

const BATTERY_ICON_PATHS = [
  "M2.5 5.2h10.5a1 1 0 0 1 1 1v5.6a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1Z",
  "M14.5 7.5v3",
  "M5 7.5v3M3.5 9h3",
  "M9.2 9h2.4",
];

export function formatManufactureDateRu(isoDate, includeYear = true) {
  const s = String(isoDate || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return "";
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return s;
  return includeYear
    ? `${day} ${MONTHS_GENITIVE[monthIdx]} ${year}`
    : `${day} ${MONTHS_GENITIVE[monthIdx]}`;
}

export function normalizeSerialKey(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s\-_/\\.,]+/g, "");
}

function emptyContext() {
  return { batteryProductIds: [], models: [], slots: [] };
}

export async function fetchBatteryDocumentContext({
  documentType = "",
  documentId = "",
  productIds = [],
  signal,
} = {}) {
  const uniqueIds = [...new Set((productIds || []).filter((id) => typeof id === "string" && id.trim().length >= 32))];
  if (!uniqueIds.length && !documentId) return emptyContext();
  const response = await fetch("/api/batteries/document-context", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      documentType: documentType || "",
      documentId: documentId || "",
      productIds: uniqueIds,
    }),
    signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(payload?.message || "Не удалось загрузить серийные номера аккумуляторов.");
    err.status = response.status;
    err.code = payload?.code || "";
    throw err;
  }
  return {
    batteryProductIds: Array.isArray(payload?.batteryProductIds) ? payload.batteryProductIds : [],
    models: Array.isArray(payload?.models) ? payload.models : [],
    slots: Array.isArray(payload?.slots) ? payload.slots : [],
  };
}

/**
 * Create a live battery serials banner for any document form.
 * @param {object} opts
 * @param {"sale"|"writeoff"|"rmk"|"receipt"} opts.mode
 * @param {string} [opts.documentType]
 * @param {string} [opts.documentId]
 * @param {boolean} [opts.readOnly]
 * @param {boolean} [opts.allowSaveWithoutSerials]
 * @param {boolean} [opts.showOnlySelected]
 * @param {(productId: string) => void} [opts.onSelectProduct]
 * @param {() => void} [opts.onChange]
 */
export function createBatterySerialsBanner({
  mode = "sale",
  documentType = "",
  documentId = "",
  readOnly = false,
  allowSaveWithoutSerials = false,
  showOnlySelected = false,
  onSelectProduct = null,
  onChange = null,
} = {}) {
  const isReceipt = mode === "receipt";
  const host = node("div", undefined, "dg-battery-banner-host");
  host.hidden = true;

  let currentDocId = documentId || "";
  let isReadOnly = Boolean(readOnly);
  let dirty = false;
  let collapsed = false;
  let loading = false;
  let lastError = "";
  let contextUnavailable = false;
  let activeFetchController = null;
  let openDropdownEl = null;
  let openDropdownCleanup = null;
  /** @type {string|undefined} */
  let tableSelectedProductId = undefined;
  let manualSelectedProductId = "";
  let lastStructureKey = "";

  /** @type {Set<string>} */
  const knownCheckedProductIds = new Set();
  /** @type {Set<string>} */
  const batteryProductIds = new Set();
  /** @type {Map<string, any>} */
  const modelsByProductId = new Map();
  /** @type {Map<string, any>} key = `${productId}:${slot}` */
  const slotStateByKey = new Map();
  /** @type {Array<{productId: string, name: string, quantity: number, isBattery?: boolean}>} */
  let currentItems = [];
  /** @type {Array<{key: string, productId: string, name: string, slot: number, totalForProduct: number}>} */
  let visibleSlots = [];

  const closeDropdown = () => {
    if (openDropdownCleanup) {
      openDropdownCleanup();
      openDropdownCleanup = null;
    }
    if (openDropdownEl) {
      openDropdownEl.remove();
      openDropdownEl = null;
    }
  };

  const slotKey = (productId, slot) => `${productId}:${slot}`;

  const getOrCreateSlotState = (productId, slot) => {
    const key = slotKey(productId, slot);
    let state = slotStateByKey.get(key);
    if (!state) {
      state = {
        productId,
        slot,
        serialId: "",
        serial: "",
        manufactureDate: "",
        manufactureDateText: "",
        withoutSerial: false,
      };
      slotStateByKey.set(key, state);
    }
    return state;
  };

  const applyContext = (ctx, { resetDirty = false, checkedIds = null } = {}) => {
    if (!ctx || typeof ctx !== "object") return;
    if (Array.isArray(checkedIds)) {
      for (const id of checkedIds) knownCheckedProductIds.add(id);
    }
    if (Array.isArray(ctx.batteryProductIds)) {
      for (const id of ctx.batteryProductIds) {
        if (id) {
          batteryProductIds.add(id);
          knownCheckedProductIds.add(id);
        }
      }
    }
    if (Array.isArray(ctx.models)) {
      for (const model of ctx.models) {
        if (!model?.productId) continue;
        batteryProductIds.add(model.productId);
        knownCheckedProductIds.add(model.productId);
        modelsByProductId.set(model.productId, model);
      }
    }
    if (Array.isArray(ctx.slots)) {
      for (const s of ctx.slots) {
        if (!s?.productId || !s?.slot) continue;
        const key = slotKey(s.productId, s.slot);
        if (resetDirty || !slotStateByKey.has(key)) {
          slotStateByKey.set(key, {
            productId: s.productId,
            slot: Number(s.slot) || 1,
            serialId: s.serialId || "",
            serial: s.serial || "",
            manufactureDate: s.manufactureDate || "",
            manufactureDateText: s.manufactureDateText || formatManufactureDateRu(s.manufactureDate),
            withoutSerial: Boolean(s.withoutSerial),
          });
        }
      }
    }
    if (resetDirty) dirty = false;
    rebuildVisibleSlots();
    lastStructureKey = computeStructureKey();
    render();
  };

  const computeStructureKey = () => visibleSlots
    .map((vs) => `${vs.key}:${vs.name}:${vs.totalForProduct}`)
    .join("|");

  const getBatteryGroups = () => {
    const groups = [];
    const byId = new Map();
    for (const vs of visibleSlots) {
      let group = byId.get(vs.productId);
      if (!group) {
        group = {
          productId: vs.productId,
          name: vs.name,
          slots: [],
          filled: 0,
          total: 0,
        };
        byId.set(vs.productId, group);
        groups.push(group);
      }
      group.slots.push(vs);
      group.total += 1;
      if (isSlotComplete(vs)) group.filled += 1;
    }
    return groups;
  };

  const resolveActiveProductId = (groups) => {
    if (!groups.length) return "";
    if (manualSelectedProductId && groups.some((g) => g.productId === manualSelectedProductId)) {
      return manualSelectedProductId;
    }
    if (tableSelectedProductId && groups.some((g) => g.productId === tableSelectedProductId)) {
      return tableSelectedProductId;
    }
    if (showOnlySelected) {
      return "";
    }
    return (groups.find((g) => g.filled < g.total) || groups[0]).productId;
  };

  const rebuildVisibleSlots = () => {
    const qtyByProduct = new Map();
    const nameByProduct = new Map();
    for (const item of currentItems) {
      const pid = String(item?.productId || "").trim();
      if (!pid) continue;
      const isBat = item.isBattery === true || batteryProductIds.has(pid);
      if (!isBat) continue;
      if (item.isBattery === true) batteryProductIds.add(pid);
      const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
      if (qty <= 0) continue;
      qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
      if (item.name && !nameByProduct.has(pid)) nameByProduct.set(pid, String(item.name));
    }

    const next = [];
    for (const [productId, totalQty] of qtyByProduct.entries()) {
      const model = modelsByProductId.get(productId);
      const name = nameByProduct.get(productId) || model?.productName || "Аккумулятор";
      const capped = Math.min(totalQty, 200);
      for (let slot = 1; slot <= capped; slot += 1) {
        getOrCreateSlotState(productId, slot);
        next.push({
          key: slotKey(productId, slot),
          productId,
          name,
          slot,
          totalForProduct: capped,
        });
      }
    }
    visibleSlots = next;
  };

  const countWithoutSerialUsed = (productId, excludeKey = "") => {
    let count = 0;
    for (const vs of visibleSlots) {
      if (vs.productId !== productId || vs.key === excludeKey) continue;
      const st = slotStateByKey.get(vs.key);
      if (st?.withoutSerial) count += 1;
    }
    return count;
  };

  const getSelectedSerialIdsOtherThan = (excludeKey = "") => {
    const set = new Set();
    for (const vs of visibleSlots) {
      if (vs.key === excludeKey) continue;
      const st = slotStateByKey.get(vs.key);
      if (st && !st.withoutSerial && st.serialId) set.add(st.serialId);
    }
    return set;
  };

  const isSlotComplete = (vs) => {
    const st = slotStateByKey.get(vs.key);
    if (!st) return false;
    if (st.withoutSerial) return true;
    if (isReceipt) {
      return Boolean(st.serial?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(st.manufactureDate || ""));
    }
    return Boolean(st.serialId);
  };

  const validateForPost = () => {
    if (!visibleSlots.length) return "";
    if (loading) return "Подождите, загружаются серийные номера аккумуляторов…";
    const seenIds = new Set();
    const seenReceiptKeys = new Set();
    const withoutSerialByProduct = new Map();

    for (const vs of visibleSlots) {
      const st = slotStateByKey.get(vs.key);
      const label = vs.totalForProduct > 1 ? `${vs.name} (шт. ${vs.slot})` : vs.name;
      if (!st) {
        return `Укажите серийный номер для аккумулятора «${label}».`;
      }
      if (st.withoutSerial) {
        withoutSerialByProduct.set(vs.productId, (withoutSerialByProduct.get(vs.productId) || 0) + 1);
        continue;
      }
      if (isReceipt) {
        const cleanSerial = (st.serial || "").trim();
        if (!cleanSerial) {
          return `Укажите серийный номер для аккумулятора «${label}» или отметьте «Без серийника».`;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(st.manufactureDate || "")) {
          return `Укажите дату производства для аккумулятора «${label}» (${cleanSerial}).`;
        }
        const key = normalizeSerialKey(cleanSerial);
        if (!key) {
          return `Некорректный серийный номер для аккумулятора «${label}».`;
        }
        if (seenReceiptKeys.has(key)) {
          return `Серийный номер «${cleanSerial}» указан дважды в одном документе.`;
        }
        seenReceiptKeys.add(key);
      } else {
        if (!st.serialId) {
          return `Введите действительный серийный номер из наличия для аккумулятора «${label}».`;
        }
        if (seenIds.has(st.serialId)) {
          return `Нельзя указать один и тот же серийный номер дважды («${st.serial || label}»).`;
        }
        seenIds.add(st.serialId);
      }
    }

    if (!isReceipt) {
      for (const [productId, count] of withoutSerialByProduct.entries()) {
        const model = modelsByProductId.get(productId);
        const avail = Math.max(0, Number(model?.withoutSerialAvailable ?? 0));
        if (count > avail) {
          const name = model?.productName || "Аккумулятор";
          return avail <= 0
            ? `Для «${name}» все аккумуляторы на складе имеют серийный номер — продажа/списание без серийника запрещены.`
            : `Для «${name}» доступно без серийника только ${avail} шт. (указано ${count}).`;
        }
      }
    }
    return "";
  };

  const getSlotsPayload = () => {
    const result = [];
    for (const vs of visibleSlots) {
      const st = slotStateByKey.get(vs.key);
      if (!st) continue;
      if (st.withoutSerial) {
        result.push({
          productId: vs.productId,
          slot: vs.slot,
          withoutSerial: true,
        });
      } else if (isReceipt) {
        const cleanSerial = (st.serial || "").trim();
        const mDate = /^\d{4}-\d{2}-\d{2}$/.test(st.manufactureDate || "") ? st.manufactureDate : "";
        if (cleanSerial || mDate) {
          result.push({
            productId: vs.productId,
            slot: vs.slot,
            ...(cleanSerial ? { serial: cleanSerial } : {}),
            ...(mDate ? { manufactureDate: mDate } : {}),
            withoutSerial: false,
          });
        }
      } else if (st.serialId) {
        result.push({
          productId: vs.productId,
          slot: vs.slot,
          serialId: st.serialId,
          ...(st.serial ? { serial: st.serial } : {}),
          withoutSerial: false,
        });
      }
    }
    return result;
  };

  const openSerialPickerDropdown = (anchorInput, vs, onPick) => {
    closeDropdown();
    const model = modelsByProductId.get(vs.productId);
    const allSerials = Array.isArray(model?.availableSerials) ? model.availableSerials : [];
    const usedElsewhere = getSelectedSerialIdsOtherThan(vs.key);

    const dropdown = node("div", undefined, "dg-battery-picker-dropdown");
    dropdown.setAttribute("role", "listbox");
    document.body.append(dropdown);
    openDropdownEl = dropdown;

    let activeIdx = 0;
    let filtered = [];

    const paintOptions = () => {
      const query = (anchorInput.value || "").trim().toLowerCase();
      const queryKey = normalizeSerialKey(query);
      filtered = allSerials.filter((item) => {
        if (usedElsewhere.has(item.id)) return false;
        if (!query) return true;
        const serialLower = String(item.serial || "").toLowerCase();
        const mfgLower = String(item.manufactureDateText || "").toLowerCase();
        return serialLower.includes(query)
          || (queryKey && normalizeSerialKey(item.serial).includes(queryKey))
          || mfgLower.includes(query);
      });
      if (activeIdx >= filtered.length) activeIdx = 0;

      dropdown.replaceChildren();
      if (!filtered.length) {
        const emptyMsg = allSerials.length === 0
          ? "Нет доступных серийных номеров на складе"
          : usedElsewhere.size >= allSerials.length
            ? "Все серийники на складе уже выбраны в других строках"
            : "Ничего не найдено по запросу";
        dropdown.append(node("div", emptyMsg, "dg-battery-picker-empty"));
      } else {
        const frag = document.createDocumentFragment();
        filtered.forEach((item, idx) => {
          const opt = node("button", undefined, `dg-battery-picker-option${idx === activeIdx ? " is-active" : ""}`);
          opt.type = "button";
          opt.setAttribute("role", "option");
          opt.setAttribute("aria-selected", String(idx === activeIdx));

          const left = node("span", undefined, "dg-battery-picker-option__main");
          left.append(node("strong", item.serial, "dg-battery-picker-option__serial"));
          if (item.isCurrentDoc) {
            left.append(node("span", "в этом док.", "dg-battery-picker-option__tag"));
          }
          const mfgText = item.manufactureDateText || formatManufactureDateRu(item.manufactureDate);
          const right = node(
            "span",
            mfgText ? `Произв.: ${mfgText}` : "Дата произв. не указана",
            "dg-battery-picker-option__mfg",
          );
          opt.append(left, right);
          opt.addEventListener("mousedown", (e) => {
            e.preventDefault();
            onPick(item);
            closeDropdown();
          });
          frag.append(opt);
        });
        dropdown.append(frag);
      }
      positionFloatingDropdown(dropdown, anchorInput, {
        minWidth: 340,
        maxWidth: 520,
        preferredMaxHeight: 260,
      });
    };

    const onInput = () => {
      activeIdx = 0;
      paintOptions();
    };
    const onKeyDown = (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx + 1) % filtered.length;
          paintOptions();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
          paintOptions();
        }
      } else if (e.key === "Enter") {
        if (filtered.length && filtered[activeIdx]) {
          e.preventDefault();
          onPick(filtered[activeIdx]);
          closeDropdown();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeDropdown();
      }
    };
    const onDocMouseDown = (e) => {
      if (!dropdown.contains(e.target) && e.target !== anchorInput) {
        closeDropdown();
      }
    };
    const onScrollOrResize = () => {
      if (!dropdown.hidden) {
        positionFloatingDropdown(dropdown, anchorInput, {
          minWidth: 340,
          maxWidth: 520,
          preferredMaxHeight: 260,
        });
      }
    };

    anchorInput.addEventListener("input", onInput);
    anchorInput.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onDocMouseDown, true);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);

    openDropdownCleanup = () => {
      anchorInput.removeEventListener("input", onInput);
      anchorInput.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onDocMouseDown, true);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };

    paintOptions();
  };

  const markChanged = () => {
    dirty = true;
    onChange?.();
  };

  const render = () => {
    closeDropdown();
    if (!visibleSlots.length && !loading) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    host.hidden = false;
    const total = visibleSlots.length;
    const filled = visibleSlots.filter(isSlotComplete).length;
    const allReady = total > 0 && filled === total && !loading && !lastError;
    const groups = getBatteryGroups();
    const activeProductId = resolveActiveProductId(groups);
    const activeGroup = groups.find((g) => g.productId === activeProductId) || null;
    const showTabs = showOnlySelected || groups.length > 1;

    const banner = node(
      "div",
      undefined,
      `dg-doc-lock-banner dg-battery-banner${allReady ? " is-ready" : ""}${collapsed ? " is-collapsed" : ""}`,
    );
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Серийные номера аккумуляторов");

    const topRow = node("div", undefined, "dg-battery-banner__top");
    const iconBox = node("span", undefined, "dg-doc-lock-banner__icon dg-battery-banner__icon");
    iconBox.append(svgIcon(BATTERY_ICON_PATHS, "dg-doc-lock-banner__svg"));

    const body = node("div", undefined, "dg-doc-lock-banner__body");
    const head = node("div", undefined, "dg-doc-lock-banner__head");

    const titleText = loading
      ? "Проверка серийных номеров аккумуляторов…"
      : allReady
        ? `Серийные номера АКБ заполнены (${filled} из ${total})`
        : isReceipt
          ? `Укажите серийные номера и дату производства АКБ (${filled} из ${total})`
          : `Требуется указать серийный номер аккумулятора (${filled} из ${total})`;
    head.append(node("span", titleText, "dg-doc-lock-banner__title"));

    const pillText = loading
      ? "Загрузка"
      : allReady
        ? "Готово"
        : "Обязательно";
    head.append(node("span", pillText, "dg-doc-lock-banner__pill"));
    body.append(head);

    let subText = "";
    if (lastError) {
      subText = lastError;
    } else if (showOnlySelected && !activeGroup && total > 0) {
      subText = "Выделите строку с АКБ в таблице или нажмите на модель ниже, чтобы заполнить серийные номера.";
    } else if (isReceipt) {
      subText = "Введите серийник и дату производства для каждого АКБ. После проведения они сразу поступят на склад. Для АКБ со сбитым номером отметьте «Без серийника».";
    } else if (allowSaveWithoutSerials) {
      subText = "Введите серийный номер полностью (дата производства определится автоматически). Черновик можно записать, но проведение без серийного номера заблокировано.";
    } else {
      subText = "Введите серийный номер полностью. Дата производства отобразится сразу после совпадения со складом.";
    }
    body.append(node("span", subText, "dg-doc-lock-banner__text"));

    const actions = node("div", undefined, "dg-doc-lock-banner__actions");
    if (total > 0) {
      const toggleBtn = node("button", collapsed ? "Развернуть" : "Свернуть", "dg-btn dg-btn--xs dg-doc-lock-banner__retry");
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        collapsed = !collapsed;
        render();
      });
      actions.append(toggleBtn);
    }

    topRow.append(iconBox, body, actions);
    banner.append(topRow);

    if (!collapsed && total > 0) {
      if (showTabs && groups.length > 0) {
        const tabsBar = node("div", undefined, "dg-battery-banner__tabs");
        tabsBar.setAttribute("role", "tablist");
        tabsBar.setAttribute("aria-label", "Аккумуляторы в документе");

        for (const g of groups) {
          const isActive = g.productId === activeProductId;
          const isComplete = g.total > 0 && g.filled === g.total;
          const tabBtn = node(
            "button",
            undefined,
            `dg-battery-tab${isActive ? " is-active" : ""}${isComplete ? " is-complete" : ""}`,
          );
          tabBtn.type = "button";
          tabBtn.dataset.productId = g.productId;
          tabBtn.setAttribute("role", "tab");
          tabBtn.setAttribute("aria-selected", String(isActive));
          tabBtn.title = g.name;

          tabBtn.append(
            node("span", g.name, "dg-battery-tab__name"),
            node("span", isComplete ? `✓ ${g.filled}/${g.total}` : `${g.filled}/${g.total}`, "dg-battery-tab__count"),
          );
          tabBtn.addEventListener("click", () => {
            manualSelectedProductId = g.productId;
            onSelectProduct?.(g.productId);
            render();
          });
          tabsBar.append(tabBtn);
        }
        banner.append(tabsBar);
      }

      if (activeGroup) {
        const slotsList = node("div", undefined, "dg-battery-banner__slots");

        for (const vs of activeGroup.slots) {
          const st = getOrCreateSlotState(vs.productId, vs.slot);
          const model = modelsByProductId.get(vs.productId);
          const complete = isSlotComplete(vs);

          const row = node("div", undefined, `dg-battery-slot${complete ? " is-filled" : ""}${showTabs ? " is-compact-label" : ""}`);
          row.dataset.productId = vs.productId;
          row.dataset.slot = String(vs.slot);

          const labelWrap = node("div", undefined, "dg-battery-slot__product");
          if (showTabs) {
            labelWrap.append(node("span", `#${vs.slot}`, "dg-battery-slot__index"));
          } else {
            const nameEl = node("span", vs.name, "dg-battery-slot__name");
            nameEl.title = vs.name;
            labelWrap.append(nameEl);
            if (vs.totalForProduct > 1) {
              labelWrap.append(node("span", `#${vs.slot}`, "dg-battery-slot__index"));
            }
          }
          row.append(labelWrap);

          const controls = node("div", undefined, "dg-battery-slot__controls");

          if (isReceipt) {
            const inputWrap = node("div", undefined, "dg-battery-slot__input-wrap");
            const serialInput = node("input", undefined, "dg-battery-slot__input");
            serialInput.type = "text";
            serialInput.maxLength = 150;
            serialInput.autocomplete = "off";
            serialInput.placeholder = st.withoutSerial ? "Без серийного номера" : "Серийный номер АКБ…";
            serialInput.value = st.withoutSerial ? "" : (st.serial || "");
            serialInput.disabled = isReadOnly || st.withoutSerial;
            serialInput.setAttribute("aria-label", `Серийный номер для ${vs.name} #${vs.slot}`);
            serialInput.addEventListener("input", () => {
              st.serial = serialInput.value;
              markChanged();
              row.classList.toggle("is-filled", isSlotComplete(vs));
              updateHeaderStatusOnly(banner);
            });
            inputWrap.append(serialInput);

            const dateWrap = node("label", undefined, "dg-battery-slot__date-wrap");
            dateWrap.append(node("span", "Произв.:", "dg-battery-slot__date-label"));
            const dateInput = node("input", undefined, "dg-battery-slot__date");
            dateInput.type = "date";
            dateInput.value = st.withoutSerial ? "" : (st.manufactureDate || "");
            dateInput.disabled = isReadOnly || st.withoutSerial;
            dateInput.required = !st.withoutSerial;
            dateInput.setAttribute("aria-label", `Дата производства для ${vs.name} #${vs.slot}`);
            const datePreview = node(
              "span",
              !st.withoutSerial && st.manufactureDate ? formatManufactureDateRu(st.manufactureDate) : "",
              "dg-battery-slot__mfg-chip",
            );
            datePreview.hidden = !datePreview.textContent;
            dateInput.addEventListener("change", () => {
              st.manufactureDate = dateInput.value || "";
              st.manufactureDateText = formatManufactureDateRu(st.manufactureDate);
              datePreview.textContent = st.manufactureDateText;
              datePreview.hidden = !st.manufactureDateText;
              markChanged();
              row.classList.toggle("is-filled", isSlotComplete(vs));
              updateHeaderStatusOnly(banner);
            });
            dateWrap.append(dateInput);

            const noSerialLabel = node("label", undefined, "dg-battery-slot__noserial");
            const noSerialCheck = node("input");
            noSerialCheck.type = "checkbox";
            noSerialCheck.checked = Boolean(st.withoutSerial);
            noSerialCheck.disabled = isReadOnly;
            noSerialCheck.addEventListener("change", () => {
              st.withoutSerial = noSerialCheck.checked;
              if (st.withoutSerial) {
                st.serialId = "";
                st.serial = "";
                st.manufactureDate = "";
                st.manufactureDateText = "";
              }
              markChanged();
              render();
            });
            noSerialLabel.append(noSerialCheck, node("span", "Без серийника"));

            controls.append(inputWrap, dateWrap, datePreview, noSerialLabel);
          } else {
            // Sale / WriteOff / RMK mode: exact manual input (no dropdown to prevent accidental wrong picks)
            const inputWrap = node("div", undefined, "dg-battery-slot__picker-wrap");
            const pickerInput = node("input", undefined, "dg-battery-slot__input dg-battery-slot__picker-input");
            pickerInput.type = "text";
            pickerInput.maxLength = 150;
            pickerInput.autocomplete = "off";
            pickerInput.setAttribute("aria-label", `Серийный номер для ${vs.name} #${vs.slot}`);
            pickerInput.placeholder = st.withoutSerial
              ? "Без серийного номера"
              : "Введите серийный номер полностью…";
            pickerInput.value = st.withoutSerial ? "" : (st.serial || "");
            pickerInput.disabled = isReadOnly || st.withoutSerial;

            const statusSlotEl = node("span", "", "dg-battery-slot__hint");

            const syncStatusEl = (duplicateHit = false) => {
              if (st.withoutSerial) {
                statusSlotEl.hidden = true;
                return;
              }
              if (st.serialId) {
                const mfgText = st.manufactureDateText || formatManufactureDateRu(st.manufactureDate);
                statusSlotEl.className = "dg-battery-slot__mfg-chip is-selected";
                statusSlotEl.textContent = mfgText ? `Произв.: ${mfgText}` : "Дата произв. не указана";
                statusSlotEl.hidden = false;
                return;
              }
              const typed = (st.serial || "").trim();
              if (duplicateHit) {
                statusSlotEl.className = "dg-battery-slot__hint is-warn";
                statusSlotEl.textContent = "Уже указан в другой строке";
                statusSlotEl.hidden = false;
                return;
              }
              if (typed) {
                statusSlotEl.className = "dg-battery-slot__hint is-warn";
                statusSlotEl.textContent = "Не найден на складе";
                statusSlotEl.hidden = false;
                return;
              }
              if (model) {
                const availCount = Math.max(
                  0,
                  (Array.isArray(model.availableSerials) ? model.availableSerials.length : 0)
                    - getSelectedSerialIdsOtherThan(vs.key).size,
                );
                statusSlotEl.className = `dg-battery-slot__hint${availCount === 0 ? " is-warn" : ""}`;
                statusSlotEl.textContent = availCount > 0
                  ? `Доступно серийников: ${availCount}`
                  : "Нет свободных серийников";
                statusSlotEl.hidden = false;
              } else {
                statusSlotEl.hidden = true;
              }
            };

            const matchExactSerial = (rawValue) => {
              const raw = String(rawValue || "").trim();
              const key = normalizeSerialKey(raw);
              const upper = raw.toUpperCase();
              const allSerials = Array.isArray(model?.availableSerials) ? model.availableSerials : [];
              const usedElsewhere = getSelectedSerialIdsOtherThan(vs.key);
              let duplicateHit = false;
              let matched = null;
              if (key) {
                for (const s of allSerials) {
                  const sKey = s.key || normalizeSerialKey(s.serial);
                  const sUpper = String(s.serial || "").trim().toUpperCase();
                  if (sKey === key || sUpper === upper) {
                    if (usedElsewhere.has(s.id)) {
                      duplicateHit = true;
                    } else {
                      matched = s;
                      break;
                    }
                  }
                }
              }
              if (matched) {
                st.serialId = matched.id;
                st.serial = matched.serial;
                st.manufactureDate = matched.manufactureDate || "";
                st.manufactureDateText = matched.manufactureDateText || formatManufactureDateRu(matched.manufactureDate);
                st.withoutSerial = false;
              } else {
                st.serialId = "";
                st.serial = rawValue;
                st.manufactureDate = "";
                st.manufactureDateText = "";
              }
              markChanged();
              row.classList.toggle("is-filled", isSlotComplete(vs));
              syncStatusEl(duplicateHit);
              updateHeaderStatusOnly(banner);
              return Boolean(matched);
            };

            if (!isReadOnly && !st.withoutSerial) {
              pickerInput.addEventListener("input", () => {
                matchExactSerial(pickerInput.value);
              });
              pickerInput.addEventListener("change", () => {
                if (st.serialId && pickerInput.value !== st.serial) {
                  pickerInput.value = st.serial;
                }
              });
            }

            inputWrap.append(pickerInput);
            if (!isReadOnly && !st.withoutSerial && (st.serialId || st.serial)) {
              const clearBtn = node("button", "×", "dg-battery-slot__clear");
              clearBtn.type = "button";
              clearBtn.title = "Очистить серийный номер";
              clearBtn.setAttribute("aria-label", "Очистить серийный номер");
              clearBtn.addEventListener("click", () => {
                st.serialId = "";
                st.serial = "";
                st.manufactureDate = "";
                st.manufactureDateText = "";
                markChanged();
                render();
              });
              inputWrap.append(clearBtn);
            }

            controls.append(inputWrap);
            syncStatusEl(false);
            controls.append(statusSlotEl);

            const usedOtherNoSerial = countWithoutSerialUsed(vs.productId, vs.key);
            const availNoSerial = Math.max(0, Number(model?.withoutSerialAvailable ?? 0) - usedOtherNoSerial);
            const canCheckNoSerial = st.withoutSerial || availNoSerial > 0;

            const noSerialLabel = node(
              "label",
              undefined,
              `dg-battery-slot__noserial${!canCheckNoSerial ? " is-disabled" : ""}`,
            );
            noSerialLabel.title = canCheckNoSerial
              ? `Доступно без серийного номера: ${availNoSerial + (st.withoutSerial ? 1 : 0)} шт.`
              : "На складе нет аккумуляторов этой модели без серийного номера";
            const noSerialCheck = node("input");
            noSerialCheck.type = "checkbox";
            noSerialCheck.checked = Boolean(st.withoutSerial);
            noSerialCheck.disabled = isReadOnly || !canCheckNoSerial;
            noSerialCheck.addEventListener("change", () => {
              st.withoutSerial = noSerialCheck.checked;
              if (st.withoutSerial) {
                st.serialId = "";
                st.serial = "";
                st.manufactureDate = "";
                st.manufactureDateText = "";
              }
              markChanged();
              render();
            });
            const labelSpan = node(
              "span",
              availNoSerial > 0 && !st.withoutSerial
                ? `Без серийника (${availNoSerial})`
                : "Без серийника",
            );
            noSerialLabel.append(noSerialCheck, labelSpan);
            controls.append(noSerialLabel);
          }

          row.append(controls);
          slotsList.append(row);
        }

        banner.append(slotsList);
      }
    }

    host.replaceChildren(banner);
  };

  const updateHeaderStatusOnly = (banner) => {
    const total = visibleSlots.length;
    const filled = visibleSlots.filter(isSlotComplete).length;
    const allReady = total > 0 && filled === total && !loading && !lastError;
    banner.classList.toggle("is-ready", allReady);
    const titleEl = banner.querySelector(".dg-doc-lock-banner__title");
    const pillEl = banner.querySelector(".dg-doc-lock-banner__pill");
    if (titleEl) {
      titleEl.textContent = allReady
        ? `Серийные номера АКБ заполнены (${filled} из ${total})`
        : isReceipt
          ? `Укажите серийные номера и дату производства АКБ (${filled} из ${total})`
          : `Требуется указать серийный номер аккумулятора (${filled} из ${total})`;
    }
    if (pillEl) {
      pillEl.textContent = allReady ? "Готово" : "Обязательно";
    }
    const groups = getBatteryGroups();
    for (const g of groups) {
      const tabEl = banner.querySelector(`.dg-battery-tab[data-product-id="${CSS.escape(g.productId)}"]`);
      if (!tabEl) continue;
      const isComplete = g.total > 0 && g.filled === g.total;
      tabEl.classList.toggle("is-complete", isComplete);
      const countEl = tabEl.querySelector(".dg-battery-tab__count");
      if (countEl) {
        countEl.textContent = isComplete ? `✓ ${g.filled}/${g.total}` : `${g.filled}/${g.total}`;
      }
    }
  };

  const syncItems = async (items, { fetchMissing = true } = {}) => {
    currentItems = Array.isArray(items) ? items : [];
    const idsToCheck = [];
    for (const item of currentItems) {
      const pid = String(item?.productId || "").trim();
      if (!pid || pid.length < 32) continue;
      if (item.isBattery === false) {
        knownCheckedProductIds.add(pid);
        continue;
      }
      if (item.isBattery === true) {
        batteryProductIds.add(pid);
        if (!modelsByProductId.has(pid) && !contextUnavailable) {
          idsToCheck.push(pid);
        }
        continue;
      }
      if (!knownCheckedProductIds.has(pid) && !contextUnavailable) {
        idsToCheck.push(pid);
      }
    }

    rebuildVisibleSlots();
    if (manualSelectedProductId && !visibleSlots.some((vs) => vs.productId === manualSelectedProductId)) {
      manualSelectedProductId = "";
    }
    const nextStructureKey = computeStructureKey();
    const visibilityMismatch = (visibleSlots.length > 0 && host.hidden)
      || (visibleSlots.length === 0 && !host.hidden && !loading);
    if (nextStructureKey !== lastStructureKey || visibilityMismatch) {
      lastStructureKey = nextStructureKey;
      render();
    }

    const uniqueMissing = [...new Set(idsToCheck)];
    if (!fetchMissing || !uniqueMissing.length) return;

    activeFetchController?.abort();
    const controller = new AbortController();
    activeFetchController = controller;
    loading = true;
    lastError = "";
    if (visibleSlots.length > 0) render();

    try {
      const ctx = await fetchBatteryDocumentContext({
        documentType,
        documentId: currentDocId,
        productIds: uniqueMissing,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      loading = false;
      applyContext(ctx, { checkedIds: uniqueMissing });
    } catch (error) {
      if (controller.signal.aborted) return;
      loading = false;
      if (error?.code === "worker_upgrade_required" || error?.status === 503 || error?.status === 403) {
        contextUnavailable = true;
      } else {
        lastError = error instanceof Error ? error.message : "Не удалось загрузить серийники АКБ.";
      }
      render();
    }
  };

  const setSelectedProduct = (productId) => {
    const normalized = String(productId || "").trim();
    if (normalized === tableSelectedProductId && !manualSelectedProductId) return;
    const groups = getBatteryGroups();
    const prevActive = resolveActiveProductId(groups);
    tableSelectedProductId = normalized;
    manualSelectedProductId = "";
    const nextActive = resolveActiveProductId(groups);
    if (nextActive !== prevActive) {
      render();
    }
  };

  const revealFirstIncomplete = () => {
    const groups = getBatteryGroups();
    if (!groups.length) return;
    const target = groups.find((g) => g.filled < g.total) || groups[0];
    collapsed = false;
    manualSelectedProductId = target.productId;
    render();
    host.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    const firstEmptyInput = host.querySelector(".dg-battery-slot:not(.is-filled) .dg-battery-slot__input:not(:disabled)");
    firstEmptyInput?.focus?.();
  };

  return {
    element: host,
    applyContext,
    syncItems,
    setSelectedProduct,
    revealFirstIncomplete,
    setDocumentId(nextId) {
      currentDocId = nextId || "";
    },
    setReadOnly(flag) {
      isReadOnly = Boolean(flag);
      render();
    },
    getSlotsPayload,
    validateForPost,
    hasBatteries: () => visibleSlots.length > 0,
    isDirty: () => dirty,
    resetDirty: () => { dirty = false; },
    clear() {
      currentItems = [];
      visibleSlots = [];
      slotStateByKey.clear();
      manualSelectedProductId = "";
      lastStructureKey = "";
      dirty = false;
      lastError = "";
      render();
    },
    destroy() {
      closeDropdown();
      activeFetchController?.abort();
      host.replaceChildren();
    },
  };
}
