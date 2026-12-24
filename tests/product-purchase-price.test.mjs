import assert from "node:assert/strict";
import test from "node:test";
import {
  parseProductEditResult,
  parseSetPurchasePriceInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";

test("parseSetPurchasePriceInput validates productId and rounds positive price", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(parseSetPurchasePriceInput(id, { price: 1250.456 }), {
    productId: id,
    price: 1250.46,
  });

  assert.throws(() => parseSetPurchasePriceInput("bad-id", { price: 100 }));
  assert.throws(() => parseSetPurchasePriceInput(id, { price: 0 }));
  assert.throws(() => parseSetPurchasePriceInput(id, { price: -50 }));
  assert.throws(() => parseSetPurchasePriceInput(id, { price: 0.001 }));
  assert.throws(() => parseSetPurchasePriceInput(id, { price: "100" }));
  assert.throws(() => parseSetPurchasePriceInput(id, {}));
});

test("parseProductEditResult and validateProductEditResponse handle setPurchasePrice", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const otherId = "22222222-2222-4222-8222-222222222222";
  const okResult = parseProductEditResult({
    action: "setPurchasePrice",
    productId: id,
    ok: true,
    priceDocumentNumber: "УЦ-000123",
    purchasePrice: 1250,
    retailPrice: 1750,
    prices: [
      {
        typeId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "Закупочная",
        amount: 1250,
        currency: "RUB",
        unit: "шт",
        characteristic: "",
        primary: true,
      },
      {
        typeId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        name: "Розничная",
        amount: 1750,
        currency: "RUB",
        unit: "шт",
        characteristic: "",
        primary: true,
      },
    ],
  });
  assert.equal(okResult.action, "setPurchasePrice");
  assert.equal(okResult.ok, true);
  assert.equal(okResult.priceDocumentNumber, "УЦ-000123");
  assert.equal(okResult.purchasePrice, 1250);
  assert.equal(okResult.retailPrice, 1750);
  assert.equal(okResult.prices?.length, 2);

  validateProductEditResponse(
    { action: "setPurchasePrice", productId: id, actionId: "act-1", price: 1250 },
    okResult,
  );
  assert.throws(() => validateProductEditResponse(
    { action: "setPurchasePrice", productId: otherId, actionId: "act-1", price: 1250 },
    okResult,
  ));

  const errResult = parseProductEditResult({
    action: "setPurchasePrice",
    productId: id,
    ok: false,
    error: "Нет прав на проведение документа «Установка цен номенклатуры».",
  });
  assert.deepEqual(errResult, {
    action: "setPurchasePrice",
    productId: id,
    ok: false,
    error: "Нет прав на проведение документа «Установка цен номенклатуры».",
  });
});
