import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isOpenRepair, isRepairParticipant, normalizeRepairOwner, parseRepairCard, parseRepairRemoval, parseRepairStatuses, RepairValidationError } from "../repairs/repair-card.ts";
import { filterRepairDetailsForGoodsPerformer, repairDetailsForUser, repairProductForUser } from "../repairs/repair-details.ts";
import { defaultRepairStatusTargets, parseRepairStatusTarget } from "../repairs/repair-status-contract.ts";
import {
  catalogItemForUser,
  orderDraftForUser,
  parseAdminApplyBody,
  parseHeaderLookup,
  parseCatalogSearchQuery,
  parseCreateWorkBody,
  parseOpenOrdersQuery,
  parseResolvePricesBody,
  parseSaveDraftsBody,
  parseScanBarcodeBody,
  projectDetailsAndDrafts,
} from "../repairs/order-edit-contract.ts";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import {
  ADMIN_REPAIR_HEADER_FIELDS,
  DEFAULT_REPAIR_DRAFT_FIELDS,
  DEFAULT_REPAIR_GOODS_COLUMNS,
  DEFAULT_REPAIR_HEADER_FIELDS,
  hasHiddenGoodsColumns,
  hasHiddenHeaderFields,
  type RepairDraftFieldSettings,
  type RepairGoodsColumnSettings,
  type RepairHeaderFieldSettings,
} from "../auth/user-position-store.ts";
import {
  evaluateOrderDocumentLock,
  findForbiddenEmployeeHeaderKey,
  resolveUserOrderPermissions,
  toEmployeeRestrictionsPayload,
  toPublicOrderPermissions,
} from "../auth/order-restrictions.ts";
import type { SqliteRepairRepository } from "../repairs/sqlite-repair-repository.ts";
import { RepairRefreshError, refreshFailure } from "../repairs/repair-refresh-service.ts";
import { parseIncomingRequest } from "../nomenclature/incoming-contract.ts";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { serveIncoming, serveProductCard } from "./nomenclature.ts";
import { parseProductCardRequest, productCardForRepair } from "../nomenclature/product-card-contract.ts";
import {
  customerDocumentForUser,
  customersHistoryForUser,
  parseArchiveOrdersParams,
  parseLimitParam,
  parseOffsetParam,
  parseSearchQueryParam,
} from "../customers/customers-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const ephemeralGrantSecret = randomBytes(32);
const positionRepairStatuses = (user?: AuthenticatedUser) => user?.repairSettings?.statuses ?? (user?.positionId ? [] : undefined);

const repairAccess = (user?: AuthenticatedUser, statuses = positionRepairStatuses(user)) => ({
  allOpen: user?.isAdmin === true || user?.showAllOpenRepairs === true,
  responsibleFio: user && !user.isAdmin && !user.showAllOpenRepairs ? normalizeRepairOwner(user.fio) : undefined,
  statuses: user?.isAdmin ? undefined : (statuses === undefined ? undefined : new Set(statuses)),
});

const canReadProductCards = (user?: AuthenticatedUser) => !user || user.isAdmin || user.permissions.includes("nomenclature");
const canReadBatterySerials = (user?: AuthenticatedUser) => !user
  || user.isAdmin
  || user.permissions.includes("nomenclature")
  || user.permissions.includes("sales")
  || user.permissions.includes("purchasing")
  || user.repairSettings?.orderRestrictions?.canEditOrders === true;
const canReadCustomers = (user?: AuthenticatedUser) => !user || user.isAdmin || user.permissions.includes("customers");
const canReadCustomerHistory = (user?: AuthenticatedUser) => !user
  || user.isAdmin
  || user.permissions.includes("customers")
  || user.repairSettings?.canViewCustomerHistory === true;
const canChangeRepairStatus = (user?: AuthenticatedUser) => Boolean(
  user?.oneCUser && (user.isAdmin || (user.readOnly !== true && user.canChangeRepairStatus === true)),
);
const resolveAllowedStatusTargets = (user: AuthenticatedUser | undefined): string[] | null => {
  if (!canChangeRepairStatus(user)) return [];
  if (user?.isAdmin) return null;
  const configured = user?.repairSettings?.allowedStatusTargets;
  if (Array.isArray(configured)) return [...configured];
  return [...defaultRepairStatusTargets];
};
const isHeaderStatusAllowedForUser = (user: AuthenticatedUser | undefined, statusName: string): boolean => {
  if (!user || user.isAdmin) return true;
  if (!canChangeRepairStatus(user)) return false;
  const targets = resolveAllowedStatusTargets(user);
  if (targets === null) return true;
  const allowed = new Set(targets.map((s) => s.trim().toLocaleLowerCase("ru-RU")).filter(Boolean));
  const norm = statusName.trim().toLocaleLowerCase("ru-RU");
  if (norm && allowed.has(norm)) return true;
  if (/^заверш[её]н/iu.test(norm)) {
    return allowed.has("завершен") || allowed.has("завершён") || allowed.has("завершен успешно") || allowed.has("завершён успешно");
  }
  if (/^отмен[её]н/iu.test(norm)) {
    return allowed.has("отменен") || allowed.has("отменён") || allowed.has("завершен") || allowed.has("завершён");
  }
  return false;
};
const responseStatusTargets = (user: AuthenticatedUser | undefined, repository: SqliteRepairRepository): string[] | undefined => {
  if (!canChangeRepairStatus(user)) return undefined;
  const resolved = resolveAllowedStatusTargets(user);
  if (resolved !== null) return resolved;
  const directory = repository.statuses().filter((status) => !/^(?:заверш[её]н|отмен[её]н)/iu.test(status.trim()));
  return directory.length > 0 ? directory : [...defaultRepairStatusTargets];
};
const canEditPermanentOrders = (user?: AuthenticatedUser) => resolveUserOrderPermissions(user).canEditOrders;
const canEditOrderDrafts = (user?: AuthenticatedUser) => !user || user.isAdmin || (user.readOnly !== true && user.canAddOrderDrafts === true);
const canViewRepairsArchive = (user?: AuthenticatedUser) => !user || user.isAdmin || user.repairSettings?.canViewArchive !== false;
const resolveGoodsColumns = (user?: AuthenticatedUser): RepairGoodsColumnSettings => {
  if (!user || user.isAdmin) return DEFAULT_REPAIR_GOODS_COLUMNS;
  return user.repairSettings?.goodsColumns ?? DEFAULT_REPAIR_GOODS_COLUMNS;
};
const resolveHeaderFields = (user?: AuthenticatedUser): RepairHeaderFieldSettings => {
  if (!user || user.isAdmin) return ADMIN_REPAIR_HEADER_FIELDS;
  return user.repairSettings?.headerFields ?? DEFAULT_REPAIR_HEADER_FIELDS;
};
const resolveDraftFields = (user?: AuthenticatedUser): RepairDraftFieldSettings | undefined => {
  if (!canEditOrderDrafts(user)) return undefined;
  if (!user || user.isAdmin) {
    return { price: true, quantity: true, total: true, noWriteOff: true, noAccounting: true, performer: true };
  }
  return user.repairSettings?.draftFields ?? DEFAULT_REPAIR_DRAFT_FIELDS;
};
const isRestrictedRepairUser = (user?: AuthenticatedUser) => Boolean(user && !user.isAdmin && !user.showAllOpenRepairs);
const isGoodsPerformerOnlyView = (user: AuthenticatedUser | undefined, responsibleFio: string | undefined): boolean => {
  if (!isRestrictedRepairUser(user)) return false;
  const userOwner = normalizeRepairOwner(user!.fio);
  if (!userOwner) return false;
  return !(responsibleFio && normalizeRepairOwner(responsibleFio) === userOwner);
};
const isOwnedByRepairUser = (
  user: AuthenticatedUser | undefined,
  responsibleFio: string | undefined,
  goodsPerformers?: readonly string[],
) => {
  if (!isRestrictedRepairUser(user)) return true;
  return isRepairParticipant(responsibleFio, goodsPerformers, normalizeRepairOwner(user!.fio));
};

export async function serveRepairs(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  repository: SqliteRepairRepository,
  nomenclature: NomenclatureService,
  secret: string | null,
  reportError: () => void,
  user?: AuthenticatedUser,
  readCurrentUser?: () => AuthenticatedUser | null,
): Promise<boolean> {
  const importCard = url.pathname === "/api/integration/1c/repairs";
  const checkStatus = url.pathname === "/api/integration/1c/repairs/status";
  const saveStatuses = url.pathname === "/api/integration/1c/repairs/statuses";
  const listStatuses = url.pathname === "/api/repairs/statuses";
  const clearProduction = url.pathname === "/api/integration/1c/repairs/production";
  const deleteCard = importCard && request.method === "DELETE";
  const workerRequests = url.pathname === "/api/integration/1c/repairs/refresh/requests";
  const workerResults = url.pathname === "/api/integration/1c/repairs/refresh/results";
  const refreshRoute = /^\/api\/repairs\/refresh(?:\/([a-f0-9-]{36}))?$/.exec(url.pathname);
  const incomingRoute = /^\/api\/repairs\/refresh\/([a-f0-9-]{36})\/incoming$/.exec(url.pathname);
  const productRoute = /^\/api\/repairs\/refresh\/([a-f0-9-]{36})\/products\/([a-f0-9-]{36})$/.exec(url.pathname);
  const refreshHistoryRoute = /^\/api\/repairs\/refresh\/([a-f0-9-]{36})\/history$/.exec(url.pathname);
  const refreshHistoryDocRoute = /^\/api\/repairs\/refresh\/([a-f0-9-]{36})\/history\/documents\/([a-f0-9-]{36})$/.exec(url.pathname);
  const archiveListRoute = url.pathname === "/api/repairs/archive";
  const archiveDocRoute = /^\/api\/repairs\/archive\/([a-f0-9-]{36})$/i.exec(url.pathname);
  const archiveHistoryRoute = /^\/api\/repairs\/archive\/([a-f0-9-]{36})\/history$/i.exec(url.pathname);
  const archiveHistoryDocRoute = /^\/api\/repairs\/archive\/([a-f0-9-]{36})\/history\/documents\/([a-f0-9-]{36})$/i.exec(url.pathname);
  const statusRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/status$/i.exec(url.pathname);
  const statusLockRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/status-lock$/i.exec(url.pathname);
  const openOrdersListRoute = url.pathname === "/api/repairs/open-orders";
  const openOrderDocRoute = /^\/api\/repairs\/open-orders\/([a-f0-9-]{36})$/i.exec(url.pathname);
  const performersRoute = url.pathname === "/api/repairs/performers";
  const catalogSearchRoute = url.pathname === "/api/repairs/catalog-search";
  const createWorkRoute = url.pathname === "/api/repairs/works";
  const draftsRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/drafts$/i.exec(url.pathname);
  const headerOptionsRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/header-options$/i.exec(url.pathname);
  const applyAdminRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/apply$/i.exec(url.pathname);
  const resolvePricesRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/resolve-prices$/i.exec(url.pathname);
  const scanBarcodeRoute = /^\/api\/repairs\/([a-f0-9-]{36})\/scan-barcode$/i.exec(url.pathname);
  const integration = importCard || checkStatus || saveStatuses || clearProduction || workerRequests || workerResults;
  if (!integration && !listStatuses && !refreshRoute && !incomingRoute && !productRoute
    && !refreshHistoryRoute && !refreshHistoryDocRoute
    && !archiveListRoute && !archiveDocRoute && !archiveHistoryRoute && !archiveHistoryDocRoute
    && !statusRoute && !statusLockRoute && !openOrdersListRoute && !openOrderDocRoute && !performersRoute
    && !catalogSearchRoute && !createWorkRoute && !draftsRoute && !headerOptionsRoute && !applyAdminRoute && !resolvePricesRoute && !scanBarcodeRoute
    && url.pathname !== "/api/repairs") return false;
  response.setHeader("Cache-Control", "no-store");
  let resultWaitSeconds = 0;
  if (listStatuses && url.search) {
    serveJson(response, 400, { message: "Параметры URL не поддерживаются." });
    return true;
  }
  const hasOwnQueryValidation = archiveListRoute || Boolean(refreshHistoryRoute) || Boolean(refreshHistoryDocRoute)
    || Boolean(archiveHistoryRoute) || Boolean(archiveHistoryDocRoute)
    || openOrdersListRoute || catalogSearchRoute || headerOptionsRoute;
  if (!integration && !hasOwnQueryValidation) {
    const searchKeys = [...url.searchParams.keys()];
    const supportsWait = Boolean(refreshRoute?.[1]) && request.method === "GET";
    if (searchKeys.some((key) => !(supportsWait && key === "waitSeconds")
      && !(incomingRoute && ["product", "side", "after", "grant"].includes(key))
      && !(productRoute && ["from", "to", "details", "grant"].includes(key)))
      || url.searchParams.getAll("grant").length > 1
      || url.searchParams.getAll("waitSeconds").length > 1
      || url.searchParams.has("waitSeconds") && !/^(?:\d|1\d|20)$/.test(url.searchParams.get("waitSeconds")!)) {
      serveJson(response, 400, { message: "Параметры URL не поддерживаются." });
      return true;
    }
    resultWaitSeconds = Number(url.searchParams.get("waitSeconds") ?? "0");
  }
  const method = saveStatuses ? "PUT" : deleteCard || clearProduction ? "DELETE"
    : importCard || workerResults || statusRoute || statusLockRoute || createWorkRoute || draftsRoute || applyAdminRoute || resolvePricesRoute || scanBarcodeRoute || refreshRoute && !refreshRoute[1] ? "POST" : "GET";
  const methods = refreshRoute?.[1] ? ["GET", "DELETE"] : [method];
  if (!methods.includes(request.method ?? "")) {
    response.setHeader("Allow", importCard ? "POST, DELETE" : methods.join(", "));
    serveJson(response, 405, { message: "Method not allowed" });
    return true;
  }
  if (integration && !workerRequests && url.search) {
    serveJson(response, 400, { message: "Параметры URL не поддерживаются." });
    return true;
  }
  if (integration) {
    if (!secret) {
      serveJson(response, 503, { message: "Интеграция с 1С не настроена." });
      return true;
    }
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token || token.length > 256 || !timingSafeEqual(
      createHash("sha256").update(token).digest(), createHash("sha256").update(secret).digest(),
    )) {
      response.setHeader("WWW-Authenticate", "Bearer");
      serveJson(response, 401, { message: "Неверный секрет интеграции." });
      return true;
    }
    if (!checkStatus && !workerRequests && request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      serveJson(response, 415, { message: "Требуется Content-Type: application/json." });
      return true;
    }
  }
  const statuses = positionRepairStatuses(user);
  const access = repairAccess(user, statuses);
  const ownerId = user?.id ?? "shared";
  const filterKey = JSON.stringify([statuses, user?.repairSettings?.orderRestrictions ?? null, user?.readOnly ?? false]);
  // 1C may answer after an administrator has changed this user's position or access.
  const currentOrderUser = () => {
    if (!readCurrentUser) return user;
    const current = readCurrentUser();
    const currentAccess = repairAccess(current ?? undefined);
    if (!current || current.id !== ownerId
      || !current.isAdmin && !current.permissions.includes("repairs")
      || currentAccess.allOpen !== access.allOpen || currentAccess.responsibleFio !== access.responsibleFio
      || JSON.stringify([positionRepairStatuses(current), current.repairSettings?.orderRestrictions ?? null, current.readOnly ?? false]) !== filterKey) {
      throw new RepairRefreshError(403, "Доступ к заказ-наряду изменился.");
    }
    return current;
  };
  const userForVisibleOrder = (documentId: string) => {
    const current = currentOrderUser();
    if (!repository.readableIds([documentId], access).has(documentId)) {
      throw new RepairRefreshError(404, "Заказ-наряд больше недоступен.");
    }
    return current;
  };
  const requireProductAccess = (current?: AuthenticatedUser) => {
    if (!canReadProductCards(current)) throw new RepairRefreshError(403, "Для карточки товара нужен доступ к разделу «Номенклатура».");
  };
  const grantKey = secret ?? ephemeralGrantSecret;
  const productGrant = (refreshId: string, id: string) => createHmac("sha256", grantKey)
    .update(JSON.stringify(["repair-product", refreshId, ownerId, id])).digest("base64url");
  const hasProductGrant = (refreshId: string, id: string, grant: string | null) =>
    grant !== null && /^[A-Za-z0-9_-]{43}$/.test(grant) &&
    timingSafeEqual(Buffer.from(grant), Buffer.from(productGrant(refreshId, id)));
  const historyDocGrant = (contextId: string, docId: string, docKind: "order" | "receipt") =>
    createHmac("sha256", grantKey).update(JSON.stringify(["repair-history-doc", contextId, ownerId, docId, docKind])).digest("base64url");
  const hasHistoryDocGrant = (contextId: string, docId: string, docKind: "order" | "receipt", grant: string | null) => {
    const expected = historyDocGrant(contextId, docId, docKind);
    return Boolean(grant !== null && /^[A-Za-z0-9_-]{43}$/.test(grant)
      && timingSafeEqual(Buffer.from(grant), Buffer.from(expected)));
  };
  const currentRepairsPermissionUser = () => {
    if (!readCurrentUser) return user;
    const current = readCurrentUser();
    if (!current || current.id !== ownerId || (!current.isAdmin && !current.permissions.includes("repairs"))) {
      throw new RepairRefreshError(403, "Нет доступа к разделу «Заказ-наряды».");
    }
    return current;
  };
  const ensureOrderAccessForMutation = async (
    current: AuthenticatedUser | undefined,
    documentId: string,
    signal: AbortSignal,
    checkEditLock = true,
  ): Promise<void> => {
    if (!current || current.isAdmin) return;
    const orderPerms = resolveUserOrderPermissions(current);
    const cachedStatus = repository.statusOf(documentId);
    if (cachedStatus !== null) {
      if (!repository.readableIds([documentId], repairAccess(current), false).has(documentId)) {
        throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
      }
      if (checkEditLock) {
        const docLock = evaluateOrderDocumentLock(orderPerms, cachedStatus, false);
        if (docLock.locked) {
          throw new RepairRefreshError(403, docLock.message ?? "Редактирование заказа запрещено.");
        }
      }
      return;
    }
    const allowedStatuses = positionRepairStatuses(current);
    const statusSet = allowedStatuses && allowedStatuses.length > 0 ? new Set(allowedStatuses) : undefined;
    const needsLockCheck = checkEditLock && (orderPerms.forbidEditCompletedOrders || orderPerms.lockedStatuses.length > 0);
    if (!isRestrictedRepairUser(current) && !statusSet && canViewRepairsArchive(current) && !needsLockCheck) return;
    const checkOrder = await nomenclature.loadOrderEdit({ action: "getOrder", documentId }, signal);
    if (checkOrder.view !== "getOrder" || !checkOrder.found || !checkOrder.card) {
      throw new RepairRefreshError(404, "Заказ не найден в 1С.");
    }
    const checkOwner = typeof checkOrder.card.responsibleFio === "string" ? checkOrder.card.responsibleFio : undefined;
    const checkPerformers = [
      ...(Array.isArray(checkOrder.card.goodsPerformers) ? checkOrder.card.goodsPerformers.filter((v): v is string => typeof v === "string") : []),
      ...(checkOrder.details?.goods ?? []).map((row) => row.performer).filter((v): v is string => typeof v === "string" && v.length > 0),
    ];
    const checkStatusText = typeof checkOrder.card.status === "string" ? checkOrder.card.status : "";
    const archivedOrder = checkOrder.documentType === "workOrder" && Boolean(checkStatusText) && !isOpenRepair(checkStatusText);
    if (archivedOrder && !canViewRepairsArchive(current)) {
      throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
    }
    if (!isOwnedByRepairUser(current, checkOwner, checkPerformers)
      || (!archivedOrder && statusSet && checkStatusText && !statusSet.has(checkStatusText))) {
      throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
    }
    if (checkEditLock) {
      const docLock = evaluateOrderDocumentLock(orderPerms, checkStatusText, archivedOrder);
      if (docLock.locked) {
        throw new RepairRefreshError(403, docLock.message ?? "Редактирование заказа запрещено.");
      }
    }
  };
  try {
    if (headerOptionsRoute) {
      const current = currentRepairsPermissionUser();
      const orderPerms = resolveUserOrderPermissions(current);
      const lookup = parseHeaderLookup(headerOptionsRoute[1], url.searchParams);
      if (!orderPerms.isAdmin) {
        if (lookup.field === "organizationId" || lookup.field === "certificates" || lookup.field === "applied") {
          throw new RepairRefreshError(403, "Изменение организации и сертификатов доступно только администратору.");
        }
        if (lookup.field === "priceTypeId") {
          if (!orderPerms.canEditOrders || orderPerms.forbidGoodsPriceEdit) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять вид цен товаров.");
          }
        } else if (!orderPerms.canEditOrders || !orderPerms.canEditOrderHeader) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет изменять реквизиты шапки заказ-наряда.");
        }
      }
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        await ensureOrderAccessForMutation(current, lookup.documentId, abort.signal);
        if (response.destroyed) return true;
        const result = await nomenclature.loadOrderEdit(lookup, abort.signal);
        if (response.destroyed) return true;
        const refreshedPerms = resolveUserOrderPermissions(currentRepairsPermissionUser());
        if (!refreshedPerms.isAdmin && !refreshedPerms.canEditOrders) throw new RepairRefreshError(403, "Недостаточно прав.");
        if (result.view !== "headerOptions") throw new RepairRefreshError(503, "Не удалось получить справочник 1С.");
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", stop); }
    } else if (openOrdersListRoute) {
      currentRepairsPermissionUser();
      const job = parseOpenOrdersQuery(url.searchParams);
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit(job, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (result.view !== "openOrders") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить заказы покупателя.");
        const allowedStatuses = positionRepairStatuses(current);
        const statusSet = allowedStatuses && allowedStatuses.length > 0 ? new Set(allowedStatuses) : undefined;
        const visibleItems = isRestrictedRepairUser(current)
          ? result.items.filter((item) => isOwnedByRepairUser(current, item.responsibleFio)
            && (!statusSet || statusSet.has(item.status)))
          : statusSet && current && !current.isAdmin
            ? result.items.filter((item) => statusSet.has(item.status))
            : result.items;
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="list"`);
        const orderPerms = resolveUserOrderPermissions(current);
        const itemsWithLocks = visibleItems.map((item) => {
          const lock = repository.getStatusLock(item.documentId);
          return lock ? { ...item, statusLocked: true, statusLock: { lockedByFio: lock.lockedByFio, lockedAt: lock.lockedAt } } : item;
        });
        serveJson(response, 200, {
          ...result,
          items: itemsWithLocks,
          ...(result.totalCount !== undefined ? { totalCount: itemsWithLocks.length } : {}),
          canEditPermanent: orderPerms.canEditOrders,
          canEditDrafts: canEditOrderDrafts(current),
          orderPermissions: toPublicOrderPermissions(orderPerms),
          ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
          hasOneCUser: !current || Boolean(current.oneCUser),
          canOpenCustomers: canReadCustomers(current),
          canOpenCustomerHistory: canReadCustomerHistory(current),
          canOpenProductCards: canReadProductCards(current),
        });
      } finally { response.removeListener("close", stop); }
    } else if (openOrderDocRoute) {
      const preUser = currentRepairsPermissionUser();
      const documentId = parseUuid(openOrderDocRoute[1]);
      if (preUser && !preUser.isAdmin && repository.hasDocument(documentId)
        && !repository.readableIds([documentId], repairAccess(preUser), false).has(documentId)) {
        throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit({ action: "getOrder", documentId }, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (result.view !== "getOrder") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить заказ покупателя.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="get"`);
        if (!result.found || !result.details || !result.card) {
          serveJson(response, 404, { message: "Заказ не найден в 1С." });
        } else {
          const allowedStatuses = positionRepairStatuses(current);
          const statusSet = allowedStatuses && allowedStatuses.length > 0 ? new Set(allowedStatuses) : undefined;
          const cardOwner = typeof result.card.responsibleFio === "string" ? result.card.responsibleFio : undefined;
          const cardPerformers = [
            ...(Array.isArray(result.card.goodsPerformers) ? result.card.goodsPerformers.filter((v): v is string => typeof v === "string") : []),
            ...(result.details.goods ?? []).map((row) => row.performer).filter((v): v is string => typeof v === "string" && v.length > 0),
          ];
          const cardStatus = typeof result.card.status === "string" ? result.card.status : "";
          const isArchived = result.documentType === "workOrder" && Boolean(cardStatus) && !isOpenRepair(cardStatus);
          if (isArchived && !canViewRepairsArchive(current)) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
          }
          if (!isOwnedByRepairUser(current, cardOwner, cardPerformers)
            || (!isArchived && current && !current.isAdmin && statusSet && cardStatus && !statusSet.has(cardStatus))) {
            throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
          }
          const goodsColumns = resolveGoodsColumns(current);
          const headerFields = resolveHeaderFields(current);
          const goodsOnlyMode = result.documentType === "workOrder" && isGoodsPerformerOnlyView(current, cardOwner);
          const ownerKey = goodsOnlyMode ? normalizeRepairOwner(current!.fio) : "";
          const scoped = goodsOnlyMode
            ? filterRepairDetailsForGoodsPerformer(result.details, ownerKey, cardOwner ?? "")
            : null;
          const scopedDrafts = goodsOnlyMode
            ? (result.drafts ?? []).filter((draft) =>
              Boolean(draft.performerName && normalizeRepairOwner(draft.performerName) === ownerKey)
              || Boolean(draft.authorName && normalizeRepairOwner(draft.authorName) === ownerKey))
            : (result.drafts ?? []);
          const projected = projectDetailsAndDrafts(scoped ? scoped.details : result.details, scopedDrafts, current?.repairVisibility, goodsColumns);
          const statusTargets = responseStatusTargets(current, repository);
          const orderPerms = resolveUserOrderPermissions(current);
          const docLock = evaluateOrderDocumentLock(orderPerms, cardStatus, isArchived);
          const effectiveCanEditPermanent = orderPerms.canEditOrders && !docLock.locked;
          const effectiveCanEditDrafts = canEditOrderDrafts(current) && !docLock.locked;
          const statusLock = repository.getStatusLock(documentId);
          const statusLocked = statusLock !== null;
          const statusBlockedForUser = statusLocked && Boolean(current && !current.isAdmin);
          const effectiveCanChangeStatus = !statusBlockedForUser
            && canChangeRepairStatus(current)
            && Boolean(statusTargets?.length)
            && !(docLock.locked && docLock.reason === "completed");
          const canBatterySerials = canReadBatterySerials(current);
          const safeDetails = {
            ...projected.details,
            ...(!canBatterySerials ? { batterySerials: undefined } : {}),
            ...(headerFields.keySlot === false && !effectiveCanEditPermanent ? { keySlot: undefined } : {}),
          };
          serveJson(response, 200, {
            documentType: result.documentType,
            ...(isArchived ? { isArchived: true } : {}),
            ...(scoped ? { ownGoodsScope: scoped.ownGoodsScope } : {}),
            canChangeStatus: effectiveCanChangeStatus,
            ...(statusTargets ? { allowedStatusTargets: statusTargets } : {}),
            statusSource: "oneC",
            ...(statusLocked ? { statusLocked: true, statusLock: { lockedByFio: statusLock.lockedByFio, lockedAt: statusLock.lockedAt } } : { statusLocked: false }),
            canEditHeader: orderPerms.canEditOrderHeader && effectiveCanEditPermanent,
            card: result.card,
            details: safeDetails,
            drafts: projected.drafts,
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            ...(hasHiddenHeaderFields(headerFields) ? { headerFields } : {}),
            canEditPermanent: effectiveCanEditPermanent,
            canEditDrafts: effectiveCanEditDrafts,
            orderPermissions: toPublicOrderPermissions(orderPerms),
            ...(docLock.locked && docLock.message ? { orderEditLockReason: docLock.message } : {}),
            ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
            hasOneCUser: !current || Boolean(current.oneCUser),
            canOpenCustomers: canReadCustomers(current),
            canOpenCustomerHistory: canReadCustomerHistory(current),
            canOpenProductCards: canReadProductCards(current),
            canViewBatterySerials: canBatterySerials,
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (performersRoute) {
      const current = readCurrentUser ? readCurrentUser() : user;
      if (readCurrentUser && (!current || current.id !== ownerId)) {
        throw new RepairRefreshError(403, "Доступ изменился.");
      }
      const canPurchasing = Boolean(current?.isAdmin || current?.permissions.includes("purchasing"));
      const canRepairsEdit = Boolean(current?.isAdmin || (current?.permissions.includes("repairs") && (canEditOrderDrafts(current) || canEditPermanentOrders(current))));
      if (current && !canPurchasing && !canRepairsEdit) {
        throw new RepairRefreshError(403, "Нет прав на выбор механиков.");
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit({ action: "listPerformers" }, abort.signal);
        if (response.destroyed) return true;
        if (result.view !== "listPerformers") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить список исполнителей.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="performers"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", stop); }
    } else if (catalogSearchRoute) {
      const current = currentRepairsPermissionUser();
      if (!canEditOrderDrafts(current) && !canEditPermanentOrders(current)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет добавлять товары и работы в заказы.");
      }
      const job = parseCatalogSearchQuery(url.searchParams);
      if (job.query.length < 2) {
        serveJson(response, 200, { itemType: job.itemType, items: [] });
        return true;
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit(job, abort.signal);
        if (response.destroyed) return true;
        const refreshedUser = currentRepairsPermissionUser();
        if (result.view !== "searchCatalog") throw new NomenclatureError(503, "stock_failed", "Не удалось выполнить поиск в каталоге 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="catalog"`);
        const refreshedGoodsColumns = resolveGoodsColumns(refreshedUser);
        serveJson(response, 200, {
          itemType: result.itemType,
          items: result.items.map((item) => catalogItemForUser(item, refreshedUser?.repairVisibility, refreshedGoodsColumns)),
        });
      } finally { response.removeListener("close", stop); }
    } else if (createWorkRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const current = currentRepairsPermissionUser();
      const orderPerms = resolveUserOrderPermissions(current);
      if (!orderPerms.canEditOrders) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет создавать новые работы в 1С.");
      }
      if (!orderPerms.allowWorkPriceEdit) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет создавать работы или указывать цену на услуги.");
      }
      const body = parseCreateWorkBody(await readJsonBody(request, 16 * 1024));
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const empRestrictions = toEmployeeRestrictionsPayload(orderPerms);
        const result = await nomenclature.loadOrderEdit({
          action: "createWork",
          actionId: randomUUID(),
          name: body.name,
          price: body.price,
          userId: current?.oneCUser?.id ?? null,
          userName: current?.oneCUser?.name ?? current?.fio ?? "Администратор",
          ...(empRestrictions ? { employeeRestrictions: empRestrictions } : {}),
        }, abort.signal);
        if (response.destroyed) return true;
        if (result.view !== "createWork") throw new NomenclatureError(503, "stock_failed", "Не удалось создать работу в 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="createWork"`);
        if (!result.ok) {
          serveJson(response, result.existing ? 409 : 400, {
            message: result.error,
            ...(result.existing ? { existing: result.existing } : {}),
          });
        } else {
          serveJson(response, 201, { work: result.work });
        }
      } finally { response.removeListener("close", stop); }
    } else if (draftsRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(draftsRoute[1]);
      const current = currentRepairsPermissionUser();
      if (!canEditOrderDrafts(current)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет добавлять черновики в заказы.");
      }
      if (current && !current.isAdmin && repository.hasDocument(documentId)
        && !repository.readableIds([documentId], repairAccess(current), false).has(documentId)) {
        throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
      }
      const body = parseSaveDraftsBody(await readJsonBody(request, 64 * 1024));
      if (current && !current.isAdmin) {
        const allowedFields = resolveDraftFields(current) ?? DEFAULT_REPAIR_DRAFT_FIELDS;
        for (const entry of [...body.add, ...body.update]) {
          if (entry.noWriteOff !== undefined && !allowedFields.noWriteOff) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять флаг «Не списывать» в черновиках.");
          }
          if (entry.noAccounting !== undefined && !allowedFields.noAccounting) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять флаг «Не учитывать» в черновиках.");
          }
          if (entry.performerId && !allowedFields.performer) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет назначать исполнителя в черновиках.");
          }
        }
      }
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        if (current && !current.isAdmin && !repository.hasDocument(documentId) && isRestrictedRepairUser(current)) {
          const checkOrder = await nomenclature.loadOrderEdit({ action: "getOrder", documentId }, abort.signal);
          if (response.destroyed) return true;
          const checkOwner = checkOrder.view === "getOrder" && checkOrder.card && typeof checkOrder.card.responsibleFio === "string"
            ? checkOrder.card.responsibleFio
            : undefined;
          const checkPerformers = checkOrder.view === "getOrder"
            ? [
              ...(Array.isArray(checkOrder.card?.goodsPerformers) ? checkOrder.card.goodsPerformers.filter((v): v is string => typeof v === "string") : []),
              ...(checkOrder.details?.goods ?? []).map((row) => row.performer).filter((v): v is string => typeof v === "string" && v.length > 0),
            ]
            : undefined;
          if (checkOrder.view !== "getOrder" || !checkOrder.found || !checkOrder.card
            || !isOwnedByRepairUser(current, checkOwner, checkPerformers)) {
            throw new RepairRefreshError(403, "Нет доступа к выбранному заказ-наряду.");
          }
        }
        const draftEmpRestrictions = toEmployeeRestrictionsPayload(resolveUserOrderPermissions(current));
        const result = await nomenclature.loadOrderEdit({
          action: "saveDrafts",
          actionId: randomUUID(),
          documentId,
          authorName: current?.fio ?? "Сотрудник",
          userId: current?.oneCUser?.id ?? null,
          add: body.add,
          update: body.update,
          remove: body.remove,
          ...(draftEmpRestrictions ? { employeeRestrictions: draftEmpRestrictions } : {}),
        }, abort.signal);
        if (response.destroyed) return true;
        const refreshedUser = currentRepairsPermissionUser();
        if (result.view !== "saveDrafts") throw new NomenclatureError(503, "stock_failed", "Не удалось сохранить черновики в 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="saveDrafts"`);
        if (!result.ok) {
          serveJson(response, 400, { message: result.error });
        } else {
          if (result.card) {
            if (isOpenRepair(result.card.status)) repository.save(result.card);
            else repository.remove(documentId);
          }
          serveJson(response, 200, {
            documentId: result.documentId,
            drafts: result.drafts.map((draft) => orderDraftForUser(draft, refreshedUser?.repairVisibility)),
            draftsCount: result.draftsCount,
            missingDraftsCount: result.missingDraftsCount,
            ...(result.card ? { card: result.card } : {}),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (applyAdminRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(applyAdminRoute[1]);
      const current = currentRepairsPermissionUser();
      const orderPerms = resolveUserOrderPermissions(current);
      if (!orderPerms.canEditOrders) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет редактировать и проводить заказы.");
      }
      if (current && !current.oneCUser) {
        throw new RepairRefreshError(409, "Для работы с заказами укажите пользователя 1С в настройках.");
      }
      const body = parseAdminApplyBody(await readJsonBody(request, 128 * 1024));
      if (body.header?.status !== undefined && body.header.mileage !== undefined) {
        const cachedStatus = repository.statusOf(documentId) ?? "";
        const nextStatus = String(body.header.status || "").trim();
        const isFromInWork = /^в\s+работе$/iu.test(cachedStatus.trim());
        const isTargetInWork = /^в\s+работе$/iu.test(nextStatus);
        const isTargetCancelled = /^отмен[её]н/iu.test(nextStatus);
        if (repository.isLegalEntity(documentId) && isFromInWork && !isTargetInWork && !isTargetCancelled && body.header.mileage <= 1) {
          throw new RepairRefreshError(
            400,
            "Для заказ-наряда юридического лица укажите корректный пробег (больше 1 км) перед переводом из статуса «В работе».",
          );
        }
      }
      if (!orderPerms.isAdmin) {
        if (body.header) {
          if (!orderPerms.canEditOrderHeader) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять реквизиты шапки заказ-наряда.");
          }
          const forbiddenHeaderKey = findForbiddenEmployeeHeaderKey(body.header as Record<string, unknown>);
          if (forbiddenHeaderKey) {
            throw new RepairRefreshError(403, "Изменение номера, даты, организации, НДС и сертификатов доступно только администратору.");
          }
          if (body.header.status !== undefined) {
            if (repository.isStatusLocked(documentId)) {
              throw new RepairRefreshError(403, "Статус этого заказ-наряда заблокирован администратором.");
            }
            if (!isHeaderStatusAllowedForUser(current, body.header.status)) {
              throw new RepairRefreshError(403, `Ваша должность не позволяет устанавливать статус «${body.header.status}».`);
            }
          }
        }
        for (const item of body.addItems ?? []) {
          if (item.temporaryName && !orderPerms.allowTemporaryGoodsPriceEdit) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет добавлять временные товары.");
          }
          if (!orderPerms.allowManualDiscounts && ((item.discountPercent ?? 0) > 0 || (item.discountAmount ?? 0) > 0)) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет применять ручные скидки.");
          }
          if (item.vatRateId !== undefined) {
            throw new RepairRefreshError(403, "Изменение ставки НДС доступно только администратору.");
          }
        }
        for (const item of body.updateItems ?? []) {
          if (item.itemType === "work" && item.price !== undefined && !orderPerms.allowWorkPriceEdit) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять цену на работы и услуги.");
          }
          if (!orderPerms.allowManualDiscounts && (item.discountPercent !== undefined || item.discountAmount !== undefined)) {
            throw new RepairRefreshError(403, "Ваша должность не позволяет изменять ручные скидки.");
          }
          if (item.vatRateId !== undefined) {
            throw new RepairRefreshError(403, "Изменение ставки НДС доступно только администратору.");
          }
        }
      }
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        await ensureOrderAccessForMutation(current, documentId, abort.signal);
        if (response.destroyed) return true;
        const empRestrictions = toEmployeeRestrictionsPayload(orderPerms);
        const result = await nomenclature.loadOrderEdit({
          action: "applyAdminChanges",
          actionId: randomUUID(),
          documentId,
          userId: current?.oneCUser?.id ?? "00000000-0000-0000-0000-000000000001",
          userName: current?.oneCUser?.name ?? current?.fio ?? "Администратор",
          ...(body.header ? { header: body.header } : {}),
          ...(body.post === undefined ? {} : { post: body.post }),
          addItems: body.addItems,
          updateItems: body.updateItems,
          deleteItems: body.deleteItems,
          ...(body.cancelItems.length ? { cancelItems: body.cancelItems } : {}),
          ...(body.restoreCancelledItems.length ? { restoreCancelledItems: body.restoreCancelledItems } : {}),
          approveDrafts: body.approveDrafts,
          rejectDraftIds: body.rejectDraftIds,
          linkDrafts: body.linkDrafts,
          ...(body.batterySerials ? { batterySerials: body.batterySerials } : {}),
          ...(empRestrictions ? { employeeRestrictions: empRestrictions } : {}),
        }, abort.signal);
        if (response.destroyed) return true;
        const refreshedUser = currentRepairsPermissionUser();
        if (result.view !== "applyAdminChanges") throw new NomenclatureError(503, "stock_failed", "Не удалось сохранить и провести заказ в 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="applyAdmin"`);
        if (!result.ok) {
          serveJson(response, 400, { message: result.error });
        } else {
          if (result.card && !("documentType" in result.card) && typeof result.card.documentId === "string") {
            const repairCard = result.card as Parameters<typeof repository.save>[0];
            if (isOpenRepair(repairCard.status)) repository.save(repairCard);
            else repository.remove(documentId);
          } else if (body.header?.status && !isOpenRepair(body.header.status)) {
            repository.remove(documentId);
          }
          const projected = projectDetailsAndDrafts(result.details, result.drafts, refreshedUser?.repairVisibility, resolveGoodsColumns(refreshedUser));
          serveJson(response, 200, {
            documentId: result.documentId,
            posted: result.posted,
            addedCount: result.addedCount,
            updatedCount: result.updatedCount,
            deletedCount: result.deletedCount,
            approvedCount: result.approvedCount,
            rejectedCount: result.rejectedCount,
            details: projected.details,
            drafts: projected.drafts,
            draftsCount: result.draftsCount,
            missingDraftsCount: result.missingDraftsCount,
            ...(result.card ? { card: result.card } : {}),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (resolvePricesRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(resolvePricesRoute[1]);
      const current = currentRepairsPermissionUser();
      const orderPerms = resolveUserOrderPermissions(current);
      if (!orderPerms.canEditOrders) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет пересчитывать цены в заказе.");
      }
      const body = parseResolvePricesBody(await readJsonBody(request, 32 * 1024));
      if (!orderPerms.isAdmin && body.priceTypeId && orderPerms.forbidGoodsPriceEdit) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет устанавливать цены по выбранному виду цен.");
      }
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        await ensureOrderAccessForMutation(current, documentId, abort.signal);
        if (response.destroyed) return true;
        const result = await nomenclature.loadOrderEdit({
          action: "resolvePrices",
          documentId,
          productIds: body.productIds,
          ...(body.priceTypeId ? { priceTypeId: body.priceTypeId } : {}),
        }, abort.signal);
        if (response.destroyed) return true;
        if (result.view !== "resolvePrices") throw new NomenclatureError(503, "stock_failed", "Не удалось рассчитать актуальные цены в 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="resolve-prices"`);
        if (!result.ok) {
          serveJson(response, 400, { message: result.error });
        } else {
          serveJson(response, 200, { items: result.items });
        }
      } finally { response.removeListener("close", stop); }
    } else if (scanBarcodeRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(scanBarcodeRoute[1]);
      const current = currentRepairsPermissionUser();
      if (!canEditPermanentOrders(current)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет добавлять товары сканированием штрихкода.");
      }
      const body = parseScanBarcodeBody(await readJsonBody(request, 8 * 1024));
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        await ensureOrderAccessForMutation(current, documentId, abort.signal);
        if (response.destroyed) return true;
        const result = await nomenclature.loadOrderEdit({
          action: "scanBarcode",
          documentId,
          barcode: body.barcode,
        }, abort.signal);
        if (response.destroyed) return true;
        const refreshedUser = currentRepairsPermissionUser();
        if (result.view !== "scanBarcode") throw new NomenclatureError(503, "stock_failed", "Не удалось найти товар по штрихкоду в 1С.");
        response.setHeader("Server-Timing", `repairs-orders;dur=${(performance.now() - started).toFixed(1)};desc="scan-barcode"`);
        if (!result.ok) {
          serveJson(response, 400, { message: result.error });
        } else {
          const refreshedGoodsColumns = resolveGoodsColumns(refreshedUser);
          serveJson(response, 200, {
            barcode: result.barcode,
            items: result.items.map((item) => catalogItemForUser(item, refreshedUser?.repairVisibility, refreshedGoodsColumns)),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (archiveListRoute) {
      const preArchiveUser = currentRepairsPermissionUser();
      if (!canViewRepairsArchive(preArchiveUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
      }
      const job = parseArchiveOrdersParams(url.searchParams);
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadCustomers(job, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (!canViewRepairsArchive(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
        }
        if (result.view !== "archiveOrders") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить архив заказов.");
        const visibleArchiveItems = isRestrictedRepairUser(current)
          ? result.items.filter((item) => isOwnedByRepairUser(current, item.responsibleFio, item.goodsPerformers))
          : result.items;
        response.setHeader("Server-Timing", `repairs-archive;dur=${(performance.now() - started).toFixed(1)};desc="list"`);
        serveJson(response, 200, {
          ...result,
          items: visibleArchiveItems,
          totalCount: isRestrictedRepairUser(current) ? visibleArchiveItems.length : result.totalCount,
          canOpenCustomers: canReadCustomers(current),
          canOpenCustomerHistory: canReadCustomerHistory(current),
          canOpenProductCards: canReadProductCards(current),
        });
      } finally { response.removeListener("close", stop); }
    } else if (archiveDocRoute) {
      const preArchiveDocUser = currentRepairsPermissionUser();
      if (!canViewRepairsArchive(preArchiveDocUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
      }
      const documentId = parseUuid(archiveDocRoute[1]);
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadCustomers({
          view: "document",
          documentId,
          documentType: "order",
          requireCompleted: true,
        }, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (!canViewRepairsArchive(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
        }
        if (result.view !== "document") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить документ архива.");
        response.setHeader("Server-Timing", `repairs-archive;dur=${(performance.now() - started).toFixed(1)};desc="document"`);
        if (!result.found || !result.document) {
          serveJson(response, 404, { message: "Завершённый заказ не найден в 1С." });
        } else {
          if (!isOwnedByRepairUser(current, result.document.responsibleFio, result.document.goodsPerformers)) {
            throw new RepairRefreshError(403, "Нет доступа к выбранному заказу из архива.");
          }
          const goodsColumns = resolveGoodsColumns(current);
          const headerFields = resolveHeaderFields(current);
          const statusTargets = responseStatusTargets(current, repository);
          const orderPerms = resolveUserOrderPermissions(current);
          const docLock = evaluateOrderDocumentLock(orderPerms, result.document.status, true);
          const statusLock = repository.getStatusLock(documentId);
          const statusLocked = statusLock !== null;
          const statusBlockedForUser = statusLocked && Boolean(current && !current.isAdmin);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            ...(hasHiddenHeaderFields(headerFields) ? { headerFields } : {}),
            canChangeStatus: !statusBlockedForUser && canChangeRepairStatus(current) && Boolean(statusTargets?.length) && !(docLock.locked && docLock.reason === "completed"),
            ...(statusTargets ? { allowedStatusTargets: statusTargets } : {}),
            ...(statusLocked ? { statusLocked: true, statusLock: { lockedByFio: statusLock.lockedByFio, lockedAt: statusLock.lockedAt } } : { statusLocked: false }),
            orderPermissions: toPublicOrderPermissions(orderPerms),
            ...(docLock.locked && docLock.message ? { orderEditLockReason: docLock.message } : {}),
            canOpenCustomers: canReadCustomers(current),
            canOpenCustomerHistory: canReadCustomerHistory(current),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (archiveHistoryRoute) {
      const preArchiveHistUser = currentRepairsPermissionUser();
      if (!canViewRepairsArchive(preArchiveHistUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
      }
      if (!canReadCustomerHistory(preArchiveHistUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
      }
      const archiveDocumentId = parseUuid(archiveHistoryRoute[1]);
      const allowed = new Set(["scope", "query", "goodsOffset", "worksOffset", "limit"]);
      for (const key of url.searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр истории.");
      }
      const rawScope = url.searchParams.get("scope") ?? "customer";
      if (rawScope !== "customer" && rawScope !== "contract") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректная область истории.");
      }
      const query = parseSearchQueryParam(url.searchParams.get("query"));
      const goodsOffset = parseOffsetParam(url.searchParams.get("goodsOffset"), 10_000);
      const worksOffset = parseOffsetParam(url.searchParams.get("worksOffset"), 10_000);
      const limit = parseLimitParam(url.searchParams.get("limit"), 500, 500);
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const preHistoryUser = currentRepairsPermissionUser();
        if (!canViewRepairsArchive(preHistoryUser)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
        }
        if (isRestrictedRepairUser(preHistoryUser)) {
          const ownerDoc = await nomenclature.loadCustomers({
            view: "document",
            documentId: archiveDocumentId,
            documentType: "order",
            requireCompleted: true,
          }, abort.signal);
          if (response.destroyed) return true;
          if (ownerDoc.view !== "document" || !ownerDoc.found || !ownerDoc.document
            || !isOwnedByRepairUser(preHistoryUser, ownerDoc.document.responsibleFio, ownerDoc.document.goodsPerformers)) {
            throw new RepairRefreshError(403, "Нет доступа к истории выбранного заказа.");
          }
        }
        const result = await nomenclature.loadCustomers({
          view: "history",
          scope: rawScope,
          archiveDocumentId,
          ...(query ? { query } : {}),
          ...(goodsOffset ? { goodsOffset } : {}),
          ...(worksOffset ? { worksOffset } : {}),
          limit,
        }, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (!canViewRepairsArchive(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
        }
        if (!canReadCustomerHistory(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
        }
        if (result.view !== "history") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить историю покупателя.");
        response.setHeader("Server-Timing", `repairs-archive;dur=${(performance.now() - started).toFixed(1)};desc="history"`);
        if (!result.found) {
          serveJson(response, 404, { message: "История по заказу не найдена в 1С." });
        } else {
          const projected = customersHistoryForUser(result, current?.repairVisibility);
          const withGrant = <T extends { documentId: string; documentType: "workOrder" | "order" | "receipt" }>(row: T) => {
            const grant = historyDocGrant(archiveDocumentId, row.documentId, row.documentType === "receipt" ? "receipt" : "order");
            return grant ? { ...row, docProof: grant } : row;
          };
          serveJson(response, 200, {
            ...projected,
            goods: projected.goods.map(withGrant),
            works: projected.works.map(withGrant),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (archiveHistoryDocRoute) {
      const preArchiveHistDocUser = currentRepairsPermissionUser();
      if (!canViewRepairsArchive(preArchiveHistDocUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
      }
      if (!canReadCustomerHistory(preArchiveHistDocUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
      }
      const archiveDocumentId = parseUuid(archiveHistoryDocRoute[1]);
      const targetDocId = parseUuid(archiveHistoryDocRoute[2]);
      const allowed = new Set(["type", "grant"]);
      for (const key of url.searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр документа.");
      }
      const rawType = url.searchParams.get("type") ?? "order";
      if (rawType !== "order" && rawType !== "receipt") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный тип документа.");
      }
      if (!hasHistoryDocGrant(archiveDocumentId, targetDocId, rawType, url.searchParams.get("grant"))) {
        throw new RepairRefreshError(404, "Документ недоступен в истории этого заказа.");
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadCustomers({
          view: "document",
          documentId: targetDocId,
          documentType: rawType,
        }, abort.signal);
        if (response.destroyed) return true;
        const current = currentRepairsPermissionUser();
        if (!canViewRepairsArchive(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
        }
        if (!canReadCustomerHistory(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
        }
        if (result.view !== "document") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить документ.");
        response.setHeader("Server-Timing", `repairs-archive;dur=${(performance.now() - started).toFixed(1)};desc="historyDoc"`);
        if (!result.found) {
          serveJson(response, 404, { message: "Документ не найден в 1С." });
        } else {
          const goodsColumns = resolveGoodsColumns(current);
          const headerFields = resolveHeaderFields(current);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            ...(hasHiddenHeaderFields(headerFields) ? { headerFields } : {}),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (refreshHistoryRoute) {
      const preHistoryUser = currentRepairsPermissionUser();
      if (!canReadCustomerHistory(preHistoryUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
      }
      const refreshId = refreshHistoryRoute[1];
      const refresh = repository.refreshes.get(refreshId, ownerId, access);
      const orderDetails = refresh.details;
      if (!orderDetails?.customerId) {
        throw new RepairRefreshError(404, "Данные покупателя недоступны. Обновите расширение 1С и откройте заказ-наряд заново.");
      }
      const allowed = new Set(["scope", "query", "goodsOffset", "worksOffset", "limit"]);
      for (const key of url.searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр истории.");
      }
      const rawScope = url.searchParams.get("scope") ?? (orderDetails.contractId ? "contract" : "customer");
      if (rawScope !== "customer" && rawScope !== "contract") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректная область истории.");
      }
      const useContract = rawScope === "contract" && Boolean(orderDetails.contractId);
      const query = parseSearchQueryParam(url.searchParams.get("query"));
      const goodsOffset = parseOffsetParam(url.searchParams.get("goodsOffset"), 10_000);
      const worksOffset = parseOffsetParam(url.searchParams.get("worksOffset"), 10_000);
      const limit = parseLimitParam(url.searchParams.get("limit"), 500, 500);
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadCustomers({
          view: "history",
          scope: useContract ? "contract" : "customer",
          customerId: orderDetails.customerId,
          ...(useContract && orderDetails.contractId ? { contractId: orderDetails.contractId } : {}),
          ...(query ? { query } : {}),
          ...(goodsOffset ? { goodsOffset } : {}),
          ...(worksOffset ? { worksOffset } : {}),
          limit,
        }, abort.signal);
        if (response.destroyed) return true;
        const current = userForVisibleOrder(refresh.repairs![0].documentId);
        if (!canReadCustomerHistory(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
        }
        if (result.view !== "history") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить историю покупателя.");
        response.setHeader("Server-Timing", `repairs-history;dur=${(performance.now() - started).toFixed(1)}`);
        if (!result.found) {
          serveJson(response, 404, { message: "История покупателя не найдена в 1С." });
        } else {
          const projected = customersHistoryForUser(result, current?.repairVisibility);
          const withGrant = <T extends { documentId: string; documentType: "workOrder" | "order" | "receipt" }>(row: T) => {
            const grant = historyDocGrant(refreshId, row.documentId, row.documentType === "receipt" ? "receipt" : "order");
            return grant ? { ...row, docProof: grant } : row;
          };
          serveJson(response, 200, {
            ...projected,
            goods: projected.goods.map(withGrant),
            works: projected.works.map(withGrant),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (refreshHistoryDocRoute) {
      const preHistoryDocUser = currentRepairsPermissionUser();
      if (!canReadCustomerHistory(preHistoryDocUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
      }
      const refreshId = refreshHistoryDocRoute[1];
      const targetDocId = parseUuid(refreshHistoryDocRoute[2]);
      const refresh = repository.refreshes.get(refreshId, ownerId, access);
      const orderDetails = refresh.details;
      if (!orderDetails?.customerId) {
        throw new RepairRefreshError(404, "Заказ-наряд недоступен. Откройте заказ-наряд заново.");
      }
      const allowed = new Set(["type", "grant"]);
      for (const key of url.searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр документа.");
      }
      const rawType = url.searchParams.get("type") ?? "order";
      if (rawType !== "order" && rawType !== "receipt") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный тип документа.");
      }
      if (!hasHistoryDocGrant(refreshId, targetDocId, rawType, url.searchParams.get("grant"))) {
        throw new RepairRefreshError(404, "Документ недоступен в истории этого заказ-наряда.");
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadCustomers({
          view: "document",
          documentId: targetDocId,
          documentType: rawType,
        }, abort.signal);
        if (response.destroyed) return true;
        const current = userForVisibleOrder(refresh.repairs![0].documentId);
        if (!canReadCustomerHistory(current)) {
          throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать историю покупателя и его товары.");
        }
        if (result.view !== "document") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить документ.");
        if (!result.found || !result.document || result.document.customerId !== orderDetails.customerId) {
          serveJson(response, 404, { message: "Документ не найден." });
        } else {
          const goodsColumns = resolveGoodsColumns(current);
          const headerFields = resolveHeaderFields(current);
          response.setHeader("Server-Timing", `repairs-history;dur=${(performance.now() - started).toFixed(1)};desc="document"`);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            ...(hasHiddenHeaderFields(headerFields) ? { headerFields } : {}),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (saveStatuses) {
      const payload = await readJsonBody(request, 128 * 1024) as Record<string, unknown> | null;
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).length !== 1 || !("statuses" in payload)) {
        throw new RequestBodyError(400, "Укажите список статусов заказ-нарядов.");
      }
      const statuses = parseRepairStatuses(payload.statuses);
      if (!response.destroyed) {
        repository.saveStatuses(statuses);
        serveJson(response, 200, { accepted: true });
      }
    } else if (listStatuses) {
      serveJson(response, 200, { statuses: repository.statuses() });
    } else if (workerRequests) {
      if ([...url.searchParams.keys()].some((key) => key !== "waitSeconds")
        || url.searchParams.getAll("waitSeconds").length > 1 || !/^(?:\d|1\d|20)$/.test(url.searchParams.get("waitSeconds") ?? "20")) {
        throw new RepairRefreshError(400);
      }
      const release = repository.refreshes.beginPoll();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const deadline = Date.now() + Number(url.searchParams.get("waitSeconds") ?? "20") * 1000;
        while (!abort.signal.aborted) {
          const job = repository.refreshes.claim();
          if (job || Date.now() >= deadline) { serveJson(response, 200, { request: job }); break; }
          await repository.refreshes.wait(abort.signal, Math.min(1000, deadline - Date.now()));
        }
      } finally { release(); response.removeListener("close", stop); }
    } else if (workerResults) {
      const result = repository.refreshes.complete(await readJsonBody(request, 512 * 1024));
      if (!response.destroyed) serveJson(response, 200, result);
    } else if (statusLockRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(statusLockRoute[1]);
      const current = readCurrentUser ? readCurrentUser() : user;
      if (current && !current.isAdmin) {
        throw new RepairRefreshError(403, "Блокировка статуса заказ-наряда доступна только администратору.");
      }
      const rawBody = await readJsonBody(request, 4 * 1024);
      if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody) || typeof (rawBody as Record<string, unknown>).locked !== "boolean") {
        throw new RequestBodyError(400, "Укажите locked: true или false.");
      }
      const locked = (rawBody as { locked: boolean }).locked;
      const savedLock = repository.setStatusLock(documentId, locked, current?.fio ?? "Администратор");
      if (!response.destroyed) {
        serveJson(response, 200, {
          documentId,
          statusLocked: savedLock !== null,
          statusLock: savedLock ? { lockedByFio: savedLock.lockedByFio, lockedAt: savedLock.lockedAt } : null,
        });
      }
    } else if (statusRoute) {
      if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
      }
      const documentId = parseUuid(statusRoute[1]);
      const rawStatusBody = await readJsonBody(request, 8 * 1024);
      if (response.destroyed) return true;
      const current = readCurrentUser ? readCurrentUser() : user;
      if (!current) {
        throw new RepairRefreshError(403, "Для смены статуса заказ-наряда требуется авторизация.");
      }
      if (!current.isAdmin && !current.permissions.includes("repairs")) {
        throw new RepairRefreshError(403, "Недостаточно прав для раздела «Заказ-наряды».");
      }
      if (!current.isAdmin && current.canChangeRepairStatus !== true) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет менять статус заказ-наряда.");
      }
      if (!current.isAdmin && repository.isStatusLocked(documentId)) {
        throw new RepairRefreshError(403, "Статус этого заказ-наряда заблокирован администратором.");
      }
      if (!current.oneCUser) {
        throw new RepairRefreshError(403, "Для смены статуса заказ-наряда пользователю должен быть назначен пользователь 1С.");
      }
      const allowedTargets = resolveAllowedStatusTargets(current);
      const targetStatus = parseRepairStatusTarget(rawStatusBody, allowedTargets);
      const currentAccess = repairAccess(current);
      if (!repository.readableIds([documentId], currentAccess).has(documentId)) {
        throw new RepairRefreshError(404, "Заказ-наряд больше недоступен.");
      }
      if (!repository.isLegalEntity(documentId)) {
        throw new RepairRefreshError(403, "Смена статуса доступна только для заказ-нарядов юридических лиц.");
      }
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.changeRepairStatus({
          action: "setStatus",
          actionId: randomUUID(),
          documentId,
          status: targetStatus,
          userId: current.oneCUser.id,
          userName: current.oneCUser.name,
        }, abort.signal);
        if (response.destroyed) return true;
        response.setHeader("Server-Timing", `repair-status;dur=${(performance.now() - started).toFixed(1)}`);
        if (!result.ok) {
          serveJson(response, 400, { message: result.error });
        } else {
          if (result.card) {
            if (isOpenRepair(result.card.status)) repository.save(result.card);
            else repository.remove(documentId);
          }
          const refreshedUser = readCurrentUser ? readCurrentUser() : current;
          const refreshedAccess = repairAccess(refreshedUser ?? current);
          const stillVisible = repository.readableIds([documentId], refreshedAccess).has(documentId);
          serveJson(response, 200, {
            documentId: result.documentId,
            status: result.status,
            previousStatus: result.previousStatus,
            changed: result.changed,
            removed: !stillVisible,
            ...(stillVisible && result.card ? { repair: result.card } : {}),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (productRoute) {
      requireProductAccess(user);
      if (!secret) throw new RepairRefreshError(503);
      const params = new URLSearchParams(url.searchParams);
      const grant = params.get("grant");
      params.delete("grant");
      const card = parseProductCardRequest(productRoute[2], params);
      const refresh = repository.refreshes.get(productRoute[1], ownerId, access);
      const granted = hasProductGrant(productRoute[1], card.id, grant);
      const visibleGoods = refresh.details
        ? (isGoodsPerformerOnlyView(user, refresh.repairs?.[0]?.responsibleFio)
          ? refresh.details.goods.filter((row) => Boolean(row.performer && normalizeRepairOwner(row.performer) === normalizeRepairOwner(user!.fio)))
          : refresh.details.goods)
        : [];
      if (!refresh.details || !granted && !visibleGoods.some((row) => row.productId === card.id
        || row.stockDetails?.replacements.some((item) => item.id === card.id && item.quantity > 0))) {
        throw new RepairRefreshError(404, "Товар недоступен в этом заказ-наряде.");
      }
      await serveProductCard(response, nomenclature, card, (result) => {
        const current = userForVisibleOrder(refresh.repairs![0].documentId);
        requireProductAccess(current);
        const visibility = current?.repairVisibility;
        const projected = visibility ? productCardForRepair(result, visibility) : result;
        if ((projected.view !== "card" && projected.view !== "preview") || !projected.data) return projected;
        const withGrant = <T extends { id?: string }>(item: T) =>
          item.id ? { ...item, cardProof: productGrant(productRoute[1], item.id) } : item;
        return { ...projected, data: {
          ...projected.data, incomingProof: productGrant(productRoute[1], card.id),
          stockDetails: { ...projected.data.stockDetails, replacements: projected.data.stockDetails.replacements.map(withGrant) },
          replacements: projected.data.replacements.map(withGrant),
        } };
      });
    } else if (incomingRoute) {
      const params = new URLSearchParams(url.searchParams);
      const grant = params.get("grant");
      params.delete("grant");
      const incoming = parseIncomingRequest(params);
      const refresh = repository.refreshes.get(incomingRoute[1], ownerId, access);
      const allowIncomingColumn = resolveGoodsColumns(user).incoming !== false;
      const visibleIncomingGoods = refresh.details
        ? (isGoodsPerformerOnlyView(user, refresh.repairs?.[0]?.responsibleFio)
          ? refresh.details.goods.filter((row) => Boolean(row.performer && normalizeRepairOwner(row.performer) === normalizeRepairOwner(user!.fio)))
          : refresh.details.goods)
        : [];
      const inOrder = allowIncomingColumn && visibleIncomingGoods.some((row) => row.productId === incoming.productId && row[incoming.side] > 0);
      if (!refresh.details || !inOrder && !(canReadProductCards(user) && hasProductGrant(incomingRoute[1], incoming.productId, grant))) {
        throw new RepairRefreshError(404, "Поставки недоступны. Откройте заказ-наряд заново.");
      }
      await serveIncoming(response, nomenclature, incoming, (details) => {
        const current = userForVisibleOrder(refresh.repairs![0].documentId);
        if (!inOrder || resolveGoodsColumns(current).incoming === false) {
          if (!hasProductGrant(incomingRoute[1], incoming.productId, grant)) {
            throw new RepairRefreshError(404, "Поставки недоступны. Откройте заказ-наряд заново.");
          }
          requireProductAccess(current);
        }
        const visibility = current?.repairVisibility;
        const canGrant = Boolean(secret) && canReadProductCards(current);
        return { ...details, orders: details.orders.map((row) => {
          const projected = visibility ? repairProductForUser(row, visibility) : row;
          return canGrant && row.productId !== incoming.productId
            ? { ...projected, cardProof: productGrant(incomingRoute[1], row.productId) } : projected;
        }) };
      });
    } else if (refreshRoute) {
      if (!secret) throw new RepairRefreshError(503);
      const id = refreshRoute[1];
      if (!id) {
        if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") throw new RepairRefreshError(415);
        const payload = await readJsonBody(request, 16 * 1024);
        if (!response.destroyed) {
          currentOrderUser();
          serveJson(response, 202, { refresh: repository.refreshes.create(payload, ownerId, access) });
        }
      } else if (request.method === "DELETE") {
        repository.refreshes.cancel(id, ownerId);
        serveJson(response, 200, { cancelled: true });
      } else {
        const abort = new AbortController();
        const stop = () => abort.abort();
        response.once("close", stop);
        try {
          const refresh = await repository.refreshes.getWhenReady(id, ownerId, access, abort.signal, resultWaitSeconds * 1000);
          if (!response.destroyed) {
            const current = currentOrderUser();
            const refreshStatusTargets = responseStatusTargets(current, repository);
            const goodsColumns = resolveGoodsColumns(current);
            const headerFields = resolveHeaderFields(current);
            const refreshOwner = refresh.repairs?.[0]?.responsibleFio;
            const refreshStatusText = refresh.repairs?.[0]?.status ?? "";
            const orderPerms = resolveUserOrderPermissions(current);
            const docLock = evaluateOrderDocumentLock(orderPerms, refreshStatusText, false);
            const refreshDocId = refresh.repairs?.[0]?.documentId ?? "";
            const refreshStatusLock = refreshDocId ? repository.getStatusLock(refreshDocId) : null;
            const refreshStatusLocked = refreshStatusLock !== null;
            const refreshStatusBlocked = refreshStatusLocked && Boolean(current && !current.isAdmin);
            const effectiveCanEditPermanent = orderPerms.canEditOrders && !docLock.locked;
            const effectiveCanEditDrafts = canEditOrderDrafts(current) && !docLock.locked;
            const effectiveCanChangeStatus = !refreshStatusBlocked
              && canChangeRepairStatus(current)
              && Boolean(refreshStatusTargets?.length)
              && !(docLock.locked && docLock.reason === "completed");
            const scoped = refresh.details && isGoodsPerformerOnlyView(current, refreshOwner)
              ? filterRepairDetailsForGoodsPerformer(refresh.details, normalizeRepairOwner(current!.fio), refreshOwner ?? "")
              : null;
            const canBatterySerials = canReadBatterySerials(current);
            const rawProjectedDetails = refresh.details
              ? repairDetailsForUser(scoped ? scoped.details : refresh.details, current?.repairVisibility, goodsColumns)
              : null;
            const safeRefreshDetails = rawProjectedDetails
              ? {
                ...rawProjectedDetails,
                ...(!canBatterySerials ? { batterySerials: undefined } : {}),
                ...(headerFields.keySlot === false && !effectiveCanEditPermanent ? { keySlot: undefined } : {}),
              }
              : null;
            serveJson(response, 200, { refresh: safeRefreshDetails
              ? { ...refresh, details: safeRefreshDetails,
                ...(scoped ? { ownGoodsScope: scoped.ownGoodsScope } : {}),
                ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
                ...(hasHiddenHeaderFields(headerFields) ? { headerFields } : {}),
                canOpenProductCards: canReadProductCards(current),
                canOpenCustomers: canReadCustomers(current),
                canOpenCustomerHistory: canReadCustomerHistory(current),
                canViewBatterySerials: canBatterySerials,
                ...(current && orderPerms.canEditOrderHeader && effectiveCanEditPermanent ? { canEditHeader: true } : {}),
                canEditPermanent: effectiveCanEditPermanent,
                canEditDrafts: effectiveCanEditDrafts,
                ...(current ? { orderPermissions: toPublicOrderPermissions(orderPerms) } : {}),
                ...(docLock.locked && docLock.message ? { orderEditLockReason: docLock.message } : {}),
                ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
                hasOneCUser: !current || Boolean(current.oneCUser),
                ...(refreshStatusLocked
                  ? { statusLocked: true, statusLock: { lockedByFio: refreshStatusLock.lockedByFio, lockedAt: refreshStatusLock.lockedAt } }
                  : { statusLocked: false }),
                ...(effectiveCanChangeStatus && refreshStatusTargets?.length
                  ? { canChangeStatus: true, allowedStatusTargets: refreshStatusTargets, statusSource: "oneC" }
                  : {}) }
              : refresh });
          }
        } finally { response.removeListener("close", stop); }
      }
    } else if (deleteCard) {
      const identity = parseRepairRemoval(await readJsonBody(request));
      if (!response.destroyed) {
        const deleted = repository.remove(identity.documentId);
        serveJson(response, 200, { ...identity, deleted });
      }
    } else if (importCard) {
      const repair = parseRepairCard(await readJsonBody(request));
      if (!response.destroyed) {
        repository.save(repair);
        serveJson(response, 200, { repair });
      }
    } else if (clearProduction) {
      const payload = await readJsonBody(request);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)
        || Object.keys(payload).length !== 1 || !("confirmProductionCleanup" in payload)
        || (payload as Record<string, unknown>).confirmProductionCleanup !== true) {
        throw new RequestBodyError(400, "Для удаления карточек требуется confirmProductionCleanup: true.");
      }
      if (!response.destroyed) serveJson(response, 200, {
        deleted: repository.clearProductionCards(),
      });
    } else if (checkStatus) {
      serveJson(response, 200, { ready: true, cards: repository.counts() });
    } else {
      const repairs = repository.list(false, access).map((card) => {
        const lock = repository.getStatusLock(card.documentId);
        return lock ? { ...card, statusLocked: true, statusLock: { lockedByFio: lock.lockedByFio, lockedAt: lock.lockedAt } } : card;
      });
      const unverified = repairs.length ? repository.refreshes.unverified(repairs.map((card) => card.documentId)) : [];
      const settings = user?.repairSettings;
      const repairView = settings ? { showStatus: settings.showStatus, showAssignee: settings.showAssignee }
        : statuses !== undefined && !access.allOpen ? { showStatus: false, showAssignee: false } : undefined;
      const listStatusTargets = responseStatusTargets(user, repository);
      const listOrderPerms = resolveUserOrderPermissions(user);
      serveJson(response, 200, { repairs, ...(unverified.length ? { unverified } : {}), ...(access.allOpen ? { allOpen: true } : {}),
        ...(canChangeRepairStatus(user) && listStatusTargets?.length ? { canChangeStatus: true, allowedStatusTargets: listStatusTargets } : {}),
        ...(listOrderPerms.canEditOrders ? { canEditPermanent: true } : {}),
        ...(canEditOrderDrafts(user) ? { canEditDrafts: true, draftFields: resolveDraftFields(user) } : {}),
        ...(user ? { orderPermissions: toPublicOrderPermissions(listOrderPerms) } : {}),
        ...(!user || user.oneCUser ? { hasOneCUser: true } : {}),
        ...(canReadCustomers(user) ? { canOpenCustomers: true } : {}),
        ...(canReadCustomerHistory(user) ? { canOpenCustomerHistory: true } : {}),
        ...(!canViewRepairsArchive(user) ? { canViewArchive: false } : {}),
        ...(repairView ? { repairView } : {}) });
    }
  } catch (error) {
    if (!request.complete) request.resume();
    if (!response.destroyed) {
      if (error instanceof RepairRefreshError || error instanceof NomenclatureError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else if (error instanceof RequestBodyError || error instanceof RepairValidationError) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: refreshRoute || workerResults || workerRequests ? refreshFailure : "Не удалось сохранить или прочитать заказ-наряды." });
      }
    }
  }
  return true;
}
