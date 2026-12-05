import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-1";
import { openSearchStream } from "./search-stream.js";
import { formatPrice } from "./result-formatting.js";

const MAX_MERGE_ITEMS = 20;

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

function createBarcodeIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  for (const d of [
    "M2.5 5.5V4a1.5 1.5 0 0 1 1.5-1.5h1.5",
    "M14.5 2.5H16A1.5 1.5 0 0 1 17.5 4v1.5",
    "M17.5 14.5V16a1.5 1.5 0 0 1-1.5 1.5h-1.5",
    "M5.5 17.5H4A1.5 1.5 0 0 1 2.5 16v-1.5",
    "M6 6v8", "M9 6v8", "M12 6v8", "M14.5 6v8",
  ]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function canUseQuickPricing() {
  const auth = window.aggregatorAuthState;
  if (!auth || !auth.enabled) return true;
  if (auth.user?.isAdmin) return true;
  return Array.isArray(auth.user?.permissions) && auth.user.permissions.includes("markup");
}

async function fetchJson(url, signal, options = {}) {
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 35_000)]),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(value?.message || "Не удалось выполнить запрос к 1С.");
    error.status = response.status;
    error.payload = value;
    throw error;
  }
  return value;
}

export function renderProductMergeView({
  body,
  initialIds,
  defaultTargetId = null,
  lockedProductId = null,
  signal,
  isCurrent = () => true,
  openRelatedCard = null,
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

  let items = [];
  let targetId = defaultTargetId;
  const zeroCostInputs = new Map();

  const loadInitial = async () => {
    const uniqueIds = [...new Set((initialIds ?? []).filter(Boolean))].slice(0, MAX_MERGE_ITEMS);
    if (!uniqueIds.length) {
      body.replaceChildren(statusNode("Не выбраны карточки для объединения.", true));
      return;
    }
    body.replaceChildren(statusNode("Загружаем остатки, штрихкоды и связи карточек из 1С…"));
    try {
      const payload = await fetchJson("/api/nomenclature/merge/context", combinedSignal(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: uniqueIds }),
      });
      if (viewAbort.signal.aborted || !isCurrent()) return;
      items = Array.isArray(payload?.items) ? payload.items : [];
      if (!items.length) {
        body.replaceChildren(
          statusNode("Выбранные карточки недоступны для объединения в 1С.", true),
          btn("Назад", onCancel),
        );
        return;
      }
      if (!targetId || !items.some((it) => it.id === targetId)) {
        // Auto-select the best main card: one with reserved stock, or highest physical stock
        const preferred = items.find((it) => it.reservedStock > 0)
          ?? [...items].sort((a, b) => b.physicalStock - a.physicalStock)[0];
        targetId = preferred.id;
      }
      mountWorkspace();
    } catch (error) {
      if (viewAbort.signal.aborted || !isCurrent()) return;
      body.replaceChildren(
        statusNode(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Повторите загрузку."
          : error instanceof Error ? error.message : "Не удалось загрузить данные карточек.", true),
        btn("Повторить", () => void loadInitial()),
      );
    }
  };

  function mountWorkspace() {
    const form = el("form", undefined, "product-merge-form");
    form.noValidate = true;

    // 1. Summary metrics bar
    const summaryBox = el("section", undefined, "product-split-summary");
    const metricsGrid = el("div", undefined, "product-split-metrics");
    const makeMetric = (label) => {
      const box = el("div", undefined, "product-split-metric");
      const caption = el("span", label, "product-split-metric-label");
      const val = el("strong", "0", "product-split-metric-value");
      box.append(caption, val);
      return { box, val };
    };
    const metricCards = makeMetric("Карточек");
    const metricStock = makeMetric("Итоговый остаток");
    const metricBarcodes = makeMetric("Перенесётся ШК");
    metricsGrid.append(metricCards.box, metricStock.box, metricBarcodes.box);

    const summaryHint = el("p",
      "Отметьте основную карточку, которая останется в базе. Остальные объединятся в неё и скроются флагом «Недействителен».",
      "product-split-location-text");
    summaryBox.append(metricsGrid, summaryHint);

    // 2. Cards list
    const cardsHost = el("div", undefined, "product-merge-list");

    // 3. Add more cards block (text search + barcode scan)
    const addBox = el("section", undefined, "product-merge-adder");
    const addHead = el("div", undefined, "product-merge-adder-head");
    addHead.append(el("strong", "Добавить карточки для объединения"));
    const scanAddBtn = btn("", () => {
      void openBarcodeScanner({
        isActive: () => !viewAbort.signal.aborted && isCurrent(),
        canReturnFocus: () => !viewAbort.signal.aborted && isCurrent(),
        returnFocusTo: scanAddBtn,
        onBusyChange: (scanning) => { scanAddBtn.disabled = scanning; },
        onFeedback: (msg, tone) => {
          if (tone === "error") showAdderStatus(msg, true);
        },
        onResult: (barcode) => {
          void addByBarcode(barcode);
        },
        onCancel: () => {},
      });
    }, "product-card-action product-split-barcode-scan");
    scanAddBtn.append(createBarcodeIcon(), el("span", "Сканировать"));
    scanAddBtn.title = "Добавить карточку для объединения по штрихкоду";
    addHead.append(scanAddBtn);

    const searchInput = el("input");
    searchInput.type = "search";
    searchInput.maxLength = 100;
    searchInput.autocomplete = "off";
    searchInput.placeholder = "Поиск карточки по названию или артикулу…";
    searchInput.setAttribute("aria-label", "Поиск карточки для объединения");

    const adderStatus = el("p", "", "product-card-muted product-card-edit-hint");
    const adderList = el("div", undefined, "product-card-brand-list");
    addBox.append(addHead, searchInput, adderStatus, adderList);

    const showAdderStatus = (msg, isError = false) => {
      adderStatus.textContent = msg;
      adderStatus.className = isError ? "product-card-error product-card-edit-hint" : "product-card-muted product-card-edit-hint";
    };

    let searchTimer = null;
    let searchCtrl = null;
    const runSearch = async () => {
      const q = searchInput.value.trim();
      searchCtrl?.abort();
      if (!q) {
        adderList.replaceChildren();
        showAdderStatus("");
        return;
      }
      const ctrl = new AbortController();
      searchCtrl = ctrl;
      showAdderStatus("Ищем товары в 1С…");
      try {
        const params = new URLSearchParams({ q });
        const payload = await fetchJson(`/api/nomenclature/replacements/search?${params}`,
          AbortSignal.any([combinedSignal(), ctrl.signal]));
        if (ctrl.signal.aborted || !isCurrent()) return;
        const found = (Array.isArray(payload?.items) ? payload.items : [])
          .filter((cand) => !items.some((existing) => existing.id === cand.id));
        adderList.replaceChildren();
        showAdderStatus(found.length ? `Найдено: ${found.length}` : "Новых подходящих карточек не найдено.");
        for (const cand of found) {
          adderList.append(btn(
            `${cand.name}${cand.article ? ` (${cand.article})` : ""}`,
            () => void addProductById(cand.id),
            "product-card-brand-option",
          ));
        }
      } catch (error) {
        if (ctrl.signal.aborted || !isCurrent()) return;
        showAdderStatus(error instanceof Error ? error.message : "Не удалось выполнить поиск.", true);
      }
    };
    searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => void runSearch(), 250);
    });
    viewAbort.signal.addEventListener("abort", () => { clearTimeout(searchTimer); searchCtrl?.abort(); }, { once: true });

    const addProductById = async (id) => {
      if (items.some((it) => it.id === id)) {
        showAdderStatus("Эта карточка уже в списке объединения.");
        return;
      }
      if (items.length >= MAX_MERGE_ITEMS) {
        showAdderStatus(`За один раз можно объединить не более ${MAX_MERGE_ITEMS} карточек.`, true);
        return;
      }
      showAdderStatus("Загружаем остатки и штрихкоды карточки…");
      try {
        const payload = await fetchJson("/api/nomenclature/merge/context", combinedSignal(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: [id] }),
        });
        if (viewAbort.signal.aborted || !isCurrent()) return;
        const added = payload?.items?.[0];
        if (!added) {
          showAdderStatus("Карточка недоступна для объединения.", true);
          return;
        }
        items.push(added);
        searchInput.value = "";
        adderList.replaceChildren();
        showAdderStatus(`Добавлена карточка «${added.name}».`);
        paintCards();
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showAdderStatus(error instanceof Error ? error.message : "Не удалось загрузить карточку.", true);
      }
    };

    const addByBarcode = async (barcode) => {
      const sourceRef = targetId || items[0]?.id;
      if (!sourceRef) return;
      showAdderStatus(`Ищем штрихкод «${barcode}»…`);
      try {
        const params = new URLSearchParams({ sourceId: sourceRef, barcode });
        const result = await fetchJson(`/api/nomenclature/split/check-barcode?${params}`, combinedSignal());
        if (viewAbort.signal.aborted || !isCurrent()) return;
        if (result.status === "existing" && result.product) {
          await addProductById(result.product.id);
        } else if (result.status === "source") {
          showAdderStatus("Отсканирована уже выбранная основная карточка.");
        } else if (result.status === "multiple" && Array.isArray(result.candidates)) {
          adderList.replaceChildren();
          showAdderStatus(`По штрихкоду найдено карточек: ${result.candidates.length}. Выберите нужную:`);
          for (const cand of result.candidates) {
            if (items.some((it) => it.id === cand.id)) continue;
            adderList.append(btn(
              `${cand.name}${cand.article ? ` (${cand.article})` : ""}`,
              () => void addProductById(cand.id),
              "product-card-brand-option",
            ));
          }
        } else {
          showAdderStatus(`Товар со штрихкодом «${barcode}» в 1С не найден.`, true);
        }
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showAdderStatus(error instanceof Error ? error.message : "Не удалось проверить штрихкод.", true);
      }
    };

    // 4. Options checkboxes
    const optionsBox = el("div", undefined, "product-split-options");
    const makeCheck = (title, hint, checked) => {
      const label = el("label", undefined, "product-card-picker-chain");
      const input = el("input");
      input.type = "checkbox";
      input.checked = checked;
      const span = el("span");
      span.append(el("strong", title), el("small", hint));
      label.append(input, span);
      return { label, input };
    };
    const optBarcodes = makeCheck("Перенести штрихкоды в основную карточку", "Старые наклейки дублей начнут открывать основную карточку.", true);
    const optOem = makeCheck("Перенести OEM-артикулы и применяемость", "Отсутствующие OEM и автомобили дублей добавятся к основной карточке.", true);
    const optReplacements = makeCheck("Перенести взаимозаменяемые связи", "Аналоги дублей перепривяжутся к основной карточке, дубли уберутся из замен.", true);
    const optMarkDelete = makeCheck("Также пометить объединённые карточки на удаление", "По умолчанию дубли скрываются флагом «Недействителен» и сохраняют историю.", false);
    optionsBox.append(optBarcodes.label, optOem.label, optReplacements.label, optMarkDelete.label);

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

    const actions = el("div", undefined, "product-card-edit-actions");
    const cancelBtn = btn("Отмена", onCancel);
    const submitBtn = el("button", "Объединить карточки", "product-card-action product-card-picker-add");
    submitBtn.type = "submit";
    actions.append(cancelBtn, submitBtn);

    form.append(summaryBox, cardsHost, addBox, optionsBox, feedback, actions);
    body.replaceChildren(form);

    const openQuickPricing = (item, host, toggleBtn, onApply) => {
      if (!host.hidden) {
        closeAllStreams();
        host.hidden = true;
        host.replaceChildren();
        toggleBtn.textContent = "Быстрая проценка";
        return;
      }
      host.hidden = false;
      toggleBtn.textContent = "Скрыть проценку";
      host.replaceChildren();

      const panel = el("div", undefined, "product-split-pricing");
      const head = el("div", undefined, "product-split-pricing-head");
      const artInput = el("input");
      artInput.type = "text";
      artInput.maxLength = 60;
      artInput.value = item.article || "";
      artInput.placeholder = "Артикул для проценки";
      const runBtn = btn("Найти цены", () => start(), "product-card-action");
      head.append(artInput, runBtn);
      const st = el("p", "", "product-card-muted product-split-pricing-status");
      const resHost = el("div", undefined, "product-split-pricing-results");
      panel.append(head, st, resHost);
      host.append(panel);

      let stream = null;
      let offers = [];
      const stop = () => {
        if (stream) {
          stream.close();
          activeStreams.delete(stream);
          stream = null;
        }
      };
      const paint = (done) => {
        const brandKey = compactKey(item.brand);
        const filtered = brandKey ? offers.filter((o) => compactKey(o.brand) === brandKey) : offers;
        const list = (filtered.length ? filtered : offers).slice().sort((a, b) => a.price - b.price);
        resHost.replaceChildren();
        if (!list.length) {
          if (done) resHost.append(el("p", "Предложений не найдено.", "product-card-muted"));
          return;
        }
        const sum = el("div", undefined, "product-split-pricing-summary");
        sum.append(
          el("span", `Мин. ${formatPrice(list[0].price)}`),
          btn(`Взять мин. (${formatPrice(list[0].price)})`, () => onApply(list[0].price), "product-card-action product-card-picker-add"),
        );
        resHost.append(sum);
        const rowsWrap = el("div", undefined, "product-split-pricing-list");
        for (const o of list.slice(0, 4)) {
          const line = el("div", undefined, "product-split-pricing-offer");
          const info = el("div", undefined, "product-split-pricing-offer-info");
          info.append(
            el("strong", `${formatPrice(o.price)} — ${o.brand || "без бренда"}`),
            el("span", [SUPPLIER_LABELS[o.supplier] || o.supplier, o.article, o.warehouse].filter(Boolean).join(", "), "product-card-muted"),
          );
          line.append(info, btn("Подставить", () => onApply(o.price), "product-card-action"));
          rowsWrap.append(line);
        }
        resHost.append(rowsWrap);
      };
      const start = () => {
        stop();
        const art = artInput.value.trim();
        if (!art) { st.textContent = "Введите артикул для поиска цен."; return; }
        offers = [];
        resHost.replaceChildren();
        st.textContent = `Ищем цены по «${art}»…`;
        runBtn.disabled = true;
        const s = openSearchStream(`/api/search?${new URLSearchParams({ stream: "once", article: art })}`);
        stream = s;
        activeStreams.add(s);
        s.onmessage = (ev) => {
          if (stream !== s || viewAbort.signal.aborted) return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "result" && msg.result && Number.isFinite(msg.result.price) && msg.result.price > 0) {
            offers.push(msg.result);
            paint(false);
          } else if (msg.type === "search_completed" || msg.type === "fatal_error") {
            stop();
            runBtn.disabled = false;
            st.textContent = offers.length ? `Найдено предложений: ${offers.length}.` : "Предложений не найдено.";
            paint(true);
          }
        };
        s.onerror = () => {
          if (stream !== s || viewAbort.signal.aborted) return;
          stop();
          runBtn.disabled = false;
          paint(true);
        };
      };
      if (artInput.value.trim()) start();
      else artInput.focus();
    };

    const paintCards = () => {
      closeAllStreams();
      cardsHost.replaceChildren();
      const targetItem = items.find((it) => it.id === targetId) ?? items[0];
      if (targetItem) targetId = targetItem.id;
      const duplicates = items.filter((it) => it.id !== targetId);

      const unitSuffix = targetItem?.unit ? ` ${targetItem.unit}` : "";
      const totalStock = Math.round(items.reduce((acc, it) => acc + (it.physicalStock || 0), 0) * 1000) / 1000;
      const targetCodes = new Set(targetItem?.barcodes ?? []);
      const transferableCodes = new Set();
      for (const dup of duplicates) {
        for (const code of dup.barcodes ?? []) {
          if (!targetCodes.has(code)) transferableCodes.add(code);
        }
      }

      metricCards.val.textContent = items.length >= 2 ? `${items.length} → 1` : String(items.length);
      metricStock.val.textContent = `${quantityFormat.format(totalStock)}${unitSuffix}`;
      metricBarcodes.val.textContent = String(transferableCodes.size);
      metricCards.box.classList.toggle("is-ok", items.length >= 2);

      let hasBlocker = false;
      const quickPricingAllowed = canUseQuickPricing();

      for (const item of items) {
        const isMain = item.id === targetId;
        const unitMismatch = !isMain && targetItem?.unitId && item.unitId && targetItem.unitId !== item.unitId;
        const blockText = !isMain
          ? (unitMismatch
            ? `Другая единица измерения (${item.unit || "—"} вместо ${targetItem.unit || "—"}).`
            : !item.canBeMergedAsDuplicate ? (item.blockedReason || "Нельзя объединить как дубль.") : "")
          : "";
        if (blockText) hasBlocker = true;

        const row = el("article", undefined, `product-merge-card${isMain ? " is-main" : ""}${blockText ? " is-blocked" : ""}`);
        row.dataset.mergeProductId = item.id;

        const top = el("div", undefined, "product-merge-card-head");
        const radioLabel = el("label", undefined, "product-merge-radio");
        const radio = el("input");
        radio.type = "radio";
        radio.name = "merge-main-card";
        radio.value = item.id;
        radio.checked = isMain;
        radio.addEventListener("change", () => {
          if (radio.checked) {
            targetId = item.id;
            paintCards();
          }
        });
        radioLabel.append(radio, el("span", isMain ? "Основная (остаётся)" : "Сделать основной"));
        top.append(radioLabel);

        const canRemove = items.length > 1 && item.id !== lockedProductId;
        if (canRemove) {
          const rmBtn = btn("×", () => {
            items = items.filter((it) => it.id !== item.id);
            zeroCostInputs.delete(item.id);
            if (targetId === item.id) targetId = items[0]?.id ?? null;
            paintCards();
          }, "product-card-replacement-remove");
          rmBtn.title = "Убрать из списка объединения";
          rmBtn.setAttribute("aria-label", `Убрать ${item.name}`);
          top.append(rmBtn);
        }
        row.append(top);

        row.append(el("strong", item.name, "product-merge-card-name"));
        const metaParts = [
          item.brand || "без бренда",
          item.article && `арт. ${item.article}`,
          `остаток ${quantityFormat.format(item.physicalStock)}${item.unit ? ` ${item.unit}` : ""}`,
          item.reservedStock > 0 && `резерв ${quantityFormat.format(item.reservedStock)}`,
          item.barcodes.length > 0 && `ШК: ${item.barcodes.length}`,
          item.oemCount > 0 && `OEM: ${item.oemCount}`,
        ].filter(Boolean);
        row.append(el("p", metaParts.join(", "), "product-card-muted product-merge-card-meta"));

        if (blockText) {
          row.append(el("p", blockText, "product-split-warning"));
        }

        if (!isMain && !blockText && item.hasZeroCostStock && item.freeStock > 0) {
          const priceWrap = el("div", undefined, "product-split-price-area");
          const costField = el("label", undefined, "product-card-edit-field");
          costField.append(el("span", "Цена оприходования, ₽ (нулевая себестоимость)", "product-card-edit-label"));
          const costInput = el("input");
          costInput.type = "number";
          costInput.min = "0.01";
          costInput.step = "0.01";
          costInput.inputMode = "decimal";
          costInput.placeholder = "Например: 550";
          costInput.value = zeroCostInputs.get(item.id) ?? "";
          costInput.setAttribute("aria-label", `Цена оприходования для ${item.name}`);
          costInput.addEventListener("input", () => {
            zeroCostInputs.set(item.id, costInput.value);
          });
          costField.append(costInput);
          priceWrap.append(costField);

          if (quickPricingAllowed) {
            const qpHost = el("div", undefined, "product-split-pricing-host");
            qpHost.hidden = true;
            const qpBtn = btn("Быстрая проценка", () => {
              openQuickPricing(item, qpHost, qpBtn, (price) => {
                const rounded = String(Math.round(price * 100) / 100);
                zeroCostInputs.set(item.id, rounded);
                costInput.value = rounded;
                costInput.focus();
              });
            }, "product-card-action product-split-quick-price-btn");
            priceWrap.append(qpBtn, qpHost);
          }
          row.append(priceWrap);
        }

        cardsHost.append(row);
      }

      submitBtn.disabled = items.length < 2 || hasBlocker;
      submitBtn.textContent = items.length >= 2
        ? `Объединить ${items.length} в одну карточку`
        : "Добавьте ещё хотя бы 1 карточку";
      addBox.hidden = items.length >= MAX_MERGE_ITEMS;
    };

    paintCards();

    let submitting = false;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting || items.length < 2 || !targetId) return;
      showFeedback("");

      const duplicates = items.filter((it) => it.id !== targetId);
      const zeroCostPrices = {};
      for (const dup of duplicates) {
        if (dup.hasZeroCostStock && dup.freeStock > 0) {
          const raw = zeroCostInputs.get(dup.id) ?? "";
          const parsed = Number(String(raw).replace(",", "."));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            showFeedback(`Укажите цену оприходования больше 0 для карточки «${dup.name}».`, true);
            return;
          }
          zeroCostPrices[dup.id] = Math.round(parsed * 100) / 100;
        }
      }

      submitting = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      showFeedback("Переносим остатки, штрихкоды и объединяем карточки в 1С…");
      closeAllStreams();

      try {
        const result = await fetchJson("/api/nomenclature/merge", combinedSignal(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 65_000,
          body: JSON.stringify({
            targetId,
            sourceIds: duplicates.map((it) => it.id),
            transferBarcodes: optBarcodes.input.checked,
            transferOemAndApplicability: optOem.input.checked,
            transferReplacements: optReplacements.input.checked,
            markForDeletion: optMarkDelete.input.checked,
            ...(Object.keys(zeroCostPrices).length ? { zeroCostPrices } : {}),
          }),
        });
        if (viewAbort.signal.aborted || !isCurrent()) return;
        onCompleted?.(result);
        renderResultScreen(result);
      } catch (error) {
        if (viewAbort.signal.aborted || !isCurrent()) return;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите список, чтобы проверить объединение."
          : error instanceof Error ? error.message : "Не удалось объединить карточки в 1С.", true);
      } finally {
        submitting = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });
  }

  function renderResultScreen(result) {
    const wrap = el("div", undefined, "product-split-result");
    const parts = [`Объединено карточек: ${result.mergedCount}`];
    if (result.resortingDocumentNumbers?.length) {
      parts.push(`пересортица № ${result.resortingDocumentNumbers.join(", ")}`);
    }
    if (result.movedQuantity > 0) {
      parts.push(`перенесено ${quantityFormat.format(result.movedQuantity)}`);
    }
    if (result.transferredBarcodesCount > 0) {
      parts.push(`перенесено ШК: ${result.transferredBarcodesCount}`);
    }
    if (result.transferredReplacementsCount > 0) {
      parts.push(`перенесено замен: ${result.transferredReplacementsCount}`);
    }
    const banner = el("p", `${parts.join(", ")}.`, "product-card-replacements-feedback product-card-replacements-notice");
    banner.setAttribute("role", "status");
    wrap.append(banner);

    const targetBox = el("div", undefined, "product-split-result-item");
    if (openRelatedCard && result.targetId) {
      targetBox.append(
        el("span", "Итоговая основная карточка", "product-card-muted"),
        btn(result.targetName, () => openRelatedCard({ id: result.targetId, name: result.targetName }), "product-card-link"),
      );
    } else {
      targetBox.append(
        el("span", "Итоговая основная карточка", "product-card-muted"),
        el("strong", result.targetName),
      );
    }
    wrap.append(targetBox);

    wrap.append(btn("Готово", onCancel, "product-card-action product-card-picker-add"));
    body.replaceChildren(wrap);
  }

  void loadInitial();

  return {
    pause() {
      cancelBarcodeScanner();
      closeAllStreams();
    },
    abort() {
      cancelBarcodeScanner();
      closeAllStreams();
      viewAbort.abort();
    },
  };
}
