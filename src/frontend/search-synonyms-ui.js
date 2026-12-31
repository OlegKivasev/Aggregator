import {
  ICONS,
  attachPcListKeyboardNav,
  createMoreMenuButton,
  createToolbarSearch,
  dgConfirmDialog,
  showDocPostingOverlay,
  svgIcon,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

export function splitSynonymTokens(rawText) {
  return String(rawText ?? "")
    .split(/[,;\n\r]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function mergeUniqueSynonyms(existingList, incomingTokens, maxCount = 200) {
  const result = [];
  const seen = new Set();
  for (const raw of [...(existingList ?? []), ...(incomingTokens ?? [])]) {
    const clean = String(raw ?? "").trim().slice(0, 150);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("ru-RU");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= maxCount) break;
  }
  return result;
}

export function filterSynonymGroups(groups, query) {
  const q = String(query ?? "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  if (!q) return [...(groups ?? [])];
  return (groups ?? []).filter((group) => {
    const name = String(group?.name ?? "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
    if (name.includes(q)) return true;
    return Array.isArray(group?.synonyms) && group.synonyms.some((syn) =>
      String(syn ?? "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е").includes(q),
    );
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_GROUPS = 1000;
const MAX_SYNONYMS_PER_GROUP = 200;

function normalizeMatchKey(text) {
  return String(text ?? "")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/\s+/g, " ");
}

function stripMdInline(value) {
  let s = String(value ?? "").trim();
  while (
    (s.startsWith("**") && s.endsWith("**") && s.length > 4)
    || (s.startsWith("__") && s.endsWith("__") && s.length > 4)
    || (s.startsWith("`") && s.endsWith("`") && s.length > 2)
  ) {
    if (s.startsWith("`")) s = s.slice(1, -1).trim();
    else s = s.slice(2, -2).trim();
  }
  return s;
}

function escapeMdCell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replace(/[\r\n]+/g, " ").trim();
}

function splitMdTableRow(line) {
  const trimmed = line.trim();
  let inner = trimmed;
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|") && !inner.endsWith("\\|")) inner = inner.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "\\" && inner[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isMdSeparatorRow(cells) {
  return cells.length >= 2 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, "")));
}

function isMdHeaderRow(cells) {
  const first = stripMdInline(cells[0] ?? "").toLocaleLowerCase("ru-RU");
  const second = stripMdInline(cells[1] ?? "").toLocaleLowerCase("ru-RU");
  const firstIsHeader = first.includes("группа") || first.includes("основное слово") || first === "group" || first === "name";
  const secondIsHeader = second.includes("синоним") || second === "synonyms";
  return firstIsHeader && secondIsHeader;
}

export function formatSynonymsMarkdown(groups) {
  const sorted = sortSynonymGroups(groups ?? []);
  const lines = [
    "# Синонимы поиска",
    "",
    "> Редактируйте строки таблицы и загрузите файл обратно через «Импорт MD».",
    "> - **Добавить группу:** допишите новую строку с пустой колонкой ID (или таблицу без колонки ID).",
    "> - **Изменить / переименовать группу:** отредактируйте название или синонимы, сохранив ID.",
    "> - **Удалить группу:** удалите строку и включите «Удалять отсутствующие в MD» при импорте.",
    "",
    "| Группа | Синонимы | ID |",
    "| --- | --- | --- |",
  ];
  for (const group of sorted) {
    const name = escapeMdCell(group?.name ?? "");
    const syns = Array.isArray(group?.synonyms) ? group.synonyms.map((s) => escapeMdCell(s)).filter(Boolean).join(", ") : "";
    const id = group?.id ? `\`${group.id}\`` : "";
    lines.push(`| ${name} | ${syns} | ${id} |`);
  }
  lines.push("");
  return lines.join("\n");
}

export function parseSynonymsMarkdown(rawText) {
  const text = String(rawText ?? "").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  const entries = [];
  const errors = [];
  const seenIds = new Map();
  const seenNames = new Map();
  let inCodeFence = false;

  const pushEntry = ({ rawId, rawName, rawSynonyms, lineNum }) => {
    const name = stripMdInline(rawName).trim();
    if (!name) {
      errors.push(`Строка ${lineNum}: не указано основное слово (наименование группы).`);
      return;
    }
    if (name.length > 100) {
      errors.push(`Строка ${lineNum}: наименование «${name.slice(0, 30)}…» длиннее 100 символов.`);
      return;
    }

    let id = "";
    const cleanId = stripMdInline(rawId ?? "").trim();
    if (cleanId && cleanId !== "—" && cleanId !== "-") {
      if (!UUID_RE.test(cleanId)) {
        errors.push(`Строка ${lineNum} («${name}»): некорректный ID «${cleanId}». Оставьте поле ID пустым для новой группы.`);
        return;
      }
      id = cleanId.toLowerCase();
      if (seenIds.has(id)) {
        errors.push(`Строка ${lineNum} («${name}»): дублируется ID из строки ${seenIds.get(id)}.`);
        return;
      }
      seenIds.set(id, lineNum);
    }

    const nameKey = normalizeMatchKey(name);
    if (seenNames.has(nameKey)) {
      errors.push(`Строка ${lineNum}: группа «${name}» дублирует строку ${seenNames.get(nameKey)}.`);
      return;
    }
    seenNames.set(nameKey, lineNum);

    const rawTokens = splitSynonymTokens(rawSynonyms).map((t) => stripMdInline(t).trim()).filter(Boolean);
    const nameLower = name.toLocaleLowerCase("ru-RU");
    const uniqueSynonyms = [];
    const seenSyn = new Set([nameLower]);
    for (const token of rawTokens) {
      if (token.length > 150) {
        errors.push(`Строка ${lineNum} («${name}»): синоним «${token.slice(0, 30)}…» длиннее 150 символов.`);
        return;
      }
      const key = token.toLocaleLowerCase("ru-RU");
      if (seenSyn.has(key)) continue;
      seenSyn.add(key);
      uniqueSynonyms.push(token);
      if (uniqueSynonyms.length > MAX_SYNONYMS_PER_GROUP) {
        errors.push(`Строка ${lineNum} («${name}»): больше ${MAX_SYNONYMS_PER_GROUP} синонимов в одной группе.`);
        return;
      }
    }

    if (uniqueSynonyms.length === 0) {
      errors.push(`Строка ${lineNum} («${name}»): добавьте хотя бы один синоним, отличный от основного слова.`);
      return;
    }

    entries.push({
      ...(id ? { id } : {}),
      name,
      synonyms: uniqueSynonyms,
      line: lineNum,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (trimmed.startsWith("#") || trimmed.startsWith(">") || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      continue;
    }

    if (trimmed.includes("|")) {
      const cells = splitMdTableRow(trimmed);
      if (cells.length < 2) continue;
      if (isMdSeparatorRow(cells) || isMdHeaderRow(cells)) continue;
      pushEntry({
        rawName: cells[0],
        rawSynonyms: cells[1],
        rawId: cells.length >= 3 ? cells[2] : "",
        lineNum,
      });
      continue;
    }

    // Optional bullet/plain format: "- Основное слово: син1, син2" or "- Основное слово -> син1, син2"
    const cleaned = trimmed.replace(/^[-*+]\s+/, "").replace(/^\d+\.\s+/, "");
    const sepMatch = cleaned.match(/^(.+?)(?:\s*(?::|->|→|↔|—)\s+)(.+)$/);
    if (sepMatch) {
      let synPart = sepMatch[2].trim();
      let rawId = "";
      const idSuffix = synPart.match(/\s+\[([0-9a-f-]{36})\]\s*$/i);
      if (idSuffix) {
        rawId = idSuffix[1];
        synPart = synPart.slice(0, idSuffix.index).trim();
      }
      pushEntry({
        rawName: sepMatch[1],
        rawSynonyms: synPart,
        rawId,
        lineNum,
      });
    }
  }

  if (entries.length > MAX_GROUPS) {
    errors.push(`В файле ${entries.length} групп — максимум ${MAX_GROUPS} за одну синхронизацию.`);
  }

  return { entries, errors };
}

export function diffSynonymGroups(existingGroups, parsedEntries, { deleteMissing = false } = {}) {
  const existing = Array.isArray(existingGroups) ? existingGroups : [];
  const entries = Array.isArray(parsedEntries) ? parsedEntries : [];
  const byId = new Map(existing.map((g) => [String(g.id).toLowerCase(), g]));
  const matchedExistingIds = new Set();
  const matchedEntryIndexes = new Map();
  const errors = [];

  // Pass 1: exact UUID match (supports renaming existing groups safely)
  entries.forEach((entry, idx) => {
    if (!entry.id) return;
    const found = byId.get(entry.id.toLowerCase());
    if (!found) {
      errors.push(`Строка ${entry.line} («${entry.name}»): группа с ID ${entry.id} не найдена в 1С. Уберите ID, чтобы создать новую.`);
      return;
    }
    matchedExistingIds.add(found.id);
    matchedEntryIndexes.set(idx, found);
  });

  // Pass 2: name match for entries without ID against unmatched existing groups
  const unmatchedByName = new Map();
  for (const group of existing) {
    if (matchedExistingIds.has(group.id)) continue;
    const key = normalizeMatchKey(group.name);
    if (!unmatchedByName.has(key)) unmatchedByName.set(key, group);
  }
  entries.forEach((entry, idx) => {
    if (entry.id || matchedEntryIndexes.has(idx)) return;
    const key = normalizeMatchKey(entry.name);
    const found = unmatchedByName.get(key);
    if (found) {
      unmatchedByName.delete(key);
      matchedExistingIds.add(found.id);
      matchedEntryIndexes.set(idx, found);
    }
  });

  const create = [];
  const update = [];
  const unchanged = [];

  entries.forEach((entry, idx) => {
    if (entry.id && !matchedEntryIndexes.has(idx)) return; // already recorded in errors
    const found = matchedEntryIndexes.get(idx);
    if (!found) {
      create.push({ name: entry.name, synonyms: entry.synonyms, line: entry.line });
      return;
    }
    const prevSyns = Array.isArray(found.synonyms) ? found.synonyms : [];
    const sameName = found.name === entry.name;
    const sameSyns = prevSyns.length === entry.synonyms.length
      && prevSyns.every((s, i) => s === entry.synonyms[i]);
    if (sameName && sameSyns) {
      unchanged.push({ id: found.id, name: found.name, synonyms: prevSyns });
    } else {
      update.push({
        id: found.id,
        previousName: found.name,
        previousSynonyms: prevSyns,
        name: entry.name,
        synonyms: entry.synonyms,
        renamed: !sameName,
        line: entry.line,
      });
    }
  });

  const remove = deleteMissing
    ? existing
      .filter((g) => !matchedExistingIds.has(g.id))
      .map((g) => ({ id: g.id, name: g.name, synonyms: Array.isArray(g.synonyms) ? g.synonyms : [] }))
    : [];

  return { create, update, remove, unchanged, errors };
}

function sortSynonymGroups(groups) {
  return [...groups].sort((a, b) =>
    String(a?.name ?? "").localeCompare(String(b?.name ?? ""), "ru-RU", { sensitivity: "base" }),
  );
}

export function mountSearchSynonymsEditor(host) {
  if (!host) return;
  const section = host.closest("#search-synonyms-settings");
  const badge = document.querySelector("#settings-badge-synonyms");

  let groups = [];
  let loaded = false;
  let loading = false;
  let saving = false;
  let searchQuery = "";
  let selectedId = "";
  let editingId = null; // null = closed, "" = new, "<uuid>" = edit existing
  let importOpen = false;
  let draftSynonyms = [];
  let loadController = null;
  let lastDiff = null;

  const shell = node("div", undefined, "dg-synonyms-shell");

  // --- Toolbar (PC UI Kit) ---
  const toolbar = node("div", undefined, "dg-toolbar dg-synonyms-toolbar");
  const toolbarLeft = node("div", undefined, "dg-toolbar__left");
  const addBtn = node("button", undefined, "dg-btn dg-btn--primary");
  addBtn.type = "button";
  addBtn.append(svgIcon(ICONS.plus, "dg-btn__icon"), node("span", "Добавить группу"));
  const exportMdBtn = node("button", undefined, "dg-btn dg-btn--outline");
  exportMdBtn.type = "button";
  exportMdBtn.title = "Выгрузить текущие синонимы в файл .md для редактирования";
  exportMdBtn.append(svgIcon(ICONS.download, "dg-btn__icon"), node("span", "Экспорт MD"));
  const importMdBtn = node("button", undefined, "dg-btn dg-btn--outline");
  importMdBtn.type = "button";
  importMdBtn.title = "Загрузить или отредактировать синонимы через Markdown (.md)";
  importMdBtn.append(svgIcon(ICONS.openDoc, "dg-btn__icon"), node("span", "Импорт MD"));
  toolbarLeft.append(addBtn, exportMdBtn, importMdBtn);

  const toolbarRight = node("div", undefined, "dg-toolbar__right");
  const searchBox = createToolbarSearch({
    id: "search-synonyms-filter",
    placeholder: "Поиск группы или синонима…",
    ariaLabel: "Поиск по синонимам",
    onInput: (val) => {
      searchQuery = val;
      renderTable();
    },
    onClear: () => {
      searchQuery = "";
      renderTable();
    },
  });
  const moreMenu = createMoreMenuButton({
    id: "search-synonyms-more",
    onRefresh: () => { void loadGroups({ force: true }); },
  });
  toolbarRight.append(searchBox.el, moreMenu);
  toolbar.append(toolbarLeft, toolbarRight);

  // --- Status Banner ---
  const banner = node("div", "", "dg-banner dg-synonyms-banner");
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  const setBanner = (text, tone = "") => {
    banner.textContent = text || "";
    banner.dataset.tone = text ? tone : "";
  };

  // --- Inline Editor Card ---
  const editorCard = node("form", undefined, "dg-synonyms-editor");
  editorCard.hidden = true;
  const editorHead = node("div", undefined, "dg-synonyms-editor__head");
  const editorTitle = node("h4", "Новая группа синонимов", "dg-synonyms-editor__title");
  const editorCloseBtn = node("button", "×", "dg-btn dg-btn--ghost dg-btn--icon-only");
  editorCloseBtn.type = "button";
  editorCloseBtn.title = "Закрыть редактор";
  editorCloseBtn.setAttribute("aria-label", "Закрыть редактор");
  editorHead.append(editorTitle, editorCloseBtn);

  const nameField = node("label", undefined, "dg-synonyms-field");
  nameField.append(node("span", "Основное слово (наименование группы)", "dg-synonyms-field__label"));
  const nameInput = node("input", undefined, "dg-input dg-synonyms-input");
  nameInput.type = "text";
  nameInput.maxLength = 100;
  nameInput.required = true;
  nameInput.placeholder = "Например: niva или Ремкомплект";
  nameField.append(nameInput);

  const synField = node("div", undefined, "dg-synonyms-field");
  synField.append(node("span", "Синонимы", "dg-synonyms-field__label"));
  const chipsHost = node("div", undefined, "dg-synonyms-chips");
  const synAddRow = node("div", undefined, "dg-synonyms-add-row");
  const synInput = node("input", undefined, "dg-input dg-synonyms-input");
  synInput.type = "text";
  synInput.maxLength = 150;
  synInput.placeholder = "Введите синоним и нажмите Enter (можно через запятую)…";
  const synAddBtn = node("button", "Добавить", "dg-btn dg-btn--ghost");
  synAddBtn.type = "button";
  synAddRow.append(synInput, synAddBtn);
  const synHint = node(
    "p",
    "Все слова в группе (наименование и синонимы) считаются равнозначными при поиске в 1С и Агрегаторе.",
    "dg-synonyms-hint",
  );
  synField.append(chipsHost, synAddRow, synHint);

  const editorActions = node("div", undefined, "dg-synonyms-editor__actions");
  const saveBtn = node("button", "Сохранить", "dg-btn dg-btn--primary");
  saveBtn.type = "submit";
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--ghost");
  cancelBtn.type = "button";
  const deleteInEditorBtn = node("button", "Удалить группу", "dg-btn dg-btn--danger dg-synonyms-editor__delete");
  deleteInEditorBtn.type = "button";
  deleteInEditorBtn.hidden = true;
  editorActions.append(saveBtn, cancelBtn, deleteInEditorBtn);

  editorCard.append(editorHead, nameField, synField, editorActions);

  // --- Markdown Import / Sync Card ---
  const importCard = node("div", undefined, "dg-synonyms-import");
  importCard.hidden = true;
  const importHead = node("div", undefined, "dg-synonyms-editor__head");
  const importTitle = node("h4", "Редактирование и синхронизация через Markdown (.md)", "dg-synonyms-editor__title");
  const importCloseBtn = node("button", "×", "dg-btn dg-btn--ghost dg-btn--icon-only");
  importCloseBtn.type = "button";
  importCloseBtn.title = "Закрыть панель MD";
  importCloseBtn.setAttribute("aria-label", "Закрыть панель MD");
  importHead.append(importTitle, importCloseBtn);

  const importTools = node("div", undefined, "dg-synonyms-import__tools");
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".md,.markdown,.txt,text/markdown,text/plain";
  fileInput.hidden = true;
  const pickFileBtn = node("button", undefined, "dg-btn dg-btn--outline");
  pickFileBtn.type = "button";
  pickFileBtn.append(svgIcon(ICONS.openDoc, "dg-btn__icon"), node("span", "Выбрать файл .md"));
  const fillCurrentBtn = node("button", "Подставить текущие из 1С", "dg-btn dg-btn--ghost");
  fillCurrentBtn.type = "button";
  const copyMdBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  copyMdBtn.type = "button";
  copyMdBtn.append(svgIcon(ICONS.copy, "dg-btn__icon"), node("span", "Копировать MD"));
  importTools.append(fileInput, pickFileBtn, fillCurrentBtn, copyMdBtn);

  const importTextarea = node("textarea", undefined, "dg-input dg-synonyms-import__textarea");
  importTextarea.rows = 10;
  importTextarea.spellcheck = false;
  importTextarea.placeholder = "| Группа | Синонимы | ID |\n| --- | --- | --- |\n| Амортизатор | стойка, стойка амортизационная, аморт | |";

  const deleteMissingLabel = node("label", undefined, "dg-synonyms-import__check");
  const deleteMissingCheckbox = document.createElement("input");
  deleteMissingCheckbox.type = "checkbox";
  deleteMissingLabel.append(
    deleteMissingCheckbox,
    node("span", "Удалять группы из 1С, которых нет в этом MD (полная синхронизация)"),
  );

  const importSummary = node("div", undefined, "dg-synonyms-import__summary");
  const importPreview = node("div", undefined, "dg-synonyms-import__preview");

  const importActions = node("div", undefined, "dg-synonyms-editor__actions");
  const applyImportBtn = node("button", "Применить в 1С", "dg-btn dg-btn--primary");
  applyImportBtn.type = "button";
  applyImportBtn.disabled = true;
  const cancelImportBtn = node("button", "Отмена", "dg-btn dg-btn--ghost");
  cancelImportBtn.type = "button";
  importActions.append(applyImportBtn, cancelImportBtn);

  importCard.append(importHead, importTools, importTextarea, deleteMissingLabel, importSummary, importPreview, importActions);

  // --- Table (PC UI Kit .dg-table) ---
  const scrollWrap = node("div", undefined, "dg-scroll dg-synonyms-scroll");
  const table = node("table", undefined, "dg-table dg-synonyms-table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.append(
    node("th", "Группа (основное слово)"),
    node("th", "Синонимы"),
    node("th", "", "dg-synonyms-col-actions"),
  );
  thead.append(headRow);
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);
  scrollWrap.append(table);

  // --- Footer ---
  const footer = node("div", undefined, "dg-footer dg-synonyms-footer");
  const footerCount = node("span", "", "dg-footer__left");
  footer.append(footerCount);

  shell.append(toolbar, banner, editorCard, importCard, scrollWrap, footer);
  host.replaceChildren(shell);

  const updateBadge = () => {
    if (!badge) return;
    badge.textContent = loaded && groups.length > 0 ? String(groups.length) : "";
    badge.hidden = !loaded || groups.length === 0;
  };

  const setEditorBusy = (busy) => {
    saving = busy;
    addBtn.disabled = busy;
    exportMdBtn.disabled = busy;
    importMdBtn.disabled = busy;
    nameInput.disabled = busy;
    synInput.disabled = busy;
    synAddBtn.disabled = busy;
    saveBtn.disabled = busy;
    cancelBtn.disabled = busy;
    editorCloseBtn.disabled = busy;
    deleteInEditorBtn.disabled = busy;
    pickFileBtn.disabled = busy;
    fillCurrentBtn.disabled = busy;
    copyMdBtn.disabled = busy;
    importTextarea.disabled = busy;
    deleteMissingCheckbox.disabled = busy;
    importCloseBtn.disabled = busy;
    cancelImportBtn.disabled = busy;
    if (busy) applyImportBtn.disabled = true;
    else updateImportApplyState();
  };

  const renderDraftChips = () => {
    chipsHost.replaceChildren();
    if (!draftSynonyms.length) {
      chipsHost.append(node("span", "Пока нет синонимов — добавьте ниже", "dg-synonyms-chips__empty"));
      return;
    }
    const frag = document.createDocumentFragment();
    draftSynonyms.forEach((syn, idx) => {
      const chip = node("span", undefined, "dg-synonym-chip dg-synonym-chip--editable");
      chip.append(node("span", syn));
      const removeBtn = node("button", "×", "dg-synonym-chip__remove");
      removeBtn.type = "button";
      removeBtn.disabled = saving;
      removeBtn.setAttribute("aria-label", `Удалить синоним «${syn}»`);
      removeBtn.addEventListener("click", () => {
        if (saving) return;
        draftSynonyms.splice(idx, 1);
        renderDraftChips();
        synInput.focus();
      });
      chip.append(removeBtn);
      frag.append(chip);
    });
    chipsHost.append(frag);
  };

  const flushSynInput = () => {
    const tokens = splitSynonymTokens(synInput.value);
    if (!tokens.length) return false;
    draftSynonyms = mergeUniqueSynonyms(draftSynonyms, tokens);
    synInput.value = "";
    renderDraftChips();
    return true;
  };

  const openEditor = (group = null) => {
    if (saving) return;
    if (importOpen) closeImportPanel();
    if (group) {
      editingId = group.id;
      selectedId = group.id;
      editorTitle.textContent = `Редактирование группы «${group.name}»`;
      nameInput.value = group.name;
      draftSynonyms = [...(group.synonyms ?? [])];
      deleteInEditorBtn.hidden = false;
    } else {
      editingId = "";
      editorTitle.textContent = "Новая группа синонимов";
      nameInput.value = "";
      draftSynonyms = [];
      deleteInEditorBtn.hidden = true;
    }
    synInput.value = "";
    renderDraftChips();
    editorCard.hidden = false;
    renderTable();
    nameInput.focus();
    if (group) nameInput.select();
  };

  const closeEditor = () => {
    if (saving) return;
    editingId = null;
    draftSynonyms = [];
    synInput.value = "";
    editorCard.hidden = true;
  };

  const updateImportApplyState = () => {
    if (saving || !lastDiff) {
      applyImportBtn.disabled = true;
      return;
    }
    const totalChanges = lastDiff.create.length + lastDiff.update.length + lastDiff.remove.length;
    applyImportBtn.disabled = lastDiff.allErrors.length > 0 || totalChanges === 0;
  };

  const renderImportPreview = () => {
    const raw = importTextarea.value;
    importSummary.replaceChildren();
    importPreview.replaceChildren();
    if (!raw.trim()) {
      lastDiff = null;
      importSummary.append(node("span", "Выберите .md файл, вставьте Markdown-таблицу или нажмите «Подставить текущие из 1С».", "dg-synonyms-muted"));
      updateImportApplyState();
      return;
    }

    const parsed = parseSynonymsMarkdown(raw);
    const diff = diffSynonymGroups(groups, parsed.entries, { deleteMissing: deleteMissingCheckbox.checked });
    const allErrors = [...parsed.errors, ...diff.errors];
    if (parsed.entries.length === 0 && allErrors.length === 0) {
      allErrors.push("В тексте не найдено ни одной группы синонимов. Используйте формат таблицы «| Группа | Синонимы |».");
    }
    lastDiff = { ...diff, allErrors };

    const addStat = (label, tone) => {
      const chip = node("span", label, `dg-synonyms-stat${tone ? ` dg-synonyms-stat--${tone}` : ""}`);
      importSummary.append(chip);
    };
    addStat(`+ Создать: ${diff.create.length}`, diff.create.length > 0 ? "create" : "");
    addStat(`✎ Изменить: ${diff.update.length}`, diff.update.length > 0 ? "update" : "");
    addStat(`× Удалить: ${diff.remove.length}`, diff.remove.length > 0 ? "delete" : "");
    addStat(`Без изменений: ${diff.unchanged.length}`, "");
    if (allErrors.length > 0) addStat(`Ошибок: ${allErrors.length}`, "error");

    const frag = document.createDocumentFragment();
    const MAX_PREVIEW_ROWS = 120;
    let shown = 0;

    for (const err of allErrors.slice(0, 20)) {
      frag.append(node("div", err, "dg-synonyms-preview-row dg-synonyms-preview-row--error"));
    }
    if (allErrors.length > 20) {
      frag.append(node("div", `… и ещё ${allErrors.length - 20} ошибок.`, "dg-synonyms-preview-row dg-synonyms-preview-row--error"));
    }

    const appendChange = (prefix, text, kind) => {
      if (shown >= MAX_PREVIEW_ROWS) return;
      shown += 1;
      const row = node("div", undefined, `dg-synonyms-preview-row dg-synonyms-preview-row--${kind}`);
      row.append(node("span", prefix, "dg-synonyms-preview-tag"), node("span", text));
      frag.append(row);
    };

    for (const item of diff.update) {
      const title = item.renamed ? `${item.previousName} → ${item.name}` : item.name;
      appendChange("✎", `${title}: ${item.synonyms.join(", ")}`, "update");
    }
    for (const item of diff.create) {
      appendChange("+", `${item.name}: ${item.synonyms.join(", ")}`, "create");
    }
    for (const item of diff.remove) {
      appendChange("×", `${item.name}${item.synonyms.length ? `: ${item.synonyms.join(", ")}` : ""}`, "delete");
    }

    const totalChanges = diff.create.length + diff.update.length + diff.remove.length;
    if (totalChanges > MAX_PREVIEW_ROWS) {
      frag.append(node("div", `… и ещё ${totalChanges - MAX_PREVIEW_ROWS} изменений.`, "dg-synonyms-preview-row dg-synonyms-muted"));
    } else if (totalChanges === 0 && allErrors.length === 0) {
      frag.append(node("div", "Все группы в MD полностью совпадают с текущими данными в 1С.", "dg-synonyms-preview-row dg-synonyms-muted"));
    }

    importPreview.append(frag);
    updateImportApplyState();
  };

  const openImportPanel = () => {
    if (saving) return;
    if (editingId !== null) closeEditor();
    importOpen = true;
    importCard.hidden = false;
    renderImportPreview();
    importTextarea.focus();
  };

  const closeImportPanel = () => {
    if (saving) return;
    importOpen = false;
    importCard.hidden = true;
  };

  const downloadMarkdown = () => {
    const md = formatSynonymsMarkdown(groups);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "синонимы-поиска.md";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBanner(`Выгружено групп в синонимы-поиска.md: ${groups.length}.`, "ok");
  };

  const applyImport = async () => {
    if (saving || !lastDiff || lastDiff.allErrors.length > 0) return;
    const totalChanges = lastDiff.create.length + lastDiff.update.length + lastDiff.remove.length;
    if (totalChanges === 0) return;

    if (lastDiff.remove.length > 0) {
      const confirmed = await dgConfirmDialog({
        title: "Применить полную синхронизацию?",
        text: `Будет создано: ${lastDiff.create.length}, обновлено: ${lastDiff.update.length}, помечено на удаление в 1С: ${lastDiff.remove.length}.`,
        confirmLabel: "Применить",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!confirmed) return;
    }

    const upsert = [
      ...lastDiff.update.map((item) => ({ id: item.id, name: item.name, synonyms: item.synonyms })),
      ...lastDiff.create.map((item) => ({ name: item.name, synonyms: item.synonyms })),
    ];
    const deleteIds = lastDiff.remove.map((item) => item.id);

    setEditorBusy(true);
    setBanner(`Синхронизируем изменения в 1С (${totalChanges})…`, "loading");
    const postingOverlay = showDocPostingOverlay(host, {
      title: "Сохранение синонимов",
      subtitle: `Синхронизация изменений (${totalChanges}) в 1С…`,
    });
    try {
      const response = await fetch("/api/nomenclature/search-synonyms/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upsert, deleteIds }),
        signal: AbortSignal.timeout(65_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok || !Array.isArray(payload.items)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось синхронизировать синонимы в 1С.");
      }
      groups = sortSynonymGroups(payload.items);
      loaded = true;
      selectedId = "";
      importOpen = false;
      importCard.hidden = true;
      importTextarea.value = "";
      deleteMissingCheckbox.checked = false;
      lastDiff = null;
      updateBadge();
      renderTable();
      setBanner(
        `Синхронизация завершена: создано ${payload.created ?? 0}, обновлено ${payload.updated ?? 0}, удалено ${payload.deleted ?? 0}.`,
        "ok",
      );
    } catch (error) {
      setBanner(
        error?.name === "TimeoutError"
          ? "1С не ответила вовремя при синхронизации синонимов."
          : error instanceof Error ? error.message : "Не удалось синхронизировать синонимы в 1С.",
        "error",
      );
    } finally {
      postingOverlay.close();
      setEditorBusy(false);
    }
  };

  let visibleGroups = [];

  const renderTable = () => {
    visibleGroups = filterSynonymGroups(groups, searchQuery);
    tbody.replaceChildren();
    if (loading && !loaded) {
      syncTableEmptyState(tbody.closest("table"), {
        visible: true,
        text: "Загружаем синонимы из 1С…",
      });
      footerCount.textContent = "";
      return;
    }
    if (!visibleGroups.length) {
      syncTableEmptyState(tbody.closest("table"), {
        visible: true,
        text: groups.length === 0
          ? "Список синонимов пуст. Нажмите «Добавить группу», чтобы создать первую."
          : "По запросу ничего не найдено.",
      });
      footerCount.textContent = groups.length === 0 ? "Всего групп: 0" : `Показано: 0 из ${groups.length}`;
      return;
    }
    syncTableEmptyState(tbody.closest("table"), false);

    const frag = document.createDocumentFragment();
    for (const group of visibleGroups) {
      const tr = document.createElement("tr");
      tr.dataset.id = group.id;
      if (group.id === selectedId) tr.classList.add("is-selected");

      const tdName = node("td", group.name, "dg-synonyms-cell-name");

      const tdSyns = node("td", undefined, "dg-synonyms-cell-list");
      if (group.synonyms?.length) {
        const listWrap = node("div", undefined, "dg-synonyms-chips-inline");
        for (const syn of group.synonyms) {
          listWrap.append(node("span", syn, "dg-synonym-chip"));
        }
        tdSyns.append(listWrap);
      } else {
        tdSyns.append(node("span", "—", "dg-synonyms-muted"));
      }

      const tdActions = node("td", undefined, "dg-synonyms-cell-actions");
      const editBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-btn--icon-only");
      editBtn.type = "button";
      editBtn.dataset.action = "edit";
      editBtn.title = "Изменить группу";
      editBtn.setAttribute("aria-label", `Изменить группу «${group.name}»`);
      editBtn.append(svgIcon(ICONS.pencil, "dg-btn__icon"));

      const delBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-btn--icon-only dg-synonyms-del-btn");
      delBtn.type = "button";
      delBtn.dataset.action = "delete";
      delBtn.title = "Удалить группу";
      delBtn.setAttribute("aria-label", `Удалить группу «${group.name}»`);
      delBtn.append(svgIcon(ICONS.trash, "dg-btn__icon"));

      tdActions.append(editBtn, delBtn);
      tr.append(tdName, tdSyns, tdActions);
      frag.append(tr);
    }
    tbody.append(frag);

    footerCount.textContent = visibleGroups.length === groups.length
      ? `Всего групп: ${groups.length}`
      : `Показано: ${visibleGroups.length} из ${groups.length}`;
  };

  const loadGroups = async ({ force = false } = {}) => {
    if (loading && !force) return;
    if (loaded && !force) return;
    loadController?.abort();
    const ctrl = new AbortController();
    loadController = ctrl;
    loading = true;
    setBanner("Загружаем синонимы из 1С…", "loading");
    if (!loaded) renderTable();
    try {
      const response = await fetch("/api/nomenclature/search-synonyms", {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(30_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!response.ok || !Array.isArray(payload?.items)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить синонимы из 1С.");
      }
      groups = sortSynonymGroups(payload.items);
      loaded = true;
      setBanner("");
      updateBadge();
      renderTable();
      if (importOpen) renderImportPreview();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      setBanner(
        error?.name === "TimeoutError"
          ? "1С не ответила вовремя при загрузке синонимов."
          : error instanceof Error ? error.message : "Не удалось загрузить синонимы из 1С.",
        "error",
      );
      renderTable();
    } finally {
      if (loadController === ctrl) loading = false;
    }
  };

  const deleteGroup = async (group) => {
    if (!group || saving) return;
    const confirmed = await dgConfirmDialog({
      title: "Удалить группу синонимов?",
      text: `Группа «${group.name}» будет помечена на удаление в 1С и перестанет использоваться при поиске.`,
      confirmLabel: "Удалить",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!confirmed) return;
    setEditorBusy(true);
    setBanner(`Удаляем группу «${group.name}» в 1С…`, "loading");
    try {
      const response = await fetch(`/api/nomenclature/search-synonyms/${encodeURIComponent(group.id)}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(30_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось удалить группу синонимов.");
      }
      groups = groups.filter((item) => item.id !== group.id);
      if (selectedId === group.id) selectedId = "";
      if (editingId === group.id) {
        editingId = null;
        editorCard.hidden = true;
      }
      updateBadge();
      renderTable();
      setBanner(`Группа «${group.name}» удалена.`, "ok");
    } catch (error) {
      setBanner(
        error?.name === "TimeoutError"
          ? "1С не ответила вовремя при удалении группы."
          : error instanceof Error ? error.message : "Не удалось удалить группу синонимов.",
        "error",
      );
    } finally {
      setEditorBusy(false);
    }
  };

  // --- Event Handlers ---
  addBtn.addEventListener("click", () => openEditor(null));
  exportMdBtn.addEventListener("click", () => {
    if (!saving) downloadMarkdown();
  });
  importMdBtn.addEventListener("click", () => {
    if (importOpen) closeImportPanel();
    else openImportPanel();
  });
  importCloseBtn.addEventListener("click", closeImportPanel);
  cancelImportBtn.addEventListener("click", closeImportPanel);
  pickFileBtn.addEventListener("click", () => {
    fileInput.value = "";
    fileInput.click();
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      importTextarea.value = content;
      renderImportPreview();
      setBanner(`Файл «${file.name}» загружен в предпросмотр. Проверьте изменения и нажмите «Применить в 1С».`, "");
    } catch {
      setBanner("Не удалось прочитать выбранный файл.", "error");
    }
  });
  fillCurrentBtn.addEventListener("click", () => {
    importTextarea.value = formatSynonymsMarkdown(groups);
    renderImportPreview();
    importTextarea.focus();
  });
  copyMdBtn.addEventListener("click", async () => {
    const text = importTextarea.value.trim() ? importTextarea.value : formatSynonymsMarkdown(groups);
    try {
      await navigator.clipboard.writeText(text);
      setBanner("Markdown скопирован в буфер обмена.", "ok");
    } catch {
      setBanner("Не удалось скопировать в буфер обмена — скопируйте текст вручную из поля.", "error");
    }
  });
  importTextarea.addEventListener("input", renderImportPreview);
  importTextarea.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeImportPanel();
    }
  });
  deleteMissingCheckbox.addEventListener("change", renderImportPreview);
  applyImportBtn.addEventListener("click", () => { void applyImport(); });
  editorCloseBtn.addEventListener("click", closeEditor);
  cancelBtn.addEventListener("click", closeEditor);
  synAddBtn.addEventListener("click", () => {
    flushSynInput();
    synInput.focus();
  });

  synInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      flushSynInput();
    } else if (event.key === "," || event.key === ";") {
      event.preventDefault();
      flushSynInput();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeEditor();
    }
  });

  nameInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeEditor();
    }
  });

  editorCard.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      editorCard.requestSubmit();
    }
  });

  deleteInEditorBtn.addEventListener("click", () => {
    const group = groups.find((g) => g.id === editingId);
    if (group) void deleteGroup(group);
  });

  editorCard.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || editingId === null) return;
    flushSynInput();
    const name = nameInput.value.trim();
    if (!name) {
      setBanner("Укажите основное слово (наименование группы).", "error");
      nameInput.focus();
      return;
    }
    setEditorBusy(true);
    setBanner("Сохраняем группу синонимов в 1С…", "loading");
    const postingOverlay = showDocPostingOverlay(host, {
      title: "Сохранение синонимов",
      subtitle: `Запись группы «${name}» в 1С…`,
    });
    try {
      const response = await fetch("/api/nomenclature/search-synonyms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          name,
          synonyms: draftSynonyms,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok || !payload.item) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось сохранить группу синонимов.");
      }
      const saved = payload.item;
      const idx = groups.findIndex((g) => g.id === saved.id);
      if (idx >= 0) groups[idx] = saved;
      else groups.push(saved);
      groups = sortSynonymGroups(groups);
      loaded = true;
      selectedId = saved.id;
      editingId = null;
      draftSynonyms = [];
      editorCard.hidden = true;
      updateBadge();
      renderTable();
      setBanner(`Группа «${saved.name}» сохранена в 1С.`, "ok");
    } catch (error) {
      setBanner(
        error?.name === "TimeoutError"
          ? "1С не ответила вовремя при сохранении группы."
          : error instanceof Error ? error.message : "Не удалось сохранить группу синонимов.",
        "error",
      );
    } finally {
      postingOverlay.close();
      setEditorBusy(false);
    }
  });

  tbody.addEventListener("click", (event) => {
    const tr = event.target.closest("tr[data-id]");
    if (!tr) return;
    const group = groups.find((g) => g.id === tr.dataset.id);
    if (!group) return;
    const actionBtn = event.target.closest("button[data-action]");
    if (actionBtn) {
      if (actionBtn.dataset.action === "edit") openEditor(group);
      else if (actionBtn.dataset.action === "delete") void deleteGroup(group);
      return;
    }
    selectedId = group.id;
    for (const row of tbody.querySelectorAll("tr[data-id]")) {
      row.classList.toggle("is-selected", row.dataset.id === selectedId);
    }
  });

  tbody.addEventListener("dblclick", (event) => {
    const tr = event.target.closest("tr[data-id]");
    if (!tr) return;
    const group = groups.find((g) => g.id === tr.dataset.id);
    if (group) openEditor(group);
  });

  attachPcListKeyboardNav({
    isActive: () => Boolean(section?.open && !section.hidden && !section.closest("#settings-drawer")?.hidden && editorCard.hidden && importCard.hidden),
    moveSelection: (delta) => {
      if (!visibleGroups.length) return;
      const curIdx = visibleGroups.findIndex((g) => g.id === selectedId);
      let nextIdx;
      if (delta === -Infinity) nextIdx = 0;
      else if (delta === Infinity) nextIdx = visibleGroups.length - 1;
      else nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(visibleGroups.length - 1, curIdx + delta));
      selectedId = visibleGroups[nextIdx].id;
      for (const row of tbody.querySelectorAll("tr[data-id]")) {
        const match = row.dataset.id === selectedId;
        row.classList.toggle("is-selected", match);
        if (match) row.scrollIntoView({ block: "nearest" });
      }
    },
    openSelected: () => {
      const group = visibleGroups.find((g) => g.id === selectedId);
      if (group) openEditor(group);
    },
    onDelete: () => {
      const group = visibleGroups.find((g) => g.id === selectedId);
      if (group) void deleteGroup(group);
    },
  });

  // Lazy load only when the Settings tab is actually opened.
  if (section) {
    const maybeLoad = () => {
      if (section.open && !section.hidden && !loaded && !loading) {
        void loadGroups();
      }
    };
    new MutationObserver(maybeLoad).observe(section, { attributes: true, attributeFilter: ["open", "hidden"] });
    maybeLoad();
  }
}
