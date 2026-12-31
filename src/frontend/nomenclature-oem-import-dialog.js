import { createCartToast } from "./cart-toast.js";
import { allCompactArticleKeys } from "./article-variants.js";
import {
  ICONS,
  copyText,
  createBatchModifyBar,
  createFormCloseButton,
  createUiKitSelect,
  positionFloatingDropdown,
  showDocPostingOverlay,
  svgIcon,
} from "./onec-ui-kit.js?v=dg-kit-31";

export const maxBulkOemProducts = 200;
export const maxBulkOemEntriesPerProduct = 500;
export const maxBulkOemTotalEntries = 10_000;

export const OEM_IMPORT_AI_PROMPT = [
  "Задача: разбери прикреплённый PDF-документ (или скриншоты/текст) с карточками автозапчастей и сформируй готовый текстовый файл (.txt, UTF-8) для массовой загрузки оригинальных OEM-артикулов в 1С / Агрегатор.",
  "",
  "1. СТРОГОЕ ПРАВИЛО — ТОЛЬКО ОРИГИНАЛЬНЫЕ OEM-НОМЕРА АВТОПРОИЗВОДИТЕЛЕЙ:",
  "- Оставляй ТОЛЬКО оригинальные (OE / OEM) артикулы производителей автомобилей и коммерческой техники (Ford, Volvo, Toyota, Nissan, Renault, Lada, Dacia, Mitsubishi, Hyundai, Kia, Chrysler, Opel, Vauxhall, Chevrolet, Buick, Cadillac, GMC, Chery, ГАЗ, УАЗ, Volkswagen, Audi, Skoda, SEAT, Mercedes-Benz, BMW, Peugeot, Citroen, Fiat, Alfa Romeo, Lancia, Land Rover, Jaguar, Subaru, Infiniti, Suzuki, Lifan, Geely, JAC, Dongfeng, IVECO, MAN, Renault Trucks, Honda, Mazda, Lexus, Porsche, Mini, Dodge, Jeep, SsangYong, Great Wall, Haval, Changan, Scania, DAF, КамАЗ и т.п.).",
  "- ПОЛНОСТЬЮ ОТСЕКАЙ И УДАЛЯЙ все артикулы производителей запчастей-аналогов (aftermarket-брендов)! В итоговом файле НЕ ДОЛЖНО быть: Bosch, Blue Print, Ashika, Japanparts, Nipparts, Delphi, Goodwill, ACDelco, Fram, Mahle, Knecht, Mann, Filtron, Zekkert, Ливны, 3F QUALITY, Vaico, Vemo, Pilenga, Fortech, H+B Jakoparts, JS Asakashi, BM-Motorsport, Febi, Meyle, Valeo, Denso, NGK, Sakura, Hengst, Purflux, Kolbenschmidt, Big Filter, TSN, Lynx, Patron, Stellox, Miles, Marshall, Masuma, Febest, Sat, CTR, TRW, ATE, Brembo, Lemforder, Sachs, KYB, Gates, Contitech, Dayco, SKF, INA, FAG, Luk, NRF, Nissens и любых других брендов-аналогов.",
  "- Если у товара на скриншоте указаны только аналоги (например, только Zekkert), нет OEM-номеров или написано «не найден» — полностью пропусти этот товар (не создавай пустой блок «Артикул:»).",
  "",
  "2. РАЗВОРАЧИВАНИЕ КОНЦЕРНОВ И СОСТАВНЫХ МАРОК (1 марка на строку):",
  "- VAG → продублируй каждый OEM на 4 строки: Volkswagen, Audi, Skoda, SEAT.",
  "- HYUNDAI/KIA → продублируй каждый OEM на 2 строки: Hyundai, Kia.",
  "- GENERAL MOTORS / GM → продублируй каждый OEM на 4 строки: Chevrolet, Buick, Cadillac, GMC.",
  "- PEUGEOT/CITROEN / PSA → продублируй каждый OEM на 2 строки: Peugeot, Citroen.",
  "- FIAT/ALFA/LANCIA → продублируй каждый OEM на 3 строки: Fiat, Alfa Romeo, Lancia.",
  "- LAND ROVER/JAGUAR → продублируй каждый OEM на 2 строки: Land Rover, Jaguar.",
  "- Любые другие марки через «/» (например Toyota/Lexus, Nissan/Infiniti, Renault/Dacia) также разворачивай в отдельные строки по одной марке.",
  "",
  "3. НАЗВАНИЯ МАРОК И ОСОБЫЕ СЛУЧАИ:",
  "- Приводи марки к чистому виду без лишних уточнений: LADA (ВАЗ) / ВАЗ / VAZ → Lada; UAZ → УАЗ; GAZ → ГАЗ; DACIA (RENAULT GROUP) → Dacia; CHRYSLER USA → Chrysler; KIA MOTORS → Kia; MERCEDES-BENZ → Mercedes-Benz.",
  "- Если на скриншоте указан список оригинальных OEM-номеров, но марка автомобиля отсутствует (или указан не бренд, например «PRODUCT LINE 2») — пиши: <OEM> | Марка не найдена.",
  "- Если вместо таблицы дано текстовое описание, что сам артикул является оригинальным номером конкретной марки (например, Chery, ГАЗ, LADA) — добавь блок с этим артикулом и маркой.",
  "- Удаляй битые числа в экспоненциальной записи Excel (например, 9,71E+255).",
  "- Ничего не выдумывай и не додумывай: бери строго данные из документа.",
  "- Исходный артикул в строке «Артикул: ...» сохраняй точно как в документе. Точные дубли «OEM | Марка» внутри одного блока удаляй.",
  "",
  "4. ФОРМАТ ИТОГОВОГО ФАЙЛА (.txt, UTF-8):",
  "- Блоки разделяются одной пустой строкой. Никаких пояснений, нумерации, маркеров списка и Markdown внутри файла.",
  "- Пример:",
  "Артикул: 71-10231-SX",
  "AV6N19G244AAHF | Ford",
  "31404958 | Volvo",
  "",
  "Артикул: K 1321",
  "27 27 730 16R | Dacia",
  "272773016R | Lada",
  "",
  "Создай готовый для скачивания файл «OEM_разбор.txt» в кодировке UTF-8. Если генерация файлов недоступна — выведи содержимое целиком в одном блоке кода для копирования.",
].join("\n");

const CYRILLIC_TO_LATIN_OEM = new Map([
  ["а", "a"],
  ["в", "b"],
  ["с", "c"],
  ["е", "e"],
  ["н", "h"],
  ["к", "k"],
  ["м", "m"],
  ["о", "o"],
  ["р", "p"],
  ["т", "t"],
  ["х", "x"],
  ["у", "y"],
]);

const OEM_ALLOWED_ALNUM = /[a-z0-9]/;
const OEM_ALLOWED_SEPARATORS = new Set([
  " ", "-", "–", "—", "_", ".", "/", "\\", "(", ")", "[", "]", ":", "+", "#", "\t", "\r", "\n",
]);

export function normalizeOemValue(value) {
  const raw = String(value ?? "").replace(/\u00a0/g, " ").trim().toLowerCase();
  if (!raw) return "";
  let result = "";
  for (const ch of raw) {
    const mapped = CYRILLIC_TO_LATIN_OEM.get(ch) ?? ch;
    if (OEM_ALLOWED_ALNUM.test(mapped)) {
      result += mapped;
    } else if (!OEM_ALLOWED_SEPARATORS.has(mapped)) {
      return "";
    }
  }
  return result.length > 150 ? "" : result;
}

export function collapseBrandSpaces(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeBrandCreateName(value) {
  const clean = collapseBrandSpaces(value);
  if (!clean) return "";
  // Mirror 1C ТРег(НРег(Значение)): capitalize first letter after start or non-letter/digit separator.
  const lower = clean.toLocaleLowerCase("ru-RU");
  let out = "";
  let startOfWord = true;
  for (const ch of lower) {
    const isWordChar = /[\p{L}\p{N}]/u.test(ch);
    if (isWordChar) {
      out += startOfWord ? ch.toLocaleUpperCase("ru-RU") : ch;
      startOfWord = false;
    } else {
      out += ch;
      startOfWord = true;
    }
  }
  return out;
}

export function canonicalBrandKey(value) {
  let result = String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .toLocaleUpperCase("ru-RU")
    .replaceAll("Ё", "Е")
    .replace(/['’‘ʼ]/g, "")
    .replace(/[-–—_.,/\\()[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (result === "LADA" || result === "ВАЗ" || result === "VAZ") return "LADA";
  if (result === "UAZ" || result === "УАЗ") return "UAZ";
  if (result === "GAZ" || result === "ГАЗ") return "GAZ";
  return result;
}

function stripMarkdownFences(raw) {
  const trimmed = String(raw ?? "").replace(/^\uFEFF/, "").trim();
  const fenced = /^```(?:txt|text|plain)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  return fenced ? fenced[1] : String(raw ?? "").replace(/^\uFEFF/, "");
}

export function parseOemTxt(rawText) {
  const text = stripMarkdownFences(rawText);
  const records = [];
  const errors = [];
  let current = null;
  const lines = text.split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const line = lines[i].replace(/\r/g, "").replace(/^\uFEFF/, "").trim();
    if (!line) continue;

    const colonIndex = line.indexOf(":");
    if (colonIndex > 0) {
      const prefix = line.slice(0, colonIndex).trim().toLocaleUpperCase("ru-RU");
      if (prefix === "АРТИКУЛ") {
        const article = line.slice(colonIndex + 1).trim();
        current = { article, lineNumber, entries: [], errors: [] };
        records.push(current);
        if (allCompactArticleKeys(article).length === 0) {
          current.errors.push(`Пустой артикул в строке ${lineNumber}.`);
        }
        continue;
      }
    }

    if (!current) {
      errors.push(`Строка ${lineNumber}: данные до заголовка «Артикул:».`);
      continue;
    }

    const parts = line.split("|");
    if (parts.length !== 2) {
      current.errors.push(`Строка ${lineNumber}: ожидается «OEM | марка», получено: ${line}`);
      continue;
    }

    let oem = parts[0].trim();
    // Compatibility with 1C export TXT lines ("OEM-артикул: 12345 | Ford").
    if (/^OEM-артикул\s*:/i.test(oem)) {
      oem = oem.replace(/^OEM-артикул\s*:/i, "").trim();
    }
    const brand = parts[1].trim();
    if (!oem || !canonicalBrandKey(brand) || oem.length > 150 || brand.length > 100 || !normalizeOemValue(oem)) {
      current.errors.push(`Строка ${lineNumber}: некорректный OEM или марка: ${line}`);
      continue;
    }
    current.entries.push({ oem, brand, lineNumber });
  }

  if (records.length === 0) {
    errors.push("В TXT не найдены блоки «Артикул: ...».");
  }
  return { records, errors };
}

export function buildOemImportPlan(selectedProducts, parsedTxt) {
  const result = {
    plan: [],
    skippedProducts: [],
    errors: [...(parsedTxt?.errors ?? [])],
    totalBlocks: parsedTxt?.records?.length ?? 0,
    totalOemLines: 0,
    uniqueBrands: [],
  };

  const products = Array.isArray(selectedProducts) ? selectedProducts : [];
  if (products.length === 0) {
    result.errors.push("Выделите одну или несколько строк номенклатуры и повторите команду.");
    return result;
  }
  if (result.errors.length > 0) {
    return result;
  }

  // Index selected products by all compact article variants (VAZ full/short + punctuation-free).
  const productsByKey = new Map();
  for (const product of products) {
    if (product?.isGroup) continue;
    const keys = allCompactArticleKeys(product?.article ?? "");
    for (const key of keys) {
      let bucket = productsByKey.get(key);
      if (!bucket) {
        bucket = new Set();
        productsByKey.set(key, bucket);
      }
      bucket.add(product.id);
    }
  }

  // Index TXT blocks by all compact article variants.
  const blocksByKey = new Map();
  for (const record of parsedTxt.records) {
    const keys = allCompactArticleKeys(record.article);
    for (const key of keys) {
      let bucket = blocksByKey.get(key);
      if (!bucket) {
        bucket = new Set();
        blocksByKey.set(key, bucket);
      }
      bucket.add(record);
    }
  }

  const brandStats = new Map();
  for (const product of products) {
    let reason = "";
    const article = String(product?.article ?? "").trim();
    const keys = allCompactArticleKeys(article);
    const sameArticleIds = new Set();
    const matchedBlocks = new Set();
    for (const key of keys) {
      for (const id of productsByKey.get(key) ?? []) sameArticleIds.add(id);
      for (const block of blocksByKey.get(key) ?? []) matchedBlocks.add(block);
    }

    if (product?.isGroup) {
      reason = "выбрана группа номенклатуры";
    } else if (product?.deletionMark || product?.invalid) {
      reason = "карточка помечена на удаление или недействительна";
    } else if (keys.length === 0) {
      reason = "не заполнен артикул";
    } else if (sameArticleIds.size > 1) {
      reason = "несколько выделенных товаров с одинаковым артикулом";
    } else if (matchedBlocks.size === 0) {
      reason = "артикул отсутствует в TXT";
    } else if (matchedBlocks.size > 1) {
      reason = "несколько блоков TXT с одинаковым артикулом";
    } else {
      const [block] = [...matchedBlocks];
      if (block.errors.length > 0) {
        reason = block.errors.join("; ");
      } else if (block.entries.length === 0) {
        reason = "в блоке нет OEM";
      } else if (block.entries.length > maxBulkOemEntriesPerProduct) {
        reason = `в блоке больше ${maxBulkOemEntriesPerProduct} строк OEM (${block.entries.length})`;
      } else {
        result.plan.push({ product, record: block });
        result.totalOemLines += block.entries.length;
        const seenInProduct = new Set();
        for (const entry of block.entries) {
          const key = canonicalBrandKey(entry.brand);
          let stat = brandStats.get(key);
          if (!stat) {
            stat = { key, rawName: entry.brand, oemCount: 0, productCount: 0 };
            brandStats.set(key, stat);
          }
          stat.oemCount += 1;
          if (!seenInProduct.has(key)) {
            seenInProduct.add(key);
            stat.productCount += 1;
          }
        }
      }
    }

    if (reason) {
      result.skippedProducts.push({
        id: product?.id ?? "",
        article,
        name: String(product?.name ?? ""),
        reason,
      });
    }
  }

  result.uniqueBrands = [...brandStats.values()];
  if (result.plan.length === 0) {
    result.errors.push("Нет выделенных товаров с однозначным артикулом и корректным блоком OEM.");
  } else if (result.totalOemLines > maxBulkOemTotalEntries) {
    result.errors.push(`Превышен предел ${maxBulkOemTotalEntries.toLocaleString("ru-RU")} строк OEM за один раз (получено ${result.totalOemLines.toLocaleString("ru-RU")}).`);
  }
  return result;
}

export function buildCarBrandIndex(carBrands) {
  const byKey = new Map();
  const byId = new Map();
  for (const brand of carBrands ?? []) {
    if (!brand?.id || !brand?.name) continue;
    byId.set(brand.id, brand);
    const keys = new Set();
    const mainKey = canonicalBrandKey(brand.name);
    if (mainKey) keys.add(mainKey);
    const rawSyns = String(brand.synonyms ?? "").replaceAll(";", ",");
    for (const syn of rawSyns.split(",")) {
      const k = canonicalBrandKey(syn);
      if (k) keys.add(k);
    }
    for (const k of keys) {
      let list = byKey.get(k);
      if (!list) {
        list = [];
        byKey.set(k, list);
      }
      list.push(brand);
    }
  }
  return { byKey, byId };
}

export function matchCarBrandLocal(index, rawName) {
  const key = canonicalBrandKey(rawName);
  if (!key) return { status: "not_found", brand: null, candidates: [] };
  let matches = index.byKey.get(key) ?? [];
  if (matches.length === 0) return { status: "not_found", brand: null, candidates: [] };
  const exact = matches.filter((b) => canonicalBrandKey(b.name) === key);
  if (exact.length > 0) matches = exact;
  const unique = [];
  const seen = new Set();
  for (const cand of matches) {
    if (!seen.has(cand.id)) {
      seen.add(cand.id);
      unique.push(cand);
    }
  }
  if (unique.length === 1) return { status: "found", brand: unique[0], candidates: [] };
  return { status: "ambiguous", brand: null, candidates: unique };
}

export function copyOemAiPrompt(showToast) {
  return copyText(OEM_IMPORT_AI_PROMPT).then((ok) => {
    if (typeof showToast === "function") {
      showToast(ok
        ? "Промпт OEM для нейросети скопирован в буфер обмена"
        : "Не удалось скопировать промпт в буфер обмена");
    }
    return ok;
  });
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createNomenclatureOemImportDialog({ onApplied } = {}) {
  const dialog = document.getElementById("nomenclature-oem-import-dialog");
  const subtitle = document.getElementById("nomenclature-oem-import-subtitle");
  const headerActions = document.getElementById("nomenclature-oem-import-header-actions");
  const stepInput = document.getElementById("nomenclature-oem-import-step-input");
  const stepResolve = document.getElementById("nomenclature-oem-import-step-resolve");
  const stepReport = document.getElementById("nomenclature-oem-import-step-report");
  const dropzone = document.getElementById("nomenclature-oem-import-dropzone");
  const fileInput = document.getElementById("nomenclature-oem-import-file");
  const copyPromptBtn = document.getElementById("nomenclature-oem-import-copy-prompt");
  const copyArticlesBtn = document.getElementById("nomenclature-oem-import-copy-articles");
  const pasteTextarea = document.getElementById("nomenclature-oem-import-paste-text");
  const pasteCheckBtn = document.getElementById("nomenclature-oem-import-paste-check");
  const promptPreviewEl = document.getElementById("nomenclature-oem-import-prompt-preview");
  const inputStatus = document.getElementById("nomenclature-oem-import-input-status");

  const resolveKpis = document.getElementById("nomenclature-oem-import-resolve-kpis");
  const brandsSection = document.getElementById("nomenclature-oem-import-brands-section");
  const brandsBatchToggleBtn = document.getElementById("nomenclature-oem-import-batch-toggle");
  const brandsBatchHost = document.getElementById("nomenclature-oem-import-batch-host");
  const brandsTable = document.getElementById("nomenclature-oem-import-brands-table");
  const brandsSelectAll = document.getElementById("nomenclature-oem-import-brands-select-all");
  const brandsTbody = document.getElementById("nomenclature-oem-import-brands-tbody");
  const checkReportDetails = document.getElementById("nomenclature-oem-import-check-details");
  const checkReportSummary = document.getElementById("nomenclature-oem-import-check-summary");
  const checkReportBody = document.getElementById("nomenclature-oem-import-check-body");
  const resolveStatus = document.getElementById("nomenclature-oem-import-resolve-status");
  const backBtn = document.getElementById("nomenclature-oem-import-back");
  const cancelBtn = document.getElementById("nomenclature-oem-import-cancel");
  const applyBtn = document.getElementById("nomenclature-oem-import-apply");

  const reportKpis = document.getElementById("nomenclature-oem-import-report-kpis");
  const reportBrands = document.getElementById("nomenclature-oem-import-report-brands");
  const reportList = document.getElementById("nomenclature-oem-import-report-list");
  const reportCopyBtn = document.getElementById("nomenclature-oem-import-report-copy");
  const reportDoneBtn = document.getElementById("nomenclature-oem-import-report-done");

  const showToast = createCartToast(document.body);

  if (!dialog || !stepInput || !stepResolve || !stepReport || !fileInput || !applyBtn) {
    return { open() {} };
  }

  if (promptPreviewEl) {
    promptPreviewEl.textContent = OEM_IMPORT_AI_PROMPT;
  }

  // Standard UI Kit close button in header + quick copy prompt button.
  let closeBtn = null;
  if (headerActions) {
    const headerPromptBtn = el("button", "Промпт для ИИ", "dg-btn dg-btn--outline oem-import-header-prompt-btn");
    headerPromptBtn.type = "button";
    headerPromptBtn.id = "nomenclature-oem-import-header-prompt";
    headerPromptBtn.title = "Скопировать промпт для разбора PDF в нейросети";
    headerPromptBtn.prepend(svgIcon(ICONS.copy, "dg-btn__icon"));
    headerPromptBtn.addEventListener("click", () => void copyOemAiPrompt(showToast));

    closeBtn = createFormCloseButton({
      id: "nomenclature-oem-import-close",
      title: "Закрыть",
      ariaLabel: "Закрыть загрузку OEM",
      onClick: () => closeDialog(),
    });
    headerActions.replaceChildren(headerPromptBtn, closeBtn);
  }

  let opener = null;
  let busy = false;
  let activeController = null;
  let selectedProducts = [];
  let currentFileName = "";
  let currentPlan = null;
  let carBrands = [];
  let carBrandIndex = buildCarBrandIndex([]);
  let brandRows = []; // unresolved or ambiguous brands requiring user decision
  let resolvedBrandMap = new Map(); // canonicalKey -> { rawName, mode: "existing", brandId, brandName }
  let batchMode = false;
  let batchBarCtrl = null;
  let batchValueSelect = null;
  let appliedAny = false;
  let lastReportText = "";
  let openDropdownCleanup = null;

  const closeOpenDropdown = () => {
    if (typeof openDropdownCleanup === "function") {
      openDropdownCleanup();
      openDropdownCleanup = null;
    }
  };

  const setStep = (stepName) => {
    closeOpenDropdown();
    stepInput.hidden = stepName !== "input";
    stepResolve.hidden = stepName !== "resolve";
    stepReport.hidden = stepName !== "report";
  };

  const setFeedback = (target, text, tone = "") => {
    if (!target) return;
    target.textContent = text || "";
    target.classList.toggle("is-error", tone === "error");
    target.classList.toggle("is-ok", tone === "ok");
    target.hidden = !text;
  };

  const unresolvedCount = () => brandRows.filter((row) => !row.decisionMode).length;

  const syncApplyButton = () => {
    const pending = unresolvedCount();
    const validPlan = Boolean(currentPlan && currentPlan.plan.length > 0 && currentPlan.errors.length === 0);
    applyBtn.disabled = busy || !validPlan;
    if (busy) {
      applyBtn.textContent = "Записываем в 1С…";
    } else if (pending > 0) {
      applyBtn.textContent = `Применить в 1С (не выбрано марок: ${pending})`;
    } else {
      applyBtn.textContent = validPlan
        ? `Применить в 1С (${currentPlan.plan.length.toLocaleString("ru-RU")})`
        : "Применить в 1С";
    }
  };

  const setBusy = (nextBusy) => {
    busy = nextBusy;
    if (closeBtn) closeBtn.disabled = nextBusy;
    fileInput.disabled = nextBusy;
    if (pasteTextarea) pasteTextarea.disabled = nextBusy;
    if (pasteCheckBtn) pasteCheckBtn.disabled = nextBusy;
    if (backBtn) backBtn.disabled = nextBusy;
    if (cancelBtn) cancelBtn.disabled = nextBusy;
    if (brandsBatchToggleBtn) brandsBatchToggleBtn.disabled = nextBusy;
    for (const control of brandsTbody?.querySelectorAll("input, button") ?? []) {
      control.disabled = nextBusy;
    }
    syncApplyButton();
  };

  const closeDialog = () => {
    if (busy) return;
    closeOpenDropdown();
    activeController?.abort();
    activeController = null;
    if (dialog.open) dialog.close();
  };

  const computeCreatePreview = (row) => {
    const sourceName = collapseBrandSpaces(row.createName || row.rawName);
    const effectiveName = row.normalizeName ? normalizeBrandCreateName(sourceName) : sourceName;
    if (!effectiveName || !canonicalBrandKey(effectiveName) || effectiveName.length > 100) {
      return { valid: false, effectiveName, matchedBrand: null, ambiguous: false };
    }
    const localMatch = matchCarBrandLocal(carBrandIndex, effectiveName);
    if (localMatch.status === "found") {
      return { valid: true, effectiveName: localMatch.brand.name, matchedBrand: localMatch.brand, ambiguous: false };
    }
    if (localMatch.status === "ambiguous") {
      return { valid: false, effectiveName, matchedBrand: null, ambiguous: true };
    }
    return { valid: true, effectiveName, matchedBrand: null, ambiguous: false };
  };

  const syncBatchControls = () => {
    if (!brandsTable || !brandsBatchHost || !brandsBatchToggleBtn) return;
    brandsTable.classList.toggle("is-batch-mode", batchMode);
    brandsBatchHost.hidden = !batchMode;
    brandsBatchToggleBtn.classList.toggle("is-active", batchMode);
    brandsBatchToggleBtn.setAttribute("aria-pressed", String(batchMode));
    const checkedCount = brandRows.filter((r) => r.checked).length;
    const allChecked = brandRows.length > 0 && checkedCount === brandRows.length;
    if (brandsSelectAll) {
      brandsSelectAll.checked = allChecked;
      brandsSelectAll.indeterminate = checkedCount > 0 && checkedCount < brandRows.length;
    }
    if (batchBarCtrl) {
      batchBarCtrl.setAllChecked(allChecked);
      batchBarCtrl.setCanExecute(checkedCount > 0);
    }
  };

  const ensureBatchBar = () => {
    if (batchBarCtrl || !brandsBatchHost) return;
    let selectedBoolValue = "yes";
    batchBarCtrl = createBatchModifyBar({
      actions: [
        { value: "create", label: "Создать как в файле" },
        { value: "skip", label: "Пропустить" },
        { value: "normalize", label: "Нормализовать" },
      ],
      initialAction: "create",
      allChecked: false,
      renderParam: () => {
        batchValueSelect = createUiKitSelect({
          ariaLabel: "Значение группового действия",
          options: [
            { value: "yes", label: "Да" },
            { value: "no", label: "Нет" },
          ],
          value: selectedBoolValue,
          onChange: (val) => { selectedBoolValue = val; },
        });
        return batchValueSelect.el;
      },
      onToggleAll: (checked) => {
        for (const row of brandRows) row.checked = checked;
        renderBrandsTable();
      },
      onExecute: (action) => {
        const targets = brandRows.filter((r) => r.checked);
        if (targets.length === 0) return;
        const flag = selectedBoolValue === "yes";
        for (const row of targets) {
          if (action === "create") {
            if (flag) {
              row.decisionMode = "create";
              row.brandId = "";
              row.brandName = "";
            } else if (row.decisionMode === "create") {
              row.decisionMode = row.reservedBrandId ? "existing" : "";
              row.brandId = row.reservedBrandId || "";
              row.brandName = row.reservedBrandName || "";
            }
          } else if (action === "skip") {
            if (flag) {
              row.decisionMode = "skip";
              row.brandId = "";
              row.brandName = "";
            } else if (row.decisionMode === "skip") {
              row.decisionMode = row.reservedBrandId ? "existing" : "";
              row.brandId = row.reservedBrandId || "";
              row.brandName = row.reservedBrandName || "";
            }
          } else if (action === "normalize") {
            row.normalizeName = flag;
          }
        }
        renderBrandsTable();
        setFeedback(resolveStatus, `Изменено строк: ${targets.length}.`, "ok");
      },
      onCancel: () => {
        batchMode = false;
        for (const row of brandRows) row.checked = false;
        syncBatchControls();
      },
    });
    brandsBatchHost.replaceChildren(batchBarCtrl.el);
  };

  const openCarBrandDropdown = (inputEl, row, onPick) => {
    closeOpenDropdown();
    const dropdown = el("div", undefined, "dg-select-menu oem-brand-dropdown");
    dropdown.setAttribute("role", "listbox");
    dialog.append(dropdown);

    const renderOptions = () => {
      const q = collapseBrandSpaces(inputEl.value).toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
      const matches = [];
      for (const brand of carBrands) {
        if (!q) {
          matches.push(brand);
          continue;
        }
        const hayName = brand.name.toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
        const haySyn = (brand.synonyms || "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
        if (hayName.includes(q) || haySyn.includes(q)) {
          matches.push(brand);
        }
      }
      dropdown.replaceChildren();
      if (matches.length === 0) {
        dropdown.append(el("div", "Марка не найдена — отметьте «Создать»", "oem-brand-dropdown__empty"));
      } else {
        const limit = matches.slice(0, 80);
        for (const brand of limit) {
          const item = el("button", undefined, "dg-select-menu__item oem-brand-dropdown__item");
          item.type = "button";
          item.setAttribute("role", "option");
          if (row.decisionMode === "existing" && row.brandId === brand.id) {
            item.classList.add("is-selected");
            item.setAttribute("aria-selected", "true");
          }
          item.append(el("span", brand.name, "oem-brand-dropdown__name"));
          if (brand.synonyms) {
            item.append(el("span", brand.synonyms, "oem-brand-dropdown__syn"));
          }
          item.addEventListener("mousedown", (e) => {
            e.preventDefault();
            onPick(brand);
            closeOpenDropdown();
          });
          dropdown.append(item);
        }
        if (matches.length > limit.length) {
          dropdown.append(el("div", `Показано ${limit.length} из ${matches.length} — уточните поиск`, "oem-brand-dropdown__empty"));
        }
      }
      positionFloatingDropdown(dropdown, inputEl, { minWidth: 260, maxWidth: 420, preferredMaxHeight: 260 });
    };

    renderOptions();
    const onInput = () => renderOptions();
    const onPointerDown = (e) => {
      if (!dropdown.contains(e.target) && e.target !== inputEl) {
        closeOpenDropdown();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeOpenDropdown();
      } else if (e.key === "Enter") {
        const firstBtn = dropdown.querySelector("button.oem-brand-dropdown__item");
        if (firstBtn) {
          e.preventDefault();
          firstBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        }
      }
    };
    const onScrollOrResize = () => {
      positionFloatingDropdown(dropdown, inputEl, { minWidth: 260, maxWidth: 420, preferredMaxHeight: 260 });
    };

    inputEl.addEventListener("input", onInput);
    inputEl.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onScrollOrResize);
    dialog.addEventListener("scroll", onScrollOrResize, true);

    openDropdownCleanup = () => {
      inputEl.removeEventListener("input", onInput);
      inputEl.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      dialog.removeEventListener("scroll", onScrollOrResize, true);
      dropdown.remove();
    };
  };

  const renderBrandsTable = () => {
    if (!brandsTbody || !brandsSection) return;
    closeOpenDropdown();
    brandsSection.hidden = brandRows.length === 0;
    brandsTbody.replaceChildren();
    if (brandRows.length === 0) {
      syncBatchControls();
      syncApplyButton();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const row of brandRows) {
      const tr = document.createElement("tr");
      tr.dataset.brandKey = row.key;
      if (!row.decisionMode) tr.classList.add("oem-brand-row--pending");
      else if (row.decisionMode === "create") tr.classList.add("oem-brand-row--create");
      else if (row.decisionMode === "skip") tr.classList.add("oem-brand-row--skip");
      else tr.classList.add("oem-brand-row--existing");

      // 1. Batch checkbox
      const tdCheck = el("td", undefined, "oem-brand-cell--check dg-batch-check-col");
      const checkInput = document.createElement("input");
      checkInput.type = "checkbox";
      checkInput.checked = row.checked;
      checkInput.disabled = busy;
      checkInput.setAttribute("aria-label", `Выбрать марку ${row.rawName}`);
      checkInput.addEventListener("change", () => {
        row.checked = checkInput.checked;
        syncBatchControls();
      });
      tdCheck.append(checkInput);

      // 2. Raw brand name + OEM count + ambiguous badge
      const tdRaw = el("td", undefined, "oem-brand-cell--raw");
      tdRaw.dataset.label = "Марка из файла";
      const rawWrap = el("div", undefined, "oem-brand-raw");
      rawWrap.append(el("span", row.rawName, "oem-brand-raw__name"));
      const metaWrap = el("div", undefined, "oem-brand-raw__meta");
      metaWrap.append(el("span", `${row.oemCount} OEM`, "oem-brand-pill oem-brand-pill--neutral"));
      if (row.status === "ambiguous") {
        const candNames = (row.candidates ?? []).map((c) => c.name).join(", ");
        const amb = el("span", "Неоднозначно", "oem-brand-pill oem-brand-pill--warn");
        if (candNames) amb.title = `Совпадения в 1С: ${candNames}`;
        metaWrap.append(amb);
      }
      rawWrap.append(metaWrap);
      tdRaw.append(rawWrap);

      // 3. Brand from 1C catalog OR create preview
      const tdCatalog = el("td", undefined, "oem-brand-cell--catalog");
      tdCatalog.dataset.label = "Марка из 1С";
      const catalogWrap = el("div", undefined, "oem-brand-catalog-wrap");
      const searchInput = document.createElement("input");
      searchInput.type = "search";
      searchInput.className = "oem-brand-search-input";
      searchInput.placeholder = "Найти марку в 1С…";
      searchInput.disabled = busy || row.decisionMode === "create" || row.decisionMode === "skip";
      searchInput.value = row.decisionMode === "existing" ? row.brandName : "";
      searchInput.setAttribute("aria-label", `Марка из справочника 1С для ${row.rawName}`);

      const clearBrandBtn = el("button", "×", "oem-brand-clear-btn");
      clearBrandBtn.type = "button";
      clearBrandBtn.title = "Очистить выбор марки";
      clearBrandBtn.hidden = !(row.decisionMode === "existing" && row.brandId);
      clearBrandBtn.disabled = busy;
      clearBrandBtn.addEventListener("click", () => {
        row.decisionMode = "";
        row.brandId = "";
        row.brandName = "";
        row.reservedBrandId = "";
        row.reservedBrandName = "";
        renderBrandsTable();
      });

      const previewBadge = el("div", "", "oem-brand-create-preview");
      const updatePreviewBadge = () => {
        if (row.decisionMode === "create") {
          const preview = computeCreatePreview(row);
          searchInput.hidden = true;
          clearBrandBtn.hidden = true;
          previewBadge.hidden = false;
          previewBadge.className = "oem-brand-create-preview";
          if (!preview.valid) {
            previewBadge.classList.add("is-error");
            previewBadge.textContent = preview.ambiguous
              ? `Неоднозначное имя «${preview.effectiveName}»`
              : "Укажите название марки (1–100 симв.)";
          } else if (preview.matchedBrand) {
            previewBadge.classList.add("is-existing");
            previewBadge.textContent = `Есть в 1С: ${preview.matchedBrand.name}`;
          } else {
            previewBadge.classList.add("is-new");
            previewBadge.textContent = `Создастся: ${preview.effectiveName}`;
          }
        } else if (row.decisionMode === "skip") {
          searchInput.hidden = true;
          clearBrandBtn.hidden = true;
          previewBadge.hidden = false;
          previewBadge.className = "oem-brand-create-preview is-skip";
          previewBadge.textContent = "Пропустить строки этой марки";
        } else {
          searchInput.hidden = false;
          clearBrandBtn.hidden = !(row.decisionMode === "existing" && row.brandId);
          previewBadge.hidden = true;
        }
      };

      searchInput.addEventListener("focus", () => {
        if (searchInput.disabled) return;
        openCarBrandDropdown(searchInput, row, (picked) => {
          row.decisionMode = "existing";
          row.brandId = picked.id;
          row.brandName = picked.name;
          row.reservedBrandId = picked.id;
          row.reservedBrandName = picked.name;
          renderBrandsTable();
        });
      });
      searchInput.addEventListener("blur", () => {
        // Restore selected label if user typed gibberish without picking.
        if (row.decisionMode === "existing") {
          searchInput.value = row.brandName;
        } else {
          searchInput.value = "";
        }
      });

      catalogWrap.append(searchInput, clearBrandBtn, previewBadge);
      tdCatalog.append(catalogWrap);

      // 4. Create name input
      const tdCreateName = el("td", undefined, "oem-brand-cell--create-name");
      tdCreateName.dataset.label = "Название новой марки";
      const createNameInput = document.createElement("input");
      createNameInput.type = "text";
      createNameInput.className = "oem-brand-create-input";
      createNameInput.maxLength = 100;
      createNameInput.value = row.createName;
      createNameInput.disabled = busy || row.decisionMode !== "create";
      createNameInput.placeholder = "Название марки при создании";
      createNameInput.setAttribute("aria-label", `Название новой марки для ${row.rawName}`);
      createNameInput.addEventListener("input", () => {
        row.createName = createNameInput.value;
        updatePreviewBadge();
        syncApplyButton();
      });
      tdCreateName.append(createNameInput);

      // 5. Normalize checkbox
      const tdNorm = el("td", undefined, "oem-brand-cell--flag");
      tdNorm.dataset.label = "Нормализовать";
      const normCheck = document.createElement("input");
      normCheck.type = "checkbox";
      normCheck.checked = row.normalizeName;
      normCheck.disabled = busy || row.decisionMode !== "create";
      normCheck.title = "Привести регистр названия марки к виду «Первая Заглавная» (как в 1С)";
      normCheck.setAttribute("aria-label", `Нормализовать название марки ${row.rawName}`);
      normCheck.addEventListener("change", () => {
        row.normalizeName = normCheck.checked;
        updatePreviewBadge();
        syncApplyButton();
      });
      tdNorm.append(normCheck);

      // 6. Create checkbox
      const tdCreate = el("td", undefined, "oem-brand-cell--flag");
      tdCreate.dataset.label = "Создать";
      const createCheck = document.createElement("input");
      createCheck.type = "checkbox";
      createCheck.checked = row.decisionMode === "create";
      createCheck.disabled = busy;
      createCheck.setAttribute("aria-label", `Создать марку ${row.rawName} как в файле`);
      createCheck.addEventListener("change", () => {
        if (createCheck.checked) {
          row.decisionMode = "create";
          row.brandId = "";
          row.brandName = "";
        } else {
          row.decisionMode = row.reservedBrandId ? "existing" : "";
          row.brandId = row.reservedBrandId || "";
          row.brandName = row.reservedBrandName || "";
        }
        renderBrandsTable();
      });
      tdCreate.append(createCheck);

      // 7. Skip checkbox
      const tdSkip = el("td", undefined, "oem-brand-cell--flag");
      tdSkip.dataset.label = "Пропустить";
      const skipCheck = document.createElement("input");
      skipCheck.type = "checkbox";
      skipCheck.checked = row.decisionMode === "skip";
      skipCheck.disabled = busy;
      skipCheck.setAttribute("aria-label", `Пропустить марку ${row.rawName}`);
      skipCheck.addEventListener("change", () => {
        if (skipCheck.checked) {
          row.decisionMode = "skip";
          row.brandId = "";
          row.brandName = "";
        } else {
          row.decisionMode = row.reservedBrandId ? "existing" : "";
          row.brandId = row.reservedBrandId || "";
          row.brandName = row.reservedBrandName || "";
        }
        renderBrandsTable();
      });
      tdSkip.append(skipCheck);

      updatePreviewBadge();
      tr.append(tdCheck, tdRaw, tdCatalog, tdCreateName, tdNorm, tdCreate, tdSkip);
      frag.append(tr);
    }
    brandsTbody.append(frag);
    syncBatchControls();
    syncApplyButton();
  };

  const renderResolveStep = () => {
    if (!currentPlan) return;
    if (resolveKpis) {
      const kpis = [
        { label: "Файл", value: currentFileName || "Вставленный текст", tone: "neutral" },
        { label: "Блоков в TXT", value: String(currentPlan.totalBlocks), tone: "neutral" },
        { label: "Товаров к обработке", value: String(currentPlan.plan.length), tone: "ok" },
        { label: "Строк OEM", value: String(currentPlan.totalOemLines), tone: "ok" },
        {
          label: "Пропущено товаров",
          value: String(currentPlan.skippedProducts.length),
          tone: currentPlan.skippedProducts.length > 0 ? "warn" : "neutral",
        },
        {
          label: "Марок к решению",
          value: brandRows.length > 0 ? String(brandRows.length) : "Все найдены",
          tone: brandRows.length > 0 ? "warn" : "ok",
        },
      ];
      resolveKpis.replaceChildren(...kpis.map((item) => {
        const chip = el("div", undefined, `oem-import-kpi oem-import-kpi--${item.tone}`);
        chip.append(el("span", item.label, "oem-import-kpi__label"));
        chip.append(el("strong", item.value, "oem-import-kpi__value"));
        return chip;
      }));
    }

    if (checkReportSummary && checkReportBody && checkReportDetails) {
      checkReportSummary.textContent = `Отчёт проверки: подходит ${currentPlan.plan.length}, пропущено ${currentPlan.skippedProducts.length}`;
      checkReportDetails.open = brandRows.length === 0 || currentPlan.skippedProducts.length > 0;
      checkReportBody.replaceChildren();

      if (currentPlan.plan.length > 0) {
        const okHead = el("div", `Товары к загрузке OEM (${currentPlan.plan.length}):`, "oem-check-list__head");
        const okList = el("ul", undefined, "oem-check-list");
        for (const item of currentPlan.plan) {
          const existingNote = Number.isFinite(item.product.existingOemCount)
            ? ` (сейчас в 1С: ${item.product.existingOemCount})`
            : "";
          const li = el(
            "li",
            `${item.product.article} | ${item.product.name} — ${item.record.entries.length} OEM${existingNote}`,
            "oem-check-list__item is-ok",
          );
          okList.append(li);
        }
        checkReportBody.append(okHead, okList);
      }

      if (currentPlan.skippedProducts.length > 0) {
        const skipHead = el("div", `Пропущенные товары (${currentPlan.skippedProducts.length}):`, "oem-check-list__head is-warn");
        const skipList = el("ul", undefined, "oem-check-list");
        for (const skip of currentPlan.skippedProducts) {
          const li = el(
            "li",
            `${skip.article || "—"} | ${skip.name || "Без названия"}: ${skip.reason}`,
            "oem-check-list__item is-warn",
          );
          skipList.append(li);
        }
        checkReportBody.append(skipHead, skipList);
      }
    }

    batchMode = false;
    ensureBatchBar();
    renderBrandsTable();
    setFeedback(
      resolveStatus,
      brandRows.length === 0
        ? "Все марки из TXT найдены в справочнике 1С. Нажмите «Применить в 1С»."
        : "Укажите решение для каждой марки в таблице (выбор из 1С, «Создать» или «Пропустить»), затем нажмите «Применить в 1С».",
      brandRows.length === 0 ? "ok" : "",
    );
    setStep("resolve");
  };

  const runPreviewCheck = async (rawText, fileName) => {
    if (busy) return;
    currentFileName = fileName || "Текст вручную";
    setFeedback(inputStatus, "", "");

    const parsed = parseOemTxt(rawText);
    if (parsed.errors.length > 0) {
      setFeedback(inputStatus, parsed.errors.join("\n"), "error");
      return;
    }

    // Preliminary local plan check before hitting 1C (fails fast with 0 network calls on obvious mismatches).
    const initialPlan = buildOemImportPlan(selectedProducts, parsed);
    if (initialPlan.errors.length > 0) {
      const skippedText = initialPlan.skippedProducts.length > 0
        ? "\n" + initialPlan.skippedProducts.map((s) => `• ${s.article || "—"} | ${s.name}: ${s.reason}`).join("\n")
        : "";
      setFeedback(inputStatus, initialPlan.errors.join("\n") + skippedText, "error");
      return;
    }

    activeController?.abort();
    activeController = new AbortController();
    setBusy(true);
    setFeedback(inputStatus, "Проверяем выделенные карточки и марки автомобилей в 1С…", "");

    try {
      const response = await fetch("/api/nomenclature/oem/bulk-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: selectedProducts.map((p) => p.id),
          brands: initialPlan.uniqueBrands.map((b) => b.rawName),
        }),
        signal: activeController.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось выполнить проверку OEM в 1С.");
      }

      // Rebuild plan using authoritative product metadata from 1C (fresh articles, deletionMark, existingOemCount).
      const serverProducts = Array.isArray(payload.products) ? payload.products : [];
      const authoritativePlan = buildOemImportPlan(serverProducts, parsed);
      if (authoritativePlan.errors.length > 0) {
        const skippedText = authoritativePlan.skippedProducts.length > 0
          ? "\n" + authoritativePlan.skippedProducts.map((s) => `• ${s.article || "—"} | ${s.name}: ${s.reason}`).join("\n")
          : "";
        setFeedback(inputStatus, authoritativePlan.errors.join("\n") + skippedText, "error");
        return;
      }

      currentPlan = authoritativePlan;
      carBrands = Array.isArray(payload.carBrands) ? payload.carBrands : [];
      carBrandIndex = buildCarBrandIndex(carBrands);

      const resolutionByKey = new Map();
      for (const res of payload.brandResolutions ?? []) {
        if (res?.key) resolutionByKey.set(res.key, res);
      }

      resolvedBrandMap = new Map();
      brandRows = [];
      for (const brandStat of authoritativePlan.uniqueBrands) {
        const serverRes = resolutionByKey.get(brandStat.key);
        const match = serverRes
          ? {
            status: serverRes.status,
            brand: serverRes.brandId ? { id: serverRes.brandId, name: serverRes.brandName } : null,
            candidates: serverRes.candidates ?? [],
          }
          : matchCarBrandLocal(carBrandIndex, brandStat.rawName);

        if (match.status === "found" && match.brand?.id) {
          resolvedBrandMap.set(brandStat.key, {
            rawName: brandStat.rawName,
            mode: "existing",
            brandId: match.brand.id,
            brandName: match.brand.name,
          });
        } else {
          brandRows.push({
            key: brandStat.key,
            rawName: brandStat.rawName,
            oemCount: brandStat.oemCount,
            productCount: brandStat.productCount,
            status: match.status,
            candidates: match.candidates ?? [],
            decisionMode: "", // "" | "existing" | "create" | "skip"
            brandId: "",
            brandName: "",
            reservedBrandId: "",
            reservedBrandName: "",
            createName: brandStat.rawName,
            normalizeName: false,
            checked: false,
          });
        }
      }

      setFeedback(inputStatus, "", "");
      renderResolveStep();
    } catch (error) {
      if (error?.name === "AbortError") return;
      setFeedback(inputStatus, error instanceof Error ? error.message : "Ошибка проверки OEM в 1С.", "error");
    } finally {
      activeController = null;
      setBusy(false);
    }
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFeedback(inputStatus, "Файл слишком большой (максимум 5 МБ).", "error");
      return;
    }
    try {
      const rawText = await file.text();
      await runPreviewCheck(rawText, file.name);
    } catch {
      setFeedback(inputStatus, "Не удалось прочитать выбранный текстовый файл.", "error");
    } finally {
      fileInput.value = "";
    }
  };

  const renderReportStep = (payload) => {
    const kpis = [
      { label: "Изменено карточек", value: String(payload.updatedProductsCount ?? 0), tone: "ok" },
      { label: "Добавлено OEM", value: String(payload.addedOemCount ?? 0), tone: "ok" },
      { label: "Уже были / повторы", value: String(payload.alreadyExistsCount ?? 0), tone: "neutral" },
      { label: "Пропущено по марке", value: String(payload.skippedByBrandCount ?? 0), tone: "neutral" },
      { label: "Создано марок", value: String(payload.createdBrandsCount ?? 0), tone: (payload.createdBrandsCount ?? 0) > 0 ? "ok" : "neutral" },
      { label: "Ошибок записи", value: String(payload.failedCount ?? 0), tone: (payload.failedCount ?? 0) > 0 ? "error" : "neutral" },
    ];
    if (reportKpis) {
      reportKpis.replaceChildren(...kpis.map((item) => {
        const chip = el("div", undefined, `oem-import-kpi oem-import-kpi--${item.tone}`);
        chip.append(el("span", item.label, "oem-import-kpi__label"));
        chip.append(el("strong", item.value, "oem-import-kpi__value"));
        return chip;
      }));
    }

    const createdBrands = Array.isArray(payload.createdBrands) ? payload.createdBrands : [];
    if (reportBrands) {
      reportBrands.hidden = createdBrands.length === 0;
      if (createdBrands.length > 0) {
        reportBrands.textContent = `Созданы новые марки в 1С: ${createdBrands.join(", ")}`;
      }
    }

    const details = Array.isArray(payload.details) ? payload.details : [];
    if (reportList) {
      reportList.replaceChildren();
      for (const item of details) {
        const rowEl = el("div", undefined, `oem-report-row${item.error ? " is-error" : item.added > 0 ? " is-ok" : ""}`);
        rowEl.append(el("div", `${item.article || "—"} · ${item.name || item.productId}`, "oem-report-row__title"));
        const summaryText = item.error
          ? `Ошибка: ${item.error}`
          : `Добавлено: ${item.added}; уже было/повторы: ${item.alreadyExists}; пропущено по марке: ${item.skipped}`;
        rowEl.append(el("div", summaryText, "oem-report-row__meta"));
        reportList.append(rowEl);
      }
      for (const skip of currentPlan?.skippedProducts ?? []) {
        const rowEl = el("div", undefined, "oem-report-row is-warn");
        rowEl.append(el("div", `${skip.article || "—"} · ${skip.name || skip.id}`, "oem-report-row__title"));
        rowEl.append(el("div", `Пропущен при проверке: ${skip.reason}`, "oem-report-row__meta"));
        reportList.append(rowEl);
      }
    }

    const reportLines = [
      "Импорт OEM из TXT завершён.",
      `Файл: ${currentFileName}`,
      `Изменено карточек: ${payload.updatedProductsCount ?? 0}`,
      `Добавлено OEM: ${payload.addedOemCount ?? 0}`,
      `Уже были / повторы в TXT: ${payload.alreadyExistsCount ?? 0}`,
      `Пропущено OEM по решению пользователя: ${payload.skippedByBrandCount ?? 0}`,
      `Создано марок: ${payload.createdBrandsCount ?? 0}`,
      `Ошибок записи: ${payload.failedCount ?? 0}`,
      ...(createdBrands.length ? ["", `Созданные марки: ${createdBrands.join(", ")}`] : []),
      "",
      ...details.map((d) => d.error
        ? `${d.article} | ${d.name}: ОШИБКА: ${d.error}`
        : `${d.article} | ${d.name}: добавлено ${d.added}; уже было/повторы ${d.alreadyExists}; пропущено по марке ${d.skipped}`),
      ...(currentPlan?.skippedProducts?.length
        ? ["", ...currentPlan.skippedProducts.map((s) => `Пропуск: ${s.article || "—"} | ${s.name}: ${s.reason}`)]
        : []),
    ];
    lastReportText = reportLines.join("\n");
    setStep("report");
  };

  const applyOemImport = async () => {
    if (busy || !currentPlan || currentPlan.plan.length === 0) return;

    // Validate all brand decisions before sending to 1C.
    for (const row of brandRows) {
      if (!row.decisionMode) {
        setFeedback(
          resolveStatus,
          `Укажите решение для марки «${row.rawName}»: выберите существующую марку из 1С, отметьте «Создать» или «Пропустить».`,
          "error",
        );
        const tr = brandsTbody?.querySelector(`tr[data-brand-key="${CSS.escape(row.key)}"]`);
        tr?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (row.decisionMode === "create") {
        const preview = computeCreatePreview(row);
        if (!preview.valid) {
          setFeedback(
            resolveStatus,
            preview.ambiguous
              ? `Марка «${row.rawName}»: название «${preview.effectiveName}» неоднозначно совпадает с несколькими марками в 1С.`
              : `Марка «${row.rawName}»: укажите корректное название новой марки (1–100 символов).`,
            "error",
          );
          return;
        }
      }
    }

    const brandsPayload = [];
    for (const resolved of resolvedBrandMap.values()) {
      brandsPayload.push({
        rawName: resolved.rawName,
        mode: "existing",
        brandId: resolved.brandId,
      });
    }
    for (const row of brandRows) {
      if (row.decisionMode === "skip") {
        brandsPayload.push({ rawName: row.rawName, mode: "skip" });
      } else if (row.decisionMode === "existing") {
        brandsPayload.push({ rawName: row.rawName, mode: "existing", brandId: row.brandId });
      } else if (row.decisionMode === "create") {
        brandsPayload.push({
          rawName: row.rawName,
          mode: "create",
          createName: collapseBrandSpaces(row.createName || row.rawName),
          normalizeName: Boolean(row.normalizeName),
        });
      }
    }

    const itemsPayload = currentPlan.plan.map((item) => ({
      productId: item.product.id,
      expectedArticle: item.product.article || "",
      entries: item.record.entries.map((e) => ({
        oem: e.oem,
        brandRawName: e.brand,
      })),
    }));

    activeController?.abort();
    activeController = new AbortController();
    setBusy(true);
    setFeedback(resolveStatus, "Записываем OEM-артикулы в 1С…", "");
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: "Сохранение OEM-артикулов",
      subtitle: `Запись OEM-номеров (${itemsPayload.length}) в 1С…`,
    });

    try {
      const response = await fetch("/api/nomenclature/oem/bulk-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brands: brandsPayload, items: itemsPayload }),
        signal: activeController.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось записать OEM-артикулы в 1С.");
      }
      if ((payload.updatedProductsCount ?? 0) > 0 || (payload.createdBrandsCount ?? 0) > 0) {
        appliedAny = true;
      }
      renderReportStep(payload);
    } catch (error) {
      if (error?.name === "AbortError") return;
      setFeedback(resolveStatus, error instanceof Error ? error.message : "Ошибка записи OEM в 1С.", "error");
    } finally {
      postingOverlay.close();
      activeController = null;
      setBusy(false);
    }
  };

  fileInput.addEventListener("change", () => {
    const [file] = fileInput.files ?? [];
    if (file) void handleFileSelected(file);
  });

  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (!busy) dropzone.classList.add("is-dragover");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("is-dragover");
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
      if (busy) return;
      const [file] = e.dataTransfer?.files ?? [];
      if (file) void handleFileSelected(file);
    });
  }

  copyPromptBtn?.addEventListener("click", () => void copyOemAiPrompt(showToast));

  copyArticlesBtn?.addEventListener("click", () => {
    const articles = selectedProducts.map((p) => String(p.article ?? "").trim()).filter(Boolean);
    if (articles.length === 0) {
      showToast("У выбранных товаров не заполнены артикулы");
      return;
    }
    void copyText(articles.join("\n")).then((ok) => {
      showToast(ok ? `Скопировано артикулов: ${articles.length}` : "Не удалось скопировать артикулы");
    });
  });

  pasteCheckBtn?.addEventListener("click", () => {
    const raw = pasteTextarea?.value ?? "";
    if (!raw.trim()) {
      setFeedback(inputStatus, "Вставьте текст с блоками «Артикул: ...» и строками «OEM | Марка».", "error");
      return;
    }
    void runPreviewCheck(raw, "Вставленный текст");
  });

  brandsBatchToggleBtn?.addEventListener("click", () => {
    batchMode = !batchMode;
    if (batchMode && !brandRows.some((r) => r.checked)) {
      for (const row of brandRows) row.checked = true;
    }
    renderBrandsTable();
  });

  brandsSelectAll?.addEventListener("change", () => {
    const checked = brandsSelectAll.checked;
    for (const row of brandRows) row.checked = checked;
    renderBrandsTable();
  });

  backBtn?.addEventListener("click", () => {
    if (busy) return;
    setFeedback(inputStatus, "", "");
    setStep("input");
  });

  cancelBtn?.addEventListener("click", closeDialog);
  applyBtn.addEventListener("click", () => void applyOemImport());

  reportCopyBtn?.addEventListener("click", () => {
    void copyText(lastReportText).then((ok) => {
      showToast(ok ? "Отчёт скопирован в буфер обмена" : "Не удалось скопировать отчёт");
    });
  });

  reportDoneBtn?.addEventListener("click", closeDialog);

  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });

  dialog.addEventListener("close", () => {
    closeOpenDropdown();
    activeController?.abort();
    activeController = null;
    if (appliedAny) {
      appliedAny = false;
      onApplied?.();
    }
    opener?.focus?.();
    opener = null;
  });

  return {
    open(products, trigger = document.activeElement) {
      const list = Array.isArray(products) ? products.filter((p) => p?.id) : [];
      if (list.length === 0) {
        showToast("Выделите одну или несколько строк номенклатуры в списке");
        return;
      }
      if (list.length > maxBulkOemProducts) {
        showToast(`За один раз можно обработать до ${maxBulkOemProducts} позиций (выделено ${list.length})`);
        return;
      }
      selectedProducts = list;
      opener = trigger instanceof HTMLElement ? trigger : null;
      currentFileName = "";
      currentPlan = null;
      carBrands = [];
      carBrandIndex = buildCarBrandIndex([]);
      brandRows = [];
      resolvedBrandMap = new Map();
      batchMode = false;
      appliedAny = false;
      lastReportText = "";
      fileInput.value = "";
      if (pasteTextarea) pasteTextarea.value = "";
      if (subtitle) {
        subtitle.textContent = `Выбрано позиций номенклатуры: ${list.length.toLocaleString("ru-RU")}`;
      }
      setFeedback(inputStatus, "", "");
      setFeedback(resolveStatus, "", "");
      setStep("input");
      syncApplyButton();
      if (!dialog.open) dialog.showModal();
    },
  };
}
