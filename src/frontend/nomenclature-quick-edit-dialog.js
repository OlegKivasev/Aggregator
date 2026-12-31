import { createCartToast } from "./cart-toast.js";
import { createInlineBrandCreator, replaceBrandSuffix } from "./brand-creator.js?v=brand-edit-1";
import { matchCategoryByName } from "./category-rules.js?v=auto-cat-1";
import { createSearchableCombobox, showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-31";

let cachedCategories = null;
let cachedCategoryRules = null;
let sharedDialog = null;

document.addEventListener("aggregator-category-rules-changed", (event) => {
  const rules = event?.detail?.rules;
  cachedCategoryRules = Array.isArray(rules) ? rules : null;
});
document.addEventListener("aggregator-auth-ready", () => {
  cachedCategories = null;
  cachedCategoryRules = null;
});

async function loadCategories(signal) {
  if (cachedCategories) return cachedCategories;
  const res = await fetch("/api/nomenclature/categories", { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить категории из 1С.");
  cachedCategories = Array.isArray(payload?.items) ? payload.items : [];
  return cachedCategories;
}

async function loadCategoryRules(signal) {
  if (cachedCategoryRules) return cachedCategoryRules;
  const res = await fetch("/api/nomenclature/category-rules", { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить правила категорий из 1С.");
  cachedCategoryRules = Array.isArray(payload?.rules) ? payload.rules : [];
  return cachedCategoryRules;
}

const SERVICE_NOMENCLATURE_TYPES = new Set(["service", "work", "operation", "workKind"]);

export function isServiceNomenclature(product) {
  if (!product || typeof product !== "object") return false;
  if (product.isService === true || product.service === true) return true;
  if (product.itemType === "work" || product.itemType === "service") return true;
  if (typeof product.type === "string" && SERVICE_NOMENCLATURE_TYPES.has(product.type)) return true;
  return false;
}

function normalizeServiceNameText(value) {
  const trimmed = String(value || "").replace(/\u00a0/g, " ").trim().toLocaleLowerCase("ru-RU");
  if (!trimmed) return "";
  return trimmed.charAt(0).toLocaleUpperCase("ru-RU") + trimmed.slice(1);
}

export function canQuickEditNomenclature() {
  const auth = window.aggregatorAuthState;
  if (auth?.enabled) {
    if (auth.user?.isAdmin) return true;
    if (auth.user?.readOnly) return false;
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
        <label class="nomenclature-quick-edit-checkbox" data-nqe-service-only hidden>
          <input type="checkbox" id="nqe-normalize-service-name" />
          <span>Нормализация наименования</span>
        </label>
        <div class="nomenclature-quick-edit-row" data-nqe-product-only>
          <label class="nomenclature-quick-edit-field">
            <span>Артикул</span>
            <input type="text" id="nqe-article" maxlength="100" autocomplete="off" />
          </label>
          <div class="nomenclature-quick-edit-field">
            <label for="nqe-category">Категория</label>
            <div id="nqe-category-host"></div>
            <p class="nomenclature-quick-edit-hint" id="nqe-category-hint"></p>
          </div>
        </div>
        <div class="nomenclature-quick-edit-field" data-nqe-product-only>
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
  const titleEl = dialog.querySelector("#nomenclature-quick-edit-title");
  const productOnlyEls = [...dialog.querySelectorAll("[data-nqe-product-only]")];
  const serviceOnlyEls = [...dialog.querySelectorAll("[data-nqe-service-only]")];
  const closeBtn = dialog.querySelector(".nomenclature-quick-edit-close");
  const nameInput = dialog.querySelector("#nqe-name");
  const normalizeServiceCheckbox = dialog.querySelector("#nqe-normalize-service-name");
  const articleInput = dialog.querySelector("#nqe-article");
  const categoryHost = dialog.querySelector("#nqe-category-host");
  const categoryHint = dialog.querySelector("#nqe-category-hint");
  const brandInput = dialog.querySelector("#nqe-brand");
  const brandClear = dialog.querySelector("#nqe-brand-clear");
  const brandStatus = dialog.querySelector("#nqe-brand-status");
  const brandList = dialog.querySelector("#nqe-brand-list");
  const statusEl = dialog.querySelector("#nqe-status");
  const cancelBtn = dialog.querySelector("#nqe-cancel");
  const submitBtn = dialog.querySelector("#nqe-submit");
  const showToast = createCartToast(document.body);

  let currentProductId = "";
  let currentItemType = "";
  let currentOnUpdated = null;
  let loadedCard = null;
  let isServiceMode = false;
  let selectedBrandId = null;
  let selectedBrandName = "";
  let selectedCategoryId = "";
  let selectedCategoryName = "";
  let categoryOptions = [];
  let loadController = null;
  let brandController = null;
  let brandTimer = null;
  let saving = false;
  let activeCategoryRules = cachedCategoryRules || [];
  let rulesLoaded = Boolean(cachedCategoryRules);
  let categoriesLoaded = Boolean(cachedCategories);
  let userEditedName = false;
  let userToggledNormalize = false;
  let userPickedCategoryManually = false;
  let autoChangedCategoryName = "";

  const categoryCombo = createSearchableCombobox({
    id: "nqe-category",
    placeholder: "Без категории — введите для поиска…",
    ariaLabel: "Категория",
    emptyOptionLabel: "Без категории",
    emptyText: "Категории не найдены",
    allowClear: true,
    onSelect: (id, name) => {
      selectedCategoryId = id || "";
      selectedCategoryName = name || "";
      userPickedCategoryManually = true;
      autoChangedCategoryName = "";
      categoryHint.textContent = "";
    },
    onClear: () => {
      selectedCategoryId = "";
      selectedCategoryName = "";
      userPickedCategoryManually = true;
      autoChangedCategoryName = "";
      categoryHint.textContent = "";
    },
  });
  categoryHost.append(categoryCombo.el);

  const applyAutoCategoryByName = ({ force = false } = {}) => {
    if (isServiceMode) return null;
    if (!force && userPickedCategoryManually) return null;
    if (!activeCategoryRules.length) return null;
    const matched = matchCategoryByName(nameInput.value, activeCategoryRules);
    if (!matched || !matched.categoryId) return null;
    let existing = categoryOptions.find((opt) => opt.id === matched.categoryId);
    if (!existing) {
      if (!categoriesLoaded || matched.categoryName) {
        existing = { id: matched.categoryId, name: matched.categoryName || "Категория" };
        categoryOptions = [...categoryOptions, existing];
      } else {
        return null;
      }
    }
    const matchedLabel = existing.name || matched.categoryName || "";
    const changed = selectedCategoryId !== matched.categoryId;
    selectedCategoryId = matched.categoryId;
    selectedCategoryName = matchedLabel;
    categoryCombo.setOptions(categoryOptions, selectedCategoryId, selectedCategoryName);
    if (changed) {
      autoChangedCategoryName = matchedLabel;
      categoryHint.textContent = `Категория подобрана автоматически: «${matchedLabel}».`;
    }
    return { categoryId: matched.categoryId, categoryName: matchedLabel, changed };
  };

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
      userEditedName = true;
      applyAutoCategoryByName();
    },
  });
  brandList.after(brandCreator.triggerButton, brandCreator.panel);

  const applyServiceMode = (nextIsService) => {
    isServiceMode = Boolean(nextIsService);
    dialog.dataset.itemKind = isServiceMode ? "service" : "product";
    titleEl.textContent = isServiceMode ? "Быстрое изменение услуги" : "Быстрое изменение номенклатуры";
    for (const el of productOnlyEls) {
      el.hidden = isServiceMode;
    }
    for (const el of serviceOnlyEls) {
      el.hidden = !isServiceMode;
    }
    if (isServiceMode) {
      categoryCombo.close();
      categoryHint.textContent = "";
      autoChangedCategoryName = "";
      brandList.replaceChildren();
      brandStatus.textContent = "";
      brandCreator.reset();
    }
  };

  const setBusy = (busy) => {
    saving = busy;
    nameInput.disabled = busy;
    normalizeServiceCheckbox.disabled = busy;
    articleInput.disabled = busy;
    categoryCombo.setDisabled(busy);
    brandInput.disabled = busy;
    brandClear.disabled = busy;
    cancelBtn.disabled = busy;
    submitBtn.disabled = busy;
  };

  const paintCategories = (categories, selectedId, selectedName) => {
    const opts = Array.isArray(categories) ? categories.map((c) => ({ id: c.id, name: c.name })) : [];
    const found = selectedId ? opts.find((c) => c.id === selectedId) : null;
    if (selectedId && !found) {
      opts.push({ id: selectedId, name: selectedName || "Текущая категория" });
    }
    categoryOptions = opts;
    selectedCategoryId = selectedId || "";
    selectedCategoryName = selectedId ? (found?.name || selectedName || "Текущая категория") : "";
    categoryCombo.setOptions(categoryOptions, selectedCategoryId, selectedCategoryName);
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
        userEditedName = true;
        applyAutoCategoryByName();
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

  nameInput.addEventListener("input", () => {
    userEditedName = true;
    applyAutoCategoryByName();
  });

  normalizeServiceCheckbox.addEventListener("change", () => {
    userToggledNormalize = true;
    if (isServiceMode && normalizeServiceCheckbox.checked) {
      const normalized = normalizeServiceNameText(nameInput.value);
      if (normalized) nameInput.value = normalized;
    }
  });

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
    userEditedName = true;
    applyAutoCategoryByName();
  });

  const closeDialog = () => {
    if (saving) return;
    categoryCombo.close();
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
    categoryCombo.close();
    loadController?.abort();
    brandController?.abort();
    window.clearTimeout(brandTimer);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || !currentProductId) return;
    let name = nameInput.value.trim();
    const article = articleInput.value.trim();
    if (!name) {
      statusEl.textContent = isServiceMode ? "Укажите наименование услуги." : "Укажите наименование товара.";
      statusEl.dataset.tone = "error";
      nameInput.focus();
      return;
    }
    if (isServiceMode && normalizeServiceCheckbox.checked) {
      name = normalizeServiceNameText(name);
      nameInput.value = name;
    }
    if (!isServiceMode && categoryCombo.getInputValue().trim() && !selectedCategoryId) {
      statusEl.textContent = "Выберите категорию из списка или очистите поле категории.";
      statusEl.dataset.tone = "error";
      categoryCombo.input.focus();
      return;
    }
    loadController?.abort();
    setBusy(true);
    statusEl.textContent = isServiceMode ? "Сохраняем услугу в 1С…" : "Проверяем категорию и сохраняем в 1С…";
    delete statusEl.dataset.tone;
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: isServiceMode ? "Запись услуги" : "Запись номенклатуры",
      subtitle: "Сохранение изменений в 1С…",
    });
    try {
      if (!isServiceMode && !userPickedCategoryManually) {
        if (!rulesLoaded) {
          activeCategoryRules = await loadCategoryRules(AbortSignal.timeout(10_000)).catch(() => cachedCategoryRules || []);
          rulesLoaded = true;
        }
        applyAutoCategoryByName({ force: true });
      }
      const nextCategoryId = isServiceMode ? (loadedCard?.categoryId ?? null) : (selectedCategoryId || null);
      const nextCategoryName = isServiceMode ? (loadedCard?.category ?? "") : (selectedCategoryId ? selectedCategoryName : "");
      const requestBody = isServiceMode
        ? {
          name,
          article: loadedCard?.article ?? "",
          brandId: loadedCard?.brandId ?? null,
          categoryId: nextCategoryId,
          normalizeServiceName: normalizeServiceCheckbox.checked,
          applyNameToReplacements: false,
        }
        : {
          name,
          article,
          brandId: selectedBrandId,
          categoryId: nextCategoryId,
          applyNameToReplacements: false,
        };
      const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(currentProductId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось сохранить изменения в 1С.");
      }
      const updated = {
        id: currentProductId,
        type: currentItemType || (isServiceMode ? "service" : "stock"),
        isService: isServiceMode,
        name: payload?.name ?? name,
        article: payload?.article ?? requestBody.article,
        brandId: payload?.brandId ?? requestBody.brandId,
        brand: payload?.brand ?? (isServiceMode ? (loadedCard?.brand ?? "") : selectedBrandName),
        categoryId: payload?.categoryId ?? nextCategoryId,
        category: payload?.category ?? nextCategoryName,
        ...(isServiceMode ? { normalizeServiceName: payload?.normalizeServiceName ?? normalizeServiceCheckbox.checked } : {}),
        source: "quick-edit",
      };
      postingOverlay.close();
      setBusy(false);
      if (dialog.open) dialog.close();
      showToast(
        isServiceMode
          ? "Услуга сохранена"
          : autoChangedCategoryName
            ? `Номенклатура сохранена (категория: ${autoChangedCategoryName})`
            : "Номенклатура сохранена",
        false,
      );
      currentOnUpdated?.(updated);
      document.dispatchEvent(new CustomEvent("aggregator-nomenclature-updated", { detail: updated }));
      document.dispatchEvent(new CustomEvent("aggregator-replacements-changed", { detail: updated }));
    } catch (error) {
      postingOverlay.close();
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

      const initialIsService = isServiceNomenclature(product);
      currentProductId = product.id;
      currentItemType = typeof product.type === "string" ? product.type : (initialIsService ? "service" : "");
      currentOnUpdated = onUpdated || null;
      loadedCard = null;
      selectedBrandId = initialIsService ? null : (product.brandId || null);
      selectedBrandName = initialIsService ? "" : (product.brand || "");
      activeCategoryRules = cachedCategoryRules || [];
      rulesLoaded = Boolean(cachedCategoryRules);
      categoriesLoaded = Boolean(cachedCategories);
      userEditedName = false;
      userToggledNormalize = false;
      userPickedCategoryManually = false;
      autoChangedCategoryName = "";
      categoryHint.textContent = "";

      nameInput.value = product.name || "";
      normalizeServiceCheckbox.checked = typeof product.normalizeServiceName === "boolean" ? product.normalizeServiceName : true;
      articleInput.value = initialIsService ? "" : (product.article || "");
      brandInput.value = selectedBrandName;
      brandClear.hidden = !selectedBrandId && !selectedBrandName;
      brandList.replaceChildren();
      brandCreator.reset();
      brandStatus.textContent = selectedBrandName ? `Текущий бренд: ${selectedBrandName}` : "";
      paintCategories(cachedCategories || [], initialIsService ? "" : (product.categoryId || ""), initialIsService ? "" : (product.category || ""));
      applyServiceMode(initialIsService);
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
        initialIsService ? Promise.resolve(cachedCategories || []) : loadCategories(signal).catch(() => cachedCategories || []),
        initialIsService ? Promise.resolve(cachedCategoryRules || []) : loadCategoryRules(signal).catch(() => cachedCategoryRules || []),
      ]).then(async ([cardRes, categories, rules]) => {
        if (ctrl.signal.aborted || !dialog.open) return;
        const card = cardRes.ok ? cardRes.data : null;
        loadedCard = card;
        if (card?.type) {
          currentItemType = card.type;
          applyServiceMode(isServiceNomenclature({ type: card.type }));
        }
        if (isServiceMode) {
          if (card) {
            if (!userEditedName && nameInput.value === (product.name || "")) nameInput.value = card.name || nameInput.value;
            if (!userToggledNormalize && typeof card.normalizeServiceName === "boolean") {
              normalizeServiceCheckbox.checked = card.normalizeServiceName;
            }
            statusEl.textContent = "";
          } else {
            statusEl.textContent = "Не удалось догрузить реквизиты услуги из 1С.";
            statusEl.dataset.tone = "error";
          }
          return;
        }
        let resolvedCategories = categories;
        let resolvedRules = rules;
        if (initialIsService && (!cachedCategories || !cachedCategoryRules)) {
          [resolvedCategories, resolvedRules] = await Promise.all([
            loadCategories(signal).catch(() => cachedCategories || []),
            loadCategoryRules(signal).catch(() => cachedCategoryRules || []),
          ]);
          if (ctrl.signal.aborted || !dialog.open) return;
        }
        categoriesLoaded = Boolean(cachedCategories);
        activeCategoryRules = Array.isArray(resolvedRules) ? resolvedRules : [];
        rulesLoaded = Boolean(cachedCategoryRules);
        if (card) {
          // Only overwrite name/article if user hasn't started typing yet
          if (!userEditedName && nameInput.value === (product.name || "")) nameInput.value = card.name || nameInput.value;
          if (articleInput.value === (product.article || "")) articleInput.value = card.article ?? articleInput.value;
          selectedBrandId = card.brandId || null;
          selectedBrandName = card.brand || "";
          brandInput.value = selectedBrandName;
          brandClear.hidden = !selectedBrandId && !selectedBrandName;
          brandStatus.textContent = selectedBrandName ? `Текущий бренд: ${selectedBrandName}` : "Бренд не указан";
          const preferredCatId = userPickedCategoryManually ? selectedCategoryId : (card.categoryId || "");
          const preferredCatName = userPickedCategoryManually ? selectedCategoryName : (card.category || "");
          paintCategories(resolvedCategories, preferredCatId, preferredCatName);
          if (userEditedName && !userPickedCategoryManually) {
            applyAutoCategoryByName();
          }
          statusEl.textContent = "";
        } else {
          const preferredCatId = userPickedCategoryManually ? selectedCategoryId : (product.categoryId || "");
          const preferredCatName = userPickedCategoryManually ? selectedCategoryName : (product.category || "");
          paintCategories(resolvedCategories, preferredCatId, preferredCatName);
          if (userEditedName && !userPickedCategoryManually) {
            applyAutoCategoryByName();
          }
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
