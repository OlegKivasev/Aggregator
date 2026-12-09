import { escapeHtml } from "./result-formatting.js";
import { setupTabCloseMenu } from "./tab-close-menu.js";
import { cartIndicatorItems, cartTabItems, moveCartItems, normalizeCartTabs, reorderCartTab } from "./cart-tab-state.js";

const storageKey = "autoservice.cartTabs";
const migratedKey = "autoservice.cartTabs.shared";

export const setupCartTabs = ({ modal, supplierNames, getCart, getSelectedIds, isLocked, onChange, notify, api }) => {
  const strip = modal.querySelector("#cart-tabs");
  const options = document.createElement("div");
  options.className = "cart-tab-options";
  options.hidden = true;
  options.innerHTML = `<label class="cart-tab-option"><input type="checkbox" id="cart-tab-exclude"> Не показывать товары этой вкладки в «Все»</label>
    <label class="cart-tab-option"><input type="checkbox" id="cart-tab-exclude-indicator"> Не отображать в общей индикации</label>`;
  strip.after(options);
  const exclude = options.querySelector("#cart-tab-exclude");
  const excludeIndicator = options.querySelector("#cart-tab-exclude-indicator");
  const menu = document.createElement("div");
  menu.id = "cart-tab-context-menu";
  menu.className = "tab-context-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  menu.innerHTML = `<button type="button" id="cart-tab-rename" role="menuitem">Переименовать вкладку</button>
    <div class="tab-close-control">
      <button type="button" data-tab-close-toggle role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="cart-tab-close-submenu">Закрыть <span aria-hidden="true">›</span></button>
      <div class="tab-close-submenu" id="cart-tab-close-submenu" role="menu" aria-label="Закрыть вкладки корзины" hidden>
        <button type="button" data-tab-close-action="current" role="menuitem">Закрыть вкладку</button>
        <button type="button" data-tab-close-action="others" role="menuitem">Закрыть все, кроме выделенной</button>
        <button type="button" data-tab-close-action="right" role="menuitem">Закрыть все правее</button>
        <button type="button" data-tab-close-action="left" role="menuitem">Закрыть все левее</button>
      </div>
    </div>`;
  modal.append(menu);
  const rename = document.createElement("dialog");
  rename.id = "cart-tab-rename-dialog";
  rename.className = "cart-modal cart-tab-rename-dialog";
  rename.setAttribute("aria-labelledby", "cart-tab-rename-title");
  rename.innerHTML = `<form><h3 id="cart-tab-rename-title">Название вкладки</h3>
    <input id="cart-tab-name" aria-label="Название вкладки" maxlength="100" required>
    <div class="cart-confirm-actions"><button type="button" class="btn btn-light" id="cart-tab-rename-cancel">Отмена</button>
      <button type="submit" class="btn btn-primary">Сохранить</button></div></form>`;
  document.body.append(rename);
  const nameInput = rename.querySelector("input");
  let customTabs = [];
  let confirmedTabs = [];
  let revision = 0;
  let loaded = false;
  let saving = false;
  let loading = null;
  let pendingSave = Promise.resolve();
  let migrationPending = false;
  let activeId = "all";
  let contextId = null;
  let renameId = null;
  let drag = null;
  let dragBlocked = false;
  let stripHtml = "";
  const locked = () => isLocked() || saving || !loaded || Boolean(loading);
  const getItems = (tabId = activeId) => cartTabItems(getCart()?.items ?? [], customTabs, tabId);
  const getIndicatorItems = () => cartIndicatorItems(getCart()?.items ?? [], customTabs);
  const getName = () => customTabs.find((tab) => tab.id === activeId)?.name ?? supplierNames[activeId] ?? "Все";
  const getSupplier = () => Object.hasOwn(supplierNames, activeId) ? activeId : "all";
  const focusActive = () => strip.querySelector('[aria-selected="true"]')?.focus();
  const request = (method = "GET", body) => api("/api/cart/tabs" + (method === "POST" ? "/import" : ""), {
    method, signal: AbortSignal.timeout(15_000), ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const applyState = (state) => {
    const tabs = normalizeCartTabs({ version: 1, tabs: state?.tabs });
    if (!Number.isSafeInteger(state?.revision) || state.revision < 0 || !Array.isArray(state.tabs)
      || tabs.length !== state.tabs.length || tabs.some((tab, index) => typeof state.tabs[index].excludeFromAll !== "boolean"
        || tab.itemIds.length !== state.tabs[index].itemIds.length)) throw new Error("Некорректные вкладки корзины.");
    revision = state.revision;
    customTabs = tabs;
    confirmedTabs = structuredClone(tabs);
    loaded = true;
    if (migrationPending) return;
    try {
      localStorage.setItem(migratedKey, "true");
      localStorage.setItem(storageKey, JSON.stringify({ version: 1, tabs }));
    } catch { /* Browser storage is only a cache; the shared server state is already saved. */ }
  };
  const load = () => {
    if (loading) return loading;
    loading = (async () => {
      await pendingSave;
      let state = await request();
      if (!loaded || migrationPending) {
        let legacy = [];
        try {
          const stored = localStorage.getItem(storageKey);
          if (localStorage.getItem(migratedKey) !== "true" && stored && stored.length <= 256_000) {
            legacy = normalizeCartTabs(JSON.parse(stored));
          }
        } catch { /* Invalid or unavailable local storage must not prevent shared cart use. */ }
        if (legacy.length) {
          migrationPending = true;
          try {
            state = await request("POST", { version: 1, tabs: legacy });
            migrationPending = false;
          } catch (error) {
            // Keep the local source for another attempt; shared tabs remain usable.
            notify(`Не удалось перенести старые вкладки. ${error.message}`, true);
          }
        }
      }
      applyState(state);
    })().finally(() => { loading = null; onChange(); });
    return loading;
  };
  const persist = ({ tabActivated = false } = {}) => {
    saving = true;
    const tabs = customTabs;
    onChange();
    pendingSave = (async () => {
      try { applyState(await request("PUT", { revision, tabs })); }
      catch (error) {
        try { applyState(await request()); }
        catch { customTabs = confirmedTabs; loaded = false; /* Reload is required before further edits. */ }
        notify(error.name === "TimeoutError" ? "Сервер не ответил. Проверьте вкладки после обновления корзины." : error.message, true);
      } finally { saving = false; onChange(tabActivated ? { tabActivated: true } : undefined); }
    })();
  };
  const hideMenu = (restoreFocus = false) => {
    closeMenu.hide();
    menu.hidden = true;
    if (restoreFocus) strip.querySelector(`[data-cart-supplier="${contextId}"]`)?.focus();
    contextId = null;
  };
  const closeTabs = (ids) => {
    if (locked()) return;
    const closing = customTabs.filter((tab) => ids.includes(tab.id));
    if (!closing.length) return;
    const closedIds = closing.map((tab) => tab.id);
    const revealedHidden = closing.some((tab) => tab.excludeFromAll && tab.itemIds.length > 0);
    const activeChanged = closedIds.includes(activeId);
    customTabs = customTabs.filter((tab) => !closedIds.includes(tab.id));
    if (activeChanged) activeId = "all";
    hideMenu();
    persist({ tabActivated: activeChanged || revealedHidden });
    onChange();
    focusActive();
  };
  const closeMenu = setupTabCloseMenu(menu, { getTabs: () => customTabs, getSelectedId: () => contextId, closeTabs });
  const showMenu = (tab, x, y) => {
    if (locked() || !customTabs.some((item) => item.id === tab.dataset.cartSupplier)) return;
    contextId = tab.dataset.cartSupplier;
    closeMenu.refresh();
    menu.hidden = false;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - bounds.height - 8))}px`;
    menu.querySelector("button").focus();
  };
  const openRename = (id) => {
    if (locked()) return;
    const tab = customTabs.find((item) => item.id === id);
    if (!tab) return;
    renameId = id;
    nameInput.value = tab.name;
    hideMenu();
    rename.showModal();
    nameInput.select();
  };
  menu.querySelector("#cart-tab-rename").addEventListener("click", () => openRename(contextId));
  rename.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name || locked()) return;
    customTabs = customTabs.map((tab) => tab.id === renameId ? { ...tab, name } : tab);
    persist();
    rename.close();
    onChange();
    focusActive();
  });
  rename.querySelector("#cart-tab-rename-cancel").addEventListener("click", () => rename.close());
  rename.addEventListener("close", () => { renameId = null; focusActive(); });
  exclude.addEventListener("change", () => {
    if (locked()) return;
    customTabs = customTabs.map((tab) => tab.id === activeId ? { ...tab, excludeFromAll: exclude.checked } : tab);
    persist();
    onChange();
  });
  excludeIndicator.addEventListener("change", () => {
    if (locked()) return;
    customTabs = customTabs.map((tab) => tab.id === activeId ? { ...tab, excludeFromIndicator: excludeIndicator.checked } : tab);
    persist();
    onChange();
  });
  strip.addEventListener("click", (event) => {
    if (locked()) return;
    const close = event.target.closest("[data-cart-close-tab]");
    if (close) return closeTabs([close.dataset.cartCloseTab]);
    let tabActivated = false;
    if (event.target.closest("#cart-new-tab")) {
      if (customTabs.length >= 100) return notify("Можно создать не более 100 вкладок корзины.", true);
      let number = 1;
      while (customTabs.some((tab) => tab.name === `Вкладка ${number}`)) number++;
      activeId = `custom-${crypto.randomUUID()}`;
      customTabs.push({ id: activeId, name: `Вкладка ${number}`, excludeFromAll: false, excludeFromIndicator: false, itemIds: [] });
      persist();
    } else {
      const tab = event.target.closest(".cart-tab");
      if (!tab) return;
      tabActivated = tab.dataset.cartSupplier !== activeId;
      activeId = tab.dataset.cartSupplier;
    }
    hideMenu();
    onChange(tabActivated ? { tabActivated: true } : undefined);
    focusActive();
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  strip.addEventListener("dblclick", (event) => {
    const tab = event.target.closest(".cart-tab");
    if (tab) openRename(tab.dataset.cartSupplier);
  });
  strip.addEventListener("contextmenu", (event) => {
    const tab = event.target.closest(".cart-tab");
    if (!tab) return;
    event.preventDefault();
    showMenu(tab, event.clientX, event.clientY);
  });
  strip.addEventListener("keydown", (event) => {
    const tab = event.target.closest(".cart-tab");
    if (!tab || locked()) return;
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
      event.preventDefault();
      const bounds = tab.getBoundingClientRect();
      showMenu(tab, bounds.left, bounds.bottom);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Delete"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Delete") return closeTabs([tab.dataset.cartSupplier]);
    const buttons = [...strip.querySelectorAll(".cart-tab")];
    const current = buttons.indexOf(tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    const nextId = buttons[next].dataset.cartSupplier;
    const tabActivated = nextId !== activeId;
    activeId = nextId;
    hideMenu();
    onChange(tabActivated ? { tabActivated: true } : undefined);
    focusActive();
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  modal.addEventListener("pointerdown", (event) => {
    dragBlocked = Boolean(event.target.closest?.("#cart-items input, #cart-items button, #cart-items a"));
    if (!menu.contains(event.target)) hideMenu();
  });
  window.addEventListener("pointerup", () => { dragBlocked = false; });
  window.addEventListener("pointercancel", () => { dragBlocked = false; });
  modal.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) { event.preventDefault(); event.stopPropagation(); hideMenu(true); }
  });
  modal.addEventListener("close", () => { hideMenu(); clearDrag(); });
  window.addEventListener("resize", () => hideMenu());
  modal.querySelector(".cart-content").addEventListener("scroll", () => hideMenu());
  strip.addEventListener("scroll", () => hideMenu());

  const clearPreview = () => {
    for (const node of strip.querySelectorAll(".is-drop-target, .is-drop-before, .is-drop-after")) {
      node.classList.remove("is-drop-target", "is-drop-before", "is-drop-after");
    }
  };
  const clearDrag = () => {
    drag = null;
    dragBlocked = false;
    clearPreview();
    for (const node of modal.querySelectorAll(".is-cart-dragging")) node.classList.remove("is-cart-dragging");
  };
  modal.addEventListener("dragstart", (event) => {
    const blocked = dragBlocked;
    dragBlocked = false;
    const tab = event.target.closest(".cart-tab");
    const row = event.target.closest("#cart-items tr[data-cart-item-id]");
    if (locked() || !event.dataTransfer || !tab && !row) return event.preventDefault();
    if (row && (blocked || event.target.closest("input, button, a"))) return event.preventDefault();
    if (tab && !customTabs.some((item) => item.id === tab.dataset.cartSupplier)) return event.preventDefault();
    drag = tab ? { type: "tab", id: tab.dataset.cartSupplier } : { type: "item", id: row.dataset.cartItemId };
    if (row) {
      const selected = getSelectedIds();
      drag.itemIds = selected.has(drag.id) ? getItems().filter((item) => selected.has(item.id)).map((item) => item.id) : [drag.id];
      for (const itemRow of modal.querySelectorAll("#cart-items tr[data-cart-item-id]")) {
        if (drag.itemIds.includes(itemRow.dataset.cartItemId)) itemRow.classList.add("is-cart-dragging");
      }
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(`application/x-autoservice-cart-${drag.type}`, drag.id);
    (tab ?? row).classList.add("is-cart-dragging");
    hideMenu();
  });
  const dropTarget = (event) => {
    const tab = event.target.closest(".cart-tab-entry")?.querySelector(".cart-tab");
    if (!drag || locked() || !tab) return null;
    const id = tab.dataset.cartSupplier;
    const custom = customTabs.some((item) => item.id === id);
    if (drag.type === "tab") return custom && id !== drag.id ? tab : null;
    const items = getCart()?.items.filter((item) => drag.itemIds.includes(item.id)) ?? [];
    return items.length === drag.itemIds.length && items.length > 0
      && (custom || id === "all" || items.every((item) => id === item.result.supplier)) ? tab : null;
  };
  strip.addEventListener("dragover", (event) => {
    clearPreview();
    const tab = dropTarget(event);
    if (!tab) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const bounds = tab.getBoundingClientRect();
    tab.classList.add(drag.type === "item" ? "is-drop-target" : event.clientX > bounds.left + bounds.width / 2 ? "is-drop-after" : "is-drop-before");
  });
  strip.addEventListener("dragleave", (event) => { if (!strip.contains(event.relatedTarget)) clearPreview(); });
  strip.addEventListener("drop", (event) => {
    const tab = dropTarget(event);
    if (!tab) return clearDrag();
    event.preventDefault();
    const id = tab.dataset.cartSupplier;
    if (drag.type === "item") customTabs = moveCartItems(customTabs, drag.itemIds, id);
    else {
      const bounds = tab.getBoundingClientRect();
      customTabs = reorderCartTab(customTabs, drag.id, id, event.clientX > bounds.left + bounds.width / 2);
    }
    clearDrag();
    persist();
    onChange();
  });
  modal.addEventListener("dragend", clearDrag);

  const render = () => {
    const cart = getCart();
    if (!cart) return;
    const previousFocus = document.activeElement.closest?.(".cart-tab")?.dataset.cartSupplier;
    const suppliers = Object.keys(supplierNames).filter((supplier) => cart.items.some((item) => item.result.supplier === supplier));
    if (activeId !== "all" && !suppliers.includes(activeId) && !customTabs.some((tab) => tab.id === activeId)) activeId = "all";
    const locked = isLocked() || saving || !loaded || Boolean(loading);
    const html = [{ id: "all", name: "Все" }, ...suppliers.map((id) => ({ id, name: supplierNames[id] })), ...customTabs].map((tab) => {
      const custom = customTabs.includes(tab);
      const count = getItems(tab.id).reduce((sum, item) => sum + item.quantity, 0);
      return `<div class="cart-tab-entry${custom ? " cart-tab-entry--custom" : ""}" role="presentation">
        <button type="button" class="cart-tab" id="cart-tab-${tab.id}" role="tab" data-cart-supplier="${tab.id}" draggable="${custom && !locked}"
          aria-selected="false" aria-controls="cart-tab-panel" tabindex="-1"
          aria-label="${escapeHtml(tab.name)}${tab.id === "all" ? "" : `: ${count} шт.`}" ${locked ? "disabled" : ""}>
          <span class="cart-tab__name">${escapeHtml(tab.name)}</span>${tab.id === "all" ? "" : `<span class="cart-tab__count" aria-hidden="true">${count}</span>`}</button>
        ${custom ? `<button type="button" class="cart-tab-close" data-cart-close-tab="${tab.id}" aria-label="Закрыть вкладку «${escapeHtml(tab.name)}»" title="Закрыть вкладку" ${locked ? "disabled" : ""}>×</button>` : ""}</div>`;
    }).join("") + `<button type="button" class="new-tab-button btn btn-light" id="cart-new-tab" aria-label="Добавить вкладку корзины" title="Добавить вкладку" ${locked ? "disabled" : ""}>+</button>`;
    if (html !== stripHtml) { strip.innerHTML = html; stripHtml = html; }
    for (const tab of strip.querySelectorAll(".cart-tab")) {
      const selected = tab.dataset.cartSupplier === activeId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    const custom = customTabs.find((tab) => tab.id === activeId);
    options.hidden = !custom;
    exclude.checked = custom?.excludeFromAll === true;
    exclude.disabled = locked;
    excludeIndicator.checked = custom?.excludeFromIndicator === true;
    excludeIndicator.disabled = locked;
    modal.querySelector("#cart-tab-panel").setAttribute("aria-labelledby", `cart-tab-${activeId}`);
    if (previousFocus && modal.open) (strip.querySelector(`[data-cart-supplier="${previousFocus}"]`) ?? strip.querySelector('[aria-selected="true"]'))?.focus();
  };
  const refreshShared = () => {
    if (modal.open && !document.hidden && !locked()) {
      void load().catch(() => notify("Не удалось обновить общие вкладки корзины. Откройте корзину повторно.", true));
      onChange();
    }
  };
  window.addEventListener("focus", refreshShared);
  document.addEventListener("visibilitychange", refreshShared);
  return { render, load, getItems, getIndicatorItems, getName, getSupplier, isPending: () => saving || !loaded || Boolean(loading),
    reset: () => { activeId = "all"; hideMenu(); } };
};
