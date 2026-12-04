export function openAutopiterReturnMemo(returnFocusTo = null) {
  return showAutopiterDialog({ mode: "info", returnFocusTo });
}

export function confirmAutopiterCartAdd(returnFocusTo = null) {
  return showAutopiterDialog({ mode: "confirm", returnFocusTo });
}

let initialized = false;
let pendingResolve = null;
let returnTarget = null;
let currentMode = "info";

function getElements() {
  return {
    dialog: document.querySelector("#autopiter-return-dialog"),
    title: document.querySelector("#autopiter-return-dialog-title"),
    subtitle: document.querySelector("#autopiter-return-dialog-subtitle"),
    closeBtn: document.querySelector("#autopiter-return-dialog-close"),
    confirmBox: document.querySelector("#autopiter-return-confirm-box"),
    confirmCheck: document.querySelector("#autopiter-return-confirm-check"),
    infoFooter: document.querySelector("#autopiter-return-footer-info"),
    okBtn: document.querySelector("#autopiter-return-dialog-ok"),
    confirmFooter: document.querySelector("#autopiter-return-footer-confirm"),
    declineBtn: document.querySelector("#autopiter-return-dialog-decline"),
    acceptBtn: document.querySelector("#autopiter-return-dialog-accept"),
  };
}

function finish(confirmed) {
  const resolve = pendingResolve;
  pendingResolve = null;
  const { dialog } = getElements();
  if (dialog?.open) dialog.close();
  if (resolve) resolve(Boolean(confirmed));
}

function ensureInitialized() {
  if (initialized) return;
  const { dialog, closeBtn, confirmCheck, okBtn, declineBtn, acceptBtn } = getElements();
  if (!dialog) return;
  initialized = true;

  confirmCheck?.addEventListener("change", () => {
    if (acceptBtn) acceptBtn.disabled = !confirmCheck.checked;
  });
  closeBtn?.addEventListener("click", () => finish(false));
  okBtn?.addEventListener("click", () => finish(false));
  declineBtn?.addEventListener("click", () => finish(false));
  acceptBtn?.addEventListener("click", () => {
    if (currentMode === "confirm" && confirmCheck?.checked) finish(true);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) finish(false);
  });
  dialog.addEventListener("close", () => {
    const resolve = pendingResolve;
    pendingResolve = null;
    if (resolve) resolve(false);
    const target = returnTarget;
    returnTarget = null;
    if (target?.isConnected && !target.hidden) target.focus({ preventScroll: true });
  });
}

function showAutopiterDialog({ mode, returnFocusTo }) {
  ensureInitialized();
  const {
    dialog, title, subtitle, closeBtn, confirmBox, confirmCheck,
    infoFooter, confirmFooter, declineBtn, acceptBtn,
  } = getElements();
  if (!dialog) return Promise.resolve(mode === "confirm");
  if (pendingResolve) finish(false);

  currentMode = mode;
  returnTarget = returnFocusTo;
  const isConfirm = mode === "confirm";
  if (title) {
    title.textContent = isConfirm
      ? "Вы добавляете товар Автопитер в корзину"
      : "Памятка по возвратам Автопитер";
  }
  if (subtitle) {
    subtitle.textContent = isConfirm
      ? "Убедитесь перед добавлением, что товар подходит под условия возврата или вы принимаете риск отказа."
      : "Условия для оптовых клиентов при заказе и приёмке товара";
  }
  if (confirmBox) confirmBox.hidden = !isConfirm;
  if (confirmCheck) confirmCheck.checked = false;
  if (acceptBtn) acceptBtn.disabled = true;
  if (infoFooter) infoFooter.hidden = isConfirm;
  if (confirmFooter) confirmFooter.hidden = !isConfirm;

  return new Promise((resolve) => {
    pendingResolve = resolve;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector(".autopiter-return-dialog__body")?.scrollTo(0, 0);
    if (isConfirm) declineBtn?.focus();
    else closeBtn?.focus();
  });
}
