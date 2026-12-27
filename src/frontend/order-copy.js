import { createCartToast } from "./cart-toast.js";
import { latestDeliveryDay, orderCalendarDay } from "./order-date-formatting.js";
import { canonicalArticleKey, compactArticleKey } from "./article-variants.js?v=art-var-2";

const missingCounterparty = "Контрагент не выбран. Выберите контрагента в настройках поставщика.";
const loadingCounterparties = "Проверяем контрагента 1С…";
const alreadyImportedMessage = "Уже добавлено в заказ поставщику";
const listeners = new Set();
const importedIds = new Set();
const partialByOrderId = new Map();
let stream;
let ids;
let streamIssue;

function notifyListeners(changedIds = null) {
  for (const update of listeners) update(changedIds);
}

function watchCounterparties(listener) {
  if (!stream) {
    ids = {};
    streamIssue = loadingCounterparties;
    stream = new EventSource("/api/order-history/counterparties/events");
    stream.onmessage = ({ data }) => {
      ids = JSON.parse(data);
      streamIssue = "";
      notifyListeners(null);
    };
    stream.addEventListener("imported", ({ data }) => {
      try {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed?.ids)) {
          const normalized = [];
          for (const id of parsed.ids) {
            if (typeof id === "string" && id.trim()) {
              normalized.push(id.toLowerCase());
            }
          }
          if (normalized.length) notifyListeners(normalized);
        }
      } catch { /* Ignore malformed event payloads. */ }
    });
    stream.onerror = () => {
      ids = {};
      streamIssue = "Не удалось проверить сопоставление с 1С.";
      notifyListeners(null);
    };
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stream.close();
      stream = undefined;
    }
  };
}

function orderCopyIssue(order, supplier) {
  if (order.itemsLimited) return "Выдача ограничена. Для переноса нужен полный состав заказа.";
  const invalidData = "Часть данных заказа выходит за допустимые пределы для импорта в 1С.";
  if (!order.number.trim() || order.number.length > 100 || !order.items.length || order.items.length > 500) return invalidData;
  const positionIds = supplier === "autopiter" ? new Set() : null;
  for (const item of order.items) {
    if (positionIds && item.positionId) {
      if (positionIds.has(item.positionId)) return "У нескольких позиций одинаковый идентификатор. Для переноса в 1С нужен подтверждённый состав счёта.";
      positionIds.add(item.positionId);
    }
    if (!item.article?.trim()) return "Для переноса в 1С нужны артикулы всех позиций заказа.";
    if (item.article.length > 128 || item.brand?.length > 128
      || item.title?.length > 4000 || !Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > 1e6
      || item.price != null && (!Number.isFinite(item.price) || item.price < 0 || item.price >= 1e12 || item.price * item.quantity >= 1e12)
      || Math.abs(item.quantity * 1000 - Math.round(item.quantity * 1000)) > 0.0001) return invalidData;
  }
  return "";
}

const resolvedOrderIdentities = new Map();
const pendingOrderIdentities = new Map();
const maxOrderIdentityCache = 5000;

function orderIdentityCacheKey(supplier, orderNumber) {
  return JSON.stringify([supplier, orderNumber]);
}

function getCachedOrderIdentity(supplier, orderNumber) {
  return resolvedOrderIdentities.get(orderIdentityCacheKey(supplier, orderNumber)) ?? null;
}

async function computeUuidFromSeed(seedString) {
  const key = new TextEncoder().encode(seedString);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", key)).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return {
    id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    hex,
  };
}

async function computeOrderIdentity(supplier, orderNumber) {
  const cacheKey = orderIdentityCacheKey(supplier, orderNumber);
  const cached = resolvedOrderIdentities.get(cacheKey);
  if (cached) return cached;
  const inflight = pendingOrderIdentities.get(cacheKey);
  if (inflight) return inflight;
  const promise = (async () => {
    const result = await computeUuidFromSeed(cacheKey);
    if (resolvedOrderIdentities.size >= maxOrderIdentityCache) resolvedOrderIdentities.clear();
    resolvedOrderIdentities.set(cacheKey, result);
    return result;
  })().finally(() => {
    pendingOrderIdentities.delete(cacheKey);
  });
  pendingOrderIdentities.set(cacheKey, promise);
  return promise;
}

function buildPayloadItem(item, quantityOverride = null) {
  return {
    article: item.article,
    brand: item.brand ?? "",
    title: item.title ?? "",
    quantity: quantityOverride ?? item.quantity,
    price: item.price ?? null,
    deliveryDate: latestDeliveryDay(item.expectedDate, item.guaranteedDate),
    returnDays: Number.isInteger(item.returnDays) && item.returnDays >= 0 && item.returnDays <= 9999 ? item.returnDays : null,
  };
}

export async function orderImportPayload(order, supplier, counterpartyId) {
  const { id, hex } = await computeOrderIdentity(supplier, order.number);
  const date = orderCalendarDay(order.date);
  return {
    format: "aggregator.supplier-order", version: 1, testOnly: true, id,
    number: `TEST-${hex.slice(0, 20).toUpperCase()}`, sourceOrderNumber: order.number, supplier, counterpartyId,
    createdAt: date ? `${date}T00:00:00.000Z` : null, currency: "RUB",
    items: order.items.map((item) => buildPayloadItem(item)),
  };
}

export async function orderDeltaImportPayload(order, supplier, counterpartyId, remainingItems) {
  const { id: baseOrderId } = await computeOrderIdentity(supplier, order.number);
  const deltaItems = [];
  for (const rem of remainingItems || []) {
    const src = order.items?.[rem.index];
    if (!src) continue;
    const qty = Number(rem.quantity);
    if (!Number.isFinite(qty) || !(qty > 0)) continue;
    deltaItems.push(buildPayloadItem(src, qty));
  }
  if (!deltaItems.length) {
    return orderImportPayload(order, supplier, counterpartyId);
  }
  const signature = deltaItems
    .map((it) => [canonicalArticleKey(it.article), compactArticleKey(it.brand), Math.round(it.quantity * 1000)])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2] - b[2]);
  const deltaIdentity = await computeUuidFromSeed(JSON.stringify([supplier, order.number, "delta", signature]));
  const date = orderCalendarDay(order.date);
  return {
    format: "aggregator.supplier-order",
    version: 1,
    testOnly: true,
    id: deltaIdentity.id,
    baseOrderId,
    number: `TEST-${deltaIdentity.hex.slice(0, 20).toUpperCase()}`,
    sourceOrderNumber: order.number,
    supplier,
    counterpartyId,
    createdAt: date ? `${date}T00:00:00.000Z` : null,
    currency: "RUB",
    items: deltaItems,
  };
}

function buildOrderCheckItems(order) {
  return (order?.items || []).map((it) => {
    if (!it || it.fulfillment === "cancelled" || it.fulfillment === "returned") {
      return { article: it?.article || "", brand: it?.brand || "", quantity: 0 };
    }
    const totalQty = Number(it.quantity) || 0;
    const excluded = (Number(it.cancelledQuantity) || 0) + (Number(it.returnedQuantity) || 0);
    const activeQty = Math.max(0, totalQty - excluded);
    return { article: it.article || "", brand: it.brand || "", quantity: activeQty };
  });
}

async function resolveOrderPayload(order, supplier, counterpartyId, orderId = null) {
  const baseId = orderId || (await computeOrderIdentity(supplier, order.number)).id;
  const partial = partialByOrderId.get(baseId);
  if (partial?.remainingItems?.length) {
    return orderDeltaImportPayload(order, supplier, counterpartyId, partial.remainingItems);
  }
  return orderImportPayload(order, supplier, counterpartyId);
}

async function orderImportText(order, supplier, counterpartyId, orderId = null) {
  return JSON.stringify(await resolveOrderPayload(order, supplier, counterpartyId, orderId));
}

async function bulkOrderImportText(entries) {
  const payloads = await Promise.all(
    entries.map(({ order, supplier, counterpartyId, orderId }) => resolveOrderPayload(order, supplier, counterpartyId, orderId)),
  );
  if (payloads.length === 1) return JSON.stringify(payloads[0]);
  return JSON.stringify({ format: "aggregator.supplier-orders", version: 1, testOnly: true, orders: payloads });
}

async function copyPromiseText(textPromise) {
  if (!navigator.clipboard || !crypto.subtle) throw new Error("Clipboard unavailable");
  if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
    // Request clipboard access during the click, before the digest finishes.
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": textPromise.then((value) => new Blob([value], { type: "text/plain" })) })]);
  } else {
    await navigator.clipboard.writeText(await textPromise);
  }
}

function canDirectImportToSupplierOrder() {
  const auth = typeof window !== "undefined" ? window.aggregatorAuthState : null;
  if (!auth?.enabled) return true;
  const user = auth.user;
  return Boolean(user && (user.isAdmin || (!user.readOnly && Array.isArray(user.permissions) && user.permissions.includes("purchasing"))));
}

async function openDirectSupplierOrderImport(payloads, onDone) {
  const { openImportFromAggregatorDialog } = await import("./supplier-order-tools.js?v=import-repl-2");
  openImportFromAggregatorDialog({
    initialOrders: payloads,
    onImported: onDone,
  });
}

export function createOrderCopyControls(dialog) {
  const controls = new Map();
  const bulkControls = new Set();
  const checkedIds = new Set();
  const toastContainer = dialog.querySelector(":scope > .cart-footer") ?? dialog;
  let stopWatching;
  let notify;
  let revision = 0;
  let pendingCheckScheduled = false;
  let pendingIdentityPromises = [];

  const syncDirectButton = (btn, { isImported, reason, title, label } = {}) => {
    if (!btn) return;
    const allowed = canDirectImportToSupplierOrder();
    btn.hidden = !allowed;
    if (!allowed) return;
    if (label !== undefined) btn.textContent = label;
    if (isImported) {
      btn.disabled = true;
      btn.setAttribute("aria-disabled", "true");
      btn.classList.add("cart-copy-order-imported");
      btn.classList.remove("cart-copy-order-unavailable");
      btn.title = alreadyImportedMessage;
      btn.setAttribute("aria-description", alreadyImportedMessage);
      return;
    }
    btn.classList.remove("cart-copy-order-imported");
    btn.disabled = false;
    btn.setAttribute("aria-disabled", String(Boolean(reason)));
    btn.classList.toggle("cart-copy-order-unavailable", Boolean(reason));
    btn.title = reason || title;
    if (reason) btn.setAttribute("aria-description", reason);
    else btn.removeAttribute("aria-description");
  };

  const updateControl = (entry) => {
    const { button, importButton, note, supplier, issue, orderId } = entry;
    const partial = orderId ? partialByOrderId.get(orderId) : null;
    const isImported = Boolean(orderId && importedIds.has(orderId) && !partial);
    if (isImported) {
      button.disabled = true;
      button.setAttribute("aria-disabled", "true");
      button.classList.add("cart-copy-order-imported");
      button.classList.remove("cart-copy-order-unavailable");
      button.title = alreadyImportedMessage;
      button.setAttribute("aria-description", alreadyImportedMessage);
      syncDirectButton(importButton, { isImported: true, label: "В заказ поставщику" });
      note.textContent = alreadyImportedMessage;
      note.hidden = false;
      return;
    }
    button.classList.remove("cart-copy-order-imported");
    const reason = issue || (!ids?.[supplier] ? streamIssue || missingCounterparty : "");
    button.disabled = false;
    button.setAttribute("aria-disabled", String(Boolean(reason)));
    button.classList.toggle("cart-copy-order-unavailable", Boolean(reason));
    if (partial?.remainingItems?.length) {
      const newCount = partial.remainingItems.length;
      note.textContent = `Есть новые позиции (+${newCount})`;
      note.hidden = false;
      button.title = reason || `Скопировать новые позиции заказа в 1С (${newCount})`;
      if (reason) button.setAttribute("aria-description", reason);
      else button.removeAttribute("aria-description");
      syncDirectButton(importButton, {
        isImported: false,
        reason,
        title: `Сформировать заказ поставщику для новых позиций (${newCount})`,
        label: `В заказ поставщику (+${newCount})`,
      });
      return;
    }
    note.hidden = true;
    button.title = reason || "Скопировать заказ в 1С";
    if (reason) button.setAttribute("aria-description", reason);
    else button.removeAttribute("aria-description");
    syncDirectButton(importButton, {
      isImported: false,
      reason,
      title: "Сформировать заказ поставщику в 1С",
      label: "В заказ поставщику",
    });
  };

  const updateBulkControl = (bulk) => {
    const { button, importButton, note, items } = bulk;
    const total = items.length;
    const remaining = items.filter((item) => !(item.orderId && importedIds.has(item.orderId) && !partialByOrderId.has(item.orderId)));
    if (!remaining.length) {
      button.textContent = "Скопировать все заказы в 1С";
      button.disabled = true;
      button.setAttribute("aria-disabled", "true");
      button.classList.add("cart-copy-order-imported");
      button.classList.remove("cart-copy-order-unavailable");
      button.title = alreadyImportedMessage;
      button.setAttribute("aria-description", alreadyImportedMessage);
      syncDirectButton(importButton, { isImported: true, label: "В заказ поставщику" });
      note.textContent = alreadyImportedMessage;
      note.hidden = false;
      return;
    }
    note.hidden = true;
    button.classList.remove("cart-copy-order-imported");
    button.textContent = remaining.length === total
      ? `Скопировать все заказы в 1С (${total})`
      : `Скопировать оставшиеся заказы в 1С (${remaining.length} из ${total})`;
    const importLabel = remaining.length === total
      ? `В заказ поставщику (${total})`
      : `В заказ поставщику (${remaining.length} из ${total})`;
    let reason = "";
    for (const item of remaining) {
      reason = item.issue || (!ids?.[item.supplier] ? streamIssue || missingCounterparty : "");
      if (reason) break;
    }
    button.disabled = false;
    button.setAttribute("aria-disabled", String(Boolean(reason)));
    button.classList.toggle("cart-copy-order-unavailable", Boolean(reason));
    button.title = reason || "Скопировать все заказы в 1С";
    if (reason) button.setAttribute("aria-description", reason);
    else button.removeAttribute("aria-description");
    syncDirectButton(importButton, { isImported: false, reason, title: "Перейти к автозаполнению заказа поставщику в 1С", label: importLabel });
  };

  const updateAll = () => {
    for (const entry of controls.values()) updateControl(entry);
    for (const bulk of bulkControls) updateBulkControl(bulk);
  };

  const scheduleImportedCheck = () => {
    if (pendingCheckScheduled) return;
    pendingCheckScheduled = true;
    const checkRevision = revision;
    queueMicrotask(async () => {
      pendingCheckScheduled = false;
      const promises = pendingIdentityPromises;
      pendingIdentityPromises = [];
      let hadKnownStatus = false;
      if (promises.length) {
        await Promise.allSettled(promises);
        if (checkRevision !== revision) return;
      }
      const toCheckMap = new Map();
      const collect = (target) => {
        if (!target.orderId) return;
        if (importedIds.has(target.orderId) || partialByOrderId.has(target.orderId)) {
          hadKnownStatus = true;
        }
        if (!checkedIds.has(target.orderId) && !toCheckMap.has(target.orderId)) {
          toCheckMap.set(target.orderId, target.order);
        }
      };
      for (const entry of controls.values()) collect(entry);
      for (const bulk of bulkControls) {
        for (const item of bulk.items) collect(item);
      }
      if (hadKnownStatus) updateAll();
      if (!toCheckMap.size) return;
      const batchEntries = [...toCheckMap.entries()].slice(0, 200);
      try {
        const response = await fetch("/api/order-history/imported-orders/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orders: batchEntries.map(([id, order]) => ({
              id,
              items: buildOrderCheckItems(order),
            })),
          }),
        });
        if (!response.ok || checkRevision !== revision) return;
        for (const [id] of batchEntries) checkedIds.add(id);
        const payload = await response.json();
        const nextImported = new Set(
          (Array.isArray(payload?.importedIds) ? payload.importedIds : [])
            .filter((id) => typeof id === "string")
            .map((id) => id.toLowerCase()),
        );
        const nextPartial = new Map();
        for (const p of Array.isArray(payload?.partialOrders) ? payload.partialOrders : []) {
          if (p && typeof p.id === "string" && Array.isArray(p.remainingItems) && p.remainingItems.length > 0) {
            nextPartial.set(p.id.toLowerCase(), {
              remainingItems: p.remainingItems,
              importedItemsCount: Number(p.importedItemsCount) || 0,
            });
          }
        }
        let changed = false;
        for (const [id] of batchEntries) {
          if (nextPartial.has(id)) {
            if (importedIds.delete(id)) changed = true;
            partialByOrderId.set(id, nextPartial.get(id));
            changed = true;
          } else if (nextImported.has(id)) {
            if (partialByOrderId.delete(id)) changed = true;
            if (!importedIds.has(id)) {
              importedIds.add(id);
              changed = true;
            }
          } else {
            if (importedIds.delete(id)) changed = true;
            if (partialByOrderId.delete(id)) changed = true;
          }
        }
        if (changed && checkRevision === revision) updateAll();
        if (toCheckMap.size > batchEntries.length && checkRevision === revision) scheduleImportedCheck();
      } catch { /* Imported status check is optional if offline. */ }
    });
  };

  const handleStreamUpdate = (changedIds) => {
    if (Array.isArray(changedIds) && changedIds.length) {
      let needsRecheck = false;
      for (const id of changedIds) {
        if (checkedIds.delete(id)) needsRecheck = true;
        else {
          for (const entry of controls.values()) {
            if (entry.orderId === id) { needsRecheck = true; break; }
          }
          if (!needsRecheck) {
            for (const bulk of bulkControls) {
              if (bulk.items.some((it) => it.orderId === id)) { needsRecheck = true; break; }
            }
          }
        }
      }
      if (needsRecheck) {
        scheduleImportedCheck();
        return;
      }
    }
    updateAll();
  };

  const ensureWatching = () => {
    stopWatching ??= watchCounterparties(handleStreamUpdate);
  };

  const registerIdentity = (target, supplier, orderNumber) => {
    if (!crypto.subtle || !orderNumber?.trim()) return;
    const cached = getCachedOrderIdentity(supplier, orderNumber);
    if (cached) {
      target.orderId = cached.id;
      if (!checkedIds.has(cached.id)) scheduleImportedCheck();
      return;
    }
    const currentRevision = revision;
    const promise = computeOrderIdentity(supplier, orderNumber).then(({ id }) => {
      if (currentRevision !== revision) return;
      target.orderId = id;
    }).catch(() => {});
    pendingIdentityPromises.push(promise);
    scheduleImportedCheck();
  };

  const markPayloadsImported = (payloads) => {
    for (const p of payloads) {
      const baseId = String(p.baseOrderId || p.id || "").toLowerCase();
      if (!baseId) continue;
      partialByOrderId.delete(baseId);
      importedIds.add(baseId);
      checkedIds.delete(baseId);
    }
  };

  dialog.addEventListener("close", () => {
    revision++;
    controls.clear();
    bulkControls.clear();
    checkedIds.clear();
    pendingIdentityPromises = [];
    stopWatching?.();
    stopWatching = undefined;
    notify?.("");
  });

  return {
    clear() {
      revision++;
      controls.clear();
      bulkControls.clear();
      pendingIdentityPromises = [];
    },
    resetChecked() {
      checkedIds.clear();
    },
    remove(wrap) {
      const button = wrap?.querySelector?.(".cart-copy-order");
      if (button) controls.delete(button);
    },
    add(order, supplier, { shownItemsOnly = false, issue = orderCopyIssue(order, supplier) } = {}) {
      const wrap = document.createElement("div");
      wrap.className = "cart-copy-order-wrap";
      const actionsRow = document.createElement("div");
      actionsRow.className = "cart-copy-order-actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-light cart-copy-order";
      button.setAttribute("aria-label", `Скопировать заказ ${order.number} в 1С`);
      const icon = document.createElement("img");
      icon.src = "/onec-order.png";
      icon.alt = "";
      icon.width = icon.height = 22;
      button.append(icon);
      const importButton = document.createElement("button");
      importButton.type = "button";
      importButton.className = "btn btn-primary cart-import-order";
      importButton.textContent = "В заказ поставщику";
      importButton.setAttribute("aria-label", `Сформировать заказ поставщику в 1С для заказа ${order.number}`);
      actionsRow.append(button, importButton);
      const note = document.createElement("span");
      note.className = "cart-copy-order-note";
      note.textContent = alreadyImportedMessage;
      note.hidden = true;
      wrap.append(actionsRow, note);

      const entry = { button, importButton, note, order, supplier, issue, orderId: null };
      controls.set(button, entry);
      if (!issue) ensureWatching();
      registerIdentity(entry, supplier, order.number);
      updateControl(entry);

      button.addEventListener("click", async () => {
        if (entry.orderId && importedIds.has(entry.orderId) && !partialByOrderId.has(entry.orderId)) return;
        const counterpartyId = ids?.[supplier];
        if (issue || !counterpartyId || button.disabled) return;
        const isPartial = Boolean(entry.orderId && partialByOrderId.has(entry.orderId));
        const currentRevision = revision;
        button.disabled = true;
        try {
          await copyPromiseText(orderImportText(order, supplier, counterpartyId, entry.orderId));
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify(isPartial
              ? "Новые позиции заказа скопированы в буфер обмена."
              : shownItemsOnly
                ? "Показанные позиции скопированы в буфер обмена."
                : "Заказ скопирован в буфер обмена.");
          }
        } catch {
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify("Не удалось скопировать заказ. Проверьте доступ к буферу обмена.", true);
          }
        } finally {
          if (currentRevision === revision) updateControl(entry);
          else button.disabled = false;
        }
      });

      importButton.addEventListener("click", async () => {
        if (entry.orderId && importedIds.has(entry.orderId) && !partialByOrderId.has(entry.orderId)) return;
        const counterpartyId = ids?.[supplier];
        if (issue || !counterpartyId || importButton.disabled) return;
        const currentRevision = revision;
        importButton.disabled = true;
        try {
          const payload = await resolveOrderPayload(order, supplier, counterpartyId, entry.orderId);
          await openDirectSupplierOrderImport([payload], ({ created = [], alreadyExistedCount = 0 } = {}) => {
            markPayloadsImported([payload]);
            if (currentRevision === revision) {
              updateAll();
              scheduleImportedCheck();
              if (dialog.open) {
                notify ??= createCartToast(toastContainer);
                notify(created.length
                  ? `Заказ поставщику сформирован и проведён в 1С (${created.length}).`
                  : alreadyExistedCount > 0
                    ? "Заказ поставщику уже существует в 1С."
                    : "Импорт завершён.");
              }
            }
          });
        } catch (err) {
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify(err?.message || "Не удалось открыть форму заполнения заказа поставщику.", true);
          }
        } finally {
          if (currentRevision === revision) updateControl(entry);
          else importButton.disabled = false;
        }
      });
      return wrap;
    },
    addBulk(orderEntries) {
      const wrap = document.createElement("div");
      wrap.className = "cart-order-receipt__bulk";
      const actionsRow = document.createElement("div");
      actionsRow.className = "cart-order-receipt__bulk-actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-light cart-copy-order-all";
      const importButton = document.createElement("button");
      importButton.type = "button";
      importButton.className = "btn btn-primary cart-import-order-all";
      actionsRow.append(button, importButton);
      const note = document.createElement("span");
      note.className = "cart-copy-order-note";
      note.textContent = alreadyImportedMessage;
      note.hidden = true;
      wrap.append(actionsRow, note);

      const items = orderEntries.map(({ order, supplier, options = {} }) => {
        const issue = options.issue ?? orderCopyIssue(order, supplier);
        const item = { order, supplier, issue, orderId: null };
        registerIdentity(item, supplier, order.number);
        return item;
      });
      const bulk = { button, importButton, note, items };
      bulkControls.add(bulk);
      ensureWatching();
      updateBulkControl(bulk);

      button.addEventListener("click", async () => {
        const remaining = items.filter((item) => !(item.orderId && importedIds.has(item.orderId) && !partialByOrderId.has(item.orderId)));
        if (!remaining.length || button.disabled) return;
        const ready = [];
        for (const item of remaining) {
          const counterpartyId = ids?.[item.supplier];
          if (item.issue || !counterpartyId) return;
          ready.push({ order: item.order, supplier: item.supplier, counterpartyId, orderId: item.orderId });
        }
        const currentRevision = revision;
        button.disabled = true;
        try {
          await copyPromiseText(bulkOrderImportText(ready));
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify(ready.length === 1
              ? "Заказ скопирован в буфер обмена."
              : `Заказы (${ready.length} шт.) скопированы в буфер обмена.`);
          }
        } catch {
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify("Не удалось скопировать заказы. Проверьте доступ к буферу обмена.", true);
          }
        } finally {
          if (currentRevision === revision) updateBulkControl(bulk);
          else button.disabled = false;
        }
      });

      importButton.addEventListener("click", async () => {
        const remaining = items.filter((item) => !(item.orderId && importedIds.has(item.orderId) && !partialByOrderId.has(item.orderId)));
        if (!remaining.length || importButton.disabled) return;
        const ready = [];
        for (const item of remaining) {
          const counterpartyId = ids?.[item.supplier];
          if (item.issue || !counterpartyId) return;
          ready.push({ order: item.order, supplier: item.supplier, counterpartyId, orderId: item.orderId });
        }
        const currentRevision = revision;
        importButton.disabled = true;
        try {
          const payloads = await Promise.all(
            ready.map(({ order, supplier, counterpartyId, orderId }) => resolveOrderPayload(order, supplier, counterpartyId, orderId)),
          );
          await openDirectSupplierOrderImport(payloads, ({ created = [], alreadyExistedCount = 0 } = {}) => {
            markPayloadsImported(payloads);
            if (currentRevision === revision) {
              updateAll();
              scheduleImportedCheck();
              if (dialog.open) {
                notify ??= createCartToast(toastContainer);
                notify(created.length
                  ? `Сформировано и проведено заказов поставщикам в 1С: ${created.length}.`
                  : alreadyExistedCount > 0
                    ? "Выбранные заказы уже существуют в 1С."
                    : "Импорт завершён.");
              }
            }
          });
        } catch (err) {
          if (currentRevision === revision && dialog.open) {
            notify ??= createCartToast(toastContainer);
            notify(err?.message || "Не удалось открыть форму заполнения заказов поставщикам.", true);
          }
        } finally {
          if (currentRevision === revision) updateBulkControl(bulk);
          else importButton.disabled = false;
        }
      });
      return wrap;
    },
    async importOrders(orderEntries) {
      if (!orderEntries.length || !canDirectImportToSupplierOrder()) return false;
      ensureWatching();
      const ready = [];
      for (const { order, supplier } of orderEntries) {
        const issue = orderCopyIssue(order, supplier);
        if (issue) {
          notify ??= createCartToast(toastContainer);
          notify(`Заказ ${order.number}: ${issue}`, true);
          return false;
        }
        const counterpartyId = ids?.[supplier];
        if (!counterpartyId) {
          notify ??= createCartToast(toastContainer);
          notify(streamIssue || missingCounterparty, true);
          return false;
        }
        ready.push({ order, supplier, counterpartyId });
      }
      const currentRevision = revision;
      try {
        const payloads = await Promise.all(
          ready.map(({ order, supplier, counterpartyId }) => resolveOrderPayload(order, supplier, counterpartyId)),
        );
        await openDirectSupplierOrderImport(payloads, ({ created = [], alreadyExistedCount = 0 } = {}) => {
          markPayloadsImported(payloads);
          if (currentRevision === revision) {
            updateAll();
            scheduleImportedCheck();
            if (dialog.open) {
              notify ??= createCartToast(toastContainer);
              notify(created.length
                ? `Сформировано и проведено заказов поставщикам в 1С: ${created.length}.`
                : alreadyExistedCount > 0
                  ? "Выбранные заказы уже существуют в 1С."
                  : "Импорт завершён.");
            }
          }
        });
        return true;
      } catch (err) {
        if (currentRevision === revision && dialog.open) {
          notify ??= createCartToast(toastContainer);
          notify(err?.message || "Не удалось открыть форму заполнения заказа поставщику.", true);
        }
        return false;
      }
    },
    canDirectImport: canDirectImportToSupplierOrder,
    async copyOrders(orderEntries) {
      if (!orderEntries.length) return false;
      ensureWatching();
      const ready = [];
      for (const { order, supplier } of orderEntries) {
        const issue = orderCopyIssue(order, supplier);
        if (issue) {
          notify ??= createCartToast(toastContainer);
          notify(`Заказ ${order.number}: ${issue}`, true);
          return false;
        }
        const counterpartyId = ids?.[supplier];
        if (!counterpartyId) {
          notify ??= createCartToast(toastContainer);
          notify(streamIssue || missingCounterparty, true);
          return false;
        }
        ready.push({ order, supplier, counterpartyId });
      }
      const currentRevision = revision;
      try {
        await copyPromiseText(bulkOrderImportText(ready));
        if (currentRevision === revision && dialog.open) {
          notify ??= createCartToast(toastContainer);
          notify(ready.length === 1
            ? "Заказ скопирован в буфер обмена."
            : `Заказы (${ready.length} шт.) скопированы в буфер обмена.`);
        }
        return true;
      } catch {
        if (currentRevision === revision && dialog.open) {
          notify ??= createCartToast(toastContainer);
          notify("Не удалось скопировать заказы. Проверьте доступ к буферу обмена.", true);
        }
        return false;
      }
    },
  };
}
