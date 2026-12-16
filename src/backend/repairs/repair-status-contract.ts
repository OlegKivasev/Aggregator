import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { parseRepairCard, RepairValidationError, type RepairCard } from "./repair-card.ts";

export const defaultRepairStatusTargets = ["В работе", "Готов к проверке", "Готов к отправке"] as const;
export const allowedRepairStatusTargets = defaultRepairStatusTargets;
export type AllowedRepairStatusTarget = string;

export interface RepairStatusChangeRequest {
  action: "setStatus";
  actionId: string;
  documentId: string;
  status: string;
  userId: string;
  userName: string;
}

export type RepairStatusChangeResult =
  | { ok: false; error: string }
  | {
    ok: true;
    documentId: string;
    status: string;
    previousStatus: string;
    changed: boolean;
    card?: RepairCard;
  };

function cleanText(value: unknown, field: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new NomenclatureError(400, "invalid_repair_status", `Некорректное поле ${field}.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new NomenclatureError(400, "invalid_repair_status", `Поле ${field} не может быть пустым.`);
  }
  return trimmed;
}

export function parseRepairStatusTarget(value: unknown, allowedTargets?: readonly string[] | null): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NomenclatureError(400, "invalid_repair_status", "Укажите новый статус заказ-наряда.");
  }
  const data = objectFields(value, ["status"]);
  const raw = cleanText(data.status, "status", 200);
  if (allowedTargets === null) {
    return raw;
  }
  const effectiveTargets = allowedTargets ?? defaultRepairStatusTargets;
  const normalized = raw.toLocaleLowerCase("ru-RU");
  const matched = effectiveTargets.find((target) => target.toLocaleLowerCase("ru-RU") === normalized);
  if (!matched) {
    const message = effectiveTargets.length > 0
      ? `Статус «${raw}» не разрешён. Допустимые статусы: ${effectiveTargets.join(", ")}.`
      : "Для вашей должности не выбрано ни одного статуса для установки.";
    throw new NomenclatureError(400, "invalid_repair_status", message);
  }
  return matched;
}

export function parseRepairStatusChangeResult(value: unknown): RepairStatusChangeResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NomenclatureError(400, "invalid_repair_status", "Некорректный ответ 1С при смене статуса заказ-наряда.");
  }
  const record = value as Record<string, unknown>;
  if (record.ok === false) {
    const data = objectFields(record, ["ok", "error"]);
    return { ok: false, error: cleanText(data.error, "error", 500) };
  }
  if (record.ok !== true) {
    throw new NomenclatureError(400, "invalid_repair_status", "Некорректный флаг результата смены статуса заказ-наряда.");
  }
  const data = objectFields(record, ["ok", "documentId", "status", "previousStatus", "changed", "card"]);
  if (typeof data.changed !== "boolean") {
    throw new NomenclatureError(400, "invalid_repair_status", "Некорректный признак изменения статуса заказ-наряда.");
  }
  let card: RepairCard | undefined;
  if (data.card !== undefined && data.card !== null) {
    try {
      card = parseRepairCard(data.card);
    } catch (error) {
      if (error instanceof RepairValidationError) {
        throw new NomenclatureError(400, "invalid_repair_status", `Некорректная карточка заказ-наряда в ответе 1С: ${error.message}`);
      }
      throw error;
    }
  }
  return {
    ok: true,
    documentId: parseUuid(data.documentId),
    status: cleanText(data.status, "status", 200),
    previousStatus: cleanText(data.previousStatus, "previousStatus", 200, true),
    changed: data.changed,
    ...(card ? { card } : {}),
  };
}

export function validateRepairStatusChangeResponse(expected: RepairStatusChangeRequest, actual: RepairStatusChangeResult): void {
  if (!actual.ok) return;
  if (actual.documentId !== expected.documentId) {
    throw new NomenclatureError(400, "invalid_repair_status", "Ответ 1С относится к другому заказ-наряду.");
  }
  if (actual.card && actual.card.documentId !== expected.documentId) {
    throw new NomenclatureError(400, "invalid_repair_status", "Карточка в ответе 1С относится к другому заказ-наряду.");
  }
}
