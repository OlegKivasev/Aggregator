import { CartError, type CartRefreshIssue, type RealOrderGateway, type RefreshedPurchaseLine } from "../purchasing/cart-application-service.ts";
import type { CheckoutDetails, OrderChoices, OrderSupplier, RosskoOrderChoices } from "../purchasing/order-contract.ts";
import { getPurchaseReference, samePurchaseOffer, type PurchaseLine } from "../purchasing/purchase-offer.ts";
import type { SupplierSessionManager } from "../session/session-manager.ts";
import type { NormalizedSearchResult, SearchStreamEvent, SupplierSearchQuery } from "../types.ts";
import { SupplierAuthError, SupplierIntegrationError, SupplierTimeoutError } from "../suppliers/errors.ts";
import { listArmtekOrderHistory, placeArmtekOrder } from "../suppliers/armtek/armtek-order.ts";
import { resolveArmtekConfig } from "../suppliers/armtek/armtek-api-adapter.ts";
import { listForumAutoOrderHistory, placeForumAutoOrder, verifyForumAutoCredentials } from "../suppliers/forum-auto/forum-auto-api-adapter.ts";
import { getPartKomOrderChoices, listPartKomOrderHistory, placePartKomOrder } from "../suppliers/part-kom/part-kom-order.ts";
import { getRosskoOrderChoices, listRosskoOrderHistory, placeRosskoOrder } from "../suppliers/rossko/rossko-api-adapter.ts";
import { ambiguousOrderPosition, type OrderHistory, type OrderHistoryOrder, type SupplierOrderHistoryQuery } from "../purchasing/order-history-contract.ts";
import { historyDate } from "../purchasing/order-history-values.ts";
import { createBoundedAbortSignal } from "../abort.ts";
import type { SupplierCredentialRepository, StoredSupplierCredentials } from "../session/encrypted-credential-store.ts";
import { decodeRosskoApiCredentials } from "./supplier-session-service.ts";
import { parseRosskoOrderSettings, RosskoOrderSettingsValidationError, type RosskoOrderSettings, type RosskoOrderSettingsState } from "../purchasing/rossko-order-settings.ts";
import type { ArmtekCredentials, AutopiterCredentials, RosskoApiCredentials } from "../types.ts";
import { AutopiterApiAdapter } from "../suppliers/autopiter/autopiter-api-adapter.ts";

const validPhone = (value: unknown): value is string => typeof value === "string" && /^[+\d()\s-]{6,40}$/.test(value);
const sameText = (left: string, right: string): boolean => left.trim().toLocaleUpperCase() === right.trim().toLocaleUpperCase();
const supplierNames: Record<OrderSupplier, string> = { armtek: "Armtek", "part-kom": "PartKOM", "forum-auto": "Forum Auto", rossko: "Rossko", autopiter: "Автопитер" };
type RefreshedOffer = Pick<PurchaseLine, "result" | "reference">;

function hasRequiredStock(offer: NormalizedSearchResult, quantity: number): offer is NormalizedSearchResult & { quantity: number } {
  return typeof offer.quantity === "number" && Number.isSafeInteger(offer.quantity) && offer.quantity >= quantity;
}

function selectPartKomOffer(line: PurchaseLine, matches: RefreshedOffer[]): RefreshedOffer | undefined {
  const current = line.result;
  const sameArticleAndDelivery = (left: NormalizedSearchResult, right: NormalizedSearchResult) => sameText(left.article, right.article)
    && left.deliveryDate === right.deliveryDate && (left.deliveryDateTo ?? null) === (right.deliveryDateTo ?? null)
    && left.deliveryDateApproximate === right.deliveryDateApproximate;
  const sameWarehouseAndReturns = matches.filter(({ result }) => sameText(result.warehouse ?? "", current.warehouse ?? "")
    && (result.isReturnable === false) === (current.isReturnable === false));
  if (sameWarehouseAndReturns.length <= 1) return sameWarehouseAndReturns[0];

  const savedTerms = sameWarehouseAndReturns.filter(({ result }) => sameArticleAndDelivery(current, result));
  const candidates = savedTerms.length ? savedTerms : sameWarehouseAndReturns;
  if (!savedTerms.length && candidates.some(({ result }) => !sameArticleAndDelivery(candidates[0].result, result))) return undefined;

  let best = candidates[0];
  for (const candidate of candidates) {
    if (!hasRequiredStock(candidate.result, line.quantity)) continue;
    if (!hasRequiredStock(best.result, line.quantity) || candidate.result.price < best.result.price
      || (candidate.result.price === best.result.price && candidate.result.quantity > best.result.quantity)) best = candidate;
  }
  return best;
}

export function allowedRosskoOrderChoices(options: RosskoOrderChoices): RosskoOrderChoices {
  const deliveries = options.deliveries.filter((item) => item.addressId !== null);
  const payments = options.payments.filter((item) => /безнал|банковск\S*\s+(?:плат[её]ж|перевод)|через\s+банк|перечислен|расч[её]тн\S*\s+сч[её]т/i.test(item.label)
    && !/(?:^|[^\p{L}])наличн|карт|эквайр|онлайн/iu.test(item.label));
  if (!deliveries.length) throw new SupplierIntegrationError("Rossko has no delivery address", {
    publicMessage: "Rossko не предложил доставку по адресу. Заказ не отправлен.",
  });
  if (!payments.length) throw new SupplierIntegrationError("Rossko has no bank transfer payment", {
    publicMessage: "Rossko не предложил оплату банковским переводом. Заказ не отправлен.",
  });
  return { ...options, deliveries, payments };
}

interface RosskoOrderConfiguration {
  buyerName?: string;
  contactName?: string;
  contactPhone?: string;
  deliveryAddressId?: string;
}

export function resolveRosskoOrderDefaults(options: RosskoOrderChoices, config: RosskoOrderConfiguration): NonNullable<CheckoutDetails["rossko"]> {
  const buyerName = config.buyerName?.trim();
  const name = config.contactName?.trim();
  const phone = config.contactPhone?.trim();
  if (!buyerName || !name || name.length > 100 || !validPhone(phone)) {
    throw new CartError("Настройте покупателя, контактное лицо и телефон для заказа Rossko.", 503);
  }
  const allowed = allowedRosskoOrderChoices(options);
  const companies = allowed.companies.filter((item) => sameText(item.label, buyerName));
  if (companies.length !== 1) throw new SupplierIntegrationError("Rossko buyer is missing or ambiguous", {
    publicMessage: "Rossko не подтвердил заданного покупателя. Заказ не отправлен.",
  });
  const payments = allowed.payments.filter((item) => /через\s+банк/iu.test(item.label));
  const bankPayments = payments.length ? payments : allowed.payments;
  if (bankPayments.length !== 1) throw new SupplierIntegrationError("Rossko bank payment is ambiguous", {
    publicMessage: "Rossko предложил несколько вариантов оплаты через банк. Заказ не отправлен.",
  });
  const deliveries = config.deliveryAddressId
    ? allowed.deliveries.filter((item) => item.addressId === config.deliveryAddressId)
    : allowed.deliveries;
  if (deliveries.length !== 1) throw new SupplierIntegrationError("Rossko delivery address is ambiguous", {
    publicMessage: "Rossko предложил несколько адресов доставки. Укажите адрес для заказа.",
  });
  return { deliveryId: deliveries[0].id, addressId: deliveries[0].addressId, paymentId: bankPayments[0].id,
    companyId: companies[0].id, name, phone, deliveryParts: false };
}

function configuredRosskoOrderDefaults(options: RosskoOrderChoices): NonNullable<CheckoutDetails["rossko"]> {
  return resolveRosskoOrderDefaults(options, {
    buyerName: process.env.ROSSKO_ORDER_BUYER_NAME,
    contactName: process.env.ROSSKO_ORDER_CONTACT_NAME,
    contactPhone: process.env.ROSSKO_ORDER_CONTACT_PHONE,
    deliveryAddressId: process.env.ROSSKO_ORDER_DELIVERY_ADDRESS_ID,
  });
}

function selectedRosskoOrderDetails(options: RosskoOrderChoices, settings: RosskoOrderSettings): NonNullable<CheckoutDetails["rossko"]> {
  const allowed = allowedRosskoOrderChoices(options);
  if (!allowed.companies.some((item) => item.id === settings.companyId)
    || !allowed.deliveries.some((item) => item.id === settings.deliveryId && item.addressId === settings.addressId)
    || !allowed.payments.some((item) => item.id === settings.paymentId)) {
    throw new RosskoOrderSettingsValidationError("Rossko больше не подтверждает выбранного покупателя, адрес или оплату. Обновите настройки Rossko.");
  }
  return { deliveryId: settings.deliveryId, addressId: settings.addressId, paymentId: settings.paymentId,
    companyId: settings.companyId, name: settings.contactName, phone: settings.contactPhone, deliveryParts: false };
}

interface InFlightOrderHistory {
  waiters: number;
  controller: AbortController;
  promise: Promise<OrderHistory>;
}

function cloneOrderHistoryOrder(order: OrderHistoryOrder): OrderHistoryOrder {
  return {
    ...order,
    ...(order.receipt ? { receipt: { ...order.receipt } } : {}),
    items: order.items.map((item) => ({
      ...item,
      ...(item[ambiguousOrderPosition] ? { [ambiguousOrderPosition]: true } : {}),
      ...(item.fulfillmentQuantities ? { fulfillmentQuantities: { ...item.fulfillmentQuantities } } : {}),
      ...(item.receipt ? { receipt: { ...item.receipt } } : {}),
    })),
  };
}

function cloneOrderHistory(history: OrderHistory): OrderHistory {
  return {
    limited: history.limited,
    orders: history.orders.map(cloneOrderHistoryOrder),
  };
}

export class RealOrderApplicationService implements RealOrderGateway {
  private readonly sessions: SupplierSessionManager;
  private readonly search: (query: SupplierSearchQuery, emit: (event: SearchStreamEvent) => void, signal: AbortSignal) => Promise<void>;
  private readonly credentialRepository: SupplierCredentialRepository | null;
  private readonly autopiter: AutopiterApiAdapter;
  private readonly historyInFlight = new Map<string, InFlightOrderHistory>();
  private readonly historyTail = new Map<string, Promise<void>>();

  constructor(sessions: SupplierSessionManager,
    search: (query: SupplierSearchQuery, emit: (event: SearchStreamEvent) => void, signal: AbortSignal) => Promise<void>,
    credentialRepository: SupplierCredentialRepository | null = null, autopiter = new AutopiterApiAdapter()) {
    this.sessions = sessions;
    this.search = search;
    this.credentialRepository = credentialRepository;
    this.autopiter = autopiter;
  }

  private rosskoCredentialsRecord(credentials: RosskoApiCredentials): StoredSupplierCredentials | null {
    const stored = this.credentialRepository?.get("rossko") ?? null;
    const keys = decodeRosskoApiCredentials(stored);
    return keys?.key1 === credentials.key1 && keys.key2 === credentials.key2 ? stored : null;
  }

  private rosskoOrderDetails(options: RosskoOrderChoices, credentials: RosskoApiCredentials): NonNullable<CheckoutDetails["rossko"]> {
    const settings = this.rosskoCredentialsRecord(credentials)?.rosskoOrder;
    if (!settings) return configuredRosskoOrderDefaults(options);
    try { return selectedRosskoOrderDetails(options, settings); }
    catch (error) {
      if (error instanceof RosskoOrderSettingsValidationError) throw new CartError(error.message, 409);
      throw error;
    }
  }

  private async rosskoSettings(signal: AbortSignal, update?: RosskoOrderSettings): Promise<RosskoOrderSettingsState> {
    const parsed = update ?? null;
    const operation = this.sessions.beginOperation("rossko", signal);
    try {
      operation.signal.throwIfAborted();
      const credentials = this.sessions.getRosskoApiCredentials();
      if (!credentials || !this.sessions.getSession("rossko").authorized) throw new SupplierAuthError("Rossko API keys are missing");
      const choices = allowedRosskoOrderChoices(await getRosskoOrderChoices(credentials, operation.signal));
      if (!choices.companies.length) throw new SupplierIntegrationError("Rossko returned no buyers", {
        publicMessage: "Rossko не вернул покупателей. Заполните реквизиты в личном кабинете Rossko и обновите данные.",
      });
      operation.signal.throwIfAborted();
      if (!operation.isCurrent()) throw new SupplierAuthError("Rossko session changed");
      const stored = this.rosskoCredentialsRecord(credentials);
      if (parsed) {
        selectedRosskoOrderDetails(choices, parsed);
        if (!stored || !this.credentialRepository) throw new CartError("Повторно подключите Rossko перед сохранением настроек заказа.", 409);
        this.credentialRepository.set("rossko", { ...stored, rosskoOrder: parsed });
      }
      return { choices, settings: parsed ?? stored?.rosskoOrder ?? null, persistent: this.credentialRepository?.persistent() ?? false };
    } finally { operation.dispose(); }
  }

  getRosskoOrderSettings(signal: AbortSignal): Promise<RosskoOrderSettingsState> { return this.rosskoSettings(signal); }
  saveRosskoOrderSettings(settings: unknown, signal: AbortSignal): Promise<RosskoOrderSettingsState> {
    return this.rosskoSettings(signal, parseRosskoOrderSettings(settings));
  }

  async partKomOrderHistory(archive: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    const credentials = this.sessions.getPartKomCredentials();
    if (!credentials) throw new SupplierAuthError("PartKOM API credentials are missing");
    return listPartKomOrderHistory(credentials, archive, signal);
  }

  private runHistorySerialized(
    accountKey: string,
    timeoutMs: number,
    loader: (signal: AbortSignal) => Promise<OrderHistory>,
    signal: AbortSignal,
  ): Promise<OrderHistory> {
    const previous = this.historyTail.get(accountKey) ?? Promise.resolve();
    let releaseTurn!: () => void;
    const turn = new Promise<void>((resolve) => { releaseTurn = resolve; });
    const nextTail = previous.then(() => turn);
    this.historyTail.set(accountKey, nextTail);

    const waitForTurn = () => {
      if (signal.aborted) return Promise.reject(signal.reason);
      return new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        previous.then(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    };

    return (async () => {
      try {
        await waitForTurn();
        signal.throwIfAborted();
        const bounded = createBoundedAbortSignal(signal, timeoutMs, "Supplier order history timed out");
        try {
          return await loader(bounded.signal);
        } catch (error) {
          if (bounded.signal.aborted) throw bounded.signal.reason;
          throw error;
        } finally {
          bounded.dispose();
        }
      } finally {
        releaseTurn();
        if (this.historyTail.get(accountKey) === nextTail) {
          this.historyTail.delete(accountKey);
        }
      }
    })();
  }

  private awaitInFlightHistory(entry: InFlightOrderHistory, signal: AbortSignal): Promise<OrderHistory> {
    if (signal.aborted) return Promise.reject(signal.reason);
    entry.waiters++;
    let released = false;
    const release = (abortReason?: unknown) => {
      if (released) return;
      released = true;
      entry.waiters--;
      if (entry.waiters === 0 && abortReason !== undefined && !entry.controller.signal.aborted) {
        entry.controller.abort(abortReason);
      }
    };
    return new Promise<OrderHistory>((resolve, reject) => {
      const onAbort = () => {
        release(signal.reason);
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      entry.promise.then(
        (history) => {
          signal.removeEventListener("abort", onAbort);
          release();
          resolve(cloneOrderHistory(history));
        },
        (error) => {
          signal.removeEventListener("abort", onAbort);
          release();
          reject(error);
        },
      );
    });
  }

  private loadSerializedOrderHistory(
    accountKey: string,
    requestKey: string,
    timeoutMs: number,
    loader: (signal: AbortSignal) => Promise<OrderHistory>,
    signal: AbortSignal,
  ): Promise<OrderHistory> {
    let entry = this.historyInFlight.get(requestKey);
    if (!entry) {
      const controller = new AbortController();
      const promise = this.runHistorySerialized(accountKey, timeoutMs, loader, controller.signal)
        .finally(() => {
          if (this.historyInFlight.get(requestKey) === entry) {
            this.historyInFlight.delete(requestKey);
          }
        });
      promise.catch(() => {});
      entry = { waiters: 0, controller, promise };
      this.historyInFlight.set(requestKey, entry);
    }
    return this.awaitInFlightHistory(entry, signal);
  }

  private loadArmtekOrderHistory(credentials: ArmtekCredentials, from: string, to: string, signal: AbortSignal): Promise<OrderHistory> {
    const accountKey = JSON.stringify(["armtek", credentials.login, credentials.password]);
    const requestKey = JSON.stringify(["armtek", credentials.login, credentials.password, from, to]);
    return this.loadSerializedOrderHistory(
      accountKey,
      requestKey,
      45_000,
      (boundedSignal) => listArmtekOrderHistory(credentials, from, to, boundedSignal),
      signal,
    );
  }

  private loadAutopiterOrderHistory(credentials: AutopiterCredentials, from: string, to: string, signal: AbortSignal): Promise<OrderHistory> {
    const accountKey = JSON.stringify(["autopiter", credentials.login, credentials.password]);
    const requestKey = JSON.stringify(["autopiter", credentials.login, credentials.password, from, to]);
    return this.loadSerializedOrderHistory(
      accountKey,
      requestKey,
      60_000,
      (boundedSignal) => this.autopiter.orderHistory(from, to, boundedSignal, this.sessions),
      signal,
    );
  }

  async supplierOrderHistory(query: SupplierOrderHistoryQuery, signal: AbortSignal): Promise<OrderHistory> {
    signal.throwIfAborted();
    if (query.supplier === "armtek") {
      const credentials = this.sessions.getArmtekCredentials();
      if (!credentials) throw new SupplierAuthError("Armtek API credentials are missing");
      // The 45s timeout starts inside runHistorySerialized after the FIFO queue turn begins.
      return await this.loadArmtekOrderHistory(credentials, query.from, query.to, signal);
    }
    if (query.supplier === "autopiter") {
      if (historyDate(query.from) !== query.from || historyDate(query.to) !== query.to || query.from > query.to || Date.parse(query.to) - Date.parse(query.from) > 92 * 86_400_000) {
        throw new SupplierIntegrationError("Autopiter history period is invalid");
      }
      const credentials = this.sessions.getAutopiterCredentials();
      if (!credentials) throw new SupplierAuthError("Autopiter credentials are not configured");
      // Deduplicate identical requests and serialize different periods per Autopiter account
      // so background monitoring and UI history never collide on the same session.
      return await this.loadAutopiterOrderHistory(credentials, query.from, query.to, signal);
    }
    const bounded = createBoundedAbortSignal(signal, 35_000, "Supplier order history timed out");
    try {
      if (query.supplier === "forum-auto") {
        const credentials = this.sessions.getForumAutoCredentials();
        if (!credentials) throw new SupplierAuthError("Forum-Auto API credentials are missing");
        return await listForumAutoOrderHistory(credentials, bounded.signal);
      }
      const credentials = this.sessions.getRosskoApiCredentials();
      if (!credentials) throw new SupplierAuthError("Rossko API credentials are missing");
      return await listRosskoOrderHistory(credentials, bounded.signal, query.period);
    } catch (error) {
      if (bounded.signal.aborted) throw bounded.signal.reason;
      throw error;
    } finally { bounded.dispose(); }
  }

  async refresh(lines: PurchaseLine[], signal: AbortSignal): Promise<RefreshedPurchaseLine[]> {
    signal.throwIfAborted();
    const found = new Map<string, { offers: RefreshedOffer[]; issue?: CartRefreshIssue }>();
    interface RefreshJob {
      key: string;
      supplier: OrderSupplier;
      article: string;
      lines: PurchaseLine[];
    }
    const jobsByKey = new Map<string, RefreshJob>();
    const groupsBySupplier = new Map<OrderSupplier, { supplier: OrderSupplier; jobs: RefreshJob[]; next: number; active: number }>();
    for (const line of lines) {
      const supplier = line.reference.supplier;
      const key = JSON.stringify([supplier, line.result.article]);
      let job = jobsByKey.get(key);
      if (!job) {
        job = { key, supplier, article: line.result.article, lines: [] };
        jobsByKey.set(key, job);
        let group = groupsBySupplier.get(supplier);
        if (!group) {
          group = { supplier, jobs: [], next: 0, active: 0 };
          groupsBySupplier.set(supplier, group);
        }
        group.jobs.push(job);
      }
      job.lines.push(line);
    }
    const groups = [...groupsBySupplier.values()];
    let cursor = 0;
    const takeNext = () => {
      for (let checked = 0; checked < groups.length; checked++) {
        const group = groups[cursor];
        cursor = (cursor + 1) % groups.length;
        // Autopiter owns session recovery across parallel price calls; Armtek enforces strict per-login concurrency limits.
        const limit = group.supplier === "autopiter" || group.supplier === "armtek" ? 1 : 2;
        if (group.next >= group.jobs.length || group.active >= limit) continue;
        group.active++;
        return { group, job: group.jobs[group.next++] };
      }
      return null;
    };
    const controller = new AbortController();
    const refreshSignal = AbortSignal.any([signal, controller.signal]);
    const lookup = async (job: RefreshJob) => {
      const offers: RefreshedOffer[] = [];
      let status: string | null = null;
      let hasArticleVariants = false;
      const failed = (message: string, keepOffers = false): void => {
        found.set(job.key, { offers: keepOffers ? offers : [], issue: { reason: "check_failed", message } });
      };
      const brandMap = new Map<string, string>();
      for (const item of job.lines) {
        const trimmed = item.result.brand.trim();
        if (!trimmed) continue;
        const normalized = trimmed.toLocaleUpperCase();
        if (!brandMap.has(normalized)) brandMap.set(normalized, trimmed);
      }
      const brands = [...brandMap.values()];
      let partKomMakerId: string | undefined;
      if (job.supplier === "part-kom") {
        const makerIds = new Set(job.lines
          .map((item) => item.reference.supplier === "part-kom" ? item.reference.makerId : "")
          .filter(Boolean));
        if (makerIds.size === 1) partKomMakerId = [...makerIds][0];
      }
      try {
        await this.search({
          article: job.article,
          suppliers: [job.supplier],
          preserveArticleSuffix: true,
          ...(brands.length ? { brands } : {}),
          ...(partKomMakerId ? { partKomMakerId } : {}),
        }, (event) => {
          if (event.type === "search_started" && event.articleVariants?.length) {
            hasArticleVariants = true;
          } else if (event.type === "result") {
            const reference = getPurchaseReference(event.result);
            if (reference) offers.push({ result: event.result, reference });
          } else if (event.type === "supplier_status" && event.supplier === job.supplier) status = event.status;
        }, refreshSignal);
        refreshSignal.throwIfAborted();
        if (status === "completed") found.set(job.key, { offers });
        else if (status === "auth_error") failed(`Не удалось проверить товар: требуется авторизация ${supplierNames[job.supplier]}.`);
        else if (status === "timeout") failed("Не удалось проверить товар: поставщик не ответил вовремя.", hasArticleVariants);
        else failed("Не удалось проверить товар у поставщика.", hasArticleVariants);
      } catch (error) {
        refreshSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) failed(`Не удалось проверить товар: требуется авторизация ${supplierNames[job.supplier]}.`);
        else if (error instanceof SupplierTimeoutError) failed("Не удалось проверить товар: поставщик не ответил вовремя.", hasArticleVariants);
        else if (error instanceof SupplierIntegrationError) failed("Не удалось проверить товар у поставщика.", hasArticleVariants);
        else throw error;
      }
    };
    // A shared bounded pool lets all suppliers make progress concurrently while capping per-supplier concurrency.
    const workers = Array.from({ length: Math.min(6, jobsByKey.size) }, async () => {
      while (true) {
        refreshSignal.throwIfAborted();
        const next = takeNext();
        if (!next) return;
        try { await lookup(next.job); }
        catch (error) { controller.abort(error); throw error; }
        finally { next.group.active--; }
      }
    });
    try { await Promise.all(workers); }
    catch (error) {
      controller.abort(error);
      await Promise.allSettled(workers);
      signal.throwIfAborted();
      throw error;
    }
    refreshSignal.throwIfAborted();
    return lines.map((line) => {
      const lookup = found.get(JSON.stringify([line.reference.supplier, line.result.article]));
      if (!lookup) throw new Error("Cart offer refresh result is missing");
      const matches = lookup.offers.filter((offer) => samePurchaseOffer(line, offer));
      const offer = matches.length <= 1 ? matches[0] : line.reference.supplier === "part-kom" ? selectPartKomOffer(line, matches) : undefined;
      if (!offer) {
        if (lookup.issue) return { ...line, refreshIssue: lookup.issue };
        return { ...line, refreshIssue: matches.length
          ? { reason: "check_failed", message: "Найдено несколько подходящих предложений. Товар недоступен для заказа." }
          : { reason: "not_found", message: "Товара больше нет у поставщика." } };
      }
      if (!hasRequiredStock(offer.result, line.quantity)) {
        return { ...line, refreshIssue: { reason: "insufficient_stock", message: "У поставщика недостаточно товара для этого количества." } };
      }
      return { id: line.id, quantity: line.quantity, result: offer.result, reference: offer.reference };
    });
  }

  async choices(suppliers: OrderSupplier[], signal: AbortSignal): Promise<OrderChoices> {
    signal.throwIfAborted();
    const result: OrderChoices = {};
    if (suppliers.includes("rossko")) {
      const credentials = this.sessions.getRosskoApiCredentials();
      if (!credentials) throw new SupplierAuthError("Rossko API keys are missing");
      result.rossko = allowedRosskoOrderChoices(await getRosskoOrderChoices(credentials, signal));
      this.rosskoOrderDetails(result.rossko, credentials);
    }
    if (suppliers.includes("part-kom")) {
      const credentials = this.sessions.getPartKomCredentials();
      if (!credentials) throw new SupplierAuthError("PartKOM API credentials are missing");
      result.partKom = getPartKomOrderChoices();
    }
    return result;
  }

  async prepare(supplier: OrderSupplier, lines: PurchaseLine[], details: CheckoutDetails, signal: AbortSignal) {
    signal.throwIfAborted();
    if (supplier === "autopiter") return this.autopiter.prepareOrder(lines, signal, this.sessions);
    if (supplier === "armtek") {
      const credentials = this.sessions.getArmtekCredentials();
      if (!credentials) throw new SupplierAuthError("Armtek credentials are missing");
      if (lines.some((line) => line.reference.supplier !== supplier || !line.reference.keyzak)) {
        throw new SupplierIntegrationError("Armtek order reference is invalid");
      }
      await resolveArmtekConfig(credentials, signal);
      return (_attemptId: string, orderSignal: AbortSignal) => placeArmtekOrder(lines, credentials, orderSignal);
    }
    if (supplier === "forum-auto") {
      const credentials = this.sessions.getForumAutoCredentials();
      if (!credentials) throw new SupplierAuthError("Forum-Auto credentials are missing");
      if (lines.length !== 1 || lines[0].reference.supplier !== supplier || !lines[0].reference.gid) {
        throw new SupplierIntegrationError("Forum-Auto order reference is invalid");
      }
      await verifyForumAutoCredentials(credentials, undefined, signal);
      return (attemptId: string, orderSignal: AbortSignal) => placeForumAutoOrder(lines[0], credentials, orderSignal, attemptId);
    }
    if (supplier === "part-kom") {
      const credentials = this.sessions.getPartKomCredentials();
      if (!credentials) throw new SupplierAuthError("PartKOM credentials are missing");
      if (lines.length !== 1 || lines[0].reference.supplier !== supplier
        || !Number.isFinite(lines[0].result.price) || lines[0].result.price <= 0) {
        throw new SupplierIntegrationError("PartKOM order reference or price is invalid");
      }
      if (details.partKom?.deliveryId !== "regular") {
        throw new SupplierIntegrationError("PartKOM delivery settings are invalid");
      }
      return (attemptId: string, orderSignal: AbortSignal) => placePartKomOrder(lines[0], credentials, details, attemptId, orderSignal);
    }
    const credentials = this.sessions.getRosskoApiCredentials();
    if (!credentials) throw new SupplierAuthError("Rossko API keys are missing");
    if (lines.some((line) => line.reference.supplier !== supplier || !line.reference.stockId)) {
      throw new SupplierIntegrationError("Rossko order reference is invalid");
    }
    const options = allowedRosskoOrderChoices(await getRosskoOrderChoices(credentials, signal));
    const selected = this.rosskoOrderDetails(options, credentials);
    return (_attemptId: string, orderSignal: AbortSignal) => placeRosskoOrder(lines, credentials, { ...details, rossko: selected }, orderSignal);
  }
}
