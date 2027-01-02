// ============================================================================
// Inline 1C UI Kit Header for Open Work Order / Customer Order Document
// Uses unified .dg-doc-header, .dg-doc-extra, and createVatModeDropdown.
// ============================================================================

import {
  money,
  node,
  svgIcon,
  ICONS,
  copyText,
  dgConfirmDialog,
  createVatModeDropdown,
  createUiKitSelect,
  createDocHeaderGroup,
  attachRuPhoneMask,
} from "./onec-ui-kit.js?v=dg-kit-29";
import {
  LEGAL_MILEAGE_ERROR_MESSAGE,
  isInWorkStatus,
  isLegalWorkOrder,
  needsLegalMileageForStatusChange,
} from "./repair-mileage-validation.js";

const STATUS_TARGETS = ["В работе", "Готов к проверке", "Готов к отправке", "Обратить внимание"];
const COMPLETE_SUCCESS_VAL = "__complete_success__";
const COMPLETE_CANCEL_VAL = "__complete_cancelled__";
const isTerminalStatus = (s) => /^(?:заверш[её]н|отмен[её]н)/iu.test((s || "").trim());
const statusToSelectValue = (s) => {
  const text = (s || "").trim();
  if (/^отмен[её]н/iu.test(text)) return COMPLETE_CANCEL_VAL;
  if (/^заверш[её]н/iu.test(text)) return COMPLETE_SUCCESS_VAL;
  return text;
};

function formatDateTimeInput(iso) {
  if (!iso || typeof iso !== "string") return "";
  return iso.slice(0, 19);
}

function normalizeDateTimeOut(val) {
  if (!val) return "";
  return val.length === 16 ? `${val}:00` : val.slice(0, 19);
}

export function buildPcOrderHeader({
  view,
  card,
  data,
  editable,
  isWorkOrder,
  canOneCStatus = false,
  isEditorBusy = () => false,
  onOneCStatusChanged = null,
  onPatch,
  onOpenHistory,
  onOpenCertificates,
  onVatChange,
}) {
  const wrap = node("div", undefined, "dg-doc-header dg-ro-header");
  const header = data.header || {};
  const canEdit = Boolean(editable && isWorkOrder);
  const isFullAdmin = view?.orderPermissions
    ? Boolean(view.orderPermissions.isFullAdmin)
    : Boolean(!window.aggregatorAuthState?.user || window.aggregatorAuthState.user.isAdmin);
  const canEditAdminOnly = Boolean(canEdit && isFullAdmin);
  const controller = new AbortController();
  let destroyed = false;

  const patchField = (key, value, extra = {}) => {
    if (!canEdit || destroyed) return;
    const draft = structuredClone(view.headerDraft ?? { patch: {}, names: {} });
    const orig = getOriginalValue(view, key);
    if (value === orig) {
      delete draft.patch[key];
      delete draft.names[key];
    } else {
      draft.patch[key] = value;
      if (extra.displayName !== undefined) draft.names[key] = extra.displayName;
    }
    if (key === "customerId") {
      delete draft.patch.phone;
      delete draft.patch.previousPhone;
      delete draft.patch.vin;
      delete draft.patch.previousVin;
      if (extra.autoContractId) {
        draft.patch.contractId = extra.autoContractId;
        draft.names.contractId = extra.autoContractName || "";
      } else {
        delete draft.patch.contractId;
        delete draft.names.contractId;
      }
    }
    if (key === "contractId") {
      delete draft.patch.vin;
      delete draft.patch.previousVin;
    }
    if (key === "phone") {
      if (value === (view.card.contactPhone || "")) {
        delete draft.patch.phone;
        delete draft.patch.previousPhone;
        if (!("vin" in draft.patch)) delete draft.patch.expectedCustomerId;
      } else {
        draft.patch.phone = value;
        draft.patch.previousPhone = view.card.contactPhone || "";
        draft.patch.expectedCustomerId = view.data.customerId || "";
      }
    }
    if (key === "vin") {
      const upper = String(value || "").toUpperCase();
      if (upper === (view.data.vin || "").toUpperCase()) {
        delete draft.patch.vin;
        delete draft.patch.previousVin;
        delete draft.patch.expectedContractId;
        if (!("phone" in draft.patch)) delete draft.patch.expectedCustomerId;
      } else {
        draft.patch.vin = upper;
        draft.patch.previousVin = view.data.vin || "";
        draft.patch.expectedCustomerId = view.data.customerId || "";
        if (view.data.contractId) draft.patch.expectedContractId = view.data.contractId;
      }
    }
    // Clean up empty metadata-only patches
    const meaningfulKeys = Object.keys(draft.patch).filter(
      (k) => !["expectedCustomerId", "expectedContractId", "previousPhone", "previousVin"].includes(k),
    );
    onPatch(meaningfulKeys.length ? draft : { patch: {}, names: {} });
  };

  function getOriginalValue(v, key) {
    const h = v.data?.header || {};
    switch (key) {
      case "number": return v.card.number || "";
      case "date": return v.card.date || "";
      case "status": {
        const s = (v.card.status || "").trim();
        if (/^отмен[её]н/iu.test(s)) return "Отменен";
        if (/^заверш[её]н/iu.test(s)) return "Завершен успешно";
        return s;
      }
      case "customerId": return v.data.customerId || "";
      case "contractId": return v.data.contractId || "";
      case "organizationId": return "";
      case "warehouseId": return h.warehouseId || "";
      case "responsibleId": return "";
      case "kindId": return "";
      case "mileage": return v.data.mileage ?? 0;
      case "keySlot": return v.data.keySlot ?? 0;
      case "cashPayment": return Boolean(v.data.cashPayment);
      case "startedAt": return h.startedAt || "";
      case "finishedAt": return h.finishedAt || "";
      case "paidAt": return h.paidAt || "";
      case "comment": return h.comment || "";
      case "mechanic": return h.mechanic || "";
      case "mechanicPhone": return h.mechanicPhone || "";
      case "vat": return Boolean(v.data.vat);
      case "vatIncluded": return Boolean(v.data.vatIncluded);
      default: return "";
    }
  }

  let activeListCloser = null;
  const fetchOptions = async (fieldKey, query, signal) => {
    const params = new URLSearchParams({ field: fieldKey, query });
    if (fieldKey === "contractId") {
      params.set("customerId", view.headerDraft?.patch?.customerId || data.customerId || "");
    }
    const res = await fetch(`/api/repairs/${encodeURIComponent(card.documentId)}/header-options?${params}`, {
      signal: AbortSignal.any([controller.signal, signal, AbortSignal.timeout(30_000)]),
      cache: "no-store",
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.message || "Не удалось получить справочник 1С.");
    return body.items || [];
  };

  const makeField = (labelText, control, extraClass = "") => {
    const f = node("div", undefined, `dg-field${extraClass ? ` ${extraClass}` : ""}`);
    const lbl = node("label", labelText, "dg-field__label");
    if (control.id) lbl.htmlFor = control.id;
    f.append(lbl, control);
    return f;
  };

  const makePicker = (fieldKey, initialText, { placeholder = "Выбрать из 1С…", historyScope = "", canHistory = false, editableOverride = canEdit } = {}) => {
    const pickerEditable = Boolean(editableOverride);
    const box = node("div", undefined, "dg-ro-picker");
    const inputRow = node("div", undefined, "dg-ro-picker__row");
    const input = node("input", undefined, "dg-input dg-ro-picker__input");
    input.type = "text";
    input.autocomplete = "off";
    input.value = initialText || "";
    input.placeholder = pickerEditable ? placeholder : "—";
    input.readOnly = !pickerEditable;
    input.dataset.roField = fieldKey;
    inputRow.append(input);

    if (canHistory && historyScope) {
      const linkBtn = node("button", undefined, "dg-ro-inline-btn");
      linkBtn.type = "button";
      linkBtn.title = historyScope === "contract" ? "Открыть историю по договору" : "Открыть историю покупателя";
      linkBtn.setAttribute("aria-label", linkBtn.title);
      linkBtn.append(svgIcon(ICONS.externalLink, "dg-icon dg-icon--xs"));
      linkBtn.onclick = () => onOpenHistory?.(historyScope, linkBtn);
      inputRow.append(linkBtn);
    }

    const list = node("div", undefined, "dg-ro-picker__list");
    list.hidden = true;
    box.append(inputRow, list);

    if (pickerEditable) {
      const openSearch = (query, delay = 0) => {
        activeListCloser?.();
        const req = new AbortController();
        list.hidden = false;
        list.textContent = "Поиск…";
        const timer = setTimeout(async () => {
          try {
            const items = await fetchOptions(fieldKey, query, req.signal);
            if (req.signal.aborted) return;
            list.replaceChildren();
            if (!items.length) {
              list.textContent = "Ничего не найдено";
              return;
            }
            for (const item of items) {
              const opt = node("button", item.name, "dg-ro-picker__opt");
              opt.type = "button";
              opt.addEventListener("pointerdown", (ev) => ev.preventDefault());
              opt.onclick = () => {
                activeListCloser?.();
                input.value = item.name;
                patchField(fieldKey, item.id, { displayName: item.name });
              };
              list.append(opt);
            }
          } catch (e) {
            if (!req.signal.aborted) list.textContent = e?.message || "Ошибка поиска";
          }
        }, delay);
        activeListCloser = () => {
          clearTimeout(timer);
          req.abort();
          list.hidden = true;
          activeListCloser = null;
        };
      };

      input.addEventListener("click", () => {
        input.select();
        openSearch("", 0);
      });
      input.addEventListener("input", () => openSearch(input.value.trim(), 240));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !list.hidden) {
          e.preventDefault();
          activeListCloser?.();
        } else if (e.key === "ArrowDown" && !list.hidden) {
          e.preventDefault();
          list.querySelector("button")?.focus();
        }
      });
      box.addEventListener("focusout", (e) => {
        if (!box.contains(e.relatedTarget) && !list.hidden) activeListCloser?.();
      });
    }
    return box;
  };

  const makeCopyableInput = (value, { type = "text", maxLength = 50, placeholder = "", onCommit, copyLabel = "" }) => {
    const row = node("div", undefined, "dg-ro-picker__row");
    const inp = node("input", undefined, "dg-input");
    inp.type = type;
    inp.value = value ?? "";
    inp.maxLength = maxLength;
    inp.placeholder = canEdit ? placeholder : "—";
    inp.readOnly = !canEdit;
    inp.autocomplete = "off";
    if (canEdit && typeof onCommit === "function") {
      inp.addEventListener("change", () => onCommit(inp.value.trim()));
    }
    row.append(inp);
    if (value) {
      const cp = node("button", undefined, "dg-ro-inline-btn");
      cp.type = "button";
      cp.title = `Скопировать ${copyLabel}`;
      cp.setAttribute("aria-label", cp.title);
      cp.append(svgIcon(ICONS.copy, "dg-icon dg-icon--xs"));
      cp.onclick = async () => {
        if (await copyText(inp.value.trim())) {
          cp.classList.add("is-copied");
          setTimeout(() => cp.classList.remove("is-copied"), 1100);
        }
      };
      row.append(cp);
    }
    return { row, input: inp };
  };

  // --- Main Semantic Header Groups (UI Kit .dg-doc-header-groups) ---
  const groupsWrap = node("div", undefined, "dg-doc-header-groups dg-ro-header__groups");

  const customerId = data.customerId || card.counterpartyId || "";
  const contractId = data.contractId || (data.contract ? card.contractId || "" : "");
  const customerLabel = data.customer || card.counterpartyName || card.vehicleName || "";
  const contractLabel = data.contract || header.contractName || "";

  const buyerChanged = Boolean(view.headerDraft?.patch?.customerId);
  const contractChanged = Boolean(view.headerDraft?.patch?.contractId);

  const allowHistory = Boolean((view?.canOpenCustomers || view?.canOpenCustomerHistory) && typeof onOpenHistory === "function");
  const buyerPicker = makePicker("customerId", customerLabel, {
    historyScope: "customer",
    canHistory: Boolean(allowHistory && customerId && !buyerChanged),
  });
  const contractPicker = makePicker("contractId", contractLabel, {
    historyScope: "contract",
    canHistory: Boolean(allowHistory && contractId && data.contract && !contractChanged),
  });
  const respPicker = makePicker("responsibleId", card.responsibleFio || "");

  const phoneCtrl = makeCopyableInput(card.contactPhone || "", {
    type: "tel",
    maxLength: 50,
    placeholder: "8 (999) 123-45-67",
    copyLabel: "телефон",
    onCommit: (v) => patchField("phone", v),
  });
  attachRuPhoneMask(phoneCtrl.input);
  if (buyerChanged) phoneCtrl.input.disabled = true;

  const vinCtrl = makeCopyableInput(data.vin || "", {
    type: "text",
    maxLength: 17,
    placeholder: "17 символов",
    copyLabel: "VIN",
    onCommit: (v) => patchField("vin", v.toUpperCase()),
  });
  if (buyerChanged || contractChanged) vinCtrl.input.disabled = true;

  const mileageWrap = node("div", undefined, "dg-ro-mileage-wrap");
  const mileageInp = node("input", undefined, "dg-input dg-num-input");
  mileageInp.type = "number";
  mileageInp.min = "0";
  mileageInp.max = "9999999999";
  mileageInp.value = data.mileage != null ? String(data.mileage) : "";
  mileageInp.readOnly = !canEdit;
  mileageInp.dataset.roField = "mileage";
  const mileageHint = node("div", "Укажите пробег > 1 км", "dg-ro-mileage-hint");
  mileageHint.hidden = true;
  mileageWrap.append(mileageInp, mileageHint);

  const curStatus = card.status || "";
  const docTypeForValidation = isWorkOrder ? "workOrder" : "order";
  const isLegalForMileage = isLegalWorkOrder({ documentType: docTypeForValidation, card, data });
  const getEffectiveMileage = () => {
    const raw = mileageInp.value.trim();
    if (raw !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
    if (view.headerDraft?.patch && "mileage" in view.headerDraft.patch) {
      return Number(view.headerDraft.patch.mileage);
    }
    return Number(data.mileage ?? 0);
  };
  const syncMileageVisualState = ({ forceError = false } = {}) => {
    if (!isLegalForMileage || !isInWorkStatus(curStatus)) {
      mileageInp.classList.remove("is-mileage-attention", "is-mileage-invalid");
      mileageHint.hidden = true;
      mileageInp.title = "";
      return;
    }
    const effMileage = getEffectiveMileage();
    const invalidMileage = !Number.isFinite(effMileage) || effMileage <= 1;
    const effStatus = view.headerDraft?.patch?.status || curStatus;
    const blockedNow = needsLegalMileageForStatusChange({
      documentType: docTypeForValidation,
      card,
      data,
      currentStatus: curStatus,
      nextStatus: effStatus,
      mileage: effMileage,
    });
    const showInvalid = invalidMileage && (forceError || blockedNow);
    mileageInp.classList.toggle("is-mileage-invalid", showInvalid);
    mileageInp.classList.toggle("is-mileage-attention", invalidMileage && !showInvalid);
    mileageHint.hidden = !showInvalid;
    mileageInp.title = invalidMileage ? LEGAL_MILEAGE_ERROR_MESSAGE : "";
  };
  const focusMileageError = () => {
    syncMileageVisualState({ forceError: true });
    mileageInp.scrollIntoView?.({ block: "nearest" });
    if (!mileageInp.readOnly) {
      mileageInp.focus();
      mileageInp.select();
    }
  };
  if (canEdit) {
    mileageInp.addEventListener("input", () => {
      syncMileageVisualState();
    });
    mileageInp.addEventListener("change", () => {
      const n = Math.max(0, Math.round(Number(mileageInp.value) || 0));
      mileageInp.value = String(n);
      patchField("mileage", n);
      syncMileageVisualState();
    });
  }
  syncMileageVisualState();

  const keySlotInp = node("input", undefined, "dg-input dg-num-input");
  keySlotInp.type = "number";
  keySlotInp.min = "0";
  keySlotInp.max = "999999";
  keySlotInp.value = data.keySlot != null ? String(data.keySlot) : "";
  keySlotInp.readOnly = !canEdit;
  if (canEdit) {
    keySlotInp.addEventListener("change", () => {
      const n = Math.max(0, Math.round(Number(keySlotInp.value) || 0));
      keySlotInp.value = String(n);
      patchField("keySlot", n);
    });
  }

  const numInp = node("input", undefined, "dg-input dg-num-input");
  numInp.type = "text";
  numInp.maxLength = 11;
  numInp.value = card.number || "";
  numInp.readOnly = !canEditAdminOnly;
  if (canEditAdminOnly) {
    numInp.addEventListener("change", () => {
      const v = numInp.value.trim();
      if (v) patchField("number", v);
    });
  }

  const dateInp = node("input", undefined, "dg-input dg-num-input");
  dateInp.type = "datetime-local";
  dateInp.step = "1";
  dateInp.value = formatDateTimeInput(card.date);
  dateInp.readOnly = !canEditAdminOnly;
  if (canEditAdminOnly) {
    dateInp.addEventListener("change", () => {
      const v = normalizeDateTimeOut(dateInp.value);
      if (v) patchField("date", v);
    });
  }

  const isArchived = isTerminalStatus(curStatus);
  const statusLockedForUser = Boolean(!isFullAdmin && view?.statusLocked);
  const canCompleteViaOneC = Boolean(canOneCStatus && !statusLockedForUser);
  let oneCStatesLoaded = false;
  let oneCStatesPromise = null;
  let oneCStateVersion = "";
  let oneCCompletedStateId = "";
  let oneCItems = [];

  const loadOneCStates = async () => {
    if (oneCStatesLoaded) return oneCItems;
    if (oneCStatesPromise) return oneCStatesPromise;
    if (destroyed) return [];
    oneCStatesPromise = (async () => {
      try {
        const res = await fetch("/api/repairs/documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operation: "states",
            documentId: card.documentId,
            workOrder: Boolean(isWorkOrder),
            archive: isArchived,
          }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(body?.items) || destroyed) return [];
        oneCStateVersion = body.version || "";
        oneCItems = body.items;
        const doneItem = body.items.find((it) => it.completed || /^заверш[её]н/iu.test(it.name || ""));
        if (doneItem?.id) oneCCompletedStateId = doneItem.id;
        oneCStatesLoaded = true;
        return oneCItems;
      } catch {
        return [];
      } finally {
        oneCStatesPromise = null;
      }
    })();
    return oneCStatesPromise;
  };

  let statusCtrl = null;
  const useOneCStateSelect = !canEdit && canCompleteViaOneC;

  const applyOneCState = async ({ stateId, stateName = "", completionVariant = "", revertTo }) => {
    if (isEditorBusy()) {
      statusCtrl?.setValue(revertTo);
      await dgConfirmDialog({
        title: "Есть несохранённые правки",
        text: "Сначала проведите или отмените правки заказа, чтобы завершить или сменить его состояние.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
      return false;
    }
    statusCtrl?.setDisabled(true);
    try {
      let targetStateId = stateId;
      if (!targetStateId || !oneCStateVersion) {
        const loaded = await loadOneCStates();
        if (!targetStateId && completionVariant) {
          const done = loaded.find((it) => it.completed || /^заверш[её]н/iu.test(it.name || ""));
          targetStateId = done?.id || oneCCompletedStateId;
        }
      }
      if (!targetStateId || !oneCStateVersion) {
        throw new Error("Не удалось получить список состояний из 1С. Попробуйте ещё раз.");
      }
      const res = await fetch("/api/repairs/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "setState",
          documentId: card.documentId,
          workOrder: Boolean(isWorkOrder),
          archive: isArchived,
          stateId: targetStateId,
          ...(stateName ? { stateName } : {}),
          version: oneCStateVersion,
          ...(completionVariant ? { completionVariant } : {}),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message || "Не удалось изменить статус в 1С.");
      document.dispatchEvent(new CustomEvent("orders-updated", {
        detail: {
          documentId: card.documentId,
          workOrder: Boolean(isWorkOrder),
          state: body?.state || "",
          completed: Boolean(body?.completed),
          cancelled: Boolean(body?.cancelled),
          card: body?.card || null,
        },
      }));
      onOneCStatusChanged?.(body);
      return true;
    } catch (err) {
      if (destroyed || err?.name === "AbortError") return false;
      statusCtrl?.setValue(revertTo);
      await dgConfirmDialog({
        title: "Ошибка смены статуса",
        text: err?.message || "Не удалось изменить статус в 1С.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
      return false;
    } finally {
      if (!destroyed) statusCtrl?.setDisabled(false);
    }
  };

  if (useOneCStateSelect) {
    let oneCCurrentVal = "";
    const buildOneCOptions = (items) => {
      const opts = [];
      const activeItems = items.filter((it) => !it.completed && !/^заверш[её]н/iu.test(it.name || ""));
      const terminalItems = items.filter((it) => it.completed || /^заверш[её]н/iu.test(it.name || ""));
      for (const item of activeItems) {
        if (item.current) oneCCurrentVal = item.id;
        opts.push({ value: item.id, label: item.name });
      }
      if (terminalItems.length) {
        opts.push({ group: "Завершение" });
        for (const item of terminalItems) {
          const isCancelled = item.completionVariant === "cancelled" || /^отмен[её]н/iu.test(item.name || "");
          const val = isCancelled ? `${item.id}|cancelled` : item.id;
          if (item.current) oneCCurrentVal = val;
          opts.push({ value: val, label: item.name, danger: isCancelled });
        }
      }
      return opts;
    };
    statusCtrl = createUiKitSelect({
      ariaLabel: "Статус заказ-наряда",
      placeholder: curStatus || "Выберите состояние",
      options: curStatus ? [{ value: "", label: curStatus }] : [],
      value: "",
      disabled: false,
      dataset: { roField: "status" },
      onBeforeOpen: async () => {
        const items = await loadOneCStates();
        if (!items.length || destroyed) return;
        const opts = buildOneCOptions(items);
        statusCtrl.setOptions(opts, oneCCurrentVal);
      },
      onChange: async (raw) => {
        if (!raw || raw === oneCCurrentVal) return;
        const [stateId, variantSuffix = ""] = raw.split("|");
        const completionVariant = variantSuffix === "cancelled"
          ? "cancelled"
          : (stateId === oneCCompletedStateId ? "success" : "");
        const matchedItem = oneCItems.find((item) => item.id === stateId
          && (!completionVariant || item.completionVariant === completionVariant));
        const nextName = matchedItem?.name || (completionVariant === "cancelled" ? "Отменен" : "Завершен успешно");
        if (needsLegalMileageForStatusChange({
          documentType: docTypeForValidation,
          card,
          data,
          currentStatus: curStatus,
          nextStatus: nextName,
          completionVariant,
          mileage: getEffectiveMileage(),
        })) {
          statusCtrl.setValue(oneCCurrentVal);
          focusMileageError();
          await dgConfirmDialog({
            title: "Не указан пробег",
            text: LEGAL_MILEAGE_ERROR_MESSAGE,
            confirmLabel: "Понятно",
            alertOnly: true,
          });
          return;
        }
        const ok = await applyOneCState({
          stateId,
          stateName: matchedItem?.name || "",
          completionVariant,
          revertTo: oneCCurrentVal,
        });
        if (ok) oneCCurrentVal = raw;
      },
    });
  } else {
    const stagedStatus = view.headerDraft?.patch?.status || curStatus;
    const allowedTargets = !isFullAdmin && Array.isArray(view?.allowedStatusTargets) && view.allowedStatusTargets.length
      ? view.allowedStatusTargets
      : STATUS_TARGETS;
    const baseStatuses = allowedTargets.includes(curStatus)
      ? [...allowedTargets]
      : (curStatus && !isTerminalStatus(curStatus) ? [curStatus, ...allowedTargets] : [...allowedTargets]);
    if (stagedStatus && !isTerminalStatus(stagedStatus) && !baseStatuses.includes(stagedStatus)) baseStatuses.unshift(stagedStatus);
    const isLegalDoc = Boolean(card.counterpartyName || data.isLegalEntity);
    const enforceLegalFlow = !isFullAdmin && view?.orderPermissions?.enforce1CStatusFlow !== false && isLegalDoc;
    const canCompleteSuccessNow = !enforceLegalFlow
      || (curStatus || "").trim().toLocaleLowerCase("ru-RU") === "готов к отправке";
    const buildEditableOptions = (extraNames = []) => {
      const names = [...baseStatuses];
      if (isFullAdmin || !Array.isArray(view?.allowedStatusTargets)) {
        for (const nm of extraNames) {
          if (nm && !isTerminalStatus(nm) && !names.includes(nm)) names.push(nm);
        }
      }
      const opts = names.map((s) => ({ value: s, label: s }));
      if ((canEdit && canCompleteViaOneC) || isArchived) {
        opts.push({ group: "Завершение" });
        if (canCompleteSuccessNow || isArchived) {
          opts.push({ value: COMPLETE_SUCCESS_VAL, label: "Завершен успешно" });
        }
        opts.push({ value: COMPLETE_CANCEL_VAL, label: "Отменен", danger: true });
      }
      return opts;
    };
    const canEditStatus = canEdit && !statusLockedForUser;
    statusCtrl = createUiKitSelect({
      ariaLabel: "Статус заказ-наряда",
      options: buildEditableOptions(),
      value: statusToSelectValue(stagedStatus),
      disabled: !canEditStatus,
      dataset: { roField: "status", ...(statusLockedForUser ? { statusLocked: "true" } : {}) },
      onBeforeOpen: canEditStatus && canCompleteViaOneC ? async () => {
        const items = await loadOneCStates();
        if (!items.length || destroyed) return;
        const activeNames = items
          .filter((it) => !it.completed && !isTerminalStatus(it.name))
          .map((it) => it.name);
        statusCtrl.setOptions(buildEditableOptions(activeNames), statusCtrl.getValue());
      } : null,
      onChange: (nextVal) => {
        if (statusLockedForUser) {
          statusCtrl.setValue(statusToSelectValue(curStatus));
          return;
        }
        const canonicalVal = nextVal === COMPLETE_SUCCESS_VAL
          ? "Завершен успешно"
          : nextVal === COMPLETE_CANCEL_VAL
            ? "Отменен"
            : nextVal;
        if ((nextVal === COMPLETE_SUCCESS_VAL || nextVal === COMPLETE_CANCEL_VAL) && !canEditStatus) {
          statusCtrl.setValue(statusToSelectValue(view.headerDraft?.patch?.status || curStatus));
          return;
        }
        // Завершение и смена состояния фиксируются как изменение шапки
        // и применяются с проверками при нажатии «Провести» / «Провести и закрыть».
        patchField("status", canonicalVal);
        if (needsLegalMileageForStatusChange({
          documentType: docTypeForValidation,
          card,
          data,
          currentStatus: curStatus,
          nextStatus: canonicalVal,
          mileage: getEffectiveMileage(),
        })) {
          focusMileageError();
        } else {
          syncMileageVisualState();
        }
      },
    });
    if (statusLockedForUser) {
      const btn = statusCtrl.el.querySelector("button");
      if (btn) btn.title = "Статус этого заказ-наряда заблокирован администратором";
    }
  }
  const statusSel = statusCtrl.el;

  const headerFields = view?.headerFields && typeof view.headerFields === "object" ? view.headerFields : null;
  const showHeaderField = (key) => headerFields?.[key] !== false;

  const clientFields = [
    showHeaderField("customer") ? makeField("Покупатель", buyerPicker, "dg-field--span2") : null,
    showHeaderField("contract") ? makeField("Договор", contractPicker) : null,
    showHeaderField("phone") ? makeField("Телефон", phoneCtrl.row) : null,
  ].filter(Boolean);
  const clientGroup = clientFields.length
    ? createDocHeaderGroup({
      title: "Клиент и договор",
      className: "dg-ro-group--client",
      fields: clientFields,
    })
    : null;

  const vehicleFields = [
    showHeaderField("vin") ? makeField("VIN", vinCtrl.row, "dg-field--span2") : null,
    showHeaderField("mileage") ? makeField("Пробег, км", mileageWrap, "dg-ro-field--sm") : null,
    showHeaderField("keySlot") ? makeField("Ячейка ключей", keySlotInp, "dg-ro-field--sm") : null,
  ].filter(Boolean);
  const vehicleGroup = vehicleFields.length
    ? createDocHeaderGroup({
      title: "Автомобиль",
      className: "dg-ro-group--vehicle",
      fields: vehicleFields,
    })
    : null;

  const docFields = [
    makeField("Состояние", statusSel),
    showHeaderField("responsible") ? makeField("Ответственный", respPicker) : null,
    makeField("Номер", numInp, "dg-ro-field--sm"),
    makeField("Дата", dateInp),
  ].filter(Boolean);
  const docGroup = createDocHeaderGroup({
    title: "Документ и статус",
    className: "dg-ro-group--doc",
    fields: docFields,
  });

  groupsWrap.append(...[clientGroup?.el, vehicleGroup?.el, docGroup.el].filter(Boolean));

  // --- Extra bar: Collapsible "Доп. реквизиты" + VAT Mode Dropdown ---
  const extraBar = node("div", undefined, "dg-doc-extra-bar");
  const extraDetails = node("details", undefined, "dg-doc-extra");
  extraDetails.open = Boolean(view.pcExtraOpen);
  extraDetails.addEventListener("toggle", () => {
    view.pcExtraOpen = extraDetails.open;
  });
  const summaryParts = [
    showHeaderField("organization") ? (header.organization || "") : "",
    showHeaderField("organization") ? (header.warehouse || "") : "",
    showHeaderField("organization") ? (header.kind || "") : "",
    showHeaderField("payment") && header.certificateCount ? `Серт.: ${header.certificateCount}` : "",
    header.comment ? `«${header.comment.slice(0, 36)}${header.comment.length > 36 ? "…" : ""}»` : "",
  ].filter(Boolean);
  const summaryEl = node("summary", undefined, "dg-doc-extra__summary");
  summaryEl.append(
    node("span", "Доп. реквизиты", "dg-doc-extra__title"),
    ...(summaryParts.length ? [node("span", summaryParts.join(" · "), "dg-doc-extra__meta")] : []),
  );

  const extraGroups = node("div", undefined, "dg-doc-header-groups dg-ro-extra-groups");
  const orgPicker = makePicker("organizationId", header.organization || "", { editableOverride: canEditAdminOnly });
  const whPicker = makePicker("warehouseId", header.warehouse || "");
  const kindPicker = makePicker("kindId", header.kind || "");

  const makeDt = (key, val, dtEditable = canEdit) => {
    const i = node("input", undefined, "dg-input dg-num-input");
    i.type = "datetime-local";
    i.step = "1";
    i.value = formatDateTimeInput(val);
    i.readOnly = !dtEditable;
    if (dtEditable) i.addEventListener("change", () => patchField(key, normalizeDateTimeOut(i.value)));
    return i;
  };

  const mechInp = node("input", undefined, "dg-input");
  mechInp.type = "text";
  mechInp.maxLength = 150;
  mechInp.value = header.mechanic || "";
  mechInp.placeholder = canEdit ? "ФИО механика" : "—";
  mechInp.readOnly = !canEdit;
  if (canEdit) mechInp.addEventListener("change", () => patchField("mechanic", mechInp.value.trim()));

  const mechPhoneInp = node("input", undefined, "dg-input");
  mechPhoneInp.type = "tel";
  mechPhoneInp.maxLength = 100;
  mechPhoneInp.value = header.mechanicPhone || "";
  mechPhoneInp.placeholder = canEdit ? "8 (999) 123-45-67" : "—";
  mechPhoneInp.readOnly = !canEdit;
  attachRuPhoneMask(mechPhoneInp);
  if (canEdit) mechPhoneInp.addEventListener("change", () => patchField("mechanicPhone", mechPhoneInp.value.trim()));

  const certWrap = node("div", undefined, "dg-ro-picker__row");
  const certText = header.certificateCount
    ? `${header.certificateCount} шт. (−${money.format(header.certificateAmount || 0)} ₽)`
    : "Нет";
  const certBadge = node("span", certText, "dg-ro-cert-text");
  certWrap.append(certBadge);
  if (canEditAdminOnly && typeof onOpenCertificates === "function") {
    const certBtn = node("button", "Настроить…", "dg-btn dg-btn--outline dg-btn--xs");
    certBtn.type = "button";
    certBtn.onclick = () => onOpenCertificates();
    certWrap.append(certBtn);
  }

  const commentInp = node("input", undefined, "dg-input");
  commentInp.type = "text";
  commentInp.maxLength = 2000;
  commentInp.value = header.comment || "";
  commentInp.placeholder = canEdit ? "Комментарий к заказ-наряду…" : "—";
  commentInp.readOnly = !canEdit;
  if (canEdit) commentInp.addEventListener("change", () => patchField("comment", commentInp.value.trim()));

  const orgGroup = showHeaderField("organization")
    ? createDocHeaderGroup({
      title: "Учёт и склад",
      fields: [
        makeField("Организация", orgPicker, "dg-field--span2"),
        makeField("Склад", whPicker),
        makeField("Вид заказа", kindPicker),
      ],
    })
    : null;
  const timingGroup = showHeaderField("payment")
    ? createDocHeaderGroup({
      title: "Сроки и оплата",
      fields: [
        makeField("Старт", makeDt("startedAt", header.startedAt, canEdit)),
        makeField("Финиш", makeDt("finishedAt", header.finishedAt, canEditAdminOnly)),
        makeField("Оплата (дата)", makeDt("paidAt", header.paidAt, canEditAdminOnly), "dg-field--span2"),
      ],
    })
    : null;
  const workshopFields = [
    makeField("ФИО механика", mechInp),
    makeField("Телефон механика", mechPhoneInp),
    showHeaderField("payment") ? makeField("Сертификаты", certWrap) : null,
    makeField("Комментарий", commentInp),
  ].filter(Boolean);
  const workshopGroup = createDocHeaderGroup({
    title: "Механик и примечание",
    fields: workshopFields,
  });
  extraGroups.append(...[orgGroup?.el, timingGroup?.el, workshopGroup.el].filter(Boolean));
  extraDetails.append(summaryEl, extraGroups);
  if (!showHeaderField("extraDetails")) {
    extraDetails.hidden = true;
  }

  // Unified VAT Mode Dropdown (default: без НДС)
  const vatCtrl = createVatModeDropdown({
    getState: () => ({
      vat: Boolean(data.vat),
      vatIncluded: Boolean(data.vatIncluded),
      editable: canEditAdminOnly,
    }),
    onChange: (vat, vatIncluded) => {
      if (!canEditAdminOnly) return;
      const draft = structuredClone(view.headerDraft ?? { patch: {}, names: {} });
      if (vat === Boolean(view.data.vat) && vatIncluded === Boolean(view.data.vatIncluded)) {
        delete draft.patch.vat;
        delete draft.patch.vatIncluded;
      } else {
        draft.patch.vat = vat;
        draft.patch.vatIncluded = vatIncluded;
      }
      const meaningful = Object.keys(draft.patch).filter(
        (k) => !["expectedCustomerId", "expectedContractId", "previousPhone", "previousVin"].includes(k),
      );
      onPatch(meaningful.length ? draft : { patch: {}, names: {} });
      onVatChange?.(vat, vatIncluded);
    },
  });

  extraBar.append(extraDetails, vatCtrl.el);
  wrap.append(groupsWrap, extraBar);

  return {
    el: wrap,
    focusMileageError,
    syncMileageVisualState,
    destroy() {
      destroyed = true;
      activeListCloser?.();
      statusCtrl?.destroy();
      vatCtrl.close();
      controller.abort();
    },
  };
}
