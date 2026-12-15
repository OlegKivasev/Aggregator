import assert from "node:assert/strict";
import test from "node:test";
import {
  allCompactArticleKeys as frontendAllKeys,
  canonicalArticleKey as frontendCanonicalKey,
} from "../src/frontend/article-variants.js";
import {
  allCompactArticleKeys as backendAllKeys,
  canonicalArticleKey as backendCanonicalKey,
} from "../src/backend/article-search-variants.ts";
import {
  compileHistorySearchQuery,
  matchesHistorySearchQuery,
  prepareHistoryOrderEntry,
} from "../src/frontend/order-history-search.js";
import {
  getCartQuantityForNomenclature,
  getCartStatusForNomenclature,
} from "../src/frontend/cart-ui.js";
import { parseStockResult } from "../src/backend/nomenclature/stock-contract.ts";
import { documentResult } from "../src/backend/repairs/documents.ts";

test("canonicalArticleKey and allCompactArticleKeys match full and incomplete VAZ articles on frontend and backend", () => {
  for (const [canonicalKey, allKeys] of [
    [frontendCanonicalKey, frontendAllKeys],
    [backendCanonicalKey, backendAllKeys],
  ]) {
    assert.equal(canonicalKey("2109-6205012-10"), canonicalKey("21090-6205012-10"));
    assert.equal(canonicalKey("2109620501210"), canonicalKey("21090-6205012-10"));
    const k1 = canonicalKey("1119-2902712");
    assert.equal(k1, canonicalKey("11190-2902712"));
    assert.equal(k1, canonicalKey("1119-2902712-00"));
    assert.equal(k1, canonicalKey("11190-2902712-00"));
    assert.equal(canonicalKey("11196-2902712"), canonicalKey("11196-2902712-00"));
    assert.notEqual(canonicalKey("11196-2902712-00"), canonicalKey("11196-2902712-10"));
    assert.equal(canonicalKey("'21700372407000"), canonicalKey("2170-3724070"));
    assert.equal(canonicalKey("'21703724070"), canonicalKey("2170-3724070"));
    assert.equal(canonicalKey("2170/3724070-00"), canonicalKey("2170-3724070"));
    assert.equal(canonicalKey("№ 2170.3724070"), canonicalKey("2170-3724070"));
    assert.equal(canonicalKey("W 914/2"), canonicalKey("W-914.2"));
    assert.deepEqual(new Set(allKeys("1119-2902712")), new Set([
      "11192902712",
      "111902902712",
      "1119290271200",
      "11190290271200",
    ]));
  }
});

test("order history search finds orders by both full and incomplete VAZ article variants", () => {
  const entry = prepareHistoryOrderEntry({
    number: "ORD-1",
    date: "2026-12-15",
    items: [{ article: "21090-6205012-10", brand: "БРТ", title: "Уплотнитель", quantity: 2, price: 300 }],
  }, "part-kom", "PartKOM", false);
  assert.equal(matchesHistorySearchQuery(entry, compileHistorySearchQuery("2109-6205012-10")), true);
  assert.equal(matchesHistorySearchQuery(entry, compileHistorySearchQuery("21090-6205012-10")), true);
});

test("cart-ui matches full/incomplete VAZ articles and detects interchangeable items in cart", () => {
  const state = globalThis.__aggregatorCartState;
  state.cartNomenclatureItems.clear();
  state.cartNomenclatureItems.set(frontendCanonicalKey("2109-6205012-10"), [
    { brandKey: "брт", article: "2109-6205012-10", brand: "БРТ", quantity: 3 },
  ]);

  assert.equal(getCartQuantityForNomenclature("21090-6205012-10", "Уплотнитель стекла | БРТ"), 3);
  assert.equal(getCartQuantityForNomenclature("2109-6205012-10", "Уплотнитель стекла | БРТ"), 3);

  const directStatus = getCartStatusForNomenclature({
    article: "21090-6205012-10",
    name: "Уплотнитель стекла | БРТ",
    replacements: [{ id: "11111111-1111-4111-8111-111111111111", article: "2109-6205012-10", name: "Уплотнитель | БРТ" }],
  });
  assert.equal(directStatus.directQty, 3);
  assert.equal(directStatus.replacementQty, 0);

  const replStatus = getCartStatusForNomenclature({
    article: "2108-6205012-10",
    name: "Уплотнитель стекла | LADA",
    replacements: [
      { id: "22222222-2222-4222-8222-222222222222", article: "21090-6205012-10", name: "Уплотнитель стекла | БРТ" },
    ],
    stockDetails: {
      original: 0,
      replacements: [
        { id: "22222222-2222-4222-8222-222222222222", article: "21090-6205012-10", name: "Уплотнитель стекла | БРТ", quantity: 1 },
      ],
    },
  });
  assert.equal(replStatus.directQty, 0);
  assert.equal(replStatus.replacementQty, 3);
  assert.equal(replStatus.replacementMatches.length, 1);

  // Exact screenshot regression: cart has Автоваз "'21700372407000", nomenclature has "Провод АКБ плюс 2170 | Slon" ("2170-3724070")
  state.cartNomenclatureItems.clear();
  state.cartNomenclatureItems.set(frontendCanonicalKey("'21700372407000"), [
    { brandKey: "автоваз", article: "'21700372407000", brand: "Автоваз", quantity: 1 },
  ]);
  const sameArticleOtherBrand = getCartStatusForNomenclature({
    article: "2170-3724070",
    name: "Провод АКБ плюс 2170 | Slon",
  });
  assert.equal(sameArticleOtherBrand.directQty, 0);
  assert.equal(sameArticleOtherBrand.replacementQty, 1);
  assert.equal(sameArticleOtherBrand.replacementMatches[0].brand, "Автоваз");

  const sameArticleSameBrand = getCartStatusForNomenclature({
    article: "2170-3724070",
    name: "Провод АКБ плюс 2170 | АвтоВАЗ",
  });
  assert.equal(sameArticleSameBrand.directQty, 1);
  assert.equal(sameArticleSameBrand.replacementQty, 0);

  state.cartNomenclatureItems.clear();
});

test("stock-contract parses optional replacements array on StockProduct", () => {
  const result = parseStockResult({
    requestId: "11111111-1111-4111-8111-111111111111",
    leaseId: "22222222-2222-4222-8222-222222222222",
    status: "completed",
    hasMore: false,
    products: [{
      id: "33333333-3333-4333-8333-333333333333",
      name: "Фильтр масляный | LADA",
      article: "2108-1012005",
      quantity: 0,
      replacements: [{
        id: "44444444-4444-4444-8444-444444444444",
        name: "Фильтр масляный | MANN",
        article: "W914/2",
      }],
    }],
  }, true);
  assert.equal(result.products[0].replacements?.length, 1);
  assert.equal(result.products[0].replacements?.[0].article, "W914/2");
});

test("documents contract accepts needsPrices and row stockDetails for receipts", () => {
  const listRes = documentResult({
    view: "documents",
    operation: "list",
    hasMore: false,
    items: [{
      id: "11111111-1111-4111-8111-111111111111",
      date: "2026-12-15T10:00:00",
      number: "0001",
      incomingNumber: "",
      party: "PartKOM",
      warehouse: "Основной",
      organization: "ИП",
      total: 1000,
      posted: true,
      deletionMark: false,
      pricesSet: true,
      needsPrices: false,
    }],
  });
  assert.equal(listRes.items[0].needsPrices, false);
  assert.equal(listRes.items[0].pricesSet, true);

  const getRes = documentResult({
    view: "documents",
    operation: "get",
    documentId: "11111111-1111-4111-8111-111111111111",
    version: "v1",
    document: {
      date: "2026-12-15T10:00:00",
      number: "0001",
      posted: true,
      operationName: "Поступление от поставщика",
      partyId: "22222222-2222-4222-8222-222222222222",
      party: "PartKOM",
      contractId: "",
      contract: "",
      organizationId: "33333333-3333-4333-8333-333333333333",
      organization: "ИП",
      warehouseId: "44444444-4444-4444-8444-444444444444",
      warehouse: "Основной",
      incomingNumber: "",
      incomingDate: "",
      supplierOrderId: "",
      supplierOrder: "",
      customerOrderId: "",
      customerOrder: "",
      comment: "",
      upd: false,
      vat: false,
      vatIncluded: false,
      editable: true,
      total: 1000,
      pricesSet: true,
      needsPrices: false,
      rows: [{
        name: "Фильтр | LADA",
        article: "2108-1012005",
        line: 1,
        productId: "55555555-5555-4555-8555-555555555555",
        service: false,
        quantity: 1,
        price: 1000,
        discount: 0,
        total: 1000,
        tax: 0,
        rate: 0,
        stockOrig: 1,
        stockRepl: 2,
        stockDetails: {
          original: 1,
          replacements: [{
            id: "66666666-6666-4666-8666-666666666666",
            name: "Фильтр | MANN",
            article: "W914/2",
            quantity: 2,
          }],
        },
        buyer: "Иванов И.И.",
        buyerOrderId: "77777777-7777-4777-8777-777777777777",
      }],
    },
  });
  assert.equal(getRes.document.needsPrices, false);
  assert.equal(getRes.document.rows[0].stockDetails?.replacements.length, 1);
});
