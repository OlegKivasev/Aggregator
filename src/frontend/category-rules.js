import { createSearchableCombobox } from "./onec-ui-kit.js?v=dg-kit-29";

export function normalizeCategoryText(text) {
  const raw = String(text ?? "").toLowerCase().replace(/ё/g, "е");
  const cleaned = raw.replace(/[^0-9a-zа-я]+/g, " ").trim().replace(/\s+/g, " ");
  return cleaned ? ` ${cleaned} ` : " ";
}

function matchesTriggers(normName, triggersText) {
  if (!triggersText) return false;
  const phrases = String(triggersText).split(",");
  for (const rawPhrase of phrases) {
    const phrase = rawPhrase.trim();
    if (!phrase) continue;
    if (phrase.includes("+")) {
      const parts = phrase.split("+").map((p) => normalizeCategoryText(p).trim()).filter(Boolean);
      if (parts.length > 0 && parts.every((part) => normName.includes(` ${part}`))) {
        return true;
      }
    } else {
      const normPhrase = normalizeCategoryText(phrase).trim();
      if (normPhrase && normName.includes(` ${normPhrase}`)) {
        return true;
      }
    }
  }
  return false;
}

export function matchCategoryByName(name, rules) {
  if (!Array.isArray(rules) || !rules.length) return null;
  const normName = normalizeCategoryText(name);
  if (normName === " ") return null;
  for (const rule of rules) {
    if (!rule || rule.active === false || !rule.categoryId || !rule.triggers) continue;
    if (matchesTriggers(normName, rule.triggers)) {
      return rule;
    }
  }
  return null;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function renderCategoryRulesEditor({
  container,
  categories,
  rules,
  initialTestName = "",
  read,
  getSignal,
  onSaved,
  onClose,
}) {
  container.replaceChildren();
  const working = (Array.isArray(rules) ? rules : []).map((r) => ({
    categoryId: r.categoryId || "",
    categoryName: r.categoryName || "",
    triggers: r.triggers || "",
    active: r.active !== false,
  }));
  const categoryList = Array.isArray(categories) ? categories : [];
  const categoryMap = new Map(categoryList.map((c) => [c.id, c.name]));
  const baseCategoryOptions = categoryList.map((c) => ({ id: c.id, name: c.name }));
  let activeCombos = [];
  const destroyCombos = () => {
    for (const combo of activeCombos) combo.destroy();
    activeCombos = [];
  };

  const wrap = el("div", undefined, "category-rules-editor");
  const hint = el(
    "p",
    "Укажите триггеры через запятую. Для одновременного наличия нескольких слов используйте «+» (например: фильтр+маслян). Правила проверяются сверху вниз; категория выбирается из списка 1С.",
    "product-card-muted category-rules-hint",
  );

  const toolbar = el("div", undefined, "category-rules-toolbar");
  const searchInput = el("input", undefined, "category-rules-search");
  searchInput.type = "search";
  searchInput.placeholder = "Фильтр по категории или триггеру…";
  searchInput.setAttribute("aria-label", "Фильтр правил категорий");

  const addBtn = el("button", "+ Добавить правило", "product-card-action");
  addBtn.type = "button";
  const resetBtn = el("button", "Заготовки по складу", "product-card-action");
  resetBtn.type = "button";
  toolbar.append(searchInput, addBtn, resetBtn);

  const testBox = el("div", undefined, "category-rules-test");
  const testInput = el("input", undefined, "category-rules-test-input");
  testInput.type = "text";
  testInput.value = initialTestName || "";
  testInput.placeholder = "Проверить срабатывание на наименовании…";
  testInput.setAttribute("aria-label", "Проверить наименование");
  const testResult = el("span", "", "category-rules-test-result");
  testBox.append(testInput, testResult);

  const listWrap = el("div", undefined, "category-rules-list");

  const feedback = el("p", "", "product-card-muted");
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  feedback.hidden = true;

  const actions = el("div", undefined, "product-card-edit-actions");
  const cancelBtn = el("button", "Назад", "product-card-action");
  cancelBtn.type = "button";
  const saveBtn = el("button", "Сохранить правила", "product-card-action product-card-picker-add");
  saveBtn.type = "button";
  actions.append(cancelBtn, saveBtn);

  wrap.append(hint, toolbar, testBox, listWrap, feedback, actions);
  container.append(wrap);

  let busy = false;

  const showStatus = (message, isError = false) => {
    feedback.textContent = message;
    feedback.className = isError ? "product-card-error" : "product-card-muted";
    feedback.setAttribute("role", isError ? "alert" : "status");
    feedback.hidden = !message;
  };

  const updateTest = () => {
    const q = testInput.value.trim();
    if (!q) {
      testResult.textContent = "";
      return;
    }
    const matched = matchCategoryByName(q, working);
    if (matched) {
      const catName = categoryMap.get(matched.categoryId) || matched.categoryName || "—";
      testResult.textContent = `→ ${catName}`;
      testResult.className = "category-rules-test-result is-matched";
    } else {
      testResult.textContent = "→ не определена";
      testResult.className = "category-rules-test-result";
    }
  };

  const paintList = () => {
    destroyCombos();
    const q = searchInput.value.trim().toLowerCase();
    listWrap.replaceChildren();
    const frag = document.createDocumentFragment();
    let shown = 0;

    working.forEach((rule, index) => {
      const catName = categoryMap.get(rule.categoryId) || rule.categoryName || "";
      if (q && !catName.toLowerCase().includes(q) && !rule.triggers.toLowerCase().includes(q)) {
        return;
      }
      shown += 1;
      const row = el("div", undefined, "category-rule-row");

      const activeCheck = el("input", undefined, "category-rule-active");
      activeCheck.type = "checkbox";
      activeCheck.checked = rule.active;
      activeCheck.title = "Активно";
      activeCheck.setAttribute("aria-label", "Правило активно");
      activeCheck.addEventListener("change", () => {
        rule.active = activeCheck.checked;
        updateTest();
      });

      const rowOptions = (rule.categoryId && !categoryMap.has(rule.categoryId) && rule.categoryName)
        ? [...baseCategoryOptions, { id: rule.categoryId, name: rule.categoryName }]
        : baseCategoryOptions;
      const catCombo = createSearchableCombobox({
        placeholder: "Начните ввод категории…",
        ariaLabel: "Категория правила",
        emptyText: "Категории не найдены",
        emptyOptionLabel: "Без категории",
        initialValue: rule.categoryId,
        initialLabel: catName,
        options: rowOptions,
        allowClear: true,
        className: "category-rule-category",
        onSelect: (id, name) => {
          rule.categoryId = id || "";
          rule.categoryName = id ? (categoryMap.get(id) || name || "") : "";
          updateTest();
        },
      });
      activeCombos.push(catCombo);

      const trigInput = el("input", undefined, "category-rule-triggers");
      trigInput.type = "text";
      trigInput.maxLength = 1000;
      trigInput.value = rule.triggers;
      trigInput.placeholder = "Ключевые слова через запятую…";
      trigInput.setAttribute("aria-label", "Триггеры правила");
      trigInput.addEventListener("input", () => {
        rule.triggers = trigInput.value;
        updateTest();
      });

      const rowBtns = el("div", undefined, "category-rule-actions");
      const upBtn = el("button", "↑", "product-card-action category-rule-move");
      upBtn.type = "button";
      upBtn.title = "Выше по приоритету";
      upBtn.disabled = index === 0;
      upBtn.addEventListener("click", () => {
        if (index <= 0) return;
        const [moved] = working.splice(index, 1);
        working.splice(index - 1, 0, moved);
        paintList();
        updateTest();
      });

      const downBtn = el("button", "↓", "product-card-action category-rule-move");
      downBtn.type = "button";
      downBtn.title = "Ниже по приоритету";
      downBtn.disabled = index === working.length - 1;
      downBtn.addEventListener("click", () => {
        if (index >= working.length - 1) return;
        const [moved] = working.splice(index, 1);
        working.splice(index + 1, 0, moved);
        paintList();
        updateTest();
      });

      const delBtn = el("button", "×", "product-card-action category-rule-delete");
      delBtn.type = "button";
      delBtn.title = "Удалить правило";
      delBtn.setAttribute("aria-label", "Удалить правило");
      delBtn.addEventListener("click", () => {
        working.splice(index, 1);
        paintList();
        updateTest();
      });

      rowBtns.append(upBtn, downBtn, delBtn);
      row.append(activeCheck, catCombo.el, trigInput, rowBtns);
      frag.append(row);
    });

    if (shown === 0) {
      listWrap.append(el("p", working.length ? "Нет правил по фильтру." : "Правила не заданы. Добавьте правило или загрузите заготовки по складу.", "product-card-muted"));
    } else {
      listWrap.append(frag);
    }
  };

  addBtn.addEventListener("click", () => {
    working.unshift({ categoryId: "", categoryName: "", triggers: "", active: true });
    searchInput.value = "";
    paintList();
    const firstInput = listWrap.querySelector(".category-rule-category input");
    firstInput?.focus();
  });

  searchInput.addEventListener("input", paintList);
  testInput.addEventListener("input", updateTest);

  resetBtn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    resetBtn.disabled = true;
    saveBtn.disabled = true;
    showStatus("Загружаем заготовки правил по складу из 1С…");
    try {
      const payload = await read("/api/nomenclature/category-rules/reset", getSignal(), {
        method: "POST",
      });
      const loaded = Array.isArray(payload?.rules) ? payload.rules : [];
      working.splice(0, working.length, ...loaded.map((r) => ({
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        triggers: r.triggers,
        active: r.active !== false,
      })));
      paintList();
      updateTest();
      document.dispatchEvent(new CustomEvent("aggregator-category-rules-changed", { detail: { rules: loaded } }));
      onSaved?.(loaded);
      const missing = Number(payload?.missingCount || 0);
      showStatus(missing > 0
        ? `Загружено заготовок: ${loaded.length}. Пропущено (не найдены категории): ${missing}.`
        : `Загружено заготовок: ${loaded.length}.`);
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Не удалось загрузить заготовки.", true);
    } finally {
      busy = false;
      resetBtn.disabled = false;
      saveBtn.disabled = false;
    }
  });

  saveBtn.addEventListener("click", async () => {
    if (busy) return;
    const cleaned = [];
    for (let i = 0; i < working.length; i += 1) {
      const row = working[i];
      const triggers = row.triggers.trim();
      if (!row.categoryId && !triggers) continue;
      if (!row.categoryId) {
        showStatus(`В правиле №${i + 1} выберите категорию из списка.`, true);
        return;
      }
      if (!triggers) {
        showStatus(`В правиле №${i + 1} укажите хотя бы один триггер.`, true);
        return;
      }
      cleaned.push({ categoryId: row.categoryId, triggers, active: Boolean(row.active) });
    }
    busy = true;
    saveBtn.disabled = true;
    resetBtn.disabled = true;
    showStatus("Сохраняем правила в 1С…");
    try {
      const payload = await read("/api/nomenclature/category-rules", getSignal(), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: cleaned }),
      });
      const saved = Array.isArray(payload?.rules) ? payload.rules : [];
      document.dispatchEvent(new CustomEvent("aggregator-category-rules-changed", { detail: { rules: saved } }));
      onSaved?.(saved);
      destroyCombos();
      onClose?.();
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Не удалось сохранить правила.", true);
    } finally {
      busy = false;
      saveBtn.disabled = false;
      resetBtn.disabled = false;
    }
  });

  cancelBtn.addEventListener("click", () => {
    destroyCombos();
    onClose?.();
  });

  paintList();
  updateTest();
}
