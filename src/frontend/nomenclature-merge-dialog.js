import { createCartToast } from "./cart-toast.js";
import { renderProductMergeView } from "./product-merge-ui.js?v=split-3";
import { catalogueUrl, openProductCard } from "./product-card.js?v=split-4";

const MAX_MERGE_ITEMS = 20;

export function createNomenclatureMergeDialog({ onMerged } = {}) {
  const dialog = document.getElementById("nomenclature-merge-dialog");
  const body = document.getElementById("nomenclature-merge-body");
  const closeButton = document.getElementById("nomenclature-merge-close");
  const showToast = createCartToast(document.body);

  if (!dialog || !body || !closeButton) {
    return { open() {}, close() {} };
  }

  let activeAbort = null;
  let activeView = null;
  let returnFocusTo = null;

  const cleanup = () => {
    activeView?.abort();
    activeView = null;
    activeAbort?.abort();
    activeAbort = null;
    body.replaceChildren();
  };

  const close = () => {
    if (dialog.open) dialog.close();
  };

  closeButton.addEventListener("click", close);

  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    cleanup();
    const trigger = returnFocusTo;
    returnFocusTo = null;
    trigger?.focus?.({ preventScroll: true });
  });

  const open = (products, trigger = null) => {
    const unique = [];
    const seen = new Set();
    for (const item of Array.isArray(products) ? products : []) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    if (unique.length < 2) {
      showToast("Выберите минимум 2 карточки для объединения.", true);
      return;
    }
    if (unique.length > MAX_MERGE_ITEMS) {
      showToast(`За один раз можно объединить не более ${MAX_MERGE_ITEMS} карточек.`, true);
      return;
    }

    cleanup();
    returnFocusTo = trigger;
    const abort = new AbortController();
    activeAbort = abort;

    if (!dialog.open) dialog.showModal();
    closeButton.focus();

    activeView = renderProductMergeView({
      body,
      initialIds: unique.map((item) => item.id),
      signal: abort.signal,
      isCurrent: () => activeAbort === abort && dialog.open,
      openRelatedCard: (relatedProduct) => {
        const focusTarget = returnFocusTo;
        returnFocusTo = null;
        close();
        openProductCard(relatedProduct, focusTarget, catalogueUrl(relatedProduct));
      },
      onCompleted: (result) => {
        showToast(`Объединено карточек: ${result.mergedCount}. Основная: «${result.targetName}».`);
        onMerged?.(result);
      },
      onCancel: close,
    });
  };

  return { open, close };
}
