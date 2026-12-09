import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";

export type CertificateStatus = "active" | "depleted" | "expired";
export type CertificateDocumentType = "workOrder" | "order" | "receipt";

export interface CertificateItem {
  id: string;
  code: string;
  isPerpetual: boolean;
  expiresAt: string | null;
  totalAmount: number;
  spentAmount: number;
  availableAmount: number;
  status: CertificateStatus;
  contactName: string;
  contactPhone: string;
  comment: string;
  createdAt: string;
  createdBy: string;
  usageCount: number;
  lastUsedAt: string | null;
  canDelete: boolean;
}

export interface CertificateSummary {
  totalCount: number;
  activeCount: number;
  archiveCount: number;
  totalAvailable: number;
  totalSpent: number;
  totalCredited: number;
}

export interface CertificateUsageLine {
  kind: "product" | "work";
  productId?: string;
  name: string;
  article: string;
  quantity: number;
  unit: string;
  amountAfterCert: number;
  amountBeforeCert: number;
  certAmount: number;
}

export interface CertificateUsage {
  documentId: string;
  documentType: CertificateDocumentType;
  documentNumber: string;
  documentDate: string;
  usedAt: string;
  documentTotal: number;
  certAmount: number;
  counterpartyName: string;
  clientName: string;
  clientPhone: string;
  vehicle: string;
  responsibleName: string;
  actorName: string;
  items: CertificateUsageLine[];
}

export interface CertificateBalanceEvent {
  id: string;
  date: string;
  operationType: string;
  delta: number;
  totalAfter: number;
  actor: string;
  source: string;
  comment: string;
}

export type CertificatesRequest =
  | { action: "list"; status?: "all" | "active" | "archive"; q?: string }
  | { action: "details"; id: string }
  | { action: "generateCode"; actionId: string }
  | {
      action: "create";
      actionId: string;
      actorName: string;
      code: string;
      amount: number;
      isPerpetual: boolean;
      expiresAt: string | null;
      contactName: string;
      contactPhone: string;
      comment: string;
    }
  | {
      action: "update";
      actionId: string;
      actorName: string;
      id: string;
      code?: string;
      amount?: number;
      isPerpetual?: boolean;
      expiresAt?: string | null;
      contactName?: string;
      contactPhone?: string;
      comment?: string;
      balanceComment?: string;
    }
  | {
      action: "topUp";
      actionId: string;
      actorName: string;
      id: string;
      amount: number;
      comment: string;
    }
  | {
      action: "delete";
      actionId: string;
      actorName: string;
      id: string;
    };

export type CertificatesResult =
  | { ok: false; error: string }
  | { ok: true; items: CertificateItem[]; summary: CertificateSummary }
  | { ok: true; certificate: CertificateItem; usages: CertificateUsage[]; balanceHistory: CertificateBalanceEvent[] }
  | { ok: true; certificate: CertificateItem }
  | { ok: true; code: string }
  | { ok: true; deletedId: string };

function finiteNumber(value: unknown, field: string, min = -1e15, max = 1e15): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new NomenclatureError(400, "invalid_certificate", `Некорректное числовое поле ${field}.`);
  }
  return Math.round(value * 100) / 100;
}

function cleanString(value: unknown, field: string, maxLength: number, allowEmpty = true): string {
  if (value === null || value === undefined) {
    if (allowEmpty) return "";
    throw new NomenclatureError(400, "invalid_certificate", `Не заполнено поле ${field}.`);
  }
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value)) {
    throw new NomenclatureError(400, "invalid_certificate", `Некорректное текстовое поле ${field}.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new NomenclatureError(400, "invalid_certificate", `Поле ${field} не может быть пустым.`);
  }
  return trimmed;
}

function parseIsoOrEmpty(value: unknown, field: string): string {
  const text = cleanString(value, field, 32, true);
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(text)) {
    throw new NomenclatureError(400, "invalid_certificate", `Некорректная дата в поле ${field}.`);
  }
  return text;
}

function parseNullableDate(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !validCalendarDate(value)) {
    throw new NomenclatureError(400, "invalid_certificate", `Некорректная дата в поле ${field}.`);
  }
  return value;
}

function parseNullableIso(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  return parseIsoOrEmpty(value, field) || null;
}

function parseCertificateItem(value: unknown): CertificateItem {
  const row = objectFields(value, [
    "id", "code", "isPerpetual", "expiresAt", "totalAmount", "spentAmount", "availableAmount",
    "status", "contactName", "contactPhone", "comment", "createdAt", "createdBy",
    "usageCount", "lastUsedAt", "canDelete",
  ]);
  const status = row.status;
  if (status !== "active" && status !== "depleted" && status !== "expired") {
    throw new NomenclatureError(400, "invalid_certificate", "Некорректный статус сертификата.");
  }
  if (typeof row.isPerpetual !== "boolean" || typeof row.canDelete !== "boolean") {
    throw new NomenclatureError(400, "invalid_certificate", "Некорректные флаги сертификата.");
  }
  return {
    id: parseUuid(row.id),
    code: cleanString(row.code, "code", 50, false),
    isPerpetual: row.isPerpetual,
    expiresAt: parseNullableDate(row.expiresAt, "expiresAt"),
    totalAmount: finiteNumber(row.totalAmount, "totalAmount", 0, 1e12),
    spentAmount: finiteNumber(row.spentAmount, "spentAmount", 0, 1e12),
    availableAmount: finiteNumber(row.availableAmount, "availableAmount", 0, 1e12),
    status,
    contactName: cleanString(row.contactName, "contactName", 150, true),
    contactPhone: cleanString(row.contactPhone, "contactPhone", 50, true),
    comment: cleanString(row.comment, "comment", 500, true),
    createdAt: parseIsoOrEmpty(row.createdAt, "createdAt"),
    createdBy: cleanString(row.createdBy, "createdBy", 150, true),
    usageCount: finiteNumber(row.usageCount, "usageCount", 0, 1e9),
    lastUsedAt: parseNullableIso(row.lastUsedAt, "lastUsedAt"),
    canDelete: row.canDelete,
  };
}

export function parseCreateCertificateInput(body: unknown): Omit<Extract<CertificatesRequest, { action: "create" }>, "action" | "actionId" | "actorName"> {
  const data = objectFields(body, ["code", "amount", "isPerpetual", "expiresAt", "contactName", "contactPhone", "comment"]);
  const code = cleanString(data.code, "code", 50, true);
  const amount = finiteNumber(data.amount, "amount", 0.01, 1e12);
  const isPerpetual = data.isPerpetual === undefined ? true : Boolean(data.isPerpetual);
  if (data.isPerpetual !== undefined && typeof data.isPerpetual !== "boolean") {
    throw new NomenclatureError(400, "invalid_certificate", "Некорректный признак бессрочности.");
  }
  const expiresAt = isPerpetual ? null : parseNullableDate(data.expiresAt, "expiresAt");
  if (!isPerpetual && !expiresAt) {
    throw new NomenclatureError(400, "invalid_certificate", "Укажите дату окончания срока действия или включите «Бессрочный».");
  }
  return {
    code,
    amount,
    isPerpetual,
    expiresAt,
    contactName: cleanString(data.contactName, "contactName", 150, true),
    contactPhone: cleanString(data.contactPhone, "contactPhone", 50, true),
    comment: cleanString(data.comment, "comment", 500, true),
  };
}

export function parseUpdateCertificateInput(body: unknown): Omit<Extract<CertificatesRequest, { action: "update" }>, "action" | "actionId" | "actorName" | "id"> {
  const data = objectFields(body, ["code", "amount", "isPerpetual", "expiresAt", "contactName", "contactPhone", "comment", "balanceComment"]);
  const patch: Omit<Extract<CertificatesRequest, { action: "update" }>, "action" | "actionId" | "actorName" | "id"> = {};
  if (data.code !== undefined) patch.code = cleanString(data.code, "code", 50, false);
  if (data.amount !== undefined) patch.amount = finiteNumber(data.amount, "amount", 0, 1e12);
  if (data.isPerpetual !== undefined) {
    if (typeof data.isPerpetual !== "boolean") {
      throw new NomenclatureError(400, "invalid_certificate", "Некорректный признак бессрочности.");
    }
    patch.isPerpetual = data.isPerpetual;
  }
  if (data.expiresAt !== undefined) patch.expiresAt = parseNullableDate(data.expiresAt, "expiresAt");
  if (patch.isPerpetual === false && !patch.expiresAt) {
    throw new NomenclatureError(400, "invalid_certificate", "Укажите дату окончания срока действия или включите «Бессрочный».");
  }
  if (patch.isPerpetual === true) patch.expiresAt = null;
  if (data.contactName !== undefined) patch.contactName = cleanString(data.contactName, "contactName", 150, true);
  if (data.contactPhone !== undefined) patch.contactPhone = cleanString(data.contactPhone, "contactPhone", 50, true);
  if (data.comment !== undefined) patch.comment = cleanString(data.comment, "comment", 500, true);
  if (data.balanceComment !== undefined) patch.balanceComment = cleanString(data.balanceComment, "balanceComment", 250, true);
  return patch;
}

export function parseTopUpInput(body: unknown): { amount: number; comment: string } {
  const data = objectFields(body, ["amount", "comment"]);
  return {
    amount: finiteNumber(data.amount, "amount", 0.01, 1e12),
    comment: cleanString(data.comment, "comment", 250, true),
  };
}

export function parseCertificatesResult(value: unknown): CertificatesResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NomenclatureError(400, "invalid_certificate", "Некорректный ответ 1С по сертификатам.");
  }
  const raw = value as Record<string, unknown>;
  if (raw.ok === false) {
    const data = objectFields(value, ["ok", "error"]);
    return { ok: false, error: cleanString(data.error, "error", 1000, false) };
  }
  if (raw.ok !== true) {
    throw new NomenclatureError(400, "invalid_certificate", "Отсутствует признак результата операции по сертификатам.");
  }

  if ("items" in raw) {
    const data = objectFields(value, ["ok", "items", "summary"]);
    if (!Array.isArray(data.items) || data.items.length > 20_000) {
      throw new NomenclatureError(400, "invalid_certificate", "Некорректный список сертификатов.");
    }
    const items = data.items.map(parseCertificateItem);
    const summaryRaw = objectFields(data.summary, [
      "totalCount", "activeCount", "archiveCount", "totalAvailable", "totalSpent", "totalCredited",
    ]);
    const summary: CertificateSummary = {
      totalCount: finiteNumber(summaryRaw.totalCount, "totalCount", 0, 1e9),
      activeCount: finiteNumber(summaryRaw.activeCount, "activeCount", 0, 1e9),
      archiveCount: finiteNumber(summaryRaw.archiveCount, "archiveCount", 0, 1e9),
      totalAvailable: finiteNumber(summaryRaw.totalAvailable, "totalAvailable", 0, 1e15),
      totalSpent: finiteNumber(summaryRaw.totalSpent, "totalSpent", 0, 1e15),
      totalCredited: finiteNumber(summaryRaw.totalCredited, "totalCredited", 0, 1e15),
    };
    return { ok: true, items, summary };
  }

  if ("usages" in raw) {
    const data = objectFields(value, ["ok", "certificate", "usages", "balanceHistory"]);
    const certificate = parseCertificateItem(data.certificate);
    if (!Array.isArray(data.usages) || data.usages.length > 10_000) {
      throw new NomenclatureError(400, "invalid_certificate", "Некорректный список использований сертификата.");
    }
    const usages: CertificateUsage[] = data.usages.map((entry) => {
      const row = objectFields(entry, [
        "documentId", "documentType", "documentNumber", "documentDate", "usedAt",
        "documentTotal", "certAmount", "counterpartyName", "clientName", "clientPhone",
        "vehicle", "responsibleName", "actorName", "items",
      ]);
      if (row.documentType !== "workOrder" && row.documentType !== "order" && row.documentType !== "receipt") {
        throw new NomenclatureError(400, "invalid_certificate", "Некорректный тип документа использования.");
      }
      if (!Array.isArray(row.items) || row.items.length > 5_000) {
        throw new NomenclatureError(400, "invalid_certificate", "Некорректный состав документа использования.");
      }
      const items: CertificateUsageLine[] = row.items.map((lineEntry) => {
        const line = objectFields(lineEntry, [
          "kind", "productId", "name", "article", "quantity", "unit", "amountAfterCert", "amountBeforeCert", "certAmount",
        ]);
        if (line.kind !== "product" && line.kind !== "work") {
          throw new NomenclatureError(400, "invalid_certificate", "Некорректный тип позиции использования.");
        }
        const productId = line.productId !== undefined && line.productId !== null && line.productId !== ""
          ? parseUuid(line.productId)
          : undefined;
        return {
          kind: line.kind,
          ...(productId ? { productId } : {}),
          name: cleanString(line.name, "item.name", 500, true),
          article: cleanString(line.article, "item.article", 100, true),
          quantity: finiteNumber(line.quantity, "item.quantity", -1e9, 1e9),
          unit: cleanString(line.unit, "item.unit", 50, true),
          amountAfterCert: finiteNumber(line.amountAfterCert, "item.amountAfterCert", 0, 1e12),
          amountBeforeCert: finiteNumber(line.amountBeforeCert, "item.amountBeforeCert", 0, 1e12),
          certAmount: finiteNumber(line.certAmount, "item.certAmount", 0, 1e12),
        };
      });
      return {
        documentId: parseUuid(row.documentId),
        documentType: row.documentType,
        documentNumber: cleanString(row.documentNumber, "documentNumber", 60, true),
        documentDate: parseIsoOrEmpty(row.documentDate, "documentDate"),
        usedAt: parseIsoOrEmpty(row.usedAt, "usedAt"),
        documentTotal: finiteNumber(row.documentTotal, "documentTotal", 0, 1e12),
        certAmount: finiteNumber(row.certAmount, "certAmount", 0, 1e12),
        counterpartyName: cleanString(row.counterpartyName, "counterpartyName", 300, true),
        clientName: cleanString(row.clientName, "clientName", 300, true),
        clientPhone: cleanString(row.clientPhone, "clientPhone", 60, true),
        vehicle: cleanString(row.vehicle, "vehicle", 300, true),
        responsibleName: cleanString(row.responsibleName, "responsibleName", 200, true),
        actorName: cleanString(row.actorName, "actorName", 200, true),
        items,
      };
    });
    if (!Array.isArray(data.balanceHistory) || data.balanceHistory.length > 5_000) {
      throw new NomenclatureError(400, "invalid_certificate", "Некорректная история баланса сертификата.");
    }
    const balanceHistory: CertificateBalanceEvent[] = data.balanceHistory.map((entry) => {
      const row = objectFields(entry, ["id", "date", "operationType", "delta", "totalAfter", "actor", "source", "comment"]);
      return {
        id: cleanString(row.id, "history.id", 64, false),
        date: parseIsoOrEmpty(row.date, "history.date"),
        operationType: cleanString(row.operationType, "history.operationType", 40, false),
        delta: finiteNumber(row.delta, "history.delta", -1e12, 1e12),
        totalAfter: finiteNumber(row.totalAfter, "history.totalAfter", 0, 1e12),
        actor: cleanString(row.actor, "history.actor", 200, true),
        source: cleanString(row.source, "history.source", 40, true),
        comment: cleanString(row.comment, "history.comment", 300, true),
      };
    });
    return { ok: true, certificate, usages, balanceHistory };
  }

  if ("certificate" in raw) {
    const data = objectFields(value, ["ok", "certificate"]);
    return { ok: true, certificate: parseCertificateItem(data.certificate) };
  }

  if ("code" in raw) {
    const data = objectFields(value, ["ok", "code"]);
    return { ok: true, code: cleanString(data.code, "code", 50, false) };
  }

  if ("deletedId" in raw) {
    const data = objectFields(value, ["ok", "deletedId"]);
    return { ok: true, deletedId: parseUuid(data.deletedId) };
  }

  throw new NomenclatureError(400, "invalid_certificate", "Неизвестный формат ответа 1С по сертификатам.");
}

export function validateCertificatesResponse(expected: CertificatesRequest, actual: CertificatesResult): void {
  if (!actual.ok) return;
  if (expected.action === "list" && !("items" in actual)) {
    throw new NomenclatureError(400, "invalid_certificate", "Ожидался список сертификатов от 1С.");
  }
  if (expected.action === "details" && !("usages" in actual)) {
    throw new NomenclatureError(400, "invalid_certificate", "Ожидалась статистика сертификата от 1С.");
  }
  if (expected.action === "details" && "usages" in actual && actual.certificate.id !== expected.id) {
    throw new NomenclatureError(400, "invalid_certificate", "Ответ 1С относится к другому сертификату.");
  }
  if (expected.action === "generateCode" && !("code" in actual)) {
    throw new NomenclatureError(400, "invalid_certificate", "Ожидался сгенерированный код сертификата от 1С.");
  }
  if ((expected.action === "create" || expected.action === "update" || expected.action === "topUp")
    && (!("certificate" in actual) || "usages" in actual)) {
    throw new NomenclatureError(400, "invalid_certificate", "Ожидалась карточка сохранённого сертификата от 1С.");
  }
  if (expected.action === "delete" && !("deletedId" in actual)) {
    throw new NomenclatureError(400, "invalid_certificate", "Ожидалось подтверждение удаления сертификата от 1С.");
  }
}
