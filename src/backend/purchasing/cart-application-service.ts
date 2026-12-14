import { randomUUID } from "node:crypto";
import { SupplierIntegrationError, SupplierTimeoutError } from "../errors.ts";
import type { NormalizedSearchResult } from "../types.ts";
import { getPurchaseReference, purchaseOfferKey, type PurchaseLine, type PurchaseReference } from "./purchase-offer.ts";
import { SqliteCartRepository, type CartTab } from "./sqlite-cart-repository.ts";
import type { CheckoutDetails, OrderChoices, OrderGroupResult, OrderSupplier } from "./order-contract.ts";
import type { OrderHistory } from "./order-history-contract.ts";

export interface CartRefreshIssue {
  reason: "not_found" | "insufficient_stock" | "check_failed";
  message: string;
}

export type RefreshedPurchaseLine = PurchaseLine & { refreshIssue?: CartRefreshIssue };

export interface RealOrderGateway {
  refresh(lines: PurchaseLine[], signal: AbortSignal): Promise<RefreshedPurchaseLine[]>;
  choices(suppliers: OrderSupplier[], signal: AbortSignal): Promise<OrderChoices>;
  prepare(supplier: OrderSupplier, lines: PurchaseLine[], details: CheckoutDetails, signal: AbortSignal):
    Promise<(attemptId: string, signal: AbortSignal) => Promise<OrderGroupResult>>;
}

export class CartError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

function uncertainOrderMessage(supplier: OrderSupplier, error: unknown, lines: PurchaseLine[] = []): string {
  const generic = "Статус заказа не подтверждён. Проверьте его в кабинете поставщика перед повторной попыткой.";
  if (supplier === "part-kom") {
    const line = lines.length === 1 ? lines[0] : null;
    const rawLabel = line ? `${line.result.article} (${line.result.brand})` : "";
    const label = rawLabel.length > 80 ? `${rawLabel.slice(0, 77)}…` : rawLabel;
    const prefix = label ? `PartKOM · ${label}: ` : "PartKOM: ";
    if (error instanceof SupplierTimeoutError) {
      return `${prefix}не ответил вовремя после отправки. Проверьте кабинет поставщика перед повторной попыткой.`;
    }
    if (error instanceof SupplierIntegrationError && error.publicMessage) {
      const detail = error.publicMessage.replace(/^PartKOM\s+/u, "");
      const combined = `${prefix}${detail}`;
      return combined.length <= 290 ? combined : error.publicMessage;
    }
    return `${prefix}статус заказа не подтверждён. Проверьте кабинет поставщика перед повторной попыткой.`;
  }
  if (supplier !== "forum-auto") return generic;
  if (error instanceof SupplierTimeoutError) return "Forum Auto не ответил вовремя после отправки. Проверьте кабинет поставщика перед повторной попыткой.";
  if (error instanceof SupplierIntegrationError && /^forum_auto_fault_\d+$/.test(error.diagnosticCode ?? "")) {
    const code = (error.diagnosticCode ?? "").slice("forum_auto_fault_".length);
    return `Forum Auto вернул ошибку API (код ${code}). Проверьте кабинет поставщика перед повторной попыткой.`;
  }
  if (error instanceof SupplierIntegrationError && error.message === "Forum-Auto order confirmation is incomplete") {
    return error.publicMessage ?? "Ответ Forum Auto не подтвердил выбранный товар. Проверьте кабинет поставщика перед повторной попыткой.";
  }
  return generic;
}

const stock = (result: NormalizedSearchResult): number => typeof result.quantity === "number" && Number.isFinite(result.quantity)
  ? Math.min(1_000_000, Math.floor(result.quantity)) : 0;

function validateTabs(value: unknown): CartTab[] {
  if (!Array.isArray(value) || value.length > 100) throw new CartError("Некорректные вкладки корзины.");
  const tabIds = new Set<string>();
  const itemIds = new Set<string>();
  return value.map((tab: unknown) => {
    if (!tab || typeof tab !== "object" || !("id" in tab) || typeof tab.id !== "string"
      || !/^custom-[0-9a-f-]{36}$/.test(tab.id) || tabIds.has(tab.id)
      || !("name" in tab) || typeof tab.name !== "string" || !tab.name.trim() || tab.name.length > 100
      || !("excludeFromAll" in tab) || typeof tab.excludeFromAll !== "boolean"
      || ("excludeFromIndicator" in tab && tab.excludeFromIndicator !== undefined && typeof tab.excludeFromIndicator !== "boolean")
      || !("itemIds" in tab) || !Array.isArray(tab.itemIds) || tab.itemIds.length > 500) {
      throw new CartError("Некорректные вкладки корзины.");
    }
    tabIds.add(tab.id);
    const ids = tab.itemIds.map((id: unknown) => {
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || itemIds.has(id) || itemIds.size >= 500) {
        throw new CartError("Некорректные товары во вкладках корзины.");
      }
      itemIds.add(id);
      return id;
    });
    const excludeFromIndicator = "excludeFromIndicator" in tab && tab.excludeFromIndicator === true;
    return { id: tab.id, name: tab.name.trim(), excludeFromAll: tab.excludeFromAll, excludeFromIndicator, itemIds: ids };
  });
}

function validateQuantity(value: unknown, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new CartError(`Количество должно быть от 1 до ${Math.max(0, maximum)}.`);
  }
  return value;
}

function normalizeCartSupplier(value: unknown): "all" | PurchaseReference["supplier"] {
  if (value !== "all" && value !== "armtek" && value !== "part-kom" && value !== "forum-auto" && value !== "rossko" && value !== "autopiter") {
    throw new CartError("Выберите вкладку корзины.");
  }
  return value;
}

function selectedOrderLines(lines: PurchaseLine[], scope: "all" | OrderSupplier, itemIds: unknown,
  validationMessage = "Выберите товары для заказа."): PurchaseLine[] {
  if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 500
    || itemIds.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id))
    || new Set(itemIds).size !== itemIds.length) {
    throw new CartError(validationMessage);
  }
  const ids = new Set<string>(itemIds);
  const selected = lines.filter((line) => ids.has(line.id) && (scope === "all" || line.reference.supplier === scope));
  if (selected.length !== ids.size) throw new CartError("Выбранные товары изменились. Проверьте корзину.", 409);
  return selected;
}

const nullableIdentifier = (value: unknown): boolean => value === null
  || typeof value === "string" && value.length > 0 && value.length <= 2000;

function validLine(line: PurchaseLine): boolean {
  return Boolean(line && typeof line.id === "string" && /^[0-9a-f-]{36}$/.test(line.id)
    && line.result && typeof line.result.article === "string" && typeof line.result.brand === "string"
    && line.result.article.length > 0 && line.result.article.length <= 128 && line.result.brand.length > 0 && line.result.brand.length <= 128
    && typeof line.result.title === "string" && Number.isFinite(line.result.price) && line.result.price > 0
    && line.result.title.length <= 4000 && (line.result.warehouse === null || typeof line.result.warehouse === "string" && line.result.warehouse.length <= 2000)
    && Number.isFinite(line.result.price * stock(line.result))
    && line.reference && line.reference.supplier === line.result.supplier
    && (line.reference.supplier === "armtek" && typeof line.reference.keyzak === "string" && /^[\w-]{1,10}$/.test(line.reference.keyzak)
        && (line.reference.returnDays === undefined || Number.isInteger(line.reference.returnDays)
          && line.reference.returnDays >= 0 && line.reference.returnDays <= 9999)
      || line.reference.supplier === "part-kom" && typeof line.reference.makerId === "string" && typeof line.reference.providerId === "string"
        && /^[1-9]\d{0,19}$/.test(line.reference.makerId) && /^[1-9]\d{0,19}$/.test(line.reference.providerId)
      || line.reference.supplier === "forum-auto" && nullableIdentifier(line.reference.warehouse) && line.reference.warehouse === line.result.warehouse
        && (line.reference.gid === undefined || typeof line.reference.gid === "string" && line.reference.gid.length > 0 && line.reference.gid.length <= 2000)
      || line.reference.supplier === "autopiter" && typeof line.reference.detailUid === "string"
        && line.reference.detailUid.length > 0 && line.reference.detailUid.length <= 2000 && !/[\x00-\x1f\x7f]/.test(line.reference.detailUid)
        && typeof line.reference.sellerId === "string" && /^\d{1,10}$/.test(line.reference.sellerId) && Number(line.reference.sellerId) <= 2147483647
      || line.reference.supplier === "rossko" && nullableIdentifier(line.reference.partGuid) && nullableIdentifier(line.reference.stockId))
    && Number.isSafeInteger(line.quantity) && line.quantity >= 1 && line.quantity <= stock(line.result));
}

export class CartApplicationService {
  private readonly repository: SqliteCartRepository;
  private readonly realOrder: RealOrderGateway | null;
  private readonly offers = new Map<string, { line: PurchaseLine; expires: number }>();
  private testing = false;
  private refreshed: { revision: number; expiresById: Map<string, number> } | null = null;
  private readonly refreshIssues = new Map<string, CartRefreshIssue>();
  private readonly controller = new AbortController();

  constructor(repository: SqliteCartRepository, realOrder: RealOrderGateway | null = null) {
    this.repository = repository;
    this.realOrder = realOrder;
  }

  registerOffer(id: string, result: NormalizedSearchResult): boolean {
    const now = Date.now();
    for (const [key, offer] of this.offers) if (offer.expires <= now) this.offers.delete(key);
    const reference = getPurchaseReference(result);
    if (!reference || stock(result) < 1) return false;
    if (reference.supplier === "forum-auto" && !reference.gid) return false;
    const line = { id, result, reference, quantity: 1 };
    if (!validLine(line)) return false;
    if (this.offers.size >= 10_000) this.offers.delete(this.offers.keys().next().value!);
    this.offers.set(id, { line: structuredClone(line), expires: now + 5 * 60_000 });
    return true;
  }

  private load() {
    const cart = this.repository.load();
    if (cart.lines.length > 500 || !cart.lines.every(validLine)) throw new CartError("Корзина содержит повреждённые данные. Обратитесь к администратору.", 500);
    return cart;
  }

  view() {
    const cart = this.load();
    return { revision: cart.revision, items: cart.lines.map(({ id, result, quantity }) => ({ id, result, quantity,
      unavailable: this.refreshIssues.get(id) ?? null })),
      count: cart.lines.reduce((sum, line) => sum + line.quantity, 0),
      total: cart.lines.reduce((sum, line) => sum + line.result.price * line.quantity, 0), testing: this.testing,
      pendingIds: this.repository.pendingLineIds() };
  }

  tabs() {
    const state = this.repository.loadTabs();
    const currentIds = new Set(this.load().lines.map((line) => line.id));
    return { revision: state.revision, tabs: validateTabs(state.tabs).map((tab) => ({ ...tab,
      itemIds: tab.itemIds.filter((id) => currentIds.has(id)) })) };
  }

  saveTabs(payload: Record<string, unknown>) {
    const revision = payload.revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
      throw new CartError("Неверная версия вкладок корзины.");
    }
    const currentIds = new Set(this.load().lines.map((line) => line.id));
    const tabs = validateTabs(payload.tabs).map((tab) => ({ ...tab, itemIds: tab.itemIds.filter((id) => currentIds.has(id)) }));
    if (!this.repository.saveTabs({ revision: revision + 1, tabs }, revision)) {
      throw new CartError("Вкладки изменены в другом профиле. Повторите изменение после обновления корзины.", 409);
    }
    return this.tabs();
  }

  importTabs(payload: Record<string, unknown>) {
    if (payload.version !== 1) throw new CartError("Некорректная версия вкладок корзины.");
    const incoming = validateTabs(payload.tabs);
    const state = this.tabs();
    if (incoming.every((tab) => this.repository.wasTabImported(tab.id))) return state;
    const currentIds = new Set(this.load().lines.map((line) => line.id));
    const assigned = new Set(state.tabs.flatMap((tab) => tab.itemIds));
    for (const tab of incoming) {
      if (state.tabs.some((existing) => existing.id === tab.id) || this.repository.wasTabImported(tab.id)) continue;
      if (state.tabs.length >= 100) throw new CartError("Для переноса старых вкладок освободите место в общей корзине: максимум 100 вкладок.", 409);
      state.tabs.push({ ...tab, itemIds: tab.itemIds.filter((id) => {
        if (!currentIds.has(id) || assigned.has(id)) return false;
        assigned.add(id);
        return true;
      }) });
    }
    if (!this.repository.saveTabs({ ...state, revision: state.revision + 1 }, state.revision, incoming.map((tab) => tab.id))) {
      throw new CartError("Вкладки корзины изменились. Повторите перенос.", 409);
    }
    return this.tabs();
  }

  withArmtekReturnDays(history: OrderHistory): OrderHistory {
    return { ...history, orders: history.orders.map((order) => ({ ...order, items: order.items.map((item) => {
      const returnDays = item.positionId
        ? this.repository.armtekReturnDays(order.number, item.positionId, item.article, item.brand) : null;
      return returnDays === null ? item : { ...item, returnDays };
    }) })) };
  }

  mutate(action: "add" | "update" | "remove", payload: Record<string, unknown>) {
    if (this.testing) throw new CartError("Дождитесь завершения проверки заказа.", 409);
    const cart = this.load();
    if (payload.revision !== cart.revision) throw new CartError("Корзина изменилась. Обновите её и повторите действие.", 409);
    const invalidated = new Set<string>();
    if (action === "add") {
      const additions = payload.offers === undefined ? [payload] : payload.offers;
      if (!Array.isArray(additions) || !additions.length || additions.length > 500
        || additions.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
        throw new CartError("Выберите от 1 до 500 предложений для корзины.");
      }
      for (const addition of additions as Record<string, unknown>[]) {
        const offer = typeof addition.offerId === "string" ? this.offers.get(addition.offerId) : undefined;
        if (!offer || offer.expires <= Date.now()) throw new CartError("Предложение устарело или не поддерживает заказ. Повторите поиск.", 409);
        const existing = cart.lines.find((line) => purchaseOfferKey(line.result, line.reference) === purchaseOfferKey(offer.line.result, offer.line.reference));
        const quantity = validateQuantity(addition.quantity, stock(offer.line.result));
        if (existing) {
          if (this.repository.pendingLineIds().includes(existing.id)) throw new CartError("Статус заказа этой позиции нужно сверить с поставщиком.", 409);
          if (this.refreshIssues.has(existing.id)) throw new CartError("Недоступную позицию можно только удалить из корзины.", 409);
          invalidated.add(existing.id);
          existing.quantity = validateQuantity(existing.quantity + quantity, stock(offer.line.result));
          existing.result = structuredClone(offer.line.result);
          existing.reference = structuredClone(offer.line.reference);
        } else {
          if (cart.lines.length >= 500) throw new CartError("В корзине может быть не больше 500 позиций.");
          cart.lines.push({ ...structuredClone(offer.line), id: randomUUID(), quantity });
        }
      }
    } else {
      const index = cart.lines.findIndex((line) => line.id === payload.id);
      if (index < 0) throw new CartError("Позиция не найдена в корзине.", 404);
      if (this.repository.pendingLineIds().includes(cart.lines[index].id)) throw new CartError("Статус заказа этой позиции нужно сверить с поставщиком.", 409);
      if (action === "update" && this.refreshIssues.has(cart.lines[index].id)) throw new CartError("Недоступную позицию можно только удалить из корзины.", 409);
      if (action === "remove") cart.lines.splice(index, 1);
      else cart.lines[index].quantity = validateQuantity(payload.quantity, stock(cart.lines[index].result));
    }
    if (!this.repository.save({ ...cart, revision: cart.revision + 1 }, cart.revision)) throw new CartError("Корзина изменилась. Повторите действие.", 409);
    const ids = new Set(cart.lines.map((line) => line.id));
    this.refreshed = this.refreshed?.revision === cart.revision ? { ...this.refreshed, revision: cart.revision + 1,
      expiresById: new Map([...this.refreshed.expiresById].filter(([id]) => ids.has(id) && !invalidated.has(id))) } : null;
    for (const id of this.refreshIssues.keys()) if (!ids.has(id)) this.refreshIssues.delete(id);
    return this.view();
  }

  clear(supplier: unknown, revision: unknown, itemIds?: unknown) {
    if (this.testing) throw new CartError("Дождитесь завершения проверки заказа.", 409);
    const scope = normalizeCartSupplier(supplier);
    const cart = this.load();
    if (revision !== cart.revision) throw new CartError("Корзина изменилась. Обновите её и повторите действие.", 409);
    const removed = new Set((itemIds === undefined
      ? cart.lines.filter((line) => scope === "all" || line.reference.supplier === scope)
      : selectedOrderLines(cart.lines, scope, itemIds, "Выберите товары для удаления.")).map((line) => line.id));
    const lines = cart.lines.filter((line) => !removed.has(line.id));
    const pending = new Set(this.repository.pendingLineIds());
    if (cart.lines.some((line) => pending.has(line.id) && !lines.some((kept) => kept.id === line.id))) {
      throw new CartError("Статус заказа этих позиций нужно сверить с поставщиком.", 409);
    }
    if (lines.length === cart.lines.length) return this.view();
    if (!this.repository.save({ lines, revision: cart.revision + 1 }, cart.revision)) throw new CartError("Корзина изменилась. Повторите действие.", 409);
    const kept = new Set(lines.map((line) => line.id));
    for (const id of this.refreshIssues.keys()) if (!kept.has(id)) this.refreshIssues.delete(id);
    this.refreshed = null;
    return this.view();
  }

  resolveUncertainLine(id: unknown, revision: unknown, confirmedAbsent: unknown, confirmedPlaced: unknown = undefined) {
    if (this.testing) throw new CartError("Дождитесь завершения заказа.", 409);
    if (confirmedAbsent !== undefined && typeof confirmedAbsent !== "boolean"
      || confirmedPlaced !== undefined && typeof confirmedPlaced !== "boolean"
      || (confirmedAbsent === true) === (confirmedPlaced === true)) {
      throw new CartError("Подтвердите один результат сверки заказа в кабинете поставщика.");
    }
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new CartError("Позиция не найдена в корзине.");
    const cart = this.load();
    if (revision !== cart.revision) throw new CartError("Корзина изменилась. Обновите её и повторите действие.", 409);
    if (!this.repository.resolveUncertainLine(id, cart.revision, confirmedPlaced === true)) {
      throw new CartError("Не найдена неопределённая попытка заказа для этой позиции. Обновите корзину.", 409);
    }
    this.refreshed = null;
    return this.view();
  }

  async refreshForOrder(revision: unknown, supplier: unknown, signal: AbortSignal, itemIds?: unknown) {
    if (!this.realOrder) throw new CartError("Оформление заказов не настроено.", 503);
    if (this.testing) throw new CartError("Дождитесь завершения действия в корзине.", 409);
    const scope = normalizeCartSupplier(supplier);
    const cart = this.load();
    if (revision !== cart.revision) throw new CartError("Корзина изменилась. Обновите её.", 409);
    const candidates = itemIds === undefined ? scope === "all" ? cart.lines : cart.lines.filter((line) => line.reference.supplier === scope)
      : selectedOrderLines(cart.lines, scope, itemIds);
    if (!candidates.length) throw new CartError("Добавьте товары в выбранную вкладку корзины.");
    const pending = new Set(this.repository.pendingLineIds());
    if (itemIds !== undefined && candidates.some((line) => pending.has(line.id))) throw new CartError("Статус предыдущего заказа нужно сверить с поставщиком.", 409);
    const lines = candidates.filter((line) => !pending.has(line.id));
    if (!lines.length) return this.view();
    this.testing = true;
    const previous = this.refreshed?.revision === cart.revision ? this.refreshed.expiresById : new Map<string, number>();
    this.refreshed = null;
    try {
      const combinedSignal = AbortSignal.any([signal, this.controller.signal]);
      const checked = await this.realOrder.refresh(structuredClone(lines), combinedSignal);
      combinedSignal.throwIfAborted();
      if (checked.length !== lines.length || checked.some((line, index) => line.id !== lines[index].id
        || line.quantity !== lines[index].quantity || line.reference.supplier !== lines[index].reference.supplier
        || !validLine(line) || !line.refreshIssue && line.reference.supplier === "forum-auto" && !line.reference.gid
        || line.refreshIssue && (!["not_found", "insufficient_stock", "check_failed"].includes(line.refreshIssue.reason)
          || typeof line.refreshIssue.message !== "string" || !line.refreshIssue.message || line.refreshIssue.message.length > 6000))) {
        throw new CartError("Не удалось проверить актуальные предложения. Заказ не отправлен.", 502);
      }
      const updated = checked.map(({ refreshIssue: _issue, ...line }) => line);
      const changed = JSON.stringify(updated) !== JSON.stringify(lines);
      if (changed) {
        const replacements = new Map(updated.map((line) => [line.id, line]));
        const next = { revision: cart.revision + 1,
          lines: cart.lines.map((line) => replacements.get(line.id) ?? line) };
        if (!this.repository.save(next, cart.revision)) throw new CartError("Корзина изменилась. Проверьте её заново.", 409);
      }
      const current = this.load();
      if (current.revision !== cart.revision + (changed ? 1 : 0)) throw new CartError("Корзина изменилась. Проверьте её заново.", 409);
      for (const line of checked) {
        if (line.refreshIssue) this.refreshIssues.set(line.id, line.refreshIssue);
        else this.refreshIssues.delete(line.id);
      }
      const now = Date.now();
      const requested = new Set(lines.map((line) => line.id));
      const expiresById = new Map([...previous].filter(([id, expires]) => !requested.has(id) && expires > now));
      for (const line of checked) if (!line.refreshIssue) expiresById.set(line.id, now + 2 * 60_000);
      this.refreshed = { revision: current.revision, expiresById };
      this.testing = false;
      return this.view();
    } finally { this.testing = false; }
  }

  async orderChoices(revision: unknown, supplier: unknown, signal: AbortSignal, itemIds?: unknown): Promise<OrderChoices> {
    if (!this.realOrder) throw new CartError("Оформление заказов не настроено.", 503);
    const scope = normalizeCartSupplier(supplier);
    const cart = this.load();
    if (cart.revision !== revision) throw new CartError("Корзина изменилась. Обновите её.", 409);
    const lines = itemIds === undefined ? scope === "all" ? cart.lines : cart.lines.filter((line) => line.reference.supplier === scope)
      : selectedOrderLines(cart.lines, scope, itemIds);
    if (!lines.length) throw new CartError("Добавьте товары в выбранную вкладку корзины.");
    const pending = new Set(this.repository.pendingLineIds());
    if (lines.some((line) => pending.has(line.id))) throw new CartError("Статус предыдущего заказа нужно сверить с поставщиком.", 409);
    if (lines.some((line) => this.refreshIssues.has(line.id))) throw new CartError("Уберите недоступные позиции из выбранных товаров.", 409);
    return this.realOrder.choices([...new Set(lines.map((line) => line.reference.supplier))], AbortSignal.any([signal, this.controller.signal]));
  }

  async order(revision: unknown, supplier: unknown, itemIds: unknown, details: CheckoutDetails, signal: AbortSignal) {
    if (!this.realOrder) throw new CartError("Оформление заказов не настроено.", 503);
    if (this.testing) throw new CartError("Заказ уже оформляется.", 409);
    const scope = normalizeCartSupplier(supplier);
    const cart = this.load();
    if (revision !== cart.revision) throw new CartError("Корзина изменилась. Проверьте заказ заново.", 409);
    const lines = selectedOrderLines(cart.lines, scope, itemIds);
    const pending = new Set(this.repository.pendingLineIds());
    if (lines.some((line) => pending.has(line.id))) throw new CartError("Статус предыдущего заказа нужно сверить с поставщиком.", 409);
    if (lines.some((line) => this.refreshIssues.has(line.id))) throw new CartError("Уберите недоступные позиции из выбранных товаров.", 409);
    const refreshed = this.refreshed;
    if (!refreshed || refreshed.revision !== cart.revision
      || lines.some((line) => (refreshed.expiresById.get(line.id) ?? 0) <= Date.now())) {
      throw new CartError("Сначала обновите предложения и проверьте заказ заново.", 409);
    }
    if (!details || typeof details !== "object" || Array.isArray(details)) throw new CartError("Неверные параметры заказа.");
    const combinedSignal = AbortSignal.any([signal, this.controller.signal]);
    this.testing = true;
    this.refreshed = null;
    const results: Array<{ supplier: OrderSupplier; status: "confirmed" | "uncertain"; result?: OrderGroupResult; message?: string }> = [];
    try {
      const groups = [...new Set(lines.map((line) => line.reference.supplier))];
      const units: Array<{ supplier: OrderSupplier; lines: PurchaseLine[] }> = [];
      for (const group of groups) {
        const groupLines = lines.filter((line) => line.reference.supplier === group);
        if (group === "part-kom" || group === "forum-auto" || group === "rossko") {
          for (const line of groupLines) units.push({ supplier: group, lines: [line] });
        } else units.push({ supplier: group, lines: groupLines });
      }
      const prepared: Array<{ supplier: OrderSupplier; lines: PurchaseLine[];
        submit: (attemptId: string, signal: AbortSignal) => Promise<OrderGroupResult> }> = [];
      for (const unit of units) {
        prepared.push({ ...unit, submit: await this.realOrder.prepare(unit.supplier, structuredClone(unit.lines), details, combinedSignal) });
      }
      for (const { supplier: group, lines: groupLines, submit } of prepared) {
        if (combinedSignal.aborted) {
          if (!results.length) combinedSignal.throwIfAborted();
          break;
        }
        const attemptId = this.repository.beginOrder(group, groupLines.map((line) => line.id));
        try {
          const result = await submit(attemptId, combinedSignal);
          const covered = [...result.confirmed.map((line) => line.id), ...result.rejected.map((line) => line.id)];
          if (covered.length !== groupLines.length || new Set(covered).size !== groupLines.length
            || covered.some((id) => !groupLines.some((line) => line.id === id))
            || result.confirmed.some((item) => !Number.isSafeInteger(item.acceptedQuantity) || item.acceptedQuantity < 1
              || item.acceptedQuantity > groupLines.find((line) => line.id === item.id)!.quantity || !item.orderIds.length)) {
            throw new Error("Supplier order confirmation is inconsistent");
          }
          this.repository.finishOrder(attemptId, result.confirmed);
          results.push({ supplier: group, status: "confirmed", result });
        } catch (error) {
          this.repository.markOrderUncertain(attemptId);
          results.push({ supplier: group, status: "uncertain", message: uncertainOrderMessage(group, error, groupLines) });
          if (combinedSignal.aborted) break;
        }
      }
      this.testing = false;
      return { supplier: scope, results, cart: this.view() };
    } finally { this.testing = false; }
  }

  clearSupplierRefreshIssues(supplier: string): void {
    if (!this.refreshIssues.size) return;
    let lines: PurchaseLine[];
    try { lines = this.load().lines; } catch { return; }
    for (const line of lines) {
      if (line.reference.supplier === supplier) {
        this.refreshIssues.delete(line.id);
      }
    }
  }

  close(): void {
    this.controller.abort(new Error("Cart closed"));
    this.offers.clear();
    this.refreshIssues.clear();
    this.repository.close();
  }
}
