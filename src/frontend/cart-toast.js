export function createCartToast(container) {
  const toast = document.createElement("div");
  toast.className = "cart-toast";
  toast.hidden = true;
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  const supportsPopover = typeof toast.showPopover === "function";
  if (supportsPopover) toast.setAttribute("popover", "manual");

  const icon = document.createElement("span");
  icon.className = "cart-toast__icon";
  icon.setAttribute("aria-hidden", "true");
  const textEl = document.createElement("span");
  textEl.className = "cart-toast__text";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "cart-toast__close";
  closeBtn.setAttribute("aria-label", "Закрыть уведомление");
  closeBtn.textContent = "×";
  toast.append(icon, textEl, closeBtn);
  container.append(toast);

  let timeout;
  let hovered = false;
  let currentError = false;

  const hide = () => {
    clearTimeout(timeout);
    if (supportsPopover) {
      try { if (toast.matches(":popover-open")) toast.hidePopover(); } catch { /* ignore */ }
    }
    toast.hidden = true;
  };

  const scheduleHide = (ms) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => { if (!hovered) hide(); }, ms);
  };

  closeBtn.addEventListener("click", hide);
  toast.addEventListener("mouseenter", () => { hovered = true; clearTimeout(timeout); });
  toast.addEventListener("mouseleave", () => {
    hovered = false;
    if (!toast.hidden) scheduleHide(currentError ? 4000 : 2500);
  });

  return (message, error = false) => {
    clearTimeout(timeout);
    if (!message) {
      hide();
      return;
    }
    currentError = typeof error === "object" && error !== null
      ? error.tone === "error" || Boolean(error.error)
      : Boolean(error);
    textEl.textContent = message;
    icon.textContent = currentError ? "!" : "✓";
    toast.classList.toggle("is-error", currentError);
    toast.setAttribute("role", currentError ? "alert" : "status");
    toast.setAttribute("aria-live", currentError ? "assertive" : "polite");
    toast.hidden = false;
    // Re-trigger entry animation when repeated error occurs so user notices every click.
    toast.classList.remove("is-pulsing");
    void toast.offsetWidth;
    toast.classList.add("is-pulsing");
    if (supportsPopover) {
      try {
        if (toast.matches(":popover-open")) toast.hidePopover();
        toast.showPopover();
      } catch { /* fallback to fixed positioning */ }
    }
    scheduleHide(currentError ? 7500 : 4000);
  };
}
