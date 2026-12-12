import { createCartToast } from "./cart-toast.js";
import { renderProductMergeView } from "./product-merge-ui.js?v=split-5";
import { catalogueUrl, openProductCard } from "./product-card.js?v=writeoff-orders-1";
import { removeDockedCard, upsertDockedCard } from "./nomenclature-card-dock.js?v=split-5";

const MAX_MERGE_ITEMS = 20;
const MERGE_DOCK_KEY = "nomenclature-merge-dialog";

export function createNomenclatureMergeDialog({ onMerged } = {}) {
  const dialog = document.getElementById("nomenclature-merge-dialog");
  const body = document.getElementById("nomenclature-merge-body");
  const minimizeButton = document.getElementById("nomenclature-merge-minimize");
  const closeButton = document.getElementById("nomenclature-merge-close");
  const showToast = createCartToast(document.body);

  if (!dialog || !body || !closeButton) {
    return { open() {}, close() {} };
  }

  let activeAbort = null;
  let activeView = null;
  let returnFocusTo = null;
  let closingForMinimize = false;
  let savedCount = 0;
  let savedScroll = 0;
  let mergeCompleted = false;

  const cleanup = () => {
    removeDockedCard(MERGE_DOCK_KEY);
    activeView?.abort();
    activeView = null;
    activeAbort?.abort();
    activeAbort = null;
    savedCount = 0;
    savedScroll = 0;
    mergeCompleted = false;
    body.replaceChildren();
  };

  const close = () => {
    closingForMinimize = false;
    if (dialog.open) dialog.close();
    else cleanup();
  };

  const restore = (trigger = null) => {
    if (!activeView || !activeAbort || activeAbort.signal.aborted) {
      removeDockedCard(MERGE_DOCK_KEY);
      return;
    }
    removeDockedCard(MERGE_DOCK_KEY);
    returnFocusTo = trigger;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = savedScroll;
    closeButton.focus();
  };

  const minimize = () => {
    if (!dialog.open || !activeView) return;
    activeView.pause?.();
    savedScroll = dialog.scrollTop;
    const countNow = body.querySelectorAll(".product-merge-card").length || savedCount;
    upsertDockedCard({
      key: MERGE_DOCK_KEY,
      title: "Объединение карточек",
      subtitle: countNow > 0 ? `${countNow} поз.` : "",
      badge: mergeCompleted
        ? { text: "Объединение · готово", tone: "done" }
        : { text: "Объединение", tone: "merge" },
      hasDraft: !mergeCompleted,
      onRestore: (restoreTrigger) => restore(restoreTrigger),
      onClose: () => cleanup(),
    });
    closingForMinimize = true;
    dialog.close();
  };

  minimizeButton?.addEventListener("click", minimize);
  closeButton.addEventListener("click", close);

  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    if (closingForMinimize) {
      closingForMinimize = false;
      const trigger = returnFocusTo;
      returnFocusTo = null;
      trigger?.focus?.({ preventScroll: true });
      return;
    }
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
    savedCount = unique.length;
    mergeCompleted = false;
    const abort = new AbortController();
    activeAbort = abort;

    if (!dialog.open) dialog.showModal();
    closeButton.focus();

    activeView = renderProductMergeView({
      body,
      initialIds: unique.map((item) => item.id),
      signal: abort.signal,
      isCurrent: () => activeAbort === abort && !abort.signal.aborted,
      openRelatedCard: (relatedProduct) => {
        const focusTarget = returnFocusTo;
        returnFocusTo = null;
        close();
        openProductCard(relatedProduct, focusTarget, catalogueUrl(relatedProduct));
      },
      onCompleted: (result) => {
        mergeCompleted = true;
        showToast(`Объединено карточек: ${result.mergedCount}. Основная: «${result.targetName}».`);
        onMerged?.(result);
      },
      onCancel: close,
    });
  };

  return { open, close };
}
