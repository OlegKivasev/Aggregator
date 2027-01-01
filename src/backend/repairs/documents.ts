import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { parseStockDetails } from "../nomenclature/stock-details.ts";
import { parseRepairCard, RepairValidationError, type RepairCard } from "./repair-card.ts";
import { parseBatteryDocumentContext, parseBatterySerialSlotsInput } from "../batteries/batteries-contract.ts";
import type { EmployeeOrderRestrictionsPayload } from "../auth/order-restrictions.ts";

function fail(message = "Некорректные данные документа."): never {
  throw new NomenclatureError(400, "invalid_document", message);
}
function str(v: unknown, max = 200, required = false) {
  if (typeof v !== "string" || v.length > max || (required && !v.trim()) || /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(v)) fail();
  return v.trim();
}
function flag(v: unknown) { return typeof v === "boolean" ? v : fail(); }
function num(v: unknown, min = 0, max = 1e12) {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fail();
}
function decimal(v: unknown, min: number, max: number, scale: number) {
  const value = num(v, min, max);
  if (Number(value.toFixed(scale)) !== value) fail("Проверьте точность количества, цены и скидки.");
  return value;
}
function date(v: unknown, time = false) {
  const s = str(v, time ? 19 : 10, true);
  const d = new Date(s + (time ? "Z" : "T00:00:00Z"));
  if (s < "0001" || !Number.isFinite(+d) || d.toISOString().slice(0, time ? 19 : 10) !== s) fail("Проверьте дату.");
  return s;
}
function isoDateTimeOptional(v: unknown) {
  const s = str(v, 24);
  if (!s) return "";
  const isUtc = s.endsWith("Z");
  const core = isUtc ? s.slice(0, -1) : s;
  date(core, true);
  return isUtc ? `${core}Z` : core;
}
function parseReceiptFileEntry(entry: unknown) {
  const f = objectFields(entry, ["id", "name", "extension", "fileName", "size", "modifiedAt", "editor", "description", "encrypted", "signed"]);
  return {
    id: parseUuid(f.id),
    name: str(f.name, 250),
    extension: str(f.extension, 20),
    fileName: str(f.fileName, 260),
    size: num(f.size, 0, 1e12),
    modifiedAt: isoDateTimeOptional(f.modifiedAt ?? ""),
    editor: str(f.editor ?? "", 200),
    description: str(f.description ?? "", 500),
    encrypted: f.encrypted === undefined ? false : flag(f.encrypted),
    signed: f.signed === undefined ? false : flag(f.signed),
  };
}
function entries(v: unknown, limit: number) {
  if (!Array.isArray(v) || v.length > limit) fail("Превышено число строк документа.");
  return v as unknown[];
}
const optId = (v: unknown) => v === "" ? "" : parseUuid(v);
const header = ["date", "partyId", "contractId", "organizationId", "warehouseId"];
const receiptFields = [...header, "supplierOrderId", "customerOrderId", "incomingNumber", "incomingDate", "comment", "upd", "rows"];
function receiptInput(data: Record<string, unknown>) {
  const seen = new Set<string>();
  const rows = entries(data.rows, 1000).map((entry) => {
    const row = objectFields(entry, ["service", "line", "productId", "quantity", "price", "discount", "vatRateId", "supplierOrderId", "customerOrderId"]);
    const line = num(row.line, 0, 100000);
    const key = String(flag(row.service)) + "/" + line;
    if (!Number.isInteger(line) || line && seen.has(key)) fail("Дублирование строки накладной.");
    seen.add(key);
    return { service: flag(row.service), line, productId: parseUuid(row.productId),
      quantity: decimal(row.quantity, 0.001, 1e9, 3), price: decimal(row.price, 0, 1e12, 2), discount: decimal(row.discount, -1000, 100, 2),
      ...(row.vatRateId === undefined ? {} : { vatRateId: optId(row.vatRateId) }),
      ...(row.supplierOrderId === undefined ? {} : { supplierOrderId: optId(row.supplierOrderId) }),
      ...(row.customerOrderId === undefined ? {} : { customerOrderId: optId(row.customerOrderId) }) };
  });
  return { supplierOrderId: optId(data.supplierOrderId), customerOrderId: data.customerOrderId ? optId(data.customerOrderId) : "",
    incomingNumber: str(data.incomingNumber, 30),
    incomingDate: data.incomingDate ? date(data.incomingDate) : "", comment: str(data.comment, 2000),
    upd: flag(data.upd),
    ...(data.vat === undefined ? {} : { vat: flag(data.vat) }),
    ...(data.vatIncluded === undefined ? {} : { vatIncluded: flag(data.vatIncluded) }),
    ...(data.batterySerials === undefined ? {} : { batterySerials: parseBatterySerialSlotsInput(data.batterySerials) }),
    rows };
}
function parseVatRates(raw: unknown) {
  return entries(raw, 60).map((entry) => {
    const v = objectFields(entry, ["id", "name", "rate", "calc", "exempt"]);
    return {
      id: parseUuid(v.id),
      name: str(v.name, 60, true),
      rate: num(v.rate, 0, 100),
      calc: flag(v.calc),
      exempt: flag(v.exempt),
    };
  });
}
export function documentInput(body: unknown, purchasing: boolean) {
  const operation = (body as { operation?: unknown })?.operation;
  const fields = (...keys: string[]) => objectFields(body, ["operation", ...keys]);
  if (operation === "lookup") {
    const d = fields("field", "query", "partyId", "date", "barcode");
    const field = str(d.field, 30);
    const allowedFields = [
      ...header.slice(1),
      ...(purchasing
        ? ["supplierOrderId", "supplierOrderStateId", "productId", "serviceId"]
        : ["responsibleId", "kindId", "cashboxId", "bankAccountId", "cashFlowItemId", "customerOrderId", "productId", "serviceId"]),
    ];
    if (!allowedFields.includes(field)) fail();
    return { operation, field, query: str(d.query, 100), purchasing, barcode: flag(d.barcode ?? false),
      partyId: field === "contractId"
        ? parseUuid(d.partyId)
        : (field === "supplierOrderId" || field === "bankAccountId" || field === "customerOrderId")
          ? optId(d.partyId ?? "")
          : "",
      date: date(d.date, true) };
  }
  if (!purchasing && (operation === "states" || operation === "setState")) {
    const d = fields("documentId", "archive", "stateId", "stateName", "version", "workOrder", "completionVariant");
    const completionVariant = d.completionVariant === undefined ? "" : str(d.completionVariant, 20);
    if (completionVariant && completionVariant !== "success" && completionVariant !== "cancelled") fail();
    const stateName = d.stateName === undefined ? "" : str(d.stateName, 200);
    return { operation, documentId: parseUuid(d.documentId), archive: flag(d.archive), workOrder: flag(d.workOrder),
      ...(operation === "setState" ? {
        stateId: parseUuid(d.stateId),
        ...(stateName ? { stateName } : {}),
        version: str(d.version, 100, true),
        ...(completionVariant ? { completionVariant: completionVariant as "success" | "cancelled" } : {}),
      } : {}) };
  }
  if (!purchasing && operation === "batchSetState") {
    const d = fields("targets", "stateId", "stateName", "completionVariant");
    const stateId = d.stateId ? optId(d.stateId) : "";
    const stateName = d.stateName === undefined ? "" : str(d.stateName, 200);
    const completionVariant = d.completionVariant === undefined ? "" : str(d.completionVariant, 20);
    if (completionVariant && completionVariant !== "success" && completionVariant !== "cancelled") fail();
    if (!stateId && !stateName && !completionVariant) fail("Укажите целевое состояние заказа.");
    const targets = entries(d.targets, 50).map((entry) => {
      const t = objectFields(entry, ["id", "workOrder", "archive"]);
      return { id: parseUuid(t.id), workOrder: flag(t.workOrder), archive: flag(t.archive ?? false) };
    });
    if (!targets.length) fail("Выберите хотя бы один заказ.");
    return {
      operation,
      targets,
      stateId,
      stateName,
      completionVariant: completionVariant as "" | "success" | "cancelled",
    };
  }
  if (purchasing && operation === "list") {
    const d = objectFields(body, ["operation", "query", "from", "to", "offset", "warehouse", "organization", "posted", "tail"]);
    if (!Number.isInteger(d.offset) || !["", "yes", "no"].includes(String(d.posted))) fail();
    return { operation, query: str(d.query, 100), from: d.from ? date(d.from) : "", to: d.to ? date(d.to) : "",
      offset: num(d.offset, 0, 1000000), warehouse: str(d.warehouse), organization: str(d.organization), posted: str(d.posted),
      ...(d.tail === undefined ? {} : { tail: flag(d.tail) }) };
  }
  if (operation === "get") return { operation, documentId: parseUuid(fields("documentId").documentId) };
  if (operation === "returnPrepare") {
    return { operation, baseDocumentId: parseUuid(fields("baseDocumentId").baseDocumentId) };
  }
  if (purchasing && operation === "receiptFiles") return { operation, documentId: parseUuid(fields("documentId").documentId) };
  if (purchasing && (operation === "receiptFileDownload" || operation === "receiptFileDelete")) {
    const d = fields("documentId", "fileId");
    return { operation, documentId: parseUuid(d.documentId), fileId: parseUuid(d.fileId) };
  }
  if (operation === "relatedDocs") return { operation, documentId: parseUuid(fields("documentId").documentId) };
  if (purchasing && operation === "pricePrepare") {
    const d = objectFields(body, ["operation", "receiptId", "priceDocId", "mode"]);
    const receiptId = d.receiptId ? optId(d.receiptId) : "";
    const priceDocId = d.priceDocId ? optId(d.priceDocId) : "";
    if (!receiptId && !priceDocId) fail("Укажите приходную накладную или установку цен.");
    const mode = d.mode === undefined ? "check" : str(d.mode, 20, true);
    if (mode !== "check" && mode !== "shop" && mode !== "all") fail();
    return { operation, receiptId, priceDocId, mode: mode as "check" | "shop" | "all" };
  }
  if (purchasing && operation === "priceRecalc") {
    const d = fields("productId", "purchasePrice");
    return { operation, productId: parseUuid(d.productId), purchasePrice: decimal(d.purchasePrice, 0, 1e12, 2) };
  }
  if (purchasing && operation === "priceSave") {
    const d = objectFields(body, ["operation", "priceDocId", "version", "baseReceiptId", "date", "comment", "post", "rows"]);
    const priceDocId = d.priceDocId ? optId(d.priceDocId) : "";
    const baseReceiptId = d.baseReceiptId ? optId(d.baseReceiptId) : "";
    const rows = entries(d.rows, 1000).map((entry) => {
      const r = objectFields(entry, ["productId", "purchasePrice", "cells"]);
      const cells = r.cells === undefined ? undefined : entries(r.cells, 50).map((ce) => {
        const c = objectFields(ce, ["typeId", "price"]);
        return { typeId: parseUuid(c.typeId), price: decimal(c.price, 0.01, 1e12, 2) };
      });
      return {
        productId: parseUuid(r.productId),
        purchasePrice: decimal(r.purchasePrice, 0.01, 1e12, 2),
        ...(cells && cells.length ? { cells } : {}),
      };
    });
    if (!rows.length) fail("Добавьте хотя бы один товар для установки цен.");
    return {
      operation,
      priceDocId,
      version: str(d.version ?? "", 100, !!priceDocId),
      baseReceiptId,
      date: date(d.date, true),
      comment: str(d.comment ?? "", 2000),
      post: flag(d.post),
      rows,
    };
  }
  if (!purchasing && operation === "paymentPrepare") {
    const d = objectFields(body, ["operation", "kind", "baseDocumentId", "documentId", "paymentTarget"]);
    const kind = str(d.kind, 20, true);
    if (kind !== "cashReceipt" && kind !== "bankReceipt") fail();
    const baseDocumentId = d.baseDocumentId ? optId(d.baseDocumentId) : "";
    const documentId = d.documentId ? optId(d.documentId) : "";
    if (!baseDocumentId && !documentId) fail("Укажите заказ-основание или платёжный документ.");
    const paymentTarget = d.paymentTarget === undefined ? "" : str(d.paymentTarget, 30);
    if (paymentTarget && !["Счет", "Озон", "Сбербанк"].includes(paymentTarget)) fail();
    return { operation, kind: kind as "cashReceipt" | "bankReceipt", baseDocumentId, documentId, paymentTarget };
  }
  if (!purchasing && operation === "paymentBalance") {
    const d = objectFields(body, ["operation", "kind", "accountId", "organizationId", "partyId"]);
    const kind = str(d.kind, 20, true);
    if (kind !== "cashReceipt" && kind !== "bankReceipt") fail();
    return {
      operation,
      kind: kind as "cashReceipt" | "bankReceipt",
      accountId: d.accountId ? optId(d.accountId) : "",
      organizationId: d.organizationId ? optId(d.organizationId) : "",
      partyId: d.partyId ? optId(d.partyId) : "",
    };
  }
  if (!purchasing && operation === "paymentSave") {
    const d = objectFields(body, [
      "operation", "kind", "documentId", "version", "baseDocumentId", "post",
      "date", "accountId", "partyId", "organizationId", "operationType", "cashFlowItemId",
      "sum", "comment", "incomingNumber", "incomingDate", "paymentPurpose", "rows",
    ]);
    const kind = str(d.kind, 20, true);
    if (kind !== "cashReceipt" && kind !== "bankReceipt") fail();
    const documentId = d.documentId ? optId(d.documentId) : "";
    const baseDocumentId = d.baseDocumentId ? optId(d.baseDocumentId) : "";
    const rows = entries(d.rows, 200).map((entry) => {
      const r = objectFields(entry, ["line", "sum", "advance", "contractId", "orderId", "cashFlowItemId"]);
      const line = num(r.line ?? 0, 0, 10000);
      if (!Number.isInteger(line)) fail();
      return {
        line,
        sum: decimal(r.sum, 0.01, 1e12, 2),
        advance: flag(r.advance ?? true),
        contractId: r.contractId ? optId(r.contractId) : "",
        orderId: r.orderId ? optId(r.orderId) : "",
        cashFlowItemId: r.cashFlowItemId ? optId(r.cashFlowItemId) : "",
      };
    });
    if (!rows.length) fail("Добавьте хотя бы одну строку в расшифровку платежа.");
    return {
      operation,
      kind: kind as "cashReceipt" | "bankReceipt",
      documentId,
      version: str(d.version ?? "", 100, !!documentId),
      baseDocumentId,
      post: flag(d.post),
      date: date(d.date, true),
      accountId: parseUuid(d.accountId),
      partyId: parseUuid(d.partyId),
      organizationId: parseUuid(d.organizationId),
      operationType: str(d.operationType ?? "ОтПокупателя", 60, true),
      cashFlowItemId: d.cashFlowItemId ? optId(d.cashFlowItemId) : "",
      sum: decimal(d.sum, 0.01, 1e12, 2),
      comment: str(d.comment ?? "", 2000),
      incomingNumber: str(d.incomingNumber ?? "", 60),
      incomingDate: d.incomingDate ? date(d.incomingDate) : "",
      paymentPurpose: str(d.paymentPurpose ?? "", 2000),
      rows,
    };
  }
  if (operation === "relatedAction") {
    const d = fields("command", "targets");
    const command = str(d.command, 30, true);
    if (command !== "post" && command !== "unpost" && command !== "toggleDeletionMark") fail();
    const allowedKinds = purchasing
      ? ["receipt", "priceSetting", "supplierOrder"]
      : ["receipt", "priceSetting", "supplierOrder", "workOrder", "customerOrder", "cashReceipt", "bankReceipt"];
    const targets = entries(d.targets, 50).map((entry) => {
      const t = objectFields(entry, ["id", "kind"]);
      const kind = str(t.kind, 30, true);
      if (!allowedKinds.includes(kind)) fail("Недопустимый тип документа для этого раздела.");
      return { id: parseUuid(t.id), kind };
    });
    if (!targets.length) fail("Выберите хотя бы один документ.");
    return { operation, command: command as "post" | "unpost" | "toggleDeletionMark", targets };
  }
  if (purchasing && operation === "batchAction") {
    const d = fields("command", "documentIds");
    const command = str(d.command, 30, true);
    if (command !== "post" && command !== "unpost" && command !== "toggleDeletionMark") fail();
    const rawIds = entries(d.documentIds, 50);
    if (!rawIds.length) fail("Выберите хотя бы одну накладную.");
    const documentIds = [...new Set(rawIds.map((entry) => parseUuid(entry)))];
    return { operation, command: command as "post" | "unpost" | "toggleDeletionMark", documentIds };
  }
  const isCustomerReturnSave = !purchasing && operation === "save"
    && body && typeof body === "object" && (body as { operationKind?: unknown }).operationKind === "customerReturn";
  if ((purchasing && operation === "save") || isCustomerReturnSave || (!purchasing && operation === "create")) {
    const isReceiptSave = operation === "save";
    const d = isReceiptSave ? objectFields(body, ["operation", ...header, "operationKind", "baseOrderId", "supplierOrderId", "customerOrderId", "incomingNumber", "incomingDate", "comment", "upd", "vat", "vatIncluded", "rows", "batterySerials", "documentId", "version", "post"])
      : objectFields(body, ["operation", ...header, "workOrder", "responsibleId", "kindId", "mechanic", "phone", "mileage", "comment", "cashPayment", "goods", "works", "post"]);
    const common = { operation, date: date(d.date, true), partyId: parseUuid(d.partyId), contractId: parseUuid(d.contractId),
      organizationId: parseUuid(d.organizationId), warehouseId: parseUuid(d.warehouseId) };
    if (!isReceiptSave) {
      const parseOrderRows = (raw: unknown) => {
        if (raw === undefined || raw === null) return [];
        return entries(raw, 500).map((entry) => {
          const r = objectFields(entry, ["productId", "quantity", "price", "performerId", "noWriteOff", "noAccounting", "discountPercent", "discountAmount"]);
          const performerId = optId(r.performerId ?? "");
          const discountPercent = r.discountPercent === undefined ? undefined : num(r.discountPercent, 0, 100);
          const discountAmount = r.discountAmount === undefined ? undefined : num(r.discountAmount, 0, 1e12);
          return {
            productId: parseUuid(r.productId),
            quantity: num(r.quantity, 0.001, 1e6),
            price: num(r.price, 0, 1e12),
            ...(performerId ? { performerId } : {}),
            ...(r.noWriteOff === true ? { noWriteOff: true } : {}),
            ...(r.noAccounting === true ? { noAccounting: true } : {}),
            ...(discountPercent !== undefined && discountPercent > 0 ? { discountPercent } : {}),
            ...(discountAmount !== undefined && discountAmount > 0 ? { discountAmount } : {}),
          };
        });
      };
      return {
        ...common,
        workOrder: flag(d.workOrder),
        responsibleId: parseUuid(d.responsibleId),
        kindId: optId(d.kindId ?? ""),
        mechanic: str(d.mechanic, 100),
        phone: str(d.phone, 50),
        ...(d.mileage !== undefined && d.mileage !== null && d.mileage !== "" ? { mileage: num(d.mileage, 0, 1e8) } : {}),
        ...(d.comment !== undefined ? { comment: str(d.comment, 1000) } : {}),
        ...(d.cashPayment !== undefined ? { cashPayment: flag(d.cashPayment) } : {}),
        goods: parseOrderRows(d.goods),
        works: parseOrderRows(d.works),
        post: d.post === undefined ? false : flag(d.post),
      };
    }
    const documentId = optId(d.documentId);
    const receipt = receiptInput(d);
    const operationKind = d.operationKind === undefined ? undefined : str(d.operationKind, 30, true);
    if (operationKind !== undefined && operationKind !== "supplierReceipt" && operationKind !== "customerReturn") fail();
    const baseOrderId = d.baseOrderId === undefined ? undefined : optId(d.baseOrderId);
    if (!documentId && receipt.rows.some(row => row.line)) fail();
    if (d.post && !receipt.rows.length) fail("Добавьте товары или услуги.");
    return {
      ...common, ...receipt, documentId, version: str(d.version, 100, !!documentId), post: flag(d.post),
      ...(operationKind ? { operationKind: operationKind as "supplierReceipt" | "customerReturn" } : {}),
      ...(baseOrderId ? { baseOrderId } : {}),
    };
  }
  return fail();
}
export type DocumentJob = {
  action: "documents";
  actionId: string;
  userId: string;
  userName: string;
  employeeRestrictions?: EmployeeOrderRestrictionsPayload;
} & (
  | ReturnType<typeof documentInput>
  | {
    operation: "receiptFileUpload";
    documentId: string;
    fileName: string;
    description: string;
    dataBase64: string;
  }
);

export function documentResult(value: unknown) {
  const data = objectFields(value, [
    "view", "operation", "documentId", "error", "items", "hasMore", "version", "document",
    "state", "completed", "cancelled", "card", "updated", "errors", "defaults", "customerOrderUpdated", "customerOrderAddedCount",
    "needsModeChoice", "shopCount", "orderCount", "totalCount", "baseReceiptId", "baseReceiptTitle",
    "priceDocId", "priceDoc", "cells",
    "paymentDoc", "accountBalanceText", "accountBalance", "partyBalanceText", "partyBalance",
    "file", "fileId", "returnCancelLines", "baseOrderId", "baseOrderKind",
  ]);
  const operation = str(data.operation, 25, true);
  const base = { view: "documents" as const, operation };
  if (data.error) return { ...base, error: str(data.error, 1500, true) };
  if (operation === "receiptFiles" || operation === "receiptFileDelete") {
    return { ...base, documentId: parseUuid(data.documentId), items: entries(data.items ?? [], 200).map(parseReceiptFileEntry) };
  }
  if (operation === "receiptFileUpload") {
    return {
      ...base,
      documentId: parseUuid(data.documentId),
      fileId: parseUuid(data.fileId),
      items: entries(data.items ?? [], 200).map(parseReceiptFileEntry),
    };
  }
  if (operation === "receiptFileDownload") {
    const f = objectFields(data.file, ["id", "name", "extension", "fileName", "size", "dataBase64"]);
    const rawBase64 = typeof f.dataBase64 === "string" ? f.dataBase64 : fail("Некорректные данные файла.");
    if (!rawBase64 || rawBase64.length > 14_500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)) {
      fail("Некорректный формат содержимого файла.");
    }
    return {
      ...base,
      documentId: parseUuid(data.documentId),
      file: {
        id: parseUuid(f.id),
        name: str(f.name, 250),
        extension: str(f.extension, 20),
        fileName: str(f.fileName, 260),
        size: num(f.size, 1, 10_485_760),
        dataBase64: rawBase64,
      },
    };
  }
  if (operation === "relatedDocs") {
    const items = entries(data.items ?? [], 500).map((entry) => {
      const x = objectFields(entry, ["id", "kind", "title", "date", "sum", "party", "organization", "comment", "posted", "deletionMark", "level", "openable", "current"]);
      return {
        id: parseUuid(x.id),
        kind: str(x.kind, 30, true),
        title: str(x.title, 500, true),
        date: x.date ? date(x.date, true) : "",
        sum: num(x.sum, -1e12),
        party: str(x.party, 500),
        organization: str(x.organization, 300),
        comment: str(x.comment, 500),
        posted: flag(x.posted),
        deletionMark: flag(x.deletionMark),
        level: num(x.level, 0, 10),
        openable: flag(x.openable),
        current: flag(x.current),
      };
    });
    return { ...base, documentId: parseUuid(data.documentId), items };
  }
  if (operation === "priceRecalc") {
    const cells = entries(data.cells ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["typeId", "price"]);
      return { typeId: parseUuid(x.typeId), price: num(x.price, 0, 1e12) };
    });
    return { ...base, cells };
  }
  if (operation === "pricePrepare" || operation === "priceSave") {
    const needsModeChoice = data.needsModeChoice === undefined ? false : flag(data.needsModeChoice);
    if (needsModeChoice) {
      return {
        ...base,
        needsModeChoice: true as const,
        shopCount: num(data.shopCount, 0, 10000),
        orderCount: num(data.orderCount, 0, 10000),
        totalCount: num(data.totalCount, 0, 10000),
        baseReceiptId: optId(data.baseReceiptId ?? ""),
        baseReceiptTitle: str(data.baseReceiptTitle ?? "", 500),
      };
    }
    const pd = objectFields(data.priceDoc, ["number", "date", "posted", "editable", "comment", "baseReceiptId", "baseReceiptTitle", "purchasePriceTypeId", "priceTypes", "rows"]);
    const priceTypes = entries(pd.priceTypes, 50).map((entry) => {
      const t = objectFields(entry, ["id", "name", "isPurchase", "editable"]);
      return { id: parseUuid(t.id), name: str(t.name, 200, true), isPurchase: flag(t.isPurchase), editable: flag(t.editable) };
    });
    const rows = entries(pd.rows, 1000).map((entry) => {
      const r = objectFields(entry, ["productId", "name", "article", "isOrderItem", "purchasePrice", "cells"]);
      const cells = entries(r.cells, 50).map((ce) => {
        const c = objectFields(ce, ["typeId", "oldPrice", "price"]);
        return { typeId: parseUuid(c.typeId), oldPrice: num(c.oldPrice, 0, 1e12), price: num(c.price, 0, 1e12) };
      });
      return {
        productId: parseUuid(r.productId),
        name: str(r.name, 500),
        article: str(r.article, 200),
        isOrderItem: flag(r.isOrderItem),
        purchasePrice: num(r.purchasePrice, 0, 1e12),
        cells,
      };
    });
    return {
      ...base,
      needsModeChoice: false as const,
      priceDocId: optId(data.priceDocId ?? ""),
      version: str(data.version ?? "", 100),
      priceDoc: {
        number: str(pd.number, 60),
        date: date(pd.date, true),
        posted: flag(pd.posted),
        editable: flag(pd.editable),
        comment: str(pd.comment, 2000),
        baseReceiptId: optId(pd.baseReceiptId ?? ""),
        baseReceiptTitle: str(pd.baseReceiptTitle ?? "", 500),
        purchasePriceTypeId: parseUuid(pd.purchasePriceTypeId),
        priceTypes,
        rows,
      },
    };
  }
  if (operation === "paymentBalance") {
    return {
      ...base,
      accountBalanceText: str(data.accountBalanceText ?? "", 200),
      accountBalance: num(data.accountBalance ?? 0, -1e12, 1e12),
      partyBalanceText: str(data.partyBalanceText ?? "", 200),
      partyBalance: num(data.partyBalance ?? 0, -1e12, 1e12),
    };
  }
  if (operation === "paymentPrepare" || operation === "paymentSave") {
    const pd = objectFields(data.paymentDoc, [
      "kind", "number", "date", "posted", "deletionMark", "editable",
      "accountId", "account", "accountBalanceText", "accountBalance",
      "partyId", "party", "partyBalanceText", "partyBalance",
      "organizationId", "organization", "operationType", "operationLabel", "operations",
      "cashFlowItemId", "cashFlowItem", "sum", "comment",
      "incomingNumber", "incomingDate", "paymentPurpose",
      "baseDocumentId", "baseDocumentKind", "baseDocumentTitle", "rows",
      "customerAdvance", "advanceDeducted",
    ]);
    const kind = str(pd.kind, 20, true);
    if (kind !== "cashReceipt" && kind !== "bankReceipt") fail();
    const operations = entries(pd.operations ?? [], 30).map((entry) => {
      const o = objectFields(entry, ["id", "name"]);
      return { id: str(o.id, 60, true), name: str(o.name, 200, true) };
    });
    const rows = entries(pd.rows ?? [], 200).map((entry) => {
      const r = objectFields(entry, [
        "line", "method", "sum", "advance", "contractId", "contract",
        "orderId", "orderTitle", "documentTitle", "invoiceTitle", "cashFlowItemId", "cashFlowItem",
      ]);
      return {
        line: num(r.line, 1, 10000),
        method: str(r.method ?? "вручную", 60),
        sum: num(r.sum, -1e12, 1e12),
        advance: flag(r.advance),
        contractId: optId(r.contractId ?? ""),
        contract: str(r.contract ?? "", 300),
        orderId: optId(r.orderId ?? ""),
        orderTitle: str(r.orderTitle ?? "", 300),
        documentTitle: str(r.documentTitle ?? "", 300),
        invoiceTitle: str(r.invoiceTitle ?? "", 300),
        cashFlowItemId: optId(r.cashFlowItemId ?? ""),
        cashFlowItem: str(r.cashFlowItem ?? "", 300),
      };
    });
    return {
      ...base,
      documentId: optId(data.documentId ?? ""),
      version: str(data.version ?? "", 100),
      paymentDoc: {
        kind: kind as "cashReceipt" | "bankReceipt",
        number: str(pd.number ?? "", 60),
        date: date(pd.date, true),
        posted: flag(pd.posted),
        deletionMark: flag(pd.deletionMark),
        editable: flag(pd.editable),
        accountId: optId(pd.accountId ?? ""),
        account: str(pd.account ?? "", 400),
        accountBalanceText: str(pd.accountBalanceText ?? "", 200),
        accountBalance: num(pd.accountBalance ?? 0, -1e12, 1e12),
        partyId: optId(pd.partyId ?? ""),
        party: str(pd.party ?? "", 500),
        partyBalanceText: str(pd.partyBalanceText ?? "", 200),
        partyBalance: num(pd.partyBalance ?? 0, -1e12, 1e12),
        organizationId: optId(pd.organizationId ?? ""),
        organization: str(pd.organization ?? "", 300),
        operationType: str(pd.operationType ?? "ОтПокупателя", 60),
        operationLabel: str(pd.operationLabel ?? "", 200),
        operations,
        cashFlowItemId: optId(pd.cashFlowItemId ?? ""),
        cashFlowItem: str(pd.cashFlowItem ?? "", 300),
        sum: num(pd.sum ?? 0, -1e12, 1e12),
        comment: str(pd.comment ?? "", 2000),
        incomingNumber: str(pd.incomingNumber ?? "", 60),
        incomingDate: pd.incomingDate ? date(pd.incomingDate) : "",
        paymentPurpose: str(pd.paymentPurpose ?? "", 2000),
        baseDocumentId: optId(pd.baseDocumentId ?? ""),
        baseDocumentKind: str(pd.baseDocumentKind ?? "", 30),
        baseDocumentTitle: str(pd.baseDocumentTitle ?? "", 500),
        rows,
        ...(pd.customerAdvance === undefined ? {} : { customerAdvance: num(pd.customerAdvance, 0, 1e12) }),
        ...(pd.advanceDeducted === undefined ? {} : { advanceDeducted: num(pd.advanceDeducted, 0, 1e12) }),
      },
    };
  }
  if (operation === "batchAction" || operation === "relatedAction") {
    const updated = entries(data.updated ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "kind", "posted", "deletionMark"]);
      return {
        id: parseUuid(x.id),
        ...(x.kind === undefined ? {} : { kind: str(x.kind, 30, true) }),
        posted: flag(x.posted),
        deletionMark: flag(x.deletionMark),
      };
    });
    const errors = entries(data.errors ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "number", "message"]);
      return { id: parseUuid(x.id), number: str(x.number, 60), message: str(x.message, 600, true) };
    });
    return { ...base, updated, errors };
  }
  if (operation === "batchSetState") {
    const parseCardSafe = (raw: unknown): RepairCard | undefined => {
      if (raw === undefined || raw === null) return undefined;
      try { return parseRepairCard(raw); } catch (e) { if (e instanceof RepairValidationError) return undefined; throw e; }
    };
    const updated = entries(data.updated ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "workOrder", "number", "state", "completed", "cancelled", "card"]);
      const card = parseCardSafe(x.card);
      return {
        id: parseUuid(x.id),
        workOrder: flag(x.workOrder),
        number: str(x.number, 60),
        state: str(x.state, 200),
        completed: flag(x.completed),
        cancelled: x.cancelled === undefined ? false : flag(x.cancelled),
        ...(card ? { card } : {}),
      };
    });
    const errors = entries(data.errors ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "number", "message"]);
      return { id: parseUuid(x.id), number: str(x.number, 60), message: str(x.message, 600, true) };
    });
    return { ...base, updated, errors };
  }
  if (operation === "lookup" || operation === "states") {
    const items = entries(data.items, 200).map(entry => {
      const x = objectFields(entry, ["id", "name", "vat", "current", "completed", "completionVariant", "article", "contractId", "contract", "orderKind", "stock", "responsibleId", "responsibleName", "isLegal", "phone", "mechanic", "mechanicPhone"]);
      const completionVariant = x.completionVariant === undefined ? undefined : str(x.completionVariant, 20);
      if (completionVariant && completionVariant !== "success" && completionVariant !== "cancelled") fail();
      return { id: parseUuid(x.id), name: str(x.name, 500, true), ...(x.vat === undefined ? {} : { vat: flag(x.vat) }),
        ...(x.current === undefined ? {} : { current: flag(x.current) }),
        ...(x.completed === undefined ? {} : { completed: flag(x.completed) }),
        ...(completionVariant === undefined ? {} : { completionVariant }),
        ...(x.article === undefined ? {} : { article: str(x.article) }),
        ...(x.contractId === undefined ? {} : { contractId: optId(x.contractId), contract: str(x.contract, 300) }),
        ...(x.orderKind === undefined ? {} : { orderKind: str(x.orderKind, 30) }),
        ...(x.stock === undefined ? {} : { stock: num(x.stock, -1e9) }),
        ...(x.responsibleId === undefined ? {} : { responsibleId: optId(x.responsibleId) }),
        ...(x.responsibleName === undefined ? {} : { responsibleName: str(x.responsibleName, 200) }),
        ...(x.isLegal === undefined ? {} : { isLegal: flag(x.isLegal) }),
        ...(x.phone === undefined ? {} : { phone: str(x.phone, 100) }),
        ...(x.mechanic === undefined ? {} : { mechanic: str(x.mechanic, 200) }),
        ...(x.mechanicPhone === undefined ? {} : { mechanicPhone: str(x.mechanicPhone, 100) }) };
    });
    return { ...base, items, ...(operation === "states" ? { documentId: parseUuid(data.documentId), version: str(data.version, 100, true) } : {}) };
  }
  if (operation === "list") {
    const defs = data.defaults === undefined ? undefined : (() => {
      const d = objectFields(data.defaults, ["warehouseId", "warehouse", "organizationId", "organization", "vatRates"]);
      return {
        warehouseId: optId(d.warehouseId),
        warehouse: str(d.warehouse, 300),
        organizationId: optId(d.organizationId),
        organization: str(d.organization, 300),
        ...(d.vatRates === undefined ? {} : { vatRates: parseVatRates(d.vatRates) }),
      };
    })();
    return { ...base, hasMore: flag(data.hasMore), ...(defs ? { defaults: defs } : {}), items: entries(data.items, 50).map(entry => {
      const x = objectFields(entry, ["id","date","number","incomingNumber","party","warehouse","organization","total","posted","deletionMark","pricesSet","needsPrices","operationKind","operationName"]);
      return { id: parseUuid(x.id), date: date(x.date, true), number: str(x.number), incomingNumber: str(x.incomingNumber),
        party: str(x.party, 500), warehouse: str(x.warehouse), organization: str(x.organization), total: num(x.total,-1e12),
        posted: flag(x.posted), deletionMark: x.deletionMark === undefined ? false : flag(x.deletionMark),
        pricesSet: x.pricesSet === undefined ? true : flag(x.pricesSet),
        ...(x.needsPrices === undefined ? {} : { needsPrices: flag(x.needsPrices) }),
        ...(x.operationKind === undefined ? {} : { operationKind: str(x.operationKind, 30) }),
        ...(x.operationName === undefined ? {} : { operationName: str(x.operationName, 120) }) };
    }) };
  }
  const documentId = operation === "returnPrepare" ? optId(data.documentId ?? "") : parseUuid(data.documentId);
  if (operation === "create") return { ...base, documentId };
  if (operation === "setState") {
    let card: RepairCard | undefined;
    if (data.card !== undefined && data.card !== null) {
      try { card = parseRepairCard(data.card); } catch (e) { if (!(e instanceof RepairValidationError)) throw e; }
    }
    return {
      ...base,
      documentId,
      state: str(data.state),
      completed: flag(data.completed),
      cancelled: data.cancelled === undefined ? false : flag(data.cancelled),
      ...(card ? { card } : {}),
    };
  }
  if (operation !== "get" && operation !== "save" && operation !== "returnPrepare") fail();
  const doc = objectFields(data.document, [...receiptFields, "number", "posted", "operationName", "operationKind",
    "baseOrderId", "baseOrderTitle", "baseOrderKind",
    "party", "contract", "organization",
    "warehouse", "supplierOrder", "customerOrder", "total", "vat", "vatIncluded", "vatRates", "editable",
    "pricesSet", "needsPrices", "priceDocId", "priceDocNumber", "priceDocDate", "priceDocPosted", "batterySerials", "files"]);
  const rows = entries(doc.rows, 1000).map(entry => {
    const x = objectFields(entry, [
      "name","article","line","productId","service","quantity","price","discount","sum","total","tax","rate",
      "vatRateId","vatRateName","vatCalc","stockOrig","stockRepl","stockDetails","hadStockBefore",
      "buyer","buyerOrderId","buyerOrderKind","buyerOrderNumber","buyerOrderDate",
    ]);
    const stockOrig = x.stockOrig === undefined ? undefined : num(x.stockOrig, 0, 1e12);
    const stockRepl = x.stockRepl === undefined ? undefined : num(x.stockRepl, 0, 1e12);
    const stockTotal = (stockOrig ?? 0) + (stockRepl ?? 0);
    const stockDetails = x.stockDetails === undefined ? undefined : parseStockDetails(x.stockDetails, stockTotal, () => fail("Некорректная расшифровка остатка строки."));
    return {
      name: str(x.name,500), article: str(x.article), line: num(x.line, operation === "returnPrepare" ? 0 : 1), productId: optId(x.productId),
      service: flag(x.service), quantity: num(x.quantity,-1e9), price: num(x.price,-1e12), discount: num(x.discount,-1e6),
      ...(x.sum === undefined ? {} : { sum: num(x.sum,-1e12) }),
      total: num(x.total,-1e12), tax: num(x.tax,-1e12), rate: num(x.rate),
      ...(x.vatRateId === undefined ? {} : { vatRateId: optId(x.vatRateId) }),
      ...(x.vatRateName === undefined ? {} : { vatRateName: str(x.vatRateName, 60) }),
      ...(x.vatCalc === undefined ? {} : { vatCalc: flag(x.vatCalc) }),
      ...(stockOrig === undefined ? {} : { stockOrig }),
      ...(stockRepl === undefined ? {} : { stockRepl }),
      ...(stockDetails === undefined ? {} : { stockDetails }),
      ...(x.hadStockBefore === undefined ? {} : { hadStockBefore: flag(x.hadStockBefore) }),
      buyer: str(x.buyer,500),
      ...(x.buyerOrderId === undefined ? {} : { buyerOrderId: optId(x.buyerOrderId) }),
      ...(x.buyerOrderKind === undefined ? {} : { buyerOrderKind: str(x.buyerOrderKind, 30) }),
      ...(x.buyerOrderNumber === undefined ? {} : { buyerOrderNumber: str(x.buyerOrderNumber, 60) }),
      ...(x.buyerOrderDate === undefined || x.buyerOrderDate === "" ? {} : { buyerOrderDate: date(x.buyerOrderDate, true) }),
    };
  });
  const vatRates = doc.vatRates === undefined ? undefined : parseVatRates(doc.vatRates);
  const batterySerials = doc.batterySerials === undefined || doc.batterySerials === null
    ? undefined : parseBatteryDocumentContext(doc.batterySerials);
  const files = doc.files === undefined ? undefined : entries(doc.files, 200).map(parseReceiptFileEntry);
  for (const key of ["partyId","contractId","organizationId","warehouseId","supplierOrderId"]) optId(doc[key]);
  if (doc.customerOrderId !== undefined) optId(doc.customerOrderId);
  if (doc.baseOrderId !== undefined) optId(doc.baseOrderId);
  if (doc.priceDocId !== undefined) optId(doc.priceDocId);
  for (const key of ["posted","upd","vat","vatIncluded","editable"]) flag(doc[key]);
  if (doc.pricesSet !== undefined) flag(doc.pricesSet);
  if (doc.needsPrices !== undefined) flag(doc.needsPrices);
  if (doc.priceDocPosted !== undefined) flag(doc.priceDocPosted);
  for (const key of ["number","incomingNumber","incomingDate","comment","operationName","party","contract","organization","warehouse","supplierOrder"]) str(doc[key],5000);
  if (doc.operationKind !== undefined) str(doc.operationKind, 30);
  if (doc.baseOrderTitle !== undefined) str(doc.baseOrderTitle, 500);
  if (doc.baseOrderKind !== undefined) str(doc.baseOrderKind, 30);
  if (doc.customerOrder !== undefined) str(doc.customerOrder, 500);
  if (doc.priceDocNumber !== undefined) str(doc.priceDocNumber, 100);
  if (doc.priceDocDate !== undefined && doc.priceDocDate !== "") date(doc.priceDocDate, true);
  const returnCancelLines = data.returnCancelLines === undefined ? undefined : entries(data.returnCancelLines, 1000).map((entry) => {
    const x = objectFields(entry, ["productId", "name", "article", "price", "quantity"]);
    return {
      productId: parseUuid(x.productId),
      name: str(x.name, 500),
      article: str(x.article, 200),
      price: num(x.price, 0, 1e12),
      quantity: num(x.quantity, 0.001, 1e9),
    };
  });
  return {
    ...base,
    documentId,
    version: str(data.version ?? "", 100, operation !== "returnPrepare"),
    document: { ...doc, date: date(doc.date, true), total: num(doc.total, -1e12), ...(vatRates ? { vatRates } : {}), ...(batterySerials ? { batterySerials } : {}), ...(files ? { files } : {}), rows },
    ...(data.customerOrderUpdated === undefined ? {} : { customerOrderUpdated: flag(data.customerOrderUpdated) }),
    ...(data.customerOrderAddedCount === undefined ? {} : { customerOrderAddedCount: num(data.customerOrderAddedCount, 0, 10000) }),
    ...(returnCancelLines === undefined ? {} : { returnCancelLines }),
    ...(data.baseOrderId === undefined ? {} : { baseOrderId: optId(data.baseOrderId) }),
    ...(data.baseOrderKind === undefined ? {} : { baseOrderKind: str(data.baseOrderKind, 30) }),
  };
}
