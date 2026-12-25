import { closeProductCardIfIdle, openProductCard } from "./product-card.js?v=pcard-redesign-2";
import { playScanErrorSound } from "./onec-ui-kit.js?v=dg-kit-29";

const POLL_DELAYS_MS = [150, 250, 400, 650];

const message = async (response, fallback) => {
  try { const value = await response.json(); return typeof value?.message === "string" ? value.message : fallback; } catch { return fallback; }
};
const readState = (value) => {
  if (!value || typeof value.configured !== "boolean" || typeof value.online !== "boolean") {
    throw new Error("Не удалось проверить подключение к 1С.");
  }
  return value;
};
const connectionText = (source) => !source?.configured ? "Подключение не настроено" : source.online ? "1С на связи" : "Нет связи с 1С";
const priceText = (price) => price === null ? "—" : new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: price.currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(price.amount);
const quantityFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });

export function bootstrapNomenclatureLookup() {
  const lookupStatus = document.querySelector("#nomenclature-lookup-feedback");
  const retry = document.querySelector("#nomenclature-lookup-retry");
  const choices = document.querySelector("#nomenclature-choices");
  const card = document.querySelector("#nomenclature-product");
  const title = document.querySelector("#nomenclature-product-name");
  const scanButton = document.querySelector("#nomenclature-scan");
  const characteristic = document.querySelector("#nomenclature-product-characteristic");
  let state;
  let active = false;
  let generation = 0;
  let controller;
  let requestId;
  let lastBarcode = "";
  let currentProductId = null;
  let sourcesPromise;

  const feedback = (text, tone = "notice") => { lookupStatus.textContent = text; lookupStatus.dataset.tone = tone; };
  const loadSources = () => {
    sourcesPromise = (async () => {
      const response = await fetch("/api/nomenclature/connection", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(await message(response, "Не удалось проверить подключение к 1С."));
      state = readState(await response.json());
    })().catch(() => { state = undefined; });
    return sourcesPromise;
  };
  const clear = () => {
    generation += 1;
    controller?.abort();
    controller = undefined;
    if (requestId) void fetch(`/api/nomenclature/lookups/${requestId}`, { method: "DELETE", keepalive: true }).catch(() => {});
    requestId = undefined;
    currentProductId = null;
    card.hidden = true;
    choices.replaceChildren();
    choices.hidden = true;
    retry.hidden = true;
    feedback("");
  };
  const showProduct = (product) => {
    currentProductId = product.id ?? null;
    if (document.documentElement.classList.contains("desktop-workspace")) {
      choices.hidden = true;
      card.hidden = true;
      retry.hidden = true;
      feedback("");
      openProductCard(product, scanButton);
      return;
    }
    if (product.id) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "part-card-link part-card-link--heading";
      openBtn.textContent = product.name;
      openBtn.title = "Открыть карточку товара в 1С";
      openBtn.addEventListener("click", () => openProductCard(product, openBtn));
      title.replaceChildren(openBtn);
    } else {
      title.textContent = product.name;
    }
    characteristic.textContent = product.characteristicName ?? "";
    characteristic.hidden = !product.characteristicName;
    const statistics = product.statistics;
    const suffix = statistics?.unit ? ` ${statistics.unit}` : "";
    document.querySelector("#nomenclature-stock-with-orders").textContent = statistics?.stockWithOrders == null
      ? "Нет данных" : quantityFormat.format(statistics.stockWithOrders) + suffix;
    const sales = document.querySelector("#nomenclature-monthly-sales");
    const status = document.querySelector("#nomenclature-sales-status");
    sales.replaceChildren();
    status.hidden = statistics?.monthlySales != null;
    status.textContent = statistics == null ? "История продаж ещё не получена из 1С." : "История продаж недоступна.";
    for (const row of statistics?.monthlySales ?? []) {
      const line = document.createElement("div");
      const month = document.createElement("dt");
      const quantity = document.createElement("dd");
      const name = monthFormat.format(new Date(`${row.month}-01T00:00:00Z`)).replace(/\s*г\.$/, "");
      month.textContent = name[0].toUpperCase() + name.slice(1);
      quantity.textContent = quantityFormat.format(row.quantity) + suffix;
      line.append(month, quantity);
      sales.append(line);
    }
    for (const key of ["purchase", "retail", "retailCashless"]) {
      document.querySelector(`[data-nomenclature-price="${key}"]`).textContent = priceText(product.prices[key]);
    }
    choices.hidden = true;
    card.hidden = false;
    feedback("");
    card.scrollIntoView({ block: "nearest" });
    openProductCard(product, scanButton);
  };
  const validateLookup = (lookup, id, barcode) => {
    if (!lookup || typeof lookup.id !== "string" || !/^[a-f0-9-]{36}$/i.test(lookup.id) || (id && lookup.id !== id) || lookup.barcode !== barcode
      || !["pending", "found", "not_found", "error", "expired", "cancelled"].includes(lookup.status) || !Array.isArray(lookup.products)
      || lookup.products.length > 20 || !Number.isFinite(Date.parse(lookup.expiresAt))
      || lookup.products.some((product) => !product || typeof product.name !== "string" || typeof product.id !== "string" || !/^[a-f0-9-]{36}$/i.test(product.id) || !product.prices || !validStatistics(product.statistics)
        || !["purchase", "retail", "retailCashless"].every((key) => product.prices[key] === null
          || typeof product.prices[key]?.amount === "number" && Number.isFinite(product.prices[key].amount) && product.prices[key].amount >= 0
            && typeof product.prices[key].currency === "string" && /^[A-Z]{3}$/.test(product.prices[key].currency)))) {
      throw new Error("Получен некорректный ответ поиска. Повторите запрос.");
    }
    return lookup;
  };
  const start = async (barcode) => {
    clear();
    lastBarcode = barcode;
    if (!active) return;
    const attempt = generation;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(new DOMException("Lookup timeout", "TimeoutError")), 40_000);
    controller = abort;
    feedback("Выполняется поиск", "loading");
    try {
      await (sourcesPromise ?? loadSources());
      if (attempt !== generation || !active) return;
      if (!state) throw new Error("Не удалось проверить подключение к 1С. Нажмите «Повторить поиск».");
      const response = await fetch("/api/nomenclature/lookups", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode }), signal: abort.signal });
      if (!response.ok) throw new Error(await message(response, "Не удалось начать поиск товара."));
      let lookup = validateLookup((await response.json()).lookup, null, barcode);
      if (attempt !== generation) return;
      requestId = lookup.id;
      const deadline = Math.min(Date.parse(lookup.expiresAt) + 2000, Date.now() + 35_000);
      let pollStep = 0;
      while (lookup.status === "pending") {
        if (Date.now() >= deadline) throw new Error("1С не ответила вовремя. Проверьте подключение и повторите поиск.");
        const waitMs = POLL_DELAYS_MS[Math.min(pollStep, POLL_DELAYS_MS.length - 1)];
        pollStep += 1;
        await new Promise((resolve, reject) => {
          const stopped = () => { clearTimeout(timer); reject(abort.signal.reason); };
          const timer = setTimeout(() => { abort.signal.removeEventListener("abort", stopped); resolve(); }, waitMs);
          if (abort.signal.aborted) stopped(); else abort.signal.addEventListener("abort", stopped, { once: true });
        });
        const poll = await fetch(`/api/nomenclature/lookups/${lookup.id}`, { cache: "no-store",
          signal: abort.signal });
        if (!poll.ok) throw new Error(await message(poll, "Не удалось получить карточку товара."));
        lookup = validateLookup((await poll.json()).lookup, requestId, barcode);
        if (attempt !== generation || !active) return;
      }
      requestId = undefined;
      if (lookup.status === "found" && lookup.products.length === 1) showProduct(lookup.products[0]);
      else if (lookup.status === "found" && lookup.products.length > 1) {
        closeProductCardIfIdle();
        feedback("По коду найдено несколько товаров. Выберите нужный.");
        choices.hidden = false;
        for (const product of lookup.products) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-light";
          const stockQty = product.statistics?.stockWithOrders;
          const stockText = typeof stockQty === "number" && Number.isFinite(stockQty)
            ? `Остаток: ${quantityFormat.format(stockQty)}${product.statistics?.unit ? ` ${product.statistics.unit}` : ""}`
            : "";
          button.textContent = [product.name, product.characteristicName, stockText].filter(Boolean).join(" · ");
          button.addEventListener("click", () => { if (attempt === generation) showProduct(product); });
          choices.append(button);
        }
        choices.scrollIntoView({ block: "nearest" });
      } else if (lookup.status === "not_found") {
        closeProductCardIfIdle();
        playScanErrorSound();
        feedback("Товар с таким кодом в 1С не найден.");
        lookupStatus.scrollIntoView({ block: "nearest" });
      } else throw new Error(lookup.status === "expired" ? "1С не ответила вовремя. Повторите поиск." : "1С не смогла получить карточку товара. Проверьте настройки и повторите поиск.");
      retry.hidden = false;
    } catch (error) {
      if (attempt !== generation || !active) return;
      closeProductCardIfIdle();
      playScanErrorSound();
      feedback(error?.name === "TimeoutError" || abort.signal.reason?.name === "TimeoutError" ? "1С не ответила вовремя. Повторите поиск."
        : error instanceof Error ? error.message : "Не удалось получить карточку товара.", "error");
      lookupStatus.scrollIntoView({ block: "nearest" });
      retry.hidden = false;
    } finally { clearTimeout(timeout); }
  };
  retry.addEventListener("click", () => { void loadSources(); if (lastBarcode) void start(lastBarcode); });
  document.addEventListener("aggregator-product-stock-updated", (event) => {
    const detail = event.detail;
    if (!detail || !currentProductId || detail.productId !== currentProductId || card.hidden) return;
    if (typeof detail.stock === "number") {
      const suffix = detail.unit ? ` ${detail.unit}` : "";
      document.querySelector("#nomenclature-stock-with-orders").textContent = quantityFormat.format(detail.stock) + suffix;
    }
    if (typeof detail.purchasePrice === "number") {
      document.querySelector('[data-nomenclature-price="purchase"]').textContent = priceText({ amount: detail.purchasePrice, currency: "RUB" });
    }
    if (typeof detail.retailPrice === "number") {
      document.querySelector('[data-nomenclature-price="retail"]').textContent = priceText({ amount: detail.retailPrice, currency: "RUB" });
    }
  });
  return {
    start,
    clear() { lastBarcode = ""; clear(); },
    setActive(name) { active = name === "nomenclature"; if (active) void loadSources(); else clear(); },
  };
}

function validStatistics(statistics) {
  if (statistics == null) return true;
  const quantity = (value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e12;
  return (statistics.unit === null || typeof statistics.unit === "string" && statistics.unit.length <= 100)
    && (statistics.stockWithOrders === null || quantity(statistics.stockWithOrders) && statistics.stockWithOrders >= 0)
    && (statistics.monthlySales === null || Array.isArray(statistics.monthlySales) && statistics.monthlySales.length === 4
      && statistics.monthlySales.every((row, index, rows) => {
        if (!row || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(row.month) || !quantity(row.quantity)) return false;
        const serial = (value) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5));
        return index === 0 || serial(rows[index - 1].month) - serial(row.month) === 1;
      }));
}

export function bootstrapNomenclatureSettings() {
  const section = document.querySelector("#nomenclature-settings");
  const feedback = document.querySelector("#nomenclature-settings-feedback");
  const keyPanel = document.querySelector("#nomenclature-new-key");
  const keyInput = document.querySelector("#nomenclature-key-value");
  const drawer = document.querySelector("#settings-drawer");
  let state;
  let busy = false;
  let keyGeneration = 0;
  const clearKey = () => { keyGeneration += 1; keyInput.value = ""; keyPanel.hidden = true; };
  const paint = () => {
    section.querySelector("[data-connection-status]").textContent = connectionText(state);
    section.querySelector("[data-connection-key]").textContent = state.configured ? "Заменить ключ" : "Создать ключ";
    section.querySelector("[data-connection-disconnect]").disabled = !state.configured;
  };
  const request = async (path, options) => {
    if (busy) return;
    const attempt = keyGeneration;
    busy = true;
    feedback.textContent = "";
    section.querySelectorAll("button").forEach((element) => { element.disabled = true; });
    try {
      const response = await fetch(path, { cache: "no-store", ...options, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(await message(response, "Не удалось сохранить настройки подключения."));
      const payload = await response.json();
      state = readState(payload);
      if (typeof payload.token === "string" && attempt === keyGeneration && section.open && !drawer.hidden) {
        keyInput.value = payload.token;
        keyPanel.hidden = false;
      }
    } catch (error) { feedback.textContent = error instanceof Error ? error.message : "Не удалось проверить подключение."; }
    finally {
      busy = false;
      section.querySelectorAll("button").forEach((element) => { element.disabled = false; });
      if (state) paint();
    }
  };
  section.addEventListener("toggle", () => { if (section.open) void request("/api/nomenclature/settings"); else clearKey(); });
  section.querySelector("summary").addEventListener("click", () => { if (section.open) clearKey(); });
  new MutationObserver(() => { if (drawer.hidden) clearKey(); }).observe(drawer, { attributes: true, attributeFilter: ["hidden"] });
  section.querySelector("[data-connection-key]").addEventListener("click", () => {
    if (state?.configured && !window.confirm("Заменить ключ? В 1С потребуется указать новый ключ подключения.")) return;
    clearKey();
    void request("/api/nomenclature/connection", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  });
  section.querySelector("[data-connection-disconnect]").addEventListener("click", () => {
    if (!window.confirm("Отключить поиск номенклатуры?")) return;
    clearKey();
    void request("/api/nomenclature/connection", { method: "DELETE" });
  });
  document.querySelector("#nomenclature-key-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(keyInput.value); }
    catch { keyInput.focus(); keyInput.select(); }
  });
}
