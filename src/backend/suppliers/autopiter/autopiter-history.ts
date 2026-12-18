import { ambiguousOrderPosition, type OrderHistoryItem, type OrderHistoryOrder } from "../../purchasing/order-history-contract.ts";
import { historyDate, historyNumber, historyText } from "../../purchasing/order-history-values.ts";
import { SupplierIntegrationError } from "../errors.ts";
import type { XmlElement } from "../soap-xml.ts";

const name = (element: XmlElement): string => element.name.split(":").at(-1) || "";
const invalid = (diagnosticCode: string, publicMessage: string): never => {
  throw new SupplierIntegrationError("Autopiter returned invalid order history", { diagnosticCode, publicMessage });
};
const emptyNil = (element: XmlElement, field: string): boolean => {
  if (!element.nil) return false;
  if (element.children.length || element.text.trim()) return invalid("nil_with_content", `элемент ${field} помечен как пустой (xsi:nil), но содержит данные`);
  return true;
};
const child = (element: XmlElement, key: string): XmlElement | undefined => {
  const matches = element.children.filter((item) => name(item) === key);
  if (matches.length > 1) return invalid("duplicate_field", `поле ${key} передано несколько раз`);
  return matches[0];
};
const text = (element: XmlElement, key: string, max = 500): string | null => {
  const item = child(element, key);
  if (item?.children.length) return invalid("nested_field", `поле ${key} содержит вложенные элементы вместо текста`);
  if (item && item.text.trim().length > max) return invalid("field_length", `поле ${key} длиннее ${max} символов`);
  return historyText(item?.text, max);
};
const integerErrors = {
  Quantity: ["invalid_invoice_quantity", "некорректное количество товаров в счёте (Quantity)"],
  OrderCount: ["invalid_order_count", "некорректное заказанное количество (OrderCount)"],
  GetCount: ["invalid_get_count", "некорректное выданное количество (GetCount)"],
  "Status.Id": ["invalid_status_id", "некорректный код статуса (Status.Id)"],
} as const;
const integer = (value: string | null, field: keyof typeof integerErrors, minimum = 0, maximum = 1_000_000_000): number => {
  const parsed = value && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    const [code, message] = integerErrors[field];
    return invalid(code, message);
  }
  return parsed;
};

// Keep the supplier's wall-clock calendar date; converting to UTC can move a delivery to yesterday.
export function autopiterHistoryDate(value: string | null): string | null {
  if (!value || value.startsWith("0001-")) return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(value);
  return match && Number.isFinite(Date.parse(value)) ? historyDate(match[1].replace("T", " ")) : null;
}

export interface AutopiterInvoice { number: string; date: string; quantity: number }

function positionFingerprint(row: XmlElement): string {
  // Include supplier fields that history does not display, such as DetailUid and NumberChange.
  return JSON.stringify(row, (key, value: unknown) => key === "text" && typeof value === "string" ? value.trim() : value);
}

const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;

function parseAutopiterOrderNumber(rawOrderNumber: string | null): string | null {
  if (rawOrderNumber === null || !/^-?\d{1,19}$/.test(rawOrderNumber)) {
    return invalid("invalid_order_number", "пустой или некорректный номер счёта (OrderNumber)");
  }
  const value = BigInt(rawOrderNumber);
  if (value < INT64_MIN || value > INT64_MAX) {
    return invalid("invalid_order_number", "пустой или некорректный номер счёта (OrderNumber)");
  }
  // Autopiter may return 0 or a temporary negative OrderNumber for unnumbered, draft or return entries.
  // The details method GetFullInvoiceOrder requires a concrete positive invoice number.
  if (value <= 0n) return null;
  return value.toString();
}

export function parseAutopiterInvoices(rows: XmlElement[]): AutopiterInvoice[] {
  const invoices = new Map<string, AutopiterInvoice>();
  for (const row of rows) {
    if (emptyNil(row, "InvoiceModel")) continue;
    if (row.text.trim()) return invalid("invoice_text", "в элементе счёта (InvoiceModel) обнаружен текст вне полей");
    const orderNumber = child(row, "OrderNumber");
    if (!orderNumber) return invalid("missing_order_number", "у счёта отсутствует поле OrderNumber");
    if (orderNumber.children.length) return invalid("nested_field", "поле OrderNumber содержит вложенные элементы вместо номера счёта");
    // The list schema permits a null OrderNumber, and Autopiter may also emit 0 or temporary negative numbers.
    const number = emptyNil(orderNumber, "OrderNumber") ? null : parseAutopiterOrderNumber(historyText(orderNumber.text));
    if (number === null) continue;
    const date = autopiterHistoryDate(text(row, "DateInvoice", 40));
    const quantity = integer(text(row, "Quantity"), "Quantity");
    if (!date) return invalid("invalid_invoice_date", "пустая или некорректная дата счёта (DateInvoice)");
    const previous = invoices.get(number);
    if (previous && (previous.date !== date || previous.quantity !== quantity)) {
      return invalid("conflicting_invoice", "дата или количество различаются у записей с одним номером счёта (OrderNumber)");
    }
    invoices.set(number, { number, date, quantity });
  }
  return [...invoices.values()].sort((left, right) => right.date.localeCompare(left.date));
}

function autopiterProductKey(item: OrderHistoryItem): string | null {
  if (!item.brand || !item.title) return null;
  return JSON.stringify([item.brand.toLowerCase(), item.title.replace(/\s+/gu, " ").toLowerCase()]);
}

function removeExcessReturnRows(items: OrderHistoryItem[], invoiceQuantity: number, creditedProducts: Set<string>): OrderHistoryItem[] {
  const retained = items.filter((item) => {
    if (item.article || item.fulfillment !== "processing" && item.fulfillment !== "in_transit") return true;
    const product = autopiterProductKey(item);
    return product === null || !creditedProducts.has(product);
  });
  // The invoice lists the purchased quantity independently of the detail rows.
  if (retained.length === items.length || retained.reduce((count, item) => count + item.quantity, 0) !== invoiceQuantity) return items;

  const retainedIds = new Set<string>();
  for (const { positionId } of retained) {
    if (!positionId) continue;
    if (retainedIds.has(positionId)) return items;
    retainedIds.add(positionId);
  }
  for (const item of retained) delete item[ambiguousOrderPosition];
  return retained;
}

function parseAutopiterPositionId(rawPositionId: string | null): string | null {
  if (rawPositionId === null) return null;
  if (!/^-?\d{1,19}$/.test(rawPositionId)) {
    return invalid("invalid_position_id", "некорректный идентификатор позиции (Id)");
  }
  const value = BigInt(rawPositionId);
  if (value < INT64_MIN || value > INT64_MAX) {
    return invalid("invalid_position_id", "некорректный идентификатор позиции (Id)");
  }
  // Autopiter may return 0 or a temporary negative Id while an order position is being processed.
  if (value <= 0n) return null;
  return value.toString();
}

export function parseAutopiterInvoiceItems(invoice: AutopiterInvoice, rows: XmlElement[]): OrderHistoryOrder {
  const positions = new Map<string, { row: XmlElement; item: OrderHistoryItem; fingerprints?: Set<string> }>();
  const items: OrderHistoryItem[] = [];
  let creditedProducts: Set<string> | undefined;
  for (const row of rows) {
    if (emptyNil(row, "OrderInformationItemModel")) continue;
    if (row.text.trim()) return invalid("item_text", "в элементе позиции (OrderInformationItemModel) обнаружен текст вне полей");
    const article = text(row, "Number", 200) ?? "";
    const quantity = integer(text(row, "OrderCount"), "OrderCount", 1);
    const received = integer(text(row, "GetCount"), "GetCount");
    if (received > quantity) return invalid("received_exceeds_ordered", "выданное количество (GetCount) превышает заказанное (OrderCount)");
    const status = child(row, "Status");
    if (status?.text.trim()) return invalid("status_text", "в элементе статуса (Status) обнаружен текст вне полей");
    const statusId = status ? integer(text(status, "Id"), "Status.Id", 0, 2147483647) : null;
    const returned = statusId === 128 || statusId === 1859;
    const cancelled = statusId === 9 ? quantity - received : 0;
    const delivered = returned ? 0 : received;
    // Id is present in WSDL, though omitted from the prose documentation. DetailUid identifies an offer, not a historical position.
    const positionId = parseAutopiterPositionId(text(row, "Id", 100));
    const rawPrice = text(row, "Price");
    const price = rawPrice === null ? null : historyNumber(rawPrice);
    if (rawPrice !== null && price === null) return invalid("invalid_price", "в позиции указана некорректная цена (Price)");
    const fulfillment = returned ? "returned" : cancelled === quantity ? "cancelled" : delivered === quantity ? "delivered"
      : cancelled > 0 && delivered > 0 && cancelled + delivered === quantity ? "partially_cancelled"
        : cancelled > 0 || delivered > 0 ? "partial"
          : statusId !== null && [677, 1309, 1546, 1919].includes(statusId) ? "in_transit"
            : statusId === 11 || statusId === 1858 || statusId === 149 || statusId === null ? "unknown" : "processing";
    const item: OrderHistoryItem = { ...(positionId ? { positionId } : {}), article, brand: text(row, "CatalogName", 200),
      title: text(row, "Name"), quantity, price, status: status ? text(status, "Name") : null, fulfillment,
      ...(cancelled > 0 ? { cancelledQuantity: cancelled } : {}), ...(delivered > 0 ? { deliveredQuantity: delivered } : {}),
      ...(fulfillment === "partially_cancelled" ? { fulfillmentQuantities: { delivered, cancelled } } : {}),
      expectedDate: autopiterHistoryDate(text(row, "DeliveryDate", 40)), guaranteedDate: null, warehouse: text(row, "Region") };
    if (positionId) {
      const first = positions.get(positionId);
      if (first) {
        const fingerprints = first.fingerprints ??= new Set([positionFingerprint(first.row)]);
        const fingerprint = positionFingerprint(row);
        if (fingerprints.has(fingerprint)) continue;
        fingerprints.add(fingerprint);
        first.item[ambiguousOrderPosition] = true;
        item[ambiguousOrderPosition] = true;
      } else positions.set(positionId, { row, item });
    }
    if (statusId === 128 && article && invoice.quantity > 0) {
      const product = autopiterProductKey(item);
      if (product !== null) (creditedProducts ??= new Set()).add(product);
    }
    items.push(item);
  }
  if (!items.length && invoice.quantity > 0) return invalid("missing_items", "в счёте указано количество товаров, но список позиций пуст");
  return { number: invoice.number, date: invoice.date,
    items: creditedProducts && items.length > 1 ? removeExcessReturnRows(items, invoice.quantity, creditedProducts) : items };
}
