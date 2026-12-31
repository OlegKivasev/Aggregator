import { normalizeRepairOwner, RepairValidationError } from "./repair-card.ts";
import type { RepairGoodsColumnSettings, RepairVisibility } from "../auth/user-position-store.ts";
import { parseStockDetails } from "../nomenclature/stock-details.ts";
import { orderDraftForUser, parseOrderDraft, type OrderDraft } from "./order-edit-contract.ts";
import { parseBatteryDocumentContext, type BatteryDocumentContext } from "../batteries/batteries-contract.ts";

function object(value: unknown, fields: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !fields.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function invalid(): never {
  throw new RepairValidationError("Некорректные данные формы заказ-наряда.");
}

function label(value: unknown, limit = 500) {
  if (typeof value !== "string" || value.length > limit) invalid();
  return value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
}

function numeric(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 9_999_999_999_999.99) invalid();
  return value;
}

function lines<T>(value: unknown, parse: (line: unknown) => T): T[] {
  if (!Array.isArray(value)) invalid();
  return value.map(parse);
}

function optionalIsoDateTime(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = label(value, 19);
  if (!text) return undefined;
  const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(text) ? Date.parse(`${text}Z`) : NaN;
  if (text.startsWith("0000") || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 19) !== text) invalid();
  return text;
}

function optionalLineNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 100_000) invalid();
  return value;
}

function parseVatRateOption(value: unknown) {
  const row = object(value, ["id", "name", "rate", "calc", "exempt"]);
  const id = optionalUuid(row.id);
  if (!id) invalid();
  if (typeof row.calc !== "boolean" || typeof row.exempt !== "boolean") invalid();
  return {
    id,
    name: label(row.name, 80),
    rate: numeric(row.rate),
    calc: row.calc,
    exempt: row.exempt,
  };
}

function parseGoods(value: unknown) {
  const row = object(value, ["rowId", "lineNumber", "name", "article", "productId", "stock", "quantity", "price", "original", "replacement",
    "returnDays", "discountPercent", "discountAmount", "sum", "total", "seller", "performer", "performerId", "addedAt", "awaitingDelivery", "priceFromSupplierOrder", "noDiscount", "noWriteOff", "noAccounting", "temporary", "tax", "rate", "vatRateId", "vatRateName", "vatCalc", "stockDetails", "stockColor"]);
  const productId = label(row.productId, 36);
  if (productId && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(productId)) invalid();
  if (row.awaitingDelivery !== undefined && typeof row.awaitingDelivery !== "boolean") invalid();
  if (row.priceFromSupplierOrder !== undefined && typeof row.priceFromSupplierOrder !== "boolean") invalid();
  for (const flag of [row.noWriteOff, row.noAccounting, row.temporary]) if (flag !== undefined && typeof flag !== "boolean") invalid();
  if (row.noDiscount !== undefined && typeof row.noDiscount !== "boolean") invalid();
  if (row.vatCalc !== undefined && typeof row.vatCalc !== "boolean") invalid();
  const rowId = optionalUuid(row.rowId);
  const lineNumber = optionalLineNumber(row.lineNumber);
  const performerId = optionalUuid(row.performerId);
  const performer = row.performer === undefined ? undefined : label(row.performer);
  const vatRateId = optionalUuid(row.vatRateId);
  const vatRateName = row.vatRateName === undefined ? undefined : label(row.vatRateName, 80);
  const stock = row.stock === null ? null : numeric(row.stock);
  const stockDetails = row.stockDetails === undefined ? undefined : parseStockDetails(row.stockDetails, stock ?? invalid(), invalid);
  const stockColor = row.stockColor === undefined ? undefined
    : (typeof row.stockColor === "string" && (row.stockColor === "" || /^#[0-9a-fA-F]{6}$/.test(row.stockColor)) ? row.stockColor : invalid());
  const addedAt = optionalIsoDateTime(row.addedAt);
  return {
    ...(rowId ? { rowId } : {}),
    ...(lineNumber !== undefined ? { lineNumber } : {}),
    name: label(row.name), article: label(row.article), productId,
    stock, quantity: numeric(row.quantity), price: numeric(row.price),
    ...(stockDetails === undefined ? {} : { stockDetails }),
    ...(stockColor === undefined ? {} : { stockColor }),
    original: numeric(row.original), replacement: numeric(row.replacement),
    returnDays: row.returnDays === null ? null : Math.max(0, numeric(row.returnDays)),
    discountPercent: numeric(row.discountPercent), discountAmount: numeric(row.discountAmount),
    ...(row.sum === undefined ? {} : { sum: numeric(row.sum) }),
    total: numeric(row.total), seller: label(row.seller),
    ...(performer !== undefined ? { performer } : {}),
    ...(performerId !== undefined ? { performerId } : {}),
    ...(addedAt === undefined ? {} : { addedAt }),
    ...(row.awaitingDelivery === undefined ? {} : { awaitingDelivery: row.awaitingDelivery }),
    ...(row.priceFromSupplierOrder === true ? { priceFromSupplierOrder: true } : {}),
    ...(row.noWriteOff === true ? { noWriteOff: true } : {}),
    ...(row.noAccounting === true ? { noAccounting: true } : {}),
    ...(row.temporary === true ? { temporary: true } : {}),
    ...(row.tax === undefined ? {} : { tax: numeric(row.tax), rate: numeric(row.rate) }),
    ...(vatRateId !== undefined ? { vatRateId } : {}),
    ...(vatRateName !== undefined ? { vatRateName } : {}),
    ...(row.vatCalc === undefined ? {} : { vatCalc: row.vatCalc }),
    ...(row.noDiscount === true ? { noDiscount: true } : {}),
  };
}

function parseWork(value: unknown) {
  const row = object(value, ["rowId", "lineNumber", "productId", "performerId", "name", "performer", "price", "basePrice", "hours", "multiplier", "sum", "total", "seller", "addedAt", "tax", "rate", "vatRateId", "vatRateName", "vatCalc"]);
  if (row.vatCalc !== undefined && typeof row.vatCalc !== "boolean") invalid();
  const rowId = optionalUuid(row.rowId);
  const lineNumber = optionalLineNumber(row.lineNumber);
  const productId = optionalUuid(row.productId);
  const performerId = optionalUuid(row.performerId);
  const vatRateId = optionalUuid(row.vatRateId);
  const vatRateName = row.vatRateName === undefined ? undefined : label(row.vatRateName, 80);
  const addedAt = optionalIsoDateTime(row.addedAt);
  return {
    ...(row.tax === undefined ? {} : { tax: numeric(row.tax), rate: numeric(row.rate) }),
    ...(row.sum === undefined ? {} : { sum: numeric(row.sum) }),
    ...(row.basePrice === undefined ? {} : { basePrice: numeric(row.basePrice) }),
    ...(vatRateId !== undefined ? { vatRateId } : {}),
    ...(vatRateName !== undefined ? { vatRateName } : {}),
    ...(row.vatCalc === undefined ? {} : { vatCalc: row.vatCalc }),
    ...(rowId ? { rowId } : {}),
    ...(lineNumber !== undefined ? { lineNumber } : {}),
    ...(productId ? { productId } : {}),
    ...(performerId ? { performerId } : {}),
    name: label(row.name), performer: label(row.performer), price: numeric(row.price),
    hours: numeric(row.hours), multiplier: numeric(row.multiplier), total: numeric(row.total), seller: label(row.seller),
    ...(addedAt === undefined ? {} : { addedAt }),
  };
}

function optionalUuid(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = label(value, 36).toLowerCase();
  if (!text) return "";
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(text) || text === "00000000-0000-0000-0000-000000000000") invalid();
  return text;
}

function parseRepairHeader(value: unknown) {
  const header = object(value, [
    "organization", "kind", "contractName", "warehouse", "warehouseId",
    "comment", "mechanic", "mechanicPhone", "posted",
    "startedAt", "finishedAt", "paidAt", "certificateCount", "certificateAmount",
  ]);
  const certificateCount = numeric(header.certificateCount);
  const certificateAmount = numeric(header.certificateAmount);
  if (!Number.isSafeInteger(certificateCount) || certificateCount < 0 || certificateAmount < 0
    || (certificateCount === 0) !== (certificateAmount === 0)) invalid();
  if (header.posted !== undefined && typeof header.posted !== "boolean") invalid();
  const warehouseId = optionalUuid(header.warehouseId);
  return {
    organization: label(header.organization),
    kind: label(header.kind),
    ...(header.contractName === undefined ? {} : { contractName: label(header.contractName) }),
    ...(header.warehouse === undefined ? {} : { warehouse: label(header.warehouse) }),
    ...(warehouseId === undefined ? {} : { warehouseId }),
    ...(header.comment === undefined ? {} : { comment: label(header.comment, 2000) }),
    ...(header.mechanic === undefined ? {} : { mechanic: label(header.mechanic, 150) }),
    ...(header.mechanicPhone === undefined ? {} : { mechanicPhone: label(header.mechanicPhone, 100) }),
    ...(header.posted === undefined ? {} : { posted: header.posted }),
    startedAt: optionalIsoDateTime(header.startedAt),
    finishedAt: optionalIsoDateTime(header.finishedAt),
    paidAt: optionalIsoDateTime(header.paidAt),
    certificateCount, certificateAmount,
  };
}

function parseCancelledItem(value: unknown) {
  const row = object(value, [
    "lineNumber", "productId", "name", "article", "quantity", "multiplier",
    "price", "total", "isWork", "reasonId", "reasonName", "cancelDate",
    "seller", "performer", "performerId",
  ]);
  const lineNumber = optionalLineNumber(row.lineNumber);
  if (lineNumber === undefined) invalid();
  const productId = optionalUuid(row.productId) ?? "";
  const reasonId = optionalUuid(row.reasonId) ?? "";
  const performerId = optionalUuid(row.performerId) ?? "";
  if (typeof row.isWork !== "boolean") invalid();
  const cancelDate = optionalIsoDateTime(row.cancelDate);
  return {
    lineNumber,
    productId,
    name: label(row.name),
    article: label(row.article),
    quantity: numeric(row.quantity),
    multiplier: numeric(row.multiplier),
    price: numeric(row.price),
    total: numeric(row.total),
    isWork: row.isWork,
    reasonId,
    reasonName: label(row.reasonName, 200),
    ...(cancelDate === undefined ? {} : { cancelDate }),
    seller: label(row.seller),
    performer: label(row.performer),
    performerId,
  };
}

export function parseRepairDetails(value: unknown) {
  const data = object(value, ["vat", "vatIncluded", "vatRate", "vatRates", "header", "customer", "customerId", "contract", "contractId", "isLegalEntity", "mileage", "vin", "keySlot", "cashPayment", "requireGoodsPerformer", "excludeFromGrossProfit", "goods", "work", "drafts",
    "cancelledItems", "customerAdvance",
    "total", "cashTotal", "cardTotal", "paidAmount", "discountAmount", "discountPercent", "batterySerials"]);
  if (typeof data.cashPayment !== "boolean") invalid();
  if (data.isLegalEntity !== undefined && typeof data.isLegalEntity !== "boolean") invalid();
  if (data.requireGoodsPerformer !== undefined && typeof data.requireGoodsPerformer !== "boolean") invalid();
  if (data.excludeFromGrossProfit !== undefined && typeof data.excludeFromGrossProfit !== "boolean") invalid();
  const customerId = optionalUuid(data.customerId);
  const contractId = optionalUuid(data.contractId);
  let vatRates: ReturnType<typeof parseVatRateOption>[] | undefined;
  if (data.vatRates !== undefined) {
    if (!Array.isArray(data.vatRates) || data.vatRates.length > 100) invalid();
    vatRates = data.vatRates.map(parseVatRateOption);
  }
  let drafts: OrderDraft[] | undefined;
  if (data.drafts !== undefined) {
    if (!Array.isArray(data.drafts)) invalid();
    try { drafts = data.drafts.map(parseOrderDraft); } catch { invalid(); }
  }
  let batterySerials: BatteryDocumentContext | undefined;
  if (data.batterySerials !== undefined && data.batterySerials !== null) {
    try { batterySerials = parseBatteryDocumentContext(data.batterySerials); } catch { invalid(); }
  }
  return {
    ...(data.vat === undefined ? {} : { vat: typeof data.vat === "boolean" ? data.vat : invalid(),
      vatIncluded: typeof data.vatIncluded === "boolean" ? data.vatIncluded : invalid(), vatRate: numeric(data.vatRate) }),
    ...(vatRates !== undefined ? { vatRates } : {}),
    ...(data.header === undefined ? {} : { header: parseRepairHeader(data.header) }),
    customer: label(data.customer),
    ...(customerId !== undefined ? { customerId } : {}),
    contract: label(data.contract),
    ...(contractId !== undefined ? { contractId } : {}),
    ...(data.isLegalEntity !== undefined ? { isLegalEntity: data.isLegalEntity } : {}),
    mileage: numeric(data.mileage),
    vin: label(data.vin, 100), keySlot: numeric(data.keySlot), cashPayment: data.cashPayment,
    ...(data.requireGoodsPerformer !== undefined ? { requireGoodsPerformer: data.requireGoodsPerformer } : {}),
    ...(data.excludeFromGrossProfit !== undefined ? { excludeFromGrossProfit: data.excludeFromGrossProfit } : {}),
    goods: lines(data.goods, parseGoods), work: lines(data.work, parseWork),
    ...(drafts !== undefined ? { drafts } : {}),
    ...(data.cancelledItems !== undefined ? { cancelledItems: lines(data.cancelledItems, parseCancelledItem) } : {}),
    ...(data.customerAdvance !== undefined ? { customerAdvance: Math.max(0, numeric(data.customerAdvance)) } : {}),
    total: numeric(data.total),
    cashTotal: data.cashTotal === null ? null : numeric(data.cashTotal),
    ...(data.cardTotal === undefined ? {} : { cardTotal: data.cardTotal === null ? null : numeric(data.cardTotal) }),
    ...(data.paidAmount === undefined ? {} : { paidAmount: numeric(data.paidAmount) }),
    discountAmount: numeric(data.discountAmount), discountPercent: numeric(data.discountPercent),
    ...(batterySerials !== undefined ? { batterySerials } : {}),
  };
}

export type RepairDetails = ReturnType<typeof parseRepairDetails>;

export interface OwnGoodsScopeInfo {
  responsibleFio: string;
  ownGoodsCount: number;
  totalGoodsCount: number;
  totalWorkCount: number;
}

export function filterRepairDetailsForGoodsPerformer(
  details: RepairDetails,
  performerOwnerKey: string,
  responsibleFio: string,
): { details: RepairDetails; ownGoodsScope: OwnGoodsScopeInfo } {
  const filteredGoods = details.goods.filter((row) =>
    Boolean(row.performer && normalizeRepairOwner(row.performer) === performerOwnerKey));
  const filteredWork = details.work.filter((row) =>
    Boolean(row.performer && normalizeRepairOwner(row.performer) === performerOwnerKey));
  const filteredDrafts = details.drafts?.filter((draft) =>
    Boolean(draft.performerName && normalizeRepairOwner(draft.performerName) === performerOwnerKey)
    || Boolean(draft.authorName && normalizeRepairOwner(draft.authorName) === performerOwnerKey));
  return {
    details: {
      ...details,
      goods: filteredGoods,
      work: filteredWork,
      ...(filteredDrafts !== undefined ? { drafts: filteredDrafts } : {}),
    },
    ownGoodsScope: {
      responsibleFio: responsibleFio.trim(),
      ownGoodsCount: filteredGoods.length,
      totalGoodsCount: details.goods.length,
      totalWorkCount: details.work.length,
    },
  };
}

export function repairProductForUser<T extends { name: string; article: string }>(row: T, visibility: RepairVisibility): T {
  const separator = visibility.hideBrand ? row.name.indexOf("|") : -1;
  return {
    ...row,
    name: separator < 0 ? row.name : row.name.slice(0, separator).trimEnd(),
    article: visibility.hideArticle ? "" : row.article,
  };
}

export function repairDetailsForUser(
  details: RepairDetails,
  visibility?: RepairVisibility,
  goodsColumns?: RepairGoodsColumnSettings,
) {
  const hideArticle = visibility?.hideArticle === true;
  const hideBrand = visibility?.hideBrand === true;
  const hideStock = goodsColumns?.stock === false;
  const hideIncoming = goodsColumns?.incoming === false;
  const hideReturnDays = goodsColumns?.returnDays === false;
  const hideDiscount = goodsColumns?.discount === false;
  const hideTax = goodsColumns?.tax === false;
  const hidePerformer = goodsColumns?.performer === false;
  const hideSeller = goodsColumns?.seller === false;
  if (!hideArticle && !hideBrand && !hideStock && !hideIncoming && !hideReturnDays && !hideDiscount && !hideTax && !hidePerformer && !hideSeller) {
    return details;
  }
  return {
    ...details,
    ...(hideArticle ? { hideArticles: true } : {}),
    goods: details.goods.map((row) => {
      const product = (hideArticle || hideBrand) ? repairProductForUser(row, visibility!) : { ...row };
      if (hideStock) {
        product.stock = null;
        delete product.stockDetails;
        delete product.stockColor;
      } else if (row.stockDetails && (hideArticle || hideBrand)) {
        product.stockDetails = {
          ...row.stockDetails,
          replacements: row.stockDetails.replacements.map((line) => repairProductForUser(line, visibility!)),
        };
      }
      if (hideIncoming) {
        product.original = 0;
        product.replacement = 0;
      }
      if (hideReturnDays) {
        product.returnDays = null;
      }
      if (hideDiscount) {
        product.discountPercent = 0;
        product.discountAmount = 0;
      }
      if (hideTax) {
        delete product.tax;
        delete product.rate;
        delete product.vatRateId;
        delete product.vatRateName;
        delete product.vatCalc;
      }
      if (hidePerformer) {
        delete product.performer;
        delete product.performerId;
      }
      if (hideSeller) {
        product.seller = "";
        delete product.addedAt;
      }
      return product;
    }),
    ...(details.drafts && (hideArticle || hideBrand)
      ? { drafts: details.drafts.map((draft) => orderDraftForUser(draft, visibility)) }
      : {}),
  };
}
