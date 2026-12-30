import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { createNomenclatureAddOrder } from "./nomenclature-add-order-dialog.js?v=split-6";
import { getCartStatusForNomenclature } from "./cart-ui.js?v=partial-import-1";
import { applyStockIndication, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { catalogueUrl, productCardButton, openProductCard } from "./product-card.js?v=pcard-redesign-3";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { buildOilSpecRowBadges } from "./oil-specs.js?v=oil-5";
import {
  createContextMenu,
  ICONS,
  copyText,
  attachPcListKeyboardNav,
  applyPcRowSelectionClick,
  attachPcRowSelectionGuard,
} from "./onec-ui-kit.js?v=dg-kit-29";
import { canCheckStockAnalogs, openStockAnalogsDialog } from "./nomenclature-stock-analogs-dialog.js?v=stock-analogs-2";

const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const incomingFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

export const DEFAULT_STOCK_COLUMN_ORDER = ["name", "article", "barcode", "quantity", "incoming", "receiptsCount", "price", "salesCount", "purchaseRecommendation"];
export const DEFAULT_STOCK_HIDDEN_COLUMNS = ["barcode"];

// Keep three batches in the DOM. Measured spacers preserve access to earlier rows.
export function createStockTable(rows, before, after, selectionChanged = () => {}, onMakeInterchangeable, onMergeProducts, onBulkEdit, productPricing = null, onBulkRename = null, onExportExcel = null, onBulkOemImport = null) {
  const incomingPopover = createIncomingPopover(document.body, "nomenclature-incoming-popover", productCardButton, catalogueUrl);
  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);
  document.addEventListener("pointerdown", (e) => {
    if (ctxMenu.isOpen() && !ctxMenu.el.contains(e.target)) ctxMenu.close();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ctxMenu.isOpen()) { e.preventDefault(); ctxMenu.close(); }
  });
  const selected = new Set();
  const productsById = new Map();
  let rendered = new Map();
  let selectionMode = false;
  const fillIncomingCell = (incoming, product) => {
    const pair = document.createElement("div");
    pair.className = "nomenclature-incoming-pair";
    for (const [key, label] of [["original", "Оригинал"], ["replacement", "Замена"]]) {
      const count = product.incoming[key];
      const value = document.createElement("span");
      const rounded = Math.round(count);
      if (count > 0) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nomenclature-incoming-button";
        button.dataset.incomingSide = key;
        button.textContent = rounded > 999 ? "1k+" : rounded > 0 ? incomingFormat.format(rounded) : "<1";
        button.title = `${label}: ${numberFormat.format(count)}`;
        button.setAttribute("aria-label", `${label}, ${numberFormat.format(count)} к поступлению`);
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-controls", "nomenclature-incoming-popover");
        button.setAttribute("aria-expanded", "false");
        value.append(button);
      }
      pair.append(value);
    }
    incoming.replaceChildren(pair);
  };
  const applyIncomingDelta = (productId, deltaQty) => {
    if (!productId || !Number.isFinite(deltaQty) || deltaQty <= 0) return;
    incomingPopover.close();
    const current = productsById.get(productId);
    if (!current?.incoming) return;
    current.incoming.original = (Number(current.incoming.original) || 0) + deltaQty;
    for (const elements of rendered.values()) {
      const row = elements.find((item) => item.dataset.productId === productId);
      const cell = row?.querySelector("td.nomenclature-incoming");
      if (cell) { fillIncomingCell(cell, current); break; }
    }
  };
  const addOrder = createNomenclatureAddOrder({
    onMakeInterchangeable,
    onMergeProducts,
    canCheckStockAnalogs,
    onCheckStockAnalogs: (product) => openStockAnalogsDialog(product, {
      onOpenProduct: (item) => void openProductCard(item, catalogueUrl(item)),
    }),
    canFindInPricing: () => Boolean(productPricing?.available?.()),
    onFindInPricing: (article) => productPricing?.open?.(article),
  });
  let selectionAnchor;
  let showPrice = false;
  let showReceiptsCount = false;
  let showSalesCount = false;
  let showPurchaseRecommendation = false;
  let columnOrder = [...DEFAULT_STOCK_COLUMN_ORDER];
  let hiddenColumns = new Set(DEFAULT_STOCK_HIDDEN_COLUMNS);
  let columnWidths = {};
  let columnLabels = {};
  let columnStretch = {};
  const isColumnVisible = (key) => {
    if (key === "name") return true;
    if (key === "price") return showPrice && !hiddenColumns.has("price");
    if (key === "receiptsCount") return showReceiptsCount && !hiddenColumns.has("receiptsCount");
    if (key === "salesCount") return showSalesCount && !hiddenColumns.has("salesCount");
    if (key === "purchaseRecommendation") return showPurchaseRecommendation && !hiddenColumns.has("purchaseRecommendation");
    return !hiddenColumns.has(key);
  };
  const syncHeaderColumns = () => {
    const tableEl = rows.closest("table");
    const headRow = tableEl?.querySelector("thead tr");
    if (!headRow) return;
    const byKey = new Map();
    for (const th of headRow.querySelectorAll("th[data-nomenclature-col]")) {
      byKey.set(th.dataset.nomenclatureCol, th);
    }
    let visibleCount = 0;
    for (const key of columnOrder) {
      const th = byKey.get(key);
      if (!th) continue;
      const visible = isColumnVisible(key);
      th.hidden = !visible;
      const customW = Number(columnWidths[key]);
      if (Number.isFinite(customW) && customW > 0) {
        th.style.width = `${Math.round(customW)}px`;
        th.style.minWidth = `${Math.round(customW)}px`;
        th.style.maxWidth = `${Math.round(customW)}px`;
      } else {
        th.style.width = "";
        th.style.minWidth = "";
        th.style.maxWidth = "";
      }
      th.classList.toggle("is-stretch-col", Boolean(columnStretch[key]));
      const labelTarget = th.querySelector(".table-sort > span:first-child, .nomenclature-incoming-title") || (th.childElementCount === 0 ? th : null);
      if (labelTarget && key !== "price") {
        if (labelTarget.dataset.defaultLabel === undefined) {
          labelTarget.dataset.defaultLabel = labelTarget.textContent || "";
        }
        const customLabel = typeof columnLabels[key] === "string" ? columnLabels[key].trim() : "";
        labelTarget.textContent = customLabel || labelTarget.dataset.defaultLabel;
      }
      if (visible) visibleCount += 1;
      headRow.append(th);
    }
    const span = Math.max(1, visibleCount);
    for (const spacerCell of tableEl.querySelectorAll(".nomenclature-stock-spacer")) spacerCell.colSpan = span;
    const loadCell = tableEl.querySelector(".nomenclature-stock-loading-cell");
    if (loadCell) loadCell.colSpan = span;
  };
  let preparedHighlightTerms = [];
  let oilMatchedKeys = null;
  const currencyFormats = new Map();
  const priceText = (price) => {
    if (!price) return "—";
    if (!currencyFormats.has(price.currency)) currencyFormats.set(price.currency, new Intl.NumberFormat("ru-RU", { style: "currency", currency: price.currency }));
    return currencyFormats.get(price.currency).format(price.amount);
  };
  const alnum = /[\p{L}\p{N}]/u;
  const normalized = (value) => String(value ?? "").normalize("NFC").toLocaleLowerCase("ru-RU");
  const prepareTerm = (rawTerm) => {
    const term = normalized(rawTerm);
    if (!term) return null;
    let compactTerm = "";
    let compactLength = 0;
    for (const character of term) {
      if (alnum.test(character)) { compactTerm += character; compactLength += 1; }
    }
    return { term, compactTerm, compactLength };
  };
  const highlightRanges = (text, prepared) => {
    if (!prepared.length || !text) return [];
    const lower = normalized(text);
    let compactText = "";
    const compactPositions = [];
    let index = 0;
    for (const character of lower) {
      if (alnum.test(character)) {
        compactText += character;
        compactPositions.push(index);
      }
      index += character.length;
    }
    const ranges = [];
    for (const { term, compactTerm, compactLength } of prepared) {
      let from = lower.indexOf(term);
      if (from >= 0) ranges.push([from, from + term.length]);
      if (!compactTerm) continue;
      from = compactText.indexOf(compactTerm);
      if (from >= 0) {
        const start = compactPositions[from];
        const end = compactPositions[from + compactLength - 1];
        if (start !== undefined && end !== undefined) ranges.push([start, end + 1]);
      }
    }
    ranges.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
    const merged = [];
    for (const range of ranges) {
      const previous = merged.at(-1);
      if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
      else merged.push(range);
    }
    return merged;
  };
  const appendHighlighted = (cell, value, extraTerms) => {
    const text = String(value ?? "");
    let terms = preparedHighlightTerms;
    if (extraTerms?.length) {
      const seen = new Set(preparedHighlightTerms.map((item) => item.term));
      const combined = [...preparedHighlightTerms];
      for (const raw of extraTerms) {
        const item = prepareTerm(raw);
        if (item && !seen.has(item.term)) { seen.add(item.term); combined.push(item); }
      }
      terms = combined;
    }
    const ranges = highlightRanges(text, terms);
    if (!ranges.length) { cell.textContent = text; return; }
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const [start, end] of ranges) {
      if (start > offset) fragment.append(document.createTextNode(text.slice(offset, start)));
      const match = document.createElement("strong"); match.textContent = text.slice(start, end); fragment.append(match);
      offset = end;
    }
    if (offset < text.length) fragment.append(document.createTextNode(text.slice(offset)));
    cell.replaceChildren(fragment);
  };
  const getSelectedProducts = () => [...selected].map((id) => productsById.get(id)).filter(Boolean);
  const paintSelection = () => {
    for (const row of rows.children) row.setAttribute("aria-selected", String(selected.has(row.dataset.productId)));
    selectionChanged(selected.size);
  };
  attachPcRowSelectionGuard(rows, { isSelectionMode: () => selectionMode });
  const select = (row, event) => {
    const id = row.dataset.productId;
    const isSpaceToggle = event.type === "keydown" && event.key === " ";
    const res = applyPcRowSelectionClick(event, {
      key: id,
      orderedKeys: [...productsById.keys()],
      selectedSet: selected,
      anchorKey: selectionAnchor && productsById.has(selectionAnchor) ? selectionAnchor : null,
      selectionMode: selectionMode || isSpaceToggle,
    });
    if (res.textSelected) return;
    selectionAnchor = res.anchorKey ?? undefined;
    paintSelection();
  };
  rows.addEventListener("click", (event) => {
    const isMultiModifier = Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
    if (!selectionMode && !isMultiModifier) return;
    if (event.target.closest(".stock-details-trigger, [data-incoming-side]")) return;
    const row = event.target.closest("tr[data-product-id]");
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    select(row, event);
  }, true);
  rows.addEventListener("click", (event) => {
    if (event.target.closest(".stock-details-trigger, .product-card-link")) return;
    const row = event.target.closest("tr[data-product-id]");
    if (!row) return;
    const button = event.target.closest("[data-incoming-side]");
    if (button) incomingPopover.open(button, productsById.get(row.dataset.productId), event);
    else select(row, event);
  });
  rows.addEventListener("dblclick", (event) => {
    if (event.target.closest("button, a, .stock-details-trigger, [data-incoming-side]")) return;
    const row = event.target.closest("tr[data-product-id]");
    if (!row) return;
    const product = productsById.get(row.dataset.productId);
    if (product) {
      window.getSelection?.()?.removeAllRanges?.();
      void openProductCard(product, catalogueUrl(product));
    }
  });
  rows.addEventListener("contextmenu", (event) => {
    const row = event.target.closest("tr[data-product-id]");
    if (!row) return;
    const product = productsById.get(row.dataset.productId);
    if (!product) return;
    if (!selected.has(product.id)) {
      selected.clear();
      selected.add(product.id);
      selectionAnchor = product.id;
      paintSelection();
    }
    const selProducts = getSelectedProducts();
    if (document.documentElement.classList.contains("desktop-workspace")) {
      event.preventDefault();
      const items = [
        {
          label: "Открыть карточку",
          icon: ICONS.openDoc,
          kbd: "Enter",
          run: () => void openProductCard(product, catalogueUrl(product)),
        },
        ...(canQuickEditNomenclature() ? [{
          label: "Быстро изменить",
          icon: ICONS.pencil,
          kbd: "F2",
          run: () => openQuickEditProductDialog(product),
        }] : []),
        {
          label: "Добавить в заказ поставщику",
          icon: ICONS.plus,
          run: () => addOrder.openDialog?.(product),
        },
        ...(productPricing?.available?.() && product.article?.trim() ? [{
          label: "Найти в Проценке",
          icon: ICONS.search,
          run: () => productPricing.open(product.article.trim()),
        }] : []),
        ...(canCheckStockAnalogs() && product.article?.trim() ? [{
          label: "Проверить аналоги на складе",
          icon: ICONS.search,
          run: () => openStockAnalogsDialog(product, {
            onOpenProduct: (item) => void openProductCard(item, catalogueUrl(item)),
          }),
        }] : []),
        { divider: true },
        {
          label: "Скопировать наименование",
          icon: ICONS.copy,
          run: () => void copyText(product.name),
        },
        ...(product.article ? [{
          label: "Скопировать артикул",
          icon: ICONS.copy,
          run: () => void copyText(product.article),
        }] : []),
      ];
      if (selProducts.length >= 2) {
        items.push({ divider: true });
        if (typeof onMakeInterchangeable === "function") {
          items.push({
            label: `Сделать взаимозаменяемыми (${selProducts.length})`,
            icon: ICONS.checkCircle,
            run: () => onMakeInterchangeable(selProducts),
          });
        }
        if (typeof onMergeProducts === "function") {
          items.push({
            label: `Объединить в одну карточку (${selProducts.length})`,
            icon: ICONS.doc,
            run: () => onMergeProducts(selProducts),
          });
        }
        if (typeof onBulkEdit === "function") {
          items.push({
            label: `Изменить бренд / категорию (${selProducts.length})`,
            icon: ICONS.pencil,
            run: () => onBulkEdit(selProducts),
          });
        }
        if (typeof onBulkRename === "function") {
          items.push({
            label: `Массово переименовать (${selProducts.length})`,
            icon: ICONS.pencil,
            run: () => onBulkRename(selProducts),
          });
        }
        if (typeof onBulkOemImport === "function") {
          items.push({
            label: `Загрузить OEM из TXT (${selProducts.length})`,
            icon: ICONS.doc,
            run: () => onBulkOemImport(selProducts),
          });
        }
        if (typeof onExportExcel === "function") {
          items.push({
            label: `Экспорт в Excel (${selProducts.length})`,
            icon: ICONS.doc,
            run: () => onExportExcel(selProducts),
          });
        }
      } else if (selProducts.length === 1 && typeof onBulkOemImport === "function") {
        items.push({ divider: true });
        items.push({
          label: "Загрузить OEM из TXT",
          icon: ICONS.doc,
          run: () => onBulkOemImport(selProducts),
        });
      }
      ctxMenu.open(event, items);
      return;
    }
    addOrder.openMenu(product, event, selProducts);
  });
  rows.addEventListener("keydown", (event) => {
    const row = event.target.closest("tr[data-product-id]");
    if (!row) return;
    if (event.key === "F2" && canQuickEditNomenclature()) {
      event.preventDefault();
      const product = productsById.get(row.dataset.productId);
      if (product) openQuickEditProductDialog(product);
      return;
    }
    if (![" ", "Enter"].includes(event.key) || event.target.closest("button")) return;
    event.preventDefault();
    if (event.key === "Enter" && document.documentElement.classList.contains("desktop-workspace")) {
      const product = productsById.get(row.dataset.productId);
      if (product) void openProductCard(product, catalogueUrl(product));
      return;
    }
    select(row, event);
  });
  const updateRowCartBadge = (row, product) => {
    const badge = row.querySelector(".nomenclature-cart-badge");
    if (!badge || !product) return;
    const { directQty, replacementQty, replacementMatches } = getCartStatusForNomenclature(product);
    const inCart = directQty > 0;
    const replacementInCart = !inCart && replacementQty > 0;
    row.classList.toggle("is-in-cart", inCart);
    row.classList.toggle("is-replacement-in-cart", replacementInCart);
    badge.classList.toggle("nomenclature-cart-badge--replacement", replacementInCart);
    badge.hidden = !inCart && !replacementInCart;
    if (inCart) {
      badge.textContent = `В корзине: ${numberFormat.format(directQty)} шт.`;
      const extra = replacementQty > 0 ? ` • Замена в корзине: ${numberFormat.format(replacementQty)} шт.` : "";
      badge.title = `Товар добавлен в корзину: ${numberFormat.format(directQty)} шт.${extra}`;
    } else if (replacementInCart) {
      badge.textContent = `Замена в корзине: ${numberFormat.format(replacementQty)} шт.`;
      const details = replacementMatches
        .map((m) => `${m.name || m.article}${m.name && m.article ? ` (${m.article})` : ""} — ${numberFormat.format(m.quantity)} шт.`)
        .join("; ");
      badge.title = details ? `В корзине взаимозаменяемый товар: ${details}` : `В корзине взаимозаменяемый товар: ${numberFormat.format(replacementQty)} шт.`;
    } else {
      badge.textContent = "";
      badge.title = "";
    }
  };
  document.addEventListener("aggregator-cart-changed", () => {
    for (const elements of rendered.values()) {
      for (const row of elements) updateRowCartBadge(row, productsById.get(row.dataset.productId));
    }
  });
  let chunks = [];
  let offsets = [0];
  let range = "";
  let frame;
  let width = 0;
  const rebuildOffsets = () => {
    offsets = [0];
    for (const chunk of chunks) offsets.push(offsets.at(-1) + chunk.height);
  };
  const spacer = (element, height) => { element.style.height = `${Math.max(0, height)}px`; };
  const render = (force = false) => {
    if (!chunks.length || !rows.getClientRects().length) return;
    const origin = before.parentElement.getBoundingClientRect().top + window.scrollY;
    const target = Math.max(0, window.scrollY + window.innerHeight / 2 - origin);
    let low = 0; let high = chunks.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (offsets[middle + 1] <= target) low = middle + 1; else high = middle;
    }
    let start = Math.max(0, Math.min(low - 1, chunks.length - 3));
    let end = Math.min(chunks.length, start + 3);
    if (!force && range === `${start}/${end}`) return;
    const anchor = [...rows.children].find((row) => row.getBoundingClientRect().bottom > 0);
    const anchorTop = anchor?.getBoundingClientRect().top;
    if (force && anchor) {
      start = Math.max(0, Math.min(Number(anchor.dataset.chunk) - 1, chunks.length - 3));
      end = Math.min(chunks.length, start + 3);
    }
    for (const key of rendered.keys()) if (key < start || key >= end) rendered.delete(key);
    const fragment = document.createDocumentFragment();
    for (let index = start; index < end; index += 1) {
      if (!rendered.has(index)) {
        rendered.set(index, chunks[index].products.map((product, position) => {
          const row = document.createElement("tr");
          row.dataset.chunk = String(index);
          row.dataset.productId = product.id;
          row.tabIndex = 0;
          row.setAttribute("aria-selected", String(selected.has(product.id)));
          row.setAttribute("aria-rowindex", String(index * 100 + position + 2));
          const buildCell = (key) => {
            if (key === "name") {
              const nameCell = document.createElement("td");
              const name = productCardButton(product);
              appendHighlighted(name, product.name, product.nameMatches);
              nameCell.append(name);
              if (product.oilSpecs) {
                const oilBadges = buildOilSpecRowBadges(product.oilSpecs, oilMatchedKeys);
                if (oilBadges) nameCell.append(oilBadges);
              }
              return nameCell;
            }
            if (key === "article") {
              const articleCell = document.createElement("td");
              const articleValue = document.createElement("span");
              appendHighlighted(articleValue, product.article);
              const cartBadge = document.createElement("span");
              cartBadge.className = "nomenclature-cart-badge";
              cartBadge.hidden = true;
              articleCell.append(articleValue, cartBadge);
              return articleCell;
            }
            if (key === "barcode") {
              const cell = document.createElement("td");
              cell.className = "nomenclature-barcode-cell";
              const codes = Array.isArray(product.barcodes) ? product.barcodes : [];
              cell.textContent = codes.length ? codes.join(", ") : "—";
              if (codes.length > 1) cell.title = codes.join("\n");
              return cell;
            }
            if (key === "quantity") {
              const quantityCell = document.createElement("td");
              quantityCell.className = "nomenclature-stock-split nomenclature-stock-split-values";
              quantityCell.append(stockQuantity(product, product.quantity, incomingPopover));
              applyStockIndication(quantityCell, product, product.quantity, { allowZeroFallback: false });
              return quantityCell;
            }
            if (key === "incoming") {
              const incoming = document.createElement("td");
              incoming.className = "nomenclature-incoming nomenclature-incoming-values";
              fillIncomingCell(incoming, product);
              return incoming;
            }
            if (key === "receiptsCount") {
              const cell = document.createElement("td");
              cell.dataset.receiptsCount = "";
              cell.textContent = typeof product.receiptsCount === "number"
                ? numberFormat.format(product.receiptsCount)
                : "—";
              return cell;
            }
            if (key === "price") {
              const cell = document.createElement("td");
              cell.dataset.stockPrice = "";
              cell.textContent = priceText(product.price);
              return cell;
            }
            if (key === "salesCount") {
              const cell = document.createElement("td");
              cell.dataset.salesCount = "";
              cell.textContent = numberFormat.format(product.salesCount);
              return cell;
            }
            if (key === "purchaseRecommendation") {
              const cell = document.createElement("td");
              cell.dataset.purchaseRecommendation = "";
              if (product.purchaseRecommendation > 0) {
                cell.textContent = incomingFormat.format(product.purchaseRecommendation);
                cell.title = "С учётом аналогов. Значения по аналогам могут относиться к одной потребности.";
              }
              return cell;
            }
            return null;
          };
          for (const key of columnOrder) {
            if (!isColumnVisible(key)) continue;
            const cell = buildCell(key);
            if (cell) row.append(cell);
          }
          updateRowCartBadge(row, product);
          return row;
        }));
      }
      fragment.append(...rendered.get(index));
    }
    rows.replaceChildren(fragment);
    incomingPopover.reposition();
    for (let index = start; index < end; index += 1) {
      const elements = rendered.get(index);
      chunks[index].height = elements.at(-1).getBoundingClientRect().bottom - elements[0].getBoundingClientRect().top;
    }
    rebuildOffsets();
    spacer(before, offsets[start]);
    spacer(after, offsets.at(-1) - offsets[end]);
    range = `${start}/${end}`;
    if (anchor?.isConnected && anchorTop !== undefined) {
      const difference = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(difference) > 0.5) {
        const splitPane = rows.closest("[data-dw-pane]");
        if (splitPane) splitPane.scrollBy(0, difference);
        else window.scrollBy(0, difference);
      }
    }
  };
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = undefined; render(); });
  };
  window.addEventListener("scroll", schedule, { passive: true });
  rows.closest("#nomenclature-function")?.addEventListener("scroll", schedule, { passive: true });
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width <= 0 || entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    for (const chunk of chunks) chunk.height = chunk.products.length * 44;
    rebuildOffsets(); render(true);
  }).observe(rows.closest("table"));
  const navigate = (dir) => {
    const ids = [...productsById.keys()];
    if (!ids.length) return;
    const hasCur = Boolean(selectionAnchor && productsById.has(selectionAnchor));
    const curIdx = hasCur ? ids.indexOf(selectionAnchor) : -1;
    let nextIdx = 0;
    if (dir === "top") nextIdx = 0;
    else if (dir === "end") nextIdx = ids.length - 1;
    else if (dir === "up") nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
    else if (dir === "down") nextIdx = curIdx < 0 ? 0 : Math.min(ids.length - 1, curIdx + 1);
    const nextId = ids[nextIdx];
    selected.clear();
    selected.add(nextId);
    selectionAnchor = nextId;
    let targetRow = rows.querySelector(`tr[data-product-id="${CSS.escape(nextId)}"]`);
    if (!targetRow) {
      const chunkIdx = Math.floor(nextIdx / 100);
      const origin = before.parentElement.getBoundingClientRect().top + window.scrollY;
      const approxY = origin + (offsets[chunkIdx] || 0) + (nextIdx % 100) * 34;
      window.scrollTo({ top: Math.max(0, approxY - 140), behavior: "instant" });
      render(true);
      targetRow = rows.querySelector(`tr[data-product-id="${CSS.escape(nextId)}"]`);
    }
    paintSelection();
    if (targetRow) {
      targetRow.scrollIntoView({ block: "nearest" });
      targetRow.focus({ preventScroll: true });
    }
  };
  attachPcListKeyboardNav({
    isActive: () => rows.isConnected && !rows.closest("[hidden]") && rows.getClientRects().length > 0,
    moveSelection: navigate,
    openOnF2: false,
    openSelected: () => {
      const id = selectionAnchor && productsById.has(selectionAnchor) ? selectionAnchor : [...selected][0];
      const product = id ? productsById.get(id) : null;
      if (!product) return false;
      void openProductCard(product, catalogueUrl(product));
      return true;
    },
    onSelectAll: () => {
      if (!productsById.size) return false;
      selected.clear();
      let lastId;
      for (const id of productsById.keys()) {
        selected.add(id);
        lastId = id;
      }
      selectionAnchor = lastId;
      paintSelection();
      return true;
    },
  });
  const updateProduct = (updated) => {
    if (!updated?.id) return false;
    const current = productsById.get(updated.id);
    if (!current) return false;
    if (typeof updated.name === "string" && updated.name) current.name = updated.name;
    if (typeof updated.article === "string") current.article = updated.article;
    if (typeof updated.brand === "string") current.brand = updated.brand;
    if (updated.brandId !== undefined) current.brandId = updated.brandId;
    if (typeof updated.category === "string") current.category = updated.category;
    if (updated.categoryId !== undefined) current.categoryId = updated.categoryId;
    for (let i = 0; i < chunks.length; i += 1) {
      if (chunks[i].products.some((p) => p.id === updated.id)) {
        rendered.delete(i);
        break;
      }
    }
    render(true);
    return true;
  };
  return {
    reset(price = false, query = "", salesCount = false, purchaseRecommendation = false, oilKeys = null, receiptsCount = false) {
      incomingPopover.close(); showPrice = price; showReceiptsCount = receiptsCount; showSalesCount = salesCount; showPurchaseRecommendation = purchaseRecommendation;
      oilMatchedKeys = oilKeys && oilKeys.size > 0 ? oilKeys : null;
      const seen = new Set();
      preparedHighlightTerms = [];
      if (!oilKeys) {
        for (const raw of query.split(/\s+/).filter(Boolean)) {
          const item = prepareTerm(raw);
          if (item && !seen.has(item.term)) { seen.add(item.term); preparedHighlightTerms.push(item); }
        }
      }
      chunks = []; offsets = [0]; rendered.clear(); productsById.clear(); selected.clear(); selectionAnchor = undefined; range = ""; rows.replaceChildren(); spacer(before, 0); spacer(after, 0); selectionChanged(0);
    },
    append(products) {
      if (!products.length) return;
      for (const product of products) productsById.set(product.id, product);
      chunks.push({ products, height: products.length * 44 });
      rebuildOffsets(); render(true);
    },
    getSelectedProducts,
    getAllProducts() { return [...productsById.values()]; },
    getProductById(id) { return productsById.get(id) ?? null; },
    getColumnConfig() {
      return {
        order: [...columnOrder],
        hiddenIds: [...hiddenColumns],
        widths: { ...columnWidths },
        labels: { ...columnLabels },
        stretch: { ...columnStretch },
      };
    },
    setColumnConfig({ order, hiddenIds, widths, labels, stretch } = {}) {
      if (Array.isArray(order) && order.length) {
        const valid = order.filter((k) => DEFAULT_STOCK_COLUMN_ORDER.includes(k));
        for (const k of DEFAULT_STOCK_COLUMN_ORDER) if (!valid.includes(k)) valid.push(k);
        columnOrder = valid;
      }
      if (Array.isArray(hiddenIds)) {
        hiddenColumns = new Set(hiddenIds.filter((k) => k !== "name" && DEFAULT_STOCK_COLUMN_ORDER.includes(k)));
      }
      if (widths && typeof widths === "object") {
        columnWidths = {};
        for (const [k, v] of Object.entries(widths)) {
          const n = Number(v);
          if (DEFAULT_STOCK_COLUMN_ORDER.includes(k) && Number.isFinite(n) && n > 0) columnWidths[k] = Math.round(n);
        }
      }
      if (labels && typeof labels === "object") {
        columnLabels = {};
        for (const [k, v] of Object.entries(labels)) {
          if (DEFAULT_STOCK_COLUMN_ORDER.includes(k) && typeof v === "string" && v.trim()) columnLabels[k] = v.trim();
        }
      }
      if (stretch && typeof stretch === "object") {
        columnStretch = {};
        for (const [k, v] of Object.entries(stretch)) {
          if (DEFAULT_STOCK_COLUMN_ORDER.includes(k) && v) columnStretch[k] = true;
        }
      }
      syncHeaderColumns();
      rendered.clear();
      render(true);
    },
    syncHeaderColumns,
    setSelectionMode(enabled) {
      selectionMode = Boolean(enabled);
      rows.closest("table")?.classList.toggle("is-select-mode", selectionMode);
    },
    clearSelection() {
      if (!selected.size) return;
      selected.clear();
      selectionAnchor = undefined;
      paintSelection();
    },
    applyIncomingDelta,
    updateProduct,
    sync() { render(); },
    navigate,
  };
}
