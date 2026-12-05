import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-1";
import { createInlineBrandCreator } from "./brand-creator.js?v=brand-edit-1";
import { openSearchStream } from "./search-stream.js";
import { formatPrice } from "./result-formatting.js";

const MAX_SPLIT_ITEMS = 20;

const SUPPLIER_LABELS = {
  rossko: "Rossko",
  armtek: "Armtek",
  "part-kom": "PartKOM",
  stparts: "STParts",
  "forum-auto": "Forum-Auto",
  autopiter: "Автопитер",
  motordetal: "Мотордеталь",
  mladov: "Младов",
};

const quantityFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

const compactKey = (value) => String(value ?? "")
  .toUpperCase()
  .replace(/Ё/g, "Е")
  .replace(/[^0-9A-ZА-Я]/g, "");

function formatNameWithBrand(baseName, brandName, maxLength = 100) {
  const base = String(baseName ?? "").trim();
  const brand = String(brandName ?? "").trim();
  if (!brand) return base.slice(0, maxLength);
  if (!base) return brand.slice(0, maxLength);
  const suffix = ` | ${brand}`;
  const maxBase = maxLength - suffix.length;
  if (maxBase < 1) return base.slice(0, maxLength);
  return `${base.slice(0, maxBase).trim()}${suffix}`;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function btn(text, onClick, className = "product-card-action") {
  const node = el("button", text, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function canUseQuickPricing() {
  const auth = window.aggregatorAuthState;
  if (!auth || !auth.enabled) return true;
  if (auth.user?.isAdmin) return true;
  return Array.isArray(auth.user?.permissions) && auth.user.permissions.includes("markup");
}

function brandKeysForMatch(brandName, synonyms = "") {
  const keys = new Set();
  const add = (raw) => {
    const key = compactKey(raw);
    if (key) keys.add(key);
  };
  add(brandName);
  for (const part of String(synonyms ?? "").split(/[,;\n]/)) {
    add(part);
  }
  return keys;
}

function formatLocationLabel(loc, showOrg) {
  const parts = [];
  if (showOrg && loc.organizationName) parts.push(loc.organizationName);
  if (loc.warehouseName) parts.push(loc.warehouseName);
  if (loc.cellName) parts.push(`яч. ${loc.cellName}`);
  const stockInfo = loc.reservedStock > 0
    ? `свободно ${quantityFormat.format(loc.freeStock)} из ${quantityFormat.format(loc.physicalStock)}`
    : `${quantityFormat.format(loc.freeStock)}`;
  return `${parts.join(" · ")} (${stockInfo})`;
}

export function renderProductSplitView({
  body,
  productId,
  card,
  read,
  signal,
  isCurrent,
  openRelatedCard,
  onCompleted,
  onCancel,
}) {
  const viewAbort = new AbortController();
  const combinedSignal = () => AbortSignal.any([signal, viewAbort.signal]);
  const activeStreams = new Set();
  const closeAllStreams = () => {
    for (const stream of activeStreams) {
      try { stream.close(); } catch { /* ignore */ }
    }
    activeStreams.clear();
  };
  signal.addEventListener("abort", () => {
    closeAllStreams();
    viewAbort.abort();
  }, { once: true });

  const statusNode = (text, isError = false) => {
    const node = el("p", text, isError ? "product-card-error" : "product-card-muted");
    node.setAttribute("role", isError ? "alert" : "status");
    return node;
  };

  const loadContext = async () => {
    body.replaceChildren(statusNode("Загружаем остатки, штрихкоды и склады из 1С…"));
    try {
      const context = await read(
        `/api/nomenclature/products/${encodeURIComponent(productId)}/split-context`,
        combinedSignal(),
      );
      if (viewAbort.signal.aborted || !isCurrent()) return;
      mountEditor(context);
    } catch (error) {
      if (viewAbort.signal.aborted || !isCurrent()) return;
      body.replaceChildren(
        statusNode(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Повторите загрузку."
          : error instanceof Error ? error.message : "Не удалось загрузить данные для разделения.", true),
        btn("Повторить", () => void loadContext()),
      );
    }
  };

  function mountEditor(context) {
    const product = context.product;
    const sourceBarcodes = Array.isArray(context.barcodes) ? context.barcodes : [];
    const locations = Array.isArray(context.locations) ? context.locations : [];

    if (!product?.canSplit) {
      body.replaceChildren(
        statusNode(product?.blockedReason || "Эту карточку номенклатуры нельзя разделить данным способом.", true),
        btn("К карточке товара", onCancel),
      );
      return;
    }

    const unitSuffix = product.unit ? ` ${product.unit}` : "";
    const fmtQty = (value) => `${quantityFormat.format(value)}${unitSuffix}`;
    const qtyStep = product.integerOnly ? 1 : 0.5;
    const normalizeQty = (value) => {
      if (!Number.isFinite(value) || value < 0) return 0;
      return product.integerOnly ? Math.round(value) : Math.round(value * 1000) / 1000;
    };

    const uniqueOrgs = new Set(locations.map((loc) => loc.organizationId));
    const showOrg = uniqueOrgs.size > 1;
    let selectedLocation = locations.find((loc) => loc.freeStock > 0 && !loc.isOrderWarehouse)
      ?? locations[0]
      ?? null;

    let sourceBrandId = product.brandId ?? null;
    let sourceBrandName = product.brand || "";
    const allowSourceBrandPick = !product.brandId;

    let rowSeq = 0;
    const makeNewRow = (defaultQty = 1) => {
      rowSeq += 1;
      return {
        uid: rowSeq,
        mode: "new",
        quantity: defaultQty,
        brandId: null,
        brandName: "",
        brandSynonyms: "",
        article: "",
        name: product.baseName || product.name,
        nameManuallyEdited: false,
        barcode: "",
        transferBarcodeFromSource: false,
        barcodeNotice: "",
        barcodeCandidates: [],
        targetProduct: null,
        costPrice: "",
        duplicateConflict: null,
      };
    };

    const initialFree = selectedLocation && !selectedLocation.isOrderWarehouse ? selectedLocation.freeStock : 0;
    const rows = [makeNewRow(initialFree >= 1 ? 1 : initialFree > 0 ? initialFree : 0)];

    const form = el("form", undefined, "product-split-form");
    form.noValidate = true;

    // 1. Sticky summary header
    const summaryBox = el("div", undefined, "product-split-summary");
    const summaryTitle = el("div", undefined, "product-split-summary-title");
    summaryTitle.append(
      el("strong", product.name),
      el("span", [product.article && `Арт. ${product.article}`, product.brand || "Без бренда"].filter(Boolean).join(" · "), "product-card-muted"),
    );

    const locationHost = el("div", undefined, "product-split-location");
    const distributionBar = el("div", undefined, "product-split-distribution");
    distributionBar.setAttribute("role", "status");
    distributionBar.setAttribute("aria-live", "polite");
    const zeroCostBanner = el("p",
      "У исходной карточки нулевая себестоимость на выбранном складе. Укажите цену оприходования (₽) для каждого переносимого товара — для ориентира доступна «Быстрая проценка».",
      "product-split-warning");
    zeroCostBanner.hidden = true;
    const orderWarehouseBanner = el("p",
      "Выбранный склад является ордерным — перенос остатков по нему нужно оформить в 1С (можно только создать и связать карточки с количеством 0).",
      "product-split-warning");
    orderWarehouseBanner.hidden = true;

    summaryBox.append(summaryTitle, locationHost, distributionBar, zeroCostBanner, orderWarehouseBanner);

    const currentFreeStock = () => (selectedLocation && !selectedLocation.isOrderWarehouse ? selectedLocation.freeStock : 0);
    const totalMoved = () => {
      let sum = 0;
      for (const row of rows) sum += normalizeQty(Number(row.quantity) || 0);
      return Math.round(sum * 1000) / 1000;
    };
    const isZeroCostRequired = () => Boolean(selectedLocation?.zeroCost && !selectedLocation.isOrderWarehouse && currentFreeStock() > 0);

    const paintLocationControls = () => {
      locationHost.replaceChildren();
      if (!locations.length) {
        locationHost.append(el("p", "Свободного остатка на складах нет — карточки будут созданы и связаны без документа пересортицы.", "product-card-muted"));
        return;
      }
      if (locations.length === 1) {
        const loc = locations[0];
        const parts = [`Склад: ${loc.warehouseName || "—"}`];
        if (loc.cellName) parts.push(`Ячейка: ${loc.cellName}`);
        if (showOrg && loc.organizationName) parts.push(loc.organizationName);
        parts.push(`Свободно: ${fmtQty(loc.freeStock)}`);
        if (loc.reservedStock > 0) parts.push(`В резерве: ${fmtQty(loc.reservedStock)}`);
        locationHost.append(el("p", parts.join(" · "), "product-split-location-text"));
        return;
      }
      const label = el("label", undefined, "product-card-edit-field");
      label.append(el("span", "Склад / ячейка источника остатка", "product-card-edit-label"));
      const select = el("select", undefined, "product-split-location-select");
      for (const loc of locations) {
        select.append(new Option(formatLocationLabel(loc, showOrg), loc.key));
      }
      if (selectedLocation) select.value = selectedLocation.key;
      select.addEventListener("change", () => {
        selectedLocation = locations.find((loc) => loc.key === select.value) ?? null;
        refreshSummaryAndPrices();
      });
      label.append(select);
      locationHost.append(label);
    };

    // 2. Source card section ("Остаётся на текущей карточке")
    const sourceSection = el("section", undefined, "product-split-source");
    const sourceHead = el("div", undefined, "product-split-source-head");
    const sourceRemainingText = el("strong", "", "product-split-source-remaining");
    sourceHead.append(el("span", "Остаётся на исходной карточке", "product-card-edit-label"), sourceRemainingText);
    sourceSection.append(sourceHead);

    let sourceBrandCleanup = () => {};
    if (allowSourceBrandPick) {
      const sourceBrandBlock = el("div", undefined, "product-split-source-brand");
      const sourceBrandLabel = el("label", undefined, "product-card-edit-field");
      sourceBrandLabel.append(el("span", "Назначить бренд исходной карточке (необязательно)", "product-card-edit-label"));
      const sourceBrandWrap = el("div", undefined, "product-card-brand-input-wrap");
      const sourceBrandInput = el("input");
      sourceBrandInput.type = "search";
      sourceBrandInput.maxLength = 100;
      sourceBrandInput.autocomplete = "off";
      sourceBrandInput.placeholder = "У исходной карточки бренд пуст — можно выбрать…";
      const sourceBrandClear = btn("×", () => {
        sourceBrandId = null;
        sourceBrandName = "";
        sourceBrandInput.value = "";
        sourceBrandClear.hidden = true;
        sourceBrandStatus.textContent = "";
        sourceBrandList.replaceChildren();
        sourceBrandCreator.reset();
      }, "product-card-brand-clear");
      sourceBrandClear.hidden = true;
      sourceBrandClear.title = "Очистить бренд";
      sourceBrandWrap.append(sourceBrandInput, sourceBrandClear);
      const sourceBrandStatus = el("p", "", "product-card-muted product-card-edit-hint");
      const sourceBrandList = el("div", undefined, "product-card-brand-list");
      const sourceBrandCreator = createInlineBrandCreator({
        getSignal: combinedSignal,
        onCreated: (created) => {
          sourceBrandId = created.id;
          sourceBrandName = created.name;
          sourceBrandInput.value = created.name;
          sourceBrandClear.hidden = false;
          sourceBrandStatus.textContent = `Выбран бренд: ${created.name}`;
          sourceBrandList.replaceChildren();
        },
      });
      sourceBrandLabel.append(sourceBrandWrap);
      sourceBrandBlock.append(sourceBrandLabel, sourceBrandStatus, sourceBrandList, sourceBrandCreator.element);
      sourceSection.append(sourceBrandBlock);

      let sbTimer = null;
      let sbCtrl = null;
      const runSourceBrandSearch = async () => {
        const q = sourceBrandInput.value.trim();
        sbCtrl?.abort();
        const ctrl = new AbortController();
        sbCtrl = ctrl;
        sourceBrandStatus.textContent = "Ищем бренды…";
        try {
          const params = new URLSearchParams();
          if (q) params.set("q", q);
          const payload = await read(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`,
            AbortSignal.any([combinedSignal(), ctrl.signal]));
          if (ctrl.signal.aborted || !isCurrent()) return;
          const items = Array.isArray(payload?.items) ? payload.items : [];
          sourceBrandList.replaceChildren();
          sourceBrandStatus.textContent = items.length ? `Найдено: ${items.length}` : "Бренды не найдены.";
          for (const item of items) {
            sourceBrandList.append(btn(item.name, () => {
              sourceBrandId = item.id;
              sourceBrandName = item.name;
              sourceBrandInput.value = item.name;
              sourceBrandClear.hidden = false;
              sourceBrandStatus.textContent = `Выбран бренд: ${item.name}`;
              sourceBrandList.replaceChildren();
              sourceBrandCreator.reset();
            }, "product-card-brand-option" + (item.id === sourceBrandId ? " is-selected" : "")));
          }
          sourceBrandCreator.syncQuery(q, items);
        } catch (error) {
          if (ctrl.signal.aborted || !isCurrent()) return;
          sourceBrandStatus.textContent = error instanceof Error ? error.message : "Не удалось загрузить бренды.";
        }
      };
      sourceBrandInput.addEventListener("input", () => {
        clearTimeout(sbTimer);
        const q = sourceBrandInput.value.trim();
        if (!q || q !== sourceBrandName) {
          sourceBrandId = null;
          sourceBrandClear.hidden = !q;
        }
        sbTimer = setTimeout(() => void runSourceBrandSearch(), q ? 250 : 0);
      });
      sourceBrandInput.addEventListener("focus", () => {
        if (!sourceBrandList.childElementCount) void runSourceBrandSearch();
      });
      sourceBrandCleanup = () => { clearTimeout(sbTimer); sbCtrl?.abort(); };
      viewAbort.signal.addEventListener("abort", sourceBrandCleanup, { once: true });
    }

    // 3. Separated items list
    const itemsHost = el("div", undefined, "product-split-items");
    const addRowBtn = btn("+ Добавить ещё бренд", () => {
      if (rows.length >= MAX_SPLIT_ITEMS) return;
      const rem = Math.max(0, Math.round((currentFreeStock() - totalMoved()) * 1000) / 1000);
      const nextQty = rem >= 1 ? 1 : rem > 0 ? rem : 0;
      rows.push(makeNewRow(nextQty));
      paintRows();
      refreshSummaryAndPrices();
    }, "product-card-action product-split-add-row");

    // 4. Options section
    const optionsBox = el("div", undefined, "product-split-options");

    const makeCheckbox = (titleText, hintText, checked = true) => {
      const label = el("label", undefined, "product-card-picker-chain");
      const input = el("input");
      input.type = "checkbox";
      input.checked = checked;
      const textWrap = el("span");
      textWrap.append(el("strong", titleText), el("small", hintText));
      label.append(input, textWrap);
      return { label, input };
    };

    const linkOpt = makeCheckbox(
      "Связать все разделённые товары как взаимозаменяемые",
      "Между исходной и всеми отделёнными карточками создадутся двусторонние связи.",
      true,
    );
    const chainOpt = makeCheckbox(
      "Объединить по цепочке с текущими заменами исходной карточки",
      "Новые карточки сразу войдут в существующую группу аналогов.",
      true,
    );
    chainOpt.label.classList.add("product-split-option-nested");
    linkOpt.input.addEventListener("change", () => {
      chainOpt.input.disabled = !linkOpt.input.checked;
      if (!linkOpt.input.checked) chainOpt.input.checked = false;
    });

    const copyOemOpt = makeCheckbox(
      "Скопировать OEM-артикулы и применяемость в новые карточки",
      "Новые карточки получат те же OEM-кроссы и список автомобилей, что и исходная.",
      true,
    );
    copyOemOpt.label.hidden = !product.hasOemOrApplicability;

    const rulesNote = el("p",
      "Цены исходной карточки не копируются автоматически. Если заводской штрихкод не указан, 1С сразу сгенерирует новый штрихкод EAN-13.",
      "product-card-muted product-card-edit-hint");

    optionsBox.append(linkOpt.label, chainOpt.label, copyOemOpt.label, rulesNote);

    const feedback = el("p", "", "product-card-muted");
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.hidden = true;

    const showFeedback = (text, isError = false) => {
      feedback.textContent = text;
      feedback.className = isError ? "product-card-error" : "product-card-muted";
      feedback.setAttribute("role", isError ? "alert" : "status");
      feedback.hidden = !text;
    };

    const submitActions = el("div", undefined, "product-card-edit-actions");
    const cancelBtn = btn("Отмена", onCancel);
    const submitBtn = el("button", "Разделить товар", "product-card-action product-card-picker-add");
    submitBtn.type = "submit";
    submitActions.append(cancelBtn, submitBtn);

    form.append(summaryBox, sourceSection, itemsHost, addRowBtn, optionsBox, feedback, submitActions);
    body.replaceChildren(form);

    const rowPriceWrappers = new Map();

    const refreshSummaryAndPrices = () => {
      const free = currentFreeStock();
      const moved = totalMoved();
      const remaining = Math.round((free - moved) * 1000) / 1000;
      const exceeded = free > 0 && moved > free;
      const zeroCost = isZeroCostRequired();

      zeroCostBanner.hidden = !zeroCost;
      orderWarehouseBanner.hidden = !(selectedLocation?.isOrderWarehouse);

      if (free > 0) {
        sourceRemainingText.textContent = remaining >= 0 ? fmtQty(remaining) : `превышение на ${fmtQty(-remaining)}`;
        sourceRemainingText.classList.toggle("is-error", remaining < 0);
        distributionBar.textContent = `Переносится: ${fmtQty(moved)} из ${fmtQty(free)} свободных · Остаётся: ${fmtQty(Math.max(0, remaining))}`;
      } else {
        sourceRemainingText.textContent = fmtQty(0);
        sourceRemainingText.classList.remove("is-error");
        distributionBar.textContent = "Режим без переноса остатков (свободный остаток 0)";
      }
      distributionBar.classList.toggle("is-error", exceeded);
      distributionBar.classList.toggle("is-ok", !exceeded && moved > 0);
      addRowBtn.disabled = rows.length >= MAX_SPLIT_ITEMS;

      for (const row of rows) {
        const entry = rowPriceWrappers.get(row.uid);
        if (!entry) continue;
        const needPrice = zeroCost && normalizeQty(Number(row.quantity) || 0) > 0;
        entry.costField.hidden = !needPrice;
        entry.costInput.required = needPrice;
      }
    };

    const renderQuickPricingPanel = (row, host, onApplyPrice) => {
      host.replaceChildren();
      const effectiveArticle = (row.mode === "existing" ? row.targetProduct?.article : row.article)?.trim()
        || product.article
        || "";
      const effectiveBrand = (row.mode === "existing" ? row.targetProduct?.brand : row.brandName)?.trim() || "";
      const effectiveSynonyms = row.mode === "new" ? row.brandSynonyms : "";

      const panel = el("div", undefined, "product-split-pricing");
      const controls = el("div", undefined, "product-split-pricing-head");
      const artInput = el("input");
      artInput.type = "text";
      artInput.maxLength = 60;
      artInput.value = effectiveArticle;
      artInput.placeholder = "Артикул для проценки";
      artInput.setAttribute("aria-label", "Артикул для быстрой проценки");

      const runBtn = btn("Найти цены", () => startSearch(), "product-card-action");
      const closeBtn = btn("Скрыть", () => {
        stopSearch();
        host.hidden = true;
        host.replaceChildren();
      }, "product-card-action");
      controls.append(artInput, runBtn, closeBtn);

      const statusLine = el("p", "", "product-card-muted product-split-pricing-status");
      const filterRow = el("div", undefined, "product-split-pricing-filters");
      const resultsHost = el("div", undefined, "product-split-pricing-results");
      panel.append(controls, statusLine, filterRow, resultsHost);
      host.append(panel);

      let stream = null;
      let allOffers = [];
      let filterByBrand = Boolean(effectiveBrand);
      const brandKeys = brandKeysForMatch(effectiveBrand, effectiveSynonyms);

      const stopSearch = () => {
        if (stream) {
          stream.close();
          activeStreams.delete(stream);
          stream = null;
        }
      };

      const paintOffers = (done = false) => {
        const matching = brandKeys.size
          ? allOffers.filter((item) => brandKeys.has(compactKey(item.brand)))
          : allOffers;
        const activeList = filterByBrand && brandKeys.size ? matching : allOffers;
        const sorted = [...activeList].sort((a, b) => a.price - b.price);

        filterRow.replaceChildren();
        if (brandKeys.size && allOffers.length > 0) {
          const toggle = btn(
            filterByBrand
              ? `Показан бренд ${effectiveBrand} (${matching.length}) · Показать все (${allOffers.length})`
              : `Показаны все бренды (${allOffers.length}) · Только ${effectiveBrand} (${matching.length})`,
            () => {
              filterByBrand = !filterByBrand;
              paintOffers(done);
            },
            "product-card-link",
          );
          filterRow.append(toggle);
        }

        resultsHost.replaceChildren();
        if (!sorted.length) {
          if (done) {
            resultsHost.append(el("p",
              filterByBrand && allOffers.length > 0
                ? `Предложений точно по бренду «${effectiveBrand}» не найдено — нажмите «Показать все», чтобы увидеть другие бренды.`
                : "Предложений у поставщиков не найдено.",
              "product-card-muted"));
          }
          return;
        }

        const minOffer = sorted[0];
        const midOffer = sorted[Math.floor(sorted.length / 2)];
        const summary = el("div", undefined, "product-split-pricing-summary");
        summary.append(
          el("span", `Мин: ${formatPrice(minOffer.price)}`),
          el("span", `Медиана: ${formatPrice(midOffer.price)}`),
          el("span", `Найдено: ${sorted.length}`),
        );
        if (onApplyPrice) {
          summary.append(btn(`Взять мин. (${formatPrice(minOffer.price)})`, () => onApplyPrice(minOffer.price), "product-card-action product-card-picker-add"));
        }
        resultsHost.append(summary);

        const list = el("div", undefined, "product-split-pricing-list");
        for (const offer of sorted.slice(0, 6)) {
          const line = el("div", undefined, "product-split-pricing-offer");
          const info = el("div", undefined, "product-split-pricing-offer-info");
          info.append(
            el("strong", `${formatPrice(offer.price)} · ${offer.brand || "—"}`),
            el("span", [
              SUPPLIER_LABELS[offer.supplier] || offer.supplier,
              offer.article,
              offer.warehouse,
            ].filter(Boolean).join(" · "), "product-card-muted"),
          );
          line.append(info);
          if (onApplyPrice) {
            line.append(btn("Подставить", () => onApplyPrice(offer.price), "product-card-action"));
          }
          list.append(line);
        }
        resultsHost.append(list);
      };

      const startSearch = () => {
        stopSearch();
        const article = artInput.value.trim();
        if (!article) {
          statusLine.textContent = "Введите артикул, чтобы выполнить проценку.";
          return;
        }
        allOffers = [];
        resultsHost.replaceChildren();
        filterRow.replaceChildren();
        statusLine.textContent = `Ищем предложения по «${article}» у поставщиков…`;
        runBtn.disabled = true;

        const params = new URLSearchParams({ stream: "once", article });
        const currentStream = openSearchStream(`/api/search?${params.toString()}`);
        stream = currentStream;
        activeStreams.add(currentStream);

        currentStream.onmessage = (event) => {
          if (stream !== currentStream || viewAbort.signal.aborted) return;
          let payload;
          try { payload = JSON.parse(event.data); } catch { return; }
          if (payload.type === "result" && payload.result && Number.isFinite(payload.result.price) && payload.result.price > 0) {
            allOffers.push(payload.result);
            paintOffers(false);
          } else if (payload.type === "search_completed") {
            stopSearch();
            runBtn.disabled = false;
            statusLine.textContent = allOffers.length
              ? `Проценка завершена (предложений: ${allOffers.length}).`
              : "Проценка завершена: предложений не найдено.";
            paintOffers(true);
          } else if (payload.type === "fatal_error") {
            stopSearch();
            runBtn.disabled = false;
            statusLine.textContent = payload.message || "Не удалось выполнить проценку.";
          }
        };
        currentStream.onerror = () => {
          if (stream !== currentStream || viewAbort.signal.aborted) return;
          stopSearch();
          runBtn.disabled = false;
          statusLine.textContent = allOffers.length
            ? `Получены частичные предложения (${allOffers.length}).`
            : "Не удалось выполнить быструю проценку.";
          paintOffers(true);
        };
      };

      artInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          startSearch();
        }
      });

      if (effectiveArticle) startSearch();
      else artInput.focus();
    };

    const paintRows = () => {
      closeAllStreams();
      rowPriceWrappers.clear();
      itemsHost.replaceChildren();
      const quickPricingAllowed = canUseQuickPricing();

      rows.forEach((row, index) => {
        const cardNode = el("div", undefined, "product-split-item");
        cardNode.dataset.splitIndex = String(index);

        const rowHeader = el("div", undefined, "product-split-item-head");
        const indexBadge = el("strong", `Товар #${index + 1}`, "product-split-item-title");
        const headBtns = el("div", undefined, "product-split-item-head-actions");

        const modeToggle = btn(
          row.mode === "new" ? "Выбрать существующую" : "Создать новую",
          () => {
            row.mode = row.mode === "new" ? "existing" : "new";
            row.duplicateConflict = null;
            paintRows();
            refreshSummaryAndPrices();
          },
          "product-card-action product-split-mode-toggle",
        );

        const scanBoxBtn = btn("📷 Скан", () => {
          void openBarcodeScanner({
            isActive: () => !viewAbort.signal.aborted && isCurrent(),
            canReturnFocus: () => !viewAbort.signal.aborted && isCurrent(),
            returnFocusTo: scanBoxBtn,
            onBusyChange: (scanning) => { scanBoxBtn.disabled = scanning; },
            onFeedback: (msg, tone) => {
              if (tone === "error") showFeedback(msg, true);
            },
            onResult: (barcode) => {
              void handleScannedBarcode(row, barcode);
            },
            onCancel: () => {},
          });
        }, "product-card-action product-split-scan-btn");
        scanBoxBtn.title = "Отсканировать штрихкод коробки камерой";

        headBtns.append(scanBoxBtn, modeToggle);
        if (rows.length > 1) {
          const removeBtn = btn("×", () => {
            rows.splice(index, 1);
            paintRows();
            refreshSummaryAndPrices();
          }, "product-card-replacement-remove");
          removeBtn.title = "Удалить позицию";
          removeBtn.setAttribute("aria-label", `Удалить позицию #${index + 1}`);
          headBtns.append(removeBtn);
        }
        rowHeader.append(indexBadge, headBtns);
        cardNode.append(rowHeader);

        // Quantity stepper
        const qtyBlock = el("div", undefined, "product-split-qty-row");
        qtyBlock.append(el("span", `Количество${unitSuffix ? ` (${product.unit})` : ""}`, "product-card-edit-label"));
        const stepper = el("div", undefined, "product-split-stepper");
        const minusBtn = btn("−", () => {
          row.quantity = normalizeQty(Math.max(0, (Number(row.quantity) || 0) - qtyStep));
          qtyInput.value = String(row.quantity);
          refreshSummaryAndPrices();
        }, "product-card-action product-split-step-btn");
        const qtyInput = el("input");
        qtyInput.type = "number";
        qtyInput.min = "0";
        qtyInput.step = product.integerOnly ? "1" : "any";
        qtyInput.inputMode = product.integerOnly ? "numeric" : "decimal";
        qtyInput.value = String(row.quantity);
        qtyInput.setAttribute("aria-label", `Количество для товара #${index + 1}`);
        qtyInput.addEventListener("input", () => {
          const parsed = Number(qtyInput.value.replace(",", "."));
          row.quantity = Number.isFinite(parsed) && parsed >= 0 ? normalizeQty(parsed) : 0;
          refreshSummaryAndPrices();
        });
        const plusBtn = btn("+", () => {
          row.quantity = normalizeQty((Number(row.quantity) || 0) + qtyStep);
          qtyInput.value = String(row.quantity);
          refreshSummaryAndPrices();
        }, "product-card-action product-split-step-btn");
        stepper.append(minusBtn, qtyInput, plusBtn);
        qtyBlock.append(stepper);
        cardNode.append(qtyBlock);

        // Duplicate conflict banner (from 1C 409)
        if (row.duplicateConflict) {
          const conflictBox = el("div", undefined, "product-split-conflict");
          const existing = row.duplicateConflict;
          conflictBox.append(
            el("p", `В 1С уже есть карточка «${existing.name}» (${[existing.brand, existing.article].filter(Boolean).join(" · ")}).`),
            btn("Перенести остаток на эту карточку", () => {
              row.mode = "existing";
              row.targetProduct = existing;
              row.duplicateConflict = null;
              paintRows();
              refreshSummaryAndPrices();
            }, "product-card-action product-card-picker-add"),
          );
          cardNode.append(conflictBox);
        }

        // Barcode candidate chooser (when scan matched multiple products)
        if (row.barcodeCandidates.length > 0) {
          const candBox = el("div", undefined, "product-split-conflict");
          candBox.append(el("p", `По штрихкоду найдено несколько карточек (${row.barcodeCandidates.length}). Выберите нужную:`));
          for (const candidate of row.barcodeCandidates) {
            candBox.append(btn(
              `${candidate.name}${candidate.article ? ` (${candidate.article})` : ""}`,
              () => {
                row.mode = "existing";
                row.targetProduct = candidate;
                row.barcodeCandidates = [];
                row.barcodeNotice = "";
                paintRows();
                refreshSummaryAndPrices();
              },
              "product-card-brand-option",
            ));
          }
          cardNode.append(candBox);
        }

        if (row.mode === "existing") {
          const existingBox = el("div", undefined, "product-split-existing");
          if (row.targetProduct) {
            const picked = el("div", undefined, "product-split-existing-picked");
            const pickedInfo = el("div");
            pickedInfo.append(
              el("strong", row.targetProduct.name),
              el("span", [row.targetProduct.brand, row.targetProduct.article].filter(Boolean).join(" · "), "product-card-muted"),
            );
            const changeBtn = btn("Выбрать другую", () => {
              row.targetProduct = null;
              paintRows();
            }, "product-card-action");
            picked.append(pickedInfo, changeBtn);
            existingBox.append(picked);
          } else {
            const searchLabel = el("label", undefined, "product-card-edit-field");
            searchLabel.append(el("span", "Найти существующую карточку в 1С", "product-card-edit-label"));
            const searchInput = el("input");
            searchInput.type = "search";
            searchInput.maxLength = 100;
            searchInput.autocomplete = "off";
            searchInput.placeholder = "Название или артикул…";
            const searchStatus = el("p", "Введите название или артикул, либо нажмите «📷 Скан».", "product-card-muted product-card-edit-hint");
            const searchList = el("div", undefined, "product-card-brand-list");
            let searchTimer = null;
            let searchCtrl = null;

            const runExistingSearch = async () => {
              const q = searchInput.value.trim();
              searchCtrl?.abort();
              if (!q) {
                searchList.replaceChildren();
                searchStatus.textContent = "Введите название или артикул.";
                return;
              }
              const ctrl = new AbortController();
              searchCtrl = ctrl;
              searchStatus.textContent = "Ищем товары в 1С…";
              try {
                const params = new URLSearchParams({ q, exclude: productId });
                const payload = await read(`/api/nomenclature/replacements/search?${params}`,
                  AbortSignal.any([combinedSignal(), ctrl.signal]));
                if (ctrl.signal.aborted || !isCurrent()) return;
                const items = Array.isArray(payload?.items) ? payload.items : [];
                searchList.replaceChildren();
                searchStatus.textContent = items.length ? `Найдено: ${items.length}` : "Подходящие товары не найдены.";
                for (const item of items) {
                  searchList.append(btn(
                    `${item.name}${item.article ? ` · ${item.article}` : ""}`,
                    () => {
                      row.targetProduct = item;
                      row.duplicateConflict = null;
                      paintRows();
                      refreshSummaryAndPrices();
                    },
                    "product-card-brand-option",
                  ));
                }
              } catch (error) {
                if (ctrl.signal.aborted || !isCurrent()) return;
                searchStatus.textContent = error instanceof Error ? error.message : "Не удалось выполнить поиск.";
              }
            };
            searchInput.addEventListener("input", () => {
              clearTimeout(searchTimer);
              searchTimer = setTimeout(() => void runExistingSearch(), 250);
            });
            searchLabel.append(searchInput);
            existingBox.append(searchLabel, searchStatus, searchList);
          }
          cardNode.append(existingBox);
        } else {
          // New card fields
          // Brand
          const brandField = el("div", undefined, "product-card-edit-field");
          brandField.append(el("span", "Бренд", "product-card-edit-label"));
          const brandWrap = el("div", undefined, "product-card-brand-input-wrap");
          const brandInput = el("input");
          brandInput.type = "search";
          brandInput.maxLength = 100;
          brandInput.autocomplete = "off";
          brandInput.placeholder = "Начните вводить бренд…";
          brandInput.value = row.brandName;
          brandInput.setAttribute("aria-label", `Бренд для товара #${index + 1}`);

          const brandClear = btn("×", () => {
            row.brandId = null;
            row.brandName = "";
            row.brandSynonyms = "";
            brandInput.value = "";
            brandClear.hidden = true;
            brandStatus.textContent = "";
            brandList.replaceChildren();
            brandCreator.reset();
            syncAutoName();
          }, "product-card-brand-clear");
          brandClear.hidden = !row.brandId;
          brandWrap.append(brandInput, brandClear);

          const brandStatus = el("p", row.brandId ? `Выбран бренд: ${row.brandName}` : "", "product-card-muted product-card-edit-hint");
          const brandList = el("div", undefined, "product-card-brand-list");
          const brandCreator = createInlineBrandCreator({
            getSignal: combinedSignal,
            onCreated: (created) => {
              row.brandId = created.id;
              row.brandName = created.name;
              row.brandSynonyms = created.synonyms || "";
              brandInput.value = created.name;
              brandClear.hidden = false;
              brandStatus.textContent = `Создан и выбран бренд: ${created.name}`;
              brandList.replaceChildren();
              row.duplicateConflict = null;
              syncAutoName();
            },
          });

          let brandTimer = null;
          let brandCtrl = null;
          const runBrandSearch = async () => {
            const q = brandInput.value.trim();
            brandCtrl?.abort();
            const ctrl = new AbortController();
            brandCtrl = ctrl;
            brandStatus.textContent = "Ищем бренды в 1С…";
            try {
              const params = new URLSearchParams();
              if (q) params.set("q", q);
              const payload = await read(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`,
                AbortSignal.any([combinedSignal(), ctrl.signal]));
              if (ctrl.signal.aborted || !isCurrent()) return;
              const items = Array.isArray(payload?.items) ? payload.items : [];
              brandList.replaceChildren();
              brandStatus.textContent = items.length ? `Найдено брендов: ${items.length}` : "Бренды не найдены.";
              for (const item of items) {
                brandList.append(btn(item.name, () => {
                  row.brandId = item.id;
                  row.brandName = item.name;
                  row.brandSynonyms = item.synonyms || "";
                  brandInput.value = item.name;
                  brandClear.hidden = false;
                  brandStatus.textContent = `Выбран бренд: ${item.name}`;
                  brandList.replaceChildren();
                  brandCreator.reset();
                  row.duplicateConflict = null;
                  syncAutoName();
                }, "product-card-brand-option" + (item.id === row.brandId ? " is-selected" : "")));
              }
              brandCreator.syncQuery(q, items);
            } catch (error) {
              if (ctrl.signal.aborted || !isCurrent()) return;
              brandStatus.textContent = error instanceof Error ? error.message : "Не удалось загрузить бренды.";
            }
          };

          brandInput.addEventListener("input", () => {
            clearTimeout(brandTimer);
            const q = brandInput.value.trim();
            if (!q || q !== row.brandName) {
              row.brandId = null;
              row.brandSynonyms = "";
              brandClear.hidden = true;
            }
            brandTimer = setTimeout(() => void runBrandSearch(), q ? 250 : 0);
          });
          brandInput.addEventListener("focus", () => {
            if (!brandList.childElementCount) void runBrandSearch();
          });

          brandField.append(brandWrap, brandStatus, brandList, brandCreator.element);

          // Article
          const articleField = el("div", undefined, "product-card-edit-field");
          const articleLabelRow = el("div", undefined, "product-split-label-row");
          articleLabelRow.append(el("span", "Артикул", "product-card-edit-label"));
          if (product.article) {
            const copyArtBtn = btn(`Взять «${product.article}»`, () => {
              row.article = product.article;
              articleInput.value = product.article;
              row.duplicateConflict = null;
            }, "product-card-link product-split-inline-link");
            articleLabelRow.append(copyArtBtn);
          }
          const articleInput = el("input");
          articleInput.type = "text";
          articleInput.maxLength = 50;
          articleInput.autocomplete = "off";
          articleInput.placeholder = "Артикул с коробки";
          articleInput.value = row.article;
          articleInput.setAttribute("aria-label", `Артикул для товара #${index + 1}`);
          articleInput.addEventListener("input", () => {
            row.article = articleInput.value;
            row.duplicateConflict = null;
          });
          articleField.append(articleLabelRow, articleInput);

          // Name (auto-copied baseName + "| Brand", editable)
          const nameField = el("label", undefined, "product-card-edit-field");
          nameField.append(el("span", "Наименование", "product-card-edit-label"));
          const nameInput = el("input");
          nameInput.type = "text";
          nameInput.maxLength = 100;
          nameInput.required = true;
          nameInput.value = row.name;
          nameInput.setAttribute("aria-label", `Наименование для товара #${index + 1}`);
          nameInput.addEventListener("input", () => {
            row.name = nameInput.value;
            row.nameManuallyEdited = true;
          });
          nameField.append(nameInput);

          const syncAutoName = () => {
            if (!row.nameManuallyEdited) {
              row.name = formatNameWithBrand(product.baseName || product.name, row.brandName, 100);
              nameInput.value = row.name;
            }
          };

          // Barcode
          const barcodeField = el("div", undefined, "product-card-edit-field");
          barcodeField.append(el("span", "Штрихкод (пусто = создать новый EAN-13 сразу)", "product-card-edit-label"));
          const barcodeInput = el("input");
          barcodeInput.type = "text";
          barcodeInput.maxLength = 200;
          barcodeInput.autocomplete = "off";
          barcodeInput.placeholder = "Отсканируйте заводской или оставьте пустым";
          barcodeInput.value = row.barcode;
          barcodeInput.setAttribute("aria-label", `Штрихкод для товара #${index + 1}`);

          const transferLabel = el("label", undefined, "product-split-transfer-check");
          const transferCheck = el("input");
          transferCheck.type = "checkbox";
          transferCheck.checked = row.transferBarcodeFromSource;
          transferCheck.addEventListener("change", () => {
            row.transferBarcodeFromSource = transferCheck.checked;
          });
          transferLabel.append(transferCheck, el("span", "Перенести этот штрихкод с исходной карточки"));
          const syncTransferVisibility = () => {
            const val = row.barcode.trim();
            const isSourceCode = Boolean(val) && sourceBarcodes.includes(val);
            transferLabel.hidden = !isSourceCode;
            if (!isSourceCode) {
              row.transferBarcodeFromSource = false;
              transferCheck.checked = false;
            }
          };
          barcodeInput.addEventListener("input", () => {
            row.barcode = barcodeInput.value;
            row.barcodeNotice = "";
            if (sourceBarcodes.includes(row.barcode.trim())) {
              row.transferBarcodeFromSource = true;
              transferCheck.checked = true;
            }
            syncTransferVisibility();
          });
          syncTransferVisibility();
          barcodeField.append(barcodeInput, transferLabel);

          if (row.barcodeNotice) {
            barcodeField.append(el("p", row.barcodeNotice, "product-card-muted product-card-edit-hint"));
          }
          if (sourceBarcodes.length > 0) {
            const pills = el("div", undefined, "product-split-barcode-pills");
            pills.append(el("span", "Штрихкоды исходной:", "product-card-muted"));
            for (const code of sourceBarcodes.slice(0, 6)) {
              pills.append(btn(`Перенести ${code}`, () => {
                row.barcode = code;
                row.transferBarcodeFromSource = true;
                row.barcodeNotice = "Штрихкод будет перенесён с исходной карточки.";
                paintRows();
                refreshSummaryAndPrices();
              }, "product-card-link product-split-inline-link"));
            }
            barcodeField.append(pills);
          }

          cardNode.append(brandField, articleField, nameField, barcodeField);
        }

        // Zero-cost price input + Quick pricing trigger
        const pricingArea = el("div", undefined, "product-split-price-area");
        const costField = el("label", undefined, "product-card-edit-field product-split-cost-field");
        costField.append(el("span", "Цена оприходования (₽) — обязательна при нулевой себестоимости", "product-card-edit-label"));
        const costInput = el("input");
        costInput.type = "number";
        costInput.min = "0.01";
        costInput.step = "0.01";
        costInput.inputMode = "decimal";
        costInput.placeholder = "Например: 550";
        costInput.value = row.costPrice;
        costInput.setAttribute("aria-label", `Цена оприходования для товара #${index + 1}`);
        costInput.addEventListener("input", () => {
          row.costPrice = costInput.value;
        });
        costField.append(costInput);
        rowPriceWrappers.set(row.uid, { costField, costInput });

        const quickPricingHost = el("div", undefined, "product-split-pricing-host");
        quickPricingHost.hidden = true;

        const toolsBar = el("div", undefined, "product-split-row-tools");
        if (quickPricingAllowed) {
          const quickPriceBtn = btn("Быстрая проценка", () => {
            if (!quickPricingHost.hidden) {
              quickPricingHost.hidden = true;
              quickPricingHost.replaceChildren();
              return;
            }
            quickPricingHost.hidden = false;
            renderQuickPricingPanel(row, quickPricingHost, (price) => {
              const rounded = Math.round(price * 100) / 100;
              row.costPrice = String(rounded);
              costInput.value = row.costPrice;
              if (!costField.hidden) costInput.focus();
            });
          }, "product-card-action product-split-quick-price-btn");
          toolsBar.append(quickPriceBtn);
        }

        pricingArea.append(costField, toolsBar, quickPricingHost);
        cardNode.append(pricingArea);
        itemsHost.append(cardNode);
      });
    };

    const handleScannedBarcode = async (row, barcode) => {
      showFeedback(`Проверяем штрихкод «${barcode}» в 1С…`);
      try {
        const params = new URLSearchParams({ sourceId: productId, barcode });
        const result = await read(`/api/nomenclature/split/check-barcode?${params}`, combinedSignal());
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback("");
        if (result.status === "existing" && result.product) {
          row.mode = "existing";
          row.targetProduct = result.product;
          row.barcodeCandidates = [];
          row.duplicateConflict = null;
          showFeedback(`Найден существующий товар «${result.product.name}» — остаток перенесётся на него.`);
        } else if (result.status === "multiple" && Array.isArray(result.candidates)) {
          row.barcodeCandidates = result.candidates;
          row.barcodeNotice = "";
        } else if (result.status === "source") {
          row.mode = "new";
          row.barcode = barcode;
          row.transferBarcodeFromSource = true;
          row.barcodeCandidates = [];
          row.barcodeNotice = "Это штрихкод исходной карточки — он будет перенесён на новую карточку.";
        } else {
          row.mode = "new";
          row.barcode = barcode;
          row.transferBarcodeFromSource = false;
          row.barcodeCandidates = [];
          row.barcodeNotice = "Свободный заводской штрихкод — привяжется к новой карточке.";
        }
        paintRows();
        refreshSummaryAndPrices();
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error instanceof Error ? error.message : "Не удалось проверить штрихкод в 1С.", true);
      }
    };

    paintLocationControls();
    paintRows();
    refreshSummaryAndPrices();

    let submitting = false;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      showFeedback("");

      const free = currentFreeStock();
      const moved = totalMoved();
      const zeroCost = isZeroCostRequired();

      if (selectedLocation?.isOrderWarehouse && moved > 0) {
        showFeedback("На ордерном складе нельзя переносить остатки через агрегатор — обнулите количество или оформите пересортицу в 1С.", true);
        return;
      }
      if (moved > free) {
        showFeedback(`Суммарное переносимое количество (${fmtQty(moved)}) превышает свободный остаток (${fmtQty(free)}).`, true);
        return;
      }

      const payloadItems = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const qty = normalizeQty(Number(row.quantity) || 0);
        if (free > 0 && qty <= 0) {
          showFeedback(`Укажите количество больше 0 для товара #${i + 1}.`, true);
          return;
        }
        let costPrice;
        if (zeroCost && qty > 0) {
          const parsed = Number(String(row.costPrice ?? "").replace(",", "."));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            showFeedback(`Укажите цену оприходования больше 0 для товара #${i + 1} (можно воспользоваться «Быстрой проценкой»).`, true);
            return;
          }
          costPrice = Math.round(parsed * 100) / 100;
        }

        if (row.mode === "existing") {
          if (!row.targetProduct?.id) {
            showFeedback(`Выберите существующую карточку для товара #${i + 1}.`, true);
            return;
          }
          payloadItems.push({
            mode: "existing",
            targetId: row.targetProduct.id,
            quantity: qty,
            ...(costPrice === undefined ? {} : { costPrice }),
          });
        } else {
          const name = String(row.name ?? "").trim();
          const article = String(row.article ?? "").trim();
          if (!name || name.length > 100) {
            showFeedback(`Укажите наименование длиной до 100 символов для товара #${i + 1}.`, true);
            return;
          }
          if (article && !row.brandId) {
            showFeedback(`Выберите бренд для товара #${i + 1} (обязательно при заполненном артикуле).`, true);
            return;
          }
          payloadItems.push({
            mode: "new",
            quantity: qty,
            name,
            article,
            brandId: row.brandId,
            barcode: String(row.barcode ?? "").trim(),
            transferBarcodeFromSource: Boolean(row.transferBarcodeFromSource),
            ...(costPrice === undefined ? {} : { costPrice }),
          });
        }
      }

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      addRowBtn.disabled = true;
      showFeedback("Создаём карточки и проводим разделение в 1С…");
      closeAllStreams();

      try {
        const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/split`, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            locationKey: moved > 0 && selectedLocation ? selectedLocation.key : null,
            expectedFreeStock: free,
            ...(allowSourceBrandPick && sourceBrandId ? { sourceBrandId } : {}),
            linkInterchangeable: linkOpt.input.checked,
            linkChain: linkOpt.input.checked && chainOpt.input.checked,
            copyOemAndApplicability: copyOemOpt.input.checked,
            items: payloadItems,
          }),
          signal: AbortSignal.any([combinedSignal(), AbortSignal.timeout(65_000)]),
        });
        const data = await response.json().catch(() => null);
        if (viewAbort.signal.aborted || !isCurrent()) return;

        if (!response.ok) {
          if (response.status === 409 && data?.duplicateConflict) {
            const idx = data.duplicateConflict.itemIndex;
            if (rows[idx]) {
              rows[idx].duplicateConflict = data.duplicateConflict.existingProduct;
              paintRows();
              refreshSummaryAndPrices();
            }
          }
          showFeedback(data?.message || "Не удалось разделить товар в 1С.", true);
          return;
        }

        // Update source card in place (0 extra GETs!)
        onCompleted(data);
        renderResultScreen(data, fmtQty);
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите карточку, чтобы проверить результат."
          : error instanceof Error ? error.message : "Не удалось выполнить разделение товара.", true);
      } finally {
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        addRowBtn.disabled = rows.length >= MAX_SPLIT_ITEMS;
      }
    });
  }

  function renderResultScreen(result, fmtQty) {
    const wrap = el("div", undefined, "product-split-result");
    const headlineParts = ["Разделение выполнено."];
    if (result.resortingDocumentNumber) {
      headlineParts.push(`Пересортица № ${result.resortingDocumentNumber}`);
    }
    if (result.movedQuantity > 0) {
      headlineParts.push(`перенесено ${fmtQty(result.movedQuantity)}`);
    }
    if (result.linkedCount > 0) {
      headlineParts.push(`связано взаимозаменяемых: ${result.linkedCount}`);
    }
    const banner = el("p", headlineParts.join(" · "), "product-card-replacements-feedback product-card-replacements-notice");
    banner.setAttribute("role", "status");
    wrap.append(banner);

    const list = el("div", undefined, "product-split-result-list");
    for (const item of result.createdOrUpdated ?? []) {
      const cardRow = el("div", undefined, "product-split-result-item");
      const titleBtn = btn(item.name, () => openRelatedCard({ id: item.id, name: item.name }), "product-card-link");
      const metaParts = [
        item.mode === "new" ? "Новая карточка" : "Существующая карточка",
        item.brand,
        item.article && `Арт. ${item.article}`,
        item.quantityMoved > 0 && `перенесено ${fmtQty(item.quantityMoved)}`,
      ].filter(Boolean);
      cardRow.append(titleBtn, el("span", metaParts.join(" · "), "product-card-muted"));
      if (item.barcode) {
        cardRow.append(el("span",
          item.barcodeGenerated ? `Создан новый EAN-13: ${item.barcode}` : `Штрихкод: ${item.barcode}`,
          "product-split-barcode-badge"));
      }
      list.append(cardRow);
    }
    wrap.append(list);

    wrap.append(
      el("p", "Напоминание: если на отделённых товарах осталась старая наклейка исходной карточки — переклейте этикетки.", "product-split-warning"),
      btn("К исходной карточке", onCancel, "product-card-action product-card-picker-add"),
    );
    body.replaceChildren(wrap);
  }

  void loadContext();

  return {
    abort() {
      cancelBarcodeScanner();
      closeAllStreams();
      viewAbort.abort();
    },
  };
}
