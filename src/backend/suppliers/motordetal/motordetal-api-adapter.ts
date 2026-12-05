import { motorDetalConfig } from "../../config.ts";
import type { SupplierSessionManager } from "../../session/session-manager.ts";
import type { MotorDetalCredentials, NormalizedSearchResult, SearchQuery, SupplierSearchContext, SupplierSessionState } from "../../types.ts";
import { SupplierIntegrationError } from "../errors.ts";
import type { SupplierAdapter } from "../supplier-adapter.ts";
import {
  getMotorDetalTokenStateGeneration,
  hasMotorDetalTokenState,
  motorDetalApiRequest,
  motorDetalBaseUrl,
} from "./motordetal-auth.ts";

interface MotorDetalUser {
  customerGroup?: { id?: string | number; zone?: string | number } | null;
  customerGroupId?: string | number | null;
  warehouseId?: string | number | null;
  zone?: string | number | null;
}

interface MotorDetalInitData {
  user?: MotorDetalUser;
  settings?: Record<string, unknown>;
}

interface MotorDetalPrice {
  price?: number | string;
  quantity?: unknown;
  warehouseGroupId?: string | number;
  warehouseGroupHeader?: string;
  warehouseGroupShortHeader?: string;
  warehouseGroupAddress?: string;
  deliveryDate?: string | null;
}

interface MotorDetalProduct {
  syncUid?: string;
  header?: string;
  fullHeader?: string;
  articul?: string;
  manufacturerHeader?: string;
  supplyTerm?: number | string;
  url?: string;
  prices?: MotorDetalPrice[];
  commercePrice?: { price?: number | string };
}

interface MotorDetalPage {
  content?: MotorDetalProduct[];
}

interface MotorDetalDeliveryDate {
  productUid?: string;
  warehouseGroupId?: string | number;
  deliveryDate?: string | null;
}

function normalizeArticle(value: string): string {
  return value.replace(/[^A-Z0-9А-Я]/gi, "").toUpperCase();
}

function parsePrice(value: string | number | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  if (!value) {
    return null;
  }

  const parsed = Number(value.replace(/\s+/g, "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function dateFromSupplyTerm(value: string | number | undefined): string | null {
  const days = Number(value);
  if (!Number.isFinite(days) || days < 0) {
    return null;
  }

  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + Math.ceil(days)).toISOString();
}

export function parseMotorDetalQuantity(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

function getSetting(settings: Record<string, unknown> | undefined, names: string[]): string | undefined {
  for (const name of names) {
    const value = settings?.[name];
    if (typeof value === "string" || typeof value === "number") {
      return String(value);
    }
  }

  return undefined;
}

async function getDeliveryDates(
  products: MotorDetalProduct[],
  signal: AbortSignal,
  credentials?: MotorDetalCredentials | null,
): Promise<Map<string, string>> {
  const productUids = products.map((product) => product.syncUid).filter((value): value is string => Boolean(value));
  const warehouseGroups = [...new Set(products.flatMap((product) => product.prices || []).map((price) => price.warehouseGroupId).filter((value) => value !== undefined))];

  if (!productUids.length || !warehouseGroups.length) {
    return new Map();
  }

  const params = new URLSearchParams({
    products: JSON.stringify(productUids),
    warehouseGroups: JSON.stringify(warehouseGroups),
  });

  const rows = await motorDetalApiRequest<MotorDetalDeliveryDate[]>("delivery-date/", params, signal, credentials);
  return new Map(
    rows
      .filter((row) => row.productUid && row.warehouseGroupId !== undefined && row.deliveryDate)
      .map((row) => [`${row.productUid}|${row.warehouseGroupId}`, row.deliveryDate as string]),
  );
}

const initCacheTtlMs = 5 * 60_000;

export class MotorDetalApiAdapter implements SupplierAdapter {
  readonly id = "motordetal";
  readonly displayName = "MotorDetal";
  readonly timeoutMs = motorDetalConfig.searchTimeoutMs;
  private cachedInit: { data: MotorDetalInitData; generation: number; expiresAt: number } | null = null;

  async ensureSession(sessionManager: SupplierSessionManager): Promise<SupplierSessionState> {
    if (hasMotorDetalTokenState()) {
      return sessionManager.markChecked(this.id, "MotorDetal stored session is available");
    }

    if (!sessionManager.getMotorDetalCredentials()) {
      return sessionManager.markUnauthorized(this.id, "MotorDetal login and password are not configured");
    }

    return sessionManager.markChecked(this.id, "MotorDetal credentials are available");
  }

  async validateSession(context: SupplierSearchContext, _sessionManager: SupplierSessionManager): Promise<void> {
    const generation = getMotorDetalTokenStateGeneration();
    const data = await motorDetalApiRequest<MotorDetalInitData>("init", undefined, context.signal);
    this.cachedInit = { data, generation, expiresAt: Date.now() + initCacheTtlMs };
  }

  private async getInitData(signal: AbortSignal, credentials: MotorDetalCredentials | null): Promise<MotorDetalInitData> {
    const generation = getMotorDetalTokenStateGeneration();
    if (this.cachedInit && this.cachedInit.generation === generation && this.cachedInit.expiresAt > Date.now()) {
      return this.cachedInit.data;
    }
    const data = await motorDetalApiRequest<MotorDetalInitData>("init", undefined, signal, credentials);
    if (getMotorDetalTokenStateGeneration() === generation) {
      this.cachedInit = { data, generation, expiresAt: Date.now() + initCacheTtlMs };
    }
    return data;
  }

  async search(
    query: SearchQuery,
    context: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = sessionManager.getMotorDetalCredentials();
    const init = await this.getInitData(context.signal, credentials);
    const params = new URLSearchParams({
      keyword: query.article.trim(),
      catalog_id: "0",
      limit: "100",
    });
    const region = init.user?.customerGroup?.id ?? init.user?.customerGroupId ?? getSetting(init.settings, ["region", "regionId"]);
    const zone = init.user?.customerGroup?.zone ?? init.user?.zone ?? getSetting(init.settings, ["zone", "zoneId"]);

    if (region !== undefined && region !== null) {
      params.set("region", String(region));
    }
    if (zone !== undefined && zone !== null) {
      params.set("zone", String(zone));
    }
    if (init.user?.warehouseId !== undefined && init.user.warehouseId !== null) {
      params.set("warehouse", String(init.user.warehouseId));
    }

    const page = await motorDetalApiRequest<MotorDetalPage>("product/filter", params, context.signal, credentials);
    if (!Array.isArray(page.content)) {
      throw new SupplierIntegrationError("MotorDetal API returned an invalid product page");
    }
    const target = normalizeArticle(query.article);
    const products = page.content.filter((product) => normalizeArticle(product.articul || "") === target);
    const deliveryDates = await getDeliveryDates(products, context.signal, credentials);
    for (const product of products) {
      const brand = product.manufacturerHeader?.trim();
      const article = product.articul?.trim();
      const title = product.fullHeader?.trim() || product.header?.trim();
      if (!brand || !article || !title) {
        continue;
      }
      const link = product.url
        ? new URL(`/product/${product.url}`, motorDetalBaseUrl).toString()
        : new URL(`/catalog?keyword=${encodeURIComponent(query.article)}&page=1`, motorDetalBaseUrl).toString();
      const prices = product.prices?.length ? product.prices : [{ price: product.commercePrice?.price }];

      for (const offer of prices) {
        const price = parsePrice(offer.price);
        if (price === null || offer.quantity === 0) {
          continue;
        }

        const quantity = parseMotorDetalQuantity(offer.quantity);

        const deliveryDate = offer.deliveryDate || deliveryDates.get(`${product.syncUid}|${offer.warehouseGroupId}`) || dateFromSupplyTerm(product.supplyTerm);
        onResult({
          supplier: this.id,
          brand,
          article,
          title,
          price,
          quantity,
          warehouse: offer.warehouseGroupShortHeader || offer.warehouseGroupHeader || null,
          warehouseFull: offer.warehouseGroupAddress || offer.warehouseGroupHeader || null,
          deliveryDate,
          deliveryDateApproximate: !offer.deliveryDate && !deliveryDates.has(`${product.syncUid}|${offer.warehouseGroupId}`),
          link,
        });
      }
    }
  }
}
