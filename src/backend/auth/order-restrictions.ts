import type { AuthenticatedUser } from "./user-auth-service.ts";
import {
  DEFAULT_REPAIR_ORDER_RESTRICTIONS,
  type RepairOrderRestrictionsSettings,
} from "./user-position-store.ts";

export interface EmployeeOrderRestrictionsPayload {
  isAdmin: boolean;
  forbidGoodsPriceEdit: boolean;
  allowWorkPriceEdit: boolean;
  allowTemporaryGoodsPriceEdit: boolean;
  allowManualDiscounts: boolean;
  forbidUnpost: boolean;
  forbidDeletionMark: boolean;
  forbidEditCreatedPayments: boolean;
  forbidEditCompletedOrders: boolean;
  lockedStatuses: string[];
  enforce1CStatusFlow: boolean;
  enforceCustomerRestrictions: boolean;
}

export interface ResolvedUserOrderPermissions extends EmployeeOrderRestrictionsPayload {
  canEditOrders: boolean;
  canCreateOrders: boolean;
  canCreatePayments: boolean;
  canEditOrderHeader: boolean;
  maxCashDiscountPercent: number;
  maxCardDiscountPercent: number;
}

export interface PublicOrderPermissions {
  isFullAdmin: boolean;
  canEditOrders: boolean;
  canCreateOrders: boolean;
  canCreatePayments: boolean;
  canEditOrderHeader: boolean;
  forbidGoodsPriceEdit: boolean;
  allowWorkPriceEdit: boolean;
  allowTemporaryGoodsPriceEdit: boolean;
  allowManualDiscounts: boolean;
  forbidUnpost: boolean;
  forbidDeletionMark: boolean;
  forbidEditCreatedPayments: boolean;
  forbidEditCompletedOrders: boolean;
  lockedStatuses: string[];
  enforce1CStatusFlow: boolean;
  enforceCustomerRestrictions: boolean;
  maxCashDiscountPercent: number;
  maxCardDiscountPercent: number;
}

const ADMIN_ONLY_HEADER_KEYS = [
  "number",
  "date",
  "finishedAt",
  "paidAt",
  "organizationId",
  "vat",
  "vatIncluded",
  "certificates",
] as const;

export function isCompletedOrCancelledOrderStatus(status: string | undefined | null): boolean {
  if (typeof status !== "string") return false;
  return /^(?:заверш[её]н|отмен[её]н)/iu.test(status.trim());
}

export function resolveUserOrderPermissions(user?: AuthenticatedUser | null): ResolvedUserOrderPermissions {
  if (!user || user.isAdmin) {
    return {
      isAdmin: true,
      canEditOrders: true,
      canCreateOrders: true,
      canCreatePayments: true,
      canEditOrderHeader: true,
      forbidGoodsPriceEdit: false,
      allowWorkPriceEdit: true,
      allowTemporaryGoodsPriceEdit: true,
      allowManualDiscounts: true,
      forbidUnpost: false,
      forbidDeletionMark: false,
      forbidEditCreatedPayments: false,
      forbidEditCompletedOrders: false,
      lockedStatuses: [],
      enforce1CStatusFlow: false,
      enforceCustomerRestrictions: false,
      maxCashDiscountPercent: 100,
      maxCardDiscountPercent: 100,
    };
  }

  const configured: RepairOrderRestrictionsSettings | undefined = user.repairSettings?.orderRestrictions;
  const readOnly = user.remoteReadOnly === true;
  const canEditOrders = !readOnly && configured?.canEditOrders === true;
  const canCreatePayments = canEditOrders && configured?.canCreatePayments !== false;
  const canEditOrderHeader = canEditOrders && configured?.canEditOrderHeader !== false;

  return {
    isAdmin: false,
    canEditOrders,
    canCreateOrders: canEditOrders,
    canCreatePayments,
    canEditOrderHeader,
    forbidGoodsPriceEdit: configured ? configured.forbidGoodsPriceEdit : DEFAULT_REPAIR_ORDER_RESTRICTIONS.forbidGoodsPriceEdit,
    allowWorkPriceEdit: configured ? configured.allowWorkPriceEdit : DEFAULT_REPAIR_ORDER_RESTRICTIONS.allowWorkPriceEdit,
    allowTemporaryGoodsPriceEdit: configured
      ? configured.allowTemporaryGoodsPriceEdit
      : DEFAULT_REPAIR_ORDER_RESTRICTIONS.allowTemporaryGoodsPriceEdit,
    allowManualDiscounts: configured ? configured.allowManualDiscounts : DEFAULT_REPAIR_ORDER_RESTRICTIONS.allowManualDiscounts,
    forbidUnpost: configured ? configured.forbidUnpost : DEFAULT_REPAIR_ORDER_RESTRICTIONS.forbidUnpost,
    forbidDeletionMark: configured ? configured.forbidDeletionMark : DEFAULT_REPAIR_ORDER_RESTRICTIONS.forbidDeletionMark,
    forbidEditCreatedPayments: configured
      ? configured.forbidEditCreatedPayments
      : DEFAULT_REPAIR_ORDER_RESTRICTIONS.forbidEditCreatedPayments,
    forbidEditCompletedOrders: configured
      ? configured.forbidEditCompletedOrders
      : DEFAULT_REPAIR_ORDER_RESTRICTIONS.forbidEditCompletedOrders,
    lockedStatuses: configured ? [...configured.lockedStatuses] : [],
    enforce1CStatusFlow: configured ? configured.enforce1CStatusFlow : false,
    enforceCustomerRestrictions: configured
      ? configured.enforceCustomerRestrictions
      : DEFAULT_REPAIR_ORDER_RESTRICTIONS.enforceCustomerRestrictions,
    maxCashDiscountPercent: 20,
    maxCardDiscountPercent: 23,
  };
}

export function toPublicOrderPermissions(perms: ResolvedUserOrderPermissions): PublicOrderPermissions {
  return {
    isFullAdmin: perms.isAdmin,
    canEditOrders: perms.canEditOrders,
    canCreateOrders: perms.canCreateOrders,
    canCreatePayments: perms.canCreatePayments,
    canEditOrderHeader: perms.canEditOrderHeader,
    forbidGoodsPriceEdit: perms.forbidGoodsPriceEdit,
    allowWorkPriceEdit: perms.allowWorkPriceEdit,
    allowTemporaryGoodsPriceEdit: perms.allowTemporaryGoodsPriceEdit,
    allowManualDiscounts: perms.allowManualDiscounts,
    forbidUnpost: perms.forbidUnpost,
    forbidDeletionMark: perms.forbidDeletionMark,
    forbidEditCreatedPayments: perms.forbidEditCreatedPayments,
    forbidEditCompletedOrders: perms.forbidEditCompletedOrders,
    lockedStatuses: perms.lockedStatuses,
    enforce1CStatusFlow: perms.enforce1CStatusFlow,
    enforceCustomerRestrictions: perms.enforceCustomerRestrictions,
    maxCashDiscountPercent: perms.maxCashDiscountPercent,
    maxCardDiscountPercent: perms.maxCardDiscountPercent,
  };
}

export function toEmployeeRestrictionsPayload(
  perms: ResolvedUserOrderPermissions,
): EmployeeOrderRestrictionsPayload | undefined {
  if (perms.isAdmin) return undefined;
  return {
    isAdmin: false,
    forbidGoodsPriceEdit: perms.forbidGoodsPriceEdit,
    allowWorkPriceEdit: perms.allowWorkPriceEdit,
    allowTemporaryGoodsPriceEdit: perms.allowTemporaryGoodsPriceEdit,
    allowManualDiscounts: perms.allowManualDiscounts,
    forbidUnpost: perms.forbidUnpost,
    forbidDeletionMark: perms.forbidDeletionMark,
    forbidEditCreatedPayments: perms.forbidEditCreatedPayments,
    forbidEditCompletedOrders: perms.forbidEditCompletedOrders,
    lockedStatuses: perms.lockedStatuses,
    enforce1CStatusFlow: perms.enforce1CStatusFlow,
    enforceCustomerRestrictions: perms.enforceCustomerRestrictions,
  };
}

export interface OrderDocumentLockEvaluation {
  locked: boolean;
  reason?: "completed" | "status";
  lockedStatus?: string;
  message?: string;
}

export function evaluateOrderDocumentLock(
  perms: ResolvedUserOrderPermissions,
  status: string | undefined | null,
  isArchived = false,
): OrderDocumentLockEvaluation {
  if (perms.isAdmin) return { locked: false };
  const cleanStatus = typeof status === "string" ? status.trim() : "";
  const completed = isArchived || isCompletedOrCancelledOrderStatus(cleanStatus);
  if (completed && perms.forbidEditCompletedOrders) {
    return {
      locked: true,
      reason: "completed",
      ...(cleanStatus ? { lockedStatus: cleanStatus } : {}),
      message: "Изменение завершённых и отменённых заказов запрещено настройками должности.",
    };
  }
  if (cleanStatus && perms.lockedStatuses.length > 0) {
    const norm = cleanStatus.toLocaleLowerCase("ru-RU");
    const matched = perms.lockedStatuses.find((item) => item.trim().toLocaleLowerCase("ru-RU") === norm);
    if (matched) {
      return {
        locked: true,
        reason: "status",
        lockedStatus: cleanStatus,
        message: `Изменение заказа в статусе «${cleanStatus}» запрещено настройками должности.`,
      };
    }
  }
  return { locked: false };
}

export function findForbiddenEmployeeHeaderKey(header: Record<string, unknown>): string | null {
  for (const key of ADMIN_ONLY_HEADER_KEYS) {
    if (key in header && header[key] !== undefined) {
      return key;
    }
  }
  return null;
}
