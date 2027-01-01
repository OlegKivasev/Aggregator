import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { classifyOperationalError, SupplierAuthError, SupplierIntegrationError, SupplierTimeoutError, type OperationalErrorCategory } from "../errors.ts";
import {
  supplierIds,
  type ArmtekCredentials,
  type AutopiterCredentials,
  type ForumAutoCredentials,
  type MladovCredentials,
  type MotorDetalCredentials,
  type PartKomCredentials,
  type RosskoApiCredentials,
  type SearchStreamEvent,
  type StpartsCredentials,
  type SupplierId,
  type SupplierSessionState,
  type SupplierSessionValidationResult,
  type SupplierSearchQuery,
} from "../types.ts";
import type { ApplicabilityApiKeyState, ApplicabilitySavedArticlesPage, ApplicabilitySavedArticlesQuery, ApplicabilitySearchRequest, ApplicabilitySearchResult, ApplicabilityVehicle } from "../applicability/types.ts";
import { PartsApiKeyError } from "../applicability/partsapi-key-error.ts";
import { parsePartsApiProxyConfig, parsePartsApiProxyImport, PartsApiProxyValidationError, type PartsApiProxyConfig, type PartsApiProxyImportResult, type PartsApiProxyState } from "../applicability/partsapi-proxy-config.ts";
import {
  articleLengthLimit,
  parseApplicabilityApiKeyPayload,
  parseApplicabilitySkuQuery,
  parseApplicabilitySavedArticlesQuery,
  parseApplicabilitySearchPayload,
  parseCredentials,
  parseRosskoApiCredentials,
  parseSessionValidationPayload,
  parseSupplierIds,
  readJsonBody,
  RequestBodyError,
} from "./request-body.ts";
import { securityHeaders, serveJson, writeSseEvent } from "./responses.ts";
import { serveStatic } from "./static-files.ts";
import { createHttpGarageApplication } from "../garage/http-garage-application.ts";
import { GarageConflictError, GarageNotFoundError, GarageOfferExpiredError, GarageValidationError } from "../garage/garage-application-service.ts";
import { getGarageDatabasePath, readRepairIntegrationSecret } from "../config.ts";
import { SqliteRepairRepository } from "../repairs/sqlite-repair-repository.ts";
import { serveDocuments, serveReceiptFileDownload } from "./documents.ts";
import { serveInventory } from "./inventory.ts";
import { serveRepairs } from "./repairs.ts";
import { CartApplicationService, CartError, type RealOrderGateway } from "../purchasing/cart-application-service.ts";
import { SqliteCartRepository } from "../purchasing/sqlite-cart-repository.ts";
import type { OrderHistory, SupplierOrderHistoryQuery } from "../purchasing/order-history-contract.ts";
import { historyDate } from "../purchasing/order-history-values.ts";
import { OrderCancellationService, CancellationInputError } from "../purchasing/order-cancellation-service.ts";
import { SqliteOrderCancellationRepository } from "../purchasing/sqlite-order-cancellation-repository.ts";
import type { OrderHistorySupplier } from "../purchasing/order-cancellation-contract.ts";
import type { OrderNotificationService } from "../notifications/order-notification-service.ts";
import { serveVkNotifications } from "./vk-notifications.ts";
import { serveOrderNotifications } from "./order-notifications.ts";
import { serveRosskoOrderSettings, type RosskoOrderSettingsApplication } from "./rossko-order-settings.ts";
import { resolvePricingAccess, type AuthenticatedUser, type UserAuthService, type UserPermission } from "../auth/user-auth-service.ts";
import { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { serveNomenclature } from "./nomenclature.ts";
import { serveSupplierOrders } from "./supplier-orders.ts";
import { servePersonnel } from "./personnel.ts";
import { SalaryOfficialStore } from "../personnel/salary-official-store.ts";
import { serveMoney } from "./money.ts";
import { serveDailyReports } from "./daily-reports.ts";
import { serveSalesCertificates } from "./sales-certificates.ts";
import { serveBatteries } from "./batteries.ts";
import { autoCloseRmkShiftOnLogout, closeRmkShiftOnManualLogout, serveSalesRmk } from "./sales-rmk.ts";
import { DocumentLockManager } from "../documents/document-lock-manager.ts";
import { serveDocumentLocks } from "./document-locks.ts";
import { ReminderService } from "../reminders/reminder-store.ts";
import { serveReminders } from "./reminders.ts";
import { TaskService } from "../tasks/task-store.ts";
import { serveTasks } from "./tasks.ts";
import { serveCustomers } from "./customers.ts";
import { serveSupplierCounterparties } from "./supplier-counterparties.ts";
import { SupplierCounterparties } from "../purchasing/supplier-counterparties.ts";
import { ImportedSupplierOrders } from "../purchasing/imported-supplier-orders.ts";
import { serveImportedSupplierOrdersCheck, serveImportedSupplierOrdersIntegration } from "./imported-supplier-orders.ts";
import { SupplierOrderNotes } from "../purchasing/supplier-order-notes.ts";
import { serveSupplierOrderReconciliation, supplierOrderReconciliationPath } from "./supplier-order-reconciliation.ts";

export interface AggregatorApplication extends RosskoOrderSettingsApplication {
  realCartOrder?: RealOrderGateway;
  partKomOrderHistory?: (archive: boolean, signal: AbortSignal) => Promise<OrderHistory>;
  supplierOrderHistory?: (query: SupplierOrderHistoryQuery, signal: AbortSignal) => Promise<OrderHistory>;
  listSupplierSessions(): SupplierSessionState[];
  setSupplierMonitoring?(supplier: SupplierId, monitored: boolean): SupplierSessionState;
  validateSupplierSessions(
    article: string,
    suppliers: SupplierId[],
    signal: AbortSignal,
  ): Promise<{ results: SupplierSessionValidationResult[]; sessions: SupplierSessionState[] }>;
  authorizeRossko(credentials: RosskoApiCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeArmtek(credentials: ArmtekCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizePartKom(credentials: PartKomCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeStparts(credentials: StpartsCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeAutopiter(credentials: AutopiterCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeForumAuto(credentials: ForumAutoCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeMotorDetal(credentials: MotorDetalCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  authorizeMladov(credentials: MladovCredentials, signal: AbortSignal): Promise<SupplierSessionState>;
  logoutRossko(): SupplierSessionState;
  logoutArmtek(): SupplierSessionState;
  logoutPartKom(): SupplierSessionState;
  logoutStparts(): SupplierSessionState;
  logoutAutopiter(): SupplierSessionState;
  logoutForumAuto(): SupplierSessionState;
  logoutMotorDetal(): SupplierSessionState;
  logoutMladov(): SupplierSessionState;
  streamSearch(query: SupplierSearchQuery, emit: (event: SearchStreamEvent) => void, signal: AbortSignal): Promise<void>;
  searchApplicability(query: ApplicabilitySearchRequest, signal: AbortSignal): Promise<ApplicabilitySearchResult>;
  getApplicabilityCachedBrands(sku: string): string[];
  listApplicabilitySavedArticles(query: ApplicabilitySavedArticlesQuery): ApplicabilitySavedArticlesPage;
  getApplicabilitySavedArticle(query: ApplicabilitySearchRequest): ApplicabilityVehicle[] | null;
  deleteApplicabilitySavedArticle(query: ApplicabilitySearchRequest): boolean;
  getApplicabilityApiKeyState(): ApplicabilityApiKeyState;
  saveApplicabilityApiKey(apiKey: string): ApplicabilityApiKeyState;
  deleteApplicabilityApiKey(): ApplicabilityApiKeyState;
  getApplicabilityProxyState(): PartsApiProxyState;
  addApplicabilityProxy(config: PartsApiProxyConfig): PartsApiProxyState;
  importApplicabilityProxies(configs: PartsApiProxyConfig[]): PartsApiProxyImportResult;
  selectApplicabilityProxy(routeId: string | null): PartsApiProxyState;
  deleteApplicabilityProxy(id: string): PartsApiProxyState;
  resetApplicabilityProxyUsage(routeId: string | null): PartsApiProxyState;
}

interface CreateAggregatorServerOptions {
  application: AggregatorApplication;
  publicDir: string;
  notifications?: OrderNotificationService;
  reportError?: (event: OperationalErrorEvent) => void;
  auth?: UserAuthService;
}

export interface OperationalErrorEvent {
  operation: string;
  category: OperationalErrorCategory;
  diagnosticCode?: string;
}

function isBlockedCsrfMutation(request: IncomingMessage, url: URL): boolean {
  const method = (request.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  const rawSecFetchSite = request.headers["sec-fetch-site"];
  const secFetchSite = (Array.isArray(rawSecFetchSite) ? rawSecFetchSite[0] : rawSecFetchSite)?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return true;
  }
  const host = request.headers.host?.trim().toLowerCase();
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.trim() !== "") {
    try {
      const parsedOrigin = new URL(origin);
      if (!host || parsedOrigin.host.toLowerCase() !== host) return true;
    } catch {
      return true;
    }
  } else {
    const referer = request.headers.referer;
    if (typeof referer === "string" && referer.trim() !== "") {
      try {
        const parsedReferer = new URL(referer);
        if (!host || parsedReferer.host.toLowerCase() !== host) return true;
      } catch {
        return true;
      }
    }
  }
  const contentType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  if (contentType) {
    const allowTextPlainBeacon = contentType === "text/plain" && url.pathname === "/api/document-locks/release";
    if (contentType !== "application/json" && !allowTextPlainBeacon) return true;
  }
  return false;
}

function requiredPermission(url: URL, method = "GET"): UserPermission | "admin" | null {
  const { pathname } = url;
  const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (pathname === "/api/suppliers/sessions") return "markup";
  if (pathname === "/api/ui-preferences/theme") return "admin";
  if (pathname === "/api/ui-preferences/product-card-price") {
    return isMutation ? "admin" : null;
  }
  if (isMutation && (
    pathname === "/api/ui-preferences/markup"
    || pathname === "/api/ui-preferences/form-layouts"
    || pathname === "/api/ui-preferences/supplier-priorities"
    || pathname === "/api/ui-preferences/product-warnings"
    || pathname === "/api/ui-preferences/recommended-brands"
    || pathname === "/api/applicability/api-key"
    || pathname === "/api/applicability/proxies"
    || pathname.startsWith("/api/applicability/proxies/")
    || pathname === "/api/applicability/proxy-route"
    || pathname === "/api/applicability/proxy-usage/reset"
  )) return "admin";
  if (pathname === "/api/repairs/statuses" || /^\/api\/repairs\/[a-f0-9-]{36}\/status-lock$/i.test(pathname)) return "admin";
  if (pathname === "/api/repairs/performers") return null;
  if (pathname === "/api/users" || pathname.startsWith("/api/users/") || pathname.startsWith("/api/vk-notifications") || pathname.startsWith("/api/notifications/vk")
    || (pathname.startsWith("/api/suppliers/") && pathname !== "/api/suppliers/sessions/validate")) return "admin";
  if (pathname === "/api/repairs" || pathname.startsWith("/api/repairs/")) return "repairs";
  if (pathname.startsWith("/api/applicability/")) return "applicability";
  if (pathname === "/api/nomenclature/settings" || pathname === "/api/nomenclature/1c-users") return "admin";
  if (pathname === "/api/nomenclature/label-templates" || pathname === "/api/nomenclature/label-print-goods" || pathname === "/api/nomenclature/label-barcodes") return null;
  if (pathname.startsWith("/api/nomenclature/")) return "nomenclature";
  if (pathname.startsWith("/api/purchasing/")) return "purchasing";
  if (pathname.startsWith("/api/personnel/")) return "personnel";
  if (pathname.startsWith("/api/daily-reports/")) return null;
  if (pathname.startsWith("/api/money/")) return "money";
  if (pathname === "/api/inventory/documents") return "admin";
  if (pathname.startsWith("/api/sales/")) return "sales";
  if (pathname.startsWith("/api/document-locks")) return null;
  if (pathname === "/api/reminders" || pathname.startsWith("/api/reminders/")) return null;
  if (pathname === "/api/tasks" || pathname.startsWith("/api/tasks/")) return null;
  if (pathname === "/api/batteries" || pathname.startsWith("/api/batteries/")) return null;
  if (pathname === "/api/customers/vehicle-parts-init"
    || pathname === "/api/customers/vehicle-parts-sales"
    || pathname === "/api/customers/vehicle-options") return null;
  if (pathname === "/api/customers" || pathname.startsWith("/api/customers/")) return "customers";
  if (pathname.startsWith("/api/")) return "markup";
  return null;
}

function isAllowedRemoteReadOnlyRequest(url: URL, method = "GET"): boolean {
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "HEAD" || upper === "OPTIONS") return true;
  const { pathname } = url;
  // Pricing ("Проценка") features — cart, supplier ordering, order history, notifications, and garage —
  // are governed solely by the user's position pricingSettings (authorizePricingFeature), never restricted by IP.
  if (pathname === "/api/cart" || pathname.startsWith("/api/cart/")) return true;
  if (pathname === "/api/garage" || pathname.startsWith("/api/garage/")) return true;
  if (upper === "POST") {
    return pathname === "/api/search/local-stock"
      || pathname === "/api/order-cancellations/seen"
      || pathname === "/api/notifications/orders/seen"
      || pathname === "/api/order-history/imported-orders/check"
      || pathname === "/api/suppliers/sessions/validate"
      || pathname === "/api/nomenclature/replacements/stock-analogs"
      || pathname === "/api/applicability/search"
      || pathname === "/api/nomenclature/lookups"
      || pathname === "/api/document-locks/release"
      || pathname === "/api/reminders/due"
      || pathname === "/api/reminders/events/read"
      || /^\/api\/reminders\/[a-f0-9-]{36}\/(seen|snooze|complete)$/i.test(pathname)
      || /^\/api\/tasks\/[a-f0-9-]{36}\/(status|comments)$/i.test(pathname)
      || /^\/api\/tasks\/[a-f0-9-]{36}\/checklist\/[a-f0-9-]{36}\/toggle$/i.test(pathname);
  }
  if (upper === "DELETE") {
    return /^\/api\/nomenclature\/lookups\/[^/]+$/.test(pathname);
  }
  return false;
}

function authorizePricingFeature(
  user: AuthenticatedUser | null,
  url: URL,
  method = "GET",
  response: ServerResponse,
): boolean {
  if (!user || user.isAdmin) return true;
  const { pathname } = url;
  const access = resolvePricingAccess(user);
  if (
    (pathname === "/api/cart/order" && method === "POST")
    || (pathname === "/api/cart/order-options" && (method === "GET" || method === "POST"))
    || (pathname === "/api/cart/uncertain/resolve" && method === "POST")
  ) {
    if (!access.canOrder) {
      serveJson(response, 403, { message: "Ваша должность не позволяет оформлять заказы у поставщиков." });
      return false;
    }
    return true;
  }
  if (pathname === "/api/cart" || pathname.startsWith("/api/cart/")) {
    if (!access.canUseCart) {
      serveJson(response, 403, { message: "Ваша должность не позволяет работать с корзиной." });
      return false;
    }
    return true;
  }
  if (
    /^\/api\/order-history\/(part-kom|armtek|forum-auto|rossko|autopiter)$/.test(pathname)
    || pathname === "/api/order-cancellations"
    || pathname === "/api/order-cancellations/seen"
  ) {
    if (!access.canViewOrderHistory) {
      serveJson(response, 403, { message: "Ваша должность не позволяет просматривать историю заказов." });
      return false;
    }
    return true;
  }
  if (pathname === "/api/notifications/orders" || pathname === "/api/notifications/orders/seen") {
    if (!access.canViewOrderNotifications) {
      serveJson(response, 403, { message: "Ваша должность не позволяет просматривать уведомления о заказах." });
      return false;
    }
    return true;
  }
  if (pathname === "/api/garage" || pathname.startsWith("/api/garage/")) {
    if (!access.canUseGarage) {
      serveJson(response, 403, { message: "Ваша должность не позволяет использовать гараж." });
      return false;
    }
    if (/^\/api\/garage\/vehicles\/[0-9a-f-]{36}\/cart-offers$/.test(pathname) && !access.canUseCart) {
      serveJson(response, 403, { message: "Ваша должность не позволяет работать с корзиной." });
      return false;
    }
    return true;
  }
  return true;
}

function serveAuthorizationError(
  response: ServerResponse,
  error: unknown,
  operation: string,
  reportError: (event: OperationalErrorEvent) => void,
): void {
  if (error instanceof RequestBodyError) {
    serveJson(response, error.statusCode, { message: error.message });
    return;
  }

  const category = classifyOperationalError(error);
  const diagnosticCode = error instanceof SupplierIntegrationError ? error.diagnosticCode : null;
  reportError({ operation, category, ...(diagnosticCode ? { diagnosticCode } : {}) });
  const statusCode = category === "authorization"
    ? 401
    : category === "timeout"
      ? 504
      : category === "integration"
        ? 502
        : 500;
  const message = (error instanceof SupplierIntegrationError || error instanceof SupplierAuthError) && error.publicMessage
    ? error.publicMessage
    : "Supplier authorization failed";
  serveJson(response, statusCode, { message });
}

function serveApplicabilityError(
  response: ServerResponse,
  error: unknown,
  reportError: (event: OperationalErrorEvent) => void,
): void {
  if (error instanceof PartsApiProxyValidationError) {
    serveJson(response, 400, { message: error.message });
    return;
  }
  if (error instanceof RequestBodyError) {
    serveJson(response, error.statusCode, { message: "Applicability request is invalid" });
    return;
  }
  const category = classifyOperationalError(error);
  reportError({ operation: "search-applicability", category });
  const statusCode = category === "authorization" ? 401 : category === "timeout" ? 504 : category === "integration" ? 502 : 500;
  const message = error instanceof PartsApiKeyError
    ? error.publicMessage
    : category === "authorization"
      ? "PartsAPI rejected the API key"
      : category === "timeout"
        ? "PartsAPI did not respond in time"
        : error instanceof SupplierIntegrationError && error.publicMessage
          ? error.publicMessage
          : "Applicability search failed";
  serveJson(response, statusCode, { message });
}

async function serveAuthorization<TCredentials>(
  request: IncomingMessage,
  response: ServerResponse,
  authorize: (credentials: TCredentials, signal: AbortSignal) => Promise<SupplierSessionState>,
  operation: string,
  reportError: (event: OperationalErrorEvent) => void,
  parsePayload: (payload: unknown) => TCredentials,
  onAuthorized?: (session: SupplierSessionState) => void,
): Promise<void> {
  const controller = new AbortController();
  const abortAuthorization = () => {
    if (!response.writableEnded) {
      controller.abort(new Error("Client disconnected"));
    }
  };
  response.once("close", abortAuthorization);

  try {
    const credentials = parsePayload(await readJsonBody(request));
    const session = await authorize(credentials, controller.signal);
    if (session.authorized) {
      onAuthorized?.(session);
    }
    if (!controller.signal.aborted) {
      serveJson(response, 200, { session });
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      serveAuthorizationError(response, error, operation, reportError);
    }
  } finally {
    response.removeListener("close", abortAuthorization);
  }
}

function garagePayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new GarageValidationError("request payload is invalid");
  }
  return payload as Record<string, unknown>;
}

function serveGarageError(response: ServerResponse, error: unknown, reportError: (event: OperationalErrorEvent) => void, operation: string): void {
  if (error instanceof RequestBodyError || error instanceof GarageValidationError) {
    serveJson(response, 400, { message: "Garage request is invalid" });
    return;
  }
  if (error instanceof GarageOfferExpiredError) {
    serveJson(response, 410, { message: "Предложение устарело. Выполните поиск ещё раз." });
    return;
  }
  if (error instanceof GarageConflictError) {
    serveJson(response, 409, { message: "Garage data was changed by another employee. Reload it and try again." });
    return;
  }
  if (error instanceof GarageNotFoundError) {
    serveJson(response, 404, { message: "Garage record was not found" });
    return;
  }
  reportError({ operation, category: "internal" });
  serveJson(response, 500, { message: "Garage operation failed" });
}

export function createAggregatorServer({
  application,
  publicDir,
  notifications,
  auth,
  reportError = ({ operation, category, diagnosticCode }) => console.error(
    `[aggregator] ${operation} failed (${category})${diagnosticCode ? ` [${diagnosticCode}]` : ""}`,
  ),
}: CreateAggregatorServerOptions): Server {
  const resolvedPublicDir = resolve(publicDir);
  const repairIntegrationSecret = readRepairIntegrationSecret();
  const garage = createHttpGarageApplication(application.streamSearch.bind(application));
  const cart = new CartApplicationService(new SqliteCartRepository(getGarageDatabasePath()), application.realCartOrder ?? null);
  const cancellations = new OrderCancellationService(new SqliteOrderCancellationRepository(getGarageDatabasePath()));
  const repairs = new SqliteRepairRepository(getGarageDatabasePath());
  const nomenclature = new NomenclatureService(getGarageDatabasePath());
  const supplierOrderNotes = new SupplierOrderNotes(getGarageDatabasePath());
  const supplierCounterparties = new SupplierCounterparties(getGarageDatabasePath());
  const importedSupplierOrders = new ImportedSupplierOrders(getGarageDatabasePath());
  const salaryOfficialStore = new SalaryOfficialStore(getGarageDatabasePath());
  const documentLocks = new DocumentLockManager();
  const reminders = new ReminderService(getGarageDatabasePath(), {
    getAssigneesCatalog: () => (auth ? auth.listReminderAssignees() : { users: [], positions: [] }),
  });
  const tasks = new TaskService(getGarageDatabasePath(), {
    getAssigneesCatalog: () => (auth ? auth.listReminderAssignees() : { users: [], positions: [] }),
    broadcastEvent: (userIds, event) => reminders.broadcastCustomEvent(userIds, event),
  });
  const shutdownController = new AbortController();
  auth?.setAutoLogoutListener(async (event) => {
    await autoCloseRmkShiftOnLogout({
      event,
      service: nomenclature,
      signal: shutdownController.signal,
      recordEvent: (entry) => auth.recordAutoShiftCloseEvent(entry),
      onError: (error) => reportError({ operation: "rmk-auto-close-shift", category: classifyOperationalError(error) }),
    });
  });
  auth?.setBeforeManualLogoutListener(async (event) => {
    await closeRmkShiftOnManualLogout({
      event,
      service: nomenclature,
      signal: shutdownController.signal,
      recordEvent: (entry) => auth.recordAutoShiftCloseEvent(entry),
      onError: (error) => reportError({ operation: "rmk-manual-logout-close-shift", category: classifyOperationalError(error) }),
    });
  });

  const server = createServer(async (request, response) => {
    if (!request.url) {
      serveJson(response, 400, { message: "Missing URL" });
      return;
    }

    const url = new URL(request.url, "http://127.0.0.1");

    let authenticatedUser: AuthenticatedUser | null = null;
    const integrationRequest = url.pathname.startsWith("/api/integration/1c/");
    if (auth && !integrationRequest && await auth.enforceDeviceAccess(request, response, url)) {
      return;
    }
    const publicThemeRead = url.pathname === "/api/ui-preferences/theme" && request.method === "GET";
    const apiRequest = url.pathname.startsWith("/api/");
    if (apiRequest && !integrationRequest && isBlockedCsrfMutation(request, url)) {
      serveJson(response, 403, { message: "Межсайтовый запрос отклонён." });
      return;
    }
    if (auth) {
      if (await auth.serve(request, response, url)) return;
      // Keep the static application shell public so an unauthenticated browser
      // can load the login screen. Authentication is enforced for API routes.
      if (apiRequest && !integrationRequest && !publicThemeRead) {
        authenticatedUser = auth.authorize(request, response, requiredPermission(url, request.method));
        if (!authenticatedUser && auth.enabled) return;
        if (auth.enabled && authenticatedUser && !authenticatedUser.isAdmin && authenticatedUser.readOnly
          && !isAllowedRemoteReadOnlyRequest(url, request.method)) {
          if (!request.complete) request.resume();
          serveJson(response, 403, {
            code: "forbidden",
            message: "Недостаточно прав для изменения данных.",
          });
          return;
        }
        if (auth.enabled && !authorizePricingFeature(authenticatedUser, url, request.method, response)) return;
      }
    }

    const readCurrentUser = auth && authenticatedUser ? () => auth.currentUser(request) : undefined;
    if (url.pathname === "/api/purchasing/documents" || url.pathname === "/api/repairs/documents") {
      await serveDocuments(request, response, url.pathname.startsWith("/api/purchasing/"), nomenclature, repairs,
        auth?.enabled ? readCurrentUser ?? (() => null) : undefined);
      return;
    }
    if (await serveReceiptFileDownload(request, response, url, nomenclature,
      auth?.enabled ? readCurrentUser ?? (() => null) : undefined)) {
      return;
    }
    if (url.pathname === "/api/inventory/documents") {
      await serveInventory(request, response, nomenclature, auth?.enabled ? readCurrentUser ?? (() => null) : undefined);
      return;
    }
    if (await serveRepairs(request, response, url, repairs, nomenclature, repairIntegrationSecret,
      () => reportError({ operation: "repairs", category: "internal" }), authenticatedUser ?? undefined, readCurrentUser)) return;
    if (url.pathname === supplierOrderReconciliationPath) {
      await serveSupplierOrderReconciliation(request, response, url, application, nomenclature, supplierCounterparties,
        () => notifications?.beginForegroundOperation(),
        (error) => reportError({ operation: "supplier-order-reconciliation", category: classifyOperationalError(error),
          ...(error instanceof SupplierIntegrationError && error.diagnosticCode ? { diagnosticCode: error.diagnosticCode } : {}) }));
      return;
    }
    if (await serveImportedSupplierOrdersIntegration(request, response, url, nomenclature, importedSupplierOrders,
      () => reportError({ operation: "imported-supplier-orders", category: "internal" }))) return;
    if (await serveNomenclature(request, response, url, nomenclature, authenticatedUser,
      () => reportError({ operation: "nomenclature", category: "internal" }), readCurrentUser)) return;
    if (await serveImportedSupplierOrdersCheck(request, response, url, importedSupplierOrders,
      () => reportError({ operation: "imported-supplier-orders", category: "internal" }), nomenclature)) return;
    if (await serveSupplierCounterparties(request, response, url, supplierCounterparties, nomenclature,
      () => !auth?.enabled || Boolean(auth.authorize(request, response, "admin")),
      () => reportError({ operation: "supplier-counterparties", category: "internal" }), importedSupplierOrders,
      () => {
        if (!auth?.enabled) return true;
        const current = readCurrentUser?.();
        return Boolean(current && current.id === authenticatedUser?.id && (current.isAdmin || current.permissions.includes("markup")));
      })) return;
    if (url.pathname.startsWith("/api/purchasing/")) {
      await serveSupplierOrders(request, response, url, nomenclature, supplierOrderNotes, authenticatedUser?.id ?? "development",
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          return Boolean(current && (current.isAdmin || current.permissions.includes("purchasing")));
        },
        () => reportError({ operation: "supplier-orders", category: "internal" }),
        auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined,
        {
          application,
          supplierCounterparties,
          importedSupplierOrders,
          beginForeground: () => notifications?.beginForegroundOperation(),
        });
      return;
    }
    if (url.pathname.startsWith("/api/personnel/")) {
      await servePersonnel(request, response, url, nomenclature,
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          return Boolean(current && (current.isAdmin || current.permissions.includes("personnel")));
        },
        () => reportError({ operation: "personnel", category: "internal" }),
        auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined,
        salaryOfficialStore);
      return;
    }
    if (url.pathname.startsWith("/api/money/")) {
      await serveMoney(request, response, url, nomenclature,
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          return Boolean(current && (current.isAdmin || current.permissions.includes("money")));
        },
        () => reportError({ operation: "money", category: "internal" }),
        auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined);
      return;
    }
    if (url.pathname.startsWith("/api/daily-reports/")) {
      await serveDailyReports(
        request,
        response,
        url,
        nomenclature,
        () => reportError({ operation: "daily-reports", category: "internal" }),
        auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined,
      );
      return;
    }
    if (url.pathname === "/api/sales/rmk") {
      await serveSalesRmk(request, response, nomenclature, auth?.enabled ? readCurrentUser ?? (() => null) : undefined);
      return;
    }
    if (await serveDocumentLocks(
      request,
      response,
      url,
      documentLocks,
      auth?.enabled ? readCurrentUser ?? (() => null) : undefined,
      (token) => nomenclature.authenticate(token),
    )) {
      return;
    }
    if (await serveReminders(
      request,
      response,
      url,
      reminders,
      auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined,
      (error) => reportError({ operation: "reminders", category: classifyOperationalError(error) }),
    )) {
      return;
    }
    if (await serveTasks(
      request,
      response,
      url,
      tasks,
      auth?.enabled ? () => readCurrentUser?.() ?? authenticatedUser ?? null : undefined,
      (error) => reportError({ operation: "tasks", category: classifyOperationalError(error) }),
    )) {
      return;
    }
    if (integrationRequest) {
      serveJson(response, 404, { message: "Маршрут интеграции 1С не найден." });
      return;
    }
    if (url.pathname === "/api/batteries" || url.pathname.startsWith("/api/batteries/")) {
      await serveBatteries(request, response, url, nomenclature,
        authenticatedUser?.fio ?? "Администратор",
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          if (!current) return false;
          return current.isAdmin
            || current.permissions.includes("nomenclature")
            || current.permissions.includes("sales")
            || current.permissions.includes("repairs")
            || current.permissions.includes("purchasing");
        },
        () => reportError({ operation: "batteries", category: "internal" }));
      return;
    }
    if (url.pathname.startsWith("/api/sales/certificates")) {
      await serveSalesCertificates(request, response, url, nomenclature,
        authenticatedUser?.fio ?? "Администратор",
        (requireAdmin) => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          if (!current) return false;
          return requireAdmin ? current.isAdmin : (current.isAdmin || current.permissions.includes("sales"));
        },
        () => reportError({ operation: "sales-certificates", category: "internal" }));
      return;
    }
    if (url.pathname === "/api/customers" || url.pathname.startsWith("/api/customers/")) {
      const isVehiclePartsEndpoint = url.pathname === "/api/customers/vehicle-parts-init"
        || url.pathname === "/api/customers/vehicle-parts-sales"
        || url.pathname === "/api/customers/vehicle-options";
      await serveCustomers(request, response, url, nomenclature,
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          if (!current) return false;
          if (current.isAdmin || current.permissions.includes("customers")) return true;
          if (isVehiclePartsEndpoint && (current.permissions.includes("repairs") || current.permissions.includes("nomenclature"))) {
            return true;
          }
          return false;
        },
        () => {
          if (!auth?.enabled) return true;
          const current = readCurrentUser?.();
          return Boolean(current && (current.isAdmin || current.permissions.includes("nomenclature")));
        },
        () => reportError({ operation: "customers", category: "internal" }),
        () => (auth?.enabled ? readCurrentUser?.()?.repairVisibility : undefined));
      return;
    }

    if (await serveVkNotifications(request, response, url, notifications)) return;
    if (await serveOrderNotifications(request, response, url, notifications)) return;
    if (/^\/api\/(?:search|cart|order-history|suppliers)(?:\/|$)/.test(url.pathname)) {
      const release = notifications?.beginForegroundOperation();
      if (release) response.once("close", release);
    }
    if (await serveRosskoOrderSettings(request, response, url, application,
      (error) => reportError({ operation: "rossko-order-settings", category: classifyOperationalError(error) }))) return;

    if (url.pathname === "/api/order-cancellations" || url.pathname === "/api/order-cancellations/seen") {
      response.setHeader("Cache-Control", "no-store");
      const expectedMethod = url.pathname.endsWith("/seen") ? "POST" : "GET";
      if (request.method !== expectedMethod) { serveJson(response, 405, { message: "Method not allowed" }); return; }
      if (url.search) { serveJson(response, 400, { message: "Неверный запрос уведомлений об отменах." }); return; }
      try {
        const result = expectedMethod === "GET" ? cancellations.unread() : cancellations.acknowledge(await readJsonBody(request));
        if (!response.destroyed) serveJson(response, 200, result);
      } catch (error) {
        if (error instanceof RequestBodyError || error instanceof CancellationInputError) {
          serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: "Неверный запрос уведомлений об отменах." });
        } else {
          reportError({ operation: "order-cancellations", category: classifyOperationalError(error) });
          serveJson(response, 500, { message: "Не удалось сохранить или прочитать уведомления об отменах." });
        }
      }
      return;
    }

    const historyMatch = /^\/api\/order-history\/(part-kom|armtek|forum-auto|rossko|autopiter)$/.exec(url.pathname);
    if (historyMatch) {
      const supplier = historyMatch[1] as OrderHistorySupplier;
      const name = ({ "part-kom": "PartKOM", armtek: "Armtek", "forum-auto": "Forum Auto", rossko: "Rossko", autopiter: "Автопитер" } as Record<string, string>)[supplier];
      response.setHeader("Cache-Control", "no-store");
      if (request.method !== "GET") {
        serveJson(response, 405, { message: "Method not allowed" });
        return;
      }
      const archive = url.searchParams.get("archive");
      const allowed = supplier === "part-kom" ? ["archive"] : supplier === "armtek" || supplier === "autopiter" ? ["from", "to"] : [];
      if ([...url.searchParams.keys()].some((key) => !allowed.includes(key) || url.searchParams.getAll(key).length > 1)
        || archive !== null && archive !== "0" && archive !== "1") {
        serveJson(response, 400, { message: "Неверный фильтр истории заказов." });
        return;
      }
      let query: SupplierOrderHistoryQuery | null = null;
      if (supplier === "armtek" || supplier === "autopiter") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)
          || historyDate(from) !== from || historyDate(to) !== to || from > to
          || Date.parse(to) - Date.parse(from) > 92 * 86_400_000) {
          serveJson(response, 400, { message: `Выберите корректный период ${name}: не более 93 дней.` });
          return;
        }
        query = { supplier, from, to };
      } else if (supplier === "forum-auto" || supplier === "rossko") query = { supplier };
      const controller = new AbortController();
      const abort = () => { if (!response.writableEnded) controller.abort(new Error("Client disconnected")); };
      response.once("close", abort);
      try {
        const loadHistory = query ? application.supplierOrderHistory?.bind(application, query)
          : application.partKomOrderHistory?.bind(application, archive === "1");
        if (!loadHistory) {
          serveJson(response, 503, { message: `История заказов ${name} недоступна.` });
        } else {
          const history = await loadHistory(controller.signal);
          if (!controller.signal.aborted) {
            const result = supplier === "armtek" ? cart.withArmtekReturnDays(history) : history;
            cancellations.observe(supplier, result);
            serveJson(response, 200, cancellations.withCancellationDates(supplier, result));
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error instanceof SupplierAuthError) {
            reportError({ operation: `${supplier}-order-history`, category: "authorization" });
            serveJson(response, 401, { message: `Авторизация ${name} недоступна.` });
          }
          else if (error instanceof SupplierTimeoutError) {
            reportError({ operation: `${supplier}-order-history`, category: "timeout", diagnosticCode: `${supplier}_timeout` });
            serveJson(response, 504, { message: `${name} не ответил вовремя.` });
          }
          else if (error instanceof SupplierIntegrationError) {
            reportError({ operation: `${supplier}-order-history`, category: "integration", ...(error.diagnosticCode ? { diagnosticCode: error.diagnosticCode } : {}) });
            serveJson(response, 502, { message: error.publicMessage ?? `Не удалось получить историю заказов ${name}.` });
          }
          else {
            reportError({ operation: `${supplier}-order-history`, category: classifyOperationalError(error) });
            serveJson(response, 500, { message: "Не удалось получить историю заказов." });
          }
        }
      } finally { response.removeListener("close", abort); }
      return;
    }

    const cartItemMatch = /^\/api\/cart\/items\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (url.pathname === "/api/cart" || url.pathname === "/api/cart/items" || url.pathname === "/api/cart/items/batch"
      || url.pathname === "/api/cart/order-options" || url.pathname === "/api/cart/order" || url.pathname === "/api/cart/refresh"
      || url.pathname === "/api/cart/uncertain/resolve" || url.pathname === "/api/cart/tabs"
      || url.pathname === "/api/cart/tabs/import" || cartItemMatch) {
      response.setHeader("Cache-Control", "no-store");
      const controller = new AbortController();
      const abort = () => { if (!response.writableEnded) controller.abort(new Error("Client disconnected")); };
      response.once("close", abort);
      try {
        if (url.pathname === "/api/cart" && request.method === "GET") {
          serveJson(response, 200, cart.view());
        } else if (url.pathname === "/api/cart/tabs" && request.method === "GET") {
          serveJson(response, 200, cart.tabs());
        } else if (url.pathname === "/api/cart/tabs" && request.method === "PUT"
          || url.pathname === "/api/cart/tabs/import" && request.method === "POST") {
          const payload = await readJsonBody(request, 256 * 1024);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new CartError("Неверные параметры вкладок корзины.");
          const fields = payload as Record<string, unknown>;
          serveJson(response, 200, url.pathname.endsWith("/import") ? cart.importTabs(fields) : cart.saveTabs(fields));
        } else if (url.pathname === "/api/cart/order-options" && request.method === "GET") {
          const revisionText = url.searchParams.get("revision");
          if (!revisionText || !/^\d{1,15}$/.test(revisionText)) throw new CartError("Неверная версия корзины.");
          const choices = await cart.orderChoices(Number(revisionText), url.searchParams.get("supplier"), controller.signal);
          if (!controller.signal.aborted) serveJson(response, 200, choices);
        } else if (url.pathname === "/api/cart/items" && (request.method === "POST" || request.method === "DELETE")
          || cartItemMatch && (request.method === "PATCH" || request.method === "DELETE")
          || (url.pathname === "/api/cart/order" || url.pathname === "/api/cart/refresh"
            || url.pathname === "/api/cart/items/batch"
            || url.pathname === "/api/cart/uncertain/resolve"
            || url.pathname === "/api/cart/order-options") && request.method === "POST") {
          const payload = await readJsonBody(request, url.pathname === "/api/cart/items/batch" ? 64 * 1024
            : url.pathname === "/api/cart/refresh" || url.pathname === "/api/cart/items" && request.method === "DELETE"
              ? 32 * 1024 : undefined);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new CartError("Неверные параметры корзины.");
          const fields = payload as Record<string, unknown>;
          if (url.pathname === "/api/cart/order-options") {
            const choices = await cart.orderChoices(fields.revision, fields.supplier, controller.signal, fields.itemIds);
            if (!controller.signal.aborted) serveJson(response, 200, choices);
          } else if (url.pathname === "/api/cart/refresh") {
            const started = performance.now();
            const result = await cart.refreshForOrder(fields.revision, fields.supplier, controller.signal, fields.itemIds);
            if (!controller.signal.aborted) {
              response.setHeader("Server-Timing", `cart-refresh;dur=${(performance.now() - started).toFixed(1)}`);
              serveJson(response, 200, result);
            }
          } else if (url.pathname === "/api/cart/uncertain/resolve") {
            serveJson(response, 200, cart.resolveUncertainLine(fields.id, fields.revision, fields.confirmedAbsent, fields.confirmedPlaced));
          } else if (url.pathname === "/api/cart/order") {
            const details = fields.details;
            if (!details || typeof details !== "object" || Array.isArray(details)) throw new CartError("Неверные параметры заказа.");
            const result = await cart.order(fields.revision, fields.supplier, fields.itemIds, details, controller.signal);
            if (!controller.signal.aborted) serveJson(response, 200, result);
          } else if (url.pathname === "/api/cart/items" && request.method === "DELETE") {
            serveJson(response, 200, cart.clear(fields.supplier, fields.revision, fields.itemIds));
          } else {
            const action = cartItemMatch ? request.method === "DELETE" ? "remove" : "update" : "add";
            serveJson(response, action === "add" ? 201 : 200, cart.mutate(action, { ...fields, ...(cartItemMatch ? { id: cartItemMatch[1] } : {}) }));
          }
        } else serveJson(response, 405, { message: "Method not allowed" });
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error instanceof CartError || error instanceof RequestBodyError) serveJson(response, error.statusCode, { message: error.message });
          else if (error instanceof SupplierAuthError) serveJson(response, 401, { message: "Авторизация поставщика недоступна." });
          else if (error instanceof SupplierTimeoutError) serveJson(response, 504, { message: "Поставщик не ответил вовремя." });
          else if (error instanceof SupplierIntegrationError) {
            const safeMessage = error.publicMessage && (url.pathname === "/api/cart/refresh" || url.pathname === "/api/cart/order-options");
            serveJson(response, url.pathname === "/api/cart/refresh" && safeMessage ? 409 : 502,
              { message: safeMessage ? error.publicMessage : url.pathname === "/api/cart/order"
                ? "Не удалось подготовить заказ у поставщика. Заказ не отправлен." : "Не удалось получить параметры заказа у поставщика." });
          }
          else {
            reportError({ operation: "cart", category: classifyOperationalError(error) });
            serveJson(response, 500, { message: "Не удалось выполнить действие в корзине." });
          }
        }
      } finally { response.removeListener("close", abort); }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      serveJson(response, 200, { status: "ok" });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/suppliers/sessions") {
      serveJson(response, 200, { sessions: application.listSupplierSessions() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/applicability/search") {
      const controller = new AbortController();
      const abortSearch = () => {
        if (!response.writableEnded) controller.abort(new Error("Client disconnected"));
      };
      response.once("close", abortSearch);
      try {
        const result = await application.searchApplicability(parseApplicabilitySearchPayload(await readJsonBody(request)), controller.signal);
        if (!controller.signal.aborted) serveJson(response, 200, result);
      } catch (error) {
        if (!controller.signal.aborted) serveApplicabilityError(response, error, reportError);
      } finally {
        response.removeListener("close", abortSearch);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/applicability/cached-brands") {
      try {
        serveJson(response, 200, { brands: application.getApplicabilityCachedBrands(parseApplicabilitySkuQuery(url.searchParams.get("sku"))) });
      } catch (error) {
        serveApplicabilityError(response, error, reportError);
      }
      return;
    }

    if (url.pathname === "/api/applicability/saved-articles") {
      try {
        if (request.method === "GET") {
          serveJson(response, 200, application.listApplicabilitySavedArticles(parseApplicabilitySavedArticlesQuery(url.searchParams)));
          return;
        }
        if (request.method === "DELETE") {
          const query = parseApplicabilitySearchPayload(await readJsonBody(request));
          serveJson(response, 200, { deleted: application.deleteApplicabilitySavedArticle(query) });
          return;
        }
      } catch (error) {
        serveApplicabilityError(response, error, reportError);
        return;
      }
    }

    if (request.method === "GET" && url.pathname === "/api/applicability/saved-articles/result") {
      try {
        const query = parseApplicabilitySearchPayload({ sku: url.searchParams.get("sku"), brand: url.searchParams.get("brand") });
        const results = application.getApplicabilitySavedArticle(query);
        if (results === null) serveJson(response, 404, { message: "Сохранённый OEM-артикул не найден." });
        else serveJson(response, 200, { results });
      } catch (error) {
        serveApplicabilityError(response, error, reportError);
      }
      return;
    }

    if (url.pathname === "/api/applicability/api-key") {
      try {
        if (request.method === "GET") {
          serveJson(response, 200, application.getApplicabilityApiKeyState());
          return;
        }
        if (request.method === "PUT") {
          const { apiKey } = parseApplicabilityApiKeyPayload(await readJsonBody(request));
          serveJson(response, 200, application.saveApplicabilityApiKey(apiKey));
          return;
        }
        if (request.method === "DELETE") {
          serveJson(response, 200, application.deleteApplicabilityApiKey());
          return;
        }
      } catch (error) {
        serveApplicabilityError(response, error, reportError);
        return;
      }
    }

    if (url.pathname === "/api/applicability/proxies/import" && request.method === "POST") {
      try {
        serveJson(response, 200, application.importApplicabilityProxies(parsePartsApiProxyImport(await readJsonBody(request, 1024 * 1024))));
      } catch (error) { serveApplicabilityError(response, error, reportError); }
      return;
    }

    if (url.pathname === "/api/applicability/proxies") {
      try {
        if (request.method === "GET") {
          serveJson(response, 200, application.getApplicabilityProxyState());
          return;
        }
        if (request.method === "POST") {
          serveJson(response, 200, application.addApplicabilityProxy(parsePartsApiProxyConfig(await readJsonBody(request))));
          return;
        }
      } catch (error) { serveApplicabilityError(response, error, reportError); return; }
    }

    if ((url.pathname === "/api/applicability/proxy-route" && request.method === "PUT")
      || (url.pathname === "/api/applicability/proxy-usage/reset" && request.method === "POST")) {
      try {
        const payload = await readJsonBody(request);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new PartsApiProxyValidationError();
        const { routeId } = payload as Record<string, unknown>;
        if (routeId !== null && typeof routeId !== "string") throw new PartsApiProxyValidationError();
        serveJson(response, 200, url.pathname === "/api/applicability/proxy-route"
          ? application.selectApplicabilityProxy(routeId) : application.resetApplicabilityProxyUsage(routeId));
      } catch (error) { serveApplicabilityError(response, error, reportError); }
      return;
    }

    const proxyMatch = /^\/api\/applicability\/proxies\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (proxyMatch && request.method === "DELETE") {
      try {
        serveJson(response, 200, application.deleteApplicabilityProxy(proxyMatch[1]));
      } catch (error) { serveApplicabilityError(response, error, reportError); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/form-layouts") {
      try {
        if (request.method === "GET") {
          serveJson(response, 200, { layouts: garage.getFormLayouts() });
          return;
        }
        if (request.method === "PUT") {
          const payload = garagePayload(await readJsonBody(request));
          const layouts = garage.setFormLayout(payload.formKey, payload.layout ?? null);
          serveJson(response, 200, { layouts });
          return;
        }
      } catch (error) { serveGarageError(response, error, reportError, "form-layouts"); return; }
    }

    if (url.pathname === "/api/ui-preferences/table-column-widths") {
      try {
        if (request.method === "GET") {
          serveJson(response, 200, garage.getTablePreferences());
          return;
        }
        if (request.method === "PUT") {
          const payload = garagePayload(await readJsonBody(request));
          serveJson(response, 200, garage.setTablePreferences(payload.widths, payload.alignments));
          return;
        }
      } catch (error) { serveGarageError(response, error, reportError, "table-column-widths"); return; }
    }

    if (url.pathname === "/api/ui-preferences/theme") {
      try {
        if (request.method === "GET") {
          const settings = garage.getThemeSettings();
          const etag = `W/"${settings.theme}-${settings.snow ? 1 : 0}-${settings.garland ? 1 : 0}-${settings.garlandBlinkIntensity}-${settings.garlandBlinkSpeed}-${settings.snowSpeed}-${settings.updatedAt ?? "0"}"`;
          response.setHeader("Cache-Control", "no-cache");
          response.setHeader("ETag", etag);
          if (request.headers["if-none-match"] === etag) {
            response.writeHead(304, { ...securityHeaders, "Cache-Control": "no-cache", ETag: etag });
            response.end();
            return;
          }
          serveJson(response, 200, settings);
        } else if (request.method === "PUT") {
          response.setHeader("Cache-Control", "no-store");
          serveJson(response, 200, garage.setThemeSettings(await readJsonBody(request)));
        } else {
          response.setHeader("Allow", "GET, PUT");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "site-theme"); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/markup") {
      response.setHeader("Cache-Control", "no-store");
      try {
        if (request.method === "GET") {
          serveJson(response, 200, { rules: garage.getMarkupRules() });
        } else if (request.method === "PUT") {
          serveJson(response, 200, { rules: garage.setMarkupRules(await readJsonBody(request)) });
        } else {
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "customer-markup"); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/supplier-priorities") {
      response.setHeader("Cache-Control", "no-store");
      try {
        if (request.method === "GET") {
          serveJson(response, 200, { priorities: garage.getSupplierPriorities() });
        } else if (request.method === "PUT") {
          serveJson(response, 200, { priorities: garage.setSupplierPriorities(await readJsonBody(request)) });
        } else {
          response.setHeader("Allow", "GET, PUT");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "supplier-priorities"); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/product-warnings") {
      response.setHeader("Cache-Control", "no-store");
      try {
        if (request.method === "GET") {
          serveJson(response, 200, { rules: garage.getProductWarningRules() });
        } else if (request.method === "PUT") {
          serveJson(response, 200, { rules: garage.setProductWarningRules(await readJsonBody(request, 256 * 1024)) });
        } else {
          response.setHeader("Allow", "GET, PUT");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "product-warnings"); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/recommended-brands") {
      response.setHeader("Cache-Control", "no-store");
      try {
        if (request.method === "GET") {
          serveJson(response, 200, { rules: garage.getRecommendedBrandRules() });
        } else if (request.method === "PUT") {
          serveJson(response, 200, { rules: garage.setRecommendedBrandRules(await readJsonBody(request, 256 * 1024)) });
        } else {
          response.setHeader("Allow", "GET, PUT");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "recommended-brands"); }
      return;
    }

    if (url.pathname === "/api/ui-preferences/product-card-price") {
      response.setHeader("Cache-Control", "no-store");
      try {
        if (request.method === "GET") {
          serveJson(response, 200, garage.getProductCardPriceSettings());
        } else if (request.method === "PUT") {
          serveJson(response, 200, garage.setProductCardPriceSettings(await readJsonBody(request, 16 * 1024)));
        } else {
          response.setHeader("Allow", "GET, PUT");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) { serveGarageError(response, error, reportError, "product-card-price"); }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/garage/vehicles") {
      try {
        serveJson(response, 200, { vehicles: garage.listVehicles(url.searchParams.get("search") ?? "") });
      } catch (error) { serveGarageError(response, error, reportError, "list-garage-vehicles"); }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/garage/vehicles") {
      try {
        serveJson(response, 201, { vehicle: garage.createVehicle(garagePayload(await readJsonBody(request)).name) });
      } catch (error) { serveGarageError(response, error, reportError, "create-garage-vehicle"); }
      return;
    }

    const vehicleMatch = /^\/api\/garage\/vehicles\/([0-9a-f-]{36})(?:\/(items|refresh|groups|cart-offers))?$/.exec(url.pathname);
    if (vehicleMatch) {
      const [, vehicleId, action] = vehicleMatch;
      try {
        if (!action && request.method === "GET") {
          serveJson(response, 200, { vehicle: garage.getVehicle(vehicleId) });
          return;
        }
        if (!action && request.method === "PATCH") {
          const payload = garagePayload(await readJsonBody(request));
          serveJson(response, 200, { vehicle: garage.renameVehicle(vehicleId, payload.revision, payload.name) });
          return;
        }
        if (!action && request.method === "DELETE") {
          const payload = garagePayload(await readJsonBody(request));
          garage.deleteVehicle(vehicleId, payload.revision);
          serveJson(response, 204, null);
          return;
        }
        if (action === "items" && request.method === "POST") {
          const payload = garagePayload(await readJsonBody(request));
          const item = garage.addOffer(vehicleId, payload.vehicleRevision, payload.offerId, payload.markupPercent, payload.requiredQuantity, payload.duplicateStrategy, payload.groupId);
          serveJson(response, "duplicate" in item ? 409 : 201, "duplicate" in item ? { duplicate: item.duplicate } : { item });
          return;
        }
        if (action === "groups" && request.method === "POST") {
          const payload = garagePayload(await readJsonBody(request));
          serveJson(response, 201, { group: garage.createGroup(vehicleId, payload.vehicleRevision, payload.name) });
          return;
        }
        if ((action === "refresh" || action === "cart-offers") && request.method === "POST") {
          const payload = garagePayload(await readJsonBody(request));
          const controller = new AbortController();
          response.once("close", () => controller.abort(new Error("Client disconnected")));
          const result = action === "cart-offers"
            ? await garage.prepareCartOffers(vehicleId, payload.revision, payload.itemId, controller.signal, cart.registerOffer.bind(cart))
            : { vehicle: await garage.refreshVehicle(vehicleId, payload.revision, controller.signal) };
          if (!controller.signal.aborted) serveJson(response, 200, result);
          return;
        }
      } catch (error) { serveGarageError(response, error, reportError, "garage-vehicle"); return; }
    }

    const groupMatch = /^\/api\/garage\/vehicles\/([0-9a-f-]{36})\/groups\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (groupMatch && request.method === "PATCH") {
      try {
        const payload = garagePayload(await readJsonBody(request));
        serveJson(response, 200, { group: garage.renameGroup(groupMatch[1], groupMatch[2], payload.vehicleRevision, payload.name) });
        return;
      } catch (error) { serveGarageError(response, error, reportError, "garage-group"); return; }
    }
    if (groupMatch && request.method === "DELETE") {
      try {
        const payload = garagePayload(await readJsonBody(request));
        garage.deleteGroup(groupMatch[1], groupMatch[2], payload.vehicleRevision);
        serveJson(response, 204, null);
        return;
      } catch (error) { serveGarageError(response, error, reportError, "garage-group"); return; }
    }

    const itemMatch = /^\/api\/garage\/items\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (itemMatch) {
      try {
        const payload = garagePayload(await readJsonBody(request));
        if (request.method === "PATCH") {
          serveJson(response, 200, { item: garage.updateItem(itemMatch[1], payload.revision, payload.requiredQuantity, payload.comment, payload.groupId) });
          return;
        }
        if (request.method === "DELETE") {
          garage.deleteItem(itemMatch[1], payload.revision);
          serveJson(response, 204, null);
          return;
        }
      } catch (error) { serveGarageError(response, error, reportError, "garage-item"); return; }
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/sessions/validate") {
      const controller = new AbortController();
      const abortValidation = () => {
        if (!response.writableEnded) {
          controller.abort(new Error("Client disconnected"));
        }
      };
      response.once("close", abortValidation);

      try {
        const { article, suppliers } = parseSessionValidationPayload(await readJsonBody(request));
        serveJson(response, 200, await application.validateSupplierSessions(article, suppliers, controller.signal));
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error instanceof RequestBodyError) {
            serveJson(response, error.statusCode, { message: error.message });
          } else {
            reportError({ operation: "validate-supplier-sessions", category: classifyOperationalError(error) });
            serveJson(response, 500, { message: "Supplier session validation failed" });
          }
        }
      } finally {
        response.removeListener("close", abortValidation);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/rossko/authorize") {
      await serveAuthorization(request, response, application.authorizeRossko.bind(application), "authorize-rossko", reportError, parseRosskoApiCredentials, () => cart.clearSupplierRefreshIssues("rossko"));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/rossko/logout") {
      serveJson(response, 200, { session: application.logoutRossko() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/armtek/authorize") {
      await serveAuthorization(request, response, application.authorizeArmtek.bind(application), "authorize-armtek", reportError, parseCredentials, () => cart.clearSupplierRefreshIssues("armtek"));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/armtek/logout") {
      serveJson(response, 200, { session: application.logoutArmtek() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/part-kom/authorize") {
      await serveAuthorization(request, response, application.authorizePartKom.bind(application), "authorize-part-kom", reportError, parseCredentials, () => cart.clearSupplierRefreshIssues("part-kom"));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/part-kom/logout") {
      serveJson(response, 200, { session: application.logoutPartKom() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/stparts/authorize") {
      await serveAuthorization(request, response, application.authorizeStparts.bind(application), "authorize-stparts", reportError, parseCredentials);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/stparts/logout") {
      serveJson(response, 200, { session: application.logoutStparts() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/autopiter/authorize") {
      await serveAuthorization(request, response, application.authorizeAutopiter.bind(application), "authorize-autopiter", reportError, parseCredentials, () => cart.clearSupplierRefreshIssues("autopiter"));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/autopiter/logout") {
      serveJson(response, 200, { session: application.logoutAutopiter() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/forum-auto/authorize") {
      await serveAuthorization(request, response, application.authorizeForumAuto.bind(application), "authorize-forum-auto", reportError, parseCredentials, () => cart.clearSupplierRefreshIssues("forum-auto"));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/forum-auto/logout") {
      serveJson(response, 200, { session: application.logoutForumAuto() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/motordetal/authorize") {
      await serveAuthorization(request, response, application.authorizeMotorDetal.bind(application), "authorize-motordetal", reportError, parseCredentials);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/motordetal/logout") {
      serveJson(response, 200, { session: application.logoutMotorDetal() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/mladov/authorize") {
      await serveAuthorization(request, response, application.authorizeMladov.bind(application), "authorize-mladov", reportError, parseCredentials);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/suppliers/mladov/logout") {
      serveJson(response, 200, { session: application.logoutMladov() });
      return;
    }

    const monitoringMatch = request.method === "PUT"
      ? /^\/api\/suppliers\/([a-z-]+)\/monitoring$/.exec(url.pathname)
      : null;
    if (monitoringMatch) {
      const supplier = monitoringMatch[1] as SupplierId;
      if (!supplierIds.includes(supplier)) {
        serveJson(response, 404, { message: "Unknown supplier" });
        return;
      }
      if (!application.setSupplierMonitoring) {
        serveJson(response, 501, { message: "Supplier monitoring is unavailable" });
        return;
      }
      try {
        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body) || typeof (body as { monitored?: unknown }).monitored !== "boolean") {
          serveJson(response, 400, { message: "Field 'monitored' must be a boolean" });
          return;
        }
        const session = application.setSupplierMonitoring(supplier, (body as { monitored: boolean }).monitored);
        serveJson(response, 200, { session });
      } catch (error) {
        if (error instanceof RequestBodyError) {
          serveJson(response, error.statusCode, { message: error.message });
        } else {
          reportError({ operation: "set-supplier-monitoring", category: classifyOperationalError(error) });
          serveJson(response, 500, { message: "Failed to update supplier monitoring" });
        }
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/search") {
      if (url.searchParams.get("stream") !== "once") {
        response.writeHead(204);
        response.end();
        return;
      }

      const article = url.searchParams.get("article")?.trim();
      const mode = url.searchParams.get("mode");
      const brand = url.searchParams.get("brand")?.trim();
      const supplierValues = url.searchParams.getAll("supplier");
      const suppliers = supplierValues.length ? parseSupplierIds(supplierValues) : undefined;

      if (!article) {
        serveJson(response, 400, { message: "Query parameter article is required" });
        return;
      }
      if (article.length > articleLengthLimit) {
        serveJson(response, 400, { message: `Query parameter article must not exceed ${articleLengthLimit} characters` });
        return;
      }
      if (mode !== null && mode !== "analogs" && mode !== "brands") {
        serveJson(response, 400, { message: "Query parameter mode is invalid" });
        return;
      }
      if (mode === "analogs" && !brand) {
        serveJson(response, 400, { message: "Query parameter brand is required for analog search" });
        return;
      }
      if (brand && brand.length > articleLengthLimit) {
        serveJson(response, 400, { message: `Query parameter brand must not exceed ${articleLengthLimit} characters` });
        return;
      }

      response.writeHead(200, {
        ...securityHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const controller = new AbortController();
      request.on("close", () => controller.abort(new Error("Client disconnected")));

      try {
        const query: SupplierSearchQuery = mode === "analogs"
          ? { mode, article, brand: brand!, suppliers }
          : mode === "brands"
            ? { mode, article, suppliers }
            : { article, suppliers };
        await application.streamSearch(query, (event) => {
          if (auth?.enabled && readCurrentUser) {
            const current = readCurrentUser();
            if (!current || current.id !== authenticatedUser?.id || (!current.isAdmin && !current.permissions.includes("markup"))) {
              controller.abort(new Error("Session revoked"));
              return;
            }
          }
          if (event.type === "result") {
            const offerId = garage.registerSearchOffer(event.result);
            const cartAvailable = cart.registerOffer(offerId, event.result);
            writeSseEvent(response, { ...event, offerId, cartAvailable });
            return;
          }
          writeSseEvent(response, event);
        }, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted && !response.destroyed) {
          reportError({ operation: "stream-search", category: classifyOperationalError(error) });
          writeSseEvent(response, { type: "fatal_error", message: "Search failed" });
        }
      } finally {
        response.end();
      }
      return;
    }

    if (request.method === "GET") {
      await serveStatic(url.pathname, response, resolvedPublicDir);
      return;
    }

    serveJson(response, 405, { message: "Method not allowed" });
  });
  // Keep 1C worker and reverse-proxy sockets alive across multi-second 1C queries.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  server.once("close", () => {
    shutdownController.abort();
    auth?.setAutoLogoutListener(null);
    auth?.setBeforeManualLogoutListener(null);
    garage.close(); cart.close(); cancellations.close(); repairs.close(); nomenclature.close(); supplierOrderNotes.close(); supplierCounterparties.close(); importedSupplierOrders.close(); salaryOfficialStore.close(); reminders.close(); tasks.close(); auth?.close();
  });
  return server;
}
