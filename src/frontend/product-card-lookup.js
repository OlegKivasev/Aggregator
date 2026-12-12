import { openProductCard } from "./product-card.js?v=writeoff-orders-1";
import { createCartToast } from "./cart-toast.js";

let lookupToast = null;
let pickerDialog = null;

function notifyLookup(message, error = false) {
  if (!lookupToast) lookupToast = createCartToast(document.body);
  lookupToast(message, error);
}

export function canOpenNomenclatureCards() {
  const auth = window.aggregatorAuthState;
  if (!auth?.enabled) return true;
  const user = auth.user;
  return Boolean(user && (user.isAdmin || (Array.isArray(user.permissions) && user.permissions.includes("nomenclature"))));
}

function showCandidatePicker(candidates, queryLabel, trigger = null) {
  if (!pickerDialog) {
    pickerDialog = document.createElement("dialog");
    pickerDialog.className = "product-lookup-picker-dialog";
    pickerDialog.setAttribute("aria-labelledby", "product-lookup-picker-title");
    document.body.append(pickerDialog);
    pickerDialog.addEventListener("click", (event) => {
      if (event.target === pickerDialog) pickerDialog.close();
    });
  }
  pickerDialog.innerHTML = "";
  const header = document.createElement("div");
  header.className = "product-lookup-picker__header";
  const title = document.createElement("h3");
  title.id = "product-lookup-picker-title";
  title.textContent = "Выберите карточку номенклатуры";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn btn-outline-secondary btn-sm";
  close.textContent = "Закрыть";
  close.addEventListener("click", () => pickerDialog.close());
  header.append(title, close);

  const sub = document.createElement("p");
  sub.className = "product-lookup-picker__sub";
  sub.textContent = `Найдено несколько карточек в 1С по «${queryLabel}»:`;

  const list = document.createElement("div");
  list.className = "product-lookup-picker__list";
  for (const item of candidates) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "product-lookup-picker__item";
    const nameEl = document.createElement("span");
    nameEl.className = "product-lookup-picker__name";
    nameEl.textContent = item.name;
    const meta = document.createElement("span");
    meta.className = "product-lookup-picker__meta";
    meta.textContent = [item.brand, item.article].filter(Boolean).join(" · ");
    btn.append(nameEl, meta);
    btn.addEventListener("click", () => {
      pickerDialog.close();
      openProductCard({ id: item.id, name: item.name, article: item.article }, trigger || btn);
    });
    list.append(btn);
  }

  pickerDialog.append(header, sub, list);
  pickerDialog.showModal();
}

export async function openProductCardByPart({ productId = "", article = "", brand = "", title = "", trigger = null } = {}) {
  if (!canOpenNomenclatureCards()) {
    notifyLookup("Нет доступа к разделу «Номенклатура» для открытия карточки товара.", true);
    return;
  }
  const cleanId = String(productId || "").trim();
  if (/^[0-9a-f-]{36}$/i.test(cleanId)) {
    openProductCard({ id: cleanId, name: title || article || "Товар", article }, trigger);
    return;
  }
  const cleanArticle = String(article || "").trim();
  const cleanBrand = String(brand || "").trim();
  const cleanTitle = String(title || "").trim();
  if (!cleanArticle && cleanTitle.length < 3) {
    notifyLookup("У позиции нет артикула для поиска карточки в 1С.", true);
    return;
  }

  const params = new URLSearchParams();
  if (cleanArticle) params.set("article", cleanArticle);
  if (cleanBrand) params.set("brand", cleanBrand);
  if (cleanTitle) params.set("title", cleanTitle);

  try {
    const response = await fetch(`/api/nomenclature/lookup-by-part?${params.toString()}`, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      notifyLookup(payload?.message || "Не удалось найти карточку номенклатуры в 1С.", true);
      return;
    }
    const items = Array.isArray(payload?.items) ? payload.items : [];
    if (!items.length) {
      notifyLookup(`Карточка «${cleanArticle || cleanTitle}» не найдена в 1С.`, true);
      return;
    }
    const exactBrandMatches = items.filter((item) => item.brandMatch);
    if (items.length === 1) {
      const only = items[0];
      openProductCard({ id: only.id, name: only.name, article: only.article }, trigger);
      return;
    }
    if (exactBrandMatches.length === 1) {
      const only = exactBrandMatches[0];
      openProductCard({ id: only.id, name: only.name, article: only.article }, trigger);
      return;
    }
    showCandidatePicker(exactBrandMatches.length > 1 ? exactBrandMatches : items, [cleanBrand, cleanArticle || cleanTitle].filter(Boolean).join(" "), trigger);
  } catch {
    notifyLookup("Не удалось выполнить поиск карточки номенклатуры.", true);
  }
}

export function createPartCardBlock({
  productId = "",
  brand = "",
  article = "",
  codeLabel = "",
  title = "",
  brandFirst = true,
  className = "",
  fallbackCode = "",
} = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className ? `part-card-block ${className}` : "part-card-block";
  btn.dataset.openNomenclaturePart = "";
  if (productId) btn.dataset.partProductId = productId;
  btn.dataset.partArticle = article || "";
  btn.dataset.partBrand = brand || "";
  btn.dataset.partTitle = title || "";
  btn.title = "Открыть карточку товара в 1С";

  const codeText = codeLabel || [brand, article || fallbackCode].filter(Boolean).join(" ").trim();
  const titleText = String(title || "").trim();

  const makeCode = () => {
    const codeEl = document.createElement("span");
    codeEl.className = "part-card-block__code";
    codeEl.textContent = codeText;
    return codeEl;
  };
  const makeTitle = () => {
    const titleEl = document.createElement("span");
    titleEl.className = "part-card-block__title";
    titleEl.textContent = titleText;
    return titleEl;
  };

  if (brandFirst) {
    if (codeText) btn.append(makeCode());
    if (titleText) btn.append(makeTitle());
  } else {
    if (titleText) btn.append(makeTitle());
    if (codeText) btn.append(makeCode());
  }
  return btn;
}

let partLinkDelegated = false;
export function bindPartCardLinks() {
  if (partLinkDelegated) return;
  partLinkDelegated = true;
  document.addEventListener("click", (event) => {
    const btn = event.target?.closest?.("[data-open-nomenclature-part]");
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    void openProductCardByPart({
      productId: btn.dataset.partProductId || "",
      article: btn.dataset.partArticle || "",
      brand: btn.dataset.partBrand || "",
      title: btn.dataset.partTitle || btn.textContent?.trim() || "",
      trigger: btn,
    });
  });
}
