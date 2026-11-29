export function googleImageSearchUrl({ article, brand }) {
  const url = new URL("https://www.google.com/search");
  url.search = new URLSearchParams({ tbm: "isch", q: [brand, article].filter(Boolean).join(" ") }).toString();
  return url.href;
}

export function productRowActions(product, openPricing) {
  const actions = document.createElement("span");
  actions.className = "product-row-actions";
  const article = typeof product.article === "string" ? product.article.trim() : "";
  if (!article) return actions;

  const images = document.createElement("a");
  images.className = "photo-search-button";
  const brand = typeof product.brand === "string" ? product.brand.trim() : "";
  images.href = googleImageSearchUrl({ article, brand });
  images.target = "_blank";
  images.rel = "noopener noreferrer";
  images.title = "Поиск в Google Картинках";
  images.setAttribute("aria-label", `Найти картинки в Google: ${article}`);
  images.append(document.createElement("span"));
  actions.append(images);

  if (openPricing) {
    const price = document.createElement("button");
    price.type = "button";
    price.className = "product-pricing-button";
    price.title = "Выполнить проценку";
    price.setAttribute("aria-label", `Проценить ${article}`);
    const icon = document.createElement("span");
    icon.className = "product-search-icon";
    price.append(icon);
    price.addEventListener("click", () => openPricing(article));
    actions.append(price);
  }
  return actions;
}
