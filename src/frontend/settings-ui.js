const SECTION_META = {
  "directories-settings": {
    title: "Справочники",
    subtitle: "Выберите справочник, чтобы открыть его в рабочей области",
  },
  "suppliers-settings": {
    title: "Поставщики",
    subtitle: "Подключения к API поставщиков, параметры заказов и контрагенты 1С",
  },
  "supplier-priorities-settings": {
    title: "Приоритет поставщиков",
    subtitle: "Порядок поставщиков при одинаковой цене и сроке доставки в проценке",
  },
  "product-warnings-settings": {
    title: "Предупреждения по товарам",
    subtitle: "Триггеры по бренду, ключевым словам и артикулам — показывают знак «!» на предложениях",
  },
  "recommended-brands-settings": {
    title: "Рекомендуемые бренды",
    subtitle: "Приоритетные бренды к покупке (1–5 звёзд) — вкладка «Рекомендации к покупке» и выделение в фильтрах",
  },
  "nomenclature-settings": {
    title: "Номенклатура и 1С",
    subtitle: "Ключ интеграции с сервером 1С для каталога, остатков и заказов",
  },
  "search-synonyms-settings": {
    title: "Синонимы для поиска",
    subtitle: "Группы равнозначных слов и сокращений в 1С — все слова внутри группы ищутся как одинаковые",
  },
  "vk-notifications-settings": {
    title: "Уведомления ВКонтакте",
    subtitle: "Автоматическая проверка заказов и отправка сообщений в беседу",
  },
  "users-settings": {
    title: "Пользователи",
    subtitle: "Учётные записи сотрудников, должности и доступ к разделам",
  },
  "appearance-settings": {
    title: "Оформление",
    subtitle: "Общая тема сайта, новогодняя гирлянда и падающий снег для всех сотрудников",
  },
  "table-columns-settings": {
    title: "Столбцы таблицы",
    subtitle: "Набор отображаемых колонок в результатах проценки",
  },
};

export function bootstrapSettingsUi({ drawer, closeSettings }) {
  const nav = drawer.querySelector("#settings-nav");
  const content = drawer.querySelector("#settings-workspace-content");
  const titleEl = drawer.querySelector("#settings-active-title");
  const subtitleEl = drawer.querySelector("#settings-active-subtitle");
  const suppliersBadge = drawer.querySelector("#settings-badge-suppliers");
  const usersBadge = drawer.querySelector("#settings-badge-users");
  const columnsBadge = drawer.querySelector("#settings-badge-columns");
  const suppliersSummary = drawer.querySelector("#suppliers-connected-summary");
  const suppliersEmpty = drawer.querySelector("#suppliers-filter-empty");
  const supplierFilterButtons = [...drawer.querySelectorAll("[data-supplier-filter]")];
  const tabs = [...nav.querySelectorAll("[data-settings-tab]")];
  const sections = new Map(
    tabs.map((tab) => [tab.dataset.settingsTab, drawer.querySelector(`#${tab.dataset.settingsTab}`)]).filter(([, section]) => section),
  );

  let activeSectionId = "suppliers-settings";
  let supplierFilter = "all";

  const syncNavVisibility = () => {
    for (const tab of tabs) {
      const section = sections.get(tab.dataset.settingsTab);
      tab.hidden = !section || section.hidden;
    }
    for (const group of nav.querySelectorAll(".settings-nav__group")) {
      const hasVisible = [...group.querySelectorAll("[data-settings-tab]")].some((tab) => !tab.hidden);
      group.hidden = !hasVisible;
    }
  };

  const getVisibleTabs = () => tabs.filter((tab) => !tab.hidden);

  const applySupplierFilter = () => {
    const cards = [...drawer.querySelectorAll("#suppliers-settings > .auth-card[data-supplier]")];
    let visibleCount = 0;
    let connectedCount = 0;
    for (const card of cards) {
      const authorized = card.querySelector(".auth-form")?.dataset.authorized === "true";
      if (authorized) connectedCount += 1;
      const matches = supplierFilter === "all"
        || (supplierFilter === "connected" && authorized)
        || (supplierFilter === "disconnected" && !authorized);
      card.hidden = !matches;
      if (matches) visibleCount += 1;
    }
    if (suppliersBadge) suppliersBadge.textContent = `${connectedCount}/${cards.length}`;
    if (suppliersSummary) suppliersSummary.textContent = `Подключено ${connectedCount} из ${cards.length}`;
    if (suppliersEmpty) suppliersEmpty.hidden = visibleCount > 0;
    for (const button of supplierFilterButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.supplierFilter === supplierFilter));
    }
  };

  const refreshBadges = () => {
    applySupplierFilter();
    const userRows = drawer.querySelectorAll("#users-list .users-list__row").length;
    if (usersBadge) {
      usersBadge.textContent = userRows > 0 ? String(userRows) : "";
      usersBadge.hidden = userRows === 0;
    }
    const columnInputs = [...drawer.querySelectorAll("#table-columns-settings .table-column-input")];
    if (columnsBadge && columnInputs.length) {
      const checkedCount = columnInputs.filter((input) => input.checked).length;
      columnsBadge.textContent = `${checkedCount}/${columnInputs.length}`;
    }
  };

  const selectTab = (targetId, { focusTab = false } = {}) => {
    syncNavVisibility();
    const visibleTabs = getVisibleTabs();
    const chosenTab = visibleTabs.find((tab) => tab.dataset.settingsTab === targetId) ?? visibleTabs[0];
    if (!chosenTab) return;
    const chosenId = chosenTab.dataset.settingsTab;
    activeSectionId = chosenId;

    for (const tab of tabs) {
      const isSelected = tab === chosenTab;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
    }

    for (const [id, section] of sections) {
      const shouldOpen = id === chosenId;
      if (section.open !== shouldOpen) {
        section.open = shouldOpen;
      }
    }

    const meta = SECTION_META[chosenId];
    if (titleEl && meta) titleEl.textContent = meta.title;
    if (subtitleEl && meta) subtitleEl.textContent = meta.subtitle;

    if (content) content.scrollTop = 0;
    if (typeof chosenTab.scrollIntoView === "function") {
      chosenTab.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
    if (focusTab) chosenTab.focus();
  };

  nav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-settings-tab]");
    if (!button || button.hidden) return;
    selectTab(button.dataset.settingsTab);
  });

  nav.addEventListener("keydown", (event) => {
    const visibleTabs = getVisibleTabs();
    const currentIndex = visibleTabs.indexOf(document.activeElement);
    if (currentIndex < 0 || !visibleTabs.length) return;
    let nextIndex = -1;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % visibleTabs.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = visibleTabs.length - 1;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      selectTab(visibleTabs[nextIndex].dataset.settingsTab, { focusTab: true });
    }
  });

  // Prevent clicking a top-level section's hidden summary from collapsing the active pane.
  for (const section of sections.values()) {
    const summary = section.querySelector(":scope > summary");
    summary?.addEventListener("click", (event) => {
      if (section.open) {
        event.preventDefault();
      }
    });
  }

  for (const button of supplierFilterButtons) {
    button.addEventListener("click", () => {
      supplierFilter = button.dataset.supplierFilter || "all";
      applySupplierFilter();
    });
  }

  // Keep user count & section visibility synced automatically without extra network requests.
  const usersList = drawer.querySelector("#users-list");
  if (usersList) {
    new MutationObserver(refreshBadges).observe(usersList, { childList: true });
  }
  for (const section of sections.values()) {
    new MutationObserver(() => {
      syncNavVisibility();
      if (!drawer.hidden && section.hidden && activeSectionId === section.id) {
        selectTab(getVisibleTabs()[0]?.dataset.settingsTab);
      }
    }).observe(section, { attributes: true, attributeFilter: ["hidden"] });
  }

  // Observe supplier form authorization state changes to keep filter & badge accurate.
  for (const form of drawer.querySelectorAll("#suppliers-settings .auth-form")) {
    new MutationObserver(applySupplierFilter).observe(form, { attributes: true, attributeFilter: ["data-authorized"] });
  }

  // Escape closes settings drawer when no modal <dialog> is above it.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || drawer.hidden || event.defaultPrevented) return;
    if (document.querySelector("dialog[open]")) return;
    event.preventDefault();
    closeSettings();
  });

  syncNavVisibility();
  refreshBadges();

  return {
    open(sectionId = activeSectionId) {
      drawer.hidden = false;
      supplierFilter = "all";
      refreshBadges();
      selectTab(sectionId);
    },
    close() {
      drawer.hidden = true;
      for (const section of sections.values()) {
        if (section.open) section.open = false;
      }
    },
    selectTab,
    refreshBadges,
  };
}
