import { randomUUID } from "node:crypto";
import type { NormalizedSearchResult } from "../types.ts";
import type { GarageAvailabilityStatus, GarageGroup, GarageItem, GarageOfferLookup, GarageRepository, GarageSearchOffer, GarageVehicle, GarageVehicleDetails } from "./types.ts";
import { getPurchaseReference, samePurchaseArticle, samePurchaseOffer } from "../purchasing/purchase-offer.ts";
import { validateMarkupRules, type MarkupRules } from "../../frontend/markup-settings.js";

const maxNameLength = 120;
const maxCommentLength = 1_000;
const offerLifetimeMs = 5 * 60_000;
const tableWidthPreferenceKey = "table-column-widths-v1";
const tablePreferenceKey = "table-column-settings-v2";
const formLayoutsPreferenceKey = "ui-form-layouts-v1";
const markupRulesPreferenceKey = "customer-markup-rules-v1";
const siteThemePreferenceKey = "site-theme-settings-v1";
const supplierPrioritiesPreferenceKey = "supplier-priorities-v1";
const productWarningsPreferenceKey = "product-warning-rules-v1";
const recommendedBrandsPreferenceKey = "recommended-brand-rules-v1";
const productCardPricePreferenceKey = "product-card-client-price-v1";

const allowedSupplierPriorityIds = [
  "rossko", "armtek", "part-kom", "stparts", "forum-auto", "autopiter", "motordetal", "mladov",
] as const;

export type SupplierPriorityId = typeof allowedSupplierPriorityIds[number];

export interface ProductWarningRule {
  id: string;
  enabled: boolean;
  brand: string;
  keywords: string;
  article: string;
  supplier: string;
  message: string;
}

export interface RecommendedBrandRule {
  id: string;
  enabled: boolean;
  brand: string;
  keywords: string;
  article: string;
  supplier: string;
  note: string;
  stars: number;
}

export interface ProductCardPriceSettings {
  clientPriceTypeId: string | null;
  clientPriceTypeName: string | null;
  cashPriceTypeId: string | null;
  cashPriceTypeName: string | null;
}

function normalizeSupplierPriorities(value: unknown): SupplierPriorityId[] {
  if (!Array.isArray(value)) throw new GarageValidationError("supplier priorities must be an array");
  const seen = new Set<SupplierPriorityId>();
  const result: SupplierPriorityId[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !(allowedSupplierPriorityIds as readonly string[]).includes(item)) {
      throw new GarageValidationError("invalid supplier id in priorities");
    }
    const id = item as SupplierPriorityId;
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  for (const id of allowedSupplierPriorityIds) {
    if (!seen.has(id)) result.push(id);
  }
  return result;
}

function cleanWarningField(value: unknown, maxLength: number, name: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new GarageValidationError(`${name} is invalid`);
  }
  return value.trim();
}

function normalizeProductWarningRules(value: unknown): ProductWarningRule[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw new GarageValidationError("product warning rules are invalid");
  }
  const seen = new Set<string>();
  return value.map((entry) => {
    if (!isRecord(entry)) throw new GarageValidationError("product warning rule is invalid");
    const rawId = cleanWarningField(entry.id, 64, "id");
    const id = rawId || randomUUID();
    if (seen.has(id)) throw new GarageValidationError("duplicate warning rule id");
    seen.add(id);
    const enabled = entry.enabled === undefined ? true : entry.enabled;
    if (typeof enabled !== "boolean") throw new GarageValidationError("enabled must be boolean");
    const brand = cleanWarningField(entry.brand, 120, "brand");
    const keywords = cleanWarningField(entry.keywords, 300, "keywords");
    const article = cleanWarningField(entry.article, 120, "article");
    const supplier = cleanWarningField(entry.supplier, 40, "supplier");
    if (supplier && !(allowedSupplierPriorityIds as readonly string[]).includes(supplier)) {
      throw new GarageValidationError("supplier is invalid");
    }
    const message = cleanWarningField(entry.message, 500, "message");
    if (!message) throw new GarageValidationError("message is required");
    if (!brand && !keywords && !article) {
      throw new GarageValidationError("specify at least brand, keywords, or article");
    }
    return { id, enabled, brand, keywords, article, supplier, message };
  });
}

function normalizeRecommendedBrandRules(value: unknown): RecommendedBrandRule[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw new GarageValidationError("recommended brand rules are invalid");
  }
  const seen = new Set<string>();
  return value.map((entry) => {
    if (!isRecord(entry)) throw new GarageValidationError("recommended brand rule is invalid");
    const rawId = cleanWarningField(entry.id, 64, "id");
    const id = rawId || randomUUID();
    if (seen.has(id)) throw new GarageValidationError("duplicate recommended brand rule id");
    seen.add(id);
    const enabled = entry.enabled === undefined ? true : entry.enabled;
    if (typeof enabled !== "boolean") throw new GarageValidationError("enabled must be boolean");
    const brand = cleanWarningField(entry.brand, 120, "brand");
    if (!brand) throw new GarageValidationError("brand is required");
    const keywords = cleanWarningField(entry.keywords, 300, "keywords");
    const article = cleanWarningField(entry.article, 120, "article");
    const supplier = cleanWarningField(entry.supplier, 40, "supplier");
    if (supplier && !(allowedSupplierPriorityIds as readonly string[]).includes(supplier)) {
      throw new GarageValidationError("supplier is invalid");
    }
    const note = cleanWarningField(entry.note, 500, "note");
    const rawStars = entry.stars === undefined ? 5 : entry.stars;
    if (typeof rawStars !== "number" || !Number.isInteger(rawStars) || rawStars < 1 || rawStars > 5) {
      throw new GarageValidationError("stars must be an integer from 1 to 5");
    }
    return { id, enabled, brand, keywords, article, supplier, note, stars: rawStars };
  });
}

function normalizePriceTypeField(rawId: unknown, rawName: unknown, fieldPrefix: string): { id: string | null; name: string | null } {
  if (rawId !== undefined && rawId !== null && typeof rawId !== "string") {
    throw new GarageValidationError(`${fieldPrefix}Id must be a string or null`);
  }
  if (rawName !== undefined && rawName !== null && typeof rawName !== "string") {
    throw new GarageValidationError(`${fieldPrefix}Name must be a string or null`);
  }
  const id = typeof rawId === "string" ? rawId.trim() : "";
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (id.length > 120) throw new GarageValidationError(`${fieldPrefix}Id is too long`);
  if (name.length > 160) throw new GarageValidationError(`${fieldPrefix}Name is too long`);
  if (!id) return { id: null, name: null };
  return { id, name: name || null };
}

function normalizeProductCardPriceSettings(value: unknown): ProductCardPriceSettings {
  if (!isRecord(value)) throw new GarageValidationError("product card price settings are invalid");
  const client = normalizePriceTypeField(value.clientPriceTypeId, value.clientPriceTypeName, "clientPriceType");
  const cash = normalizePriceTypeField(value.cashPriceTypeId, value.cashPriceTypeName, "cashPriceType");
  return {
    clientPriceTypeId: client.id,
    clientPriceTypeName: client.name,
    cashPriceTypeId: cash.id,
    cashPriceTypeName: cash.name,
  };
}

export type SiteThemeId = "default" | "new-year";

export interface SiteThemeSettings {
  theme: SiteThemeId;
  snow: boolean;
  garland: boolean;
  garlandBlinkIntensity: number;
  garlandBlinkSpeed: number;
  snowSpeed: number;
  updatedAt: string | null;
}

const defaultSiteThemeSettings: SiteThemeSettings = {
  theme: "default",
  snow: true,
  garland: true,
  garlandBlinkIntensity: 70,
  garlandBlinkSpeed: 1.25,
  snowSpeed: 1,
  updatedAt: null,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function validateThemeNumber(value: unknown, min: number, max: number, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new GarageValidationError(`${name} is invalid`);
  }
  return Math.round(value * 100) / 100;
}

function normalizeStoredThemeSettings(value: unknown): SiteThemeSettings {
  if (!isRecord(value)) return { ...defaultSiteThemeSettings };
  const theme: SiteThemeId = value.theme === "new-year" ? "new-year" : "default";
  const snow = typeof value.snow === "boolean" ? value.snow : true;
  const garland = typeof value.garland === "boolean" ? value.garland : true;
  const garlandBlinkIntensity = Math.round(clampNumber(value.garlandBlinkIntensity, 0, 100, defaultSiteThemeSettings.garlandBlinkIntensity));
  const garlandBlinkSpeed = clampNumber(value.garlandBlinkSpeed, 0.25, 3, defaultSiteThemeSettings.garlandBlinkSpeed);
  const snowSpeed = clampNumber(value.snowSpeed, 0.25, 3, defaultSiteThemeSettings.snowSpeed);
  const updatedAt = typeof value.updatedAt === "string" && value.updatedAt.length <= 64 ? value.updatedAt : null;
  return { theme, snow, garland, garlandBlinkIntensity, garlandBlinkSpeed, snowSpeed, updatedAt };
}
const tableColumns = {
  main: ["supplier", "brand", "article", "title", "deliveryDate", "quantity", "markupPrice"],
  analogs: ["supplier", "brand", "article", "title", "deliveryDate", "quantity", "markupPrice"],
  garage: ["supplier", "brand", "article", "title", "deliveryDate", "quantity", "price", "sum"],
} as const;
const minimumColumnWidth = 24;
const maximumColumnWidth = 800;

type TableName = keyof typeof tableColumns;
type TableColumnWidths = Partial<Record<(typeof tableColumns)[TableName][number], number>>;
type TableWidthPreferences = Partial<Record<TableName, TableColumnWidths>>;
type TableAlignmentPreferences = Partial<Record<TableName, Partial<Record<(typeof tableColumns)[TableName][number], "left" | "center" | "right">>>>;

export class GarageValidationError extends Error {}
export class GarageConflictError extends Error {}
export class GarageNotFoundError extends Error {}
export class GarageOfferExpiredError extends Error {}

function now(): string { return new Date().toISOString(); }
function normalizeText(value: unknown, label: string, maximumLength: number): string {
  if (typeof value !== "string") throw new GarageValidationError(`${label} must be a string`);
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maximumLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new GarageValidationError(`${label} is invalid`);
  }
  return normalized;
}
function normalizeComment(value: unknown): string {
  if (typeof value !== "string" || value.length > maxCommentLength || /\u0000/.test(value)) throw new GarageValidationError("comment is invalid");
  return value.trim();
}
function normalizeQuantity(value: unknown): number {
  const quantity = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) throw new GarageValidationError("requiredQuantity is invalid");
  return quantity;
}
function normalizeRevision(value: unknown): number {
  if (!Number.isInteger(value) || typeof value !== "number" || value < 1) throw new GarageValidationError("revision is invalid");
  return value;
}
function normalizeMarkup(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000) throw new GarageValidationError("markupPercent is invalid");
  return value;
}
function normalizeGroupId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new GarageValidationError("groupId is invalid");
  }
  return value;
}
function sameText(left: string, right: string): boolean { return left.trim().toLocaleLowerCase("ru-RU") === right.trim().toLocaleLowerCase("ru-RU"); }
function safeLink(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new GarageValidationError("offer link is invalid");
  return url.toString();
}
function isValidDate(value: string | null): boolean {
  return value === null || (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(value) && Number.isFinite(Date.parse(value)));
}
function availability(quantity: number | null, required: number): GarageAvailabilityStatus {
  if (quantity === null) return "unknown";
  return quantity < required ? "insufficient" : "available";
}
function regularPrice(price: number, markup: number): number { return Math.round(price * (1 + markup / 100) * 100) / 100; }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function normalizeTableColumnWidths(value: unknown): TableWidthPreferences {
  if (!isRecord(value)) throw new GarageValidationError("table column widths are invalid");
  const preferences: TableWidthPreferences = {};
  for (const [table, columns] of Object.entries(tableColumns) as [TableName, readonly string[]][]) {
    const savedWidths = value[table];
    if (savedWidths === undefined) continue;
    if (!isRecord(savedWidths)) throw new GarageValidationError("table column widths are invalid");
    const widths: Record<string, number> = {};
    for (const [column, width] of Object.entries(savedWidths)) {
      if (table === "garage" && column === "availability") continue;
      if (typeof width !== "number" || !columns.includes(column) || !Number.isInteger(width) || width < minimumColumnWidth || width > maximumColumnWidth) {
        throw new GarageValidationError("table column widths are invalid");
      }
      widths[column] = width;
    }
    preferences[table] = widths;
  }
  if (Object.keys(value).some((table) => !(table in tableColumns))) throw new GarageValidationError("table column widths are invalid");
  if (preferences.main || preferences.analogs) preferences.main = preferences.analogs = { ...preferences.analogs, ...preferences.main };
  return preferences;
}

function normalizeTableAlignments(value: unknown): TableAlignmentPreferences {
  if (!isRecord(value)) throw new GarageValidationError("table column alignments are invalid");
  const preferences: TableAlignmentPreferences = {};
  for (const [table, columns] of Object.entries(tableColumns) as [TableName, readonly string[]][]) {
    const saved = value[table];
    if (saved === undefined) continue;
    if (!isRecord(saved)) throw new GarageValidationError("table column alignments are invalid");
    const alignments: Partial<Record<(typeof tableColumns)[TableName][number], "left" | "center" | "right">> = {};
    for (const [column, alignment] of Object.entries(saved)) {
      if (!columns.includes(column) || alignment !== "left" && alignment !== "center" && alignment !== "right") {
        throw new GarageValidationError("table column alignments are invalid");
      }
      alignments[column as (typeof tableColumns)[TableName][number]] = alignment;
    }
    preferences[table] = alignments;
  }
  if (Object.keys(value).some((table) => !Object.hasOwn(tableColumns, table))) throw new GarageValidationError("table column alignments are invalid");
  if (preferences.main || preferences.analogs) preferences.main = preferences.analogs = { ...preferences.analogs, ...preferences.main };
  return preferences;
}

export class GarageApplicationService {
  private readonly offers = new Map<string, GarageSearchOffer>();
  private cachedThemeSettings: SiteThemeSettings | null = null;
  private readonly repository: GarageRepository;
  private readonly offerLookup: GarageOfferLookup;

  constructor(repository: GarageRepository, offerLookup: GarageOfferLookup) {
    this.repository = repository;
    this.offerLookup = offerLookup;
  }

  registerSearchOffer(result: NormalizedSearchResult): string {
    this.purgeExpiredOffers();
    const id = randomUUID();
    this.offers.set(id, { result: structuredClone(result), reference: structuredClone(getPurchaseReference(result)), expiresAt: Date.now() + offerLifetimeMs });
    return id;
  }

  listVehicles(search: unknown): GarageVehicle[] {
    const normalizedSearch = search === undefined ? "" : typeof search === "string" && search.length <= maxNameLength ? search.trim() : (() => { throw new GarageValidationError("search is invalid"); })();
    return this.repository.listVehicles(normalizedSearch);
  }

  getVehicle(id: string): GarageVehicleDetails {
    const vehicle = this.repository.getVehicle(id);
    if (!vehicle) throw new GarageNotFoundError();
    return vehicle;
  }

  createVehicle(name: unknown): GarageVehicle {
    const timestamp = now();
    return this.repository.createVehicle({ id: randomUUID(), name: normalizeText(name, "name", maxNameLength), revision: 1, createdAt: timestamp, updatedAt: timestamp });
  }

  renameVehicle(id: string, revision: unknown, name: unknown): GarageVehicle {
    const result = this.repository.renameVehicle(id, normalizeRevision(revision), normalizeText(name, "name", maxNameLength), now());
    if (result === "conflict") throw new GarageConflictError();
    if (!result) throw new GarageNotFoundError();
    return result;
  }

  deleteVehicle(id: string, revision: unknown): void {
    const result = this.repository.deleteVehicle(id, normalizeRevision(revision));
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
  }

  createGroup(vehicleId: string, vehicleRevision: unknown, name: unknown): GarageGroup {
    const timestamp = now();
    const group: GarageGroup = {
      id: randomUUID(), vehicleId, revision: 1, name: normalizeText(name, "name", maxNameLength), createdAt: timestamp, updatedAt: timestamp,
    };
    const result = this.repository.createGroup(group, normalizeRevision(vehicleRevision), timestamp);
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
    return group;
  }

  renameGroup(vehicleId: string, groupId: string, vehicleRevision: unknown, name: unknown): GarageGroup {
    const normalizedGroupId = normalizeGroupId(groupId);
    if (normalizedGroupId === null) throw new GarageValidationError("groupId is invalid");
    const result = this.repository.renameGroup(vehicleId, normalizedGroupId, normalizeRevision(vehicleRevision), normalizeText(name, "name", maxNameLength), now());
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
    return result;
  }

  deleteGroup(vehicleId: string, groupId: string, vehicleRevision: unknown): void {
    const normalizedGroupId = normalizeGroupId(groupId);
    if (normalizedGroupId === null) throw new GarageValidationError("groupId is invalid");
    const result = this.repository.deleteGroup(vehicleId, normalizedGroupId, normalizeRevision(vehicleRevision), now());
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
  }

  addOffer(vehicleId: string, vehicleRevision: unknown, offerId: unknown, markupPercent: unknown, requiredQuantity: unknown, strategy: unknown, groupId: unknown): GarageItem | { duplicate: GarageItem } {
    const offer = this.getOffer(offerId);
    const revision = normalizeRevision(vehicleRevision);
    const quantity = normalizeQuantity(requiredQuantity);
    const markup = normalizeMarkup(markupPercent);
    const normalizedGroupId = this.groupForVehicle(vehicleId, groupId);
    const snapshot = offer.result;
    if (typeof snapshot.quantity === "number" && Number.isFinite(snapshot.quantity) && snapshot.quantity >= 0 && quantity > snapshot.quantity) {
      throw new GarageValidationError("requiredQuantity exceeds supplier quantity");
    }
    const duplicate = this.repository.findDuplicate(vehicleId, normalizedGroupId, snapshot.supplier, snapshot.brand, snapshot.article, snapshot.warehouse);
    if (duplicate && strategy === undefined) return { duplicate };
    if (strategy === "increment") {
      if (!duplicate) throw new GarageConflictError();
      if (typeof snapshot.quantity === "number" && Number.isFinite(snapshot.quantity) && duplicate.requiredQuantity + quantity > snapshot.quantity) {
        throw new GarageValidationError("requiredQuantity exceeds supplier quantity");
      }
      const result = this.repository.incrementItem(duplicate.id, duplicate.revision, quantity, now());
      if (result === "conflict") throw new GarageConflictError();
      if (result === "missing") throw new GarageNotFoundError();
      return result;
    }
    if (strategy !== undefined && strategy !== "new") throw new GarageValidationError("duplicateStrategy is invalid");
    const item = this.itemFromOffer(vehicleId, normalizedGroupId, snapshot, quantity, markup);
    const result = this.repository.createItem(item, revision, now(), offer.reference);
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
    return item;
  }

  updateItem(id: string, revision: unknown, requiredQuantity: unknown, comment: unknown, groupId: unknown): GarageItem {
    const item = this.repository.findItem(id);
    if (!item) throw new GarageNotFoundError();
    const result = this.repository.updateItem(id, normalizeRevision(revision), normalizeQuantity(requiredQuantity), normalizeComment(comment), this.groupForVehicle(item.vehicleId, groupId), now());
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
    return result;
  }

  deleteItem(id: string, revision: unknown): void {
    const result = this.repository.deleteItem(id, normalizeRevision(revision), now());
    if (result === "conflict") throw new GarageConflictError();
    if (result === "missing") throw new GarageNotFoundError();
  }

  async refreshVehicle(id: string, revision: unknown, signal: AbortSignal): Promise<GarageVehicleDetails> {
    return (await this.refreshVehicleOffers(id, revision, signal)).vehicle;
  }

  async prepareCartOffers(id: string, revision: unknown, itemId: unknown, signal: AbortSignal,
    registerOffer: (id: string, result: NormalizedSearchResult) => boolean) {
    if (itemId !== undefined && (typeof itemId !== "string" || !/^[0-9a-f-]{36}$/.test(itemId))) {
      throw new GarageValidationError("itemId is invalid");
    }
    const { vehicle, matched } = await this.refreshVehicleOffers(id, revision, signal, itemId);
    const offers: { itemId: string; offerId: string; quantity: number }[] = [];
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Samara", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    for (const item of vehicle.items) {
      const match = matched.get(item.id);
      const end = item.deliveryDateTo ?? item.deliveryDate;
      if (!match || match.revision !== item.revision || item.availabilityStatus !== "available"
        || !Number.isSafeInteger(item.requiredQuantity) || item.requiredQuantity < 1
        || end !== null && end.slice(0, 10) < today) continue;
      const offerId = randomUUID();
      if (registerOffer(offerId, match.result)) offers.push({ itemId: item.id, offerId, quantity: item.requiredQuantity });
    }
    return { vehicle, offers };
  }

  private async refreshVehicleOffers(id: string, revision: unknown, signal: AbortSignal, itemId?: string) {
    const vehicle = this.getVehicle(id);
    if (vehicle.revision !== normalizeRevision(revision)) throw new GarageConflictError();
    if (itemId !== undefined && !vehicle.items.some((item) => item.id === itemId)) throw new GarageNotFoundError();
    const items = itemId === undefined ? vehicle.items : vehicle.items.filter((item) => item.id === itemId);
    const matched = new Map<string, { result: NormalizedSearchResult; revision: number }>();
    const limit = 3;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!signal.aborted) {
        const item = items[cursor++];
        if (!item) return;
        const result = await this.refreshItem(item, signal);
        const saved = this.repository.findItem(item.id);
        if (result && saved?.revision === item.revision + 1) matched.set(item.id, { result, revision: saved.revision });
      }
    });
    await Promise.all(workers);
    if (signal.aborted) throw signal.reason;
    return { vehicle: this.getVehicle(id), matched };
  }

  getFormLayouts(): Record<string, { order: string[]; hidden: string[]; widths: Record<string, number>; labels: Record<string, string>; stretch: Record<string, boolean> }> {
    const savedValue = this.repository.getUiPreference(formLayoutsPreferenceKey);
    if (savedValue === null) return {};
    try {
      const parsed: unknown = JSON.parse(savedValue);
      if (!isRecord(parsed)) return {};
      const out: Record<string, { order: string[]; hidden: string[]; widths: Record<string, number>; labels: Record<string, string>; stretch: Record<string, boolean> }> = {};
      for (const [formKey, raw] of Object.entries(parsed)) {
        if (!/^[a-zA-Z0-9._-]{1,80}$/.test(formKey) || !isRecord(raw)) continue;
        const order = Array.isArray(raw.order)
          ? raw.order.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 64).slice(0, 60)
          : [];
        const hidden = Array.isArray(raw.hidden)
          ? raw.hidden.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 64).slice(0, 60)
          : [];
        const widths: Record<string, number> = {};
        if (isRecord(raw.widths)) {
          for (const [k, v] of Object.entries(raw.widths)) {
            const n = Math.round(Number(v));
            if (typeof k === "string" && k.length > 0 && k.length <= 64 && Number.isFinite(n) && n >= 12 && n <= 1200) {
              widths[k] = n;
            }
          }
        }
        const labels: Record<string, string> = {};
        if (isRecord(raw.labels)) {
          for (const [k, v] of Object.entries(raw.labels)) {
            if (typeof k === "string" && k.length > 0 && k.length <= 64 && typeof v === "string") {
              const trimmed = v.trim().slice(0, 80);
              if (trimmed) labels[k] = trimmed;
            }
          }
        }
        const stretch: Record<string, boolean> = {};
        if (isRecord(raw.stretch)) {
          for (const [k, v] of Object.entries(raw.stretch)) {
            if (typeof k === "string" && k.length > 0 && k.length <= 64 && typeof v === "boolean") {
              stretch[k] = v;
            }
          }
        }
        out[formKey] = { order, hidden, widths, labels, stretch };
      }
      return out;
    } catch {
      return {};
    }
  }

  setFormLayout(formKey: unknown, layout: unknown): Record<string, { order: string[]; hidden: string[]; widths: Record<string, number>; labels: Record<string, string>; stretch: Record<string, boolean> }> {
    if (typeof formKey !== "string" || !/^[a-zA-Z0-9._-]{1,80}$/.test(formKey)) {
      throw new GarageValidationError("invalid formKey");
    }
    const current = this.getFormLayouts();
    if (layout === null) {
      delete current[formKey];
    } else {
      if (!isRecord(layout)) throw new GarageValidationError("invalid form layout");
      const order = Array.isArray(layout.order)
        ? [...new Set(layout.order.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 64))].slice(0, 60)
        : [];
      const hidden = Array.isArray(layout.hidden)
        ? [...new Set(layout.hidden.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 64))].slice(0, 60)
        : [];
      const widths: Record<string, number> = {};
      if (isRecord(layout.widths)) {
        for (const [k, v] of Object.entries(layout.widths)) {
          const n = Math.round(Number(v));
          if (typeof k === "string" && k.length > 0 && k.length <= 64 && Number.isFinite(n) && n >= 12 && n <= 1200) {
            widths[k] = n;
          }
        }
      }
      const labels: Record<string, string> = {};
      if (isRecord(layout.labels)) {
        for (const [k, v] of Object.entries(layout.labels)) {
          if (typeof k === "string" && k.length > 0 && k.length <= 64 && typeof v === "string") {
            const trimmed = v.trim().slice(0, 80);
            if (trimmed) labels[k] = trimmed;
          }
        }
      }
      const stretch: Record<string, boolean> = {};
      if (isRecord(layout.stretch)) {
        for (const [k, v] of Object.entries(layout.stretch)) {
          if (typeof k === "string" && k.length > 0 && k.length <= 64 && typeof v === "boolean") {
            stretch[k] = v;
          }
        }
      }
      current[formKey] = { order, hidden, widths, labels, stretch };
    }
    this.repository.setUiPreference(formLayoutsPreferenceKey, JSON.stringify(current));
    return current;
  }

  getTablePreferences(): { widths: TableWidthPreferences; alignments: TableAlignmentPreferences } {
    const savedValue = this.repository.getUiPreference(tablePreferenceKey);
    try {
      if (savedValue !== null) {
        const saved: unknown = JSON.parse(savedValue);
        if (!isRecord(saved)) throw new GarageValidationError("table preferences are invalid");
        return { widths: normalizeTableColumnWidths(saved.widths), alignments: normalizeTableAlignments(saved.alignments) };
      }
      const legacy = this.repository.getUiPreference(tableWidthPreferenceKey);
      return { widths: legacy === null ? {} : normalizeTableColumnWidths(JSON.parse(legacy)), alignments: {} };
    } catch {
      // A corrupted optional preference must not block access to garage data.
      return { widths: {}, alignments: {} };
    }
  }

  setTablePreferences(widths: unknown, alignments: unknown): { widths: TableWidthPreferences; alignments: TableAlignmentPreferences } {
    const preferences = { widths: normalizeTableColumnWidths(widths),
      alignments: alignments === undefined ? this.getTablePreferences().alignments : normalizeTableAlignments(alignments) };
    this.repository.setUiPreference(tablePreferenceKey, JSON.stringify(preferences));
    return preferences;
  }

  getMarkupRules(): MarkupRules | null {
    const value = this.repository.getUiPreference(markupRulesPreferenceKey);
    return value === null ? null : validateMarkupRules(JSON.parse(value));
  }

  setMarkupRules(value: unknown): MarkupRules {
    let rules: MarkupRules;
    try { rules = validateMarkupRules(value); }
    catch { throw new GarageValidationError("markup rules are invalid"); }
    this.repository.setUiPreference(markupRulesPreferenceKey, JSON.stringify(rules));
    return rules;
  }

  getThemeSettings(): SiteThemeSettings {
    if (this.cachedThemeSettings) {
      return { ...this.cachedThemeSettings };
    }
    const savedValue = this.repository.getUiPreference(siteThemePreferenceKey);
    if (savedValue === null) {
      this.cachedThemeSettings = { ...defaultSiteThemeSettings };
      return { ...this.cachedThemeSettings };
    }
    try {
      this.cachedThemeSettings = normalizeStoredThemeSettings(JSON.parse(savedValue));
    } catch {
      this.cachedThemeSettings = { ...defaultSiteThemeSettings };
    }
    return { ...this.cachedThemeSettings };
  }

  setThemeSettings(value: unknown): SiteThemeSettings {
    if (!isRecord(value)) throw new GarageValidationError("theme settings are invalid");
    if (value.theme !== "default" && value.theme !== "new-year") {
      throw new GarageValidationError("theme is invalid");
    }
    if (value.snow !== undefined && typeof value.snow !== "boolean") {
      throw new GarageValidationError("snow must be a boolean");
    }
    if (value.garland !== undefined && typeof value.garland !== "boolean") {
      throw new GarageValidationError("garland must be a boolean");
    }
    const garlandBlinkIntensity = validateThemeNumber(value.garlandBlinkIntensity, 0, 100, "garlandBlinkIntensity");
    const garlandBlinkSpeed = validateThemeNumber(value.garlandBlinkSpeed, 0.25, 3, "garlandBlinkSpeed");
    const snowSpeed = validateThemeNumber(value.snowSpeed, 0.25, 3, "snowSpeed");
    const current = this.getThemeSettings();
    const next: SiteThemeSettings = {
      theme: value.theme,
      snow: value.snow ?? current.snow,
      garland: value.garland ?? current.garland,
      garlandBlinkIntensity: garlandBlinkIntensity === undefined ? current.garlandBlinkIntensity : Math.round(garlandBlinkIntensity),
      garlandBlinkSpeed: garlandBlinkSpeed ?? current.garlandBlinkSpeed,
      snowSpeed: snowSpeed ?? current.snowSpeed,
      updatedAt: now(),
    };
    this.repository.setUiPreference(siteThemePreferenceKey, JSON.stringify(next));
    this.cachedThemeSettings = next;
    return { ...next };
  }

  getSupplierPriorities(): SupplierPriorityId[] {
    const saved = this.repository.getUiPreference(supplierPrioritiesPreferenceKey);
    if (saved === null) return [...allowedSupplierPriorityIds];
    try {
      return normalizeSupplierPriorities(JSON.parse(saved));
    } catch {
      return [...allowedSupplierPriorityIds];
    }
  }

  setSupplierPriorities(value: unknown): SupplierPriorityId[] {
    const raw = isRecord(value) && "priorities" in value ? value.priorities : value;
    const priorities = normalizeSupplierPriorities(raw);
    this.repository.setUiPreference(supplierPrioritiesPreferenceKey, JSON.stringify(priorities));
    return priorities;
  }

  getProductWarningRules(): ProductWarningRule[] {
    const saved = this.repository.getUiPreference(productWarningsPreferenceKey);
    if (saved === null) return [];
    try {
      return normalizeProductWarningRules(JSON.parse(saved));
    } catch {
      return [];
    }
  }

  setProductWarningRules(value: unknown): ProductWarningRule[] {
    const raw = isRecord(value) && "rules" in value ? value.rules : value;
    const rules = normalizeProductWarningRules(raw);
    this.repository.setUiPreference(productWarningsPreferenceKey, JSON.stringify(rules));
    return rules;
  }

  getRecommendedBrandRules(): RecommendedBrandRule[] {
    const saved = this.repository.getUiPreference(recommendedBrandsPreferenceKey);
    if (saved === null) return [];
    try {
      return normalizeRecommendedBrandRules(JSON.parse(saved));
    } catch {
      return [];
    }
  }

  setRecommendedBrandRules(value: unknown): RecommendedBrandRule[] {
    const raw = isRecord(value) && "rules" in value ? value.rules : value;
    const rules = normalizeRecommendedBrandRules(raw);
    this.repository.setUiPreference(recommendedBrandsPreferenceKey, JSON.stringify(rules));
    return rules;
  }

  getProductCardPriceSettings(): ProductCardPriceSettings {
    const empty: ProductCardPriceSettings = {
      clientPriceTypeId: null,
      clientPriceTypeName: null,
      cashPriceTypeId: null,
      cashPriceTypeName: null,
    };
    const saved = this.repository.getUiPreference(productCardPricePreferenceKey);
    if (saved === null) return empty;
    try {
      return normalizeProductCardPriceSettings(JSON.parse(saved));
    } catch {
      return empty;
    }
  }

  setProductCardPriceSettings(value: unknown): ProductCardPriceSettings {
    const settings = normalizeProductCardPriceSettings(value);
    this.repository.setUiPreference(productCardPricePreferenceKey, JSON.stringify(settings));
    return settings;
  }

  close(): void { this.repository.close(); }

  private getOffer(value: unknown): GarageSearchOffer {
    if (typeof value !== "string") throw new GarageValidationError("offerId is invalid");
    const offer = this.offers.get(value);
    if (!offer || offer.expiresAt < Date.now()) {
      this.offers.delete(value);
      throw new GarageOfferExpiredError();
    }
    return offer;
  }

  private purgeExpiredOffers(): void {
    for (const [id, offer] of this.offers) if (offer.expiresAt < Date.now()) this.offers.delete(id);
  }

  private groupForVehicle(vehicleId: string, value: unknown): string | null {
    const groupId = normalizeGroupId(value);
    if (!groupId) return null;
    const group = this.repository.findGroup(groupId);
    if (!group || group.vehicleId !== vehicleId) throw new GarageValidationError("groupId is invalid");
    return groupId;
  }

  private itemFromOffer(vehicleId: string, groupId: string | null, offer: NormalizedSearchResult, requiredQuantity: number, markupPercent: number): GarageItem {
    const deliveryDateTo = offer.deliveryDateTo ?? null;
    if (!Number.isFinite(offer.price) || offer.price <= 0 || !isValidDate(offer.deliveryDate) || !isValidDate(deliveryDateTo)
      || typeof offer.deliveryDateApproximate !== "boolean" || (offer.deliveryDate === null && deliveryDateTo !== null)
      || (offer.deliveryDate !== null && deliveryDateTo !== null && Date.parse(deliveryDateTo) < Date.parse(offer.deliveryDate))) {
      throw new GarageValidationError("search offer is invalid");
    }
    const quantity = typeof offer.quantity === "number" && Number.isFinite(offer.quantity) && offer.quantity >= 0 ? offer.quantity : null;
    return {
      id: randomUUID(), vehicleId, groupId, revision: 1, supplier: offer.supplier, brand: normalizeText(offer.brand, "brand", 120),
      article: normalizeText(offer.article, "article", 128), title: normalizeText(offer.title, "title", 500),
      warehouse: offer.warehouse === null ? null : normalizeText(offer.warehouse, "warehouse", 300), deliveryDate: offer.deliveryDate,
      deliveryDateTo, deliveryDateApproximate: offer.deliveryDateApproximate,
      link: safeLink(offer.link), supplierQuantity: quantity, requiredQuantity, purchasePrice: offer.price,
      markupPercent, regularPrice: regularPrice(offer.price, markupPercent), comment: "", lastCheckedAt: now(),
      availabilityStatus: availability(quantity, requiredQuantity),
    };
  }

  private async refreshItem(item: GarageItem, signal: AbortSignal): Promise<NormalizedSearchResult | null> {
    const checkedAt = now();
    const lookup = await this.offerLookup.findOffers(item.article, item.supplier, signal);
    signal.throwIfAborted();
    if (lookup.failed) {
      this.repository.refreshItem({ ...item, lastCheckedAt: checkedAt, availabilityStatus: "supplier_error" }, checkedAt);
      return null;
    }
    const reference = this.repository.getItemReference(item.id);
    const candidates = lookup.results.filter((result) => result.supplier === item.supplier && sameText(result.brand, item.brand) && samePurchaseArticle(item.article, result.article));
    let matches: NormalizedSearchResult[];
    if (reference) {
      matches = candidates.filter((result) => {
        const fresh = getPurchaseReference(result);
        return fresh && samePurchaseOffer({ result: item, reference }, { result, reference: fresh });
      });
    } else {
      // Legacy rows have no private routing IDs. Recover one only from a unique saved snapshot.
      const sameWarehouse = candidates.filter((result) => result.warehouse === item.warehouse);
      matches = sameWarehouse.length === 1 ? sameWarehouse : candidates.length === 1 ? candidates
        : sameWarehouse.filter((result) => result.price === item.purchasePrice && sameText(result.title.replace(/\s+/g, " "), item.title));
    }
    if (matches.length !== 1) {
      this.repository.refreshItem({ ...item, lastCheckedAt: checkedAt, availabilityStatus: "not_found" }, checkedAt);
      return null;
    }
    const offer = matches[0];
    const quantity = typeof offer.quantity === "number" && Number.isFinite(offer.quantity) && offer.quantity >= 0 ? offer.quantity : null;
    const updated = this.repository.refreshItem({
      ...item, brand: offer.brand, article: offer.article, title: offer.title, warehouse: offer.warehouse, deliveryDate: offer.deliveryDate,
      deliveryDateTo: offer.deliveryDateTo ?? null, deliveryDateApproximate: offer.deliveryDateApproximate,
      link: safeLink(offer.link), supplierQuantity: quantity, purchasePrice: offer.price,
      regularPrice: regularPrice(offer.price, item.markupPercent), lastCheckedAt: checkedAt,
      availabilityStatus: availability(quantity, item.requiredQuantity),
    }, checkedAt, getPurchaseReference(offer));
    return updated ? offer : null;
  }
}
