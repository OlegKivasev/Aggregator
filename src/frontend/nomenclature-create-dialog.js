import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-1";
import { createInlineBrandCreator } from "./brand-creator.js?v=brand-edit-1";
import { matchCategoryByName } from "./category-rules.js?v=auto-cat-1";
import { canUseMiniPricing, createMiniPricingPanel } from "./mini-pricing.js";
import { createOilSpecsEditor, isOilCategoryName } from "./oil-specs.js?v=oil-5";
import { createSearchableCombobox, showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-31";

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const btn = (label, onClick, className = "product-card-action") => {
  const node = el("button", label, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
};

const compactKey = (value) =>
  String(value ?? "").toUpperCase().replace(/Ё/g, "Е").replace(/[^0-9A-ZА-Я]/g, "");

function formatNameWithBrand(rawName, nextBrand, previousBrand = "", maxLength = 200) {
  const brand = String(nextBrand ?? "").trim();
  const prev = String(previousBrand ?? "").trim();
  let base = String(rawName ?? "").trim();
  const currentKey = compactKey(brand);
  const previousKey = compactKey(prev);
  let divider = base.lastIndexOf("|");
  while (divider >= 0) {
    const tail = base.slice(divider + 1).trim();
    const tailKey = compactKey(tail);
    if (tail && (!tailKey || (tailKey !== currentKey && tailKey !== previousKey))) break;
    base = base.slice(0, divider).trimEnd();
    divider = base.lastIndexOf("|");
  }
  if (!brand) return base.slice(0, maxLength);
  if (!base) return brand.slice(0, maxLength);
  const suffix = ` | ${brand}`;
  const maxBase = maxLength - suffix.length;
  if (maxBase < 1) return base.slice(0, maxLength);
  return `${base.slice(0, maxBase).trim()}${suffix}`;
}

function parseNumericInput(raw) {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (!normalized) return NaN;
  return Number(normalized);
}

function looksLikeArticle(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /\d/.test(trimmed) && /^[A-Za-zА-Яа-яЁё0-9._/-]{2,60}$/.test(trimmed);
}

const cachedMetaByBase = new Map();

async function fetchJson(url, signal) {
  const response = await fetch(url, { signal });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "Не удалось загрузить данные из 1С.");
  }
  return payload;
}

async function loadMeta(apiBase, signal) {
  const existing = cachedMetaByBase.get(apiBase);
  if (existing) return existing;
  const [catsRes, rulesRes] = await Promise.all([
    fetchJson(`${apiBase}/categories`, signal).catch(() => ({ items: [] })),
    fetchJson(`${apiBase}/category-rules`, signal).catch(() => ({ rules: [] })),
  ]);
  const meta = {
    categories: Array.isArray(catsRes?.items) ? catsRes.items : [],
    categoryRules: Array.isArray(rulesRes?.rules) ? rulesRes.rules : [],
  };
  cachedMetaByBase.set(apiBase, meta);
  return meta;
}

let activeDialog = null;

export function openCreateNomenclatureDialog({
  initialQuery = "",
  initialName = "",
  initialArticle = "",
  apiBase = "/api/nomenclature",
  trigger = null,
  onCreated = null,
  onOpenExisting = null,
} = {}) {
  if (activeDialog?.open) {
    activeDialog.close();
  }

  const controller = new AbortController();
  const dialog = el("dialog", undefined, "product-card nomenclature-create-dialog");
  dialog.setAttribute("aria-labelledby", "nomenclature-create-title");
  activeDialog = dialog;

  const header = el("header", undefined, "product-card-header");
  const title = el("h2", "Новая номенклатура");
  title.id = "nomenclature-create-title";
  const closeBtn = btn("Закрыть", () => dialog.close(), "product-card-action product-card-close-trigger");
  header.append(title, closeBtn);

  const content = el("div", undefined, "product-card-content");
  const form = el("form", undefined, "product-receipt-form nomenclature-create-form");
  form.noValidate = true;

  const feedback = el("div", "", "product-card-replacements-feedback");
  feedback.hidden = true;
  const conflictBox = el("div", undefined, "product-card-replacements-feedback product-card-replacements-error");
  conflictBox.hidden = true;

  const showFeedback = (text, isError = false) => {
    conflictBox.hidden = true;
    conflictBox.replaceChildren();
    feedback.textContent = text;
    feedback.hidden = !text;
    feedback.classList.toggle("product-card-replacements-error", isError);
    feedback.classList.toggle("product-card-replacements-notice", !isError && Boolean(text));
    feedback.setAttribute("role", isError ? "alert" : "status");
  };

  // Prefill name/article smartly from query
  const q = String(initialQuery || "").trim();
  const prefillArticle = initialArticle || (looksLikeArticle(q) ? q : "");
  const prefillName = initialName || (!looksLikeArticle(q) ? q : "");

  // Card 1: Основные реквизиты
  const mainCard = el("section", undefined, "product-receipt-card");
  mainCard.append(el("h3", "Основные данные товара", "product-receipt-section-title"));

  const nameField = el("label", undefined, "product-card-edit-field");
  nameField.append(el("span", "Наименование *", "product-card-edit-label"));
  const nameInput = el("input");
  nameInput.type = "text";
  nameInput.maxLength = 200;
  nameInput.required = true;
  nameInput.value = prefillName;
  nameInput.placeholder = "Например: Фильтр масляный";
  nameField.append(nameInput);

  const topGrid = el("div", undefined, "product-receipt-place-grid");
  const articleField = el("label", undefined, "product-card-edit-field");
  articleField.append(el("span", "Артикул", "product-card-edit-label"));
  const articleInput = el("input");
  articleInput.type = "text";
  articleInput.maxLength = 100;
  articleInput.value = prefillArticle;
  articleInput.placeholder = "Например: W 712/95";
  articleField.append(articleInput);

  // Brand picker with search + inline create
  const brandField = el("div", undefined, "product-card-edit-field");
  const brandHead = el("div", undefined, "product-receipt-price-head");
  brandHead.append(el("span", "Бренд", "product-card-edit-label"));
  const brandClearBtn = btn("Очистить", () => selectBrand(null), "product-card-link");
  brandClearBtn.hidden = true;
  brandHead.append(brandClearBtn);

  const brandInput = el("input");
  brandInput.type = "text";
  brandInput.maxLength = 150;
  brandInput.placeholder = "Поиск бренда в 1С…";
  brandInput.autocomplete = "off";
  const brandResults = el("div", undefined, "product-card-brand-dropdown");
  brandResults.hidden = true;
  const brandCreatorHost = el("div");
  brandField.append(brandHead, brandInput, brandResults, brandCreatorHost);

  topGrid.append(articleField, brandField);

  // Category searchable combobox (auto-matched from name)
  const catField = el("div", undefined, "product-card-edit-field");
  const catHead = el("div", undefined, "product-receipt-price-head");
  catHead.append(el("span", "Категория", "product-card-edit-label"));
  const catAutoHint = el("span", "", "product-card-muted");
  catHead.append(catAutoHint);
  let selectedCategoryId = "";
  let selectedCategoryName = "";
  const catCombo = createSearchableCombobox({
    placeholder: "Автоподбор / Начните ввод категории…",
    ariaLabel: "Категория",
    emptyText: "Категории не найдены",
    emptyOptionLabel: "Автоподбор / Без категории",
    allowClear: true,
    onSelect: (id, name) => {
      selectedCategoryId = id || "";
      selectedCategoryName = name || "";
      manualCategorySelected = Boolean(selectedCategoryId);
      catAutoHint.textContent = "";
      syncOilEditorVisibility();
    },
  });
  catField.append(catHead, catCombo.el);

  const oilEditor = createOilSpecsEditor(null, { idPrefix: "product-create-oil" });
  oilEditor.setVisible(false);
  const syncOilEditorVisibility = () => {
    const selectedName = selectedCategoryName || "";
    const matchedName = catAutoHint.textContent.replace(/^Подобрано автоматически:\s*/, "");
    oilEditor.setVisible(isOilCategoryName(selectedName) || isOilCategoryName(matchedName) || oilEditor.hasAny());
  };

  mainCard.append(nameField, topGrid, catField, oilEditor.element);

  // Card 2: Штрихкод и цена
  const extraCard = el("section", undefined, "product-receipt-card");
  extraCard.append(el("h3", "Штрихкод и закупочная цена", "product-receipt-section-title"));

  const barcodeField = el("div", undefined, "product-card-edit-field");
  barcodeField.append(el("span", "Штрихкод", "product-card-edit-label"));
  const barcodeRow = el("div", undefined, "product-create-barcode-row");
  const barcodeInput = el("input");
  barcodeInput.type = "text";
  barcodeInput.maxLength = 200;
  barcodeInput.placeholder = "Отсканируйте или оставьте пустым для авто-EAN13";
  const scanBtn = btn("Сканировать", () => {
    openBarcodeScanner({
      onDetected: (code) => {
        barcodeInput.value = code;
        genBarcodeCheck.checked = false;
      },
      trigger: scanBtn,
    });
  }, "product-card-action");
  barcodeRow.append(barcodeInput, scanBtn);

  const genBarcodeLabel = el("label", undefined, "product-card-picker-chain");
  const genBarcodeCheck = el("input");
  genBarcodeCheck.type = "checkbox";
  genBarcodeCheck.checked = true;
  genBarcodeLabel.append(genBarcodeCheck, el("span", "Сгенерировать штрихкод EAN-13 автоматически, если поле пустое"));

  const intOnlyLabel = el("label", undefined, "product-card-picker-chain");
  const intOnlyCheck = el("input");
  intOnlyCheck.type = "checkbox";
  intOnlyCheck.checked = true;
  intOnlyLabel.append(intOnlyCheck, el("span", "Запретить дробное количество (только целые штуки)"));

  barcodeField.append(barcodeRow, genBarcodeLabel, intOnlyLabel);

  // Optional purchase price + unified mini-pricing
  const priceField = el("div", undefined, "product-card-edit-field");
  const priceHead = el("div", undefined, "product-receipt-price-head");
  priceHead.append(el("span", "Закупочная цена (необязательно)", "product-card-edit-label"));
  const quickPricingHost = el("div", undefined, "product-receipt-pricing-host");
  quickPricingHost.hidden = true;
  let activeMiniPricing = null;

  if (canUseMiniPricing()) {
    const quickBtn = btn("Быстрая проценка", () => {
      if (!quickPricingHost.hidden) {
        activeMiniPricing?.destroy();
        activeMiniPricing = null;
        quickPricingHost.hidden = true;
        quickPricingHost.replaceChildren();
        quickBtn.textContent = "Быстрая проценка";
        return;
      }
      quickPricingHost.hidden = false;
      quickBtn.textContent = "Скрыть проценку";
      activeMiniPricing?.destroy();
      activeMiniPricing = createMiniPricingPanel({
        article: articleInput.value.trim(),
        brand: selectedBrand?.name || "",
        onSelectPrice: (foundPrice) => {
          priceInput.value = String(Math.round(foundPrice * 100) / 100);
          priceInput.focus();
        },
        onBeforeOpenFull: () => dialog.close(),
        signal: controller.signal,
      });
      quickPricingHost.replaceChildren(activeMiniPricing.element);
      if (!articleInput.value.trim()) activeMiniPricing.input.focus();
    }, "product-card-action product-receipt-quick-btn");
    priceHead.append(quickBtn);
  }

  const priceInput = el("input");
  priceInput.type = "number";
  priceInput.min = "0.01";
  priceInput.step = "0.01";
  priceInput.inputMode = "decimal";
  priceInput.placeholder = "Например: 450";
  const priceHint = el("span", "Если указать цену, 1С сразу проведёт «Установку цен номенклатуры» и пересчитает розничную цену.", "product-card-muted product-card-edit-hint");
  priceField.append(priceHead, priceInput, priceHint, quickPricingHost);

  extraCard.append(barcodeField, priceField);

  // Brand selection logic
  let selectedBrand = null;
  let brandSearchTimer = null;
  let brandAbort = null;
  let manualCategorySelected = false;
  let categoryRules = [];

  const selectBrand = (brand) => {
    const prevName = selectedBrand?.name || "";
    selectedBrand = brand ? { id: brand.id, name: brand.name } : null;
    brandInput.value = selectedBrand?.name || "";
    brandClearBtn.hidden = !selectedBrand;
    brandResults.hidden = true;
    brandResults.replaceChildren();
    if (nameInput.value.trim()) {
      nameInput.value = formatNameWithBrand(nameInput.value, selectedBrand?.name || "", prevName);
    }
  };

  const brandCreator = createInlineBrandCreator({
    createEndpoint: `${apiBase}/brands`,
    onCreated: (created) => selectBrand(created),
    getSignal: () => controller.signal,
  });
  brandCreatorHost.append(brandCreator.panel);

  const searchBrands = async (queryText) => {
    brandAbort?.abort();
    const trimmed = String(queryText || "").trim();
    if (!trimmed) {
      brandResults.hidden = true;
      brandResults.replaceChildren();
      return;
    }
    brandAbort = new AbortController();
    try {
      const payload = await fetchJson(
        `${apiBase}/brands?q=${encodeURIComponent(trimmed)}`,
        AbortSignal.any([controller.signal, brandAbort.signal]),
      );
      const items = Array.isArray(payload?.items) ? payload.items : [];
      brandResults.replaceChildren();
      for (const b of items.slice(0, 12)) {
        const optionBtn = btn(b.name, () => selectBrand(b), "product-card-brand-option");
        brandResults.append(optionBtn);
      }
      const createOpt = btn(`+ Создать бренд «${trimmed}»`, () => {
        brandResults.hidden = true;
        brandCreator.open(trimmed);
      }, "product-card-brand-option product-card-brand-option--create");
      brandResults.append(createOpt);
      brandResults.hidden = false;
    } catch (error) {
      if (error?.name === "AbortError") return;
      brandResults.hidden = true;
    }
  };

  brandInput.addEventListener("input", () => {
    if (selectedBrand && brandInput.value.trim() !== selectedBrand.name) {
      selectedBrand = null;
      brandClearBtn.hidden = true;
    }
    clearTimeout(brandSearchTimer);
    brandSearchTimer = setTimeout(() => void searchBrands(brandInput.value), 200);
  });

  const applyAutoCategory = () => {
    if (manualCategorySelected || !categoryRules.length) return;
    const matched = matchCategoryByName(nameInput.value, categoryRules);
    if (matched) {
      selectedCategoryId = matched.categoryId;
      selectedCategoryName = matched.categoryName || "";
      catCombo.setValue(selectedCategoryId, selectedCategoryName);
      catAutoHint.textContent = `Подобрано автоматически: ${matched.categoryName}`;
    } else {
      catAutoHint.textContent = "";
    }
    syncOilEditorVisibility();
  };

  nameInput.addEventListener("input", () => {
    showFeedback("");
    applyAutoCategory();
  });

  // Footer actions
  const actions = el("div", undefined, "product-card-edit-actions");
  const cancelBtn = btn("Отмена", () => dialog.close(), "product-card-action");
  const submitBtn = el("button", "Создать номенклатуру", "product-card-action is-primary");
  submitBtn.type = "submit";
  actions.append(cancelBtn, submitBtn);

  let submitting = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const name = nameInput.value.trim();
    if (!name) {
      showFeedback("Укажите наименование товара.", true);
      nameInput.focus();
      return;
    }
    const article = articleInput.value.trim();
    const barcode = barcodeInput.value.trim();
    let purchasePrice;
    if (priceInput.value.trim() !== "") {
      const parsed = parseNumericInput(priceInput.value);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        showFeedback("Закупочная цена должна быть числом больше нуля.", true);
        priceInput.focus();
        return;
      }
      purchasePrice = Math.round(parsed * 100) / 100;
    }

    submitting = true;
    submitBtn.disabled = true;
    cancelBtn.disabled = true;
    submitBtn.textContent = "Создаём в 1С…";
    showFeedback("");
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: "Создание номенклатуры",
      subtitle: "Запись новой карточки в 1С…",
    });

    const endpoint = apiBase === "/api/nomenclature"
      ? "/api/nomenclature/products"
      : `${apiBase}/products/create`;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          article,
          brandId: selectedBrand?.id ?? null,
          categoryId: selectedCategoryId || null,
          barcode,
          generateBarcode: !barcode && genBarcodeCheck.checked,
          integerOnly: intOnlyCheck.checked,
          ...(purchasePrice === undefined ? {} : { purchasePrice }),
          ...(oilEditor.isVisible() && oilEditor.hasAny() ? { oilSpecs: oilEditor.getValue() } : {}),
        }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (response.status === 409 && payload?.duplicateConflict?.existingProduct) {
        const existing = payload.duplicateConflict.existingProduct;
        conflictBox.replaceChildren(
          el("p", payload.message || `В 1С уже существует карточка: ${existing.name}.`),
        );
        if (typeof onOpenExisting === "function") {
          conflictBox.append(btn(`Использовать «${existing.name}»`, () => {
            dialog.close();
            onOpenExisting(existing);
          }, "product-card-action is-primary"));
        }
        conflictBox.hidden = false;
        return;
      }
      if (!response.ok || !payload?.ok || !payload?.product) {
        throw new Error(payload?.message || "Не удалось создать номенклатуру в 1С.");
      }
      postingOverlay.close();
      dialog.close();
      onCreated?.(payload.product, payload);
    } catch (error) {
      if (error?.name === "AbortError" || controller.signal.aborted) return;
      showFeedback(error instanceof Error ? error.message : "Не удалось создать номенклатуру.", true);
    } finally {
      postingOverlay.close();
      submitting = false;
      submitBtn.disabled = false;
      cancelBtn.disabled = false;
      submitBtn.textContent = "Создать номенклатуру";
    }
  });

  form.append(feedback, conflictBox, mainCard, extraCard, actions);
  content.append(form);
  dialog.append(header, content);
  document.body.append(dialog);

  dialog.addEventListener("close", () => {
    clearTimeout(brandSearchTimer);
    brandAbort?.abort();
    catCombo.destroy();
    activeMiniPricing?.destroy();
    cancelBarcodeScanner();
    controller.abort();
    dialog.remove();
    if (activeDialog === dialog) activeDialog = null;
    trigger?.focus?.();
  }, { once: true });

  dialog.showModal();
  if (prefillName && !prefillArticle) articleInput.focus();
  else nameInput.focus();

  void loadMeta(apiBase, controller.signal).then((meta) => {
    if (controller.signal.aborted) return;
    categoryRules = meta.categoryRules;
    catCombo.setOptions((meta.categories || []).map((cat) => ({ id: cat.id, name: cat.name })));
    applyAutoCategory();
  }).catch(() => {});
}
