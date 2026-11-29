// The same alphabet and Ё/Е folding as КомпактныйКлючАртикула in 1C.
export const compactStockText = (value) => value.toLowerCase().replaceAll("ё", "е").replace(/[^a-zа-я0-9]/gu, "");

export const pricingStockKey = (article, brand) => JSON.stringify([
  compactStockText(article), compactStockText(brand) || (brand.trim() ? "?" : ""),
]);
