// ============================================================================
// PC-Only 1C UI Kit Payment Documents («Поступление в кассу», «Поступление на счёт»)
// Built strictly on onec-ui-kit.js + documents.css (.dg-*).
// Opens each cash/bank receipt in its own standalone workspace tab.
// ============================================================================

import {
  money,
  localDate,
  formatShortDate,
  node,
  svgIcon,
  ICONS,
  DOC_ICON_PATHS,
  postedStatusIcon,
  dgConfirmDialog,
  createDocHeaderGroup,
  createTableSectionTabs,
  createTableToolbar,
  createTableActionButton,
  createMoreMenuButton,
  createMoreMenuDeletionItem,
  createUiKitSelect,
  acquireDocumentLock,
  createDocumentLockBanner,
  applyDocumentLockState,
  positionFloatingDropdown,
  attachPcCellEditTrigger,
  triggerPcCellEdit,
  applyPcRowSelectionClick,
  attachPcRowSelectionGuard,
  attachPcSelectAllShortcut,
  createContextMenu,
  attachManualTableColumnResizers,
  showDocPostingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";
import { openRelatedDocsForDocument } from "./documents.js";

const tabs = new Map(); // key -> tabController
let activeTabKey = null;
let hostEl = null;
let localSeq = 1;

function ensureHost() {
  if (!hostEl) {
    hostEl = document.getElementById("dw-payment-host");
  }
  return hostEl;
}

function notifyTabsChanged() {
  window.dispatchEvent(new CustomEvent("dw-payment-docs-changed", {
    detail: getDesktopPaymentDocs(),
  }));
}

async function paymentApi(body, signal) {
  const signals = [AbortSignal.timeout(65_000)];
  if (signal) signals.push(signal);
  const res = await fetch("/api/repairs/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any(signals),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || "Не удалось получить ответ 1С.");
  return data;
}

function formatDateTimeInput(iso) {
  if (!iso || typeof iso !== "string") return "";
  return iso.slice(0, 19);
}

function normalizeDateTimeOut(val) {
  if (!val) return "";
  return val.length === 16 ? `${val}:00` : val.slice(0, 19);
}

function roundMoney(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function parseMoneyInput(raw, fallback = 0) {
  const cleaned = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (!cleaned) return fallback;
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val < 0) return fallback;
  return Math.round(val * 100) / 100;
}

function docKindLabel(kind) {
  return kind === "bankReceipt" ? "Поступление на счёт" : "Поступление в кассу";
}

function computeTabTitle(model, documentId) {
  const base = docKindLabel(model.kind);
  if (!documentId) return `${base} (создание)`;
  const num = model.number ? ` ${model.number}` : "";
  const dt = model.date ? ` от ${formatShortDate(model.date)}` : "";
  return `${base}${num}${dt}`;
}

function computeTabSubtitle(model) {
  const parts = [];
  if (model.party) parts.push(model.party);
  if (Number(model.sum) > 0) parts.push(money.format(Number(model.sum)));
  return parts.join(" · ");
}

/**
 * 1C-style choice dialog before creating «Поступление на счёт»
 * (mirrors АС_ПлатежиЗаказовКлиент.ПоказатьВыборПоступленияНаСчет).
 */
export function askBankPaymentTarget() {
  return new Promise((resolve) => {
    const dialog = node("dialog", undefined, "dg-confirm-dialog dg-payment-target-dialog");
    const box = node("div", undefined, "dg-confirm-dialog__box");
    const head = node("div", undefined, "dg-confirm-dialog__head");
    head.append(node("h3", "Поступление на счёт", "dg-confirm-dialog__title"));
    const closeX = node("button", "×", "dg-confirm-dialog__close");
    closeX.type = "button";
    closeX.setAttribute("aria-label", "Закрыть");
    head.append(closeX);

    const body = node("div", "Выберите, куда поступят деньги.", "dg-confirm-dialog__body");
    const actions = node("div", undefined, "dg-confirm-dialog__actions dg-payment-target-actions");

    const finish = (choice) => {
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(choice);
    };

    const options = [
      { value: "Счет", label: "Счёт", primary: true },
      { value: "Озон", label: "Озон", primary: false },
      { value: "Сбербанк", label: "Сбербанк", primary: false },
    ];
    let firstBtn = null;
    for (const opt of options) {
      const btn = node("button", opt.label, opt.primary ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
      btn.type = "button";
      btn.dataset.paymentTarget = opt.value;
      btn.onclick = () => finish(opt.value);
      if (!firstBtn) firstBtn = btn;
      actions.append(btn);
    }

    closeX.onclick = () => finish(null);
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) finish(null);
    });

    box.append(head, body, actions);
    dialog.append(box);
    document.body.append(dialog);
    dialog.showModal();
    firstBtn?.focus();
  });
}

function createLookupPicker({
  field,
  initialId,
  initialName,
  placeholder,
  getPartyId = () => "",
  getDate = () => localDate(),
  editable = true,
  required = false,
  signal,
  onSelect,
}) {
  const wrap = node("div", undefined, "dg-ro-picker dg-pay-picker");
  const row = node("div", undefined, "dg-ro-picker__row");
  const inp = node("input", undefined, "dg-input dg-ro-picker__input");
  inp.type = "text";
  inp.autocomplete = "off";
  inp.value = initialName || "";
  inp.placeholder = editable ? (placeholder || "Выбрать из 1С…") : "—";
  inp.readOnly = !editable;
  inp.dataset.payField = field;
  row.append(inp);

  const list = node("div", undefined, "dg-ro-picker__list");
  list.hidden = true;
  wrap.append(row, list);

  let currentId = initialId || "";
  let currentName = initialName || "";
  let timer = null;
  let pending = null;

  const syncRequired = () => {
    wrap.classList.toggle("dg-required-empty", Boolean(required && editable && !currentId));
  };
  syncRequired();

  const closeList = () => {
    clearTimeout(timer);
    pending?.abort();
    pending = null;
    list.hidden = true;
  };

  const runSearch = async (query) => {
    clearTimeout(timer);
    pending?.abort();
    if (!editable || !wrap.isConnected) return;
    if (field === "contractId" && !getPartyId()) {
      list.hidden = false;
      list.textContent = "Сначала выберите покупателя";
      positionFloatingDropdown(list, inp, { minWidth: 260, maxWidth: 460, preferredMaxHeight: 260 });
      return;
    }
    const req = new AbortController();
    pending = req;
    list.hidden = false;
    list.textContent = "Поиск…";
    positionFloatingDropdown(list, inp, { minWidth: 260, maxWidth: 480, preferredMaxHeight: 260 });
    try {
      const merged = signal ? AbortSignal.any([signal, req.signal]) : req.signal;
      const { items } = await paymentApi({
        operation: "lookup",
        field,
        query,
        partyId: getPartyId() || "",
        date: getDate() || localDate(),
        barcode: false,
      }, merged);
      if (req.signal.aborted || !wrap.isConnected) return;
      list.replaceChildren();
      if (!Array.isArray(items) || !items.length) {
        list.textContent = "Ничего не найдено";
        return;
      }
      for (const item of items) {
        const opt = node("button", item.name, "dg-ro-picker__opt");
        opt.type = "button";
        opt.addEventListener("pointerdown", (ev) => ev.preventDefault());
        opt.onclick = () => {
          currentId = item.id;
          currentName = item.name;
          inp.value = item.name;
          closeList();
          syncRequired();
          onSelect?.(item);
        };
        list.append(opt);
      }
      positionFloatingDropdown(list, inp, { minWidth: 260, maxWidth: 480, preferredMaxHeight: 260 });
    } catch (err) {
      if (!req.signal.aborted) {
        list.textContent = err?.message || "Ошибка загрузки списка";
      }
    }
  };

  if (editable) {
    inp.addEventListener("click", () => {
      inp.select();
      void runSearch("");
    });
    inp.addEventListener("input", () => {
      clearTimeout(timer);
      const q = inp.value.trim();
      if (!q && currentId) {
        currentId = "";
        currentName = "";
        syncRequired();
        onSelect?.({ id: "", name: "" });
      }
      timer = setTimeout(() => { void runSearch(q); }, 240);
    });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !list.hidden) {
        e.preventDefault();
        e.stopPropagation();
        inp.value = currentName;
        closeList();
      } else if (e.key === "ArrowDown" && !list.hidden) {
        e.preventDefault();
        list.querySelector("button")?.focus();
      }
    });
    wrap.addEventListener("focusout", (e) => {
      if (!wrap.contains(e.relatedTarget)) {
        if (!currentId && inp.value.trim() && currentName) {
          inp.value = currentName;
        }
        closeList();
      }
    });
  }

  return {
    el: wrap,
    input: inp,
    setValue(id, name) {
      currentId = id || "";
      currentName = name || "";
      inp.value = currentName;
      syncRequired();
    },
    destroy: closeList,
  };
}

function createPaymentTabController({ key, kind, initialPayload, onReturnToSource }) {
  const controller = new AbortController();
  let documentId = initialPayload.documentId || "";
  let version = initialPayload.version || "";
  let model = structuredClone(initialPayload.paymentDoc);
  let dirty = !documentId; // brand-new document starts ready to save/post
  let saving = false;
  let extraOpen = false;
  let feedback = null; // null | { tone, text }
  let lockSession = null;
  let activeCellEditor = null;
  const lockBannerHost = node("div", undefined, "dg-doc-lock-host");
  const pickersToDestroy = [];

  const root = node("section", undefined, "dg-payment-doc-tab");
  root.dataset.paymentTabKey = key;
  root.dataset.paymentKind = kind;
  root.hidden = true;

  const payRowCtx = createContextMenu();
  document.addEventListener("pointerdown", (e) => {
    if (payRowCtx.isOpen() && !payRowCtx.el.contains(e.target)) payRowCtx.close();
  }, { capture: true, signal: controller.signal });

  const isEditable = () => Boolean(model.editable && !model.deletionMark && !saving);

  const closeActiveCell = (commit = true) => {
    const cur = activeCellEditor;
    if (!cur) return;
    activeCellEditor = null;
    try { cur.finish(commit); } catch { /* ignore */ }
  };

  const cleanupPickers = () => {
    for (const p of pickersToDestroy.splice(0)) p.destroy?.();
  };

  const syncHeaderSumFromRows = () => {
    const sum = roundMoney(model.rows.reduce((acc, r) => acc + (Number(r.sum) || 0), 0));
    model.sum = sum;
  };

  const syncRowsFromHeaderSum = (nextSum) => {
    model.sum = roundMoney(nextSum);
    if (model.rows.length === 1) {
      model.rows[0].sum = model.sum;
    } else if (model.rows.length === 0 && model.sum > 0) {
      model.rows.push({
        line: 0,
        method: "вручную",
        sum: model.sum,
        advance: true,
        contractId: "",
        contract: "",
        orderId: model.baseDocumentId || "",
        orderTitle: model.baseDocumentTitle || "",
        documentTitle: "",
        invoiceTitle: "",
        cashFlowItemId: model.cashFlowItemId || "",
        cashFlowItem: model.cashFlowItem || "",
      });
    }
  };

  const refreshBalances = async () => {
    if (!model.accountId && !model.partyId) return;
    try {
      const res = await paymentApi({
        operation: "paymentBalance",
        kind: model.kind,
        accountId: model.accountId || "",
        organizationId: model.organizationId || "",
        partyId: model.partyId || "",
      }, controller.signal);
      if (controller.signal.aborted) return;
      model.accountBalanceText = res.accountBalanceText || "";
      model.accountBalance = res.accountBalance ?? 0;
      model.partyBalanceText = res.partyBalanceText || "";
      model.partyBalance = res.partyBalance ?? 0;
      const accBalEl = root.querySelector("[data-pay-account-balance]");
      if (accBalEl) {
        accBalEl.textContent = model.accountBalanceText;
        accBalEl.hidden = !model.accountBalanceText;
      }
      const partyBalEl = root.querySelector("[data-pay-party-balance]");
      if (partyBalEl) {
        partyBalEl.textContent = model.partyBalanceText;
        partyBalEl.hidden = !model.partyBalanceText;
      }
    } catch {
      // Non-critical live balance preview
    }
  };

  const paintPresenceBanner = () => {
    const others = lockSession?.getOthers?.() ?? [];
    const hasOthers = others.length > 0;
    applyDocumentLockState(root, hasOthers);
    lockBannerHost.replaceChildren();
    lockBannerHost.hidden = !hasOthers;
    if (!hasOthers) return;
    lockBannerHost.append(createDocumentLockBanner({
      others,
      documentLabel: computeTabTitle(model, documentId),
      onRetry: async () => {
        await lockSession?.retry();
        paintPresenceBanner();
      },
    }));
  };

  const acquireLockIfExisting = async () => {
    lockSession?.release();
    lockSession = null;
    if (!documentId) {
      paintPresenceBanner();
      return;
    }
    try {
      lockSession = await acquireDocumentLock({
        documentType: model.kind,
        documentId,
        getEditing: () => dirty,
        onOthersChanged: () => paintPresenceBanner(),
      });
      paintPresenceBanner();
    } catch {
      paintPresenceBanner();
    }
  };

  const saveDocument = async ({ post, closeAfter = false }) => {
    closeActiveCell(true);
    if (!isEditable()) return false;
    if (!model.accountId) {
      feedback = { tone: "error", text: model.kind === "cashReceipt" ? "Выберите кассу." : "Выберите банковский счёт." };
      render();
      return false;
    }
    if (!model.partyId) {
      feedback = { tone: "error", text: "Выберите покупателя." };
      render();
      return false;
    }
    if (!model.organizationId) {
      feedback = { tone: "error", text: "Выберите организацию в «Доп. реквизиты»." };
      render();
      return false;
    }
    if (!(Number(model.sum) > 0)) {
      feedback = { tone: "error", text: "Укажите сумму платежа больше нуля." };
      render();
      return false;
    }
    if (!model.rows.length) {
      syncRowsFromHeaderSum(model.sum);
    }
    const rowsSum = roundMoney(model.rows.reduce((s, r) => s + (Number(r.sum) || 0), 0));
    if (Math.abs(rowsSum - roundMoney(model.sum)) >= 0.01) {
      if (model.rows.length === 1) {
        model.rows[0].sum = roundMoney(model.sum);
      } else {
        feedback = {
          tone: "error",
          text: `Сумма расшифровки (${money.format(rowsSum)}) не совпадает с суммой документа (${money.format(model.sum)}).`,
        };
        render();
        return false;
      }
    }
    if (model.rows.some((r) => !(Number(r.sum) > 0))) {
      feedback = { tone: "error", text: "Сумма в каждой строке расшифровки должна быть больше нуля." };
      render();
      return false;
    }

    saving = true;
    feedback = null;
    const prevAffectedOrderIds = new Set();
    if (model.baseDocumentId) prevAffectedOrderIds.add(String(model.baseDocumentId));
    for (const r of (model.rows || [])) {
      if (r?.orderId) prevAffectedOrderIds.add(String(r.orderId));
    }
    render();
    const postingOverlay = showDocPostingOverlay(root, {
      title: post
        ? (model.kind === "cashReceipt" ? "Проведение поступления в кассу" : "Проведение поступления на счёт")
        : (model.kind === "cashReceipt" ? "Запись поступления в кассу" : "Запись поступления на счёт"),
      subtitle: post ? "Проведение платежа в 1С…" : "Сохранение документа в 1С…",
    });
    try {
      const wasNew = !documentId;
      const payload = await paymentApi({
        operation: "paymentSave",
        kind: model.kind,
        documentId,
        version,
        baseDocumentId: model.baseDocumentId || "",
        post: Boolean(post),
        date: model.date || localDate(),
        accountId: model.accountId,
        partyId: model.partyId,
        organizationId: model.organizationId,
        operationType: model.operationType || "ОтПокупателя",
        cashFlowItemId: model.cashFlowItemId || "",
        sum: roundMoney(model.sum),
        comment: model.comment || "",
        incomingNumber: model.incomingNumber || "",
        incomingDate: model.incomingDate || "",
        paymentPurpose: model.paymentPurpose || "",
        rows: model.rows.map((r) => ({
          line: Number(r.line) || 0,
          sum: roundMoney(r.sum),
          advance: Boolean(r.advance),
          contractId: r.contractId || "",
          orderId: r.orderId || "",
          cashFlowItemId: r.cashFlowItemId || "",
        })),
      }, controller.signal);

      documentId = payload.documentId || documentId;
      version = payload.version || version;
      model = structuredClone(payload.paymentDoc);
      dirty = false;
      saving = false;
      feedback = {
        tone: "success",
        text: post ? "Документ проведён в 1С." : "Документ записан в 1С.",
      };
      if (wasNew && documentId) {
        void acquireLockIfExisting();
      }
      const affectedOrderIds = new Set(prevAffectedOrderIds);
      if (model.baseDocumentId) affectedOrderIds.add(String(model.baseDocumentId));
      for (const r of (model.rows || [])) {
        if (r?.orderId) affectedOrderIds.add(String(r.orderId));
      }
      for (const orderId of affectedOrderIds) {
        document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", {
          detail: { documentId: orderId, source: "payment", paymentKind: model.kind, posted: Boolean(model.posted) },
        }));
      }
      document.dispatchEvent(new Event("orders-updated"));
      notifyTabsChanged();
      if (closeAfter) {
        postingOverlay?.close();
        await closeDesktopPaymentDoc(key, { force: true });
        return true;
      }
      postingOverlay?.close();
      render();
      return true;
    } catch (err) {
      postingOverlay?.close();
      saving = false;
      feedback = { tone: "error", text: err?.message || "Не удалось сохранить платёжный документ." };
      render();
      return false;
    }
  };

  const render = () => {
    closeActiveCell(false);
    payRowCtx.close();
    cleanupPickers();
    const canEdit = isEditable();
    const isCash = model.kind === "cashReceipt";
    const title = computeTabTitle(model, documentId);

    const frag = document.createDocumentFragment();

    // 1. Document Presence Warning Banner (non-blocking)
    paintPresenceBanner();
    frag.append(lockBannerHost);

    // 2. Top Command Bar (.dg-toolbar)
    const toolbar = node("div", undefined, "dg-toolbar dg-ro-toolbar");
    const tbLeft = node("div", undefined, "dg-toolbar__left");
    const tbRight = node("div", undefined, "dg-toolbar__right");

    const backBtn = createTableActionButton({
      label: "← Назад",
      variant: "outline",
      title: "Вернуться к предыдущей вкладке",
      onClick: () => {
        if (typeof onReturnToSource === "function") onReturnToSource();
        else suspendActiveDesktopPaymentDoc();
      },
    });
    const statusIc = postedStatusIcon(Boolean(model.posted), Boolean(model.deletionMark));
    const titleEl = node("span", title, "dg-ro-title");
    tbLeft.append(backBtn, statusIc, titleEl);

    if (documentId) {
      const relBtn = createTableActionButton({
        label: "Связанные документы",
        icon: ICONS.tree,
        variant: "outline",
        title: "Показать связанные документы",
        onClick: () => {
          void openRelatedDocsForDocument(documentId, title, { purchasing: false });
        },
      });
      tbLeft.append(relBtn);
    }

    const postCloseBtn = createTableActionButton({
      label: saving ? "Сохранение…" : "Провести и закрыть",
      variant: "primary",
      disabled: !canEdit,
      onClick: () => { void saveDocument({ post: true, closeAfter: true }); },
    });
    postCloseBtn.dataset.paySave = "post-close";
    tbRight.append(postCloseBtn);

    if (!model.posted) {
      const writeBtn = createTableActionButton({
        label: "Записать",
        variant: "outline",
        disabled: !canEdit,
        onClick: () => { void saveDocument({ post: false, closeAfter: false }); },
      });
      writeBtn.dataset.paySave = "write";
      tbRight.append(writeBtn);
    }

    const postBtn = createTableActionButton({
      label: "Провести",
      variant: "outline",
      disabled: !canEdit,
      onClick: () => { void saveDocument({ post: true, closeAfter: false }); },
    });
    postBtn.dataset.paySave = "post";
    tbRight.append(postBtn);

    const reloadPaymentDoc = async () => {
      if (!documentId || saving) return;
      if (dirty) {
        const ok = await dgConfirmDialog({
          title: "Обновить документ из 1С?",
          text: "Несохранённые изменения будут потеряны. Продолжить?",
          confirmLabel: "Обновить",
          cancelLabel: "Отмена",
        });
        if (!ok) return;
      }
      saving = true;
      feedback = { tone: "info", text: "Обновление документа из 1С…" };
      render();
      try {
        const refreshed = await paymentApi({
          operation: "paymentPrepare",
          kind: model.kind,
          documentId,
        }, controller.signal);
        version = refreshed.version || version;
        model = structuredClone(refreshed.paymentDoc);
        dirty = false;
        feedback = { tone: "success", text: "Документ обновлён из 1С." };
        notifyTabsChanged();
      } catch (err) {
        feedback = { tone: "error", text: err?.message || "Не удалось обновить документ из 1С." };
      } finally {
        saving = false;
        render();
      }
    };

    const togglePaymentDeletionMark = async () => {
      if (!documentId || saving) return;
      const curDeleted = Boolean(model.deletionMark);
      const confirmed = await dgConfirmDialog({
        title: curDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
        text: curDeleted
          ? `Снять пометку на удаление с документа «${title}» в 1С?`
          : `Пометить документ «${title}» на удаление в 1С?`,
        confirmLabel: curDeleted ? "Снять пометку" : "Пометить на удаление",
        cancelLabel: "Отмена",
        danger: !curDeleted,
      });
      if (!confirmed) return;

      saving = true;
      feedback = null;
      render();
      const overlay = showDocPostingOverlay(root, {
        title: curDeleted ? "Снятие пометки на удаление" : "Пометка на удаление",
        subtitle: "Выполнение операции в 1С…",
      });
      try {
        const res = await paymentApi({
          operation: "relatedAction",
          command: "toggleDeletionMark",
          targets: [{ id: documentId, kind: model.kind }],
        }, controller.signal);
        const errs = Array.isArray(res?.errors) ? res.errors : [];
        if (errs.length) {
          const msg = errs
            .map((e) => (typeof e === "string" ? e : `${e?.number ? `№ ${e.number}: ` : ""}${e?.message || "Ошибка в 1С."}`))
            .join("; ");
          throw new Error(msg);
        }
        const updated = Array.isArray(res?.updated) ? res.updated[0] : null;
        model.deletionMark = updated ? Boolean(updated.deletionMark) : !curDeleted;
        if (updated && "posted" in updated) model.posted = Boolean(updated.posted);
        const affectedOrderIds = new Set();
        if (model.baseDocumentId) affectedOrderIds.add(String(model.baseDocumentId));
        for (const r of (model.rows || [])) {
          if (r?.orderId) affectedOrderIds.add(String(r.orderId));
        }
        for (const orderId of affectedOrderIds) {
          document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", {
            detail: { documentId: orderId, source: "payment", paymentKind: model.kind, posted: Boolean(model.posted) },
          }));
        }
        document.dispatchEvent(new Event("orders-updated"));
        notifyTabsChanged();
        if (model.deletionMark) {
          overlay?.close();
          saving = false;
          await closeDesktopPaymentDoc(key, { force: true });
          return;
        }
        feedback = {
          tone: "success",
          text: "Пометка удаления снята в 1С.",
        };
      } catch (err) {
        feedback = { tone: "error", text: err?.message || "Не удалось изменить пометку удаления." };
      } finally {
        overlay?.close();
        saving = false;
        if (root.isConnected) render();
      }
    };

    if (documentId) {
      const authUser = window.aggregatorAuthState?.user;
      const isFullAdmin = !authUser || Boolean(authUser.isAdmin);
      const ordRestr = authUser?.repairSettings?.orderRestrictions;
      const canDeletePayment = isFullAdmin || Boolean(
        !authUser?.readOnly
        && ordRestr?.canEditOrders
        && ordRestr?.forbidDeletionMark === false
        && ordRestr?.forbidEditCreatedPayments === false,
      );
      const payMoreBtn = createMoreMenuButton({
        title: "Ещё команды формы",
        onRefresh: () => void reloadPaymentDoc(),
        items: () => (canDeletePayment
          ? [createMoreMenuDeletionItem({
            deletionMark: Boolean(model.deletionMark),
            disabled: saving,
            onClick: () => void togglePaymentDeletionMark(),
          })]
          : []),
      });
      tbRight.append(payMoreBtn);
    }

    const closeBtn = node("button", "×", "dg-btn dg-btn--outline dg-ro-close-btn");
    closeBtn.type = "button";
    closeBtn.title = "Закрыть вкладку";
    closeBtn.setAttribute("aria-label", "Закрыть вкладку");
    closeBtn.onclick = () => { void closeDesktopPaymentDoc(key); };
    tbRight.append(closeBtn);

    toolbar.append(tbLeft, tbRight);
    frag.append(toolbar);

    // 3. Feedback banner
    if (feedback) {
      const banner = node("div", feedback.text, "dg-ro-banner");
      banner.dataset.tone = feedback.tone;
      frag.append(banner);
    } else if (documentId && !model.editable && !model.deletionMark) {
      const roBanner = node(
        "div",
        "Созданный документ поступления открыт только для просмотра (редактирование запрещено настройками должности).",
        "dg-ro-banner",
      );
      roBanner.dataset.tone = "info";
      roBanner.dataset.payReadonlyBanner = "true";
      frag.append(roBanner);
    }

    // 4. Header (.dg-doc-header with 3 semantic groups + collapsible Доп. реквизиты)
    const headerWrap = node("div", undefined, "dg-doc-header dg-ro-header dg-pay-header");
    const groupsWrap = node("div", undefined, "dg-doc-header-groups dg-ro-header__groups");

    const makeField = (labelText, control, extraClass = "") => {
      const f = node("div", undefined, `dg-field${extraClass ? ` ${extraClass}` : ""}`);
      const lbl = node("label", labelText, "dg-field__label");
      f.append(lbl, control);
      return f;
    };

    const markDirty = () => {
      if (!dirty) {
        dirty = true;
        notifyTabsChanged();
      }
      feedback = null;
    };

    // Group 1: Касса / Счёт (+ balance) + Сумма
    const accPicker = createLookupPicker({
      field: isCash ? "cashboxId" : "bankAccountId",
      initialId: model.accountId,
      initialName: model.account,
      placeholder: isCash ? "Выберите кассу…" : "Выберите счёт…",
      getPartyId: () => (isCash ? "" : (model.organizationId || "")),
      getDate: () => model.date || localDate(),
      editable: canEdit,
      required: true,
      signal: controller.signal,
      onSelect(item) {
        model.accountId = item.id || "";
        model.account = item.name || "";
        markDirty();
        void refreshBalances();
      },
    });
    pickersToDestroy.push(accPicker);

    const accBalanceChip = node("span", model.accountBalanceText || "", "dg-pay-balance-chip");
    accBalanceChip.dataset.payAccountBalance = "1";
    accBalanceChip.hidden = !model.accountBalanceText;

    const sumInput = node("input", undefined, `dg-input dg-num-input dg-pay-sum-input${!(Number(model.sum) > 0) ? " dg-required-empty" : ""}`);
    sumInput.type = "number";
    sumInput.min = "0";
    sumInput.step = "0.01";
    sumInput.readOnly = !canEdit;
    sumInput.dataset.payField = "sum";
    sumInput.value = Number(model.sum) > 0 ? String(roundMoney(model.sum)) : "";
    if (canEdit) {
      sumInput.addEventListener("input", () => {
        const nextVal = parseMoneyInput(sumInput.value, 0);
        syncRowsFromHeaderSum(nextVal);
        sumInput.classList.toggle("dg-required-empty", !(model.sum > 0));
        markDirty();
        syncTableTotals();
      });
      sumInput.addEventListener("change", () => {
        const nextVal = parseMoneyInput(sumInput.value, 0);
        syncRowsFromHeaderSum(nextVal);
        sumInput.value = model.sum > 0 ? String(model.sum) : "";
        sumInput.classList.toggle("dg-required-empty", !(model.sum > 0));
        markDirty();
        paintBreakdownTable();
        syncTableTotals();
      });
    }

    const advanceHint = Number(model.customerAdvance) > 0
      ? node(
          "div",
          Number(model.advanceDeducted) > 0
            ? `Учтён аванс покупателя: −${money.format(model.advanceDeducted)} (всего аванса: ${money.format(model.customerAdvance)})`
            : `Доступный аванс покупателя: ${money.format(model.customerAdvance)}`,
          "dg-pay-advance-hint",
        )
      : null;

    const gAccount = createDocHeaderGroup({
      title: isCash ? "Касса и сумма" : "Счёт и сумма",
      headerRight: accBalanceChip,
      fields: [
        makeField(isCash ? "Касса" : "Счёт", accPicker.el, "dg-field--span2"),
        makeField("Сумма", sumInput, "dg-field--span2"),
        ...(advanceHint ? [advanceHint] : []),
      ],
    });

    // Group 2: Покупатель (+ debt chip) + Основание
    const partyPicker = createLookupPicker({
      field: "partyId",
      initialId: model.partyId,
      initialName: model.party,
      placeholder: "Выберите покупателя…",
      getDate: () => model.date || localDate(),
      editable: canEdit,
      required: true,
      signal: controller.signal,
      onSelect(item) {
        model.partyId = item.id || "";
        model.party = item.name || "";
        markDirty();
        void refreshBalances();
      },
    });
    pickersToDestroy.push(partyPicker);

    const partyBalanceChip = node("span", model.partyBalanceText || "", "dg-pay-balance-chip");
    partyBalanceChip.dataset.payPartyBalance = "1";
    partyBalanceChip.hidden = !model.partyBalanceText;

    let baseControl;
    if (model.baseDocumentId && model.baseDocumentTitle) {
      const baseBtn = node("button", model.baseDocumentTitle, "dg-pay-base-link");
      baseBtn.type = "button";
      baseBtn.title = "Открыть документ-основание";
      baseBtn.onclick = () => {
        document.dispatchEvent(new CustomEvent("dw-open-order", {
          detail: {
            documentId: model.baseDocumentId,
            kind: model.baseDocumentKind || "workOrder",
          },
        }));
      };
      baseControl = baseBtn;
    } else {
      baseControl = node("span", "—", "dg-empty-cell");
    }

    const gParty = createDocHeaderGroup({
      title: "Покупатель и основание",
      headerRight: partyBalanceChip,
      fields: [
        makeField("Покупатель", partyPicker.el, "dg-field--span2"),
        makeField("Основание", baseControl, "dg-field--span2"),
      ],
    });

    // Group 3: Номер, Дата, Комментарий
    const numInput = node("input", undefined, "dg-input dg-num-input");
    numInput.type = "text";
    numInput.value = model.number || "<Авто>";
    numInput.readOnly = true;

    const dateInput = node("input", undefined, "dg-input dg-num-input");
    dateInput.type = "datetime-local";
    dateInput.step = "1";
    dateInput.value = formatDateTimeInput(model.date);
    dateInput.readOnly = !canEdit;
    if (canEdit) {
      dateInput.addEventListener("change", () => {
        const v = normalizeDateTimeOut(dateInput.value);
        if (v) {
          model.date = v;
          markDirty();
        }
      });
    }

    const commentInput = node("input", undefined, "dg-input");
    commentInput.type = "text";
    commentInput.maxLength = 2000;
    commentInput.value = model.comment || "";
    commentInput.placeholder = canEdit ? "Комментарий к платежу…" : "—";
    commentInput.readOnly = !canEdit;
    commentInput.dataset.payField = "comment";
    if (canEdit) {
      commentInput.addEventListener("input", () => {
        model.comment = commentInput.value;
        markDirty();
      });
    }

    const gDoc = createDocHeaderGroup({
      title: "Документ",
      fields: [
        makeField("Номер", numInput, "dg-ro-field--sm"),
        makeField("Дата", dateInput),
        makeField("Комментарий", commentInput, "dg-field--span2"),
      ],
    });

    groupsWrap.append(gAccount.el, gParty.el, gDoc.el);
    headerWrap.append(groupsWrap);

    // Extra bar: Collapsible «Доп. реквизиты»
    const extraBar = node("div", undefined, "dg-doc-extra-bar");
    const extraDetails = node("details", undefined, "dg-doc-extra");
    extraDetails.open = extraOpen;
    extraDetails.addEventListener("toggle", () => { extraOpen = extraDetails.open; });

    const extraSummaryMeta = node("span", "", "dg-doc-extra__meta");
    const updateExtraSummary = () => {
      const opLabel = model.operations.find((o) => o.id === model.operationType)?.name || model.operationLabel || "";
      const parts = [
        opLabel,
        model.cashFlowItem || "",
        model.organization || "",
        !isCash && model.incomingNumber ? `вх. ${model.incomingNumber}` : "",
      ].filter(Boolean);
      extraSummaryMeta.textContent = parts.join(" · ");
    };
    updateExtraSummary();

    const summaryEl = node("summary", undefined, "dg-doc-extra__summary");
    summaryEl.append(node("span", "Доп. реквизиты", "dg-doc-extra__title"), extraSummaryMeta);

    const extraGroups = node("div", undefined, "dg-doc-header-groups dg-ro-extra-groups");

    const opCtrl = createUiKitSelect({
      ariaLabel: "Операция",
      options: model.operations.map((op) => ({ value: op.id, label: op.name })),
      value: model.operationType,
      disabled: !canEdit,
      onChange: (nextVal) => {
        model.operationType = nextVal;
        updateExtraSummary();
        markDirty();
      },
    });
    pickersToDestroy.push(opCtrl);

    const cfPicker = createLookupPicker({
      field: "cashFlowItemId",
      initialId: model.cashFlowItemId,
      initialName: model.cashFlowItem,
      placeholder: "Статья ДДС…",
      getDate: () => model.date || localDate(),
      editable: canEdit,
      signal: controller.signal,
      onSelect(item) {
        model.cashFlowItemId = item.id || "";
        model.cashFlowItem = item.name || "";
        updateExtraSummary();
        markDirty();
      },
    });
    pickersToDestroy.push(cfPicker);

    const orgPicker = createLookupPicker({
      field: "organizationId",
      initialId: model.organizationId,
      initialName: model.organization,
      placeholder: "Организация…",
      getDate: () => model.date || localDate(),
      editable: canEdit,
      required: true,
      signal: controller.signal,
      onSelect(item) {
        model.organizationId = item.id || "";
        model.organization = item.name || "";
        updateExtraSummary();
        markDirty();
        void refreshBalances();
      },
    });
    pickersToDestroy.push(orgPicker);

    const extraMainGroup = createDocHeaderGroup({
      title: "Учёт и аналитика",
      fields: [
        makeField("Операция", opCtrl.el),
        makeField("Статья ДДС", cfPicker.el),
        makeField("Организация", orgPicker.el, "dg-field--span2"),
      ],
    });
    extraGroups.append(extraMainGroup.el);

    if (!isCash) {
      const inNum = node("input", undefined, "dg-input");
      inNum.type = "text";
      inNum.maxLength = 60;
      inNum.value = model.incomingNumber || "";
      inNum.readOnly = !canEdit;
      if (canEdit) {
        inNum.addEventListener("input", () => {
          model.incomingNumber = inNum.value.trim();
          updateExtraSummary();
          markDirty();
        });
      }

      const inDate = node("input", undefined, "dg-input dg-num-input");
      inDate.type = "date";
      inDate.value = model.incomingDate || "";
      inDate.readOnly = !canEdit;
      if (canEdit) {
        inDate.addEventListener("change", () => {
          model.incomingDate = inDate.value;
          markDirty();
        });
      }

      const purposeInp = node("input", undefined, "dg-input");
      purposeInp.type = "text";
      purposeInp.maxLength = 2000;
      purposeInp.value = model.paymentPurpose || "";
      purposeInp.placeholder = canEdit ? "Назначение платежа…" : "—";
      purposeInp.readOnly = !canEdit;
      if (canEdit) {
        purposeInp.addEventListener("input", () => {
          model.paymentPurpose = purposeInp.value;
          markDirty();
        });
      }

      const bankGroup = createDocHeaderGroup({
        title: "Банковские реквизиты",
        fields: [
          makeField("Вх. номер", inNum),
          makeField("Вх. дата", inDate),
          makeField("Назначение платежа", purposeInp, "dg-field--span2"),
        ],
      });
      extraGroups.append(bankGroup.el);
    }

    extraDetails.append(summaryEl, extraGroups);
    extraBar.append(extraDetails);
    headerWrap.append(extraBar);
    frag.append(headerWrap);

    // 5. Tabular section «Расшифровка платежа» (.dg-doc-section)
    const section = node("div", undefined, "dg-doc-section dg-pay-section");
    const tabsHost = node("div", undefined, "dg-ro-tabs-host");
    const tableHost = node("div", undefined, "dg-scroll dg-doc-scroll");

    const rowsTotalBadge = node("span", "", "dg-pay-rows-sum");
    const footerTotalEl = node("span", "", "dg-pay-footer-total");

    const syncTableTotals = () => {
      const rSum = roundMoney(model.rows.reduce((s, r) => s + (Number(r.sum) || 0), 0));
      const tabCtrl = createTableSectionTabs([{
        id: "breakdown",
        label: `Расшифровка платежа (${model.rows.length})`,
        icon: DOC_ICON_PATHS,
        sumText: money.format(rSum),
        active: true,
        onClick: () => {},
      }]);
      tabsHost.replaceChildren(tabCtrl.el);
      rowsTotalBadge.textContent = `Сумма документа: ${money.format(model.sum || 0)}`;
      footerTotalEl.textContent = `Всего: ${money.format(model.sum || 0)}`;
      if (document.activeElement !== sumInput) {
        sumInput.value = model.sum > 0 ? String(roundMoney(model.sum)) : "";
        sumInput.classList.toggle("dg-required-empty", !(model.sum > 0));
      }
    };

    const leftBtns = [];
    if (canEdit) {
      leftBtns.push(createTableActionButton({
        label: "Добавить строку",
        icon: ICONS.plus,
        variant: "primary",
        onClick: () => {
          closeActiveCell(true);
          const firstRow = model.rows[0];
          model.rows.push({
            line: 0,
            method: "вручную",
            sum: 0,
            advance: true,
            contractId: firstRow?.contractId || "",
            contract: firstRow?.contract || "",
            orderId: "",
            orderTitle: "",
            documentTitle: "",
            invoiceTitle: "",
            cashFlowItemId: model.cashFlowItemId || firstRow?.cashFlowItemId || "",
            cashFlowItem: model.cashFlowItem || firstRow?.cashFlowItem || "",
          });
          markDirty();
          paintBreakdownTable();
          syncTableTotals();
          const lastSumCell = tableHost.querySelector('tbody tr:last-child td[data-dg-edit-cell="sum"]');
          triggerPcCellEdit(lastSumCell);
        },
      }));
    }
    const panelToolbar = createTableToolbar({
      left: leftBtns,
      right: [rowsTotalBadge],
      className: "dg-ro-panel-toolbar",
    });

    const paintBreakdownTable = () => {
      closeActiveCell(false);
      const table = node("table", undefined, "dg-table dg-table--editor dg-pay-table");
      const thead = table.createTHead();
      const hr = thead.insertRow();
      const colDefs = [
        { key: "idx", label: "№", cls: "dg-align-center", w: 42, resizable: false },
        { key: "method", label: "Способ", cls: "", w: 90 },
        { key: "sum", label: "Сумма", cls: "dg-align-right", w: 120 },
        { key: "advance", label: "Тип оплаты", cls: "", w: 115 },
        { key: "contract", label: "Договор", cls: "", w: 190 },
        { key: "order", label: "Заказ", cls: "", w: 220 },
        { key: "doc", label: "Документ", cls: "", w: 150 },
        { key: "invoice", label: "Счёт на оплату", cls: "", w: 140 },
        { key: "cf", label: "Статья ДДС", cls: "", w: 180 },
      ];
      const payLeafCols = [];
      for (const c of colDefs) {
        const th = node("th", c.label, c.cls);
        if (c.w) th.style.width = `${c.w}px`;
        hr.append(th);
        payLeafCols.push({ th, key: c.key, label: c.label, width: c.w, resizable: c.resizable !== false });
      }
      attachManualTableColumnResizers(table, "payment-breakdown", payLeafCols, {
        title: "Ширина столбцов: Расшифровка платежа",
      });

      const tbody = table.createTBody();
      attachPcRowSelectionGuard(tbody);
      const selectedRowIdxs = new Set();
      let anchorIdx = null;
      const syncPaySelDom = () => {
        for (const rowEl of tbody.querySelectorAll("tr[data-pay-row-idx]")) {
          rowEl.classList.toggle("is-selected", selectedRowIdxs.has(Number(rowEl.dataset.payRowIdx)));
        }
      };
      tableHost._paySelectAllShortcut?.destroy?.();
      tableHost._paySelectAllShortcut = attachPcSelectAllShortcut({
        isActive: () => tbody.isConnected && !tableHost.hidden && !tableHost.closest("[hidden]"),
        onSelectAll: () => {
          if (!model.rows.length) return false;
          selectedRowIdxs.clear();
          for (let i = 0; i < model.rows.length; i += 1) selectedRowIdxs.add(i);
          anchorIdx = model.rows.length - 1;
          syncPaySelDom();
          return true;
        },
      });
      if (model.rows.length) {
        const orderedIdxs = model.rows.map((_, i) => i);
        tbody.addEventListener("click", (e) => {
          if (e.target instanceof Element && e.target.closest("input, button, a, select, textarea, .dg-cell-editing, .dg-uiselect, .dg-ro-picker")) return;
          const tr = e.target instanceof Element ? e.target.closest("tr[data-pay-row-idx]") : null;
          if (!tr) return;
          const res = applyPcRowSelectionClick(e, {
            key: Number(tr.dataset.payRowIdx),
            orderedKeys: orderedIdxs,
            selectedSet: selectedRowIdxs,
            anchorKey: anchorIdx,
          });
          anchorIdx = res.anchorKey;
          syncPaySelDom();
        });
        if (canEdit) {
          tbody.addEventListener("contextmenu", (e) => {
            const tr = e.target instanceof Element ? e.target.closest("tr[data-pay-row-idx]") : null;
            if (!tr) return;
            e.preventDefault();
            e.stopPropagation();
            const rowIdx = Number(tr.dataset.payRowIdx);
            if (!selectedRowIdxs.has(rowIdx)) {
              selectedRowIdxs.clear();
              selectedRowIdxs.add(rowIdx);
              anchorIdx = rowIdx;
              syncPaySelDom();
            }
            payRowCtx.open(e, [{
              label: "Удалить строку",
              icon: ICONS.trash,
              kbd: "Del",
              danger: true,
              run: () => {
                closeActiveCell(false);
                const toDelete = [...selectedRowIdxs].sort((a, b) => b - a);
                for (const i of toDelete) {
                  if (i >= 0 && i < model.rows.length) model.rows.splice(i, 1);
                }
                syncHeaderSumFromRows();
                markDirty();
                paintBreakdownTable();
                syncTableTotals();
              },
            }]);
          });
        }
        model.rows.forEach((row, idx) => {
          const tr = tbody.insertRow();
          tr.dataset.payRowIdx = String(idx);

          const cIdx = tr.insertCell();
          cIdx.className = "dg-align-center dg-ro-line-col";
          cIdx.textContent = String(idx + 1);

          const cMethod = tr.insertCell();
          cMethod.textContent = row.method || "вручную";

          // Click-to-edit: Сумма
          const cSum = tr.insertCell();
          cSum.className = `dg-align-right dg-ed-sum-val${canEdit ? " dg-cell-editable" : ""}`;
          cSum.dataset.dgEditCell = "sum";
          const paintRowSum = () => {
            cSum.textContent = money.format(Number(row.sum) || 0);
            cSum.classList.toggle("dg-cell-required", canEdit && !(Number(row.sum) > 0));
          };
          paintRowSum();
          if (canEdit) {
            attachPcCellEditTrigger(cSum, () => {
              if (activeCellEditor?.td === cSum) return;
              closeActiveCell(true);
              const prevSum = row.sum;
              cSum.classList.remove("dg-cell-required");
              cSum.classList.add("dg-cell-editing");
              const inp = node("input", undefined, "dg-cell-input dg-cell-input--inline dg-cell-input--sum");
              inp.type = "number";
              inp.min = "0";
              inp.step = "0.01";
              inp.value = row.sum > 0 ? String(roundMoney(row.sum)) : "";
              let done = false;
              const finish = (commit = true) => {
                if (done) return;
                done = true;
                if (activeCellEditor?.td === cSum) activeCellEditor = null;
                cSum.classList.remove("dg-cell-editing");
                row.sum = commit ? parseMoneyInput(inp.value, prevSum) : prevSum;
                syncHeaderSumFromRows();
                paintRowSum();
                syncTableTotals();
                if (commit && row.sum !== prevSum) markDirty();
              };
              inp.addEventListener("input", () => {
                row.sum = parseMoneyInput(inp.value, 0);
                syncHeaderSumFromRows();
                syncTableTotals();
                markDirty();
              });
              inp.addEventListener("keydown", (ev) => {
                if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
                else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); finish(false); }
              });
              inp.addEventListener("blur", () => finish(true));
              activeCellEditor = { td: cSum, finish };
              cSum.replaceChildren(inp);
              inp.focus();
              inp.select();
            });
          }

          // Click-to-edit: Тип оплаты (предоплата / оплата)
          const cAdv = tr.insertCell();
          cAdv.className = canEdit ? "dg-cell-editable" : "";
          cAdv.dataset.dgEditCell = "advance";
          const paintAdv = () => { cAdv.textContent = row.advance ? "предоплата" : "оплата"; };
          paintAdv();
          if (canEdit) {
            attachPcCellEditTrigger(cAdv, () => {
              if (activeCellEditor?.td === cAdv) return;
              closeActiveCell(true);
              cAdv.classList.add("dg-cell-editing");
              let done = false;
              let advCtrl = null;
              const finish = () => {
                if (done) return;
                done = true;
                if (activeCellEditor?.td === cAdv) activeCellEditor = null;
                advCtrl?.destroy();
                cAdv.classList.remove("dg-cell-editing");
                paintAdv();
              };
              advCtrl = createUiKitSelect({
                ariaLabel: "Тип оплаты",
                options: [
                  { value: "1", label: "предоплата" },
                  { value: "0", label: "оплата" },
                ],
                value: row.advance ? "1" : "0",
                onChange: (nextVal) => {
                  const nextAdv = nextVal === "1";
                  if (nextAdv !== Boolean(row.advance)) {
                    row.advance = nextAdv;
                    markDirty();
                  }
                  finish();
                },
              });
              advCtrl.el.addEventListener("focusout", () => {
                setTimeout(() => {
                  if (!done && !cAdv.contains(document.activeElement)) finish();
                }, 140);
              });
              activeCellEditor = { td: cAdv, finish };
              cAdv.replaceChildren(advCtrl.el);
              void advCtrl.open();
            });
          }

          // Click-to-edit picker helper for Contract / Order / CashFlowItem
          const makeLookupCell = (cellKey, field, idProp, nameProp, placeholder, getPartyFn) => {
            const cell = tr.insertCell();
            if (canEdit) cell.classList.add("dg-cell-editable");
            cell.dataset.dgEditCell = cellKey;
            const paintVal = () => { cell.textContent = row[nameProp] || "—"; };
            paintVal();
            if (canEdit) {
              attachPcCellEditTrigger(cell, () => {
                if (activeCellEditor?.td === cell) return;
                closeActiveCell(true);
                cell.classList.add("dg-cell-editing");
                let done = false;
                let pickerCtrl = null;
                const finish = () => {
                  if (done) return;
                  done = true;
                  if (activeCellEditor?.td === cell) activeCellEditor = null;
                  pickerCtrl?.destroy();
                  cell.classList.remove("dg-cell-editing");
                  paintVal();
                };
                pickerCtrl = createLookupPicker({
                  field,
                  initialId: row[idProp],
                  initialName: row[nameProp],
                  placeholder,
                  getPartyId: getPartyFn,
                  getDate: () => model.date || localDate(),
                  editable: true,
                  signal: controller.signal,
                  onSelect(item) {
                    row[idProp] = item.id || "";
                    row[nameProp] = item.name || "";
                    markDirty();
                    finish();
                  },
                });
                pickerCtrl.el.addEventListener("focusout", () => {
                  setTimeout(() => {
                    if (!done && !cell.contains(document.activeElement)) finish();
                  }, 140);
                });
                activeCellEditor = { td: cell, finish };
                cell.replaceChildren(pickerCtrl.el);
                pickerCtrl.input.click();
              });
            }
          };

          makeLookupCell("contract", "contractId", "contractId", "contract", "Договор…", () => model.partyId || "");
          makeLookupCell("order", "customerOrderId", "orderId", "orderTitle", "Заказ…", () => model.partyId || "");

          const cDoc = tr.insertCell();
          cDoc.textContent = row.documentTitle || "—";

          const cInv = tr.insertCell();
          cInv.textContent = row.invoiceTitle || "—";

          makeLookupCell("cf", "cashFlowItemId", "cashFlowItemId", "cashFlowItem", "Статья ДДС…", () => "");
        });
      }
      tableHost.replaceChildren(table);
      syncTableEmptyState(tableHost, model.rows.length ? false : {
        visible: true,
        compact: true,
        text: "Нет строк расшифровки. Нажмите «Добавить строку».",
      });
    };

    paintBreakdownTable();
    syncTableTotals();
    section.append(tabsHost, panelToolbar.el, tableHost);
    frag.append(section);

    // 6. Footer (.dg-footer)
    const footer = node("div", undefined, "dg-footer dg-pay-footer");
    const fLeft = node("div", undefined, "dg-footer__left");
    const stateText = !documentId
      ? "Новый документ (не записан)"
      : model.deletionMark
        ? "Помечен на удаление"
        : model.posted
          ? "Проведён в 1С"
          : "Записан (не проведён)";
    fLeft.append(node("span", stateText, "dg-footer__meta"));
    const fRight = node("div", undefined, "dg-footer__right");
    fRight.append(footerTotalEl);
    footer.append(fLeft, fRight);
    frag.append(footer, payRowCtx.el);

    root.replaceChildren(frag);
    applyDocumentLockState(root, Boolean(lockSession?.hasOthers));
  };

  let lastLoadedAt = Date.now();
  let reloading = false;
  render();
  if (documentId) {
    void acquireLockIfExisting();
  }

  return {
    key,
    get kind() { return model.kind; },
    get documentId() { return documentId; },
    get el() { return root; },
    get title() { return computeTabTitle(model, documentId); },
    get subtitle() { return computeTabSubtitle(model); },
    get hasDraft() { return dirty; },
    async reloadFromServer() {
      if (!documentId || dirty || saving || reloading || Date.now() - lastLoadedAt < 350) return;
      reloading = true;
      try {
        const payload = await paymentApi({
          operation: "paymentPrepare",
          kind: model.kind,
          documentId,
        }, controller.signal);
        if (!documentId || dirty || saving || !payload?.paymentDoc) return;
        lastLoadedAt = Date.now();
        version = payload.version || version;
        model = structuredClone(payload.paymentDoc);
        feedback = null;
        render();
        notifyTabsChanged();
      } catch {
        // Keep current rendered payment form on transient error.
      } finally {
        reloading = false;
      }
    },
    show() { root.hidden = false; },
    hide() { closeActiveCell(true); payRowCtx.close(); root.hidden = true; },
    destroy() {
      closeActiveCell(false);
      payRowCtx.close();
      cleanupPickers();
      controller.abort();
      lockSession?.release();
      lockSession = null;
      root.remove();
    },
  };
}

function mountAndActivateTab(tab) {
  const host = ensureHost();
  if (!host) return;
  for (const existing of tabs.values()) {
    existing.hide();
  }
  if (!tab.el.parentElement) host.append(tab.el);
  activeTabKey = tab.key;
  tab.show();
  host.hidden = false;
  void tab.reloadFromServer?.();
  notifyTabsChanged();
}

export async function startCashReceiptFromOrder(baseDocumentId, { onReturnToSource } = {}) {
  if (!baseDocumentId) return null;
  try {
    const payload = await paymentApi({
      operation: "paymentPrepare",
      kind: "cashReceipt",
      baseDocumentId,
    });
    const key = `pay-new-${localSeq++}`;
    const tab = createPaymentTabController({ key, kind: "cashReceipt", initialPayload: payload, onReturnToSource });
    tabs.set(key, tab);
    mountAndActivateTab(tab);
    return tab;
  } catch (err) {
    await dgConfirmDialog({
      title: "Поступление в кассу",
      text: err?.message || "Не удалось подготовить поступление в кассу.",
      confirmLabel: "Понятно",
      alertOnly: true,
    });
    return null;
  }
}

export async function startBankReceiptFromOrder(baseDocumentId, { onReturnToSource } = {}) {
  if (!baseDocumentId) return null;
  const target = await askBankPaymentTarget();
  if (!target) return null;
  try {
    const payload = await paymentApi({
      operation: "paymentPrepare",
      kind: "bankReceipt",
      baseDocumentId,
      paymentTarget: target,
    });
    const key = `pay-new-${localSeq++}`;
    const tab = createPaymentTabController({ key, kind: "bankReceipt", initialPayload: payload, onReturnToSource });
    tabs.set(key, tab);
    mountAndActivateTab(tab);
    return tab;
  } catch (err) {
    await dgConfirmDialog({
      title: "Поступление на счёт",
      text: err?.message || "Не удалось подготовить поступление на счёт.",
      confirmLabel: "Понятно",
      alertOnly: true,
    });
    return null;
  }
}

export async function openExistingPaymentDocument(kind, documentId, { onReturnToSource } = {}) {
  if (!documentId || (kind !== "cashReceipt" && kind !== "bankReceipt")) return null;
  for (const existing of tabs.values()) {
    if (existing.documentId === documentId && existing.kind === kind) {
      mountAndActivateTab(existing);
      return existing;
    }
  }
  try {
    const payload = await paymentApi({
      operation: "paymentPrepare",
      kind,
      documentId,
    });
    const key = `pay-${kind}-${documentId}`;
    const tab = createPaymentTabController({ key, kind, initialPayload: payload, onReturnToSource });
    tabs.set(key, tab);
    mountAndActivateTab(tab);
    return tab;
  } catch (err) {
    await dgConfirmDialog({
      title: docKindLabel(kind),
      text: err?.message || "Не удалось открыть платёжный документ.",
      confirmLabel: "Понятно",
      alertOnly: true,
    });
    return null;
  }
}

export function getDesktopPaymentDocs() {
  const docs = [];
  for (const tab of tabs.values()) {
    docs.push({
      key: tab.key,
      kind: tab.kind,
      title: tab.title,
      subtitle: tab.subtitle,
      hasDraft: tab.hasDraft,
      active: tab.key === activeTabKey,
    });
  }
  return { docs, activeKey: activeTabKey };
}

export function activateDesktopPaymentDoc(key) {
  const tab = tabs.get(key);
  if (!tab) return false;
  mountAndActivateTab(tab);
  return true;
}

export function suspendActiveDesktopPaymentDoc() {
  if (activeTabKey) {
    tabs.get(activeTabKey)?.hide();
    activeTabKey = null;
  }
  const host = ensureHost();
  if (host) host.hidden = true;
  notifyTabsChanged();
}

export async function closeDesktopPaymentDoc(key, { force = false } = {}) {
  const tab = tabs.get(key);
  if (!tab) return true;
  if (!force && tab.hasDraft) {
    const discard = await dgConfirmDialog({
      title: "Несохранённые изменения",
      text: `Закрыть «${tab.title}» без сохранения?`,
      confirmLabel: "Закрыть без сохранения",
      cancelLabel: "Остаться",
      danger: true,
    });
    if (!discard) return false;
  }
  tab.destroy();
  tabs.delete(key);
  if (activeTabKey === key) {
    activeTabKey = null;
    const host = ensureHost();
    if (host) host.hidden = true;
  }
  notifyTabsChanged();
  return true;
}

export function exitDesktopPaymentDocHost() {
  suspendActiveDesktopPaymentDoc();
}
