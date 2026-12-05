import { createCartToast } from "./cart-toast.js";
import { createBrandEditorForm } from "./brand-creator.js?v=brand-edit-1";

export function createNomenclatureBrandsDialog({ onBrandRenamed } = {}) {
  const dialog = document.getElementById("nomenclature-brands-dialog");
  const closeButton = document.getElementById("nomenclature-brands-close");
  const listView = document.getElementById("nomenclature-brands-list-view");
  const searchInput = document.getElementById("nomenclature-brands-search");
  const createButton = document.getElementById("nomenclature-brands-create");
  const status = document.getElementById("nomenclature-brands-status");
  const list = document.getElementById("nomenclature-brands-list");
  const editorView = document.getElementById("nomenclature-brands-editor-view");
  const backButton = document.getElementById("nomenclature-brands-back");
  const editorHost = document.getElementById("nomenclature-brands-editor-host");
  const showToast = createCartToast(document.body);

  if (!dialog || !closeButton || !listView || !searchInput || !createButton || !status || !list || !editorView || !backButton || !editorHost) {
    return { open() {} };
  }

  let opener = null;
  let searchTimer = null;
  let requestController = null;
  let dialogController = null;
  let activeForm = null;
  let currentItems = [];
  let needsStockRefresh = false;

  const setStatus = (message, tone = "notice") => {
    status.textContent = message;
    if (tone === "error") status.dataset.tone = "error";
    else delete status.dataset.tone;
  };

  const showListView = (focusSearch = false) => {
    requestController?.abort();
    requestController = null;
    activeForm = null;
    editorHost.replaceChildren();
    editorView.hidden = true;
    listView.hidden = false;
    if (focusSearch) searchInput.focus();
  };

  const openEditor = (mode, brand = null) => {
    requestController?.abort();
    requestController = null;
    listView.hidden = true;
    editorView.hidden = false;
    editorHost.replaceChildren();
    activeForm = createBrandEditorForm({
      mode,
      initialBrand: brand,
      classPrefix: "brand-editor",
      getSignal: () => dialogController?.signal,
      onSaved: ({ brand: saved, previousName, updatedProductsCount }) => {
        if (mode === "create") {
          const exists = currentItems.some((item) => item.id === saved.id);
          if (!exists) {
            currentItems = [...currentItems, saved].sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
          }
          paintList();
          showListView(true);
          showToast(`Бренд «${saved.name}» создан в 1С.`);
        } else {
          currentItems = currentItems
            .map((item) => (item.id === saved.id ? saved : item))
            .sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
          if ((previousName && previousName !== saved.name) || updatedProductsCount > 0) {
            needsStockRefresh = true;
          }
          paintList();
          showListView(true);
          showToast(updatedProductsCount > 0
            ? `Бренд «${saved.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
            : `Бренд «${saved.name}» сохранён.`);
        }
      },
      onCancel: () => showListView(true),
    });
    editorHost.append(activeForm.element);
    activeForm.focus();
  };

  const openBrandForEdit = async (item) => {
    if (typeof item.synonyms === "string" && typeof item.normalizeName === "boolean") {
      openEditor("edit", item);
      return;
    }
    requestController?.abort();
    const ctrl = new AbortController();
    requestController = ctrl;
    listView.hidden = true;
    editorView.hidden = false;
    const loading = document.createElement("p");
    loading.className = "product-card-muted";
    loading.textContent = "Загружаем данные бренда из 1С…";
    editorHost.replaceChildren(loading);
    try {
      const signals = [ctrl.signal, AbortSignal.timeout(35_000)];
      if (dialogController) signals.push(dialogController.signal);
      const response = await fetch(`/api/nomenclature/brands/${encodeURIComponent(item.id)}`, {
        cache: "no-store",
        signal: AbortSignal.any(signals),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !payload?.ok || !payload?.brand) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить бренд из 1С.");
      }
      openEditor("edit", payload.brand);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      const err = document.createElement("p");
      err.className = "product-card-error";
      err.setAttribute("role", "alert");
      err.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Повторите попытку."
        : error instanceof Error ? error.message : "Не удалось загрузить бренд из 1С.";
      editorHost.replaceChildren(err);
    }
  };

  const paintList = () => {
    list.replaceChildren();
    if (!currentItems.length) return;
    const fragment = document.createDocumentFragment();
    for (const item of currentItems) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "nomenclature-brand-row";
      row.dataset.brandId = item.id;

      const info = document.createElement("span");
      info.className = "nomenclature-brand-row__info";

      const head = document.createElement("span");
      head.className = "nomenclature-brand-row__head";
      const name = document.createElement("strong");
      name.className = "nomenclature-brand-row__name";
      name.textContent = item.name;
      head.append(name);
      if (item.normalizeName === false) {
        const badge = document.createElement("span");
        badge.className = "nomenclature-brand-row__badge";
        badge.textContent = "без нормализации";
        head.append(badge);
      }
      info.append(head);

      if (item.synonyms) {
        const syn = document.createElement("span");
        syn.className = "nomenclature-brand-row__synonyms";
        syn.textContent = `Синонимы: ${item.synonyms}`;
        info.append(syn);
      }

      const action = document.createElement("span");
      action.className = "nomenclature-brand-row__action";
      action.textContent = "Изменить";

      row.append(info, action);
      row.addEventListener("click", () => { void openBrandForEdit(item); });
      fragment.append(row);
    }
    list.append(fragment);
  };

  const searchBrands = async () => {
    requestController?.abort();
    const ctrl = new AbortController();
    requestController = ctrl;
    const q = searchInput.value.trim();
    setStatus("Ищем бренды в 1С…");
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      const signals = [ctrl.signal, AbortSignal.timeout(35_000)];
      if (dialogController) signals.push(dialogController.signal);
      const response = await fetch(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.any(signals),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok) throw new Error(payload?.message || "Не удалось загрузить бренды из 1С.");
      currentItems = Array.isArray(payload?.items) ? payload.items : [];
      setStatus(currentItems.length
        ? (q ? `Найдено брендов: ${currentItems.length}` : `Показаны первые ${currentItems.length} брендов. Введите название или синоним для поиска.`)
        : "Бренды не найдены.");
      paintList();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      currentItems = [];
      list.replaceChildren();
      setStatus(error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Повторите поиск."
        : error instanceof Error ? error.message : "Не удалось загрузить бренды из 1С.", "error");
    }
  };

  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    searchTimer = setTimeout(() => { void searchBrands(); }, q ? 250 : 120);
  });

  createButton.addEventListener("click", () => {
    const q = searchInput.value.trim();
    const prefill = /[0-9A-Za-zА-Яа-яЁё]/.test(q)
      && !currentItems.some((item) => item.name.toLocaleLowerCase("ru-RU") === q.toLocaleLowerCase("ru-RU"))
      ? q : "";
    openEditor("create", { name: prefill, synonyms: "", normalizeName: true });
  });

  backButton.addEventListener("click", () => {
    if (!activeForm?.isSaving()) showListView(true);
  });

  closeButton.addEventListener("click", () => {
    if (!activeForm?.isSaving()) dialog.close();
  });

  dialog.addEventListener("cancel", (event) => {
    if (activeForm?.isSaving()) {
      event.preventDefault();
      return;
    }
    if (!editorView.hidden) {
      event.preventDefault();
      showListView(true);
    }
  });

  dialog.addEventListener("close", () => {
    clearTimeout(searchTimer);
    requestController?.abort();
    requestController = null;
    dialogController?.abort();
    dialogController = null;
    activeForm = null;
    currentItems = [];
    list.replaceChildren();
    editorHost.replaceChildren();
    editorView.hidden = true;
    listView.hidden = false;
    setStatus("");
    const refreshNeeded = needsStockRefresh;
    needsStockRefresh = false;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
    if (refreshNeeded) onBrandRenamed?.();
  });

  return {
    open(trigger = null) {
      if (dialog.open) return;
      opener = trigger;
      needsStockRefresh = false;
      dialogController = new AbortController();
      searchInput.value = "";
      currentItems = [];
      list.replaceChildren();
      showListView(false);
      dialog.showModal();
      searchInput.focus();
      void searchBrands();
    },
  };
}
