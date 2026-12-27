export interface GoodsReadiness {
  totalPositions: number;
  availablePositions: number;
}

export type RepairPaymentStatus = "paid" | "payment_required" | "partially_paid";

export interface RepairPaymentOptions {
  cardAmountDue: number;
  cashAmountDue: number | null;
  cashDiscountPercent: number | null;
}

export interface RepairCard {
  documentId: string;
  number: string;
  date: string;
  vehicleName: string;
  status: string;
  responsibleFio?: string;
  goodsPerformers?: string[];
  // Accepted in replies from earlier 1C workers.
  performer?: string;
  unposted?: true;
  counterpartyId?: string;
  counterpartyName?: string;
  contractId?: string;
  contactName?: string;
  contactPhone?: string;
  goodsReadiness?: GoodsReadiness;
  urgentReturnDays?: number;
  paymentStatus?: RepairPaymentStatus;
  amountDue?: number;
  total?: number;
  paidAmount?: number;
  discountPercent?: number;
  paymentOptions?: RepairPaymentOptions;
  draftsCount?: number;
  missingDraftsCount?: number;
}

export class RepairValidationError extends Error {}

const fields = ["documentId", "number", "date", "vehicleName", "status", "responsibleFio", "goodsPerformers", "performer", "unposted", "counterpartyId", "counterpartyName", "contractId", "contactName", "contactPhone", "goodsReadiness", "urgentReturnDays", "paymentStatus", "amountDue", "total", "paidAmount", "discountPercent", "paymentOptions", "draftsCount", "missingDraftsCount"];

export interface RepairAccess {
  responsibleFio?: string;
  allOpen?: boolean;
  statuses?: ReadonlySet<string>;
}

export const isOpenRepair = (status: string) => !/^(?:заверш[её]н(?:\s+успешно)?|отмен[её]н)$/iu.test(status.trim());

export const normalizeRepairOwner = (fio: string) => fio.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");

export function isRepairParticipant(
  responsibleFio: string | undefined,
  goodsPerformers: readonly string[] | undefined,
  expectedOwner: string,
): boolean {
  if (!expectedOwner) return false;
  if (responsibleFio !== undefined && normalizeRepairOwner(responsibleFio) === expectedOwner) return true;
  return Array.isArray(goodsPerformers) && goodsPerformers.some((fio) => normalizeRepairOwner(fio) === expectedOwner);
}

export function canReadRepair(status: string, responsibleFio: string | undefined, access: RepairAccess,
  unposted = false, allowInactive = false, goodsPerformers?: readonly string[]) {
  const openStatuses = access.statuses !== undefined || access.allOpen;
  if (openStatuses && (!isOpenRepair(status) || (access.statuses?.size && !access.statuses.has(status)))) return false;
  if (access.allOpen) return true;
  return !unposted && (openStatuses || allowInactive || status === "В работе") && (access.responsibleFio === undefined
    || isRepairParticipant(responsibleFio, goodsPerformers, access.responsibleFio));
}

export function parseRepairStatuses(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 250) throw new RepairValidationError("Требуется список статусов заказ-нарядов.");
  const statuses = value.map((status: unknown) => cardText({ status }, "status", 200));
  return [...new Set(statuses)].sort();
}

function validAmount(value: unknown, maximum = 9_999_999_999_999.99): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum
    && /^\d+(?:\.\d{1,2})?$/.test(String(value)) && Number.isSafeInteger(Math.round(value * 100));
}

export function parseRepairPaymentOptions(value: unknown): RepairPaymentOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RepairValidationError("paymentOptions: требуется объект расчёта карты и наличных из 1С.");
  }
  const payload = value as Record<string, unknown>;
  const { cardAmountDue, cashAmountDue, cashDiscountPercent } = payload;
  if (Object.keys(payload).length !== 3 || Object.keys(payload).some((key) => !["cardAmountDue", "cashAmountDue", "cashDiscountPercent"].includes(key))
    || !validAmount(cardAmountDue)
    || !(cashAmountDue === null && cashDiscountPercent === null
      || validAmount(cashAmountDue) && validAmount(cashDiscountPercent, 100))) {
    throw new RepairValidationError("paymentOptions: требуются остатки до копеек и скидка от 0 до 100%; для недоступных наличных оба значения null.");
  }
  return { cardAmountDue, cashAmountDue: cashAmountDue as number | null, cashDiscountPercent: cashDiscountPercent as number | null };
}

function cardText(payload: Record<string, unknown>, field: string, limit: number, allowEmpty = false): string {
  const value = payload[field];
  if (typeof value !== "string" || (!allowEmpty && !value.trim()) || value.length > limit || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new RepairValidationError(`${field}: требуется ${allowEmpty ? "строка" : "непустая строка"} длиной до ${limit} символов без управляющих символов.`);
  }
  return value.trim();
}

function parseGoodsReadiness(value: unknown): GoodsReadiness {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RepairValidationError("goodsReadiness: требуется объект totalPositions, availablePositions.");
  }
  const payload = value as Record<string, unknown>;
  const { totalPositions, availablePositions } = payload;
  if (Object.keys(payload).length !== 2 || Object.keys(payload).some((key) => !["totalPositions", "availablePositions"].includes(key))
    || typeof totalPositions !== "number" || !Number.isSafeInteger(totalPositions) || totalPositions < 0 || totalPositions > 100_000
    || typeof availablePositions !== "number" || !Number.isSafeInteger(availablePositions) || availablePositions < 0 || availablePositions > totalPositions) {
    throw new RepairValidationError("goodsReadiness: требуются целые количества позиций от 0 до 100000; availablePositions не больше totalPositions.");
  }
  return { totalPositions, availablePositions };
}

function parseDocumentId(payload: Record<string, unknown>): string {
  const documentId = cardText(payload, "documentId", 36).toLowerCase();
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(documentId)
    || documentId === "00000000-0000-0000-0000-000000000000") {
    throw new RepairValidationError("documentId: требуется непустой UUID документа 1С с дефисами.");
  }
  return documentId;
}

function parseOptionalUuid(payload: Record<string, unknown>, field: string): string | undefined {
  if (payload[field] === undefined) return undefined;
  const value = cardText(payload, field, 36).toLowerCase();
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
    || value === "00000000-0000-0000-0000-000000000000") {
    throw new RepairValidationError(`${field}: требуется непустой UUID 1С с дефисами.`);
  }
  return value;
}

export function parseRepairRemoval(value: unknown): { documentId: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RepairValidationError("Требуется JSON-объект идентификатора ремонта.");
  }
  const payload = value as Record<string, unknown>;
  if (Object.keys(payload).some((key) => key !== "documentId")) {
    throw new RepairValidationError("Допустим только documentId.");
  }
  return { documentId: parseDocumentId(payload) };
}

export function parseRepairCard(value: unknown): RepairCard {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RepairValidationError("Требуется JSON-объект карточки ремонта.");
  }
  const payload = value as Record<string, unknown>;
  if (Object.keys(payload).some((key) => !fields.includes(key))) {
    throw new RepairValidationError(`Допустимы только поля ${fields.join(", ")}.`);
  }
  const { urgentReturnDays, draftsCount, missingDraftsCount } = payload;
  if (urgentReturnDays !== undefined && (typeof urgentReturnDays !== "number" || !Number.isSafeInteger(urgentReturnDays)
    || urgentReturnDays < 0 || urgentReturnDays > 5)) {
    throw new RepairValidationError("urgentReturnDays: требуется целое число от 0 до 5.");
  }
  if (draftsCount !== undefined && (typeof draftsCount !== "number" || !Number.isSafeInteger(draftsCount) || draftsCount < 0 || draftsCount > 10_000)) {
    throw new RepairValidationError("draftsCount: требуется целое число от 0 до 10000.");
  }
  if (missingDraftsCount !== undefined && (typeof missingDraftsCount !== "number" || !Number.isSafeInteger(missingDraftsCount)
    || missingDraftsCount < 0 || missingDraftsCount > (draftsCount ?? 10_000))) {
    throw new RepairValidationError("missingDraftsCount: требуется целое число не больше draftsCount.");
  }
  if (payload.paymentStatus !== undefined && payload.paymentStatus !== "paid" && payload.paymentStatus !== "payment_required" && payload.paymentStatus !== "partially_paid") {
    throw new RepairValidationError("paymentStatus: требуется paid, payment_required или partially_paid.");
  }
  if (payload.amountDue !== undefined) {
    const amount = payload.amountDue;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 9_999_999_999_999.99
      || !/^\d+(?:\.\d{1,2})?$/.test(String(amount)) || !Number.isSafeInteger(Math.round(amount * 100))
      || payload.paymentStatus === undefined || (payload.paymentStatus === "paid" ? amount !== 0 : amount <= 0)) {
      throw new RepairValidationError("amountDue: требуется неотрицательная сумма долга с точностью до копеек, соответствующая paymentStatus.");
    }
  } else if (payload.paymentStatus === "partially_paid") {
    throw new RepairValidationError("amountDue: для частичной оплаты требуется положительный остаток долга.");
  }
  if (payload.total !== undefined && !validAmount(payload.total)) {
    throw new RepairValidationError("total: требуется неотрицательная сумма документа с точностью до копеек.");
  }
  if (payload.paidAmount !== undefined && !validAmount(payload.paidAmount)) {
    throw new RepairValidationError("paidAmount: требуется неотрицательная сумма оплаты с точностью до копеек.");
  }
  if (payload.discountPercent !== undefined && !validAmount(payload.discountPercent, 100)) {
    throw new RepairValidationError("discountPercent: требуется процент скидки от 0 до 100.");
  }
  if (payload.paymentOptions !== undefined && (payload.paymentStatus === undefined || payload.amountDue === undefined)) {
    throw new RepairValidationError("paymentOptions: требуются paymentStatus и amountDue текущего режима оплаты.");
  }
  const counterpartyId = parseOptionalUuid(payload, "counterpartyId");
  const counterpartyName = payload.counterpartyName === undefined ? undefined : cardText(payload, "counterpartyName", 500);
  const contractId = parseOptionalUuid(payload, "contractId");
  const contactName = payload.contactName === undefined ? undefined : cardText(payload, "contactName", 500);
  const contactPhone = payload.contactPhone === undefined ? undefined : cardText(payload, "contactPhone", 200);
  const responsibleFio = payload.responsibleFio === undefined ? undefined : cardText(payload, "responsibleFio", 256);
  let goodsPerformers: string[] | undefined;
  if (payload.goodsPerformers !== undefined) {
    if (!Array.isArray(payload.goodsPerformers) || payload.goodsPerformers.length > 200) {
      throw new RepairValidationError("goodsPerformers: требуется массив имён механиков (до 200 записей).");
    }
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of payload.goodsPerformers) {
      const fio = cardText({ goodsPerformers: entry }, "goodsPerformers", 256);
      const key = normalizeRepairOwner(fio);
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(fio);
      }
    }
    if (list.length > 0) goodsPerformers = list;
  }
  const performer = payload.performer === undefined ? undefined : cardText(payload, "performer", 2000);
  if (payload.unposted !== undefined && payload.unposted !== true) {
    throw new RepairValidationError("unposted: требуется true для непроведённого заказ-наряда.");
  }
  const documentId = parseDocumentId(payload);
  const date = cardText(payload, "date", 19);
  const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(date) ? Date.parse(`${date}Z`) : NaN;
  if (date.startsWith("0000") || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 19) !== date) {
    throw new RepairValidationError("date: требуется реальная дата и время документа в формате YYYY-MM-DDTHH:mm:ss без часового пояса.");
  }
  return {
    documentId,
    number: cardText(payload, "number", 64),
    date,
    vehicleName: cardText(payload, "vehicleName", 500, counterpartyName !== undefined),
    status: cardText(payload, "status", 200),
    ...(responsibleFio !== undefined ? { responsibleFio } : {}),
    ...(goodsPerformers !== undefined ? { goodsPerformers } : {}),
    ...(performer !== undefined ? { performer } : {}),
    ...(payload.unposted === true ? { unposted: true } : {}),
    ...(counterpartyId !== undefined ? { counterpartyId } : {}),
    ...(counterpartyName !== undefined ? { counterpartyName } : {}),
    ...(contractId !== undefined ? { contractId } : {}),
    ...(contactName !== undefined ? { contactName } : {}),
    ...(contactPhone !== undefined ? { contactPhone } : {}),
    ...(payload.goodsReadiness !== undefined ? { goodsReadiness: parseGoodsReadiness(payload.goodsReadiness) } : {}),
    ...(urgentReturnDays !== undefined ? { urgentReturnDays } : {}),
    ...(payload.paymentStatus !== undefined ? { paymentStatus: payload.paymentStatus } : {}),
    ...(typeof payload.amountDue === "number" ? { amountDue: payload.amountDue } : {}),
    ...(typeof payload.total === "number" ? { total: payload.total } : {}),
    ...(typeof payload.paidAmount === "number" ? { paidAmount: payload.paidAmount } : {}),
    ...(typeof payload.discountPercent === "number" ? { discountPercent: payload.discountPercent } : {}),
    ...(payload.paymentOptions !== undefined ? { paymentOptions: parseRepairPaymentOptions(payload.paymentOptions) } : {}),
    ...(typeof draftsCount === "number" && draftsCount > 0 ? { draftsCount } : {}),
    ...(typeof missingDraftsCount === "number" && missingDraftsCount > 0 ? { missingDraftsCount } : {}),
  };
}
