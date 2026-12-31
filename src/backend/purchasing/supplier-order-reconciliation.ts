import { canonicalArticleKey, compactArticleKey } from "../article-search-variants.ts";
import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { ambiguousOrderPosition, type OrderHistoryItem, type OrderHistoryOrder } from "./order-history-contract.ts";
import { historyDate } from "./order-history-values.ts";

export interface ReconciliationOrderRef {
  id: string;
  number: string;
  date?: string;
}

export interface ReconciliationItem {
  article: string;
  brand: string;
  title: string;
  quantity: number;
  productId?: string;
  orders?: ReconciliationOrderRef[];
}

interface LocalReconciliationItem extends ReconciliationItem { brandAliases: string }
interface ReconciliationCounterparty { id: string | null; name: string; items: LocalReconciliationItem[] }
type ReconciliationInput = { from: string; to: string; counterparties: ReconciliationCounterparty[] }
  & ({ all: true; scopeIds?: string[] } | { all: false; counterpartyId: string });

function invalidInput(): never {
  throw new NomenclatureError(400, "invalid_reconciliation", "Некорректные данные сверки заказа поставщику.");
}

export const reconciliationBodyLimit = 6 * 1024 * 1024;
const reconciliationItemLimit = 6000;

export function parseReconciliation(value: unknown): ReconciliationInput {
  const data = objectFields(value, ["counterpartyId", "from", "to", "items", "counterparties", "scopeIds"]);
  const { from, to } = data;
  if (typeof from !== "string" || typeof to !== "string" || from.length !== 10 || to.length !== 10
    || historyDate(from) !== from || historyDate(to) !== to || from > to
    || Date.parse(to) - Date.parse(from) > 92 * 86_400_000) {
    throw new NomenclatureError(400, "invalid_period", "Укажите период сверки от одного до 93 дней.");
  }
  const string = (input: unknown, limit: number) => {
    if (typeof input !== "string" || input.length > limit) invalidInput();
    return input.trim();
  };
  let count = 0;
  const parseItems = (items: unknown, limit: number): LocalReconciliationItem[] => {
    if (!Array.isArray(items) || (count += items.length) > limit) invalidInput();
    return items.map((value: unknown) => {
      const { article, brand, title, quantity, brandAliases, productId, orders } = objectFields(value, ["article", "brand", "title", "quantity", "brandAliases", "productId", "orders"]);
      if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0 || quantity > 1e12) invalidInput();
      const parsedProductId = typeof productId === "string" && productId.trim() ? parseUuid(productId) : "";
      const parsedOrders: ReconciliationOrderRef[] = [];
      if (Array.isArray(orders)) {
        for (const rawOrd of orders.slice(0, 20)) {
          if (!rawOrd || typeof rawOrd !== "object" || Array.isArray(rawOrd)) invalidInput();
          const o = objectFields(rawOrd, ["id", "number", "date"]);
          const oid = parseUuid(o.id);
          const num = string(o.number ?? "", 60);
          const dt = typeof o.date === "string" ? string(o.date, 32).slice(0, 10) : "";
          parsedOrders.push({ id: oid, number: num, ...(dt ? { date: dt } : {}) });
        }
      }
      return { article: string(article, 200), brand: string(brand, 200), title: string(title, 500), quantity,
        brandAliases: string(brandAliases, 500),
        ...(parsedProductId ? { productId: parsedProductId } : {}),
        ...(parsedOrders.length ? { orders: parsedOrders } : {}) };
    });
  };
  if (!Object.hasOwn(data, "counterparties")) {
    if (Object.hasOwn(data, "scopeIds")) invalidInput();
    const id = parseUuid(data.counterpartyId);
    return { all: false, counterpartyId: id, from, to, counterparties: [{ id, name: "", items: parseItems(data.items, 2000) }] };
  }
  if (Object.hasOwn(data, "items") || Object.hasOwn(data, "counterpartyId") || !Array.isArray(data.counterparties)
    || data.counterparties.length > reconciliationItemLimit) invalidInput();
  const ids = new Set<string | null>();
  let scopeIds: string[] | undefined;
  if (Object.hasOwn(data, "scopeIds")) {
    if (!Array.isArray(data.scopeIds) || data.scopeIds.length > 8) invalidInput();
    scopeIds = data.scopeIds.map(parseUuid);
  }
  const counterparties = data.counterparties.map((value: unknown) => {
    const entry = objectFields(value, ["id", "name", "items"]);
    const id = entry.id === null ? null : parseUuid(entry.id);
    if (ids.has(id)) invalidInput();
    ids.add(id);
    return { id, name: string(entry.name, 500), items: parseItems(entry.items, reconciliationItemLimit) };
  });
  return { all: true, from, to, counterparties, scopeIds };
}

const compact = (value: string) => compactArticleKey(value);

export const reconciliationArticleKey = (article: string): string => canonicalArticleKey(article);

interface ReconciliationRow {
  status: "shortage" | "extra" | "unverified" | "received" | "cancelled";
  article: string;
  brand: string;
  title: string;
  productId?: string;
  orders?: ReconciliationOrderRef[];
  onec: number;
  confirmed: number;
  possible: number;
  cancelled: number;
  received: number;
  highlight?: "received" | "cancelled";
  reason: string;
}

interface ComparisonGroup {
  label: ReconciliationItem;
  productId?: string;
  orders: Map<string, ReconciliationOrderRef>;
  exactArticle: string | null;
  onec: number;
  confirmed: number;
  possible: number;
  cancelled: number;
  received: number;
  returned: number;
  settledReceived: number;
  hasSupplierItem: boolean;
  hasOnecItem: boolean;
  ambiguous: boolean;
}

function supplierQuantity(item: OrderHistoryItem) {
  const { quantity, fulfillment, fulfillmentQuantities } = item;
  const cancelled = fulfillment === "cancelled" ? quantity : item.cancelledQuantity ?? fulfillmentQuantities?.cancelled ?? 0;
  const returned = fulfillment === "returned" ? quantity : item.returnedQuantity ?? 0;
  const excluded = cancelled + returned;
  const possible = Math.max(0, quantity - excluded);
  const received = fulfillment === "delivered" ? possible : Math.min(possible, item.deliveredQuantity ?? fulfillmentQuantities?.delivered ?? 0);
  const confirmed = fulfillment === "unknown" || fulfillment === "partial" && cancelled === 0
    || fulfillment === "partially_cancelled" && excluded === 0 ? received : possible;
  return { confirmed, possible, cancelled: excluded, received, returned };
}

export function* autopiterItemsForReconciliation(order: OrderHistoryOrder): IterableIterator<OrderHistoryItem> {
  let repeated: Map<string, OrderHistoryItem[]> | undefined;
  for (const item of order.items) {
    if (!item[ambiguousOrderPosition] || !item.positionId) {
      yield item;
      continue;
    }
    repeated ??= new Map();
    const copies = repeated.get(item.positionId);
    if (copies) copies.push(item);
    else repeated.set(item.positionId, [item]);
  }
  if (!repeated) return;
  // Compare only the fields used by reconciliation, within the same invoice and position ID.
  const key = (item: OrderHistoryItem) => JSON.stringify([
    compact(item.article), compact(item.brand ?? ""), item.fulfillment, supplierQuantity(item),
  ]);
  for (const copies of repeated.values()) {
    const [first, ...rest] = copies;
    if (!order.itemsLimited && rest.length) {
      const firstKey = key(first);
      if (rest.every((item) => key(item) === firstKey)) {
        yield { ...first, [ambiguousOrderPosition]: undefined };
        continue;
      }
    }
    yield* copies;
  }
}

function positionHighlight(onec: number, possible: number, received: number, cancelled: number): ReconciliationRow["highlight"] {
  if (onec <= 0) return undefined;
  if (cancelled > 0 && onec - possible > 1e-8) return "cancelled";
  return received > 0 && received + 1e-8 >= onec ? "received" : undefined;
}

export function compareReconciliation(onecItems: LocalReconciliationItem[], supplierItems: OrderHistoryItem[],
  complete: boolean, { incompleteReason = "Недостаточно данных поставщика.", activeOnly = false } = {}): ReconciliationRow[] {
  const aliases = new Map<string, Set<string>>();
  for (const item of onecItems) {
    const key = compact(item.brand);
    if (!key) continue;
    for (const name of [item.brand, ...item.brandAliases.split(/[,;\r\n]+/u)]) {
      const alias = compact(name);
      if (!alias) continue;
      let targets = aliases.get(alias);
      if (!targets) aliases.set(alias, targets = new Set());
      targets.add(key);
    }
  }

  const articles = new Map<string, Map<string, ComparisonGroup>>();
  const ambiguousArticles = new Set<string>();
  const rows: ReconciliationRow[] = [];
  let onecWithoutArticle = false;
  let supplierWithoutArticle = false;
  function groupFor(article: string, exactArticle: string, brand: string, label: ReconciliationItem) {
    let groups = articles.get(article);
    if (!groups) articles.set(article, groups = new Map());
    let group = groups.get(brand);
    if (!group) groups.set(brand, group = { label, orders: new Map(), exactArticle,
      onec: 0, confirmed: 0, possible: 0, cancelled: 0, received: 0, returned: 0, settledReceived: 0,
      hasOnecItem: false, hasSupplierItem: false, ambiguous: false });
    else if (group.exactArticle !== exactArticle) group.exactArticle = null;
    return group;
  }

  for (const item of onecItems) {
    const exactArticle = compact(item.article);
    if (!exactArticle) {
      onecWithoutArticle ||= item.quantity > 0;
      rows.push({ status: "unverified", article: item.article, brand: item.brand, title: item.title,
        ...(item.productId ? { productId: item.productId } : {}),
        ...(item.orders?.length ? { orders: item.orders } : {}),
        onec: item.quantity, confirmed: 0, possible: 0, cancelled: 0, received: 0, reason: "В строке 1С нет артикула." });
      continue;
    }
    const group = groupFor(reconciliationArticleKey(item.article), exactArticle, compact(item.brand), item);
    group.hasOnecItem = true;
    if (item.productId && !group.productId) group.productId = item.productId;
    if (item.orders?.length) {
      for (const ord of item.orders) {
        if (!group.orders.has(ord.id)) group.orders.set(ord.id, ord);
      }
    }
    group.onec += item.quantity;
  }

  const ambiguousPositionReason = "Поставщик передал противоречивые данные одной позиции. Её количество не учтено.";
  for (const item of supplierItems) {
    const exactArticle = compact(item.article);
    const brand = compact(item.brand ?? "");
    const ambiguous = item[ambiguousOrderPosition] === true;
    const { returned, ...quantity } = ambiguous
      ? { confirmed: 0, possible: 0, cancelled: 0, received: 0, returned: 0 } : supplierQuantity(item);
    if (!exactArticle) {
      supplierWithoutArticle ||= ambiguous || quantity.possible > 0;
      rows.push({ status: "unverified", article: item.article, brand: item.brand ?? "", title: item.title ?? "", onec: 0, ...quantity,
        reason: ambiguous ? ambiguousPositionReason : "Поставщик не указал артикул." });
      continue;
    }
    const article = reconciliationArticleKey(item.article);
    const targets = aliases.get(brand);
    let alias: string | undefined;
    if (targets?.size === 1) {
      alias = targets.values().next().value;
    } else if (targets) {
      const local = articles.get(article);
      const matches = [...targets].filter((target) => local?.get(target)?.hasOnecItem);
      if (matches.length === 1) [alias] = matches;
      else ambiguousArticles.add(article);
    }
    const group = groupFor(article, exactArticle, alias ?? brand,
      { article: item.article, brand: item.brand ?? "", title: item.title ?? "", quantity: 0 });
    group.hasSupplierItem = true;
    if (ambiguous) {
      group.ambiguous = true;
      continue;
    }
    group.confirmed += quantity.confirmed;
    group.possible += quantity.possible;
    group.cancelled += quantity.cancelled;
    group.received += quantity.received;
    group.returned += returned;
    if (activeOnly && (item.fulfillment === "delivered" || item.fulfillment === "partially_cancelled")) {
      group.settledReceived += quantity.received;
    }
  }

  const epsilon = 1e-8;
  for (const [article, groups] of articles) {
    const withoutBrand = groups.get("");
    let missingBrand = false;
    if (withoutBrand) {
      for (const group of groups.values()) {
        missingBrand ||= withoutBrand.hasOnecItem && group.hasSupplierItem || withoutBrand.hasSupplierItem && group.hasOnecItem;
      }
    }
    let brandConflicts: Set<string> | undefined;
    if (groups.size > 1 && !missingBrand && !ambiguousArticles.has(article)) {
      const brandGroupsByArticle = new Map<string, { local: string[]; remote: string[]; hasLocal: boolean; hasRemote: boolean }>();
      for (const [brand, group] of groups) {
        if (!brand || !group.exactArticle) continue;
        const hasLocal = group.onec > epsilon;
        const hasRemote = group.possible + group.cancelled > epsilon;
        if (!hasLocal && !hasRemote) continue;
        let candidates = brandGroupsByArticle.get(group.exactArticle);
        if (!candidates) brandGroupsByArticle.set(group.exactArticle, candidates = { local: [], remote: [], hasLocal: false, hasRemote: false });
        candidates.hasLocal ||= hasLocal;
        candidates.hasRemote ||= hasRemote;
        if (hasLocal && !group.hasSupplierItem) candidates.local.push(brand);
        if (hasRemote && !group.hasOnecItem) candidates.remote.push(brand);
      }
      for (const { local, remote, hasLocal, hasRemote } of brandGroupsByArticle.values()) {
        if (!hasLocal || !hasRemote || (!local.length && !remote.length)) continue;
        const supplier = groups.get(remote[0]);
        if (local.length === 1 && remote.length === 1 && supplier && !supplier.ambiguous) {
          const onec = groups.get(local[0])!;
          const onecOrders = onec.orders.size ? [...onec.orders.values()] : undefined;
          rows.push({ status: "unverified", article: onec.label.article, brand: `${onec.label.brand} / ${supplier.label.brand}`,
            title: onec.label.title || supplier.label.title,
            ...(onec.productId ? { productId: onec.productId } : {}),
            ...(onecOrders ? { orders: onecOrders } : {}),
            onec: onec.onec, confirmed: supplier.confirmed,
            possible: supplier.possible, cancelled: supplier.cancelled, received: supplier.received,
            highlight: positionHighlight(onec.onec, supplier.possible, supplier.received, supplier.cancelled),
            reason: `Разные бренды. В 1С указан «${onec.label.brand}», у поставщика «${supplier.label.brand}».`
              + (supplier.received > epsilon ? ` У поставщика получено ${supplier.received} шт.` : "") });
          groups.delete(local[0]);
          groups.delete(remote[0]);
        } else {
          brandConflicts ??= new Set();
          for (const brand of local) brandConflicts.add(brand);
          for (const brand of remote) brandConflicts.add(brand);
        }
      }
    }
    for (const [brand, group] of groups) {
      const { label, onec, cancelled, returned, ambiguous, settledReceived } = group;
      // Settled receipts may cover open 1C quantities, but cannot add an excess to active orders.
      const historicalSurplus = Math.min(settledReceived, Math.max(0, group.possible - onec));
      const confirmed = group.confirmed - historicalSurplus;
      const possible = group.possible - historicalSurplus;
      const received = group.received - historicalSurplus;
      const returnReason = returned > 0 ? `У поставщика оформлен возврат ${returned} шт.`
        + (cancelled > returned ? ` Отменено ${cancelled - returned} шт.` : "") : null;
      let status: ReconciliationRow["status"];
      let reason: string;
      if (ambiguous) {
        status = "unverified";
        reason = ambiguousPositionReason;
      } else if (missingBrand || ambiguousArticles.has(article)) {
        status = "unverified";
        reason = missingBrand ? "Нужно уточнить бренд у одного из товаров с этим артикулом." : "Неоднозначные данные о позиции.";
      } else if (brandConflicts?.has(brand)) {
        status = "unverified";
        reason = "Разные бренды. Сверьте бренд в 1С и в истории поставщика.";
      } else if (onec - possible > epsilon) {
        status = complete && !supplierWithoutArticle ? "shortage" : "unverified";
        reason = status === "unverified" ? supplierWithoutArticle ? "В истории есть позиции без артикула." : incompleteReason
          : returnReason ?? (cancelled > 0 ? "Есть отменённое количество." : "У поставщика меньше, чем указано в 1С.");
      } else if (confirmed - onec > epsilon) {
        status = onecWithoutArticle ? "unverified" : "extra";
        reason = onecWithoutArticle ? "В 1С есть строки без артикула." : "В 1С за период учтено меньше, чем заказано у поставщика.";
      } else if (possible - confirmed > epsilon) {
        status = "unverified";
        reason = "Статус позиции у поставщика не подтверждает всё количество.";
      } else if (onec > epsilon && received > epsilon) {
        status = "received";
        reason = `У поставщика получено ${received} шт.`;
      } else continue;
      if (!ambiguous && status !== "received" && received > epsilon) reason += ` У поставщика получено ${received} шт.`;
      const groupOrders = group.orders.size ? [...group.orders.values()] : undefined;
      rows.push({ status, article: label.article, brand: label.brand, title: label.title,
        ...(group.productId ? { productId: group.productId } : {}),
        ...(groupOrders ? { orders: groupOrders } : {}),
        onec, confirmed, possible, cancelled, received,
        highlight: ambiguous || ambiguousArticles.has(article) ? undefined : positionHighlight(onec, possible, received, cancelled), reason });
    }
  }
  return rows;
}
