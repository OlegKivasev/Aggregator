import { setupUserListOrder } from "./user-list-order.js";
import { setupUserPositions } from "./user-positions-ui.js?v=positions-sections-6";
import { getPricingAccess } from "./pricing-access.js";

const authScreen = document.querySelector("#auth-screen");
const loginForm = document.querySelector("#auth-login-form");
const fioInput = document.querySelector("#auth-fio");
const fioOptions = document.querySelector("#auth-fio-options");
const fioPicker = document.querySelector(".auth-fio-picker");
const fioToggle = document.querySelector("#auth-fio-toggle");
const passwordInput = document.querySelector("#auth-password");
const loginButton = document.querySelector("#auth-login-button");
const loginFeedback = document.querySelector("#auth-login-feedback");
const authToolbar = document.querySelector("#auth-toolbar");
const userBadge = document.querySelector("#auth-user-badge");
const logoutButton = document.querySelector("#auth-logout-button");
const settingsDrawer = document.querySelector("#settings-drawer");
const usersSettings = document.querySelector("#users-settings");
const usersList = document.querySelector("#users-list");
const usersFeedback = document.querySelector("#users-feedback");
const userCreateForm = document.querySelector("#user-create-form");
const userCreateDialog = document.querySelector("#user-create-dialog");
const userCreateOpen = document.querySelector("#user-create-open");
const userCreateSubmit = document.querySelector("#user-create-submit");
const userCreateFeedback = document.querySelector("#user-create-feedback");
const userCreateCancelButtons = [...document.querySelectorAll("[data-user-create-cancel]")];
const userFioInput = document.querySelector("#user-fio");
const userPasswordInput = document.querySelector("#user-password");
const userPositionInput = document.querySelector("#user-position");
const permissionInputs = [...document.querySelectorAll("#user-permissions input[type=checkbox]")];

const messageFor = async (response, fallback) => {
  try {
    const payload = await response.json();
    return typeof payload?.message === "string" ? payload.message : fallback;
  } catch {
    return fallback;
  }
};

const positionsUi = setupUserPositions(messageFor);

const accessLabel = (user) => user.isAdmin ? "Администратор" : user.permissions.map((permission) => ({
  markup: "Проценка", applicability: "Применимость", repairs: "Заказ-наряды", nomenclature: "Номенклатура", purchasing: "Закупки", sales: "Продажи", customers: "Покупатели", personnel: "Персонал",
}[permission] ?? permission)).join(", ") || "Нет доступа";

const SHORT_MONTHS_RU = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const pad2 = (value) => String(value).padStart(2, "0");

const formatExactDateTime = (date) => `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

const formatUserPresence = (user, nowMs = Date.now()) => {
  const seenDate = typeof user?.lastSeenAt === "string" && user.lastSeenAt ? new Date(user.lastSeenAt) : null;
  const validSeen = seenDate && !Number.isNaN(seenDate.getTime()) ? seenDate : null;
  if (user?.online === true) {
    return {
      state: "online",
      label: "В сети",
      title: validSeen ? `Сейчас в сети · активность: ${formatExactDateTime(validSeen)}` : "Сейчас в сети",
    };
  }
  if (!validSeen) {
    return {
      state: "never",
      label: "Ещё не заходил",
      title: "Пользователь ещё не входил в агрегатор",
    };
  }
  const diffMs = Math.max(0, nowMs - validSeen.getTime());
  const timeText = `${pad2(validSeen.getHours())}:${pad2(validSeen.getMinutes())}`;
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  let label;
  if (diffMs < 60_000) {
    label = "Был в сети только что";
  } else if (diffMs < 60 * 60_000) {
    label = `Был в сети ${Math.floor(diffMs / 60_000)} мин назад`;
  } else if (validSeen.getTime() >= startOfToday) {
    label = `Был в сети сегодня в ${timeText}`;
  } else if (validSeen.getTime() >= startOfYesterday) {
    label = `Был в сети вчера в ${timeText}`;
  } else if (validSeen.getFullYear() === nowDate.getFullYear()) {
    label = `Был в сети ${validSeen.getDate()} ${SHORT_MONTHS_RU[validSeen.getMonth()]} в ${timeText}`;
  } else {
    label = `Был в сети ${pad2(validSeen.getDate())}.${pad2(validSeen.getMonth() + 1)}.${validSeen.getFullYear()} в ${timeText}`;
  }
  return {
    state: "offline",
    label,
    title: `Последняя активность: ${formatExactDateTime(validSeen)}`,
  };
};

const applyPresenceElement = (badge, textNode, user) => {
  const presence = formatUserPresence(user);
  badge.dataset.presenceState = presence.state;
  badge.className = `users-list__presence users-list__presence--${presence.state}`;
  badge.title = presence.title;
  textNode.textContent = presence.label;
};

let presenceHeartbeatTimer = null;
let lastPresencePingAt = 0;

const sendPresencePing = () => {
  if (document.visibilityState !== "visible") return;
  const now = Date.now();
  if (now - lastPresencePingAt < 30_000) return;
  lastPresencePingAt = now;
  fetch("/api/auth/ping", { method: "POST", cache: "no-store" }).catch(() => {});
};

const startPresenceHeartbeat = () => {
  if (presenceHeartbeatTimer !== null) return;
  lastPresencePingAt = Date.now();
  presenceHeartbeatTimer = window.setInterval(sendPresencePing, 60_000);
  document.addEventListener("visibilitychange", sendPresencePing);
};

const stopPresenceHeartbeat = () => {
  if (presenceHeartbeatTimer !== null) {
    window.clearInterval(presenceHeartbeatTimer);
    presenceHeartbeatTimer = null;
  }
  document.removeEventListener("visibilitychange", sendPresencePing);
};

const applyAccess = (user) => {
  window.aggregatorAuthState = { ready: true, user };
  const isAuthenticated = typeof user?.fio === "string" && user.fio.length > 0;
  const canMarkup = user?.isAdmin || user?.permissions?.includes("markup");
  const canApplicability = user?.isAdmin || user?.permissions?.includes("applicability");
  const canRepairs = user?.isAdmin || user?.permissions?.includes("repairs");
  const canNomenclature = user?.isAdmin || user?.permissions?.includes("nomenclature");
  const canPurchase = user?.isAdmin || user?.permissions?.includes("purchasing");
  const canSales = user?.isAdmin || user?.permissions?.includes("sales");
  const canCustomers = user?.isAdmin || user?.permissions?.includes("customers");
  const canPersonnel = user?.isAdmin || user?.permissions?.includes("personnel");
  const singleForm = !user?.isAdmin && user?.permissions?.length === 1;
  const functionTabs = document.querySelector(".function-tabs");
  if (functionTabs) functionTabs.hidden = singleForm;
  document.querySelector(".function-layout")?.classList.toggle("function-layout--single", singleForm);
  const markupTab = document.querySelector("#markup-function-tab");
  const applicabilityTab = document.querySelector("#applicability-function-tab");
  const repairsTab = document.querySelector("#repairs-function-tab");
  const nomenclatureTab = document.querySelector("#nomenclature-function-tab");
  const purchasingTab = document.querySelector("#purchasing-function-tab");
  const salesTab = document.querySelector("#sales-function-tab");
  const rmkTab = document.querySelector("#rmk-function-tab");
  const batteriesTab = document.querySelector("#batteries-function-tab");
  const customersTab = document.querySelector("#customers-function-tab");
  const personnelTab = document.querySelector("#personnel-function-tab");
  const markupSection = document.querySelector("#markup-function");
  const applicabilitySection = document.querySelector("#applicability-function");
  const repairsSection = document.querySelector("#repairs-function");
  const nomenclatureSection = document.querySelector("#nomenclature-function");
  const purchasingSection = document.querySelector("#purchasing-function");
  const salesSection = document.querySelector("#sales-function");
  const rmkSection = document.querySelector("#rmk-function");
  const batteriesSection = document.querySelector("#batteries-function");
  const customersSection = document.querySelector("#customers-function");
  const personnelSection = document.querySelector("#personnel-function");
  if (markupTab) markupTab.hidden = !canMarkup;
  if (applicabilityTab) applicabilityTab.hidden = !canApplicability;
  if (repairsTab) repairsTab.hidden = !canRepairs;
  if (nomenclatureTab) nomenclatureTab.hidden = !canNomenclature;
  if (purchasingTab) purchasingTab.hidden = !canPurchase;
  document.querySelector("#receipts-function-tab").hidden = !canPurchase;
  const inventoryTab = document.querySelector("#inventory-function-tab");
  if (inventoryTab) inventoryTab.hidden = !user?.isAdmin;
  const inventorySection = document.querySelector("#inventory-function");
  if (inventorySection && !user?.isAdmin) inventorySection.hidden = true;
  document.querySelector("#brands-function-tab").hidden = !user?.isAdmin || document.querySelector("#brands-function").hidden;
  if (salesTab) salesTab.hidden = !canSales;
  if (rmkTab) rmkTab.hidden = !canSales;
  // "Аккумуляторы", "Корзина" и "История заказов" не показываются в классической верхней панели вкладок (в ПК-режиме открываются отдельными вкладками рабочей области).
  if (batteriesTab) batteriesTab.hidden = true;
  const cartTab = document.querySelector("#cart-function-tab");
  const historyTab = document.querySelector("#history-function-tab");
  if (cartTab) cartTab.hidden = true;
  if (historyTab) historyTab.hidden = true;
  if (customersTab) customersTab.hidden = !canCustomers;
  if (personnelTab) personnelTab.hidden = !canPersonnel;
  if (markupSection) markupSection.hidden = !canMarkup;
  if (applicabilitySection) applicabilitySection.hidden = !canApplicability;
  if (repairsSection) repairsSection.hidden = !canRepairs;
  if (nomenclatureSection) nomenclatureSection.hidden = !canNomenclature;
  if (purchasingSection) purchasingSection.hidden = !canPurchase;
  if (salesSection) salesSection.hidden = !canSales;
  if (rmkSection && !canSales) rmkSection.hidden = true;
  if (batteriesSection && !canNomenclature) batteriesSection.hidden = true;
  const cartSection = document.querySelector("#cart-function");
  const historySection = document.querySelector("#history-function");
  if (customersSection) customersSection.hidden = !canCustomers;
  if (personnelSection) personnelSection.hidden = !canPersonnel;
  document.querySelectorAll("[data-admin-only]").forEach((element) => { element.hidden = !user?.isAdmin; });
  const pricingAccess = getPricingAccess(user);
  if (cartSection && !pricingAccess.canUseCart) cartSection.hidden = true;
  if (historySection && !pricingAccess.canViewOrderHistory) historySection.hidden = true;
  document.body.classList.toggle("pricing-no-cart", !pricingAccess.canUseCart);
  document.body.classList.toggle("pricing-no-garage", !pricingAccess.canUseGarage);
  const historyToggle = document.querySelector("#history-toggle");
  if (historyToggle) historyToggle.hidden = !pricingAccess.canViewOrderHistory;
  const notifTrigger = document.querySelector("#order-notifications-trigger");
  if (notifTrigger) notifTrigger.hidden = !pricingAccess.canViewOrderNotifications;
  const garageToggle = document.querySelector("#garage-toggle");
  if (garageToggle) garageToggle.hidden = !pricingAccess.canUseGarage;
  const garageCartAll = document.querySelector("#garage-cart-all");
  if (garageCartAll) garageCartAll.hidden = !pricingAccess.canUseCart;
  const settingsToggle = document.querySelector("#settings-toggle");
  if (settingsToggle) settingsToggle.hidden = !user?.isAdmin;
  if (usersSettings) usersSettings.hidden = !user?.isAdmin || !isAuthenticated;
  if (userBadge) {
    userBadge.textContent = user ? user.fio : "";
    userBadge.hidden = !isAuthenticated;
  }
  if (logoutButton) logoutButton.hidden = !isAuthenticated;
  if (authToolbar) authToolbar.hidden = !isAuthenticated && !user?.isAdmin;
  if (isAuthenticated) startPresenceHeartbeat();
  else stopPresenceHeartbeat();
  delete document.documentElement.dataset.dwRestored;
  document.dispatchEvent(new CustomEvent("aggregator-auth-ready", { detail: user }));
  if (document.documentElement.dataset.dwRestored === "1") {
    delete document.documentElement.dataset.dwRestored;
  } else {
    const activeTab = document.querySelector(".function-tab.active");
    (activeTab && !activeTab.hidden ? activeTab : document.querySelector(".function-tab:not([hidden])"))?.click();
  }
};

let cachedOneCUsers = null;
let loadingOneCUsers = null;

const loadOneCUsers = async () => {
  if (cachedOneCUsers) return cachedOneCUsers;
  if (!loadingOneCUsers) {
    loadingOneCUsers = (async () => {
      const response = await fetch("/api/nomenclature/1c-users", { cache: "no-store", signal: AbortSignal.timeout(35_000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload?.users)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить пользователей из 1С.");
      }
      cachedOneCUsers = payload.users;
      return cachedOneCUsers;
    })().finally(() => { loadingOneCUsers = null; });
  }
  return loadingOneCUsers;
};

const fillOneCUserSelect = (select, users, current) => {
  select.replaceChildren(new Option("Не выбран", ""));
  let hasCurrent = false;
  for (const item of users) {
    if (current && item.id === current.id) hasCurrent = true;
    select.append(new Option(item.name, item.id));
  }
  if (current && !hasCurrent) {
    select.append(new Option(current.name, current.id));
  }
  select.value = current?.id ?? "";
};

const userPresenceBindings = new Map();
let usersOnlineSummaryEl = null;

const updateOnlineSummary = (users) => {
  if (!usersOnlineSummaryEl) return;
  const total = Array.isArray(users) ? users.length : 0;
  const onlineCount = Array.isArray(users) ? users.filter((item) => item?.online === true).length : 0;
  usersOnlineSummaryEl.textContent = "";
  if (!total) {
    usersOnlineSummaryEl.hidden = true;
    return;
  }
  const dot = document.createElement("span");
  dot.className = "users-list__presence-dot";
  dot.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.textContent = `В сети: ${onlineCount} из ${total}`;
  usersOnlineSummaryEl.dataset.hasOnline = onlineCount > 0 ? "true" : "false";
  usersOnlineSummaryEl.hidden = false;
  usersOnlineSummaryEl.append(dot, label);
};

const renderUsers = (users) => {
  if (!usersList) return;
  usersList.replaceChildren();
  userPresenceBindings.clear();
  const headingRow = document.createElement("div");
  headingRow.className = "users-list__heading";
  const heading = document.createElement("h3");
  heading.textContent = "Учетные записи";
  usersOnlineSummaryEl = document.createElement("span");
  usersOnlineSummaryEl.className = "users-list__online-summary";
  usersOnlineSummaryEl.id = "users-online-summary";
  updateOnlineSummary(users);
  headingRow.append(heading, usersOnlineSummaryEl);
  usersList.append(headingRow);
  for (const user of users) {
    const row = document.createElement("details");
    row.className = "users-list__row";
    row.dataset.userId = user.id;
    const summary = document.createElement("summary");
    summary.className = "users-list__summary";
    const info = document.createElement("div");
    const titleRow = document.createElement("div");
    titleRow.className = "users-list__title-row";
    const fio = document.createElement("strong");
    fio.textContent = user.fio;
    const presenceBadge = document.createElement("span");
    const presenceDot = document.createElement("span");
    presenceDot.className = "users-list__presence-dot";
    presenceDot.setAttribute("aria-hidden", "true");
    const presenceText = document.createElement("span");
    presenceText.className = "users-list__presence-text";
    presenceBadge.append(presenceDot, presenceText);
    applyPresenceElement(presenceBadge, presenceText, user);
    userPresenceBindings.set(user.id, { user, badge: presenceBadge, text: presenceText });
    titleRow.append(fio, presenceBadge);
    const permissions = document.createElement("span");
    permissions.textContent = accessLabel(user);
    permissions.className = "panel__meta";
    const positionSummary = document.createElement("span");
    positionSummary.className = "panel__meta";
    positionsUi.updateSummary(positionSummary, user.positionId);
    const oneCSummary = document.createElement("span");
    oneCSummary.className = "panel__meta";
    const updateOneCSummary = () => {
      oneCSummary.textContent = user.oneCUser ? `1С: ${user.oneCUser.name}` : "";
      oneCSummary.hidden = !oneCSummary.textContent;
    };
    updateOneCSummary();
    info.append(titleRow, positionSummary, oneCSummary, permissions);
    summary.append(info);
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "users-list__handle";
    handle.textContent = "⠿";
    handle.setAttribute("aria-label", `Переместить пользователя ${user.fio}`);
    handle.title = "Перетащите за край карточки или используйте стрелки ↑/↓";
    summary.append(handle);
    summary.addEventListener("click", (event) => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && info.contains(selection.anchorNode)) event.preventDefault();
    });
    row.append(summary);
    const form = document.createElement("form");
    form.className = "auth-form users-list__form";
    const oneCUserDefaultHint = user.isAdmin
      ? "От этого пользователя 1С будут выполняться действия в 1С (заказы поставщикам, смена статуса заказ-нарядов)."
      : "Нужен для смены статуса заказ-нарядов и других действий в 1С от имени этого пользователя.";
    form.innerHTML = `
      <label class="field"><span>ФИО</span><input name="fio" type="text" maxlength="256" autocomplete="off" required></label>
      <label class="field"><span>Должность</span><select name="positionId" data-user-position></select></label>
      <label class="field"><span>Пользователь 1С</span><select name="oneCUserId" data-onec-user-select></select></label>
      <p class="settings-drawer__hint" data-onec-user-hint>${oneCUserDefaultHint}</p>
      <label class="field"><span>Новый пароль</span><span class="password-field"><input name="password" type="password" autocomplete="new-password" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" minlength="3" maxlength="4096"><button class="password-toggle" type="button" aria-label="Показать пароль" aria-pressed="false"><span aria-hidden="true">&#128065;</span></button></span></label>
      <p class="settings-drawer__hint">Оставьте пароль пустым, чтобы сохранить текущий.</p>
      <fieldset class="supplier-options__list"><legend>Доступные формы</legend></fieldset>
      <div class="auth-actions"><button class="btn btn-primary" type="submit">Сохранить</button></div>
      <p class="auth-feedback" role="status" aria-live="polite"></p>`;
    const fioInput = form.elements.namedItem("fio");
    fioInput.value = user.fio;
    const positionInput = form.elements.namedItem("positionId");
    positionsUi.fillSelect(positionInput, user.positionId);
    const oneCUserSelect = form.elements.namedItem("oneCUserId");
    const oneCUserHint = form.querySelector("[data-onec-user-hint]");
    if (oneCUserSelect) {
      fillOneCUserSelect(oneCUserSelect, cachedOneCUsers ?? [], user.oneCUser ?? null);
    }
    const passwordInput = form.elements.namedItem("password");
    passwordInput.id = `user-edit-password-${usersList.children.length}`;
    const passwordToggle = form.querySelector(".password-toggle");
    passwordToggle.setAttribute("aria-controls", passwordInput.id);
    const hidePassword = () => {
      passwordInput.type = "password";
      passwordToggle.setAttribute("aria-label", "Показать пароль");
      passwordToggle.setAttribute("aria-pressed", "false");
    };
    row.addEventListener("toggle", () => {
      if (!row.open) { hidePassword(); return; }
      if (oneCUserSelect && !cachedOneCUsers) {
        oneCUserSelect.disabled = true;
        if (oneCUserHint) oneCUserHint.textContent = "Загружаем список пользователей из 1С…";
        loadOneCUsers().then((list) => {
          fillOneCUserSelect(oneCUserSelect, list, user.oneCUser ?? null);
          if (oneCUserHint) oneCUserHint.textContent = oneCUserDefaultHint;
        }).catch((error) => {
          if (oneCUserHint) oneCUserHint.textContent = error instanceof Error ? error.message : "Не удалось загрузить пользователей из 1С.";
        }).finally(() => {
          oneCUserSelect.disabled = false;
        });
      }
    });
    const fieldset = form.querySelector("fieldset");
    for (const source of permissionInputs) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = source.value;
      input.checked = user.isAdmin || user.permissions.includes(source.value);
      input.disabled = user.isAdmin;
      const text = document.createElement("span");
      text.textContent = source.closest("label").textContent;
      label.append(input, text);
      fieldset.append(label);
    }
    const feedback = form.querySelector(".auth-feedback");
    const saveButton = form.querySelector('[type="submit"]');
    const actions = form.querySelector(".auth-actions");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback.textContent = "";
      delete feedback.dataset.state;
      saveButton.disabled = true;
      const deleteButton = actions.querySelector(".users-list__delete");
      if (deleteButton) deleteButton.disabled = true;
      try {
        const body = {
          id: user.id, fio: fioInput.value,
          ...(passwordInput.value ? { password: passwordInput.value } : {}),
          positionId: positionInput.value || null,
          permissions: [...fieldset.querySelectorAll("input:checked")].map((input) => input.value),
        };
        if (oneCUserSelect) {
          const selectedOption = oneCUserSelect.selectedOptions[0];
          body.oneCUser = oneCUserSelect.value && selectedOption
            ? { id: oneCUserSelect.value, name: selectedOption.textContent }
            : null;
        }
        const response = await fetch("/api/users", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(await messageFor(response, "Не удалось сохранить пользователя."));
        const payload = await response.json();
        Object.assign(user, payload.user);
        user.positionId = payload.user.positionId;
        user.repairVisibility = payload.user.repairVisibility;
        user.showAllOpenRepairs = payload.user.showAllOpenRepairs;
        user.canChangeRepairStatus = payload.user.canChangeRepairStatus;
        user.canAddOrderDrafts = payload.user.canAddOrderDrafts;
        user.repairSettings = payload.user.repairSettings;
        user.pricingSettings = payload.user.pricingSettings;
        user.oneCUser = payload.user.oneCUser;
        user.lastSeenAt = payload.user.lastSeenAt;
        user.online = payload.user.online;
        fio.textContent = user.fio;
        applyPresenceElement(presenceBadge, presenceText, user);
        const allUsers = [...userPresenceBindings.values()].map((entry) => entry.user);
        updateOnlineSummary(allUsers);
        positionsUi.setUsers(allUsers);
        handle.setAttribute("aria-label", `Переместить пользователя ${user.fio}`);
        fioInput.value = user.fio;
        permissions.textContent = accessLabel(user);
        positionsUi.updateSummary(positionSummary, user.positionId);
        updateOneCSummary();
        passwordInput.value = "";
        hidePassword();
        if (window.aggregatorAuthState?.user?.id === user.id) applyAccess(user);
        feedback.textContent = "Изменения сохранены.";
        feedback.dataset.state = "success";
      } catch (error) {
        feedback.textContent = error instanceof Error ? error.message : "Не удалось сохранить пользователя.";
      } finally {
        saveButton.disabled = false;
        if (deleteButton) deleteButton.disabled = false;
      }
    });
    if (!user.isAdmin) {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "btn btn-light users-list__delete";
      deleteButton.setAttribute("aria-label", "Удалить пользователя");
      deleteButton.title = "Удалить пользователя";
      const icon = document.createElement("img");
      icon.src = "/recycle-bin.png";
      icon.alt = "";
      deleteButton.append(icon);
      deleteButton.addEventListener("click", async () => {
        if (!window.confirm(`Удалить пользователя «${user.fio}»?`)) return;
        deleteButton.disabled = true;
        saveButton.disabled = true;
        feedback.textContent = "";
        delete feedback.dataset.state;
        try {
          const response = await fetch("/api/users", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: user.id }) });
          if (!response.ok) throw new Error(await messageFor(response, "Не удалось удалить пользователя."));
          row.remove();
          userPresenceBindings.delete(user.id);
          const allUsers = [...userPresenceBindings.values()].map((entry) => entry.user);
          updateOnlineSummary(allUsers);
          positionsUi.setUsers(allUsers);
          usersFeedback.textContent = "Пользователь удалён.";
          usersFeedback.dataset.state = "success";
        } catch (error) {
          feedback.textContent = error instanceof Error ? error.message : "Не удалось удалить пользователя.";
        } finally {
          deleteButton.disabled = false;
          saveButton.disabled = false;
        }
      });
      actions.append(deleteButton);
    }
    row.append(form);
    usersList.append(row);
  }
};

let loginUsers = [];
let activeLoginUserIndex = -1;

const closeLoginUsers = () => {
  if (!fioOptions || !fioInput || !fioToggle) return;
  fioOptions.hidden = true;
  fioInput.setAttribute("aria-expanded", "false");
  fioToggle.setAttribute("aria-expanded", "false");
  fioInput.removeAttribute("aria-activedescendant");
  activeLoginUserIndex = -1;
};

const selectLoginUser = (user) => {
  fioInput.value = user.fio;
  closeLoginUsers();
  fioInput.focus();
};

const openLoginUsers = () => {
  if (!fioOptions || !fioInput || !fioToggle) return;
  const filter = fioInput.value.trim().toLocaleLowerCase("ru-RU");
  if (!filter) {
    closeLoginUsers();
    return;
  }
  const shown = loginUsers.filter((user) => user.fio.toLocaleLowerCase("ru-RU").includes(filter));
  if (!shown.length) {
    fioOptions.replaceChildren();
    closeLoginUsers();
    return;
  }
  activeLoginUserIndex = -1;
  fioInput.removeAttribute("aria-activedescendant");
  fioOptions.replaceChildren(...shown.map((user, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "search-history__option";
    option.id = `${fioOptions.id}-${index}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    option.tabIndex = -1;
    option.textContent = user.fio;
    option.addEventListener("click", () => selectLoginUser(user));
    return option;
  }));
  fioOptions.hidden = false;
  fioInput.setAttribute("aria-expanded", "true");
  fioToggle.setAttribute("aria-expanded", "true");
};

fioInput?.addEventListener("input", () => openLoginUsers());
fioToggle?.addEventListener("click", () => {
  if (fioOptions?.hidden && fioInput?.value.trim()) openLoginUsers();
  else closeLoginUsers();
});
fioInput?.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && fioOptions && !fioOptions.hidden) {
    event.preventDefault();
    closeLoginUsers();
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) {
    if (event.key === "Enter" && fioOptions && !fioOptions.hidden && activeLoginUserIndex >= 0) {
      event.preventDefault();
      const option = fioOptions.children[activeLoginUserIndex];
      if (option?.getAttribute("role") === "option") option.click();
    }
    return;
  }
  event.preventDefault();
  if (fioOptions?.hidden) openLoginUsers();
  const options = fioOptions ? [...fioOptions.querySelectorAll('[role="option"]')] : [];
  if (!options.length) return;
  activeLoginUserIndex = (activeLoginUserIndex + (event.key === "ArrowDown" ? 1 : activeLoginUserIndex < 0 ? 0 : -1) + options.length) % options.length;
  options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeLoginUserIndex)));
  const active = options[activeLoginUserIndex];
  fioInput.setAttribute("aria-activedescendant", active.id);
  active.scrollIntoView({ block: "nearest" });
});
fioPicker?.addEventListener("focusout", (event) => {
  if (!fioPicker.contains(event.relatedTarget)) closeLoginUsers();
});
document.addEventListener("pointerdown", (event) => {
  if (fioPicker && !fioPicker.contains(event.target)) closeLoginUsers();
});

let refreshingUsersPresence = false;
let lastUsersPresenceRefreshAt = 0;
let usersPresenceTimer = null;

const loadUsers = async ({ presenceOnly = false } = {}) => {
  const response = await fetch("/api/users", { cache: "no-store" });
  if (!response.ok) throw new Error(await messageFor(response, "Не удалось загрузить пользователей."));
  const payload = await response.json();
  if (!Array.isArray(payload?.users)) throw new Error("Некорректный список пользователей.");
  lastUsersPresenceRefreshAt = Date.now();
  if (presenceOnly && userPresenceBindings.size === payload.users.length
    && payload.users.every((item) => userPresenceBindings.has(item.id))) {
    for (const item of payload.users) {
      const binding = userPresenceBindings.get(item.id);
      if (!binding) continue;
      binding.user.lastSeenAt = item.lastSeenAt;
      binding.user.online = item.online;
      applyPresenceElement(binding.badge, binding.text, item);
    }
    updateOnlineSummary(payload.users);
    return;
  }
  positionsUi.setUsers(payload.users);
  positionsUi.setPositions(payload.positions ?? []);
  renderUsers(payload.users);
};

const refreshUsersPresence = async (force = false) => {
  if (refreshingUsersPresence || !window.aggregatorAuthState?.user?.isAdmin) return;
  if (!usersSettings?.open || settingsDrawer?.hidden) return;
  if (!force && Date.now() - lastUsersPresenceRefreshAt < 2_000) return;
  refreshingUsersPresence = true;
  try {
    await loadUsers({ presenceOnly: true });
  } catch {
    /* Keep existing list visible if a background presence refresh fails. */
  } finally {
    refreshingUsersPresence = false;
  }
};

const syncUsersPresencePolling = () => {
  const isUsersPaneVisible = Boolean(
    window.aggregatorAuthState?.user?.isAdmin
    && usersSettings?.open
    && !usersSettings.hidden
    && (!settingsDrawer || !settingsDrawer.hidden),
  );
  if (isUsersPaneVisible) {
    void refreshUsersPresence();
    if (usersPresenceTimer === null) {
      usersPresenceTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") void refreshUsersPresence(true);
      }, 30_000);
    }
  } else if (usersPresenceTimer !== null) {
    window.clearInterval(usersPresenceTimer);
    usersPresenceTimer = null;
  }
};

usersSettings?.addEventListener("toggle", syncUsersPresencePolling);
if (settingsDrawer) {
  new MutationObserver(syncUsersPresencePolling).observe(settingsDrawer, { attributes: true, attributeFilter: ["hidden"] });
}

setupUserListOrder({
  list: usersList,
  save: async (userIds) => {
    usersFeedback.textContent = "";
    delete usersFeedback.dataset.state;
    const response = await fetch("/api/users/order", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds }), signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(await messageFor(response, "Не удалось сохранить порядок пользователей."));
    usersFeedback.textContent = "Порядок пользователей сохранён.";
    usersFeedback.dataset.state = "success";
  },
  onError: (message) => {
    usersFeedback.textContent = message;
    delete usersFeedback.dataset.state;
  },
});

const loadLoginUsers = async () => {
  if (!fioOptions) return;
  const response = await fetch("/api/auth/users", { cache: "no-store" });
  if (!response.ok) throw new Error("Не удалось загрузить пользователей.");
  const payload = await response.json();
  if (!Array.isArray(payload?.users)) throw new Error("Некорректный список пользователей.");
  loginUsers = payload.users
    .filter((user) => user && typeof user.fio === "string" && user.fio.trim())
    .map((user) => ({ fio: user.fio.trim() }));
};

let creatingUser = false;

userCreateOpen?.addEventListener("click", () => {
  usersFeedback.textContent = "";
  delete usersFeedback.dataset.state;
  userCreateDialog.showModal();
});
for (const button of userCreateCancelButtons) {
  button.addEventListener("click", () => { if (!creatingUser) userCreateDialog.close(); });
}
userCreateDialog?.addEventListener("cancel", (event) => {
  if (creatingUser) event.preventDefault();
});
userCreateDialog?.addEventListener("keydown", (event) => {
  if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
});
userCreateDialog?.addEventListener("close", () => {
  userCreateForm.reset();
  userCreateFeedback.textContent = "";
  userPasswordInput.type = "password";
  const toggle = userCreateForm.querySelector(".password-toggle");
  toggle.setAttribute("aria-label", "Показать пароль");
  toggle.setAttribute("aria-pressed", "false");
  userCreateOpen.focus({ preventScroll: true });
});

userCreateForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (creatingUser) return;
  creatingUser = true;
  userCreateSubmit.disabled = true;
  userCreateCancelButtons.forEach((button) => { button.disabled = true; });
  userCreateFeedback.textContent = "";
  const permissions = permissionInputs.filter((input) => input.checked).map((input) => input.value);
  try {
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: userFioInput.value, password: userPasswordInput.value, permissions,
        ...(userPositionInput.value ? { positionId: userPositionInput.value } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(await messageFor(response, "Не удалось создать пользователя."));
    userCreateDialog.close();
    usersFeedback.textContent = "Пользователь создан.";
    usersFeedback.dataset.state = "success";
    try {
      await loadUsers();
    } catch {
      usersFeedback.textContent = "Пользователь создан, но не удалось обновить список. Обновите страницу.";
      delete usersFeedback.dataset.state;
    }
  } catch (error) {
    userCreateFeedback.textContent = error instanceof Error && error.name !== "TimeoutError"
      ? error.message : "Не удалось создать пользователя. Повторите попытку.";
  } finally {
    creatingUser = false;
    userCreateSubmit.disabled = false;
    userCreateCancelButtons.forEach((button) => { button.disabled = false; });
  }
});

logoutButton?.addEventListener("click", async () => {
  stopPresenceHeartbeat();
  await fetch("/api/auth/logout", { method: "POST" });
  window.location.reload();
});

loginForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginButton.disabled = true;
  loginFeedback.textContent = "";
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: fioInput.value, password: passwordInput.value }),
    });
    if (!response.ok) {
      loginFeedback.textContent = await messageFor(response, "Не удалось войти.");
      return;
    }
    window.location.reload();
  } finally {
    loginButton.disabled = false;
  }
});

const SESSION_RETRY_DELAYS_MS = [400, 800, 1500];

const fetchSessionWithRetry = async () => {
  for (let attempt = 0; attempt <= SESSION_RETRY_DELAYS_MS.length; attempt += 1) {
    let response;
    try {
      response = await fetch("/api/auth/session", { cache: "no-store" });
    } catch (error) {
      if (attempt < SESSION_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, SESSION_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw error;
    }
    if (!response.ok) {
      if (response.status >= 500 && attempt < SESSION_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, SESSION_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw new Error(`HTTP ${response.status}`);
    }
    try {
      const payload = await response.json();
      if (!payload || typeof payload !== "object" || typeof payload.enabled !== "boolean") {
        throw new Error("Invalid session payload");
      }
      return payload;
    } catch (error) {
      if (attempt < SESSION_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, SESSION_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Session fetch exhausted");
};

const bootstrap = async () => {
  try {
    const payload = await fetchSessionWithRetry();
    if (!payload.enabled) {
      applyAccess({ isAdmin: true, permissions: ["markup", "applicability", "repairs"] });
      return;
    }
    if (!payload.user) {
      try { await loadLoginUsers(); } catch { /* Login still works without suggestions. */ }
      authScreen.hidden = false;
      document.body.classList.add("auth-required");
      return;
    }
    applyAccess(payload.user);
    if (payload.user.isAdmin) {
      try { await loadUsers(); } catch (error) { usersFeedback.textContent = error instanceof Error ? error.message : "Не удалось загрузить пользователей."; }
    }
  } catch {
    authScreen.hidden = false;
    document.body.classList.add("auth-required");
    loginFeedback.textContent = "Сервер авторизации недоступен.";
  }
};

void bootstrap();
