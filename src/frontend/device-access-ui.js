import { copyText, createUiKitSelect, dgConfirmDialog } from "./onec-ui-kit.js";

const pad2 = (n) => String(n).padStart(2, "0");

const formatDateTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const summarizeUa = (ua) => {
  if (typeof ua !== "string" || !ua.trim()) return "Неизвестный браузер";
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

const buildAccessUrl = (token) => `${window.location.origin}/access/${token}`;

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

  const userSelectOptions = () => [
    { value: "", label: "Любой сотрудник (общий ПК)" },
    ...knownUsers.map((u) => ({
      value: u.id,
      label: u.isAdmin ? `${u.fio} (администратор)` : u.fio,
    })),
  ];

  const inviteUserSelect = createUiKitSelect({
    ariaLabel: "Привязка устройства к сотруднику",
    options: [{ value: "", label: "Любой сотрудник (общий ПК)" }],
    value: "",
  });
  inviteUserHost?.replaceChildren(inviteUserSelect.el);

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

  const findUserFio = (userId) => {
    if (!userId) return "Любой сотрудник";
    const found = knownUsers.find((u) => u.id === userId);
    return found ? `Только: ${found.fio}` : "Привязанный сотрудник";
  };

  const isInteractingWithList = () => {
    if (!dialog.open) return false;
    const active = document.activeElement;
    if (active && (pendingList?.contains(active) || approvedList?.contains(active)) && (active.tagName === "INPUT" || active.getAttribute("aria-expanded") === "true")) {
      return true;
    }
    return Boolean(dialog.querySelector('.dg-select-menu:not([hidden])'));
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

    const options = userSelectOptions();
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

      const titleText = document.createElement("strong");
      titleText.className = "device-card__title";
      titleText.textContent = summarizeUa(item.userAgent);

      const timeEl = document.createElement("span");
      timeEl.className = "device-card__meta-time";
      timeEl.textContent = `${item.createdIp ? `IP: ${item.createdIp} · ` : ""}${formatDateTime(item.createdAt)}`;

      top.append(codeBadge, titleText, timeEl);

      const controls = document.createElement("div");
      controls.className = "device-card__controls";

      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.className = "dg-input device-card__input";
      labelInput.maxLength = 120;
      labelInput.placeholder = "Название (например: Телефон Иванова)";
      labelInput.value = item.label || summarizeUa(item.userAgent);

      const bindSelect = createUiKitSelect({
        ariaLabel: "Кому разрешён вход с этого устройства",
        options,
        value: item.boundUserId || "",
      });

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
              boundUserId: bindSelect.getValue() || null,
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
      controls.append(labelInput, bindSelect.el, actions);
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
      const sub = document.createElement("span");
      sub.className = "device-invite-row__meta";
      sub.textContent = `${findUserFio(inv.boundUserId)} · действует до ${formatDateTime(inv.expiresAt)}`;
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

    const options = userSelectOptions();
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const card = document.createElement("article");
      card.className = `device-card${item.isCurrent ? " device-card--current" : ""}`;
      card.dataset.deviceId = item.id;

      const top = document.createElement("div");
      top.className = "device-card__top";

      const titleWrap = document.createElement("div");
      titleWrap.className = "device-card__title-group";
      const titleText = document.createElement("strong");
      titleText.className = "device-card__title";
      titleText.textContent = item.label || summarizeUa(item.userAgent);
      titleWrap.append(titleText);

      if (item.isCurrent) {
        const curBadge = document.createElement("span");
        curBadge.className = "device-pill device-pill--current";
        curBadge.textContent = "Это устройство";
        titleWrap.append(curBadge);
      }

      const bindBadge = document.createElement("span");
      bindBadge.className = `device-pill ${item.boundUserId ? "device-pill--bound" : "device-pill--shared"}`;
      bindBadge.textContent = findUserFio(item.boundUserId);
      titleWrap.append(bindBadge);

      const meta = document.createElement("div");
      meta.className = "device-card__meta";
      const parts = [summarizeUa(item.userAgent)];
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
      editInput.maxLength = 120;
      editInput.value = item.label || "";
      editInput.placeholder = "Название устройства";

      const editSelect = createUiKitSelect({
        ariaLabel: "Привязка устройства к сотруднику",
        options: item.isCurrent
          ? options.filter((opt) => !opt.value || knownUsers.find((u) => u.id === opt.value)?.isAdmin)
          : options,
        value: item.boundUserId || "",
      });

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
      editBox.append(editInput, editSelect.el, editActions);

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
        editSelect.setValue(item.boundUserId || "");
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
              boundUserId: editSelect.getValue() || null,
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
          text: `Устройство «${item.label || summarizeUa(item.userAgent)}» сразу потеряет доступ к сайту и увидит страницу 404.`,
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
    snapshot = data;
    if (Array.isArray(data.users)) {
      knownUsers = data.users;
      const prevVal = inviteUserSelect.getValue();
      inviteUserSelect.setOptions(userSelectOptions(), prevVal);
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
    void loadSnapshot();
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
      renderAll({ ...data, users: knownUsers });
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
          boundUserId: inviteUserSelect.getValue() || null,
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
