import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";

export type BatterySerialStatus = "in_stock" | "reserved" | "sold" | "written_off";

export interface BatterySerialSlotInput {
  productId: string;
  slot: number;
  serialId?: string;
  serial?: string;
  manufactureDate?: string;
  withoutSerial: boolean;
}

export interface BatteryAvailableSerial {
  id: string;
  serial: string;
  manufactureDate: string;
  manufactureDateText: string;
  manufactureDateShort: string;
  status: BatterySerialStatus;
  isCurrentDoc: boolean;
}

export interface BatteryDocumentModelContext {
  productId: string;
  productName: string;
  article: string;
  physicalStock: number;
  inStockSerials: number;
  reservedSerials: number;
  withoutSerialStock: number;
  withoutSerialAvailable: number;
  availableSerials: BatteryAvailableSerial[];
}

export interface BatteryDocumentSlot {
  productId: string;
  slot: number;
  serialId: string;
  serial: string;
  manufactureDate: string;
  manufactureDateText: string;
  withoutSerial: boolean;
}

export interface BatteryDocumentContext {
  batteryProductIds: string[];
  models: BatteryDocumentModelContext[];
  slots: BatteryDocumentSlot[];
}

export interface BatteryProductSummary {
  isBattery: boolean;
  inStockSerials: number;
  reservedSerials: number;
  withoutSerialStock: number;
  soldSerials: number;
}

export interface BatteryRegistryItem {
  id: string;
  serial: string;
  productId: string;
  productName: string;
  article: string;
  status: BatterySerialStatus;
  statusLabel: string;
  manufactureDate: string;
  manufactureDateText: string;
  receiptDocId: string;
  receiptDocType: string;
  receiptDocLabel: string;
  receiptDate: string;
  supplierId: string;
  supplierName: string;
  reserveDocId: string;
  reserveDocLabel: string;
  saleDocId: string;
  saleDocType: string;
  saleDocLabel: string;
  activeDocId: string;
  activeDocType: string;
  activeDocLabel: string;
  saleDate: string;
  counterpartyId: string;
  counterpartyName: string;
  comment: string;
  author: string;
  createdAt: string;
}

export interface BatteryRegistryModelSummary {
  productId: string;
  productName: string;
  article: string;
  physicalStock: number;
  inStockSerials: number;
  reservedSerials: number;
  withoutSerialStock: number;
  soldSerials: number;
  writtenOffSerials: number;
}

export interface BatteryRegistrySummary {
  inStock: number;
  reserved: number;
  sold: number;
  writtenOff: number;
  withoutSerial: number;
  total: number;
}

export type BatteriesRequest =
  | { action: "list"; status: "all" | BatterySerialStatus; query: string; productId: string }
  | { action: "documentContext"; documentType: string; documentId: string; productIds: string[] }
  | { action: "create"; actionId: string; productId: string; serials: string[]; manufactureDate: string; comment: string; author: string }
  | { action: "update"; actionId: string; id: string; serial: string; manufactureDate: string; comment: string }
  | { action: "setStatus"; actionId: string; id: string; status: "in_stock" | "written_off"; comment: string }
  | { action: "delete"; actionId: string; id: string };

export interface BatteriesResult {
  ok: boolean;
  error?: string;
  items?: BatteryRegistryItem[];
  models?: BatteryRegistryModelSummary[] | BatteryDocumentModelContext[];
  summary?: BatteryRegistrySummary;
  batteryProductIds?: string[];
  slots?: BatteryDocumentSlot[];
  createdIds?: string[];
  count?: number;
}

const VALID_STATUSES = new Set<string>(["in_stock", "reserved", "sold", "written_off"]);

function fail(message = "Некорректные данные серийных номеров аккумуляторов."): never {
  throw new NomenclatureError(400, "invalid_battery_serial", message);
}

function cleanStr(v: unknown, max = 300, required = false): string {
  if (typeof v !== "string" || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(v)) fail();
  const trimmed = v.trim();
  if (required && !trimmed) fail();
  return trimmed;
}

function optUuid(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  return parseUuid(v);
}

function nonNegInt(v: unknown, max = 1_000_000): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) fail();
  return Math.trunc(v);
}

function parseIsoDate(v: unknown, required = false): string {
  const s = cleanStr(v ?? "", 25, required);
  if (!s) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail("Укажите дату производства в формате ГГГГ-ММ-ДД.");
  const d = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== s) fail("Некорректная дата производства.");
  return s;
}

function parseStatus(v: unknown): BatterySerialStatus {
  const s = cleanStr(v, 30, true);
  if (!VALID_STATUSES.has(s)) fail();
  return s as BatterySerialStatus;
}

export function parseBatterySerialSlotsInput(raw: unknown): BatterySerialSlotInput[] {
  if (!Array.isArray(raw) || raw.length > 500) fail("Некорректный список серийных номеров аккумуляторов.");
  const seenSlots = new Set<string>();
  const seenSerialIds = new Set<string>();
  return raw.map((entry, idx) => {
    const x = objectFields(entry, ["productId", "slot", "serialId", "serial", "manufactureDate", "withoutSerial"]);
    const productId = parseUuid(x.productId);
    const slot = x.slot === undefined ? idx + 1 : nonNegInt(x.slot, 10_000);
    if (slot < 1) fail();
    const slotKey = `${productId}:${slot}`;
    if (seenSlots.has(slotKey)) fail("Дублирование слота серийного номера аккумулятора.");
    seenSlots.add(slotKey);
    const withoutSerial = x.withoutSerial === undefined ? false : (typeof x.withoutSerial === "boolean" ? x.withoutSerial : fail());
    const serialId = optUuid(x.serialId);
    if (!withoutSerial && serialId) {
      if (seenSerialIds.has(serialId)) fail("Один и тот же серийный номер аккумулятора выбран дважды.");
      seenSerialIds.add(serialId);
    }
    const serial = x.serial === undefined || x.serial === null ? "" : cleanStr(x.serial, 150);
    const manufactureDate = x.manufactureDate === undefined || x.manufactureDate === null || x.manufactureDate === ""
      ? "" : parseIsoDate(x.manufactureDate, false);
    return {
      productId,
      slot,
      ...(serialId ? { serialId } : {}),
      ...(serial ? { serial } : {}),
      ...(manufactureDate ? { manufactureDate } : {}),
      withoutSerial,
    };
  });
}

export function parseBatteryProductSummary(raw: unknown): BatteryProductSummary {
  const x = objectFields(raw, ["isBattery", "inStockSerials", "reservedSerials", "withoutSerialStock", "soldSerials"]);
  if (typeof x.isBattery !== "boolean") fail();
  return {
    isBattery: x.isBattery,
    inStockSerials: nonNegInt(x.inStockSerials),
    reservedSerials: nonNegInt(x.reservedSerials),
    withoutSerialStock: nonNegInt(x.withoutSerialStock),
    soldSerials: nonNegInt(x.soldSerials),
  };
}

export function parseBatteryDocumentContext(raw: unknown): BatteryDocumentContext {
  const x = objectFields(raw, ["batteryProductIds", "models", "slots"]);
  if (!Array.isArray(x.batteryProductIds) || x.batteryProductIds.length > 500) fail();
  if (!Array.isArray(x.models) || x.models.length > 500) fail();
  if (!Array.isArray(x.slots) || x.slots.length > 1000) fail();
  return {
    batteryProductIds: x.batteryProductIds.map((id) => parseUuid(id)),
    models: x.models.map((entry) => {
      const m = objectFields(entry, [
        "productId", "productName", "article", "physicalStock", "inStockSerials",
        "reservedSerials", "withoutSerialStock", "withoutSerialAvailable", "availableSerials",
      ]);
      if (!Array.isArray(m.availableSerials) || m.availableSerials.length > 2000) fail();
      return {
        productId: parseUuid(m.productId),
        productName: cleanStr(m.productName, 500),
        article: cleanStr(m.article ?? "", 150),
        physicalStock: nonNegInt(m.physicalStock),
        inStockSerials: nonNegInt(m.inStockSerials),
        reservedSerials: nonNegInt(m.reservedSerials),
        withoutSerialStock: nonNegInt(m.withoutSerialStock),
        withoutSerialAvailable: nonNegInt(m.withoutSerialAvailable),
        availableSerials: m.availableSerials.map((s) => {
          const item = objectFields(s, ["id", "serial", "manufactureDate", "manufactureDateText", "manufactureDateShort", "status", "isCurrentDoc"]);
          if (typeof item.isCurrentDoc !== "boolean") fail();
          return {
            id: parseUuid(item.id),
            serial: cleanStr(item.serial, 150, true),
            manufactureDate: cleanStr(item.manufactureDate ?? "", 25),
            manufactureDateText: cleanStr(item.manufactureDateText ?? "", 80),
            manufactureDateShort: cleanStr(item.manufactureDateShort ?? "", 20),
            status: parseStatus(item.status),
            isCurrentDoc: item.isCurrentDoc,
          };
        }),
      };
    }),
    slots: x.slots.map((entry) => {
      const s = objectFields(entry, ["productId", "slot", "serialId", "serial", "manufactureDate", "manufactureDateText", "withoutSerial"]);
      if (typeof s.withoutSerial !== "boolean") fail();
      return {
        productId: parseUuid(s.productId),
        slot: nonNegInt(s.slot, 10_000),
        serialId: optUuid(s.serialId),
        serial: cleanStr(s.serial ?? "", 150),
        manufactureDate: cleanStr(s.manufactureDate ?? "", 25),
        manufactureDateText: cleanStr(s.manufactureDateText ?? "", 80),
        withoutSerial: s.withoutSerial,
      };
    }),
  };
}

export function parseCreateBatterySerialInput(body: unknown) {
  const x = objectFields(body, ["productId", "serial", "serials", "manufactureDate", "comment"]);
  const productId = parseUuid(x.productId);
  const manufactureDate = parseIsoDate(x.manufactureDate, true);
  const comment = cleanStr(x.comment ?? "", 300);
  const serials: string[] = [];
  if (Array.isArray(x.serials)) {
    if (x.serials.length === 0 || x.serials.length > 100) fail("Укажите от 1 до 100 серийных номеров.");
    for (const s of x.serials) serials.push(cleanStr(s, 150, true));
  } else {
    serials.push(cleanStr(x.serial, 150, true));
  }
  return { productId, serials, manufactureDate, comment };
}

export function parseUpdateBatterySerialInput(body: unknown) {
  const x = objectFields(body, ["serial", "manufactureDate", "comment"]);
  return {
    serial: cleanStr(x.serial, 150, true),
    manufactureDate: parseIsoDate(x.manufactureDate, true),
    comment: cleanStr(x.comment ?? "", 300),
  };
}

export function parseSetBatteryStatusInput(body: unknown) {
  const x = objectFields(body, ["status", "comment"]);
  const status = cleanStr(x.status, 30, true);
  if (status !== "in_stock" && status !== "written_off") fail("Недопустимый статус серийного номера.");
  return { status: status as "in_stock" | "written_off", comment: cleanStr(x.comment ?? "", 300) };
}

export function parseDocumentContextInput(body: unknown) {
  const x = objectFields(body, ["documentType", "documentId", "productIds"]);
  const documentType = cleanStr(x.documentType ?? "", 30);
  const documentId = optUuid(x.documentId);
  if (!Array.isArray(x.productIds) || x.productIds.length > 500) fail();
  const productIds = [...new Set(x.productIds.map((id) => parseUuid(id)))];
  return { documentType, documentId, productIds };
}

export function parseBatteriesResult(raw: unknown): BatteriesResult {
  const x = objectFields(raw, [
    "ok", "error", "items", "models", "summary", "batteryProductIds", "slots", "createdIds", "count",
  ]);
  if (typeof x.ok !== "boolean") fail();
  if (!x.ok) {
    return { ok: false, error: cleanStr(x.error ?? "Ошибка обработки серийных номеров аккумуляторов.", 600) };
  }
  if (x.batteryProductIds !== undefined) {
    const ctx = parseBatteryDocumentContext({
      batteryProductIds: x.batteryProductIds,
      models: x.models ?? [],
      slots: x.slots ?? [],
    });
    return { ok: true, ...ctx };
  }
  if (x.items !== undefined) {
    if (!Array.isArray(x.items) || x.items.length > 10_000) fail();
    if (!Array.isArray(x.models) || x.models.length > 2000) fail();
    const s = objectFields(x.summary, ["inStock", "reserved", "sold", "writtenOff", "withoutSerial", "total"]);
    const items: BatteryRegistryItem[] = x.items.map((entry) => {
      const it = objectFields(entry, [
        "id", "serial", "productId", "productName", "article", "status", "statusLabel",
        "manufactureDate", "manufactureDateText",
        "receiptDocId", "receiptDocType", "receiptDocLabel", "receiptDate",
        "supplierId", "supplierName",
        "reserveDocId", "reserveDocLabel",
        "saleDocId", "saleDocType", "saleDocLabel",
        "activeDocId", "activeDocType", "activeDocLabel",
        "saleDate", "counterpartyId", "counterpartyName", "comment", "author", "createdAt",
      ]);
      return {
        id: parseUuid(it.id),
        serial: cleanStr(it.serial, 150, true),
        productId: parseUuid(it.productId),
        productName: cleanStr(it.productName, 500),
        article: cleanStr(it.article ?? "", 150),
        status: parseStatus(it.status),
        statusLabel: cleanStr(it.statusLabel ?? "", 60),
        manufactureDate: cleanStr(it.manufactureDate ?? "", 25),
        manufactureDateText: cleanStr(it.manufactureDateText ?? "", 80),
        receiptDocId: optUuid(it.receiptDocId),
        receiptDocType: cleanStr(it.receiptDocType ?? "", 30),
        receiptDocLabel: cleanStr(it.receiptDocLabel ?? "", 300),
        receiptDate: cleanStr(it.receiptDate ?? "", 30),
        supplierId: optUuid(it.supplierId),
        supplierName: cleanStr(it.supplierName ?? "", 300),
        reserveDocId: optUuid(it.reserveDocId),
        reserveDocLabel: cleanStr(it.reserveDocLabel ?? "", 300),
        saleDocId: optUuid(it.saleDocId),
        saleDocType: cleanStr(it.saleDocType ?? "", 30),
        saleDocLabel: cleanStr(it.saleDocLabel ?? "", 300),
        activeDocId: optUuid(it.activeDocId),
        activeDocType: cleanStr(it.activeDocType ?? "", 30),
        activeDocLabel: cleanStr(it.activeDocLabel ?? "", 300),
        saleDate: cleanStr(it.saleDate ?? "", 30),
        counterpartyId: optUuid(it.counterpartyId),
        counterpartyName: cleanStr(it.counterpartyName ?? "", 300),
        comment: cleanStr(it.comment ?? "", 300),
        author: cleanStr(it.author ?? "", 150),
        createdAt: cleanStr(it.createdAt ?? "", 30),
      };
    });
    const models: BatteryRegistryModelSummary[] = x.models.map((entry) => {
      const m = objectFields(entry, [
        "productId", "productName", "article", "physicalStock",
        "inStockSerials", "reservedSerials", "withoutSerialStock", "soldSerials", "writtenOffSerials",
      ]);
      return {
        productId: parseUuid(m.productId),
        productName: cleanStr(m.productName, 500),
        article: cleanStr(m.article ?? "", 150),
        physicalStock: nonNegInt(m.physicalStock),
        inStockSerials: nonNegInt(m.inStockSerials),
        reservedSerials: nonNegInt(m.reservedSerials),
        withoutSerialStock: nonNegInt(m.withoutSerialStock),
        soldSerials: nonNegInt(m.soldSerials),
        writtenOffSerials: nonNegInt(m.writtenOffSerials),
      };
    });
    return {
      ok: true,
      items,
      models,
      summary: {
        inStock: nonNegInt(s.inStock),
        reserved: nonNegInt(s.reserved),
        sold: nonNegInt(s.sold),
        writtenOff: nonNegInt(s.writtenOff),
        withoutSerial: nonNegInt(s.withoutSerial),
        total: nonNegInt(s.total),
      },
    };
  }
  return {
    ok: true,
    ...(Array.isArray(x.createdIds) ? { createdIds: x.createdIds.map((id) => parseUuid(id)) } : {}),
    ...(x.count === undefined ? {} : { count: nonNegInt(x.count) }),
  };
}

export function validateBatteriesResponse(expected: BatteriesRequest, actual: BatteriesResult): void {
  if (!actual.ok) return;
  if (expected.action === "list" && !Array.isArray(actual.items)) fail("Некорректный ответ списка серийных номеров АКБ.");
  if (expected.action === "documentContext" && !Array.isArray(actual.batteryProductIds)) fail("Некорректный ответ контекста АКБ.");
}
