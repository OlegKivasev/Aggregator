import {
  copyText,
  createUiKitSelect,
  dgConfirmDialog,
  ICONS,
  positionFloatingDropdown,
  svgIcon,
} from "./onec-ui-kit.js";

const pad2 = (n) => String(n).padStart(2, "0");

const formatDateTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const buildAccessUrl = (token) => `${window.location.origin}/access/${token}`;

const DEVICE_HINT_STORAGE_KEY = "autoservice.deviceHintSentV1";

export async function reportClientDeviceHintOnce() {
  try {
    const payload = {
      screenWidth: window.screen?.width || 0,
      screenHeight: window.screen?.height || 0,
      pixelRatio: window.devicePixelRatio || 1,
      maxTouchPoints: navigator.maxTouchPoints || 0,
    };
    if (navigator.userAgentData?.getHighEntropyValues) {
      try {
        const hi = await navigator.userAgentData.getHighEntropyValues(["model", "platform", "platformVersion"]);
        if (hi.model) payload.model = hi.model;
        if (hi.platform) payload.platform = hi.platform;
        if (hi.platformVersion) payload.platformVersion = hi.platformVersion;
      } catch {
        // High-entropy client hints unsupported or declined.
      }
    }
    const fingerprint = JSON.stringify(payload);
    try {
      if (window.sessionStorage.getItem(DEVICE_HINT_STORAGE_KEY) === fingerprint) return;
    } catch { /* Ignore storage restrictions. */ }
    const res = await fetch("/api/device-access/client-hint", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: fingerprint,
    });
    if (res.ok) {
      try {
        window.sessionStorage.setItem(DEVICE_HINT_STORAGE_KEY, fingerprint);
      } catch { /* Ignore storage restrictions. */ }
    }
  } catch {
    // Non-critical background hint.
  }
}

function createAllowedUsersPicker({
  ariaLabel = "Разрешённые учётные записи",
  users = [],
  valueIds = [],
  requiredAdminId = null,
} = {}) {
  const wrap = document.createElement("div");
  wrap.className = "dg-dropdown dg-uiselect device-users-picker";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "dg-select-btn";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  if (ariaLabel) trigger.setAttribute("aria-label", ariaLabel);

  const labelEl = document.createElement("span");
  labelEl.className = "dg-select-btn__label";
  const arrowEl = svgIcon(ICONS.chevronDown, "dg-select-btn__arrow");
  trigger.append(labelEl, arrowEl);

  const menu = document.createElement("div");
  menu.className = "dg-dropdown__menu dg-select-menu device-users-picker__menu";
  menu.hidden = true;
  wrap.append(trigger, menu);

  let currentUsers = Array.isArray(users) ? [...users] : [];
  let selectedSet = new Set(Array.isArray(valueIds) ? valueIds.filter(Boolean) : []);

  const validSelectedIds = () => {
    const known = new Set(currentUsers.map((u) => u.id));
    const list = [];
    for (const id of selectedSet) {
      if (known.has(id)) list.push(id);
    }
    return list;
  };

  const syncTriggerLabel = () => {
    const ids = validSelectedIds();
    if (ids.length === 0) {
      labelEl.textContent = "Все сотрудники (любая учётка)";
      trigger.title = "С этого устройства может войти любой сотрудник под своим паролем";
      return;
    }
    const names = ids
      .map((id) => currentUsers.find((u) => u.id === id)?.fio)
      .filter(Boolean);
    if (names.length === 1) {
      labelEl.textContent = `Только: ${names[0]}`;
      trigger.title = `Только: ${names[0]}`;
    } else if (names.length === 2) {
      labelEl.textContent = `Учётки (2): ${names.join(", ")}`;
      trigger.title = `Разрешённые учётки: ${names.join(", ")}`;
    } else {
      labelEl.textContent = `Учётки (${names.length}): ${names.slice(0, 2).join(", ")} +${names.length - 2}`;
      trigger.title = `Разрешённые учётки: ${names.join(", ")}`;
    }
  };

  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };

  const renderMenu = () => {
    const frag = document.createDocumentFragment();
    const ids = validSelectedIds();
    const isAll = ids.length === 0;

    const allRow = document.createElement("label");
    allRow.className = `device-users-picker__item device-users-picker__item--all${isAll ? " is-checked" : ""}`;
    const allCheck = document.createElement("input");
    allCheck.type = "checkbox";
    allCheck.checked = isAll;
    allCheck.addEventListener("change", () => {
      if (allCheck.checked) {
        selectedSet.clear();
        syncTriggerLabel();
        renderMenu();
      } else if (currentUsers.length > 0) {
        const firstId = requiredAdminId || currentUsers[0].id;
        selectedSet = new Set([firstId]);
        syncTriggerLabel();
        renderMenu();
      }
    });
    const allText = document.createElement("span");
    allText.textContent = "Все сотрудники (без ограничения по учёткам)";
    allRow.append(allCheck, allText);
    frag.append(allRow);

    const divider = document.createElement("div");
    divider.className = "device-users-picker__divider";
    frag.append(divider);

    const listBox = document.createElement("div");
    listBox.className = "device-users-picker__list";
    for (const user of currentUsers) {
      const checked = selectedSet.has(user.id);
      const row = document.createElement("label");
      row.className = `device-users-picker__item${checked ? " is-checked" : ""}`;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.dataset.userId = user.id;
      const isLockedSelfAdmin = Boolean(requiredAdminId && user.id === requiredAdminId && selectedSet.size > 0 && checked);
      if (isLockedSelfAdmin && selectedSet.size > 1) {
        cb.title = "На вашем текущем устройстве при выборе отдельных сотрудников ваша учётная запись остаётся включённой";
      }
      cb.addEventListener("change", () => {
        if (cb.checked) {
          selectedSet.add(user.id);
          if (requiredAdminId) selectedSet.add(requiredAdminId);
        } else {
          if (requiredAdminId && user.id === requiredAdminId && selectedSet.size > 1) {
            cb.checked = true;
            return;
          }
          selectedSet.delete(user.id);
        }
        syncTriggerLabel();
        renderMenu();
      });
      const nameSpan = document.createElement("span");
      nameSpan.className = "device-users-picker__name";
      nameSpan.textContent = user.isAdmin ? `${user.fio} (администратор)` : user.fio;
      row.append(cb, nameSpan);
      listBox.append(row);
    }
    frag.append(listBox);

    const foot = document.createElement("div");
    foot.className = "device-users-picker__footer";
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "btn btn-light device-users-picker__btn";
    clearBtn.textContent = "Разрешить всем";
    clearBtn.disabled = isAll;
    clearBtn.addEventListener("click", () => {
      selectedSet.clear();
      syncTriggerLabel();
      renderMenu();
    });

    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "btn btn-primary device-users-picker__btn";
    doneBtn.textContent = "Готово";
    doneBtn.addEventListener("click", () => {
      close();
      trigger.focus();
    });

    foot.append(clearBtn, doneBtn);
    frag.append(foot);
    menu.replaceChildren(frag);
  };

  const open = () => {
    renderMenu();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const minW = Math.max(250, Math.round(trigger.getBoundingClientRect().width));
    positionFloatingDropdown(menu, trigger, { minWidth: minW, maxWidth: 440, preferredMaxHeight: 340 });
  };

  const onDocPointerDown = (ev) => {
    if (!menu.hidden && !wrap.contains(ev.target)) close();
  };
  const onDocKeyDown = (ev) => {
    if (!menu.hidden && ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      trigger.focus();
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKeyDown, true);

  trigger.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (menu.hidden) open();
    else close();
  });

  syncTriggerLabel();

  return {
    el: wrap,
    trigger,
    menu,
    getValues: () => validSelectedIds(),
    setValues(nextIds) {
      selectedSet = new Set(Array.isArray(nextIds) ? nextIds.filter(Boolean) : []);
      syncTriggerLabel();
      if (!menu.hidden) renderMenu();
    },
    setUsers(nextUsers, nextIds) {
      currentUsers = Array.isArray(nextUsers) ? [...nextUsers] : [];
      if (nextIds !== undefined) {
        selectedSet = new Set(Array.isArray(nextIds) ? nextIds.filter(Boolean) : []);
      }
      syncTriggerLabel();
      if (!menu.hidden) renderMenu();
    },
    destroy() {
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
    },
  };
}

export function setupDeviceAccessUi(messageFor) {
  const openBtn = document.querySelector("#user-devices-open");
  const openBadge = document.querySelector("#user-devices-pending-badge");
  const dialog = document.querySelector("#user-devices-dialog");
  const refreshBtn = document.querySelector("#user-devices-refresh");
  const closeBtns = [...document.querySelectorAll("[data-user-devices-close]")];
  const feedbackEl = document.querySelector("#user-devices-feedback");

  const statusCard = document.querySelector("#user-devices-gate-card");
  const statusBadge = document.querySelector("#user-devices-gate-badge");
  const statusDesc = document.querySelector("#user-devices-gate-desc");
  const toggleGateBtn = document.querySelector("#user-devices-gate-toggle");

  const pendingSection = document.querySelector("#user-devices-pending-section");
  const pendingCountEl = document.querySelector("#user-devices-pending-count");
  const pendingList = document.querySelector("#user-devices-pending-list");

  const inviteForm = document.querySelector("#user-devices-invite-form");
  const inviteLabelInput = document.querySelector("#user-devices-invite-label");
  const inviteUserHost = document.querySelector("#user-devices-invite-user-host");
  const inviteTtlHost = document.querySelector("#user-devices-invite-ttl-host");
  const inviteSubmitBtn = document.querySelector("#user-devices-invite-submit");
  const inviteCreatedBox = document.querySelector("#user-devices-invite-created");
  const inviteCreatedInput = document.querySelector("#user-devices-invite-url");
  const inviteCopyBtn = document.querySelector("#user-devices-invite-copy");
  const activeInvitesWrap = document.querySelector("#user-devices-invites-wrap");
  const activeInvitesList = document.querySelector("#user-devices-invites-list");

  const requestLinkToggle = document.querySelector("#user-devices-request-enabled");
  const requestLinkInput = document.querySelector("#user-devices-request-url");
  const requestLinkCopyBtn = document.querySelector("#user-devices-request-copy");
  const requestLinkRotateBtn = document.querySelector("#user-devices-request-rotate");

  const masterStatusEl = document.querySelector("#user-devices-master-status");
  const masterGenerateBtn = document.querySelector("#user-devices-master-generate");
  const masterCreatedBox = document.querySelector("#user-devices-master-created");
  const masterUrlInput = document.querySelector("#user-devices-master-url");
  const masterCopyBtn = document.querySelector("#user-devices-master-copy");

  const approvedCountEl = document.querySelector("#user-devices-approved-count");
  const approvedList = document.querySelector("#user-devices-approved-list");

  if (!dialog) {
    return {
      applySummary() {},
    };
  }

  let snapshot = null;
  let knownUsers = [];
  let loading = false;
  let pollTimer = null;
  const activePickers = [];

  const cleanupPickers = () => {
    while (activePickers.length > 0) {
      activePickers.pop()?.destroy?.();
    }
  };

  const setFeedback = (msg, state = "") => {
    if (!feedbackEl) return;
    feedbackEl.textContent = msg || "";
    if (state) feedbackEl.dataset.state = state;
    else delete feedbackEl.dataset.state;
  };

  const applySummary = (summary) => {
    if (!openBadge || !summary) return;
    const pending = Number(summary.pendingCount ?? 0);
    if (pending > 0) {
      openBadge.textContent = String(pending);
      openBadge.hidden = false;
    } else {
      openBadge.textContent = "";
      openBadge.hidden = true;
    }
  };

  const inviteUsersPicker = createAllowedUsersPicker({
    ariaLabel: "Какие учётные записи смогут входить с этого устройства",
    users: [],
    valueIds: [],
  });
  inviteUserHost?.replaceChildren(inviteUsersPicker.el);

  const inviteTtlSelect = createUiKitSelect({
    ariaLabel: "Срок действия одноразовой ссылки",
    options: [
      { value: "15", label: "15 минут" },
      { value: "60", label: "1 час" },
      { value: "1440", label: "24 часа" },
      { value: "10080", label: "7 дней" },
    ],
    value: "60",
  });
  inviteTtlHost?.replaceChildren(inviteTtlSelect.el);

  const resolveBoundIds = (obj) => {
    if (Array.isArray(obj?.boundUserIds) && obj.boundUserIds.length > 0) {
      return obj.boundUserIds;
    }
    if (typeof obj?.boundUserId === "string" && obj.boundUserId) {
      return [obj.boundUserId];
    }
    return [];
  };

  const describeBoundUsers = (ids) => {
    if (!Array.isArray(ids) || ids.length === 0) {
      return { short: "Любой сотрудник", full: "Разрешён вход всем сотрудникам" };
    }
    const names = ids
      .map((id) => knownUsers.find((u) => u.id === id)?.fio)
      .filter(Boolean);
    if (names.length === 0) {
      return { short: `Выбрано учёток: ${ids.length}`, full: `Выбрано учёток: ${ids.length}` };
    }
    if (names.length === 1) {
      return { short: `Только: ${names[0]}`, full: `Разрешён вход только: ${names[0]}` };
    }
    if (names.length <= 3) {
      return {
        short: `Учётки (${names.length}): ${names.join(", ")}`,
        full: `Разрешённые учётки (${names.length}): ${names.join(", ")}`,
      };
    }
    return {
      short: `Учётки (${names.length}): ${names.slice(0, 2).join(", ")} +${names.length - 2}`,
      full: `Разрешённые учётки (${names.length}): ${names.join(", ")}`,
    };
  };

  const isInteractingWithList = () => {
    if (!dialog.open) return false;
    const active = document.activeElement;
    if (
      active
      && (pendingList?.contains(active) || approvedList?.contains(active))
      && (active.tagName === "INPUT" || active.getAttribute("aria-expanded") === "true")
    ) {
      return true;
    }
    if (approvedList?.querySelector(".device-card__edit:not([hidden])")) {
      return true;
    }
    return Boolean(dialog.querySelector(".dg-select-menu:not([hidden])"));
  };

  const renderGateHeader = (config) => {
    const enabled = Boolean(config?.enabled);
    if (statusCard) {
      statusCard.classList.toggle("is-enabled", enabled);
    }
    if (statusBadge) {
      statusBadge.textContent = enabled ? "Защита включена (сайт скрыт за 404)" : "Защита выключена (сайт открыт)";
      statusBadge.className = `device-gate-pill ${enabled ? "device-gate-pill--on" : "device-gate-pill--off"}`;
    }
    if (statusDesc) {
      statusDesc.textContent = enabled
        ? "Посторонние люди, поисковики и боты видят пустую страницу 404 Not Found. Сайт и экран входа открываются только на подтверждённых вами устройствах. Обмен с 1С продолжает работать штатно."
        : "Сейчас экран входа открывается любому, кто знает адрес сайта. При включении защиты ваше текущее устройство автоматически добавится в доверенные, а для остальных сайт станет пустой страницей 404.";
    }
    if (toggleGateBtn) {
      toggleGateBtn.textContent = enabled ? "Отключить скрытый режим" : "Включить скрытый режим";
      toggleGateBtn.className = enabled ? "btn btn-light settings-danger-button" : "btn btn-primary";
    }
    if (requestLinkToggle) {
      requestLinkToggle.checked = config?.requestLinkEnabled !== false;
    }
    if (requestLinkInput && config?.requestToken) {
      requestLinkInput.value = buildAccessUrl(config.requestToken);
    }
    if (masterStatusEl) {
      if (config?.hasEnvMasterToken && config?.hasMasterToken) {
        masterStatusEl.textContent = "Активны серверный мастер-ключ и аварийная ссылка администратора.";
      } else if (config?.hasEnvMasterToken) {
        masterStatusEl.textContent = "Активен серверный аварийный мастер-ключ (в конфигурации сервера).";
      } else if (config?.hasMasterToken) {
        masterStatusEl.textContent = "Аварийная мастер-ссылка создана (хранится только у вас).";
      } else {
        masterStatusEl.textContent = "Аварийная мастер-ссылка ещё не выпускалась. Рекомендуется выпустить и сохранить её в менеджере паролей.";
      }
    }
  };

  const renderPendingDevices = (items) => {
    if (!pendingSection || !pendingList) return;
    pendingSection.hidden = items.length === 0;
    if (pendingCountEl) pendingCountEl.textContent = String(items.length);
    pendingList.replaceChildren();
    if (items.length === 0) return;

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const card = document.createElement("article");
      card.className = "device-card device-card--pending";
      card.dataset.deviceId = item.id;

      const top = document.createElement("div");
      top.className = "device-card__top";

      const codeBadge = document.createElement("span");
      codeBadge.className = "device-code-badge";
      codeBadge.textContent = `Код: ${item.verificationCode || "—"}`;

      const deviceModelText = item.deviceInfo || item.label || "Новое устройство";
      const titleText = document.createElement("strong");
      titleText.className = "device-card__title";
      titleText.textContent = deviceModelText;

      const timeEl = document.createElement("span");
      timeEl.className = "device-card__meta-time";
      timeEl.textContent = `${item.createdIp ? `IP: ${item.createdIp} · ` : ""}${formatDateTime(item.createdAt)}`;

      top.append(codeBadge, titleText, timeEl);

      const controls = document.createElement("div");
      controls.className = "device-card__controls";

      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.className = "dg-input device-card__input";
      labelInput.maxLength = 140;
      labelInput.placeholder = "Название (например: ПК Магазин или Телефон Иванова)";
      labelInput.value = item.label || deviceModelText;

      const bindPicker = createAllowedUsersPicker({
        ariaLabel: "Кому разрешён вход с этого устройства",
        users: knownUsers,
        valueIds: resolveBoundIds(item),
      });
      activePickers.push(bindPicker);

      const actions = document.createElement("div");
      actions.className = "device-card__actions";

      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "btn btn-primary";
      approveBtn.textContent = "Подтвердить";
      approveBtn.addEventListener("click", async () => {
        approveBtn.disabled = true;
        rejectBtn.disabled = true;
        setFeedback("");
        try {
          const res = await fetch("/api/users/devices/approve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: item.id,
              label: labelInput.value.trim(),
              boundUserIds: bindPicker.getValues(),
            }),
          });
          if (!res.ok) throw new Error(await messageFor(res, "Не удалось подтвердить устройство."));
          setFeedback("Устройство подтверждено. У сотрудника автоматически откроется вход.", "success");
          await loadSnapshot();
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось подтвердить устройство.");
          approveBtn.disabled = false;
          rejectBtn.disabled = false;
        }
      });

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "btn btn-light settings-danger-button";
      rejectBtn.textContent = "Отклонить";
      rejectBtn.addEventListener("click", async () => {
        approveBtn.disabled = true;
        rejectBtn.disabled = true;
        setFeedback("");
        try {
          const res = await fetch("/api/users/devices", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: item.id }),
          });
          if (!res.ok) throw new Error(await messageFor(res, "Не удалось отклонить запрос."));
          setFeedback("Запрос отклонён.", "success");
          await loadSnapshot();
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось отклонить запрос.");
          approveBtn.disabled = false;
          rejectBtn.disabled = false;
        }
      });

      actions.append(approveBtn, rejectBtn);
      controls.append(labelInput, bindPicker.el, actions);
      card.append(top, controls);
      frag.append(card);
    }
    pendingList.append(frag);
  };

  const renderActiveInvites = (invites) => {
    if (!activeInvitesWrap || !activeInvitesList) return;
    activeInvitesWrap.hidden = invites.length === 0;
    activeInvitesList.replaceChildren();
    if (invites.length === 0) return;

    const frag = document.createDocumentFragment();
    for (const inv of invites) {
      const row = document.createElement("div");
      row.className = "device-invite-row";

      const info = document.createElement("div");
      info.className = "device-invite-row__info";
      const name = document.createElement("strong");
      name.textContent = inv.label || "Одноразовая ссылка";
      const boundDesc = describeBoundUsers(resolveBoundIds(inv));
      const sub = document.createElement("span");
      sub.className = "device-invite-row__meta";
      sub.textContent = `${boundDesc.short} · действует до ${formatDateTime(inv.expiresAt)}`;
      sub.title = boundDesc.full;
      info.append(name, sub);

      const revokeBtn = document.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "btn btn-light settings-danger-button";
      revokeBtn.textContent = "Удалить";
      revokeBtn.addEventListener("click", async () => {
        revokeBtn.disabled = true;
        try {
          const res = await fetch("/api/users/devices/invites", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: inv.id }),
          });
          if (!res.ok) throw new Error(await messageFor(res, "Не удалось удалить ссылку."));
          await loadSnapshot();
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось удалить ссылку.");
          revokeBtn.disabled = false;
        }
      });

      row.append(info, revokeBtn);
      frag.append(row);
    }
    activeInvitesList.append(frag);
  };

  const renderApprovedDevices = (items, gateEnabled) => {
    if (!approvedList) return;
    if (approvedCountEl) approvedCountEl.textContent = String(items.length);
    approvedList.replaceChildren();
    if (items.length === 0) {
      const empty = document.createElement("p");
      empty.className = "settings-drawer__hint";
      empty.textContent = "Подтверждённых устройств пока нет. При включении скрытого режима ваше текущее устройство добавится автоматически.";
      approvedList.append(empty);
      return;
    }

    const currentAdminId = window.aggregatorAuthState?.user?.id || null;
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const card = document.createElement("article");
      card.className = `device-card${item.isCurrent ? " device-card--current" : ""}`;
      card.dataset.deviceId = item.id;

      const top = document.createElement("div");
      top.className = "device-card__top";

      const titleWrap = document.createElement("div");
      titleWrap.className = "device-card__title-group";
      const deviceModelText = item.deviceInfo || "Устройство";
      const titleText = document.createElement("strong");
      titleText.className = "device-card__title";
      titleText.textContent = item.label || deviceModelText;
      titleWrap.append(titleText);

      if (item.isCurrent) {
        const curBadge = document.createElement("span");
        curBadge.className = "device-pill device-pill--current";
        curBadge.textContent = "Это устройство";
        titleWrap.append(curBadge);
      }

      const boundIds = resolveBoundIds(item);
      const boundDesc = describeBoundUsers(boundIds);
      const bindBadge = document.createElement("span");
      bindBadge.className = `device-pill ${boundIds.length > 0 ? "device-pill--bound" : "device-pill--shared"}`;
      bindBadge.textContent = boundDesc.short;
      bindBadge.title = boundDesc.full;
      titleWrap.append(bindBadge);

      const meta = document.createElement("div");
      meta.className = "device-card__meta";
      const parts = [deviceModelText];
      if (item.lastIp) parts.push(`IP: ${item.lastIp}`);
      if (item.lastUserFio) parts.push(`Входил: ${item.lastUserFio}`);
      parts.push(`Активность: ${formatDateTime(item.lastSeenAt)}`);
      meta.textContent = parts.join(" · ");

      top.append(titleWrap);

      const editBox = document.createElement("div");
      editBox.className = "device-card__edit";
      editBox.hidden = true;

      const editInput = document.createElement("input");
      editInput.type = "text";
      editInput.className = "dg-input device-card__input";
      editInput.maxLength = 140;
      editInput.value = item.label || "";
      editInput.placeholder = "Название устройства";

      const editPicker = createAllowedUsersPicker({
        ariaLabel: "Разрешённые учётные записи для этого устройства",
        users: knownUsers,
        valueIds: boundIds,
        requiredAdminId: item.isCurrent ? currentAdminId : null,
      });
      activePickers.push(editPicker);

      const editSaveBtn = document.createElement("button");
      editSaveBtn.type = "button";
      editSaveBtn.className = "btn btn-primary";
      editSaveBtn.textContent = "Сохранить";

      const editCancelBtn = document.createElement("button");
      editCancelBtn.type = "button";
      editCancelBtn.className = "btn btn-light";
      editCancelBtn.textContent = "Отмена";

      const editActions = document.createElement("div");
      editActions.className = "device-card__actions";
      editActions.append(editSaveBtn, editCancelBtn);
      editBox.append(editInput, editPicker.el, editActions);

      const footerActions = document.createElement("div");
      footerActions.className = "device-card__footer-actions";

      const editToggleBtn = document.createElement("button");
      editToggleBtn.type = "button";
      editToggleBtn.className = "btn btn-light";
      editToggleBtn.textContent = "Изменить";
      editToggleBtn.addEventListener("click", () => {
        editBox.hidden = !editBox.hidden;
        if (!editBox.hidden) editInput.focus();
      });

      editCancelBtn.addEventListener("click", () => {
        editInput.value = item.label || "";
        editPicker.setValues(boundIds);
        editBox.hidden = true;
      });

      editSaveBtn.addEventListener("click", async () => {
        editSaveBtn.disabled = true;
        setFeedback("");
        try {
          const res = await fetch("/api/users/devices", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: item.id,
              label: editInput.value.trim(),
              boundUserIds: editPicker.getValues(),
            }),
          });
          if (!res.ok) throw new Error(await messageFor(res, "Не удалось обновить устройство."));
          setFeedback("Настройки устройства сохранены.", "success");
          await loadSnapshot();
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось обновить устройство.");
        } finally {
          editSaveBtn.disabled = false;
        }
      });

      const revokeBtn = document.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "btn btn-light settings-danger-button";
      revokeBtn.textContent = "Отозвать доступ";
      if (item.isCurrent && gateEnabled) {
        revokeBtn.disabled = true;
        revokeBtn.title = "Нельзя отозвать ваше текущее устройство при включённой защите";
      }
      revokeBtn.addEventListener("click", async () => {
        const confirmed = await dgConfirmDialog({
          title: "Отозвать доступ устройства?",
          text: `Устройство «${item.label || deviceModelText}» сразу потеряет доступ к сайту и увидит страницу 404.`,
          confirmLabel: "Отозвать доступ",
          cancelLabel: "Отмена",
          danger: true,
        });
        if (!confirmed) return;
        revokeBtn.disabled = true;
        setFeedback("");
        try {
          const res = await fetch("/api/users/devices", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: item.id }),
          });
          if (!res.ok) throw new Error(await messageFor(res, "Не удалось отозвать устройство."));
          setFeedback("Доступ устройства отозван.", "success");
          await loadSnapshot();
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось отозвать устройство.");
          revokeBtn.disabled = false;
        }
      });

      footerActions.append(editToggleBtn, revokeBtn);
      card.append(top, meta, footerActions, editBox);
      frag.append(card);
    }
    approvedList.append(frag);
  };

  const renderAll = (data) => {
    cleanupPickers();
    snapshot = data;
    if (Array.isArray(data.users)) {
      knownUsers = data.users;
      const prevVals = inviteUsersPicker.getValues();
      inviteUsersPicker.setUsers(knownUsers, prevVals);
    }
    applySummary({
      enabled: data.config?.enabled,
      pendingCount: data.pendingDevices?.length ?? 0,
      approvedCount: data.approvedDevices?.length ?? 0,
    });
    renderGateHeader(data.config);
    renderPendingDevices(data.pendingDevices ?? []);
    renderActiveInvites(data.activeInvites ?? []);
    renderApprovedDevices(data.approvedDevices ?? [], Boolean(data.config?.enabled));
  };

  const loadSnapshot = async ({ silent = false } = {}) => {
    if (loading) return;
    loading = true;
    if (!silent && refreshBtn) refreshBtn.disabled = true;
    try {
      const res = await fetch("/api/users/devices", { cache: "no-store" });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось загрузить список устройств."));
      const data = await res.json();
      if (silent && isInteractingWithList()) {
        applySummary({
          enabled: data.config?.enabled,
          pendingCount: data.pendingDevices?.length ?? 0,
          approvedCount: data.approvedDevices?.length ?? 0,
        });
        return;
      }
      renderAll(data);
    } catch (err) {
      if (!silent) {
        setFeedback(err instanceof Error ? err.message : "Не удалось загрузить список устройств.");
      }
    } finally {
      loading = false;
      if (refreshBtn) refreshBtn.disabled = false;
    }
  };

  const startPolling = () => {
    if (pollTimer !== null) return;
    pollTimer = window.setInterval(() => {
      if (dialog.open && document.visibilityState === "visible") {
        void loadSnapshot({ silent: true });
      }
    }, 5_000);
  };

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  openBtn?.addEventListener("click", () => {
    setFeedback("");
    if (inviteCreatedBox) inviteCreatedBox.hidden = true;
    if (masterCreatedBox) masterCreatedBox.hidden = true;
    if (!dialog.open) dialog.showModal();
    startPolling();
    void reportClientDeviceHintOnce().then(() => loadSnapshot());
  });

  refreshBtn?.addEventListener("click", () => {
    setFeedback("");
    void loadSnapshot();
  });

  for (const btn of closeBtns) {
    btn.addEventListener("click", () => dialog.close());
  }

  dialog.addEventListener("close", () => {
    stopPolling();
    cleanupPickers();
  });

  dialog.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" || ev.key === "Tab") ev.stopPropagation();
  });

  toggleGateBtn?.addEventListener("click", async () => {
    const currentlyEnabled = Boolean(snapshot?.config?.enabled);
    if (currentlyEnabled) {
      const confirmed = await dgConfirmDialog({
        title: "Отключить скрытый режим?",
        text: "Страница входа снова станет видна всем по адресу сайта без проверки устройства.",
        confirmLabel: "Отключить защиту",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!confirmed) return;
    }
    toggleGateBtn.disabled = true;
    setFeedback("");
    try {
      const res = await fetch("/api/users/devices/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !currentlyEnabled }),
      });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось изменить режим защиты."));
      const data = await res.json();
      await reportClientDeviceHintOnce();
      renderAll({ ...data, users: knownUsers });
      void loadSnapshot({ silent: true });
      setFeedback(
        data.config?.enabled
          ? "Скрытый режим включён. Ваше устройство добавлено в доверенные, для посторонних сайт отдаёт 404."
          : "Скрытый режим отключён.",
        "success",
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Не удалось изменить режим защиты.");
    } finally {
      toggleGateBtn.disabled = false;
    }
  });

  requestLinkToggle?.addEventListener("change", async () => {
    requestLinkToggle.disabled = true;
    setFeedback("");
    try {
      const res = await fetch("/api/users/devices/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestLinkEnabled: requestLinkToggle.checked }),
      });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось сохранить настройку ссылки."));
      const data = await res.json();
      renderAll({ ...data, users: knownUsers });
    } catch (err) {
      requestLinkToggle.checked = !requestLinkToggle.checked;
      setFeedback(err instanceof Error ? err.message : "Не удалось сохранить настройку ссылки.");
    } finally {
      requestLinkToggle.disabled = false;
    }
  });

  requestLinkCopyBtn?.addEventListener("click", async () => {
    if (!requestLinkInput?.value) return;
    const ok = await copyText(requestLinkInput.value);
    setFeedback(ok ? "Ссылка для подачи заявки скопирована." : "Не удалось скопировать ссылку.", ok ? "success" : "");
  });

  requestLinkRotateBtn?.addEventListener("click", async () => {
    const confirmed = await dgConfirmDialog({
      title: "Перевыпустить ссылку для заявок?",
      text: "Старая ссылка сразу перестанет работать (по ней будет отдаваться 404). Уже подтверждённые устройства продолжат работать.",
      confirmLabel: "Сменить ссылку",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!confirmed) return;
    requestLinkRotateBtn.disabled = true;
    setFeedback("");
    try {
      const res = await fetch("/api/users/devices/request-link/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось сменить ссылку."));
      const data = await res.json();
      if (snapshot && data?.config) {
        snapshot.config = data.config;
        renderGateHeader(data.config);
      }
      setFeedback("Ссылка для заявок обновлена.", "success");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Не удалось сменить ссылку.");
    } finally {
      requestLinkRotateBtn.disabled = false;
    }
  });

  inviteForm?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!inviteSubmitBtn) return;
    inviteSubmitBtn.disabled = true;
    setFeedback("");
    try {
      const res = await fetch("/api/users/devices/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: inviteLabelInput?.value.trim() || "",
          boundUserIds: inviteUsersPicker.getValues(),
          ttlMinutes: Number(inviteTtlSelect.getValue() || 60),
        }),
      });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось создать одноразовую ссылку."));
      const data = await res.json();
      const url = buildAccessUrl(data.token);
      if (inviteCreatedInput) inviteCreatedInput.value = url;
      if (inviteCreatedBox) inviteCreatedBox.hidden = false;
      if (inviteLabelInput) inviteLabelInput.value = "";
      await copyText(url);
      setFeedback("Одноразовая ссылка создана и скопирована в буфер обмена.", "success");
      await loadSnapshot();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Не удалось создать одноразовую ссылку.");
    } finally {
      inviteSubmitBtn.disabled = false;
    }
  });

  inviteCopyBtn?.addEventListener("click", async () => {
    if (!inviteCreatedInput?.value) return;
    const ok = await copyText(inviteCreatedInput.value);
    setFeedback(ok ? "Одноразовая ссылка скопирована." : "Не удалось скопировать ссылку.", ok ? "success" : "");
  });

  masterGenerateBtn?.addEventListener("click", async () => {
    const confirmed = await dgConfirmDialog({
      title: "Выпустить аварийную мастер-ссылку?",
      text: "Сохраните полученную ссылку в надёжном менеджере паролей. Переход по ней в любой момент зарегистрирует ваше новое устройство администратора (предыдущая выданная через интерфейс мастер-ссылка заменится новой).",
      confirmLabel: "Выпустить мастер-ссылку",
      cancelLabel: "Отмена",
    });
    if (!confirmed) return;
    masterGenerateBtn.disabled = true;
    setFeedback("");
    try {
      const res = await fetch("/api/users/devices/master-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(await messageFor(res, "Не удалось создать мастер-ссылку."));
      const data = await res.json();
      const url = buildAccessUrl(data.masterToken);
      if (masterUrlInput) masterUrlInput.value = url;
      if (masterCreatedBox) masterCreatedBox.hidden = false;
      if (snapshot && data?.config) {
        snapshot.config = data.config;
        renderGateHeader(data.config);
      }
      await copyText(url);
      setFeedback("Аварийная мастер-ссылка выпущена и скопирована. Сохраните её в менеджере паролей.", "success");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Не удалось создать мастер-ссылку.");
    } finally {
      masterGenerateBtn.disabled = false;
    }
  });

  masterCopyBtn?.addEventListener("click", async () => {
    if (!masterUrlInput?.value) return;
    const ok = await copyText(masterUrlInput.value);
    setFeedback(ok ? "Аварийная мастер-ссылка скопирована." : "Не удалось скопировать ссылку.", ok ? "success" : "");
  });

  return {
    applySummary,
  };
}
