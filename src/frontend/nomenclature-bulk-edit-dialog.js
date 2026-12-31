import { createCartToast } from "./cart-toast.js";
import { createInlineBrandCreator, createInlineBrandEditor } from "./brand-creator.js?v=brand-edit-1";
import { createPartCardBlock } from "./product-card-lookup.js";
import { createSearchableCombobox, showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-31";

const maxBulkEditItems = 50;
let cachedCategories = null;

export function createNomenclatureBulkEditDialog({ onUpdated } = {}) {
  const dialog = document.getElementById("nomenclature-bulk-edit-dialog");
  const form = document.getElementById("nomenclature-bulk-edit-form");
  const summary = document.getElementById("nomenclature-bulk-edit-summary");
  const list = document.getElementById("nomenclature-bulk-edit-list");
  const brandInput = document.getElementById("nomenclature-bulk-edit-brand");
  const brandEdit = document.getElementById("nomenclature-bulk-edit-brand-edit");
  const brandClear = document.getElementById("nomenclature-bulk-edit-brand-clear");
  const brandStatus = document.getElementById("nomenclature-bulk-edit-brand-status");
  const brandList = document.getElementById("nomenclature-bulk-edit-brand-list");
  let selectedBrandMeta = null;
  let brandRenamedInSession = false;
  const brandCreator = createInlineBrandCreator({
    onCreated: (brand) => {
      selectedBrandId = brand.id;
      selectedBrandName = brand.name;
      selectedBrandMeta = brand;
      brandInput.value = brand.name;
      if (brandEdit) brandEdit.hidden = false;
      brandClear.hidden = false;
      brandEditor.close();
      brandStatus.textContent = `Бренд «${brand.name}» создан и выбран.`;
      brandList.replaceChildren();
    },
  });
  const brandEditor = createInlineBrandEditor({
    onUpdated: ({ brand, previousName, updatedProductsCount }) => {
      selectedBrandId = brand.id;
      selectedBrandName = brand.name;
      selectedBrandMeta = brand;
      brandInput.value = brand.name;
      if (brandEdit) brandEdit.hidden = false;
      brandClear.hidden = false;
      if ((previousName && previousName !== brand.name) || updatedProductsCount > 0) {
        brandRenamedInSession = true;
      }
      brandStatus.textContent = updatedProductsCount > 0
        ? `Бренд «${brand.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
        : `Бренд «${brand.name}» сохранён.`;
      brandList.replaceChildren();
    },
  });
  brandList?.after(brandCreator.triggerButton, brandCreator.panel, brandEditor.panel);
  const categoryHost = document.getElementById("nomenclature-bulk-edit-category-host");
  const status = document.getElementById("nomenclature-bulk-edit-status");
  const cancelButton = document.getElementById("nomenclature-bulk-edit-cancel");
  const submitButton = document.getElementById("nomenclature-bulk-edit-submit");
  const showToast = createCartToast(document.body);

  if (!dialog || !form || !summary || !list || !brandInput || !brandClear || !brandStatus || !brandList || !categoryHost || !status || !cancelButton || !submitButton) {
    return { open() {} };
  }

  let selectedProducts = [];
  let selectedBrandId = "";
  let selectedBrandName = "";
  let selectedCategoryId = "";
  let selectedCategoryName = "";
  let submitting = false;
  let opener = null;
  let brandTimer = null;
  let brandController = null;
  let categoryController = null;

  const categoryCombo = createSearchableCombobox({
    id: "nomenclature-bulk-edit-category",
    placeholder: "Не изменять — введите для поиска…",
    ariaLabel: "Категория",
    emptyOptionLabel: "Не изменять",
    emptyText: "Категории не найдены",
    allowClear: true,
    onSelect: (id, name) => {
      selectedCategoryId = id || "";
      selectedCategoryName = name || "";
    },
    onClear: () => {
      selectedCategoryId = "";
      selectedCategoryName = "";
    },
  });
  categoryHost.replaceChildren(categoryCombo.el);

  const setBusy = (busy) => {
    submitting = busy;
    brandInput.disabled = busy;
    if (brandEdit) brandEdit.disabled = busy;
    brandClear.disabled = busy;
    categoryCombo.setDisabled(busy);
    cancelButton.disabled = busy;
    submitButton.disabled = busy || selectedProducts.length < 1 || selectedProducts.length > maxBulkEditItems;
  };

  const renderProducts = () => {
    list.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const item of selectedProducts) {
      const row = document.createElement("li");
      row.className = "nomenclature-interchangeable__item";
      row.append(createPartCardBlock({
        productId: item.id || "",
        brand: item.brand || "",
        article: item.article || "",
        title: item.name || "",
        brandFirst: false,
        className: "nomenclature-interchangeable__part",
      }));
      fragment.append(row);
    }
    list.append(fragment);
  };

  const paintBrands = (items) => {
    brandList.replaceChildren();
    if (!items.length) return;
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "product-card-brand-option" + (item.id === selectedBrandId ? " is-selected" : "");
      btn.textContent = item.name;
      btn.addEventListener("click", () => {
        selectedBrandId = item.id;
        selectedBrandName = item.name;
        selectedBrandMeta = item;
        brandInput.value = item.name;
        if (brandEdit) brandEdit.hidden = false;
        brandClear.hidden = false;
        brandCreator.reset();
        brandEditor.close();
        brandStatus.textContent = `Выбран бренд: ${item.name}`;
        brandList.replaceChildren();
      });
      fragment.append(btn);
    }
    brandList.append(fragment);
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
      const response = await fetch(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok) throw new Error(payload?.message || "Не удалось загрузить бренды.");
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

  const loadCategories = async () => {
    if (cachedCategories) {
      categoryCombo.setOptions(cachedCategories, selectedCategoryId, selectedCategoryName);
      return;
    }
    categoryController?.abort();
    const ctrl = new AbortController();
    categoryController = ctrl;
    try {
      const response = await fetch("/api/nomenclature/categories", {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok) return;
      const items = Array.isArray(payload?.items) ? payload.items : [];
      cachedCategories = items;
      categoryCombo.setOptions(items, selectedCategoryId, selectedCategoryName);
    } catch { /* Ignore abort/transient errors; user can still pick brand. */ }
  };

  const open = (products, trigger = null) => {
    const unique = [];
    const seen = new Set();
    for (const item of products ?? []) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    if (unique.length < 1) return;
    selectedProducts = unique;
    selectedBrandId = "";
    selectedBrandName = "";
    selectedBrandMeta = null;
    brandRenamedInSession = false;
    brandInput.value = "";
    if (brandEdit) brandEdit.hidden = true;
    brandClear.hidden = true;
    brandCreator.reset();
    brandEditor.close();
    brandStatus.textContent = "";
    brandList.replaceChildren();
    selectedCategoryId = "";
    selectedCategoryName = "";
    categoryCombo.setOptions(cachedCategories || [], "", "");
    opener = trigger;
    summary.textContent = `Выбрано товаров: ${unique.length.toLocaleString("ru-RU")}`;
    renderProducts();
    if (unique.length > maxBulkEditItems) {
      status.textContent = `За один раз можно изменить не более ${maxBulkEditItems} товаров. Уменьшите выделение.`;
      status.dataset.tone = "error";
    } else {
      status.textContent = "";
      delete status.dataset.tone;
    }
    setBusy(false);
    dialog.showModal();
    void loadCategories();
    brandInput.focus();
  };

  brandInput.addEventListener("input", () => {
    clearTimeout(brandTimer);
    const q = brandInput.value.trim();
    if (!q || q !== selectedBrandName) {
      selectedBrandId = "";
      selectedBrandMeta = null;
      if (!q) selectedBrandName = "";
      if (brandEdit) brandEdit.hidden = true;
      brandClear.hidden = true;
      brandEditor.close();
    }
    brandTimer = setTimeout(() => void searchBrands(), q ? 250 : 0);
  });
  brandInput.addEventListener("focus", () => {
    if (!brandList.childElementCount) void searchBrands();
  });
  brandEdit?.addEventListener("click", () => {
    if (!selectedBrandId) return;
    brandCreator.reset();
    brandList.replaceChildren();
    void brandEditor.open(selectedBrandMeta || { id: selectedBrandId, name: selectedBrandName });
  });
  brandClear.addEventListener("click", () => {
    selectedBrandId = "";
    selectedBrandName = "";
    selectedBrandMeta = null;
    brandInput.value = "";
    if (brandEdit) brandEdit.hidden = true;
    brandClear.hidden = true;
    brandCreator.reset();
    brandEditor.close();
    brandStatus.textContent = "";
    brandList.replaceChildren();
    brandInput.focus();
  });

  cancelButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (submitting || brandEditor.isSaving()) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    clearTimeout(brandTimer);
    brandController?.abort();
    categoryController?.abort();
    categoryCombo.close();
    brandEditor.close();
    selectedProducts = [];
    list.replaceChildren();
    brandList.replaceChildren();
    status.textContent = "";
    delete status.dataset.tone;
    const renamed = brandRenamedInSession;
    brandRenamedInSession = false;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
    if (renamed) document.dispatchEvent(new CustomEvent("aggregator-replacements-changed"));
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || selectedProducts.length < 1 || selectedProducts.length > maxBulkEditItems) return;
    if (categoryCombo.getInputValue().trim() && !selectedCategoryId) {
      status.textContent = "Выберите категорию из списка или очистите поле категории.";
      status.dataset.tone = "error";
      categoryCombo.input.focus();
      return;
    }
    const categoryId = selectedCategoryId || undefined;
    if (brandInput.value.trim() && !selectedBrandId) {
      status.textContent = "Выберите бренд из списка или очистите поле бренда.";
      status.dataset.tone = "error";
      brandInput.focus();
      return;
    }
    const brandId = selectedBrandId || undefined;
    if (!brandId && !categoryId) {
      status.textContent = "Выберите новый бренд или новую категорию.";
      status.dataset.tone = "error";
      return;
    }
    setBusy(true);
    status.textContent = "Сохраняем изменения в 1С…";
    delete status.dataset.tone;
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: "Запись номенклатуры",
      subtitle: `Сохранение изменений (${selectedProducts.length}) в 1С…`,
    });
    try {
      const response = await fetch("/api/nomenclature/products/bulk-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: selectedProducts.map((item) => item.id),
          ...(brandId ? { brandId } : {}),
          ...(categoryId ? { categoryId } : {}),
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить выбранные товары.");
      }
      const updatedCount = Number.isSafeInteger(payload.updatedCount) ? payload.updatedCount : 0;
      postingOverlay.close();
      dialog.close();
      showToast(updatedCount > 0
        ? `Изменено товаров: ${updatedCount.toLocaleString("ru-RU")}.`
        : "У выбранных товаров уже указаны эти значения.");
      onUpdated?.(updatedCount);
    } catch (error) {
      status.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте товары в 1С перед повтором."
        : error instanceof Error ? error.message : "Не удалось изменить выбранные товары.";
      status.dataset.tone = "error";
    } finally {
      postingOverlay.close();
      setBusy(false);
    }
  });

  return { open };
}
