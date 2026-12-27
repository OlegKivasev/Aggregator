export const FULL_PRICING_SETTINGS = Object.freeze({
  canUseCart: true,
  canOrder: true,
  canViewOrderHistory: true,
  canViewOrderNotifications: true,
  canUseSearchHistory: true,
  canUseGarage: true,
});

export const DEFAULT_PRICING_SETTINGS = Object.freeze({
  canUseCart: true,
  canOrder: false,
  canViewOrderHistory: true,
  canViewOrderNotifications: true,
  canUseSearchHistory: true,
  canUseGarage: true,
});

export const SEARCH_ONLY_PRICING_SETTINGS = Object.freeze({
  canUseCart: false,
  canOrder: false,
  canViewOrderHistory: false,
  canViewOrderNotifications: false,
  canUseSearchHistory: false,
  canUseGarage: false,
});

export const PRICING_PRESETS = Object.freeze({
  search_only: SEARCH_ONLY_PRICING_SETTINGS,
  full_no_order: DEFAULT_PRICING_SETTINGS,
  full_with_order: FULL_PRICING_SETTINGS,
});

export function normalizePricingSettings(settings) {
  const source = settings && typeof settings === "object" ? settings : DEFAULT_PRICING_SETTINGS;
  const canUseCart = source.canUseCart === true;
  return {
    canUseCart,
    canOrder: canUseCart && source.canOrder === true,
    canViewOrderHistory: source.canViewOrderHistory === true,
    canViewOrderNotifications: source.canViewOrderNotifications === true,
    canUseSearchHistory: source.canUseSearchHistory === true,
    canUseGarage: source.canUseGarage === true,
  };
}

export function getPricingPresetId(settings) {
  const normalized = normalizePricingSettings(settings);
  for (const [id, preset] of Object.entries(PRICING_PRESETS)) {
    if (
      normalized.canUseCart === preset.canUseCart
      && normalized.canOrder === preset.canOrder
      && normalized.canViewOrderHistory === preset.canViewOrderHistory
      && normalized.canViewOrderNotifications === preset.canViewOrderNotifications
      && normalized.canUseSearchHistory === preset.canUseSearchHistory
      && normalized.canUseGarage === preset.canUseGarage
    ) {
      return id;
    }
  }
  return "custom";
}

export function getPricingAccess(user = typeof window !== "undefined" ? window.aggregatorAuthState?.user : undefined) {
  if (typeof window !== "undefined" && !window.aggregatorAuthState) {
    // Standalone test or before auth shell initialized without auth-ui.js.
    return { ...FULL_PRICING_SETTINGS };
  }
  if (!user) {
    return { ...SEARCH_ONLY_PRICING_SETTINGS };
  }
  if (user.isAdmin) {
    return { ...FULL_PRICING_SETTINGS };
  }
  if (!Array.isArray(user.permissions) || !user.permissions.includes("markup")) {
    return { ...SEARCH_ONLY_PRICING_SETTINGS };
  }
  const normalized = normalizePricingSettings(user.pricingSettings);
  if (user.remoteReadOnly === true) {
    return {
      ...SEARCH_ONLY_PRICING_SETTINGS,
      canUseSearchHistory: normalized.canUseSearchHistory,
    };
  }
  return normalized;
}

export function formatPricingBadge(settings) {
  const preset = getPricingPresetId(settings);
  if (preset === "full_with_order") return "С заказом";
  if (preset === "full_no_order") return "Без заказа";
  if (preset === "search_only") return "Только поиск";
  const s = normalizePricingSettings(settings);
  const count = [s.canUseCart, s.canOrder, s.canViewOrderHistory, s.canViewOrderNotifications, s.canUseSearchHistory, s.canUseGarage].filter(Boolean).length;
  return `${count} из 6`;
}

export function formatPricingSummary(settings) {
  const preset = getPricingPresetId(settings);
  if (preset === "full_with_order") return "Полная с заказом";
  if (preset === "full_no_order") return "Полная без заказа";
  if (preset === "search_only") return "Только поиск";
  const s = normalizePricingSettings(settings);
  const parts = [];
  if (s.canUseCart) parts.push(s.canOrder ? "Корзина и заказ" : "Корзина (без заказа)");
  if (s.canViewOrderHistory) parts.push("История заказов");
  if (s.canViewOrderNotifications) parts.push("Уведомления");
  if (s.canUseSearchHistory) parts.push("История поиска");
  if (s.canUseGarage) parts.push("Гараж");
  return parts.join(" · ") || "Только поиск";
}
