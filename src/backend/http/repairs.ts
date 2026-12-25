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
  DEFAULT_REPAIR_DRAFT_FIELDS,
  DEFAULT_REPAIR_GOODS_COLUMNS,
  hasHiddenGoodsColumns,
  type RepairDraftFieldSettings,
  type RepairGoodsColumnSettings,
} from "../auth/user-position-store.ts";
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
const canReadCustomers = (user?: AuthenticatedUser) => !user || user.isAdmin || user.permissions.includes("customers");
const canChangeRepairStatus = (user?: AuthenticatedUser) => Boolean(user?.oneCUser && (user.isAdmin || user.canChangeRepairStatus === true));
const resolveAllowedStatusTargets = (user: AuthenticatedUser | undefined): string[] | null => {
  if (!canChangeRepairStatus(user)) return [];
  if (user?.isAdmin) return null;
  const configured = user?.repairSettings?.allowedStatusTargets;
  if (Array.isArray(configured)) return [...configured];
  return [...defaultRepairStatusTargets];
};
const responseStatusTargets = (user: AuthenticatedUser | undefined, repository: SqliteRepairRepository): string[] | undefined => {
  if (!canChangeRepairStatus(user)) return undefined;
  const resolved = resolveAllowedStatusTargets(user);
  if (resolved !== null) return resolved;
  const directory = repository.statuses().filter((status) => !/^(?:заверш[её]н|отмен[её]н)/iu.test(status.trim()));
  return directory.length > 0 ? directory : [...defaultRepairStatusTargets];
};
const canEditPermanentOrders = (user?: AuthenticatedUser) => !user || user.isAdmin;
const canEditOrderDrafts = (user?: AuthenticatedUser) => !user || user.isAdmin || user.canAddOrderDrafts === true;
const canViewRepairsArchive = (user?: AuthenticatedUser) => !user || user.isAdmin || user.repairSettings?.canViewArchive !== false;
const resolveGoodsColumns = (user?: AuthenticatedUser): RepairGoodsColumnSettings => {
  if (!user || user.isAdmin) return DEFAULT_REPAIR_GOODS_COLUMNS;
  return user.repairSettings?.goodsColumns ?? DEFAULT_REPAIR_GOODS_COLUMNS;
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
    && !statusRoute && !openOrdersListRoute && !openOrderDocRoute && !performersRoute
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
    : importCard || workerResults || statusRoute || createWorkRoute || draftsRoute || applyAdminRoute || resolvePricesRoute || scanBarcodeRoute || refreshRoute && !refreshRoute[1] ? "POST" : "GET";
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
  const filterKey = JSON.stringify(statuses);
  // 1C may answer after an administrator has changed this user's position or access.
  const currentOrderUser = () => {
    if (!readCurrentUser) return user;
    const current = readCurrentUser();
    const currentAccess = repairAccess(current ?? undefined);
    if (!current || current.id !== ownerId
      || !current.isAdmin && !current.permissions.includes("repairs")
      || currentAccess.allOpen !== access.allOpen || currentAccess.responsibleFio !== access.responsibleFio
      || JSON.stringify(positionRepairStatuses(current)) !== filterKey) {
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
  try {
    if (headerOptionsRoute) {
      if (!currentRepairsPermissionUser()?.isAdmin) throw new RepairRefreshError(403, "Реквизиты доступны только администратору.");
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit(parseHeaderLookup(headerOptionsRoute[1], url.searchParams), abort.signal);
        if (response.destroyed) return true;
        if (!currentRepairsPermissionUser()?.isAdmin) throw new RepairRefreshError(403, "Недостаточно прав.");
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
        serveJson(response, 200, {
          ...result,
          items: visibleItems,
          ...(result.totalCount !== undefined ? { totalCount: visibleItems.length } : {}),
          canEditPermanent: canEditPermanentOrders(current),
          canEditDrafts: canEditOrderDrafts(current),
          ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
          hasOneCUser: !current || Boolean(current.oneCUser),
          canOpenCustomers: canReadCustomers(current),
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
          serveJson(response, 200, {
            documentType: result.documentType,
            ...(isArchived ? { isArchived: true } : {}),
            ...(scoped ? { ownGoodsScope: scoped.ownGoodsScope } : {}),
            canChangeStatus: canChangeRepairStatus(current) && Boolean(statusTargets?.length),
            ...(statusTargets ? { allowedStatusTargets: statusTargets } : {}),
            statusSource: "oneC",
            canEditHeader: !!current?.isAdmin,
            card: result.card,
            details: projected.details,
            drafts: projected.drafts,
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            canEditPermanent: canEditPermanentOrders(current),
            canEditDrafts: canEditOrderDrafts(current),
            ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
            hasOneCUser: !current || Boolean(current.oneCUser),
            canOpenCustomers: canReadCustomers(current),
            canOpenProductCards: canReadProductCards(current),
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
      if (!canEditPermanentOrders(current)) {
        throw new RepairRefreshError(403, "Создавать новые работы в 1С может только администратор.");
      }
      const body = parseCreateWorkBody(await readJsonBody(request, 16 * 1024));
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
        const result = await nomenclature.loadOrderEdit({
          action: "createWork",
          actionId: randomUUID(),
          name: body.name,
          price: body.price,
          userId: current?.oneCUser?.id ?? null,
          userName: current?.oneCUser?.name ?? current?.fio ?? "Администратор",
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
        const result = await nomenclature.loadOrderEdit({
          action: "saveDrafts",
          actionId: randomUUID(),
          documentId,
          authorName: current?.fio ?? "Сотрудник",
          userId: current?.oneCUser?.id ?? null,
          add: body.add,
          update: body.update,
          remove: body.remove,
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
      if (!canEditPermanentOrders(current)) {
        throw new RepairRefreshError(403, "Подтверждать черновики и проводить позиции в заказ может только администратор.");
      }
      if (current && !current.oneCUser) {
        throw new RepairRefreshError(409, "Для администратора укажите пользователя 1С в настройках.");
      }
      const body = parseAdminApplyBody(await readJsonBody(request, 128 * 1024));
      if (body.header && !currentRepairsPermissionUser()?.isAdmin) throw new RepairRefreshError(403, "Изменять реквизиты может только администратор.");
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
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
          approveDrafts: body.approveDrafts,
          rejectDraftIds: body.rejectDraftIds,
          linkDrafts: body.linkDrafts,
          ...(body.batterySerials ? { batterySerials: body.batterySerials } : {}),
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
          const projected = projectDetailsAndDrafts(result.details, result.drafts, refreshedUser?.repairVisibility);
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
      if (!canEditPermanentOrders(current)) {
        throw new RepairRefreshError(403, "Вставка позиций с пересчётом цен доступна только администратору.");
      }
      const body = parseResolvePricesBody(await readJsonBody(request, 32 * 1024));
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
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
        throw new RepairRefreshError(403, "Добавление товаров сканированием штрихкода доступно только администратору.");
      }
      const body = parseScanBarcodeBody(await readJsonBody(request, 8 * 1024));
      if (response.destroyed) return true;
      const started = performance.now();
      const abort = new AbortController();
      const stop = () => abort.abort();
      response.once("close", stop);
      try {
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
          serveJson(response, 200, {
            barcode: result.barcode,
            items: result.items.map((item) => catalogItemForUser(item, refreshedUser?.repairVisibility)),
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
          const statusTargets = responseStatusTargets(current, repository);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            canChangeStatus: canChangeRepairStatus(current) && Boolean(statusTargets?.length),
            ...(statusTargets ? { allowedStatusTargets: statusTargets } : {}),
            canOpenCustomers: canReadCustomers(current),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (archiveHistoryRoute) {
      const preArchiveHistUser = currentRepairsPermissionUser();
      if (!canViewRepairsArchive(preArchiveHistUser)) {
        throw new RepairRefreshError(403, "Ваша должность не позволяет просматривать архив заказ-нарядов.");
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
        if (result.view !== "document") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить документ.");
        response.setHeader("Server-Timing", `repairs-archive;dur=${(performance.now() - started).toFixed(1)};desc="historyDoc"`);
        if (!result.found) {
          serveJson(response, 404, { message: "Документ не найден в 1С." });
        } else {
          const goodsColumns = resolveGoodsColumns(current);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
            canOpenProductCards: canReadProductCards(current),
          });
        }
      } finally { response.removeListener("close", stop); }
    } else if (refreshHistoryRoute) {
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
        if (result.view !== "document") throw new NomenclatureError(503, "stock_failed", "Не удалось загрузить документ.");
        if (!result.found || !result.document || result.document.customerId !== orderDetails.customerId) {
          serveJson(response, 404, { message: "Документ не найден." });
        } else {
          const goodsColumns = resolveGoodsColumns(current);
          response.setHeader("Server-Timing", `repairs-history;dur=${(performance.now() - started).toFixed(1)};desc="document"`);
          serveJson(response, 200, {
            ...customerDocumentForUser(result, current?.repairVisibility, goodsColumns),
            ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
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
            const refreshOwner = refresh.repairs?.[0]?.responsibleFio;
            const scoped = refresh.details && isGoodsPerformerOnlyView(current, refreshOwner)
              ? filterRepairDetailsForGoodsPerformer(refresh.details, normalizeRepairOwner(current!.fio), refreshOwner ?? "")
              : null;
            serveJson(response, 200, { refresh: refresh.details
              ? { ...refresh, details: repairDetailsForUser(scoped ? scoped.details : refresh.details, current?.repairVisibility, goodsColumns),
                ...(scoped ? { ownGoodsScope: scoped.ownGoodsScope } : {}),
                ...(hasHiddenGoodsColumns(goodsColumns) ? { goodsColumns } : {}),
                canOpenProductCards: canReadProductCards(current),
                canOpenCustomers: canReadCustomers(current),
                ...(current?.isAdmin ? { canEditHeader: true } : {}),
                canEditPermanent: canEditPermanentOrders(current),
                canEditDrafts: canEditOrderDrafts(current),
                ...(resolveDraftFields(current) ? { draftFields: resolveDraftFields(current) } : {}),
                hasOneCUser: !current || Boolean(current.oneCUser),
                ...(canChangeRepairStatus(current) && refreshStatusTargets?.length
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
      const repairs = repository.list(false, access);
      const unverified = repairs.length ? repository.refreshes.unverified(repairs.map((card) => card.documentId)) : [];
      const settings = user?.repairSettings;
      const repairView = settings ? { showStatus: settings.showStatus, showAssignee: settings.showAssignee }
        : statuses !== undefined && !access.allOpen ? { showStatus: false, showAssignee: false } : undefined;
      const listStatusTargets = responseStatusTargets(user, repository);
      serveJson(response, 200, { repairs, ...(unverified.length ? { unverified } : {}), ...(access.allOpen ? { allOpen: true } : {}),
        ...(canChangeRepairStatus(user) && listStatusTargets?.length ? { canChangeStatus: true, allowedStatusTargets: listStatusTargets } : {}),
        ...(canEditPermanentOrders(user) ? { canEditPermanent: true } : {}),
        ...(canEditOrderDrafts(user) ? { canEditDrafts: true, draftFields: resolveDraftFields(user) } : {}),
        ...(!user || user.oneCUser ? { hasOneCUser: true } : {}),
        ...(canReadCustomers(user) ? { canOpenCustomers: true } : {}),
        ...(!canViewRepairsArchive(user) ? { canViewArchive: false } : {}),
        ...(repairView ? { repairView } : {}) });
    }
  } catch (error) {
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
