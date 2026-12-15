const quantity = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const roundQuantity = (value) => Math.round(value * 1000) / 1000;
const HEX_STOCK_COLOR = /^#[0-9a-f]{6}$/i;

export function resolveStockIndicationColor(row, total, { allowZeroFallback = false } = {}) {
  if (typeof row?.stockColor === "string") {
    return HEX_STOCK_COLOR.test(row.stockColor) ? row.stockColor : "";
  }
  if (typeof total !== "number" || !Number.isFinite(total)) return "";
  if (total <= 0) return allowZeroFallback ? "#ff4d4d" : "";
  if (total <= 1) return "#f8a5a5";
  if (total <= 2) return "#fbd5d5";
  return "";
}

export function applyStockIndication(cell, row, total, options) {
  if (!cell) return;
  const color = resolveStockIndicationColor(row, total, options);
  if (color) {
    cell.classList.add("has-stock-indication");
    cell.style.setProperty("--stock-indication-bg", color);
  } else {
    cell.classList.remove("has-stock-indication");
    cell.style.removeProperty("--stock-indication-bg");
  }
}

export function stockColumnHeader(label = "Остаток") {
  const fragment = document.createDocumentFragment();
  const title = document.createElement("span");
  title.className = "stock-split-title";
  title.textContent = label;
  const pair = document.createElement("div");
  pair.className = "stock-split-pair stock-split-header";
  pair.setAttribute("aria-hidden", "true");
  const original = document.createElement("span");
  original.textContent = "О";
  const replacement = document.createElement("span");
  replacement.textContent = "З";
  pair.append(original, replacement);
  fragment.append(title, pair);
  return fragment;
}

export function renderStockGroups(container, product, details, renderName = (line) => line.name) {
  const groups = [];
  if (details.original > 0) {
    groups.push(["original", "Оригинал", [{ ...product, id: product.id ?? product.productId, quantity: details.original }]]);
  }
  const availableReplacements = details.replacements.filter((line) => line.quantity > 0);
  if (availableReplacements.length) groups.push(["replacements", "Замена", availableReplacements]);
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.textContent = "Свободного остатка нет";
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...groups.map(([key, title, lines]) => {
    const section = document.createElement("section");
    const heading = document.createElement("p");
    heading.className = "stock-detail-group-title";
    heading.id = container.id + "-" + key;
    heading.textContent = title;
    section.setAttribute("aria-labelledby", heading.id);
    section.append(heading);
    const list = document.createElement("dl");
    for (const line of lines) {
      const row = document.createElement("div");
      const name = document.createElement("dt");
      const count = document.createElement("dd");
      name.append(renderName(line));
      if (line.article) {
        const article = document.createElement("small");
        article.textContent = line.article;
        name.append(article);
      }
      count.textContent = quantity.format(line.quantity);
      row.append(name, count);
      list.append(row);
    }
    section.append(list);
    return section;
  }));
}

export function stockQuantity(product, total, popover, cardUrl, { mobileTags = false } = {}) {
  if (total == null) return "—";
  const details = product.stockDetails;
  const original = details ? details.original : total;
  const replacement = details
    ? roundQuantity(details.replacements.reduce((sum, line) => sum + (line.quantity > 0 ? line.quantity : 0), 0))
    : 0;
  const pair = document.createElement("div");
  pair.className = "stock-split-pair";
  if (mobileTags) pair.classList.add("stock-split-pair--mobile-tags");

  const originalCell = document.createElement("span");
  originalCell.className = "stock-split-original";
  const showOriginal = original > 0 || replacement <= 0;
  if (showOriginal) {
    const originalText = quantity.format(original > 0 ? original : total);
    if (mobileTags && original > 0) {
      const tag = document.createElement("span");
      tag.className = "stock-split-mobile-tag";
      tag.setAttribute("aria-hidden", "true");
      tag.textContent = "О ";
      originalCell.append(tag);
    }
    originalCell.append(originalText);
    originalCell.title = original > 0 ? `Оригинал: ${originalText}` : `Остаток: ${originalText}`;
  } else {
    originalCell.classList.add("stock-split-empty");
  }

  const replacementCell = document.createElement("span");
  replacementCell.className = "stock-split-replacement";
  if (replacement > 0 && details) {
    const replacementText = quantity.format(replacement);
    const totalText = quantity.format(total);
    const originalText = quantity.format(original);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stock-details-trigger stock-details-replacement";
    if (mobileTags) {
      const tag = document.createElement("span");
      tag.className = "stock-split-mobile-tag";
      tag.setAttribute("aria-hidden", "true");
      tag.textContent = "З ";
      button.append(tag);
    }
    button.append(replacementText);
    button.title = original > 0
      ? `Замена: ${replacementText} (всего с оригиналом: ${totalText}) — наведите или нажмите для просмотра`
      : `Замена: ${replacementText} (оригинала нет) — наведите или нажмите для просмотра`;
    button.setAttribute("aria-label",
      `Остаток замен ${replacementText}${original > 0 ? `, оригинал ${originalText}, всего ${totalText}` : ", оригинала нет"}. ${product.name}`);
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    if (popover?.id) button.setAttribute("aria-controls", popover.id);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      popover?.openStock?.(button, product, total, event, cardUrl);
    });
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") {
        popover?.scheduleHoverStock?.(button, product, total, cardUrl);
      }
    });
    button.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") {
        popover?.scheduleHoverClose?.();
      }
    });
    replacementCell.append(button);
  } else {
    replacementCell.classList.add("stock-split-empty");
  }

  pair.append(originalCell, replacementCell);
  return pair;
}
