import { openSearchStream } from "./search-stream.js";
import { formatPrice } from "./result-formatting.js";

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

function parseNumericInput(raw) {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (!normalized) return NaN;
  return Number(normalized);
}

export function renderProductReceiptView({
  body,
  productId,
  card,
  read,
  signal,
  isCurrent,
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
    body.replaceChildren(statusNode("Загружаем организации, склады и закупочную цену из 1С…"));
    try {
      const context = await read(
        `/api/nomenclature/products/${encodeURIComponent(productId)}/receipt-context`,
        combinedSignal(),
      );
      if (viewAbort.signal.aborted || !isCurrent()) return;
      mountForm(context);
    } catch (error) {
      if (viewAbort.signal.aborted || !isCurrent()) return;
      body.replaceChildren(
        statusNode(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Повторите загрузку."
          : error instanceof Error ? error.message : "Не удалось загрузить данные для оприходования.", true),
        btn("Повторить", () => void loadContext()),
      );
    }
  };

  function mountForm(context) {
    const product = context.product;
    const organizations = Array.isArray(context.organizations) ? context.organizations : [];
    const warehouses = Array.isArray(context.warehouses) ? context.warehouses : [];

    if (!product?.canReceipt) {
      body.replaceChildren(
        statusNode(product?.blockedReason || "Этот товар нельзя оприходовать данным способом.", true),
        btn("К карточке товара", onCancel),
      );
      return;
    }

    const unitSuffix = product.unit ? ` ${product.unit}` : "";
    const fmtQty = (value) => `${quantityFormat.format(value)}${unitSuffix}`;
    const qtyStep = product.integerOnly ? 1 : 0.5;
    const normalizeQty = (value) => {
      if (!Number.isFinite(value) || value <= 0) return 0;
      return product.integerOnly ? Math.round(value) : Math.round(value * 1000) / 1000;
    };

    const initialPurchasePrice = typeof context.purchasePrice === "number" && context.purchasePrice > 0
      ? Math.round(context.purchasePrice * 100) / 100
      : null;
    let knownPurchasePrice = initialPurchasePrice;

    const state = {
      quantity: "1",
      price: initialPurchasePrice !== null ? String(initialPurchasePrice) : "",
      organizationId: context.defaultOrganizationId || organizations[0]?.id || "",
      warehouseId: context.defaultWarehouseId || warehouses[0]?.id || "",
      updatePurchasePrice: Boolean(context.canUpdatePurchasePrice && initialPurchasePrice === null),
      comment: "",
    };

    const form = el("form", undefined, "product-receipt-form");
    form.noValidate = true;

    // 1. Live summary metrics
    const summaryBox = el("section", undefined, "product-split-summary product-receipt-summary");
    const metricsGrid = el("div", undefined, "product-split-metrics");
    const makeMetric = (labelText) => {
      const box = el("div", undefined, "product-split-metric");
      const caption = el("span", labelText, "product-split-metric-label");
      const val = el("strong", "—", "product-split-metric-value");
      box.append(caption, val);
      return { box, val };
    };
    const metricCurrent = makeMetric("Остаток сейчас");
    const metricAfter = makeMetric("После оприходования");
    const metricAmount = makeMetric("Сумма");
    metricsGrid.append(metricCurrent.box, metricAfter.box, metricAmount.box);
    summaryBox.append(metricsGrid);

    // 2. Quantity + Price card
    const mainCard = el("section", undefined, "product-receipt-card");

    const qtyField = el("div", undefined, "product-card-edit-field");
    qtyField.append(el("span", `Количество${product.unit ? `, ${product.unit}` : ""}`, "product-card-edit-label"));
    const stepper = el("div", undefined, "product-split-stepper product-receipt-stepper");
    const minusBtn = btn("−", () => {
      const current = parseNumericInput(qtyInput.value);
      const next = normalizeQty((Number.isFinite(current) ? current : 1) - qtyStep);
      const clamped = next > 0 ? next : (product.integerOnly ? 1 : 0.001);
      state.quantity = String(clamped);
      qtyInput.value = state.quantity;
      refreshSummary();
    }, "product-card-action product-split-step-btn");
    minusBtn.setAttribute("aria-label", "Уменьшить количество");

    const qtyInput = el("input");
    qtyInput.type = "number";
    qtyInput.min = product.integerOnly ? "1" : "0.001";
    qtyInput.step = product.integerOnly ? "1" : "any";
    qtyInput.inputMode = product.integerOnly ? "numeric" : "decimal";
    qtyInput.required = true;
    qtyInput.value = state.quantity;
    qtyInput.setAttribute("aria-label", "Количество к оприходованию");
    qtyInput.addEventListener("input", () => {
      state.quantity = qtyInput.value;
      refreshSummary();
    });

    const plusBtn = btn("+", () => {
      const current = parseNumericInput(qtyInput.value);
      const next = normalizeQty((Number.isFinite(current) && current > 0 ? current : 0) + qtyStep);
      state.quantity = String(next > 0 ? next : 1);
      qtyInput.value = state.quantity;
      refreshSummary();
    }, "product-card-action product-split-step-btn");
    plusBtn.setAttribute("aria-label", "Увеличить количество");

    stepper.append(minusBtn, qtyInput, plusBtn);
    qtyField.append(stepper);
    if (product.integerOnly) {
      qtyField.append(el("span", "Для этого товара в 1С разрешено только целое количество.", "product-card-muted product-card-edit-hint"));
    }

    // Price field + quick pricing
    const priceField = el("div", undefined, "product-card-edit-field");
    const priceHead = el("div", undefined, "product-split-label-row");
    priceHead.append(el("span", "Цена оприходования, ₽", "product-card-edit-label"));
    const quickPricingAllowed = canUseQuickPricing();
    let quickPriceBtn = null;
    const quickPricingHost = el("div", undefined, "product-split-pricing-host");
    quickPricingHost.hidden = true;

    const priceInput = el("input");
    priceInput.type = "number";
    priceInput.min = "0.01";
    priceInput.step = "0.01";
    priceInput.inputMode = "decimal";
    priceInput.required = true;
    priceInput.placeholder = "Например: 550";
    priceInput.value = state.price;
    priceInput.setAttribute("aria-label", "Цена оприходования");
    priceInput.addEventListener("input", () => {
      state.price = priceInput.value;
      refreshSummary();
    });

    const priceHint = el("span", "", "product-card-muted product-card-edit-hint");
    const syncPriceHint = () => {
      if (knownPurchasePrice !== null) {
        priceHint.textContent = `Текущая закупочная цена в 1С: ${formatPrice(knownPurchasePrice)}. Можно изменить вручную.`;
      } else {
        priceHint.textContent = "Закупочная цена в 1С не задана — укажите цену вручную или подберите через «Быструю проценку».";
      }
    };
    syncPriceHint();

    if (quickPricingAllowed) {
      quickPriceBtn = btn("Быстрая проценка", () => {
        if (!quickPricingHost.hidden) {
          closeAllStreams();
          quickPricingHost.hidden = true;
          quickPricingHost.replaceChildren();
          quickPriceBtn.textContent = "Быстрая проценка";
          return;
        }
        quickPricingHost.hidden = false;
        quickPriceBtn.textContent = "Скрыть проценку";
        renderQuickPricingPanel(quickPricingHost, (foundPrice) => {
          const rounded = Math.round(foundPrice * 100) / 100;
          state.price = String(rounded);
          priceInput.value = state.price;
          refreshSummary();
          priceInput.focus();
        });
      }, "product-card-action product-receipt-quick-btn");
      priceHead.append(quickPriceBtn);
    }

    priceField.append(priceHead, priceInput, priceHint, quickPricingHost);

    // Optional update purchase price checkbox
    const updatePriceLabel = el("label", undefined, "product-card-picker-chain product-receipt-price-check");
    const updatePriceCheck = el("input");
    updatePriceCheck.type = "checkbox";
    updatePriceCheck.checked = state.updatePurchasePrice;
    updatePriceCheck.addEventListener("change", () => {
      state.updatePurchasePrice = updatePriceCheck.checked;
    });
    const updatePriceText = el("span");
    updatePriceText.append(
      el("strong", "Обновить закупочную цену в 1С"),
      el("small", "1С проведёт «Установку цен номенклатуры» по указанной цене и пересчитает зависимые виды цен (розница, безнал)."),
    );
    updatePriceLabel.append(updatePriceCheck, updatePriceText);
    updatePriceLabel.hidden = !context.canUpdatePurchasePrice;

    mainCard.append(qtyField, priceField, updatePriceLabel);

    // 3. Organization, Warehouse & Comment card
    const placeCard = el("section", undefined, "product-receipt-card");
    const placeGrid = el("div", undefined, "product-receipt-place-grid");

    const orgField = el("label", undefined, "product-card-edit-field");
    orgField.append(el("span", "Организация", "product-card-edit-label"));
    const orgSelect = el("select");
    orgSelect.setAttribute("aria-label", "Организация оприходования");
    for (const org of organizations) {
      orgSelect.append(new Option(org.name, org.id));
    }
    orgSelect.value = state.organizationId;
    orgSelect.addEventListener("change", () => {
      state.organizationId = orgSelect.value;
    });
    orgField.append(orgSelect);

    const whField = el("label", undefined, "product-card-edit-field");
    whField.append(el("span", "Склад", "product-card-edit-label"));
    const whSelect = el("select");
    whSelect.setAttribute("aria-label", "Склад оприходования");
    for (const wh of warehouses) {
      const label = wh.requiresIncomingOrder
        ? `${wh.name} (ордерный — нужен приходный ордер)`
        : wh.isOrderWarehouse
          ? `${wh.name} (ордерный)`
          : wh.name;
      whSelect.append(new Option(label, wh.id));
    }
    whSelect.value = state.warehouseId;
    whSelect.addEventListener("change", () => {
      state.warehouseId = whSelect.value;
      refreshSummary();
    });
    whField.append(whSelect);

    placeGrid.append(orgField, whField);

    const warehouseWarning = el("p", "", "product-split-warning");
    warehouseWarning.setAttribute("role", "status");
    warehouseWarning.hidden = true;

    const commentField = el("label", undefined, "product-card-edit-field");
    commentField.append(el("span", "Комментарий", "product-card-edit-label"));
    const commentInput = el("input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.autocomplete = "off";
    commentInput.placeholder = "Например: найден при инвентаризации (необязательно)";
    commentInput.value = state.comment;
    commentInput.setAttribute("aria-label", "Комментарий к оприходованию");
    commentInput.addEventListener("input", () => {
      state.comment = commentInput.value;
    });
    commentField.append(commentInput);

    placeCard.append(placeGrid, warehouseWarning, commentField);

    const feedback = el("p", "", "product-card-replacements-feedback");
    feedback.hidden = true;
    const showFeedback = (text, isError = false) => {
      feedback.textContent = text;
      feedback.className = isError
        ? "product-card-replacements-feedback product-card-error"
        : "product-card-replacements-feedback product-card-replacements-notice";
      feedback.setAttribute("role", isError ? "alert" : "status");
      feedback.hidden = !text;
    };

    const actions = el("div", undefined, "product-card-edit-actions");
    const cancelBtn = btn("Отмена", onCancel);
    const submitBtn = el("button", "Оприходовать", "product-card-action product-card-picker-add");
    submitBtn.type = "submit";
    actions.append(cancelBtn, submitBtn);

    form.append(summaryBox, mainCard, placeCard, feedback, actions);
    body.replaceChildren(form);

    const selectedWarehouse = () => warehouses.find((wh) => wh.id === state.warehouseId) ?? null;

    const refreshSummary = () => {
      const currentStock = typeof card.stock === "number" ? card.stock : 0;
      const parsedQty = parseNumericInput(state.quantity);
      const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? Math.round(parsedQty * 1000) / 1000 : 0;
      const parsedPrice = parseNumericInput(state.price);
      const validPrice = Number.isFinite(parsedPrice) && parsedPrice > 0 ? Math.round(parsedPrice * 100) / 100 : 0;
      const totalAmount = validQty > 0 && validPrice > 0 ? Math.round(validQty * validPrice * 100) / 100 : 0;
      const afterStock = Math.round((currentStock + validQty) * 1000) / 1000;

      metricCurrent.val.textContent = fmtQty(currentStock);
      metricAfter.val.textContent = validQty > 0 ? fmtQty(afterStock) : fmtQty(currentStock);
      metricAfter.box.classList.toggle("is-ok", validQty > 0);
      metricAmount.val.textContent = totalAmount > 0 ? formatPrice(totalAmount) : "—";

      const wh = selectedWarehouse();
      if (wh?.requiresIncomingOrder) {
        warehouseWarning.textContent = "На этом ордерном складе оприходование требует предварительный «Приходный ордер». Выберите другой склад или оформите документ в 1С.";
        warehouseWarning.className = "product-split-warning is-error";
        warehouseWarning.hidden = false;
      } else if (wh?.isOrderWarehouse) {
        warehouseWarning.textContent = "Выбран ордерный склад: после проведения «Оприходования запасов» физический остаток по складу обновится после оформления «Приходного ордера» в 1С.";
        warehouseWarning.className = "product-split-warning";
        warehouseWarning.hidden = false;
      } else {
        warehouseWarning.textContent = "";
        warehouseWarning.hidden = true;
      }

      if (validQty > 0 && totalAmount > 0) {
        submitBtn.textContent = `Оприходовать ${fmtQty(validQty)} на ${formatPrice(totalAmount)}`;
      } else if (validQty > 0) {
        submitBtn.textContent = `Оприходовать ${fmtQty(validQty)}`;
      } else {
        submitBtn.textContent = "Оприходовать";
      }
      submitBtn.disabled = submitting || Boolean(wh?.requiresIncomingOrder);
    };

    const renderQuickPricingPanel = (host, onApplyPrice) => {
      host.replaceChildren();
      const effectiveArticle = (product.article || card.article || "").trim();
      const effectiveBrand = (product.brand || card.brand || "").trim();
      const brandKey = compactKey(effectiveBrand);

      const panel = el("div", undefined, "product-split-pricing");
      const controls = el("div", undefined, "product-split-pricing-head");
      const artInput = el("input");
      artInput.type = "text";
      artInput.maxLength = 60;
      artInput.value = effectiveArticle;
      artInput.placeholder = "Артикул для проценки";
      artInput.setAttribute("aria-label", "Артикул для быстрой проценки");

      const runBtn = btn("Найти цены", () => startSearch(), "product-card-action");
      controls.append(artInput, runBtn);

      const statusLine = el("p", "", "product-card-muted product-split-pricing-status");
      const filterRow = el("div", undefined, "product-split-pricing-filters");
      const resultsHost = el("div", undefined, "product-split-pricing-results");
      panel.append(controls, statusLine, filterRow, resultsHost);
      host.append(panel);

      let stream = null;
      let allOffers = [];
      let filterByBrand = Boolean(brandKey);

      const stopSearch = () => {
        if (stream) {
          stream.close();
          activeStreams.delete(stream);
          stream = null;
        }
      };

      const paintOffers = (done = false) => {
        const matching = brandKey
          ? allOffers.filter((item) => compactKey(item.brand) === brandKey)
          : allOffers;
        const activeList = filterByBrand && brandKey ? matching : allOffers;
        const sorted = [...activeList].sort((a, b) => a.price - b.price);

        filterRow.replaceChildren();
        if (brandKey && allOffers.length > 0) {
          filterRow.append(btn(
            filterByBrand
              ? `Бренд ${effectiveBrand} (${matching.length}) — показать все (${allOffers.length})`
              : `Все бренды (${allOffers.length}) — только ${effectiveBrand} (${matching.length})`,
            () => {
              filterByBrand = !filterByBrand;
              paintOffers(done);
            },
            "product-card-link",
          ));
        }

        resultsHost.replaceChildren();
        if (!sorted.length) {
          if (done) {
            resultsHost.append(el("p",
              filterByBrand && allOffers.length > 0
                ? `Предложений по бренду «${effectiveBrand}» нет. Переключите на «показать все», чтобы увидеть аналоги.`
                : "Предложений у поставщиков не найдено.",
              "product-card-muted"));
          }
          return;
        }

        const minOffer = sorted[0];
        const midOffer = sorted[Math.floor(sorted.length / 2)];
        const summary = el("div", undefined, "product-split-pricing-summary");
        summary.append(
          el("span", `Мин. ${formatPrice(minOffer.price)}`),
          el("span", `Медиана ${formatPrice(midOffer.price)}`),
          el("span", `Предложений: ${sorted.length}`),
          btn(`Взять мин. (${formatPrice(minOffer.price)})`, () => onApplyPrice(minOffer.price), "product-card-action product-card-picker-add"),
        );
        resultsHost.append(summary);

        const list = el("div", undefined, "product-split-pricing-list");
        for (const offer of sorted.slice(0, 6)) {
          const line = el("div", undefined, "product-split-pricing-offer");
          const info = el("div", undefined, "product-split-pricing-offer-info");
          info.append(
            el("strong", `${formatPrice(offer.price)} — ${offer.brand || "без бренда"}`),
            el("span", [
              SUPPLIER_LABELS[offer.supplier] || offer.supplier,
              offer.article,
              offer.warehouse,
            ].filter(Boolean).join(", "), "product-card-muted"),
          );
          line.append(info, btn("Подставить", () => onApplyPrice(offer.price), "product-card-action"));
          list.append(line);
        }
        resultsHost.append(list);
      };

      const startSearch = () => {
        stopSearch();
        const article = artInput.value.trim();
        if (!article) {
          statusLine.textContent = "Введите артикул для поиска цен.";
          return;
        }
        allOffers = [];
        resultsHost.replaceChildren();
        filterRow.replaceChildren();
        statusLine.textContent = `Ищем предложения по «${article}»…`;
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
              ? `Проценка завершена, найдено предложений: ${allOffers.length}.`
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
            ? `Соединение прервано, получено предложений: ${allOffers.length}.`
            : "Не удалось выполнить проценку.";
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
    };

    const renderSuccess = (result) => {
      const box = el("section", undefined, "product-split-result product-receipt-result");
      box.append(el("h4", "Оприходование проведено в 1С"));

      const details = el("dl", undefined, "product-card-facts product-receipt-result-facts");
      const addFact = (label, value) => {
        const row = el("div");
        row.append(el("dt", label), el("dd", value || "—"));
        details.append(row);
      };
      addFact("Документ", result.receiptDocumentNumber ? `Оприходование запасов № ${result.receiptDocumentNumber}` : "Оприходование запасов");
      addFact("Количество", fmtQty(result.quantity));
      addFact("Цена", formatPrice(result.price));
      addFact("Сумма", formatPrice(result.amount));
      addFact("Склад", result.warehouseName);
      addFact("Организация", result.organizationName);
      if (typeof result.stock === "number") {
        addFact("Новый остаток", fmtQty(result.stock));
      }
      if (result.priceDocumentNumber) {
        const priceParts = [`Установка цен № ${result.priceDocumentNumber}`];
        if (typeof result.purchasePrice === "number") priceParts.push(`закупочная ${formatPrice(result.purchasePrice)}`);
        if (typeof result.retailPrice === "number") priceParts.push(`розница ${formatPrice(result.retailPrice)}`);
        addFact("Цены обновлены", priceParts.join(" · "));
      }
      box.append(details);

      const footer = el("div", undefined, "product-card-edit-actions");
      const againBtn = btn("Оприходовать ещё", () => {
        if (typeof result.purchasePrice === "number" && result.purchasePrice > 0) {
          knownPurchasePrice = result.purchasePrice;
          state.price = String(knownPurchasePrice);
          priceInput.value = state.price;
          syncPriceHint();
        }
        state.quantity = "1";
        qtyInput.value = "1";
        state.comment = "";
        commentInput.value = "";
        state.updatePurchasePrice = false;
        updatePriceCheck.checked = false;
        showFeedback("");
        body.replaceChildren(form);
        refreshSummary();
        qtyInput.focus();
      });
      const backBtn = btn("К карточке товара", onCancel, "product-card-action product-card-picker-add");
      footer.append(againBtn, backBtn);
      box.append(footer);

      body.replaceChildren(box);
      backBtn.focus();
    };

    let submitting = false;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      showFeedback("");

      const wh = selectedWarehouse();
      if (!state.organizationId) {
        showFeedback("Выберите организацию.", true);
        orgSelect.focus();
        return;
      }
      if (!state.warehouseId || !wh) {
        showFeedback("Выберите склад.", true);
        whSelect.focus();
        return;
      }
      if (wh.requiresIncomingOrder) {
        showFeedback("Для выбранного ордерного склада требуется предварительный «Приходный ордер».", true);
        whSelect.focus();
        return;
      }

      const rawQty = parseNumericInput(qtyInput.value);
      if (!Number.isFinite(rawQty) || rawQty <= 0 || rawQty > 1e9) {
        showFeedback("Укажите количество оприходования больше 0.", true);
        qtyInput.focus();
        return;
      }
      if (product.integerOnly && Math.round(rawQty) !== rawQty) {
        showFeedback("Для этого товара разрешено только целое количество.", true);
        qtyInput.focus();
        return;
      }
      const quantity = Math.round(rawQty * 1000) / 1000;

      const rawPrice = parseNumericInput(priceInput.value);
      if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1e12) {
        showFeedback("Укажите цену оприходования больше 0 (можно подобрать через «Быструю проценку»).", true);
        priceInput.focus();
        return;
      }
      const price = Math.round(rawPrice * 100) / 100;
      const amount = Math.round(quantity * price * 100) / 100;
      if (amount <= 0) {
        showFeedback("Сумма оприходования должна быть больше 0.", true);
        priceInput.focus();
        return;
      }

      submitting = true;
      cancelBtn.disabled = true;
      submitBtn.disabled = true;
      closeAllStreams();
      showFeedback("Проводим «Оприходование запасов» в 1С…");

      try {
        const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/receipt`, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: state.organizationId,
            warehouseId: state.warehouseId,
            quantity,
            price,
            updatePurchasePrice: Boolean(context.canUpdatePurchasePrice && state.updatePurchasePrice),
            comment: state.comment.trim(),
          }),
          signal: AbortSignal.any([combinedSignal(), AbortSignal.timeout(65_000)]),
        });
        const payload = await response.json().catch(() => null);
        if (viewAbort.signal.aborted || !isCurrent()) return;
        if (!response.ok || !payload?.ok) {
          showFeedback(payload?.message || "Не удалось провести оприходование в 1С.", true);
          return;
        }
        onCompleted?.(payload);
        renderSuccess(payload);
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Проверьте проведение оприходования в 1С перед повтором."
          : error instanceof Error ? error.message : "Не удалось провести оприходование в 1С.", true);
      } finally {
        submitting = false;
        cancelBtn.disabled = false;
        refreshSummary();
      }
    });

    refreshSummary();
    if (initialPurchasePrice === null) priceInput.focus();
    else qtyInput.focus();
  }

  void loadContext();

  return {
    pause() {
      closeAllStreams();
    },
    abort() {
      closeAllStreams();
      viewAbort.abort();
    },
  };
}
