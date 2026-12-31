import { createCartToast } from "./cart-toast.js";
import { allCompactArticleKeys } from "./article-variants.js";
import { matchCategoryByName } from "./category-rules.js";
import { createSearchableCombobox, showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-31";

export const maxBulkRenameItems = 100;

export const BULK_RENAME_AI_PROMPT = [
  "Задача: заполни поле newBaseName в JSON ниже, приведя все наименования автозапчастей к единому, красивому и понятному стандарту.",
  "",
  "Жёсткие правила проверки (ОБЯЗАТЕЛЬНО):",
  "1. Ничего не выдумывай и не додумывай сам. Если данных нет — не угадывай.",
  "2. Каждый артикул обязательно проверь минимум у 3 различных независимых крупных поставщиков, официальных каталогов производителей или брендов автозапчастей.",
  "3. Если по каталогам артикул означает другую деталь или другую машину (расхождение с oldName), либо найден дубль артикула — ставь confidence: \"check\" и подробно опиши расхождение в поле warning.",
  "4. Если артикул пустой или не удалось подтвердить его в 3 независимых источниках — ставь confidence: \"low\" и напиши причину в warning.",
  "5. Ставь confidence: \"high\" (warning: \"\") ТОЛЬКО если деталь на 100% подтверждена минимум в 3 источниках и нет противоречий.",
  "",
  "Правила форматирования newBaseName:",
  "- Компактно для печати на ценнике (оптимально 35–58 символов, не длиннее 75).",
  "- Бренд/производителя в newBaseName НЕ указывать (1С подставит его сама в конце).",
  "- Убирать мусорные символы прайсов (!\\, \\, |, капслок, дубли артикула в названии).",
  "- Отечественные авто писать числовыми индексами: ВАЗ 2108-2115, ВАЗ 2110-2112, ВАЗ 1118, ВАЗ 2170, ВАЗ 2190, ВАЗ 2123, ГАЗ 3302, УАЗ 3151, ЗМЗ-405/406/409, УМЗ-4216.",
  "- Клапанность писать на русском: 8 кл., 16 кл.",
  "- Иномарки писать латиницей: Hyundai Solaris, Kia Rio, Renault Logan, Opel Astra, BMW E90 и т.д.",
  "- Примеры эталонов:",
  "  • Ролик натяжной ГРМ ВАЗ 1118, 2170, 2190 8 кл.",
  "  • Насос водяной (помпа) ВАЗ 2108-2115, 2110, 1118 8 кл.",
  "  • Лампа галогеновая H4 12V 60/55W P43t",
  "",
  "Требования к ответу:",
  "1. Верни валидный JSON с сохранением всех исходных id, article, brand, oldName и заполненными newBaseName, confidence, warning.",
  "2. В конце ответа ОБЯЗАТЕЛЬНО проверь сам себя по каждой позиции и честно оцени, насколько ты уверен и несёшь ответственность за правильность результата: отдельно перечисли все позиции с сомнениями, недостатком подтверждений (меньше 3 источников), пустым артикулом или ошибками в исходной базе.",
].join("\n");

let cachedCategoryRules = null;
let cachedCategories = null;

function normalizeCompareName(value) {
  return String(value ?? "")
    .normalize("NFC")
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/\s+/g, " ")
    .trim();
}

export function inferBrandFromProduct(product) {
  const direct = String(product?.brand ?? "").trim();
  if (direct) return direct;
  const name = String(product?.name ?? "").replace(/\u00a0/g, " ").trim();
  const idx = name.lastIndexOf(" | ");
  if (idx > 0 && idx + 3 < name.length) {
    return name.slice(idx + 3).trim();
  }
  return "";
}

export function stripBrandSuffix(name, brand) {
  const cleanName = String(name ?? "").replace(/\u00a0/g, " ").trim();
  const cleanBrand = String(brand ?? "").trim();
  if (!cleanBrand) return cleanName;
  const suffix = ` | ${cleanBrand}`;
  if (cleanName.endsWith(suffix)) {
    return cleanName.slice(0, cleanName.length - suffix.length).trim();
  }
  return cleanName;
}

export function formatNameWithBrand(baseName, brand) {
  const cleanBrand = String(brand ?? "").trim();
  let base = stripBrandSuffix(baseName, cleanBrand);
  if (!base) return "";
  if (!cleanBrand) return base.slice(0, 100).trim();
  const suffix = ` | ${cleanBrand}`;
  const maxBaseLen = 100 - suffix.length;
  if (maxBaseLen < 1) return base.slice(0, 100).trim();
  base = base.slice(0, maxBaseLen).trim();
  return `${base}${suffix}`;
}

export function parseRenamePayload(rawText) {
  let trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    throw new Error("Вставьте JSON или загрузите файл .json.");
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    trimmed = fenced[1].trim();
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Некорректный JSON. Проверьте синтаксис файла.");
  }
  const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
  if (!rawItems || rawItems.length === 0) {
    throw new Error("В JSON не найден непустой массив items.");
  }
  return rawItems.map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`Строка #${idx + 1} в JSON не является объектом.`);
    }
    const confidenceRaw = String(entry.confidence ?? "high").toLowerCase();
    const confidence = confidenceRaw === "check" || confidenceRaw === "low" ? confidenceRaw : "high";
    return {
      id: typeof entry.id === "string" ? entry.id.trim().toLowerCase() : "",
      article: typeof entry.article === "string" ? entry.article.trim() : "",
      oldName: typeof entry.oldName === "string" ? entry.oldName.trim() : "",
      newBaseName: typeof entry.newBaseName === "string"
        ? entry.newBaseName.trim()
        : (typeof entry.baseName === "string" ? entry.baseName.trim() : ""),
      confidence,
      warning: typeof entry.warning === "string" ? entry.warning.trim() : "",
    };
  });
}

export function matchBulkRenameItems(selectedProducts, incomingItems) {
  const used = new Set();

  const findById = (product) => {
    const pid = String(product.id ?? "").trim().toLowerCase();
    if (!pid) return -1;
    return incomingItems.findIndex((item, idx) => !used.has(idx) && item.id && item.id === pid);
  };

  const findByArticle = (product) => {
    const productKeys = new Set(allCompactArticleKeys(product.article));
    if (productKeys.size === 0) return -1;
    const candidates = [];
    incomingItems.forEach((item, idx) => {
      if (used.has(idx) || !item.article) return;
      const itemKeys = allCompactArticleKeys(item.article);
      if (itemKeys.some((k) => productKeys.has(k))) {
        candidates.push(idx);
      }
    });
    if (candidates.length === 0) return -1;
    if (candidates.length === 1) return candidates[0];
    const prodFull = normalizeCompareName(product.name);
    const prodBase = normalizeCompareName(stripBrandSuffix(product.name, product.brand));
    const exactNameIdx = candidates.find((idx) => {
      const itemOld = normalizeCompareName(incomingItems[idx].oldName);
      return itemOld && (itemOld === prodFull || itemOld === prodBase);
    });
    return exactNameIdx !== undefined ? exactNameIdx : candidates[0];
  };

  const findByName = (product) => {
    const prodFull = normalizeCompareName(product.name);
    const prodBase = normalizeCompareName(stripBrandSuffix(product.name, product.brand));
    if (!prodFull) return -1;
    return incomingItems.findIndex((item, idx) => {
      if (used.has(idx) || !item.oldName) return false;
      const itemOld = normalizeCompareName(item.oldName);
      return itemOld === prodFull || itemOld === prodBase;
    });
  };

  const rows = selectedProducts.map((product) => {
    let idx = findById(product);
    let matchMethod = "id";
    if (idx === -1) {
      idx = findByArticle(product);
      matchMethod = "article";
    }
    if (idx === -1) {
      idx = findByName(product);
      matchMethod = "name";
    }
    if (idx === -1) {
      return {
        product,
        matched: false,
        matchMethod: "none",
        newBaseName: stripBrandSuffix(product.name, product.brand),
        confidence: "low",
        warning: "Не найдено в JSON",
        checked: false,
      };
    }
    used.add(idx);
    const item = incomingItems[idx];
    const newBaseName = stripBrandSuffix(item.newBaseName, product.brand);
    const hasNewName = Boolean(newBaseName);
    return {
      product,
      matched: true,
      matchMethod,
      newBaseName,
      confidence: item.confidence,
      warning: item.warning,
      checked: hasNewName && item.confidence === "high",
    };
  });

  const unmatchedIncomingCount = incomingItems.length - used.size;
  return { rows, unmatchedIncomingCount };
}

export function buildBulkRenameSubmitItems(previewRows) {
  return (previewRows ?? [])
    .filter((r) => r.checked && String(r.newBaseName ?? "").trim().length > 0)
    .map((r) => {
      const baseName = stripBrandSuffix(r.newBaseName, r.product?.brand).slice(0, 100);
      const item = {
        productId: r.product.id,
        baseName,
      };
      if (r.manualCategoryId !== undefined) {
        item.categoryId = r.manualCategoryId;
      }
      return item;
    })
    .filter((item) => item.baseName.length > 0);
}

export function createNomenclatureBulkRenameDialog({ onUpdated } = {}) {
  const dialog = document.getElementById("nomenclature-bulk-rename-dialog");
  const form = document.getElementById("nomenclature-bulk-rename-form");
  const summary = document.getElementById("nomenclature-bulk-rename-summary");
  const exportDownloadBtn = document.getElementById("nomenclature-bulk-rename-export-download");
  const exportCopyBtn = document.getElementById("nomenclature-bulk-rename-export-copy");
  const importFileInput = document.getElementById("nomenclature-bulk-rename-file");
  const importTextarea = document.getElementById("nomenclature-bulk-rename-json");
  const parseBtn = document.getElementById("nomenclature-bulk-rename-parse");
  const autoCategoryCheckbox = document.getElementById("nomenclature-bulk-rename-auto-category");
  const selectAllCheckbox = document.getElementById("nomenclature-bulk-rename-select-all");
  const tbody = document.getElementById("nomenclature-bulk-rename-tbody");
  const status = document.getElementById("nomenclature-bulk-rename-status");
  const cancelButton = document.getElementById("nomenclature-bulk-rename-cancel");
  const submitButton = document.getElementById("nomenclature-bulk-rename-submit");
  const showToast = createCartToast(document.body);

  if (!dialog || !form || !summary || !tbody || !status || !cancelButton || !submitButton) {
    return { open() {} };
  }

  let selectedProducts = [];
  let previewRows = [];
  let categoryRules = [];
  let categories = [];
  let categoryOptionsList = [];
  let rowCategoryUpdaters = [];
  let rowCombos = [];
  let submitting = false;
  let opener = null;
  let rulesController = null;
  let categoriesController = null;

  const destroyRowCombos = () => {
    for (const combo of rowCombos) combo.destroy();
    rowCombos = [];
  };

  const rebuildCategoryOptionsTemplate = () => {
    categoryOptionsList = categories
      .filter((cat) => Boolean(cat?.id))
      .map((cat) => ({ id: cat.id, name: cat.name || cat.id }));
  };

  const refreshCategoryControls = (rebuildOptions = false) => {
    for (const updater of rowCategoryUpdaters) {
      updater(rebuildOptions);
    }
  };

  const setStatus = (text, tone = "") => {
    status.textContent = text;
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  };

  const countChecked = () => previewRows.filter((r) => r.checked && r.newBaseName.trim().length > 0).length;

  const syncSubmitState = () => {
    const checkedCount = countChecked();
    submitButton.disabled = submitting
      || selectedProducts.length < 1
      || selectedProducts.length > maxBulkRenameItems
      || checkedCount < 1;
    submitButton.textContent = checkedCount > 0
      ? `Применить (${checkedCount.toLocaleString("ru-RU")})`
      : "Применить";
    if (selectAllCheckbox) {
      const validRows = previewRows.filter((r) => r.newBaseName.trim().length > 0);
      selectAllCheckbox.checked = validRows.length > 0 && validRows.every((r) => r.checked);
      selectAllCheckbox.indeterminate = checkedCount > 0 && checkedCount < validRows.length;
    }
  };

  const setBusy = (busy) => {
    submitting = busy;
    if (exportDownloadBtn) exportDownloadBtn.disabled = busy;
    if (exportCopyBtn) exportCopyBtn.disabled = busy;
    if (importFileInput) importFileInput.disabled = busy;
    if (importTextarea) importTextarea.disabled = busy;
    if (parseBtn) parseBtn.disabled = busy;
    if (autoCategoryCheckbox) autoCategoryCheckbox.disabled = busy;
    if (selectAllCheckbox) selectAllCheckbox.disabled = busy;
    for (const el of tbody.querySelectorAll("input, select")) {
      el.disabled = busy;
    }
    for (const combo of rowCombos) {
      combo.setDisabled(busy);
    }
    cancelButton.disabled = busy;
    syncSubmitState();
  };

  const resolveCategoryPreview = (baseName) => {
    if (!autoCategoryCheckbox?.checked || !baseName.trim() || !categoryRules.length) return null;
    return matchCategoryByName(baseName, categoryRules);
  };

  const renderTable = () => {
    destroyRowCombos();
    tbody.replaceChildren();
    rowCategoryUpdaters = [];
    const frag = document.createDocumentFragment();
    for (const row of previewRows) {
      const tr = document.createElement("tr");
      if (!row.matched) tr.className = "bulk-rename-row--unmatched";
      else if (row.confidence === "check" || row.confidence === "low") tr.className = "bulk-rename-row--warn";

      const tdCheck = document.createElement("td");
      tdCheck.className = "bulk-rename-cell--check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = row.checked;
      cb.disabled = submitting;
      cb.setAttribute("aria-label", `Применить для ${row.product.name || row.product.article}`);
      cb.addEventListener("change", () => {
        row.checked = cb.checked;
        syncSubmitState();
      });
      tdCheck.append(cb);

      const tdArticle = document.createElement("td");
      tdArticle.className = "bulk-rename-cell--article";
      tdArticle.textContent = row.product.article || "—";

      const tdOld = document.createElement("td");
      tdOld.className = "bulk-rename-cell--old";
      tdOld.textContent = row.product.name || "";

      const tdNew = document.createElement("td");
      tdNew.className = "bulk-rename-cell--new";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "bulk-rename-input";
      nameInput.maxLength = 100;
      nameInput.value = row.newBaseName;
      nameInput.disabled = submitting;
      nameInput.placeholder = "Новое наименование (без бренда)";

      const fullPreview = document.createElement("div");
      fullPreview.className = "bulk-rename-preview-full";

      const tdCat = document.createElement("td");
      tdCat.className = "bulk-rename-cell--cat";
      const catCombo = createSearchableCombobox({
        placeholder: "Без смены",
        ariaLabel: `Категория для ${row.product.name || row.product.article}`,
        emptyText: "Категории не найдены",
        emptyOptionLabel: "Без смены",
        options: categoryOptionsList,
        allowClear: true,
        className: "bulk-rename-cat-select",
        onSelect: (chosenId) => {
          const chosen = chosenId || "";
          const matchedRule = resolveCategoryPreview(row.newBaseName);
          const autoId = matchedRule ? matchedRule.categoryId : "";
          row.manualCategoryId = chosen === autoId ? undefined : chosen;
          syncCategoryControl(false);
        },
      });
      catCombo.setDisabled(submitting);
      rowCombos.push(catCombo);
      tdCat.append(catCombo.el);

      const syncCategoryControl = (rebuildOptions = false) => {
        const matchedRule = resolveCategoryPreview(row.newBaseName);
        const isManual = row.manualCategoryId !== undefined;
        const effectiveId = isManual ? row.manualCategoryId : (matchedRule ? matchedRule.categoryId : "");
        let opts = categoryOptionsList;
        let selectedText = "";
        if (effectiveId) {
          const found = categoryOptionsList.find((o) => o.id === effectiveId);
          if (found) {
            selectedText = found.name;
          } else {
            selectedText = (matchedRule && matchedRule.categoryId === effectiveId && matchedRule.categoryName)
              ? matchedRule.categoryName
              : effectiveId;
            opts = [...categoryOptionsList, { id: effectiveId, name: selectedText }];
          }
        }
        if (rebuildOptions || opts !== categoryOptionsList) {
          catCombo.setOptions(opts, effectiveId, selectedText);
        } else {
          catCombo.setValue(effectiveId, selectedText);
        }
        catCombo.el.classList.remove("bulk-rename-cat-select--manual", "bulk-rename-cat-select--matched", "bulk-rename-cat-select--muted");
        if (isManual) {
          catCombo.el.classList.add(effectiveId ? "bulk-rename-cat-select--manual" : "bulk-rename-cat-select--muted");
          catCombo.input.title = effectiveId
            ? `Выбрано вручную: ${selectedText}`
            : "Смена категории отменена вручную";
        } else if (matchedRule) {
          catCombo.el.classList.add("bulk-rename-cat-select--matched");
          catCombo.input.title = `Подобрано по правилам: ${matchedRule.categoryName || matchedRule.categoryId} (можно изменить)`;
        } else {
          catCombo.el.classList.add("bulk-rename-cat-select--muted");
          catCombo.input.title = autoCategoryCheckbox?.checked
            ? "Категория по правилам не найдена — можно выбрать вручную"
            : "Автоподбор выключен — можно выбрать категорию вручную";
        }
      };

      rowCategoryUpdaters.push(syncCategoryControl);

      const updateRowDerived = () => {
        const effectiveBrand = inferBrandFromProduct(row.product);
        const full = formatNameWithBrand(row.newBaseName, effectiveBrand);
        fullPreview.textContent = full
          ? `Итого: ${full} (${full.length}/100)`
          : "Пустое наименование";
        syncCategoryControl(false);
      };

      nameInput.addEventListener("input", () => {
        row.newBaseName = nameInput.value;
        if (!row.newBaseName.trim()) {
          row.checked = false;
          cb.checked = false;
        }
        updateRowDerived();
        syncSubmitState();
      });

      tdNew.append(nameInput, fullPreview);

      const tdNote = document.createElement("td");
      tdNote.className = "bulk-rename-cell--note";
      if (row.warning) {
        tdNote.textContent = row.warning;
      } else if (row.matched) {
        tdNote.textContent = row.matchMethod === "id" ? "OK (ID)" : row.matchMethod === "article" ? "OK (артикул)" : "OK (имя)";
      } else {
        tdNote.textContent = "Не найдено";
      }

      updateRowDerived();
      tr.append(tdCheck, tdArticle, tdOld, tdNew, tdCat, tdNote);
      frag.append(tr);
    }
    tbody.append(frag);
    syncSubmitState();
  };

  const loadCategoryRules = async () => {
    if (cachedCategoryRules) {
      categoryRules = cachedCategoryRules;
      refreshCategoryControls(false);
      return;
    }
    rulesController?.abort();
    const ctrl = new AbortController();
    rulesController = ctrl;
    try {
      const response = await fetch("/api/nomenclature/category-rules", {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(25_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !Array.isArray(payload?.rules)) return;
      cachedCategoryRules = payload.rules;
      categoryRules = payload.rules;
      refreshCategoryControls(false);
    } catch { /* Category preview is optional; 1C still applies rules on save. */ }
  };

  const loadCategories = async () => {
    if (cachedCategories) {
      categories = cachedCategories;
      rebuildCategoryOptionsTemplate();
      refreshCategoryControls(true);
      return;
    }
    categoriesController?.abort();
    const ctrl = new AbortController();
    categoriesController = ctrl;
    try {
      const response = await fetch("/api/nomenclature/categories", {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !Array.isArray(payload?.items)) return;
      cachedCategories = payload.items;
      categories = payload.items;
      rebuildCategoryOptionsTemplate();
      refreshCategoryControls(true);
    } catch { /* Category list is optional; auto-matched preview still works. */ }
  };

  const buildExportPayload = () => ({
    version: 1,
    prompt: BULK_RENAME_AI_PROMPT,
    items: selectedProducts.map((p) => ({
      id: p.id || "",
      article: p.article || "",
      brand: p.brand || "",
      oldName: p.name || "",
      newBaseName: "",
      confidence: "high",
      warning: "",
    })),
  });

  const buildExportJson = () => JSON.stringify(buildExportPayload(), null, 2);

  const buildCopyTextWithPrompt = () => `${BULK_RENAME_AI_PROMPT}\n\n\`\`\`json\n${JSON.stringify({
    version: 1,
    items: buildExportPayload().items,
  }, null, 2)}\n\`\`\``;

  const applyParsedJson = (rawText) => {
    try {
      const items = parseRenamePayload(rawText);
      const { rows, unmatchedIncomingCount } = matchBulkRenameItems(selectedProducts, items);
      previewRows = rows;
      renderTable();
      const matchedCount = rows.filter((r) => r.matched).length;
      const warnCount = rows.filter((r) => r.matched && r.confidence !== "high").length;
      const parts = [`Сопоставлено: ${matchedCount} из ${selectedProducts.length}`];
      if (warnCount > 0) parts.push(`требуют проверки (сняты с галочки): ${warnCount}`);
      if (unmatchedIncomingCount > 0) parts.push(`лишних строк в JSON: ${unmatchedIncomingCount}`);
      setStatus(`${parts.join("; ")}.`, matchedCount === 0 ? "error" : "");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось разобрать JSON.", "error");
    }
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
    previewRows = unique.map((product) => ({
      product,
      matched: false,
      matchMethod: "none",
      newBaseName: stripBrandSuffix(product.name, product.brand),
      confidence: "high",
      warning: "",
      checked: false,
    }));
    opener = trigger;
    if (importTextarea) importTextarea.value = "";
    if (importFileInput) importFileInput.value = "";
    if (autoCategoryCheckbox) autoCategoryCheckbox.checked = true;
    summary.textContent = `Выбрано товаров: ${unique.length.toLocaleString("ru-RU")}. Бренд в конце наименования (« | Бренд») сохранится автоматически.`;
    if (unique.length > maxBulkRenameItems) {
      setStatus(`За один раз можно переименовать не более ${maxBulkRenameItems} товаров. Уменьшите выделение.`, "error");
    } else {
      setStatus("Выгрузите JSON для обработки или вставьте готовый JSON для сравнения.");
    }
    renderTable();
    setBusy(false);
    dialog.showModal();
    void loadCategoryRules();
    void loadCategories();
  };

  exportDownloadBtn?.addEventListener("click", () => {
    const json = buildExportJson();
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nomenclature-rename-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("JSON выделенных товаров скачан.");
  });

  exportCopyBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(buildCopyTextWithPrompt());
      showToast("Промпт и JSON скопированы в буфер обмена.");
    } catch {
      setStatus("Не удалось скопировать в буфер — воспользуйтесь кнопкой «Скачать JSON».", "error");
    }
  });

  importFileInput?.addEventListener("change", async () => {
    const file = importFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (importTextarea) importTextarea.value = text;
      applyParsedJson(text);
    } catch {
      setStatus("Не удалось прочитать файл.", "error");
    }
  });

  parseBtn?.addEventListener("click", () => {
    applyParsedJson(importTextarea?.value ?? "");
  });

  autoCategoryCheckbox?.addEventListener("change", () => {
    refreshCategoryControls(false);
  });

  selectAllCheckbox?.addEventListener("change", () => {
    const target = selectAllCheckbox.checked;
    for (const row of previewRows) {
      if (row.newBaseName.trim().length > 0) row.checked = target;
    }
    renderTable();
  });

  cancelButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (submitting) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    destroyRowCombos();
    rulesController?.abort();
    categoriesController?.abort();
    selectedProducts = [];
    previewRows = [];
    rowCategoryUpdaters = [];
    tbody.replaceChildren();
    setStatus("");
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || selectedProducts.length < 1 || selectedProducts.length > maxBulkRenameItems) return;
    const toApply = buildBulkRenameSubmitItems(previewRows);
    if (toApply.length < 1) {
      setStatus("Отметьте хотя бы один товар с заполненным новым наименованием.", "error");
      return;
    }
    setBusy(true);
    setStatus(`Переименовываем товары в 1С (${toApply.length})…`);
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: "Переименование номенклатуры",
      subtitle: `Запись изменений (${toApply.length}) в 1С…`,
    });
    try {
      const response = await fetch("/api/nomenclature/products/bulk-rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: toApply,
          autoCategory: Boolean(autoCategoryCheckbox?.checked ?? true),
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось переименовать выбранные товары.");
      }
      const updatedCount = Number.isSafeInteger(payload.updatedCount) ? payload.updatedCount : 0;
      const categoryUpdatedCount = Number.isSafeInteger(payload.categoryUpdatedCount) ? payload.categoryUpdatedCount : 0;
      const failedCount = Number.isSafeInteger(payload.failedCount) ? payload.failedCount : 0;
      const errors = Array.isArray(payload.errors) ? payload.errors : [];
      if (failedCount > 0) {
        const details = errors.slice(0, 3).map((e) => `${e.name || e.productId}: ${e.error}`).join("; ");
        setStatus(`Обновлено: ${updatedCount}, категорий: ${categoryUpdatedCount}, ошибок: ${failedCount}. ${details}`, "error");
        onUpdated?.(updatedCount);
      } else {
        postingOverlay.close();
        dialog.close();
        const msg = updatedCount > 0
          ? `Переименовано: ${updatedCount.toLocaleString("ru-RU")}${categoryUpdatedCount > 0 ? ` (категорий обновлено: ${categoryUpdatedCount.toLocaleString("ru-RU")})` : ""}.`
          : "Наименования и категории выбранных товаров уже актуальны.";
        showToast(msg);
        onUpdated?.(updatedCount);
      }
    } catch (error) {
      setStatus(error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте товары в 1С перед повтором."
        : error instanceof Error ? error.message : "Не удалось переименовать выбранные товары.", "error");
    } finally {
      postingOverlay.close();
      setBusy(false);
    }
  });

  return { open };
}
