export type OrderFulfillment = "processing" | "in_transit" | "ready" | "delivered" | "cancelled" | "partially_cancelled" | "partial" | "returned" | "unknown";

/** Server-only marker for ambiguous positions, preserved when history is sliced but omitted from JSON. */
export const ambiguousOrderPosition = Symbol("ambiguousOrderPosition");

export interface OrderHistoryItem {
  [ambiguousOrderPosition]?: true;
  positionId?: string;
  /** Armtek offer terms saved when this position was ordered through the aggregator. */
  returnDays?: number;
  /** Autopiter history can omit the original article, represented as an empty string. */
  article: string;
  brand: string | null;
  title: string | null;
  quantity: number;
  price: number | null;
  status: string | null;
  fulfillment: OrderFulfillment;
  /** Confirmed quantities of a settled position with both receipt and cancellation. */
  fulfillmentQuantities?: { delivered: number; cancelled: number };
  /** Confirmed cancellation count, including a position that is still partly pending. */
  cancelledQuantity?: number;
  /** Confirmed received quantity, including a position still partly pending. */
  deliveredQuantity?: number;
  /** Quantity with a confirmed return document. */
  returnedQuantity?: number;
  expectedDate: string | null;
  guaranteedDate: string | null;
  warehouse: string | null;
  receipt?: {
    status?: string;
    comment?: string;
    refusalCount?: number;
    storeCount?: number;
    releaseCount?: number;
    reservedQuantity?: number;
    confirmedQuantity?: number;
    total?: number;
  };
}

export interface OrderHistoryOrder {
  number: string;
  /** Supplier document reference, separate from the stable order number. */
  documentNumber?: string;
  date: string | null;
  /** The displayed order was split by the item limit of the history response. */
  itemsLimited?: true;
  receipt?: {
    status?: string;
    orderTotal?: number;
    deliveryType?: string;
    deliveryAddress?: string;
    paymentType?: string;
  };
  /** When the aggregator last detected an increase in confirmed cancellations. */
  cancellationDetectedAt?: string;
  items: OrderHistoryItem[];
}

export interface OrderHistory {
  orders: OrderHistoryOrder[];
  limited: boolean;
}

export type SupplierOrderHistoryQuery =
  | { supplier: "armtek"; from: string; to: string }
  | { supplier: "autopiter"; from: string; to: string }
  | { supplier: "forum-auto" }
  | { supplier: "rossko"; period?: { from: string; to: string } };
