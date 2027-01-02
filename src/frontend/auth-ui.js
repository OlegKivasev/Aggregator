import { setupUserListOrder } from "./user-list-order.js";
import { setupUserPositions } from "./user-positions-ui.js?v=positions-sections-17";
import { reportClientDeviceHintOnce, setupDeviceAccessUi } from "./device-access-ui.js?v=device-gate-2";
import { getPricingAccess } from "./pricing-access.js";

const authScreen = document.querySelector("#auth-screen");
const loginForm = document.querySelector("#auth-login-form");
const totpForm = document.querySelector("#auth-totp-form");
const totpUserLabel = document.querySelector("#auth-totp-user");
const totpCodeInput = document.querySelector("#auth-totp-code");
const totpSubmitButton = document.querySelector("#auth-totp-submit");
const totpBackButton = document.querySelector("#auth-totp-back");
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
const usersAuthHistoryAllButton = document.querySelector("#users-auth-history-all");
const userCreateForm = document.querySelector("#user-create-form");
const userCreateDialog = document.querySelector("#user-create-dialog");
const userCreateOpen = document.querySelector("#user-create-open");
const userCreateSubmit = document.querySelector("#user-create-submit");
const userCreateFeedback = document.querySelector("#user-create-feedback");
const userCreateCancelButtons = [...document.querySelectorAll("[data-user-create-cancel]")];
const userFioInput = document.querySelector("#user-fio");
const userPasswordInput = document.querySelector("#user-password");
const userPositionInput = document.querySelector("#user-position");
const userCreatePositionPerms = document.querySelector("#user-create-position-perms");
const userAutoRmkShiftInput = document.querySelector("#user-auto-rmk-shift");
const SECTION_PERMISSIONS = [
  { value: "markup", label: "Проценка" },
  { value: "applicability", label: "Применимость" },
  { value: "nomenclature", label: "Номенклатура" },
  { value: "purchasing", label: "Закупки" },
  { value: "sales", label: "Продажи / РМК (Касса)" },
  { value: "customers", label: "Покупатели" },
  { value: "money", label: "Деньги" },
  { value: "personnel", label: "Компания" },
  { value: "repairs", label: "Заказ-наряды" },
  { value: "tasks", label: "Задачи" },
];
const userTotpDialog = document.querySelector("#user-totp-dialog");
const userTotpSubtitle = document.querySelector("#user-totp-subtitle");
const userTotpWarning = document.querySelector("#user-totp-warning");
const userTotpQr = document.querySelector("#user-totp-qr");
const userTotpSecret = document.querySelector("#user-totp-secret");
const userTotpCopyButton = document.querySelector("#user-totp-copy");
const userTotpConfirmForm = document.querySelector("#user-totp-confirm-form");
const userTotpConfirmCode = document.querySelector("#user-totp-confirm-code");
const userTotpConfirmSubmit = document.querySelector("#user-totp-confirm-submit");
const userTotpFeedback = document.querySelector("#user-totp-feedback");
const userTotpCloseButtons = [...document.querySelectorAll("[data-user-totp-close]")];
const userAuthHistoryDialog = document.querySelector("#user-auth-history-dialog");
const userAuthHistoryTitle = document.querySelector("#user-auth-history-title");
const userAuthHistorySubtitle = document.querySelector("#user-auth-history-subtitle");
const userAuthHistoryRefresh = document.querySelector("#user-auth-history-refresh");
const userAuthHistoryFilters = document.querySelector("#user-auth-history-filters");
const userAuthHistoryFeedback = document.querySelector("#user-auth-history-feedback");
const userAuthHistoryList = document.querySelector("#user-auth-history-list");
const userAuthHistoryCount = document.querySelector("#user-auth-history-count");
const userAuthHistoryMore = document.querySelector("#user-auth-history-more");
const userAuthHistoryCloseButtons = [...document.querySelectorAll("[data-user-auth-history-close]")];

const messageFor = async (response, fallback) => {
  try {
    const payload = await response.json();
    return typeof payload?.message === "string" ? payload.message : fallback;
  } catch {
    return fallback;
  }
};

const positionsUi = setupUserPositions(messageFor, {
  onPositionsChanged: () => {
    updateCreatePositionPreview();
    if (window.aggregatorAuthState?.user?.isAdmin) {
      void loadUsers().catch(() => {});
    }
  },
});

const renderPositionPermissionsPreview = (el, { isAdmin = false, positionId = "", legacyPermissions = [] } = {}) => {
  if (!el) return;
  if (isAdmin) {
    el.dataset.tone = "admin";
    el.textContent = "Администратор — полный доступ ко всем разделам.";
    return;
  }
  if (positionId) {
    const text = positionsUi.formatPositionPermissionsText(positionId);
    if (text) {
      el.dataset.tone = "active";
      el.textContent = `Разделы должности: ${text}`;
    } else {
      el.dataset.tone = "empty";
      el.textContent = "В выбранной должности разделы ещё не включены — отметьте их в «Должностях».";
    }
    return;
  }
  if (Array.isArray(legacyPermissions) && legacyPermissions.length > 0) {
    const labels = legacyPermissions.map((perm) => PERMISSION_LABELS[perm] ?? perm).join(", ");
    el.dataset.tone = "empty";
    el.textContent = `Должность не выбрана (старые права: ${labels}). Выберите должность — при сохранении «Без должности» доступ к разделам закроется.`;
    return;
  }
  el.dataset.tone = "empty";
  el.textContent = "Должность не выбрана — доступ к разделам закрыт. Выберите должность выше (разделы настраиваются в «Должностях»).";
};

function updateCreatePositionPreview() {
  renderPositionPermissionsPreview(userCreatePositionPerms, { positionId: userPositionInput?.value ?? "" });
}
userPositionInput?.addEventListener("change", updateCreatePositionPreview);
const deviceAccessUi = setupDeviceAccessUi(messageFor);
void reportClientDeviceHintOnce();

const accessLabel = (user) => user.isAdmin ? "Администратор" : user.permissions.map((permission) => ({
  markup: "Проценка", applicability: "Применимость", repairs: "Заказ-наряды", nomenclature: "Номенклатура", purchasing: "Закупки", sales: "Продажи / РМК (Касса)", customers: "Покупатели", money: "Деньги", personnel: "Компания", tasks: "Задачи",
}[permission] ?? permission)).join(", ") || "Нет доступа";

const SHORT_MONTHS_RU = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const pad2 = (value) => String(value).padStart(2, "0");

const formatExactDateTime = (date) => `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

const formatExactDateTimeWithSeconds = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso ?? "");
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
};

const formatUserAgentSummary = (ua) => {
  if (typeof ua !== "string" || !ua.trim()) return "";
  let browser = "Браузер";
  if (/YaBrowser\//i.test(ua)) browser = "Яндекс.Браузер";
  else if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";
  let os = "";
  if (/iPhone|iPad|iPod/i.test(ua)) os = /iPad/i.test(ua) ? "iPad" : "iPhone";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  return os ? `${browser} · ${os}` : browser;
};

const AUTH_EVENT_META = {
  login_success: { label: "Успешный вход", badge: "Вход", tone: "ok", itemClass: "" },
  login_failed: { label: "Неудачный вход", badge: "Ошибка", tone: "fail", itemClass: "auth-history-item--failure" },
  login_2fa_required: { label: "Запрошен код 2FA", badge: "2FA", tone: "info", itemClass: "auth-history-item--security" },
  login_2fa_failed: { label: "Неверный код 2FA", badge: "Ошибка 2FA", tone: "fail", itemClass: "auth-history-item--failure" },
  login_rate_limited: { label: "Блокировка входа", badge: "Лимит", tone: "fail", itemClass: "auth-history-item--failure" },
  logout: { label: "Выход из аккаунта", badge: "Выход", tone: "warn", itemClass: "auth-history-item--logout" },
  auto_logout: { label: "Автовыход по расписанию", badge: "Автовыход", tone: "warn", itemClass: "auth-history-item--logout" },
  auto_shift_closed: { label: "Автозакрытие смены", badge: "Смена", tone: "info", itemClass: "auth-history-item--security" },
  force_logout: { label: "Принудительный выход", badge: "Сброс сессий", tone: "warn", itemClass: "auth-history-item--logout" },
  totp_enabled: { label: "Подключён Google Authenticator", badge: "2FA вкл", tone: "info", itemClass: "auth-history-item--security" },
  totp_reset: { label: "Перевыпущен Google Authenticator", badge: "2FA обновл", tone: "info", itemClass: "auth-history-item--security" },
  totp_disabled: { label: "Отключён Google Authenticator", badge: "2FA выкл", tone: "warn", itemClass: "auth-history-item--security" },
  auto_logout_schedule_updated: { label: "Изменено расписание автовыхода", badge: "Расписание", tone: "info", itemClass: "auth-history-item--security" },
  ip_restrictions_updated: { label: "Изменены ограничения по IP", badge: "IP-доступ", tone: "info", itemClass: "auth-history-item--security" },
  device_gate_toggled: { label: "Изменён скрытый режим устройств", badge: "Шлюз", tone: "info", itemClass: "auth-history-item--security" },
  device_pending_requested: { label: "Запрос доступа нового устройства", badge: "Заявка", tone: "warn", itemClass: "auth-history-item--security" },
  device_approved: { label: "Подтверждено устройство", badge: "Устройство", tone: "ok", itemClass: "auth-history-item--security" },
  device_rejected: { label: "Отклонён запрос устройства", badge: "Отклонено", tone: "fail", itemClass: "auth-history-item--failure" },
  device_revoked: { label: "Отозван доступ устройства", badge: "Отзыв", tone: "warn", itemClass: "auth-history-item--security" },
  device_invite_created: { label: "Создана одноразовая ссылка", badge: "Инвайт", tone: "info", itemClass: "auth-history-item--security" },
  device_invite_used: { label: "Вход по одноразовой ссылке", badge: "Инвайт", tone: "ok", itemClass: "auth-history-item--security" },
  device_master_enrolled: { label: "Вход по аварийной мастер-ссылке", badge: "Мастер-ключ", tone: "info", itemClass: "auth-history-item--security" },
  device_link_rotated: { label: "Обновлена секретная ссылка доступа", badge: "Ротация", tone: "info", itemClass: "auth-history-item--security" },
  device_user_mismatch: { label: "Попытка входа с чужого устройства", badge: "Чужое устр.", tone: "fail", itemClass: "auth-history-item--failure" },
};

const PERMISSION_LABELS = {
  markup: "Проценка",
  applicability: "Применимость",
  repairs: "Заказ-наряды",
  nomenclature: "Номенклатура",
  purchasing: "Закупки",
  sales: "Продажи / РМК (Касса)",
  customers: "Покупатели",
  money: "Деньги",
  personnel: "Компания",
  tasks: "Задачи",
};
const DEFAULT_REMOTE_IP_PERMISSIONS = ["markup", "nomenclature"];
let currentAdminRequestIp = "";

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
let currentAccessFingerprint = null;

const ACTIVE_USER_STORAGE_KEY = "autoservice.activeUserId";
const JUST_LOGGED_IN_STORAGE_KEY = "autoservice.justLoggedIn";
const USER_SCOPED_CACHE_KEYS = [
  "autoservice.searchState",
  "autoservice.applicabilityState",
  "autoservice.activeFunction",
  "autoservice.searchHistory",
  "autoservice.applicabilitySearchHistory",
  "autoservice.cartTabs",
  "autoservice.cartTabs.shared",
  "aggregator_order_clipboard_v1",
  "autoservice.repairs-client-filter",
];

const purgeCrossAccountBrowserState = ({ suppressPagehideSave = false } = {}) => {
  if (suppressPagehideSave) {
    window.__aggregatorSuppressStateSave = true;
  }
  try {
    for (const key of USER_SCOPED_CACHE_KEYS) {
      window.localStorage.removeItem(key);
    }
    const draftKeys = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("autoservice.uiDraft.")) draftKeys.push(k);
    }
    for (const k of draftKeys) window.localStorage.removeItem(k);
    window.localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
  } catch { /* Ignore storage restrictions. */ }
  try {
    window.sessionStorage.clear();
  } catch { /* Ignore storage restrictions. */ }
  document.dispatchEvent(new CustomEvent("aggregator-clear-user-session-cache"));
};

const sendPresencePing = () => {
  if (document.visibilityState !== "visible") return;
  const now = Date.now();
  if (now - lastPresencePingAt < 30_000) return;
  lastPresencePingAt = now;
  fetch("/api/auth/ping", { method: "POST", cache: "no-store" })
    .then(async (response) => {
      if ((response.status === 401 || response.status === 404) && window.aggregatorAuthState?.user?.fio) {
        stopPresenceHeartbeat();
        purgeCrossAccountBrowserState({ suppressPagehideSave: true });
        window.location.reload();
        return;
      }
      if (!response.ok) return;
      const payload = await response.json().catch(() => null);
      if (typeof payload?.accessFingerprint === "string") {
        if (currentAccessFingerprint && currentAccessFingerprint !== payload.accessFingerprint) {
          currentAccessFingerprint = payload.accessFingerprint;
          const sessionResp = await fetch("/api/auth/session", { cache: "no-store" }).catch(() => null);
          const sessionPayload = await sessionResp?.json().catch(() => null);
          if (sessionPayload?.user) applyAccess(sessionPayload.user);
        } else {
          currentAccessFingerprint = payload.accessFingerprint;
        }
      }
    })
    .catch(() => {});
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

const applyAccess = (user, options = {}) => {
  const justLoggedIn = Boolean(options?.justLoggedIn);
  const justLoggedInRmk = Boolean(options?.justLoggedInRmk);
  window.aggregatorAuthState = { ready: true, user, justLoggedIn, justLoggedInRmk };
  if (justLoggedInRmk) {
    window.__aggregatorRmkPromptOpenShift = true;
  }
  const isAuthenticated = typeof user?.fio === "string" && user.fio.length > 0;
  const canMarkup = user?.isAdmin || user?.permissions?.includes("markup");
  const canApplicability = user?.isAdmin || user?.permissions?.includes("applicability");
  const canRepairs = user?.isAdmin || user?.permissions?.includes("repairs");
  const canNomenclature = user?.isAdmin || user?.permissions?.includes("nomenclature");
  const canPurchase = user?.isAdmin || user?.permissions?.includes("purchasing");
  const canSales = user?.isAdmin || user?.permissions?.includes("sales");
  const canCustomers = user?.isAdmin || user?.permissions?.includes("customers");
  const canMoney = user?.isAdmin || user?.permissions?.includes("money");
  const canPersonnel = user?.isAdmin || user?.permissions?.includes("personnel");
  const canTasks = Boolean(user?.isAdmin || user?.permissions?.includes("tasks"));
  const canDailyReports = Boolean(user?.isAdmin || user?.dailyReportsSettings?.canView === true);
  const canEmployees = Boolean(canPersonnel || user?.employeesSettings?.canView === true);
  const singleForm = !user?.isAdmin && (user?.permissions?.length ?? 0) + (canDailyReports && !canPersonnel ? 1 : 0) + (canEmployees && !canPersonnel ? 1 : 0) === 1;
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
  const labelPrintingTab = document.querySelector("#label-printing-function-tab");
  const customersTab = document.querySelector("#customers-function-tab");
  const vehiclePartsTab = document.querySelector("#vehicle-parts-function-tab");
  const moneyTab = document.querySelector("#money-function-tab");
  const personnelTab = document.querySelector("#personnel-function-tab");
  const employeesTab = document.querySelector("#employees-function-tab");
  const dailyReportsTab = document.querySelector("#daily-reports-function-tab");
  const salaryTab = document.querySelector("#salary-function-tab");
  const tasksTab = document.querySelector("#tasks-function-tab");
  const markupSection = document.querySelector("#markup-function");
  const applicabilitySection = document.querySelector("#applicability-function");
  const repairsSection = document.querySelector("#repairs-function");
  const nomenclatureSection = document.querySelector("#nomenclature-function");
  const purchasingSection = document.querySelector("#purchasing-function");
  const salesSection = document.querySelector("#sales-function");
  const rmkSection = document.querySelector("#rmk-function");
  const batteriesSection = document.querySelector("#batteries-function");
  const customersSection = document.querySelector("#customers-function");
  const moneySection = document.querySelector("#money-function");
  const personnelSection = document.querySelector("#personnel-function");
  const employeesSection = document.querySelector("#employees-function");
  const dailyReportsSection = document.querySelector("#daily-reports-function");
  const salarySection = document.querySelector("#salary-function");
  const tasksSection = document.querySelector("#tasks-function");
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
  if (labelPrintingTab) labelPrintingTab.hidden = true;
  const cartTab = document.querySelector("#cart-function-tab");
  const historyTab = document.querySelector("#history-function-tab");
  if (cartTab) cartTab.hidden = true;
  if (historyTab) historyTab.hidden = true;
  if (customersTab) customersTab.hidden = !canCustomers;
  const canVehicleParts = Boolean(canCustomers || canRepairs || canNomenclature);
  if (vehiclePartsTab) vehiclePartsTab.hidden = !canVehicleParts;
  if (moneyTab) moneyTab.hidden = !canMoney;
  if (personnelTab) personnelTab.hidden = !canPersonnel;
  if (employeesTab) employeesTab.hidden = !(canEmployees && !canPersonnel);
  if (dailyReportsTab) dailyReportsTab.hidden = !(canDailyReports && !canPersonnel);
  if (salaryTab) salaryTab.hidden = true;
  if (tasksTab) tasksTab.hidden = !canTasks;
  const tasksTopbar = document.querySelector("#tasks-topbar-trigger");
  if (tasksTopbar && !canTasks) tasksTopbar.hidden = true;
  document.querySelectorAll('[data-company-tab="employees"]').forEach((btn) => {
    btn.hidden = !canEmployees;
  });
  document.querySelectorAll('[data-company-tab="daily-reports"]').forEach((btn) => {
    btn.hidden = !canDailyReports;
  });
  document.querySelectorAll('[data-company-tab="salary"], [data-company-tab="personnel"]').forEach((btn) => {
    btn.hidden = !canPersonnel;
  });
  if (markupSection) markupSection.hidden = !canMarkup;
  if (applicabilitySection) applicabilitySection.hidden = !canApplicability;
  if (repairsSection) repairsSection.hidden = !canRepairs;
  if (nomenclatureSection) nomenclatureSection.hidden = !canNomenclature;
  if (purchasingSection) purchasingSection.hidden = !canPurchase;
  if (salesSection) salesSection.hidden = !canSales;
  if (rmkSection && !canSales) rmkSection.hidden = true;
  if (batteriesSection && !canNomenclature) batteriesSection.hidden = true;
  const labelPrintingSection = document.querySelector("#label-printing-function");
  if (labelPrintingSection && !canNomenclature) labelPrintingSection.hidden = true;
  const cartSection = document.querySelector("#cart-function");
  const historySection = document.querySelector("#history-function");
  if (customersSection) customersSection.hidden = !canCustomers;
  const vehiclePartsSection = document.querySelector("#vehicle-parts-function");
  if (vehiclePartsSection && !canVehicleParts) vehiclePartsSection.hidden = true;
  if (moneySection) moneySection.hidden = !canMoney;
  if (personnelSection) personnelSection.hidden = !canPersonnel;
  if (employeesSection && !canEmployees) employeesSection.hidden = true;
  if (dailyReportsSection && !canDailyReports) dailyReportsSection.hidden = true;
  if (salarySection && !canPersonnel) salarySection.hidden = true;
  if (tasksSection && !canTasks) tasksSection.hidden = true;
  document.querySelectorAll("[data-admin-only]").forEach((element) => { element.hidden = !user?.isAdmin; });
  const pricingAccess = getPricingAccess(user);
  if (cartSection && !pricingAccess.canUseCart) cartSection.hidden = true;
  if (historySection && !pricingAccess.canViewOrderHistory) historySection.hidden = true;
  document.body.classList.toggle("pricing-no-cart", !pricingAccess.canUseCart);
  document.body.classList.toggle("pricing-no-garage", !pricingAccess.canUseGarage);
  document.body.classList.toggle("view-only-session", Boolean(!user?.isAdmin && user?.readOnly));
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
  } else if (justLoggedInRmk && rmkTab && !rmkTab.hidden) {
    rmkTab.click();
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
    const securityChips = document.createElement("div");
    securityChips.className = "users-list__security-chips";
    const updateSecurityChips = () => {
      securityChips.replaceChildren();
      if (user.totpEnabled) {
        const chip = document.createElement("span");
        chip.className = "users-list__chip users-list__chip--2fa";
        chip.textContent = "2FA: Google Authenticator";
        securityChips.append(chip);
      }
      if (user.autoLogoutTime) {
        const chip = document.createElement("span");
        chip.className = "users-list__chip users-list__chip--logout";
        chip.textContent = `Автовыход: ${user.autoLogoutTime}`;
        securityChips.append(chip);
      }
      if (user.autoRmkShift) {
        const chip = document.createElement("span");
        chip.className = "users-list__chip users-list__chip--2fa";
        chip.textContent = "Автосмена РМК";
        securityChips.append(chip);
      }
      if (!user.isAdmin && user.ipRestrictions?.enabled) {
        const chip = document.createElement("span");
        chip.className = "users-list__chip users-list__chip--ip";
        const ipCount = Array.isArray(user.ipRestrictions.allowedIps) ? user.ipRestrictions.allowedIps.length : 0;
        const remoteCount = Array.isArray(user.ipRestrictions.remotePermissions) ? user.ipRestrictions.remotePermissions.length : 0;
        const remoteLabel = user.ipRestrictions.remoteReadOnly !== false ? "дома: 1С только просмотр" : `дома: ${remoteCount} разд.`;
        chip.textContent = `IP-доступ (${ipCount} IP · ${remoteLabel})`;
        securityChips.append(chip);
      }
    };
    updateSecurityChips();
    info.append(titleRow, positionSummary, oneCSummary, permissions, securityChips);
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
      <div class="user-position-perms-box" data-user-position-perms aria-live="polite"></div>
      <div class="users-security-card" data-user-security-card>
        <button type="button" class="users-security-card__header" data-user-security-toggle aria-expanded="false">
          <span class="users-security-card__title">${user.isAdmin ? "Безопасность, 2FA и автовыход" : "Безопасность, доступ по IP, 2FA и автовыход"}</span>
          <span class="users-security-card__status" data-user-totp-status></span>
        </button>
        <div class="users-security-card__body" data-user-security-body hidden>
          ${user.isAdmin ? "" : `
          <div class="users-ip-access-box" data-user-ip-box>
            <label class="users-ip-access-box__toggle">
              <input type="checkbox" name="ipRestrictionsEnabled">
              <span>Ограничить полный доступ рабочими IP-адресами</span>
            </label>
            <p class="settings-drawer__hint users-ip-access-box__hint">На рабочих IP доступны все выданные сотруднику разделы (включая «Заказ-наряды» и «РМК (Касса)»). Вне рабочих IP открываются только отмеченные ниже разделы — если «Продажи / РМК (Касса)» не отмечена, касса РМК скрыта и смена не открывается; в «Проценке» работает весь настроенный в должности функционал (корзина, заказы поставщикам, история заказов, уведомления, гараж).</p>
            <div class="users-ip-access-box__details" data-user-ip-details hidden>
              <label class="field users-ip-access-box__field">
                <span>Рабочие IP-адреса или подсети CIDR (через запятую или с новой строки)</span>
                <textarea name="ipAllowedIps" rows="2" placeholder="Например: 85.113.10.25 или 192.168.1.0/24"></textarea>
              </label>
              <div class="users-ip-access-box__suggestions" data-user-ip-suggestions></div>
              <label class="users-ip-access-box__toggle users-ip-access-box__readonly">
                <input type="checkbox" name="ipRemoteReadOnly" checked>
                <span>Вне рабочих IP (дома) — только просмотр данных 1С (запретить изменение номенклатуры и документов 1С)</span>
              </label>
              <div class="users-ip-access-box__perms-wrap">
                <span class="users-ip-access-box__perms-title">Разделы, доступные вне рабочих IP (дома):</span>
                <div class="users-ip-access-box__perms" data-user-ip-remote-perms></div>
              </div>
            </div>
          </div>`}
          <div class="users-auto-logout-row">
            <label class="users-auto-logout-row__toggle">
              <input type="checkbox" name="autoLogoutEnabled">
              <span>Автовыход ежедневно в</span>
            </label>
            <input class="users-auto-logout-row__time" type="time" name="autoLogoutTime" value="00:00" aria-label="Время автоматического выхода" title="Завершает все сессии сотрудника со всех устройств ежедневно в это время (Самара, UTC+4)">
            <button class="btn btn-light users-auto-logout-row__preset" type="button" data-auto-logout-midnight title="Установить выход в полночь (00:00)">00:00</button>
            <span class="users-auto-logout-row__tz">Самара, со всех устройств</span>
          </div>
          <label class="users-ip-access-box__toggle users-auto-rmk-shift-toggle">
            <input type="checkbox" name="autoRmkShift">
            <span>Автосмена РМК: при входе открывать кассу и спрашивать смену, при выходе и автовыходе закрывать смену</span>
          </label>
          <div class="users-security-card__actions">
            <button class="btn btn-light" type="button" data-user-totp-setup></button>
            <button class="btn btn-light" type="button" data-user-totp-disable hidden>Отключить 2FA</button>
            <button class="btn btn-light" type="button" data-user-auth-history>История входов</button>
            <button class="btn btn-light" type="button" data-user-logout-all>Выйти со всех устройств</button>
          </div>
        </div>
      </div>
      <div class="auth-actions"><button class="btn btn-primary" type="submit">Сохранить</button></div>
      <p class="auth-feedback" role="status" aria-live="polite"></p>`;
    const fioInput = form.elements.namedItem("fio");
    fioInput.value = user.fio;
    const positionInput = form.elements.namedItem("positionId");
    const positionPermsBox = form.querySelector("[data-user-position-perms]");
    positionsUi.fillSelect(positionInput, user.positionId);
    const syncPositionPermsBox = () => {
      renderPositionPermissionsPreview(positionPermsBox, {
        isAdmin: user.isAdmin,
        positionId: positionInput.value,
        legacyPermissions: !positionInput.value && !user.positionId ? user.permissions : [],
      });
    };
    syncPositionPermsBox();
    positionInput.addEventListener("change", syncPositionPermsBox);
    const oneCUserSelect = form.elements.namedItem("oneCUserId");
    const oneCUserHint = form.querySelector("[data-onec-user-hint]");
    if (oneCUserSelect) {
      fillOneCUserSelect(oneCUserSelect, cachedOneCUsers ?? [], user.oneCUser ?? null);
    }
    const autoLogoutEnabledInput = form.elements.namedItem("autoLogoutEnabled");
    const autoLogoutTimeInput = form.elements.namedItem("autoLogoutTime");
    const autoLogoutMidnightBtn = form.querySelector("[data-auto-logout-midnight]");
    const autoRmkShiftInput = form.elements.namedItem("autoRmkShift");
    const securityToggleBtn = form.querySelector("[data-user-security-toggle]");
    const securityBodyEl = form.querySelector("[data-user-security-body]");
    securityToggleBtn?.addEventListener("click", () => {
      const nextOpen = securityBodyEl.hidden;
      securityBodyEl.hidden = !nextOpen;
      securityToggleBtn.setAttribute("aria-expanded", String(nextOpen));
    });
    const syncAutoLogoutControls = () => {
      autoLogoutEnabledInput.checked = Boolean(user.autoLogoutTime);
      autoLogoutTimeInput.value = user.autoLogoutTime || "00:00";
      autoLogoutTimeInput.disabled = !autoLogoutEnabledInput.checked;
      if (autoRmkShiftInput) autoRmkShiftInput.checked = Boolean(user.autoRmkShift);
    };
    syncAutoLogoutControls();
    autoLogoutEnabledInput.addEventListener("change", () => {
      autoLogoutTimeInput.disabled = !autoLogoutEnabledInput.checked;
      if (autoLogoutEnabledInput.checked && !autoLogoutTimeInput.value) {
        autoLogoutTimeInput.value = "00:00";
      }
    });
    autoLogoutMidnightBtn.addEventListener("click", () => {
      autoLogoutEnabledInput.checked = true;
      autoLogoutTimeInput.disabled = false;
      autoLogoutTimeInput.value = "00:00";
    });
    const totpStatusEl = form.querySelector("[data-user-totp-status]");
    const totpSetupBtn = form.querySelector("[data-user-totp-setup]");
    const totpDisableBtn = form.querySelector("[data-user-totp-disable]");
    const authHistoryBtn = form.querySelector("[data-user-auth-history]");
    const logoutAllBtn = form.querySelector("[data-user-logout-all]");
    const ipEnabledInput = form.elements.namedItem("ipRestrictionsEnabled");
    const ipAllowedTextarea = form.elements.namedItem("ipAllowedIps");
    const ipRemoteReadOnlyInput = form.elements.namedItem("ipRemoteReadOnly");
    const ipDetailsBox = form.querySelector("[data-user-ip-details]");
    const ipSuggestionsBox = form.querySelector("[data-user-ip-suggestions]");
    const ipRemotePermsBox = form.querySelector("[data-user-ip-remote-perms]");

    const appendIpToken = (ipValue) => {
      if (!ipAllowedTextarea || !ipValue) return;
      const existing = ipAllowedTextarea.value
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!existing.includes(ipValue)) {
        existing.push(ipValue);
        ipAllowedTextarea.value = existing.join("\n");
      }
      renderIpSuggestionButtons();
    };

    const renderIpSuggestionButtons = () => {
      if (!ipSuggestionsBox || !ipAllowedTextarea) return;
      ipSuggestionsBox.replaceChildren();
      const entered = new Set(
        ipAllowedTextarea.value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean),
      );
      const candidates = [];
      if (currentAdminRequestIp && currentAdminRequestIp !== "unknown") {
        candidates.push({ ip: currentAdminRequestIp, label: `+ Текущий IP (${currentAdminRequestIp})` });
      }
      if (Array.isArray(user.recentIps)) {
        for (const ip of user.recentIps) {
          if (!ip || ip === currentAdminRequestIp) continue;
          candidates.push({ ip, label: `+ Вход сотрудника (${ip})` });
        }
      }
      for (const cand of candidates) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-light users-ip-suggest-btn";
        const already = entered.has(cand.ip);
        btn.disabled = already;
        btn.textContent = already ? `✓ ${cand.ip}` : cand.label;
        btn.addEventListener("click", () => appendIpToken(cand.ip));
        ipSuggestionsBox.append(btn);
      }
      ipSuggestionsBox.hidden = candidates.length === 0;
    };

    const syncIpRestrictionsControls = () => {
      if (user.isAdmin || !ipEnabledInput || !ipAllowedTextarea || !ipRemoteReadOnlyInput || !ipRemotePermsBox) return;
      const cfg = user.ipRestrictions;
      const enabled = Boolean(cfg?.enabled);
      ipEnabledInput.checked = enabled;
      ipAllowedTextarea.value = Array.isArray(cfg?.allowedIps) ? cfg.allowedIps.join("\n") : "";
      ipRemoteReadOnlyInput.checked = cfg ? cfg.remoteReadOnly !== false : true;
      if (ipDetailsBox) ipDetailsBox.hidden = !enabled;
      const remoteSet = new Set(
        Array.isArray(cfg?.remotePermissions) ? cfg.remotePermissions : DEFAULT_REMOTE_IP_PERMISSIONS,
      );
      ipRemotePermsBox.replaceChildren();
      for (const perm of SECTION_PERMISSIONS) {
        const permVal = perm.value;
        const lbl = document.createElement("label");
        lbl.className = "users-ip-perm-option";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = permVal;
        cb.checked = remoteSet.has(permVal);
        const txt = document.createElement("span");
        txt.textContent = PERMISSION_LABELS[permVal] || perm.label || permVal;
        lbl.append(cb, txt);
        ipRemotePermsBox.append(lbl);
      }
      renderIpSuggestionButtons();
    };
    syncIpRestrictionsControls();
    ipEnabledInput?.addEventListener("change", () => {
      if (ipDetailsBox) ipDetailsBox.hidden = !ipEnabledInput.checked;
      if (ipEnabledInput.checked) renderIpSuggestionButtons();
    });
    ipAllowedTextarea?.addEventListener("input", renderIpSuggestionButtons);

    const syncTotpUi = () => {
      const enabled = Boolean(user.totpEnabled);
      const ipActive = !user.isAdmin && Boolean(user.ipRestrictions?.enabled);
      totpStatusEl.textContent = [
        enabled ? "2FA: Вкл" : "2FA: Выкл",
        ipActive ? "IP: Вкл" : "",
      ].filter(Boolean).join(" · ");
      totpStatusEl.dataset.enabled = enabled ? "true" : "false";
      totpSetupBtn.textContent = enabled ? "Перевыпустить QR-код" : "Настроить Google Authenticator";
      totpDisableBtn.hidden = !enabled;
      updateSecurityChips();
    };
    syncTotpUi();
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
    const feedback = form.querySelector(".auth-feedback");
    const saveButton = form.querySelector('[type="submit"]');
    const actions = form.querySelector(".auth-actions");
    totpSetupBtn.addEventListener("click", () => {
      void openUserTotpSetup(user, (updatedUser) => {
        Object.assign(user, updatedUser);
        syncTotpUi();
        applyPresenceElement(presenceBadge, presenceText, user);
        const allUsers = [...userPresenceBindings.values()].map((entry) => entry.user);
        updateOnlineSummary(allUsers);
        feedback.textContent = "Google Authenticator (2FA) активирован.";
        feedback.dataset.state = "success";
      });
    });
    totpDisableBtn.addEventListener("click", async () => {
      if (!window.confirm(`Отключить двухфакторную аутентификацию Google Authenticator для «${user.fio}»?`)) return;
      totpDisableBtn.disabled = true;
      feedback.textContent = "";
      delete feedback.dataset.state;
      try {
        const response = await fetch("/api/users/totp/disable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: user.id }),
        });
        if (!response.ok) throw new Error(await messageFor(response, "Не удалось отключить 2FA."));
        const payload = await response.json();
        Object.assign(user, payload.user);
        syncTotpUi();
        feedback.textContent = "Двухфакторная аутентификация отключена.";
        feedback.dataset.state = "success";
      } catch (error) {
        feedback.textContent = error instanceof Error ? error.message : "Не удалось отключить 2FA.";
      } finally {
        totpDisableBtn.disabled = false;
      }
    });
    authHistoryBtn.addEventListener("click", () => {
      void openUserAuthHistory({ userId: user.id, fio: user.fio });
    });
    logoutAllBtn.addEventListener("click", async () => {
      if (!window.confirm(`Завершить все активные сессии пользователя «${user.fio}» на всех устройствах?`)) return;
      logoutAllBtn.disabled = true;
      feedback.textContent = "";
      delete feedback.dataset.state;
      try {
        const response = await fetch("/api/users/logout-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: user.id }),
        });
        if (!response.ok) throw new Error(await messageFor(response, "Не удалось завершить сессии."));
        const payload = await response.json();
        if (payload?.user) {
          Object.assign(user, payload.user);
          applyPresenceElement(presenceBadge, presenceText, user);
          const allUsers = [...userPresenceBindings.values()].map((entry) => entry.user);
          updateOnlineSummary(allUsers);
        }
        const count = Number(payload?.revokedCount ?? 0);
        feedback.textContent = count > 0
          ? `Сессии завершены (${count}). Пользователю потребуется войти заново.`
          : "Активных сессий на других устройствах не найдено.";
        feedback.dataset.state = "success";
      } catch (error) {
        feedback.textContent = error instanceof Error ? error.message : "Не удалось завершить сессии.";
      } finally {
        logoutAllBtn.disabled = false;
      }
    });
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
          autoLogoutTime: autoLogoutEnabledInput.checked ? (autoLogoutTimeInput.value || "00:00") : null,
          autoRmkShift: Boolean(autoRmkShiftInput?.checked),
          ...(!user.isAdmin && ipEnabledInput ? {
            ipRestrictions: ipEnabledInput.checked
              ? {
                enabled: true,
                allowedIps: (ipAllowedTextarea?.value || "").split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean),
                remoteReadOnly: Boolean(ipRemoteReadOnlyInput?.checked),
                remotePermissions: ipRemotePermsBox
                  ? [...ipRemotePermsBox.querySelectorAll("input:checked")].map((el) => el.value)
                  : [...DEFAULT_REMOTE_IP_PERMISSIONS],
              }
              : null,
          } : {}),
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
        user.totpEnabled = payload.user.totpEnabled;
        user.autoLogoutTime = payload.user.autoLogoutTime;
        user.autoRmkShift = Boolean(payload.user.autoRmkShift);
        user.ipRestrictions = payload.user.ipRestrictions ?? null;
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
        syncPositionPermsBox();
        updateOneCSummary();
        syncAutoLogoutControls();
        syncIpRestrictionsControls();
        syncTotpUi();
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
  if (typeof payload.currentRequestIp === "string") {
    currentAdminRequestIp = payload.currentRequestIp;
  }
  if (payload.deviceGateSummary) {
    deviceAccessUi.applySummary(payload.deviceGateSummary);
  }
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
  updateCreatePositionPreview();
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
  try {
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: userFioInput.value, password: userPasswordInput.value,
        autoRmkShift: Boolean(userAutoRmkShiftInput?.checked),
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

let totpDialogState = null;

const renderQrSvgSafely = (container, svgMarkup) => {
  container.replaceChildren();
  if (typeof svgMarkup !== "string" || !svgMarkup.trim()) return;
  const parsed = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const svg = parsed.documentElement;
  if (svg && svg.tagName.toLowerCase() === "svg") {
    container.append(document.importNode(svg, true));
  }
};

const openUserTotpSetup = async (user, onConfirmed) => {
  if (!userTotpDialog) return;
  totpDialogState = { user, secret: "", onConfirmed };
  userTotpSubtitle.textContent = user.fio;
  userTotpWarning.hidden = !user.totpEnabled;
  userTotpWarning.textContent = user.totpEnabled
    ? "У пользователя уже включена 2FA. Пока вы не подтвердите новый код, продолжит действовать старый ключ."
    : "";
  userTotpQr.replaceChildren();
  userTotpSecret.textContent = "Генерация ключа…";
  userTotpConfirmCode.value = "";
  userTotpFeedback.textContent = "";
  delete userTotpFeedback.dataset.state;
  userTotpConfirmSubmit.disabled = true;
  if (!userTotpDialog.open) userTotpDialog.showModal();
  try {
    const response = await fetch("/api/users/totp/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: user.id }),
    });
    if (!response.ok) throw new Error(await messageFor(response, "Не удалось сгенерировать QR-код."));
    const payload = await response.json();
    if (!totpDialogState || totpDialogState.user.id !== user.id) return;
    totpDialogState.secret = payload.secret || "";
    userTotpSecret.textContent = payload.formattedSecret || payload.secret || "";
    renderQrSvgSafely(userTotpQr, payload.qrSvg);
    userTotpConfirmSubmit.disabled = false;
    userTotpConfirmCode.focus();
  } catch (error) {
    userTotpSecret.textContent = "";
    userTotpFeedback.textContent = error instanceof Error ? error.message : "Не удалось сгенерировать QR-код.";
  }
};

for (const button of userTotpCloseButtons) {
  button.addEventListener("click", () => userTotpDialog?.close());
}
userTotpDialog?.addEventListener("keydown", (event) => {
  if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
});
userTotpDialog?.addEventListener("close", () => {
  totpDialogState = null;
  userTotpConfirmCode.value = "";
  userTotpFeedback.textContent = "";
  delete userTotpFeedback.dataset.state;
});
userTotpCopyButton?.addEventListener("click", async () => {
  if (!totpDialogState?.secret) return;
  try {
    await navigator.clipboard.writeText(totpDialogState.secret);
    userTotpFeedback.textContent = "Ключ скопирован в буфер обмена.";
    userTotpFeedback.dataset.state = "success";
  } catch {
    userTotpFeedback.textContent = "Не удалось скопировать ключ. Выделите и скопируйте его вручную.";
    delete userTotpFeedback.dataset.state;
  }
});
userTotpConfirmForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!totpDialogState) return;
  userTotpConfirmSubmit.disabled = true;
  userTotpFeedback.textContent = "";
  delete userTotpFeedback.dataset.state;
  try {
    const response = await fetch("/api/users/totp/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: totpDialogState.user.id, code: userTotpConfirmCode.value }),
    });
    if (!response.ok) throw new Error(await messageFor(response, "Не удалось подтвердить код."));
    const payload = await response.json();
    const callback = totpDialogState.onConfirmed;
    userTotpDialog.close();
    if (callback && payload?.user) callback(payload.user);
  } catch (error) {
    userTotpFeedback.textContent = error instanceof Error ? error.message : "Не удалось подтвердить код.";
    userTotpConfirmCode.focus();
  } finally {
    userTotpConfirmSubmit.disabled = false;
  }
});

let authHistoryState = { userId: null, fio: "", category: "all", offset: 0, total: 0, loading: false };

const renderAuthHistoryItems = (events, append) => {
  if (!append) userAuthHistoryList.replaceChildren();
  if (!append && events.length === 0) {
    const empty = document.createElement("p");
    empty.className = "auth-history-empty";
    empty.textContent = "Событий по выбранному фильтру пока нет.";
    userAuthHistoryList.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const item of events) {
    const meta = AUTH_EVENT_META[item.eventType] ?? {
      label: item.eventType,
      badge: item.success ? "ОК" : "Ошибка",
      tone: item.success ? "ok" : "fail",
      itemClass: item.success ? "" : "auth-history-item--failure",
    };
    const card = document.createElement("article");
    card.className = `auth-history-item ${meta.itemClass}`.trim();
    const top = document.createElement("div");
    top.className = "auth-history-item__top";
    const title = document.createElement("div");
    title.className = "auth-history-item__title";
    const badge = document.createElement("span");
    badge.className = `auth-history-item__badge auth-history-item__badge--${meta.tone}`;
    badge.textContent = meta.badge;
    const label = document.createElement("span");
    label.textContent = authHistoryState.userId ? meta.label : `${item.fio} — ${meta.label}`;
    title.append(badge, label);
    const time = document.createElement("time");
    time.className = "auth-history-item__time";
    time.dateTime = item.createdAt;
    time.textContent = formatExactDateTimeWithSeconds(item.createdAt);
    top.append(title, time);
    const metaRow = document.createElement("div");
    metaRow.className = "auth-history-item__meta";
    if (item.details) {
      const detailsSpan = document.createElement("span");
      detailsSpan.textContent = item.details;
      metaRow.append(detailsSpan);
    }
    if (item.ip) {
      const ipSpan = document.createElement("span");
      ipSpan.textContent = `IP: ${item.ip}`;
      metaRow.append(ipSpan);
    }
    if (item.userAgent) {
      const uaSpan = document.createElement("span");
      uaSpan.textContent = formatUserAgentSummary(item.userAgent);
      uaSpan.title = item.userAgent;
      metaRow.append(uaSpan);
    }
    card.append(top);
    if (metaRow.childElementCount > 0) card.append(metaRow);
    fragment.append(card);
  }
  userAuthHistoryList.append(fragment);
};

const fetchUserAuthHistory = async ({ append = false } = {}) => {
  if (authHistoryState.loading) return;
  authHistoryState.loading = true;
  userAuthHistoryFeedback.textContent = "";
  userAuthHistoryRefresh.disabled = true;
  userAuthHistoryMore.disabled = true;
  const offset = append ? authHistoryState.offset : 0;
  const params = new URLSearchParams({
    category: authHistoryState.category,
    limit: "50",
    offset: String(offset),
  });
  if (authHistoryState.userId) params.set("userId", authHistoryState.userId);
  try {
    const response = await fetch(`/api/users/auth-history?${params.toString()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(await messageFor(response, "Не удалось загрузить историю входов."));
    const payload = await response.json();
    const events = Array.isArray(payload?.events) ? payload.events : [];
    authHistoryState.offset = offset + events.length;
    authHistoryState.total = Number(payload?.total ?? events.length);
    renderAuthHistoryItems(events, append);
    userAuthHistoryCount.textContent = authHistoryState.total > 0
      ? `Показано ${Math.min(authHistoryState.offset, authHistoryState.total)} из ${authHistoryState.total}`
      : "Записей: 0";
    userAuthHistoryMore.hidden = !payload?.hasMore;
  } catch (error) {
    userAuthHistoryFeedback.textContent = error instanceof Error ? error.message : "Не удалось загрузить историю входов.";
  } finally {
    authHistoryState.loading = false;
    userAuthHistoryRefresh.disabled = false;
    userAuthHistoryMore.disabled = false;
  }
};

const openUserAuthHistory = async ({ userId = null, fio = "" } = {}) => {
  if (!userAuthHistoryDialog) return;
  authHistoryState = { userId, fio, category: "all", offset: 0, total: 0, loading: false };
  userAuthHistoryTitle.textContent = userId ? `История входов: ${fio}` : "Журнал всех входов и авторизаций";
  userAuthHistorySubtitle.textContent = userId
    ? "Все попытки входа, 2FA, ручные и автоматические выходы, изменения безопасности"
    : "Общая история авторизаций по всем учётным записям";
  userAuthHistoryFilters?.querySelectorAll("[data-history-category]").forEach((btn) => {
    const active = btn.dataset.historyCategory === "all";
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  userAuthHistoryList.replaceChildren();
  userAuthHistoryCount.textContent = "Загрузка…";
  userAuthHistoryMore.hidden = true;
  if (!userAuthHistoryDialog.open) userAuthHistoryDialog.showModal();
  await fetchUserAuthHistory({ append: false });
};

usersAuthHistoryAllButton?.addEventListener("click", () => {
  void openUserAuthHistory({ userId: null, fio: "" });
});
userAuthHistoryRefresh?.addEventListener("click", () => {
  void fetchUserAuthHistory({ append: false });
});
userAuthHistoryMore?.addEventListener("click", () => {
  void fetchUserAuthHistory({ append: true });
});
userAuthHistoryFilters?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-history-category]");
  if (!button) return;
  const nextCategory = button.dataset.historyCategory || "all";
  if (nextCategory === authHistoryState.category) return;
  authHistoryState.category = nextCategory;
  userAuthHistoryFilters.querySelectorAll("[data-history-category]").forEach((btn) => {
    const active = btn === button;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  void fetchUserAuthHistory({ append: false });
});
for (const button of userAuthHistoryCloseButtons) {
  button.addEventListener("click", () => userAuthHistoryDialog?.close());
}
userAuthHistoryDialog?.addEventListener("keydown", (event) => {
  if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
});

logoutButton?.addEventListener("click", async () => {
  if (logoutButton.disabled) return;
  logoutButton.disabled = true;
  const originalLabel = logoutButton.textContent;
  logoutButton.textContent = "Выход…";
  stopPresenceHeartbeat();
  try {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  } finally {
    purgeCrossAccountBrowserState({ suppressPagehideSave: true });
    logoutButton.textContent = originalLabel;
    window.location.reload();
  }
});

let pendingTotpChallengeToken = null;

const resetLoginToPasswordStep = ({ keepFeedback = false } = {}) => {
  pendingTotpChallengeToken = null;
  if (totpForm) totpForm.hidden = true;
  if (loginForm) loginForm.hidden = false;
  if (totpCodeInput) totpCodeInput.value = "";
  if (!keepFeedback && loginFeedback) loginFeedback.textContent = "";
  passwordInput?.focus();
};

totpBackButton?.addEventListener("click", () => {
  resetLoginToPasswordStep();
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
    const payload = await response.json().catch(() => null);
    if (payload?.requiresTotp && typeof payload.challengeToken === "string") {
      pendingTotpChallengeToken = payload.challengeToken;
      if (totpUserLabel) totpUserLabel.textContent = payload.fio || fioInput.value.trim();
      loginForm.hidden = true;
      totpForm.hidden = false;
      totpCodeInput.value = "";
      totpCodeInput.focus();
      return;
    }
    try {
      window.sessionStorage.setItem(JUST_LOGGED_IN_STORAGE_KEY, "1");
    } catch { /* Ignore storage restrictions. */ }
    window.location.reload();
  } finally {
    loginButton.disabled = false;
  }
});

totpForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!pendingTotpChallengeToken) {
    resetLoginToPasswordStep();
    return;
  }
  totpSubmitButton.disabled = true;
  loginFeedback.textContent = "";
  try {
    const response = await fetch("/api/auth/login/totp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeToken: pendingTotpChallengeToken,
        code: totpCodeInput.value,
      }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      loginFeedback.textContent = typeof payload?.message === "string"
        ? payload.message
        : "Неверный код из Google Authenticator.";
      if (payload?.challengeExpired) {
        resetLoginToPasswordStep({ keepFeedback: true });
      } else {
        totpCodeInput.select();
        totpCodeInput.focus();
      }
      return;
    }
    try {
      window.sessionStorage.setItem(JUST_LOGGED_IN_STORAGE_KEY, "1");
    } catch { /* Ignore storage restrictions. */ }
    window.location.reload();
  } finally {
    totpSubmitButton.disabled = false;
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
      document.body.classList.remove("auth-required");
      applyAccess({ isAdmin: true, permissions: ["markup", "applicability", "repairs"] });
      return;
    }
    let previousActiveUserId = null;
    try {
      previousActiveUserId = window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    } catch { /* Ignore storage restrictions. */ }
    if (!payload.user) {
      if (previousActiveUserId) {
        purgeCrossAccountBrowserState();
      }
      document.body.classList.add("auth-required");
      authScreen.hidden = false;
      try { await loadLoginUsers(); } catch { /* Login still works without suggestions. */ }
      return;
    }
    let justLoggedIn = false;
    try {
      if (window.sessionStorage.getItem(JUST_LOGGED_IN_STORAGE_KEY) === "1") {
        justLoggedIn = true;
        window.sessionStorage.removeItem(JUST_LOGGED_IN_STORAGE_KEY);
      }
    } catch { /* Ignore storage restrictions. */ }
    if (previousActiveUserId && previousActiveUserId !== payload.user.id) {
      purgeCrossAccountBrowserState();
    }
    try {
      if (payload.user.id) window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, payload.user.id);
    } catch { /* Ignore storage restrictions. */ }
    const canOpenRmkOnLogin = justLoggedIn
      && Boolean(payload.user.autoRmkShift)
      && Boolean(payload.user.isAdmin || payload.user.permissions?.includes("sales"))
      && Boolean(payload.user.isAdmin || !payload.user.readOnly);
    document.body.classList.remove("auth-required");
    authScreen.hidden = true;
    applyAccess(payload.user, { justLoggedIn, justLoggedInRmk: canOpenRmkOnLogin });
    if (payload.user.isAdmin) {
      try { await loadUsers(); } catch (error) { usersFeedback.textContent = error instanceof Error ? error.message : "Не удалось загрузить пользователей."; }
    }
  } catch {
    document.body.classList.add("auth-required");
    authScreen.hidden = false;
    loginFeedback.textContent = "Сервер авторизации недоступен.";
  }
};

window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  fetch("/api/auth/session", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      if (payload?.enabled && !payload.user) {
        stopPresenceHeartbeat();
        purgeCrossAccountBrowserState({ suppressPagehideSave: true });
        document.body.classList.add("auth-required");
        if (authScreen) authScreen.hidden = false;
      }
    })
    .catch(() => {});
});

void bootstrap();
