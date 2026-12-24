import {
  ICONS,
  attachPcListKeyboardNav,
  createMoreMenuButton,
  createToolbarSearch,
  dgConfirmDialog,
  svgIcon,
} from "./onec-ui-kit.js";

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
  let draftSynonyms = [];
  let loadController = null;

  const shell = node("div", undefined, "dg-synonyms-shell");

  // --- Toolbar (PC UI Kit) ---
  const toolbar = node("div", undefined, "dg-toolbar dg-synonyms-toolbar");
  const toolbarLeft = node("div", undefined, "dg-toolbar__left");
  const addBtn = node("button", undefined, "dg-btn dg-btn--primary");
  addBtn.type = "button";
  addBtn.append(svgIcon(ICONS.plus, "dg-btn__icon"), node("span", "Добавить группу"));
  toolbarLeft.append(addBtn);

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
  toolbarRight.append(searchBox.el, moreMenu.el);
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

  shell.append(toolbar, banner, editorCard, scrollWrap, footer);
  host.replaceChildren(shell);

  const updateBadge = () => {
    if (!badge) return;
    badge.textContent = loaded && groups.length > 0 ? String(groups.length) : "";
    badge.hidden = !loaded || groups.length === 0;
  };

  const setEditorBusy = (busy) => {
    saving = busy;
    addBtn.disabled = busy;
    nameInput.disabled = busy;
    synInput.disabled = busy;
    synAddBtn.disabled = busy;
    saveBtn.disabled = busy;
    cancelBtn.disabled = busy;
    editorCloseBtn.disabled = busy;
    deleteInEditorBtn.disabled = busy;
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

  let visibleGroups = [];

  const renderTable = () => {
    visibleGroups = filterSynonymGroups(groups, searchQuery);
    tbody.replaceChildren();
    if (loading && !loaded) {
      const tr = document.createElement("tr");
      const td = node("td", "Загружаем синонимы из 1С…", "dg-synonyms-empty");
      td.colSpan = 3;
      tr.append(td);
      tbody.append(tr);
      footerCount.textContent = "";
      return;
    }
    if (!visibleGroups.length) {
      const tr = document.createElement("tr");
      const td = node(
        "td",
        groups.length === 0
          ? "Список синонимов пуст. Нажмите «Добавить группу», чтобы создать первую."
          : "По запросу ничего не найдено.",
        "dg-synonyms-empty",
      );
      td.colSpan = 3;
      tr.append(td);
      tbody.append(tr);
      footerCount.textContent = groups.length === 0 ? "Всего групп: 0" : `Показано: 0 из ${groups.length}`;
      return;
    }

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
    isActive: () => Boolean(section?.open && !section.hidden && !section.closest("#settings-drawer")?.hidden && editorCard.hidden),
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
