import { createCartToast } from "./cart-toast.js";

const maxLinkItems = 50;

export function createNomenclatureInterchangeableDialog({ onLinked } = {}) {
  const dialog = document.getElementById("nomenclature-interchangeable-dialog");
  const form = document.getElementById("nomenclature-interchangeable-form");
  const summary = document.getElementById("nomenclature-interchangeable-summary");
  const list = document.getElementById("nomenclature-interchangeable-list");
  const chainInput = document.getElementById("nomenclature-interchangeable-chain");
  const status = document.getElementById("nomenclature-interchangeable-status");
  const cancelButton = document.getElementById("nomenclature-interchangeable-cancel");
  const submitButton = document.getElementById("nomenclature-interchangeable-submit");
  const showToast = createCartToast(document.body);

  if (!dialog || !form || !summary || !list || !chainInput || !status || !cancelButton || !submitButton) {
    return { open() {} };
  }

  let selectedProducts = [];
  let submitting = false;
  let opener = null;

  const setBusy = (busy) => {
    submitting = busy;
    chainInput.disabled = busy;
    cancelButton.disabled = busy;
    submitButton.disabled = busy || selectedProducts.length < 2 || selectedProducts.length > maxLinkItems;
  };

  const renderProducts = () => {
    list.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const item of selectedProducts) {
      const row = document.createElement("li");
      row.className = "nomenclature-interchangeable__item";
      const name = document.createElement("button");
      name.type = "button";
      name.className = "part-card-link nomenclature-interchangeable__name";
      name.textContent = item.name;
      name.dataset.openNomenclaturePart = "";
      if (item.id) name.dataset.partProductId = item.id;
      name.dataset.partArticle = item.article || "";
      name.dataset.partTitle = item.name || "";
      name.title = "Открыть карточку товара в 1С";
      row.append(name);
      if (item.article) {
        const article = document.createElement("span");
        article.className = "nomenclature-interchangeable__article";
        article.textContent = item.article;
        row.append(article);
      }
      fragment.append(row);
    }
    list.append(fragment);
  };

  const open = (products, trigger = null) => {
    const unique = [];
    const seen = new Set();
    for (const item of products ?? []) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    if (unique.length < 2) return;
    selectedProducts = unique;
    opener = trigger;
    chainInput.checked = true;
    summary.textContent = `Выбрано товаров: ${unique.length.toLocaleString("ru-RU")}`;
    renderProducts();
    if (unique.length > maxLinkItems) {
      status.textContent = `За один раз можно объединить не более ${maxLinkItems} товаров. Уменьшите выделение.`;
      status.dataset.tone = "error";
    } else {
      status.textContent = "";
      delete status.dataset.tone;
    }
    setBusy(false);
    dialog.showModal();
    submitButton.focus();
  };

  cancelButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (submitting) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    selectedProducts = [];
    list.replaceChildren();
    status.textContent = "";
    delete status.dataset.tone;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || selectedProducts.length < 2 || selectedProducts.length > maxLinkItems) return;
    setBusy(true);
    status.textContent = "Сохраняем связи в 1С…";
    delete status.dataset.tone;
    try {
      const response = await fetch("/api/nomenclature/replacements/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: selectedProducts.map((item) => item.id),
          chain: chainInput.checked,
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось связать взаимозаменяемые товары.");
      }
      const linkedCount = Number.isSafeInteger(payload.linkedCount) ? payload.linkedCount : selectedProducts.length;
      const linkedIds = selectedProducts.map((item) => item.id);
      dialog.close();
      showToast(`Связано взаимозаменяемых товаров: ${linkedCount.toLocaleString("ru-RU")}.`);
      onLinked?.(linkedIds, linkedCount);
    } catch (error) {
      status.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте связи в 1С перед повтором."
        : error instanceof Error ? error.message : "Не удалось связать взаимозаменяемые товары.";
      status.dataset.tone = "error";
    } finally {
      setBusy(false);
    }
  });

  return { open };
}
