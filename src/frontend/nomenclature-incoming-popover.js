import { renderStockGroups } from "./stock-details.js?v=split-stock-1";

const amount = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function renderOrder(order, renderName) {
  const item = document.createElement("li");
  item.className = "nomenclature-incoming-order";
  const supplier = document.createElement("div");
  supplier.className = "nomenclature-incoming-supplier";
  supplier.textContent = [order.supplier || "Поставщик не указан", order.number && `№ ${order.number}`].filter(Boolean).join(" · ");
  const product = document.createElement("strong");
  const nameNode = renderName({ ...order, id: order.productId });
  if (nameNode instanceof HTMLButtonElement) {
    nameNode.classList.add("part-card-block", "nomenclature-incoming-block");
    if (order.article) {
      const sep = document.createElement("span");
      sep.className = "part-card-block__sep";
      sep.textContent = " · ";
      const codeEl = document.createElement("span");
      codeEl.className = "part-card-block__code";
      codeEl.textContent = order.article;
      nameNode.append(sep, codeEl);
    }
    product.append(nameNode);
  } else {
    product.append(nameNode);
    if (order.article) product.append(` · ${order.article}`);
  }
  const facts = document.createElement("dl");
  for (const [label, value] of [
    ["Заказано", order.ordered === null ? "—" : amount.format(order.ordered)],
    ["К поступлению", amount.format(order.quantity)],
    ["Ближайшая дата", order.expectedDate ? date.format(new Date(order.expectedDate)) : "Не указана"],
  ]) {
    const fact = document.createElement("div");
    const term = document.createElement("dt"); term.textContent = label;
    const detail = document.createElement("dd"); detail.textContent = value;
    fact.append(term, detail);
    facts.append(fact);
  }
  item.append(supplier, product, facts);
  return item;
}

export function createIncomingPopover(container, id, renderButton, productUrl) {
  const panel = document.createElement("section");
  panel.id = id;
  panel.className = "nomenclature-incoming-popover";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", `${id}-heading`);
  panel.innerHTML = `
    <header>
      <div><h3 tabindex="-1"></h3><p></p></div>
      <button class="nomenclature-incoming-close" type="button" aria-label="Закрыть поставки">×</button>
    </header>
    <div class="nomenclature-incoming-content">
      <ul></ul>
      <p role="status"></p>
      <button type="button" class="btn btn-light nomenclature-incoming-more" hidden>Показать ещё</button>
      <div class="stock-detail-groups" hidden></div>
    </div>`;
  container.append(panel);
  const title = panel.querySelector("h3");
  title.id = `${id}-heading`;
  const subtitle = panel.querySelector("header p");
  const list = panel.querySelector("ul");
  const status = panel.querySelector("[role=status]");
  const content = panel.querySelector(".nomenclature-incoming-content");
  const more = panel.querySelector(".nomenclature-incoming-more");
  const closeButton = panel.querySelector(".nomenclature-incoming-close");
  const stockGroups = panel.querySelector(".stock-detail-groups");
  stockGroups.id = id + "-stock";
  let anchor;
  let position;
  let request;
  let params;
  let endpoint;
  let cardUrl;
  let frame;
  let pinned = false;
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;

  const clearHoverTimers = () => {
    if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
  };

  const close = (restoreFocus = false) => {
    clearHoverTimers();
    request?.abort();
    request = undefined;
    pinned = false;
    if (!anchor) return;
    anchor.setAttribute("aria-expanded", "false");
    const previousAnchor = anchor;
    anchor = undefined;
    panel.hidden = true;
    stockGroups.replaceChildren();
    if (restoreFocus && previousAnchor.isConnected) previousAnchor.focus({ preventScroll: true });
  };
  const renderProduct = (product) => {
    const url = cardUrl?.(product);
    if (!url) return product.name;
    return renderButton(product, url, () => {
      const returnTo = anchor;
      close();
      return returnTo;
    });
  };
  const reposition = () => {
    if (!anchor || frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      if (!anchor.isConnected || rect.bottom <= 0 || rect.top >= window.innerHeight) { close(); return; }
      const { width, height } = panel.getBoundingClientRect();
      const x = rect.left + rect.width * position.x;
      const y = rect.top + rect.height * position.y;
      const below = y + 12;
      const above = y - height - 12;
      const top = below + height <= window.innerHeight - 8 ? below : above >= 8 ? above : window.innerHeight - height - 8;
      panel.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - width - 8))}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    });
  };
  const load = async () => {
    if (!anchor || request) return;
    const current = new AbortController();
    request = current;
    status.textContent = "Загружаются заказы…";
    more.hidden = true;
    reposition();
    try {
      const signal = AbortSignal.any([current.signal, AbortSignal.timeout(35_000)]);
      const url = new URL(endpoint, location.origin);
      for (const [key, value] of params) url.searchParams.set(key, value);
      const response = await fetch(url, { signal, cache: "no-store" });
      const data = await response.json();
      if (request !== current) return;
      if (!response.ok) throw new Error(data.message || "Не удалось загрузить заказы.");
      if (!Array.isArray(data.orders) || typeof data.hasMore !== "boolean" || data.hasMore && data.orders.length === 0) {
        throw new Error("Получен неполный список заказов.");
      }
      list.append(...data.orders.map((order) => renderOrder(order, renderProduct)));
      status.textContent = list.childElementCount ? "" : "Открытых поставок больше нет.";
      if (data.hasMore) {
        const last = data.orders.at(-1);
        params.set("after", `${last.orderId}.${last.productId}`);
        more.textContent = "Показать ещё";
        more.hidden = false;
      }
    } catch (error) {
      if (request !== current) return;
      status.textContent = error.name === "TimeoutError" ? "1С не ответила вовремя." :
        error instanceof TypeError || error instanceof SyntaxError ? "Не удалось загрузить заказы." : error.message;
      more.textContent = "Повторить";
      more.hidden = false;
    } finally {
      if (request === current) { request = undefined; reposition(); }
    }
  };
  const begin = (button, event, { pin = true } = {}) => {
    clearHoverTimers();
    if (button === anchor) {
      if (pin && !pinned) {
        pinned = true;
        return false;
      }
      close(pin);
      return false;
    }
    close();
    anchor = button;
    pinned = pin;
    const rect = button.getBoundingClientRect();
    position = event?.detail && rect.width && rect.height ? {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    } : { x: 0.5, y: 1 };
    return true;
  };
  const show = ({ focusTitle = true } = {}) => {
    panel.hidden = false;
    content.scrollTop = 0;
    anchor.setAttribute("aria-expanded", "true");
    if (focusTitle) title.focus({ preventScroll: true });
    reposition();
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
  closeButton.addEventListener("click", () => close(true));
  more.addEventListener("click", load);
  document.addEventListener("click", (event) => {
    if (anchor && !panel.contains(event.target) && !anchor.contains(event.target)
      && !event.target.closest("[data-incoming-side]")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (anchor && event.key === "Escape") { event.preventDefault(); close(true); }
  });
  window.addEventListener("scroll", reposition, { capture: true, passive: true });
  window.addEventListener("resize", reposition);
  const openStockInternal = (button, product, total, event, link, pin) => {
    if (!begin(button, event, { pin })) return;
    title.textContent = "Остаток с учётом заказов";
    subtitle.textContent = "Всего " + amount.format(total);
    closeButton.setAttribute("aria-label", "Закрыть расшифровку остатка");
    list.hidden = status.hidden = more.hidden = true;
    stockGroups.hidden = false;
    cardUrl = link;
    renderStockGroups(stockGroups, product, product.stockDetails, renderProduct);
    show({ focusTitle: pin });
  };
  return {
    id,
    open(button, product, event, source = "/api/nomenclature/incoming", link = productUrl) {
      if (!begin(button, event, { pin: true })) return;
      endpoint = source;
      cardUrl = link;
      const side = button.dataset.incomingSide;
      params = new URLSearchParams({ product: product.id, side });
      title.textContent = side === "original" ? "Поставки оригинала" : "Поставки замен";
      subtitle.textContent = product.name;
      closeButton.setAttribute("aria-label", "Закрыть поставки");
      list.replaceChildren();
      list.hidden = status.hidden = false;
      stockGroups.hidden = true;
      show({ focusTitle: true });
      void load();
    },
    openStock(button, product, total, event, link = productUrl) {
      openStockInternal(button, product, total, event, link, true);
    },
    scheduleHoverStock(button, product, total, link = productUrl) {
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      if (anchor === button && !panel.hidden) return;
      if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
      hoverOpenTimer = setTimeout(() => {
        hoverOpenTimer = null;
        if (!button.isConnected) return;
        openStockInternal(button, product, total, null, link, false);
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
    reposition,
  };
}
