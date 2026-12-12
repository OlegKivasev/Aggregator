import { createCartToast } from "./cart-toast.js";
import { createInlineBrandCreator, replaceBrandSuffix } from "./brand-creator.js?v=brand-edit-1";

let cachedCategories = null;
let sharedDialog = null;

async function loadCategories(signal) {
  if (cachedCategories) return cachedCategories;
  const res = await fetch("/api/nomenclature/categories", { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить категории из 1С.");
  cachedCategories = Array.isArray(payload?.items) ? payload.items : [];
  return cachedCategories;
}

export function canQuickEditNomenclature() {
  const auth = window.aggregatorAuthState;
  if (auth?.enabled) {
    if (auth.user?.isAdmin) return true;
    const perms = Array.isArray(auth.user?.permissions) ? auth.user.permissions : [];
    return perms.includes("nomenclature") && !auth.user?.hideArticle && !auth.user?.hideBrand;
  }
  const nomTab = document.getElementById("nomenclature-function-tab");
  return Boolean(nomTab && !nomTab.hidden);
}

function createQuickEditDialog() {
  const dialog = document.createElement("dialog");
  dialog.id = "nomenclature-quick-edit-dialog";
  dialog.className = "nomenclature-quick-edit-dialog";
  dialog.setAttribute("aria-labelledby", "nomenclature-quick-edit-title");
  dialog.innerHTML = `
    <form class="nomenclature-quick-edit-form" id="nomenclature-quick-edit-form" novalidate>
      <header class="nomenclature-quick-edit-header">
        <div class="nomenclature-quick-edit-heading">
          <h3 id="nomenclature-quick-edit-title">Быстрое изменение номенклатуры</h3>
          <kbd class="nomenclature-quick-edit-kbd">F2</kbd>
        </div>
        <button type="button" class="nomenclature-quick-edit-close" aria-label="Закрыть">×</button>
      </header>
      <div class="nomenclature-quick-edit-body">
        <label class="nomenclature-quick-edit-field">
          <span>Наименование</span>
          <input type="text" id="nqe-name" maxlength="500" autocomplete="off" required />
        </label>
        <div class="nomenclature-quick-edit-row">
          <label class="nomenclature-quick-edit-field">
            <span>Артикул</span>
            <input type="text" id="nqe-article" maxlength="100" autocomplete="off" />
          </label>
          <label class="nomenclature-quick-edit-field">
            <span>Категория</span>
            <select id="nqe-category">
              <option value="">Без категории</option>
            </select>
          </label>
        </div>
        <div class="nomenclature-quick-edit-field">
          <span>Бренд</span>
          <div class="nomenclature-quick-edit-brand-row">
            <input type="search" id="nqe-brand" maxlength="150" placeholder="Начните вводить бренд…" autocomplete="off" />
            <button type="button" class="btn btn-light" id="nqe-brand-clear" hidden>Очистить</button>
          </div>
          <p class="nomenclature-quick-edit-hint" id="nqe-brand-status"></p>
          <div class="nomenclature-quick-edit-brand-list" id="nqe-brand-list"></div>
        </div>
        <p class="nomenclature-quick-edit-status" id="nqe-status" role="status" aria-live="polite"></p>
      </div>
      <footer class="nomenclature-quick-edit-footer">
        <button type="button" class="btn btn-light" id="nqe-cancel">Отмена (Esc)</button>
        <button type="submit" class="btn btn-primary" id="nqe-submit">Сохранить</button>
      </footer>
    </form>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector("#nomenclature-quick-edit-form");
  const closeBtn = dialog.querySelector(".nomenclature-quick-edit-close");
  const nameInput = dialog.querySelector("#nqe-name");
  const articleInput = dialog.querySelector("#nqe-article");
  const categorySelect = dialog.querySelector("#nqe-category");
  const brandInput = dialog.querySelector("#nqe-brand");
  const brandClear = dialog.querySelector("#nqe-brand-clear");
  const brandStatus = dialog.querySelector("#nqe-brand-status");
  const brandList = dialog.querySelector("#nqe-brand-list");
  const statusEl = dialog.querySelector("#nqe-status");
  const cancelBtn = dialog.querySelector("#nqe-cancel");
  const submitBtn = dialog.querySelector("#nqe-submit");
  const showToast = createCartToast(document.body);

  let currentProductId = "";
  let currentOnUpdated = null;
  let selectedBrandId = null;
  let selectedBrandName = "";
  let loadController = null;
  let brandController = null;
  let brandTimer = null;
  let saving = false;

  const brandCreator = createInlineBrandCreator({
    onCreated(brand) {
      const prevBrand = selectedBrandName;
      selectedBrandId = brand.id;
      selectedBrandName = brand.name;
      brandInput.value = brand.name;
      brandClear.hidden = false;
      brandList.replaceChildren();
      brandStatus.textContent = `Бренд «${brand.name}» создан и выбран.`;
      nameInput.value = replaceBrandSuffix(nameInput.value, prevBrand, brand.name);
    },
  });
  brandList.after(brandCreator.triggerButton, brandCreator.panel);

  const setBusy = (busy) => {
    saving = busy;
    nameInput.disabled = busy;
    articleInput.disabled = busy;
    categorySelect.disabled = busy;
    brandInput.disabled = busy;
    brandClear.disabled = busy;
    cancelBtn.disabled = busy;
    submitBtn.disabled = busy;
  };

  const paintCategories = (categories, selectedId, selectedName) => {
    categorySelect.replaceChildren(new Option("Без категории", ""));
    let found = !selectedId;
    for (const cat of categories) {
      if (cat.id === selectedId) found = true;
      categorySelect.append(new Option(cat.name, cat.id));
    }
    if (selectedId && !found) {
      categorySelect.append(new Option(selectedName || "Текущая категория", selectedId));
    }
    categorySelect.value = selectedId || "";
  };

  const paintBrands = (items) => {
    brandList.replaceChildren();
    if (!items.length) return;
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "product-card-brand-option" + (item.id === selectedBrandId ? " is-selected" : "");
      btn.textContent = item.name;
      btn.addEventListener("click", () => {
        const prevBrand = selectedBrandName;
        selectedBrandId = item.id;
        selectedBrandName = item.name;
        brandInput.value = item.name;
        brandClear.hidden = false;
        brandCreator.reset();
        brandStatus.textContent = `Выбран бренд: ${item.name}`;
        brandList.replaceChildren();
        nameInput.value = replaceBrandSuffix(nameInput.value, prevBrand, item.name);
      });
      frag.append(btn);
    }
    brandList.append(frag);
  };

  const searchBrands = async () => {
    brandController?.abort();
    const ctrl = new AbortController();
    brandController = ctrl;
    const q = brandInput.value.trim();
    brandStatus.textContent = "Ищем бренды в 1С…";
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      const res = await fetch(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить бренды.");
      const items = Array.isArray(payload?.items) ? payload.items : [];
      brandStatus.textContent = items.length ? `Найдено брендов: ${items.length}` : "Бренды не найдены.";
      paintBrands(items);
      brandCreator.syncQuery(q, items);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      brandStatus.textContent = error instanceof Error ? error.message : "Не удалось загрузить бренды.";
      brandList.replaceChildren();
    }
  };

  brandInput.addEventListener("input", () => {
    window.clearTimeout(brandTimer);
    brandTimer = window.setTimeout(() => { void searchBrands(); }, 180);
  });

  brandClear.addEventListener("click", () => {
    const prevBrand = selectedBrandName;
    selectedBrandId = null;
    selectedBrandName = "";
    brandInput.value = "";
    brandClear.hidden = true;
    brandCreator.reset();
    brandList.replaceChildren();
    brandStatus.textContent = "Бренд будет очищен.";
    nameInput.value = replaceBrandSuffix(nameInput.value, prevBrand, "");
  });

  const closeDialog = () => {
    if (saving) return;
    loadController?.abort();
    brandController?.abort();
    window.clearTimeout(brandTimer);
    if (dialog.open) dialog.close();
  };

  closeBtn.addEventListener("click", closeDialog);
  cancelBtn.addEventListener("click", closeDialog);
  dialog.addEventListener("cancel", (event) => {
    if (saving) {
      event.preventDefault();
      return;
    }
    loadController?.abort();
    brandController?.abort();
    window.clearTimeout(brandTimer);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || !currentProductId) return;
    const name = nameInput.value.trim();
    const article = articleInput.value.trim();
    if (!name) {
      statusEl.textContent = "Укажите наименование товара.";
      statusEl.dataset.tone = "error";
      nameInput.focus();
      return;
    }
    setBusy(true);
    statusEl.textContent = "Сохраняем в 1С…";
    delete statusEl.dataset.tone;
    try {
      const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(currentProductId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          article,
          brandId: selectedBrandId,
          categoryId: categorySelect.value || null,
          applyNameToReplacements: false,
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось сохранить изменения в 1С.");
      }
      setBusy(false);
      if (dialog.open) dialog.close();
      showToast("Номенклатура сохранена", { tone: "success" });
      currentOnUpdated?.({
        id: currentProductId,
        name: payload?.name ?? name,
        article: payload?.article ?? article,
        brandId: payload?.brandId ?? selectedBrandId,
        brand: payload?.brand ?? selectedBrandName,
        categoryId: payload?.categoryId ?? (categorySelect.value || null),
      });
      document.dispatchEvent(new CustomEvent("aggregator-replacements-changed"));
    } catch (error) {
      setBusy(false);
      statusEl.textContent = error instanceof Error ? error.message : "Не удалось сохранить изменения в 1С.";
      statusEl.dataset.tone = "error";
    }
  });

  return {
    open(product, { onUpdated } = {}) {
      if (!product?.id || !canQuickEditNomenclature()) return;
      loadController?.abort();
      brandController?.abort();
      window.clearTimeout(brandTimer);

      currentProductId = product.id;
      currentOnUpdated = onUpdated || null;
      selectedBrandId = product.brandId || null;
      selectedBrandName = product.brand || "";

      nameInput.value = product.name || "";
      articleInput.value = product.article || "";
      brandInput.value = selectedBrandName;
      brandClear.hidden = !selectedBrandId && !selectedBrandName;
      brandList.replaceChildren();
      brandCreator.reset();
      brandStatus.textContent = selectedBrandName ? `Текущий бренд: ${selectedBrandName}` : "";
      paintCategories(cachedCategories || [], product.categoryId || "", product.category || "");
      statusEl.textContent = "Загружаем реквизиты из 1С…";
      delete statusEl.dataset.tone;
      setBusy(false);

      if (!dialog.open) dialog.showModal();
      requestAnimationFrame(() => {
        nameInput.focus();
        nameInput.select();
      });

      const ctrl = new AbortController();
      loadController = ctrl;
      const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(25_000)]);

      Promise.all([
        fetch(`/api/nomenclature/products/${encodeURIComponent(product.id)}`, { cache: "no-store", signal })
          .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
          .catch(() => ({ ok: false, data: null })),
        loadCategories(signal).catch(() => cachedCategories || []),
      ]).then(([cardRes, categories]) => {
        if (ctrl.signal.aborted || !dialog.open) return;
        const card = cardRes.ok ? cardRes.data : null;
        if (card) {
          // Only overwrite name/article if user hasn't started typing yet
          if (nameInput.value === (product.name || "")) nameInput.value = card.name || nameInput.value;
          if (articleInput.value === (product.article || "")) articleInput.value = card.article ?? articleInput.value;
          selectedBrandId = card.brandId || null;
          selectedBrandName = card.brand || "";
          brandInput.value = selectedBrandName;
          brandClear.hidden = !selectedBrandId && !selectedBrandName;
          brandStatus.textContent = selectedBrandName ? `Текущий бренд: ${selectedBrandName}` : "Бренд не указан";
          paintCategories(categories, card.categoryId || "", card.category || "");
          statusEl.textContent = "";
        } else {
          paintCategories(categories, product.categoryId || "", product.category || "");
          statusEl.textContent = "Не удалось догрузить текущие категорию и бренд из 1С.";
          statusEl.dataset.tone = "error";
        }
      });
    },
  };
}

export function openQuickEditProductDialog(product, options) {
  sharedDialog ??= createQuickEditDialog();
  sharedDialog.open(product, options);
}
