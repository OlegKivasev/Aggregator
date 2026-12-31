import { createCartToast } from "./cart-toast.js";
import { buildOilSpecRowBadges, emptyOilSpecs, hasAnyOilSpecs } from "./oil-specs.js?v=oil-5";
import { showDocPostingOverlay } from "./onec-ui-kit.js?v=dg-kit-31";

export const maxBulkOilSpecsItems = 100;

const OIL_FIELD_LIMITS = {
  sae: 50,
  api: 200,
  acea: 200,
  ilsac: 150,
  jaso: 150,
  oemApprovals: 1000,
  oemRecommendations: 1000,
};

const OIL_FIELDS = ["sae", "api", "acea", "ilsac", "jaso", "oemApprovals", "oemRecommendations"];

const EXAMPLE_JSON = JSON.stringify([
  {
    articles: ["2255948", "2255947"],
    label: "LUKOIL GENESIS ARMORTECH 5W-40 (4л / 1л)",
    sae: "5W-40",
    api: "SP, CF",
    acea: "A3/B3, A3/B4",
    ilsac: "",
    jaso: "",
    oemApprovals: "",
    oemRecommendations: "BMW Longlife-01, MB 229.5, VW 502.00, VW 505.00, Renault RN0700, Renault RN0710",
  },
  {
    article: "3149902",
    label: "LUKOIL GENESIS ARMORTECH JP 5W-30 (4л)",
    sae: "5W-30",
    api: "SP, SN Plus",
    acea: "",
    ilsac: "GF-6A, GF-5",
    jaso: "",
    oemApprovals: "",
    oemRecommendations: "Ford WSS-M2C929-A",
  },
], null, 2);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function compactArticleKey(value) {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-ZА-ЯЁ0-9]/g, "");
}

function cleanOilField(value, maxLen) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, ", ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

function normalizeSpecsObject(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    sae: cleanOilField(src.sae ?? src.viscosity ?? "", OIL_FIELD_LIMITS.sae),
    api: cleanOilField(src.api ?? "", OIL_FIELD_LIMITS.api),
    acea: cleanOilField(src.acea ?? "", OIL_FIELD_LIMITS.acea),
    ilsac: cleanOilField(src.ilsac ?? "", OIL_FIELD_LIMITS.ilsac),
    jaso: cleanOilField(src.jaso ?? "", OIL_FIELD_LIMITS.jaso),
    oemApprovals: cleanOilField(
      src.oemApprovals ?? src.approved ?? src.oemApproved ?? "",
      OIL_FIELD_LIMITS.oemApprovals,
    ),
    oemRecommendations: cleanOilField(
      src.oemRecommendations ?? src.meets ?? src.recommended ?? src.recommendations ?? "",
      OIL_FIELD_LIMITS.oemRecommendations,
    ),
  };
}

function stripMarkdownFences(raw) {
  const trimmed = String(raw ?? "").replace(/^\uFEFF/, "").trim();
  const fenced = /^```(?:json|tsv|csv|txt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function splitArticleList(raw) {
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => splitArticleList(entry));
  }
  return String(raw ?? "")
    .split(/[,;\s/]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseBulkOilSpecsText(rawText) {
  const text = stripMarkdownFences(rawText);
  if (!text) return { items: [], sourceCount: 0, error: "" };

  const expanded = [];
  const seenKeys = new Set();
  const pushItem = ({ article = "", productId = "", label = "", oilSpecs }) => {
    const cleanArticle = String(article ?? "").trim().slice(0, 100);
    const cleanId = String(productId ?? "").trim().toLowerCase();
    if (cleanId && !UUID_RE.test(cleanId)) {
      throw new Error(`Некорректный идентификатор товара: ${productId}`);
    }
    if (!cleanArticle && !cleanId) {
      throw new Error("В одной из строк не указан артикул (article / articles) или productId.");
    }
    const dedupeKey = cleanId ? `id:${cleanId}` : `art:${compactArticleKey(cleanArticle)}`;
    if (!dedupeKey || dedupeKey === "art:") {
      throw new Error(`Некорректный артикул: «${cleanArticle}».`);
    }
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    expanded.push({
      key: dedupeKey,
      article: cleanArticle,
      searchKey: cleanArticle ? compactArticleKey(cleanArticle) : "",
      productId: cleanId || "",
      label: String(label ?? "").trim().slice(0, 200),
      oilSpecs,
    });
  };

  if (text.startsWith("[") || text.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { items: [], sourceCount: 0, error: "Ошибка разбора JSON: проверьте кавычки, запятые и скобки." };
    }
    const rows = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === "object" && Array.isArray(parsed.items) ? parsed.items : null);
    if (!rows) {
      return { items: [], sourceCount: 0, error: "Ожидается JSON-массив [...] или объект { \"items\": [...] }." };
    }
    try {
      for (const row of rows) {
        if (!row || typeof row !== "object") {
          throw new Error("Каждый элемент JSON-массива должен быть объектом.");
        }
        const oilSpecs = normalizeSpecsObject(row.oilSpecs && typeof row.oilSpecs === "object" ? row.oilSpecs : row);
        const label = row.label ?? row.name ?? "";
        const productIds = Array.isArray(row.productIds)
          ? row.productIds
          : (row.productId ? [row.productId] : []);
        const articles = [
          ...splitArticleList(row.articles),
          ...splitArticleList(row.article),
        ];
        if (!articles.length && !productIds.length) {
          throw new Error(`Не указан артикул (article / articles) для записи${label ? ` «${label}»` : ""}.`);
        }
        for (const id of productIds) {
          pushItem({ productId: id, label, oilSpecs });
        }
        for (const article of articles) {
          pushItem({ article, label, oilSpecs });
        }
      }
    } catch (error) {
      return { items: [], sourceCount: rows.length, error: error instanceof Error ? error.message : "Некорректные данные JSON." };
    }
    if (expanded.length > maxBulkOilSpecsItems) {
      return {
        items: [],
        sourceCount: rows.length,
        error: `Слишком много позиций (${expanded.length}). За один раз можно загрузить не более ${maxBulkOilSpecsItems}.`,
      };
    }
    return { items: expanded, sourceCount: rows.length, error: "" };
  }

  // Tab-separated (Excel) or semicolon-separated rows:
  // Артикул | SAE | API | ACEA | ILSAC | JASO | Approved | Meets
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let sourceCount = 0;
  try {
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const sep = line.includes("\t") ? "\t" : ";";
      const cols = line.split(sep).map((c) => c.trim());
      if (idx === 0 && /^(?:артикул|артикулы|article|articles)$/i.test(cols[0] ?? "")) {
        continue;
      }
      if (cols.length < 2) {
        throw new Error(`Строка ${idx + 1}: используйте разделитель Tab (из Excel) или «;», либо формат JSON.`);
      }
      sourceCount += 1;
      const articles = splitArticleList(cols[0]);
      const oilSpecs = normalizeSpecsObject({
        sae: cols[1] ?? "",
        api: cols[2] ?? "",
        acea: cols[3] ?? "",
        ilsac: cols[4] ?? "",
        jaso: cols[5] ?? "",
        oemApprovals: cols[6] ?? "",
        oemRecommendations: cols[7] ?? "",
      });
      for (const article of articles) {
        pushItem({ article, oilSpecs });
      }
    }
  } catch (error) {
    return { items: [], sourceCount, error: error instanceof Error ? error.message : "Не удалось разобрать таблицу." };
  }

  if (expanded.length > maxBulkOilSpecsItems) {
    return {
      items: [],
      sourceCount,
      error: `Слишком много позиций (${expanded.length}). За один раз можно загрузить не более ${maxBulkOilSpecsItems}.`,
    };
  }
  return { items: expanded, sourceCount, error: "" };
}

export function mergeOilSpecsPreview(currentSpecs, incomingSpecs, onlyEmpty) {
  const cur = { ...emptyOilSpecs(), ...(currentSpecs ?? {}) };
  const inc = { ...emptyOilSpecs(), ...(incomingSpecs ?? {}) };
  if (!onlyEmpty) return inc;
  const merged = {};
  for (const field of OIL_FIELDS) {
    merged[field] = String(cur[field] ?? "").trim() ? String(cur[field]).trim() : String(inc[field] ?? "").trim();
  }
  return merged;
}

export function oilSpecsEqual(a, b) {
  const left = { ...emptyOilSpecs(), ...(a ?? {}) };
  const right = { ...emptyOilSpecs(), ...(b ?? {}) };
  return OIL_FIELDS.every((field) => String(left[field] ?? "").trim() === String(right[field] ?? "").trim());
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createNomenclatureOilImportDialog({ onApplied } = {}) {
  const dialog = document.getElementById("nomenclature-oil-import-dialog");
  const closeButton = document.getElementById("nomenclature-oil-import-close");
  const inputStep = document.getElementById("nomenclature-oil-import-input-step");
  const previewStep = document.getElementById("nomenclature-oil-import-preview-step");
  const textarea = document.getElementById("nomenclature-oil-import-text");
  const exampleButton = document.getElementById("nomenclature-oil-import-example");
  const clearButton = document.getElementById("nomenclature-oil-import-clear");
  const parseStatus = document.getElementById("nomenclature-oil-import-parse-status");
  const previewButton = document.getElementById("nomenclature-oil-import-preview");
  const onlyEmptyCheckbox = document.getElementById("nomenclature-oil-import-only-empty");
  const summaryBar = document.getElementById("nomenclature-oil-import-summary");
  const previewList = document.getElementById("nomenclature-oil-import-list");
  const previewStatus = document.getElementById("nomenclature-oil-import-status");
  const backButton = document.getElementById("nomenclature-oil-import-back");
  const applyButton = document.getElementById("nomenclature-oil-import-apply");
  const showToast = createCartToast(document.body);

  if (!dialog || !textarea || !previewButton || !previewList || !applyButton) {
    return { open() {} };
  }

  let opener = null;
  let busy = false;
  let activeController = null;
  let parsedItems = [];
  let previewRows = [];
  let appliedAny = false;

  const setBusy = (nextBusy) => {
    busy = nextBusy;
    if (closeButton) closeButton.disabled = nextBusy;
    textarea.disabled = nextBusy;
    if (exampleButton) exampleButton.disabled = nextBusy;
    if (clearButton) clearButton.disabled = nextBusy;
    if (onlyEmptyCheckbox) onlyEmptyCheckbox.disabled = nextBusy;
    if (backButton) backButton.disabled = nextBusy;
    if (previewStep && !previewStep.hidden) {
      renderPreview();
    }
    syncParseUi();
    syncApplyButton();
  };

  const syncParseUi = () => {
    const res = parseBulkOilSpecsText(textarea.value);
    parsedItems = res.items;
    if (res.error) {
      parseStatus.textContent = res.error;
      parseStatus.classList.add("is-error");
    } else if (!res.items.length) {
      parseStatus.textContent = "Вставьте JSON или строки из таблицы (до 100 артикулов за один раз).";
      parseStatus.classList.remove("is-error");
    } else {
      const detail = res.sourceCount && res.sourceCount !== res.items.length
        ? ` (из ${res.sourceCount} записей)`
        : "";
      parseStatus.textContent = `Распознано позиций: ${res.items.length}${detail}.`;
      parseStatus.classList.remove("is-error");
    }
    previewButton.disabled = busy || !res.items.length || Boolean(res.error);
  };

  const getSelectedMatch = (row) => {
    if (!row.matches.length) return null;
    if (row.selectedMatchId) {
      return row.matches.find((m) => m.id === row.selectedMatchId) ?? null;
    }
    return row.matches.length === 1 ? row.matches[0] : null;
  };

  const syncApplyButton = () => {
    const onlyEmpty = Boolean(onlyEmptyCheckbox?.checked);
    let readyCount = 0;
    let unchangedCount = 0;
    let ambiguousCount = 0;
    let notFoundCount = 0;
    for (const row of previewRows) {
      if (!row.matches.length) {
        notFoundCount += 1;
        continue;
      }
      const match = getSelectedMatch(row);
      if (!match) {
        ambiguousCount += 1;
        continue;
      }
      const effective = mergeOilSpecsPreview(match.oilSpecs, row.oilSpecs, onlyEmpty);
      const changed = !oilSpecsEqual(match.oilSpecs, effective);
      if (row.checked && changed) readyCount += 1;
      else if (!changed) unchangedCount += 1;
    }
    if (summaryBar) {
      summaryBar.replaceChildren();
      const pills = [
        [`К записи: ${readyCount}`, readyCount > 0 ? "is-ready" : ""],
        ...(unchangedCount ? [[`Без изменений: ${unchangedCount}`, "is-muted"]] : []),
        ...(ambiguousCount ? [[`Выберите карточку: ${ambiguousCount}`, "is-warn"]] : []),
        ...(notFoundCount ? [[`Не найдено в 1С: ${notFoundCount}`, "is-error"]] : []),
      ];
      for (const [text, cls] of pills) {
        summaryBar.append(el("span", text, `oil-import-kpi ${cls}`.trim()));
      }
    }
    applyButton.disabled = busy || readyCount === 0;
    applyButton.textContent = readyCount > 0 ? `Записать в 1С (${readyCount})` : "Записать в 1С";
  };

  const renderPreview = () => {
    const onlyEmpty = Boolean(onlyEmptyCheckbox?.checked);
    previewList.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (let idx = 0; idx < previewRows.length; idx += 1) {
      const row = previewRows[idx];
      const match = getSelectedMatch(row);
      const card = el("div", undefined, "oil-import-row");

      if (!row.matches.length) {
        card.classList.add("is-missing");
        const head = el("div", undefined, "oil-import-row__head");
        head.append(
          el("span", row.article || row.productId, "oil-import-row__article"),
          el("span", "Не найден в 1С", "oil-import-state oil-import-state--error"),
        );
        card.append(head);
        if (row.label) {
          card.append(el("p", row.label, "oil-import-row__sub"));
        }
        const badges = buildOilSpecRowBadges(row.oilSpecs);
        if (badges) card.append(badges);
        fragment.append(card);
        continue;
      }

      const effective = match ? mergeOilSpecsPreview(match.oilSpecs, row.oilSpecs, onlyEmpty) : row.oilSpecs;
      const changed = match ? !oilSpecsEqual(match.oilSpecs, effective) : true;
      const hadExisting = match ? hasAnyOilSpecs(match.oilSpecs) : false;

      if (!changed) card.classList.add("is-unchanged");
      else if (!match) card.classList.add("is-ambiguous");

      const head = el("div", undefined, "oil-import-row__head");
      const checkWrap = el("label", undefined, "oil-import-row__check");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(row.checked && match && changed);
      checkbox.disabled = busy || !match || !changed;
      checkbox.addEventListener("change", () => {
        row.checked = checkbox.checked;
        syncApplyButton();
      });
      checkWrap.append(
        checkbox,
        el("span", row.article || match?.article || "", "oil-import-row__article"),
      );
      head.append(checkWrap);

      if (!match) {
        head.append(el("span", `Найдено карточек: ${row.matches.length}`, "oil-import-state oil-import-state--warn"));
      } else if (!changed) {
        head.append(el("span", "Без изменений", "oil-import-state oil-import-state--muted"));
      } else if (hadExisting) {
        head.append(el("span", onlyEmpty ? "Дополнить пустые" : "Обновить допуски", "oil-import-state oil-import-state--update"));
      } else {
        head.append(el("span", "Заполнить", "oil-import-state oil-import-state--ready"));
      }
      card.append(head);

      if (row.matches.length === 1) {
        const meta = el("div", undefined, "oil-import-row__product");
        meta.append(el("strong", match.name, "oil-import-row__name"));
        const metaLine = el("div", undefined, "oil-import-row__meta");
        if (match.brand) metaLine.append(el("span", match.brand));
        if (match.category) {
          const catBadge = el("span", match.category, match.isOilCategory ? "oil-import-cat" : "oil-import-cat is-warn");
          if (!match.isOilCategory) catBadge.title = "Категория карточки не «Масло» — допуски запишутся, но лучше перевести карточку в категорию «Масло»";
          metaLine.append(catBadge);
        } else {
          const catBadge = el("span", "Без категории", "oil-import-cat is-warn");
          metaLine.append(catBadge);
        }
        meta.append(metaLine);
        card.append(meta);
      } else {
        const picker = el("div", undefined, "oil-import-picker");
        picker.append(el("p", "Выберите нужную карточку 1С для этого артикула:", "oil-import-picker__hint"));
        for (const candidate of row.matches) {
          const opt = el("label", undefined, "oil-import-picker__option");
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = `oil-import-pick-${idx}`;
          radio.checked = row.selectedMatchId === candidate.id;
          radio.disabled = busy;
          radio.addEventListener("change", () => {
            row.selectedMatchId = candidate.id;
            const nextEff = mergeOilSpecsPreview(candidate.oilSpecs, row.oilSpecs, onlyEmpty);
            row.checked = !oilSpecsEqual(candidate.oilSpecs, nextEff);
            renderPreview();
            syncApplyButton();
          });
          const labelSpan = el("span", `${candidate.name}${candidate.brand ? ` · ${candidate.brand}` : ""}${candidate.category ? ` (${candidate.category})` : ""}`);
          opt.append(radio, labelSpan);
          picker.append(opt);
        }
        card.append(picker);
      }

      const badges = buildOilSpecRowBadges(effective);
      if (badges) card.append(badges);

      if (match && hadExisting && changed) {
        const prevParts = [];
        if (match.oilSpecs.sae) prevParts.push(match.oilSpecs.sae);
        if (match.oilSpecs.api) prevParts.push(`API ${match.oilSpecs.api}`);
        if (match.oilSpecs.acea) prevParts.push(`ACEA ${match.oilSpecs.acea}`);
        if (match.oilSpecs.ilsac) prevParts.push(`ILSAC ${match.oilSpecs.ilsac}`);
        if (match.oilSpecs.jaso) prevParts.push(`JASO ${match.oilSpecs.jaso}`);
        if (match.oilSpecs.oemApprovals) prevParts.push(`Approved: ${match.oilSpecs.oemApprovals}`);
        if (match.oilSpecs.oemRecommendations) prevParts.push(`Meets: ${match.oilSpecs.oemRecommendations}`);
        card.append(el("p", `Сейчас в 1С: ${prevParts.join(" · ")}`, "oil-import-row__prev"));
      }

      fragment.append(card);
    }

    previewList.append(fragment);
  };

  const showStep = (step) => {
    if (inputStep) inputStep.hidden = step !== "input";
    if (previewStep) previewStep.hidden = step !== "preview";
  };

  const closeDialog = () => {
    if (busy) return;
    activeController?.abort();
    if (dialog.open) dialog.close();
    const shouldRefresh = appliedAny;
    appliedAny = false;
    if (shouldRefresh) onApplied?.();
    if (opener && opener.isConnected) opener.focus();
  };

  textarea.addEventListener("input", syncParseUi);
  exampleButton?.addEventListener("click", () => {
    textarea.value = EXAMPLE_JSON;
    syncParseUi();
    textarea.focus();
  });
  clearButton?.addEventListener("click", () => {
    textarea.value = "";
    syncParseUi();
    textarea.focus();
  });
  onlyEmptyCheckbox?.addEventListener("change", () => {
    const onlyEmpty = Boolean(onlyEmptyCheckbox.checked);
    for (const row of previewRows) {
      const match = getSelectedMatch(row);
      if (!match) continue;
      const effective = mergeOilSpecsPreview(match.oilSpecs, row.oilSpecs, onlyEmpty);
      row.checked = !oilSpecsEqual(match.oilSpecs, effective);
    }
    renderPreview();
    syncApplyButton();
  });

  backButton?.addEventListener("click", () => {
    if (busy) return;
    if (previewStatus) previewStatus.textContent = "";
    showStep("input");
    textarea.focus();
  });
  closeButton?.addEventListener("click", closeDialog);
  dialog.addEventListener("cancel", (event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    closeDialog();
  });

  previewButton.addEventListener("click", async () => {
    if (busy || !parsedItems.length) return;
    activeController?.abort();
    const ctrl = new AbortController();
    activeController = ctrl;
    setBusy(true);
    parseStatus.textContent = `Проверяем ${parsedItems.length} позиций в 1С…`;
    parseStatus.classList.remove("is-error");
    try {
      const articles = parsedItems.filter((item) => item.article).map((item) => item.article);
      const productIds = parsedItems.filter((item) => item.productId).map((item) => item.productId);
      const response = await fetch("/api/nomenclature/oil-specs/bulk-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ articles, productIds }),
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(40_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось проверить артикулы в 1С.");
      }

      const matches = Array.isArray(payload.matches) ? payload.matches : [];
      const byId = new Map();
      const bySearchKey = new Map();
      for (const m of matches) {
        byId.set(String(m.id).toLowerCase(), m);
        const key = compactArticleKey(m.searchKey || m.article);
        if (key) {
          const list = bySearchKey.get(key) ?? [];
          list.push(m);
          bySearchKey.set(key, list);
        }
      }

      const onlyEmpty = Boolean(onlyEmptyCheckbox?.checked);
      previewRows = parsedItems.map((item) => {
        let found = [];
        if (item.productId) {
          const direct = byId.get(item.productId);
          if (direct) found = [direct];
        } else if (item.searchKey) {
          found = bySearchKey.get(item.searchKey) ?? [];
        }
        const foundSorted = [...found].sort((a, b) => Number(Boolean(b.isOilCategory)) - Number(Boolean(a.isOilCategory)));
        const single = foundSorted.length === 1 ? foundSorted[0] : null;
        const effective = single ? mergeOilSpecsPreview(single.oilSpecs, item.oilSpecs, onlyEmpty) : item.oilSpecs;
        const changed = single ? !oilSpecsEqual(single.oilSpecs, effective) : false;
        return {
          ...item,
          matches: foundSorted,
          selectedMatchId: single ? single.id : "",
          checked: Boolean(single && changed),
        };
      });

      if (previewStatus) {
        previewStatus.textContent = "";
        previewStatus.classList.remove("is-error");
      }
      showStep("preview");
      renderPreview();
      syncApplyButton();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      parseStatus.textContent = error instanceof Error ? error.message : "Не удалось проверить артикулы в 1С.";
      parseStatus.classList.add("is-error");
    } finally {
      if (activeController === ctrl) activeController = null;
      setBusy(false);
    }
  });

  applyButton.addEventListener("click", async () => {
    if (busy) return;
    const onlyEmpty = Boolean(onlyEmptyCheckbox?.checked);
    const toApply = [];
    const seenIds = new Set();
    for (const row of previewRows) {
      if (!row.checked) continue;
      const match = getSelectedMatch(row);
      if (!match || seenIds.has(match.id)) continue;
      const effective = mergeOilSpecsPreview(match.oilSpecs, row.oilSpecs, onlyEmpty);
      if (oilSpecsEqual(match.oilSpecs, effective)) continue;
      seenIds.add(match.id);
      toApply.push({
        productId: match.id,
        oilSpecs: row.oilSpecs,
        ...(onlyEmpty ? { onlyEmpty: true } : {}),
      });
    }
    if (!toApply.length) return;

    activeController?.abort();
    const ctrl = new AbortController();
    activeController = ctrl;
    setBusy(true);
    if (previewStatus) {
      previewStatus.textContent = `Записываем допуски в 1С (${toApply.length})…`;
      previewStatus.classList.remove("is-error");
    }
    const postingOverlay = showDocPostingOverlay(dialog, {
      title: "Сохранение допусков масел",
      subtitle: `Запись допусков (${toApply.length}) в 1С…`,
    });
    try {
      const response = await fetch("/api/nomenclature/oil-specs/bulk-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: toApply }),
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(70_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось записать допуски масла в 1С.");
      }

      const updated = Number(payload.updatedCount ?? 0);
      const unchanged = Number(payload.unchangedCount ?? 0);
      const failed = Number(payload.failedCount ?? 0);
      const errors = Array.isArray(payload.errors) ? payload.errors : [];
      if (updated > 0) appliedAny = true;

      // Update local preview snapshot so applied rows turn "Без изменений"
      const failedSet = new Set(errors.map((e) => String(e.productId).toLowerCase()));
      for (const row of previewRows) {
        if (!row.checked) continue;
        const match = getSelectedMatch(row);
        if (!match || failedSet.has(match.id.toLowerCase())) continue;
        match.oilSpecs = mergeOilSpecsPreview(match.oilSpecs, row.oilSpecs, onlyEmpty);
        row.checked = false;
      }
      renderPreview();
      syncApplyButton();

      const parts = [`Обновлено карточек: ${updated}`];
      if (unchanged > 0) parts.push(`без изменений: ${unchanged}`);
      if (failed > 0) parts.push(`ошибок: ${failed}`);
      const summaryText = parts.join(", ") + ".";

      if (previewStatus) {
        previewStatus.textContent = errors.length
          ? `${summaryText} ${errors.map((e) => `${e.name || e.productId}: ${e.error}`).join(" | ")}`
          : summaryText;
        previewStatus.classList.toggle("is-error", failed > 0);
      }
      showToast(summaryText);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      if (previewStatus) {
        previewStatus.textContent = error instanceof Error ? error.message : "Не удалось записать допуски масла в 1С.";
        previewStatus.classList.add("is-error");
      }
    } finally {
      postingOverlay.close();
      if (activeController === ctrl) activeController = null;
      setBusy(false);
    }
  });

  return {
    open(trigger = null) {
      opener = trigger ?? document.activeElement;
      appliedAny = false;
      previewRows = [];
      if (previewStatus) {
        previewStatus.textContent = "";
        previewStatus.classList.remove("is-error");
      }
      showStep("input");
      syncParseUi();
      if (!dialog.open) dialog.showModal();
      textarea.focus();
    },
  };
}
