import { NomenclatureError, objectFields, parseUuid } from "./contract.ts";
import { parseOilSpecsResult } from "./oil-specs.ts";
import { validCalendarDate } from "./incoming-contract.ts";
import { parseStockDetails } from "./stock-details.ts";
import { parseBatteryProductSummary } from "../batteries/batteries-contract.ts";
import { repairProductForUser } from "../repairs/repair-details.ts";

type Period = { from: string; to: string };
export type ProductCardRequest = { id: string } & (
  { view: "card" | "preview" | "details" | "progressive" | "documents" } | { view: "history"; period: Period });

const invalid = (): never => { throw new NomenclatureError(400, "invalid_product_card", "Некорректные данные карточки товара."); };
const label = (value: unknown, max = 500) => {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return invalid();
  return value.trim();
};
const multilineLabel = (value: unknown, max = 4000) => {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) return invalid();
  return value.trim();
};
const number = (value: unknown, min = -1e15, max = 1e15) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return invalid();
  return value;
};
const rows = <T>(value: unknown, limit: number, parse: (row: unknown) => T): T[] => {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  return value.map(parse);
};
function period(from: unknown, to: unknown): Period {
  if (typeof from !== "string" || typeof to !== "string" || !validCalendarDate(from) || !validCalendarDate(to) || from > to) return invalid();
  return { from, to };
}

export function parseProductCardRequest(id: string, params: URLSearchParams): ProductCardRequest {
  const scope = { id: parseUuid(id) };
  if (!params.size) return { ...scope, view: "card" };
  if (params.size === 1 && params.get("details") === "1") return { ...scope, view: "details" };
  if (params.size === 1 && params.get("details") === "stream") return { ...scope, view: "progressive" };
  if (params.size !== 2 || !params.has("from") || !params.has("to")) return invalid();
  return { ...scope, view: "history", period: period(params.get("from"), params.get("to")) };
}

function photo(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 2_796_204 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return invalid();
  const bytes = Buffer.from(value.slice(0, 16), "base64");
  const hex = bytes.toString("hex");
  const type = hex.startsWith("89504e470d0a1a0a") ? "png" : hex.startsWith("ffd8ff") ? "jpeg"
    : /^474946383[79]61/.test(hex) ? "gif"
    : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" ? "webp" : null;
  return type ? `data:image/${type};base64,${value}` : null;
}

const detailFields = ["image", "incoming", "monthlySales", "average", "recommendation"];
function parseDetails(fields: Record<string, unknown>) {
  const incoming = fields.incoming === null ? null : objectFields(fields.incoming, ["original", "replacement"]);
  return {
    image: photo(fields.image),
    incoming: incoming && { original: number(incoming.original, 0), replacement: number(incoming.replacement, 0) },
    monthlySales: fields.monthlySales === null ? null : rows(fields.monthlySales, 5, (value) => {
      const { month, quantity } = objectFields(value, ["month", "quantity"]);
      if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return invalid();
      return { month, quantity: number(quantity) };
    }),
    average: fields.average === null ? null : number(fields.average),
    recommendation: fields.recommendation === null ? null : number(fields.recommendation, 0),
  };
}

function parseCard(value: unknown) {
  const fields = objectFields(value, ["code", "type", "typeName", "name", "printName", "description", "noFractionalQuantity", "invalid", "normalizeServiceName",
    "article", "brand", "brandId", "category", "categoryId", "isOilCategory", "oilSpecs", "battery", "unit", "stock", "stockDetails",
    ...detailFields, "period", "prices", "oem", "applicability", "barcodes", "replacements", "canEditReplacements", "canEditProduct", "detailsPending", "priceTypes", "defaultPriceTypes"]);
  const stock = number(fields.stock, 0);
  const dates = objectFields(fields.period, ["from", "to"]);
  if (fields.detailsPending !== undefined && typeof fields.detailsPending !== "boolean") return invalid();
  if (fields.canEditReplacements !== undefined && typeof fields.canEditReplacements !== "boolean") return invalid();
  if (fields.canEditProduct !== undefined && typeof fields.canEditProduct !== "boolean") return invalid();
  if (fields.isOilCategory !== undefined && typeof fields.isOilCategory !== "boolean") return invalid();
  if (fields.noFractionalQuantity !== undefined && typeof fields.noFractionalQuantity !== "boolean") return invalid();
  if (fields.invalid !== undefined && typeof fields.invalid !== "boolean") return invalid();
  if (fields.normalizeServiceName !== undefined && typeof fields.normalizeServiceName !== "boolean") return invalid();
  const oilSpecs = fields.oilSpecs === undefined ? undefined : parseOilSpecsResult(fields.oilSpecs, invalid);
  const battery = fields.battery === undefined || fields.battery === null ? undefined : parseBatteryProductSummary(fields.battery);
  const brandId = fields.brandId === undefined ? undefined : fields.brandId === null ? null : parseUuid(fields.brandId);
  const categoryId = fields.categoryId === undefined ? undefined : fields.categoryId === null ? null : parseUuid(fields.categoryId);
  const code = fields.code === undefined ? undefined : label(fields.code, 50);
  const type = fields.type === undefined ? undefined : label(fields.type, 40);
  const typeName = fields.typeName === undefined ? undefined : label(fields.typeName, 100);
  const printName = fields.printName === undefined ? undefined : label(fields.printName, 1000);
  const description = fields.description === undefined ? undefined : multilineLabel(fields.description, 4000);
  return {
    ...(code === undefined ? {} : { code }),
    ...(type === undefined ? {} : { type }),
    ...(typeName === undefined ? {} : { typeName }),
    name: label(fields.name),
    ...(printName === undefined ? {} : { printName }),
    ...(description === undefined ? {} : { description }),
    ...(fields.noFractionalQuantity === undefined ? {} : { noFractionalQuantity: fields.noFractionalQuantity }),
    ...(fields.invalid === undefined ? {} : { invalid: fields.invalid }),
    ...(fields.normalizeServiceName === undefined ? {} : { normalizeServiceName: fields.normalizeServiceName }),
    article: label(fields.article, 100), brand: label(fields.brand, 150),
    ...(brandId === undefined ? {} : { brandId }),
    category: label(fields.category, 150),
    ...(categoryId === undefined ? {} : { categoryId }),
    ...(fields.isOilCategory === undefined ? {} : { isOilCategory: fields.isOilCategory }),
    ...(oilSpecs === undefined ? {} : { oilSpecs }),
    ...(battery === undefined ? {} : { battery }),
    unit: label(fields.unit, 100), stock, stockDetails: parseStockDetails(fields.stockDetails, stock, invalid),
    ...parseDetails(fields),
    ...(fields.detailsPending === undefined ? {} : { detailsPending: fields.detailsPending }),
    ...(fields.canEditReplacements === undefined ? {} : { canEditReplacements: fields.canEditReplacements }),
    ...(fields.canEditProduct === undefined ? {} : { canEditProduct: fields.canEditProduct }),
    ...(fields.priceTypes === undefined ? {} : { priceTypes: rows(fields.priceTypes, 1000, (value) => {
      const row = objectFields(value, ["id", "name"]);
      return { id: parseUuid(row.id), name: label(row.name, 150) };
    }) }),
    ...(fields.defaultPriceTypes === undefined ? {} : { defaultPriceTypes: rows(fields.defaultPriceTypes, 3, parseUuid) }),
    period: period(dates.from, dates.to),
    prices: rows(fields.prices, 5000, (value) => {
      const row = objectFields(value, ["typeId", "name", "characteristic", "unit", "amount", "currency", "primary"]);
      const currency = label(row.currency, 3);
      if (!/^[A-Z]{3}$/.test(currency) || typeof row.primary !== "boolean") return invalid();
      return { ...(row.typeId === undefined ? {} : { typeId: parseUuid(row.typeId) }),
        name: label(row.name, 150), characteristic: label(row.characteristic, 150), unit: label(row.unit, 100),
        amount: number(row.amount, 0, 1e12), currency, primary: row.primary };
    }),
    oem: rows(fields.oem, 10000, (value) => {
      const { article, make } = objectFields(value, ["article", "make"]);
      return { article: label(article, 150), make: label(make, 150) };
    }),
    applicability: rows(fields.applicability, 10000, (value) => {
      const row = objectFields(value, ["make", "model", "from", "to", "body", "bodyCode", "engine", "engineCode", "note"]);
      return { make: label(row.make, 150), model: label(row.model, 300), from: label(row.from, 10), to: label(row.to, 10),
        body: label(row.body, 150), bodyCode: label(row.bodyCode, 150), engine: label(row.engine, 100),
        engineCode: label(row.engineCode, 150), note: label(row.note) };
    }),
    ...(fields.barcodes === undefined ? {} : {
      barcodes: rows(fields.barcodes, 500, (value) => {
        const row = objectFields(value, ["code", "unit", "characteristic"]);
        return {
          code: label(row.code, 200),
          unit: label(row.unit, 100),
          characteristic: label(row.characteristic, 150),
        };
      }),
    }),
    replacements: rows(fields.replacements, 10000, (value) => {
      const row = objectFields(value, ["id", "name", "article", "brand", "automatic"]);
      if (row.automatic !== undefined && typeof row.automatic !== "boolean") return invalid();
      return { id: parseUuid(row.id), name: label(row.name), article: label(row.article, 100), brand: label(row.brand, 150),
        ...(row.automatic === undefined ? {} : { automatic: row.automatic }) };
    }),
  };
}

function parseHistory(value: unknown) {
  const result = objectFields(value, ["rows", "hasMore"]);
  if (typeof result.hasMore !== "boolean") return invalid();
  return { hasMore: result.hasMore, rows: rows(result.rows, 500, (value) => {
    const row = objectFields(value, ["date", "operation", "document", "quantity"]);
    const date = label(row.date, 19);
    if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(date) || !validCalendarDate(date.slice(0, 10))) return invalid();
    return { date, operation: label(row.operation, 150), document: label(row.document), quantity: number(row.quantity) };
  }) };
}

const documentGroups = new Set(["orders", "invoices", "retail", "other"]);
const documentKinds = new Set(["receipt", "workOrder", "customerOrder", "supplierOrder", "priceSetting", "inventory", "other"]);

function parseDocuments(value: unknown) {
  const result = objectFields(value, ["items", "truncated"]);
  if (typeof result.truncated !== "boolean") return invalid();
  return {
    truncated: result.truncated,
    items: rows(result.items, 1000, (entry) => {
      const row = objectFields(entry, [
        "id", "metaName", "docKind", "openable", "group", "number", "date", "documentType",
        "posted", "deletionMark", "amount", "quantity", "operation", "counterparty", "organization", "comment",
      ]);
      const id = parseUuid(row.id);
      const metaName = label(row.metaName, 120);
      const docKind = label(row.docKind, 40);
      const group = label(row.group, 20);
      if (!documentKinds.has(docKind) || !documentGroups.has(group)) return invalid();
      if (typeof row.openable !== "boolean" || typeof row.posted !== "boolean" || typeof row.deletionMark !== "boolean") return invalid();
      const date = label(row.date, 19);
      if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(date) || !validCalendarDate(date.slice(0, 10))) return invalid();
      const amount = row.amount === null || row.amount === undefined ? null : number(row.amount);
      const quantity = row.quantity === null || row.quantity === undefined ? null : number(row.quantity);
      return {
        id,
        metaName,
        docKind: docKind as "receipt" | "workOrder" | "customerOrder" | "supplierOrder" | "priceSetting" | "inventory" | "other",
        openable: row.openable,
        group: group as "orders" | "invoices" | "retail" | "other",
        number: label(row.number, 50),
        date,
        documentType: label(row.documentType, 150),
        posted: row.posted,
        deletionMark: row.deletionMark,
        amount,
        quantity,
        operation: label(row.operation, 150),
        counterparty: label(row.counterparty, 200),
        organization: label(row.organization, 200),
        comment: label(row.comment, 500),
      };
    }),
  };
}

export function parseProductCardResult(value: unknown) {
  const { id, view, data } = objectFields(value, ["id", "view", "data"]);
  if (view === "card" || view === "preview") return { id: parseUuid(id), view, data: data === null ? null : parseCard(data) } as const;
  if (view === "details") return { id: parseUuid(id), view, data: data === null ? null : parseDetails(objectFields(data, detailFields)) } as const;
  if (view === "progressive") {
    if (data === null) return { id: parseUuid(id), view, data: null } as const;
    const { recommendation } = objectFields(data, ["recommendation"]);
    return { id: parseUuid(id), view, data: { recommendation: recommendation === null ? null : number(recommendation, 0) } } as const;
  }
  if (view === "history") return { id: parseUuid(id), view, data: data === null ? null : parseHistory(data) } as const;
  if (view === "documents") return { id: parseUuid(id), view, data: data === null ? null : parseDocuments(data) } as const;
  return invalid();
}

export type ProductCardResult = ReturnType<typeof parseProductCardResult>;
export type ProductCardProgress = Extract<ProductCardResult, { view: "details" }>;

export function productCardForRepair(result: ProductCardResult, visibility: { hideArticle: boolean; hideBrand: boolean }) {
  if (!result.data || result.view === "history" || result.view === "progressive" || result.view === "documents") return result;
  if (result.view === "details") {
    return !(visibility.hideArticle || visibility.hideBrand) ? result : { ...result, data: { ...result.data, image: null } };
  }
  const card = result.data;
  if (!(visibility.hideArticle || visibility.hideBrand)) {
    return result;
  }
  return { ...result, data: {
    ...repairProductForUser(card, visibility), brand: visibility.hideBrand ? "" : card.brand,
    ...(card.brandId === undefined ? {} : { brandId: visibility.hideBrand ? null : card.brandId }),
    canEditReplacements: false,
    canEditProduct: false,
    image: null, oem: visibility.hideArticle ? [] : card.oem,
    ...(card.barcodes === undefined ? {} : { barcodes: visibility.hideArticle ? [] : card.barcodes }),
    stockDetails: { ...card.stockDetails, replacements: card.stockDetails.replacements.map((row) => repairProductForUser(row, visibility)) },
    replacements: card.replacements.map((row) => ({ ...repairProductForUser(row, visibility), brand: visibility.hideBrand ? "" : row.brand })),
  } };
}
