export const supplierIds = ["rossko", "armtek", "part-kom", "stparts", "forum-auto", "autopiter", "motordetal", "mladov"] as const;
export type SupplierId = typeof supplierIds[number];

export type SupplierSearchStatus =
  | "searching"
  | "completed"
  | "timeout"
  | "auth_error"
  | "error";

export interface SearchQuery {
  article: string;
  suppliers?: SupplierId[];
  // Offer refresh uses the exact suffix stored with the supplier's offer.
  preserveArticleSuffix?: boolean;
  // Optional narrow hints used by cart offer refresh to avoid querying unrelated brands/makers.
  brands?: string[];
  partKomMakerId?: string;
}

export interface AnalogSearchQuery extends SearchQuery {
  mode: "analogs";
  brand: string;
}

export interface BrandDiscoveryQuery extends SearchQuery {
  mode: "brands";
}

export type SupplierSearchQuery = SearchQuery | AnalogSearchQuery | BrandDiscoveryQuery;

export interface NormalizedSearchResult {
  supplier: SupplierId;
  brand: string;
  article: string;
  title: string;
  price: number;
  quantity?: number | null;
  warehouse: string | null;
  warehouseFull?: string | null;
  warehouseColor?: "green" | "blue" | "red" | null;
  warehouseRating?: string | null;
  deliveryDate: string | null;
  deliveryDateTo?: string | null;
  deliveryDateApproximate: boolean;
  isReturnable?: boolean;
  autopiterReliableSupplier?: boolean;
  autopiterStatusName?: string | null;
  autopiterStoreType?: number | null;
  autopiterCertificateUrl?: string | null;
  autopiterSuccessPercent?: number | null;
  autopiterMinOrderQty?: number | null;
  autopiterRefusalType?: number | null;
  autopiterSalesRating?: number | null;
  rosskoMultiplicity?: number | null;
  rosskoStockType?: number | null;
  rosskoExtra?: number | null;
  rosskoPartnerWarehouse?: boolean;
  partKomSuccessPercent?: number | null;
  partKomRefusalPercent?: number | null;
  partKomBadProvider?: boolean;
  partKomFastProvider?: boolean;
  partKomReliableBrand?: boolean;
  partKomMinOrderQty?: number | null;
  partKomWarranty?: boolean;
  armtekSuccessPercent?: number | null;
  armtekPartnerWarehouse?: boolean;
  armtekOwnWarehouse?: boolean;
  armtekMultiplicity?: number | null;
  armtekMinOrderQty?: number | null;
  link: string;
  isAnalog?: boolean;
}

export interface SupplierSessionState {
  supplier: SupplierId;
  authorized: boolean;
  lastCheckedAt: string | null;
  lastAuthorizedAt: string | null;
  details?: string;
  monitored?: boolean;
  authLost?: boolean;
}

export interface SupplierSessionValidationResult {
  supplier: SupplierId;
  status: "connected" | "expired" | "error";
}

export interface RosskoApiCredentials {
  key1: string;
  key2: string;
}

export interface ArmtekCredentials {
  login: string;
  password: string;
}

export interface PartKomCredentials {
  login: string;
  password: string;
}

export interface StpartsCredentials {
  login: string;
  password: string;
}

export interface AutopiterCredentials {
  login: string;
  password: string;
}

export interface ForumAutoCredentials {
  login: string;
  password: string;
}

export interface MotorDetalCredentials {
  login: string;
  password: string;
}

export interface MladovCredentials {
  login: string;
  password: string;
}

export interface SupplierSearchContext {
  signal: AbortSignal;
  timeoutMs: number;
}

export interface SearchSupplierStatusEvent {
  type: "supplier_status";
  supplier: SupplierId;
  status: SupplierSearchStatus;
  details?: string;
}

export interface SearchResultEvent {
  type: "result";
  result: NormalizedSearchResult;
  offerId?: string;
  cartAvailable?: boolean;
}

export interface SearchBrandCandidatesEvent {
  type: "brand_candidates";
  supplier: SupplierId;
  brands: string[];
}

export interface SearchStartedEvent {
  type: "search_started";
  article: string;
  suppliers: SupplierId[];
  articleVariants?: ArticleSearchVariant[];
}

export interface ArticleSearchVariant {
  article: string;
  form: "short" | "full";
}

export interface SearchCompletedEvent {
  type: "search_completed";
  article: string;
}

export interface SearchFatalEvent {
  type: "fatal_error";
  message: string;
}

export type SearchStreamEvent =
  | SearchSupplierStatusEvent
  | SearchResultEvent
  | SearchBrandCandidatesEvent
  | SearchStartedEvent
  | SearchCompletedEvent
  | SearchFatalEvent;
