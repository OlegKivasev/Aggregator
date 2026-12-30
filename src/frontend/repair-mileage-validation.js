export const LEGAL_MILEAGE_ERROR_MESSAGE =
  "Для заказ-наряда юридического лица укажите корректный пробег (больше 1 км) перед переводом из статуса «В работе».";

export function isInWorkStatus(status) {
  return /^в\s+работе$/iu.test(String(status || "").trim());
}

export function isCancelledStatus(status, completionVariant = "") {
  if (String(completionVariant || "").trim().toLowerCase() === "cancelled") return true;
  return /^отмен[её]н/iu.test(String(status || "").trim());
}

export function isLegalWorkOrder({ documentType, card, data } = {}) {
  if (documentType && documentType !== "workOrder") return false;
  return Boolean(card?.counterpartyName || data?.isLegalEntity === true || card?.isLegalEntity === true);
}

export function needsLegalMileageForStatusChange({
  documentType,
  card,
  data,
  currentStatus,
  nextStatus,
  completionVariant = "",
  mileage,
} = {}) {
  if (!isLegalWorkOrder({ documentType, card, data })) return false;
  if (!isInWorkStatus(currentStatus)) return false;
  if (!nextStatus || isInWorkStatus(nextStatus)) return false;
  if (isCancelledStatus(nextStatus, completionVariant)) return false;
  const num = Number(mileage);
  return !Number.isFinite(num) || num <= 1;
}
