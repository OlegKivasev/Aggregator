import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { CartApplicationService } from "../src/backend/purchasing/cart-application-service.ts";
import { SqliteCartRepository } from "../src/backend/purchasing/sqlite-cart-repository.ts";
import { attachPurchaseReference, getPurchaseReference, purchaseOfferKey } from "../src/backend/purchasing/purchase-offer.ts";
import { parseArmtekReturnDays } from "../src/backend/suppliers/armtek/armtek-api-adapter.ts";
import { parsePartKomApiResults } from "../src/backend/suppliers/part-kom/part-kom-api-adapter.ts";
import { parseForumAutoApiResults, parseForumAutoApiAnalogResults, parseForumAutoApiResponse } from "../src/backend/suppliers/forum-auto/forum-auto-api-adapter.ts";
import { normalizeRosskoApiSearchResults, normalizeRosskoApiAnalogResults } from "../src/backend/suppliers/rossko/rossko-api-adapter.ts";
import { parseArmtekOrderDetails, parseArmtekOrderResult, parseArmtekOrderHistory } from "../src/backend/suppliers/armtek/armtek-order.ts";
import { parseForumAutoOrderResult, placeForumAutoOrder } from "../src/backend/suppliers/forum-auto/forum-auto-api-adapter.ts";
import { buildRosskoOrderEnvelope, parseRosskoOrderResult, parseRosskoOrdersDetails } from "../src/backend/suppliers/rossko/rossko-api-adapter.ts";
import { getPartKomOrderChoices, parsePartKomMotion, parsePartKomMotionHttpResponse, placePartKomOrder } from "../src/backend/suppliers/part-kom/part-kom-order.ts";
import { allowedRosskoOrderChoices, RealOrderApplicationService, resolveRosskoOrderDefaults } from "../src/backend/application/real-order-application-service.ts";
import { SupplierSessionManager } from "../src/backend/session/session-manager.ts";
import { SupplierIntegrationError, SupplierTimeoutError } from "../src/backend/errors.ts";

// All offers and upstream responses in this file are fictional fixtures.
const suppliers = ["armtek", "part-kom", "forum-auto", "rossko"];
const references = { armtek: { supplier: "armtek", keyzak: "TEST01" }, "part-kom": { supplier: "part-kom", makerId: "101", providerId: "202" },
  "forum-auto": { supplier: "forum-auto", warehouse: "Тестовый склад", gid: "fixture-gid" }, rossko: { supplier: "rossko", partGuid: "fixture-guid", stockId: "fixture-stock" } };
const reference = (supplier = "armtek") => references[supplier];
const supplierOrigins = { armtek: "https://etp.armtek.ru/", "part-kom": "https://www.part-kom.ru/",
  "forum-auto": "https://itrade.forum-auto.ru/", rossko: "https://samara.rossko.ru/" };
const result = (supplier = "armtek", quantity = 4) => attachPurchaseReference({ supplier, brand: "TEST", article: "A1", title: "Тестовая деталь",
  price: 100, quantity, warehouse: "Тестовый склад", deliveryDate: null, deliveryDateApproximate: false, link: supplierOrigins[supplier] }, reference(supplier));
const line = (supplier = "armtek") => ({ id: randomUUID(), result: result(supplier), quantity: 2, reference: reference(supplier) });

const withCart = async (check, realOrder = null) => {
  const directory = mkdtempSync(join(tmpdir(), "aggregator-cart-"));
  const path = join(directory, "cart.sqlite");
  let service = new CartApplicationService(new SqliteCartRepository(path), realOrder);
  try { await check(service, () => { service.close(); service = new CartApplicationService(new SqliteCartRepository(path), realOrder); return service; }, path); }
  finally { service.close(); rmSync(directory, { recursive: true, force: true }); }
};

test("batch cart additions validate every offer before saving, merge quantities and preserve revision guards", async () => {
  await withCart((cart) => {
    const first = randomUUID();
    const second = randomUUID();
    assert.equal(cart.registerOffer(first, result("armtek", 4)), true);
    assert.equal(cart.registerOffer(second, result("part-kom", 3)), true);
    const additions = [{ offerId: first, quantity: 2 }, { offerId: second, quantity: 1 }];
    assert.throws(() => cart.mutate("add", { revision: 0, offers: [...additions, { offerId: randomUUID(), quantity: 1 }] }), /устарело/);
    assert.equal(cart.view().revision, 0);
    assert.equal(cart.view().count, 0);
    const added = cart.mutate("add", { revision: 0, offers: additions });
    assert.equal(added.revision, 1);
    assert.equal(added.count, 3);
    assert.throws(() => cart.mutate("add", { revision: 0, offers: additions }), /изменилась/);
    assert.throws(() => cart.mutate("add", { revision: 1, offers: [{ offerId: second, quantity: 1 }, { offerId: first, quantity: 3 }] }), /Количество/);
    assert.equal(cart.view().revision, 1);
    assert.equal(cart.view().count, 3);
    for (const offers of [[], null, [null], [false], [[]], [{ offerId: first, quantity: .5 }], Array(501).fill(additions[0])]) {
      assert.throws(() => cart.mutate("add", { revision: 1, offers }));
    }
    assert.equal(cart.view().count, 3);
    assert.equal(cart.mutate("add", { revision: 1, offers: [{ offerId: first, quantity: 1 }, { offerId: first, quantity: 1 }] }).count, 5);
  });
});

test("Armtek return periods accept documented integers and do not change offer identity", async () => {
  for (const [value, expected] of [[14, 14], [" 0014 ", 14], [0, 0], ["0000", 0], [9999, 9999]]) {
    assert.equal(parseArmtekReturnDays(value), expected);
  }
  for (const value of [undefined, null, "", "  ", false, true, [], {}, -1, 1.5, Infinity, NaN, "14 days", "1e2", 10000]) {
    assert.equal(parseArmtekReturnDays(value), null);
  }
  assert.equal(purchaseOfferKey(result(), reference()), purchaseOfferKey(result(), { ...reference(), returnDays: 14 }));
  await withCart((cart) => {
    const id = randomUUID();
    cart.registerOffer(id, result());
    cart.mutate("add", { offerId: id, quantity: 1, revision: 0 });
    const newerId = randomUUID();
    cart.registerOffer(newerId, attachPurchaseReference(result(), { ...reference(), returnDays: 14 }));
    cart.mutate("add", { offerId: newerId, quantity: 1, revision: 1 });
    assert.equal(cart.view().items.length, 1);
    assert.equal(cart.view().count, 2);
    assert.equal(JSON.stringify(cart.view()).includes("returnDays"), false);
  });
});

const armtekReturnHistory = (positions = ["000010", "000020"]) => parseArmtekOrderHistory({ DATA: positions.map((POSNR) => ({
  ORDER: "RETURN-1", POSNR, PIN: "A1", BRAND: "TEST", KWMENG: "1", ORDER_DATE: "20261016120000", RETDAYS: "9999",
})) });

test("Armtek stores refreshed return terms only for confirmed positions and restores them in history", async () => {
  const gateway = {
    refresh: async (lines) => lines.map((item) => ({ ...item, reference: { ...item.reference, returnDays: 14 } })),
    choices: async () => ({}),
    prepare: async (_supplier, lines) => async () => parseArmtekOrderResult({ ITEMS: [{
      PIN: "A1", BRAND: "TEST", KEYZAK: "TEST01", REMAIN: "1",
      RESULT: [{ KWMENG: "1", KEYZAK: "TEST01", VBELN: "RETURN-1", POSNR: "0000000010" }],
    }] }, lines),
  };
  await withCart(async (cart, reopen) => {
    const id = randomUUID();
    cart.registerOffer(id, attachPurchaseReference(result(), { ...reference(), returnDays: 30 }));
    cart.mutate("add", { offerId: id, quantity: 2, revision: 0 });
    const refreshed = await cart.refreshForOrder(1, "armtek", new AbortController().signal);
    const response = await cart.order(refreshed.revision, "armtek", [cart.view().items[0].id], {}, new AbortController().signal);
    assert.equal(response.cart.count, 1);
    assert.equal(response.results[0].result.confirmed[0].armtekOrders[0].returnDays, 14);
    assert.equal(response.results[0].result.confirmed[0].armtekOrders[0].positionId, "10");
    const restored = reopen();
    assert.deepEqual(restored.withArmtekReturnDays(armtekReturnHistory()).orders[0].items.map((item) => item.returnDays), [14, undefined]);
    for (const field of ["article", "brand"]) {
      const history = armtekReturnHistory(["10"]);
      history.orders[0].items[0][field] = "OTHER";
      assert.equal(restored.withArmtekReturnDays(history).orders[0].items[0].returnDays, undefined);
    }
    const otherOrder = armtekReturnHistory(["10"]);
    otherOrder.orders[0].number = "EXTERNAL-ORDER";
    assert.equal(restored.withArmtekReturnDays(otherOrder).orders[0].items[0].returnDays, undefined);
    assert.equal(restored.withArmtekReturnDays(armtekReturnHistory([null])).orders[0].items[0].returnDays, undefined);
  }, gateway);
});

test("Armtek zero return days survive persistence, while a rolled back confirmation stores nothing", async () => {
  await withCart((cart, _reopen, path) => {
    const id = randomUUID();
    cart.registerOffer(id, attachPurchaseReference(result(), { ...reference(), returnDays: 0 }));
    cart.mutate("add", { offerId: id, quantity: 1, revision: 0 });
    const repository = new SqliteCartRepository(path);
    try {
      const lineId = cart.view().items[0].id;
      const attempt = repository.beginOrder("armtek", [lineId]);
      const confirmed = [{ id: lineId, acceptedQuantity: 1, armtekOrders: [{ orderId: "RETURN-1", positionId: "10", returnDays: 0, quantity: 1 }] }];
      assert.throws(() => repository.finishOrder("missing-attempt", confirmed), /attempt is missing/);
      assert.equal(cart.view().count, 1);
      assert.equal(cart.withArmtekReturnDays(armtekReturnHistory()).orders[0].items[0].returnDays, undefined);
      repository.finishOrder(attempt, confirmed);
      assert.equal(cart.withArmtekReturnDays(armtekReturnHistory()).orders[0].items[0].returnDays, 0);
    } finally { repository.close(); }
  });
});

test("PartKOM checkout uses documented regular delivery without requesting pickup points", async () => {
  const sessions = new SupplierSessionManager();
  sessions.setPartKomCredentials({ login: "test", password: "test" });
  const service = new RealOrderApplicationService(sessions, async () => { throw new Error("Unexpected search"); });
  const choices = await service.choices(["part-kom"], new AbortController().signal);
  assert.deepEqual(choices.partKom, getPartKomOrderChoices());
  assert.deepEqual(choices.partKom.deliveries, [
    { id: "regular", type: "regular", label: "Регулярная доставка (ближайшая волна)" },
  ]);
  assert.equal(typeof await service.prepare("part-kom", [line("part-kom")], { partKom: { deliveryId: "regular" } }, new AbortController().signal), "function");
  const fractionalPrice = line("part-kom");
  fractionalPrice.result.price = 1483.07;
  assert.equal(typeof await service.prepare("part-kom", [fractionalPrice], { partKom: { deliveryId: "regular" } }, new AbortController().signal), "function");
  await assert.rejects(service.prepare("part-kom", [line("part-kom")], { partKom: { deliveryId: "pickup:42" } }, new AbortController().signal),
    /delivery settings are invalid/);
});

test("Rossko checkout permits only address delivery and bank transfer", () => {
  const options = { deliveries: [
    { id: "pickup", label: "Самовывоз", addressId: null },
    { id: "courier", label: "Курьерская доставка", addressId: "address-1" },
  ], payments: [
    { id: "1", label: "Оплата банковским платежом" },
    { id: "2", label: "Оплата наличными при получении товара" },
    { id: "3", label: "Оплата картой онлайн" },
  ], companies: [] };
  assert.deepEqual(allowedRosskoOrderChoices(options), { deliveries: [options.deliveries[1]], payments: [options.payments[0]], companies: [] });
  assert.deepEqual(allowedRosskoOrderChoices({ ...options, payments: [{ id: "4", label: "Безналичный расчёт" }] }).payments,
    [{ id: "4", label: "Безналичный расчёт" }]);
  assert.deepEqual(allowedRosskoOrderChoices({ ...options, payments: [{ id: "6", label: "Банковский перевод" }] }).payments,
    [{ id: "6", label: "Банковский перевод" }]);
  assert.throws(() => allowedRosskoOrderChoices({ ...options, payments: [{ id: "5", label: "Безналичный или наличный расчёт" }] }), /bank transfer/);
  assert.throws(() => allowedRosskoOrderChoices({ ...options, payments: options.payments.slice(1) }), /bank transfer/);
  assert.throws(() => allowedRosskoOrderChoices({ ...options, deliveries: options.deliveries.slice(0, 1) }), /delivery address/);
});

test("Rossko default checkout selects the configured buyer, bank payment and whole order", () => {
  const options = { deliveries: [{ id: "pickup", label: "Самовывоз", addressId: null },
    { id: "courier", label: "Доставка", addressId: "address-1" }],
  payments: [{ id: "cash", label: "При получении" }, { id: "bank", label: "Через банк" }],
  companies: [{ id: "other", label: "Другой покупатель" }, { id: "buyer", label: "Тестовый покупатель" }] };
  const config = { buyerName: "Тестовый покупатель", contactName: "Тест", contactPhone: "+70000000000" };
  assert.deepEqual(resolveRosskoOrderDefaults(options, config), { deliveryId: "courier", addressId: "address-1",
    paymentId: "bank", companyId: "buyer", name: "Тест", phone: "+70000000000", deliveryParts: false });
  assert.throws(() => resolveRosskoOrderDefaults(options, { ...config, contactPhone: "" }), /Настройте покупателя/);
  assert.throws(() => resolveRosskoOrderDefaults(options, { ...config, buyerName: "Нет такого" }), /buyer is missing/);
  assert.throws(() => resolveRosskoOrderDefaults({ ...options, deliveries: [...options.deliveries,
    { id: "courier", label: "Другой адрес", addressId: "address-2" }] }, config), /delivery address is ambiguous/);
});

test("cart limits integer quantities, combines exact offers and conceals supplier references", async () => {
  await withCart((cart) => {
    const id = randomUUID();
    cart.registerOffer(id, result());
    for (const quantity of [0, -1, 1.5, 5, "2", NaN, Infinity]) assert.throws(() => cart.mutate("add", { offerId: id, quantity, revision: 0 }));
    const first = cart.mutate("add", { offerId: id, quantity: 2, revision: 0 });
    const secondId = randomUUID();
    cart.registerOffer(secondId, result());
    const next = cart.mutate("add", { offerId: secondId, quantity: 2, revision: first.revision });
    assert.equal(next.items.length, 1);
    assert.equal(next.count, 4);
    assert.equal(next.total, 400);
    assert.ok(!JSON.stringify(next).includes("TEST01"));
    assert.throws(() => cart.mutate("add", { offerId: id, quantity: 1, revision: next.revision }), /от 1 до 4/);
    assert.throws(() => cart.mutate("remove", { id: first.items[0].id, revision: 0 }), /Корзина изменилась/);
    const updated = cart.mutate("update", { id: first.items[0].id, quantity: 3, revision: next.revision });
    assert.equal(updated.count, 3);
    assert.equal(cart.mutate("remove", { id: first.items[0].id, revision: updated.revision }).count, 0);
  });
});

test("cart persists across restart while transient search offers expire", async () => {
  await withCart((cart, reopen) => {
    const id = randomUUID();
    cart.registerOffer(id, result("part-kom"));
    cart.mutate("add", { offerId: id, quantity: 1, revision: 0 });
    const restored = reopen();
    assert.equal(restored.view().count, 1);
    assert.throws(() => restored.mutate("add", { offerId: id, quantity: 1, revision: 1 }), /устарело/);
  });
});

test("cart refuses missing routing, zero/unknown stock and keeps warehouses separate", async () => {
  await withCart((cart) => {
    for (const quantity of [null, undefined, 0, 0.5]) {
      const id = randomUUID();
      const offer = result();
      offer.quantity = quantity;
      cart.registerOffer(id, offer);
      assert.throws(() => cart.mutate("add", { offerId: id, quantity: 1, revision: 0 }), /устарело/);
    }
    const missingId = randomUUID();
    const missing = structuredClone(result());
    cart.registerOffer(missingId, missing);
    assert.throws(() => cart.mutate("add", { offerId: missingId, quantity: 1, revision: 0 }), /не поддерживает/);
    const id = randomUUID();
    cart.registerOffer(id, result());
    cart.mutate("add", { offerId: id, quantity: 1, revision: 0 });
    const otherId = randomUUID();
    const other = attachPurchaseReference(result(), { supplier: "armtek", keyzak: "TEST02" });
    cart.registerOffer(otherId, other);
    assert.equal(cart.mutate("add", { offerId: otherId, quantity: 1, revision: 1 }).items.length, 2);
  });
});

test("cart atomically clears only the requested supplier and rejects invalid or stale scopes", async () => {
  await withCart((cart, reopen) => {
    for (const supplier of suppliers) {
      const id = randomUUID();
      cart.registerOffer(id, result(supplier));
      cart.mutate("add", { offerId: id, quantity: 2, revision: cart.view().revision });
    }
    for (const scope of [undefined, null, "stparts", [], {}]) assert.throws(() => cart.clear(scope, 4), /Выберите вкладку/);
    assert.throws(() => cart.clear("all", 1), /Корзина изменилась/);
    assert.equal(cart.view().count, 8);
    const cleared = cart.clear("forum-auto", 4);
    assert.equal(cleared.revision, 5);
    assert.equal(cleared.count, 6);
    assert.ok(cleared.items.every((item) => item.result.supplier !== "forum-auto"));
    assert.equal(cart.clear("forum-auto", 5).revision, 5);
    const restored = reopen();
    assert.equal(restored.view().count, 6);
    assert.equal(restored.clear("rossko", 5).count, 4);
    assert.equal(restored.clear("all", 6).count, 0);
    assert.equal(restored.view().revision, 7);
  });
});

test("cart clears an exact mixed-supplier subset atomically and rejects stale, duplicate or out-of-scope IDs", async () => {
  await withCart((cart, reopen) => {
    for (const supplier of suppliers) {
      const offerId = randomUUID();
      cart.registerOffer(offerId, result(supplier));
      cart.mutate("add", { offerId, quantity: 1, revision: cart.view().revision });
    }
    const before = cart.view();
    const ids = [before.items[0].id, before.items[2].id];
    for (const invalid of [null, [], [null], ["bad"], [ids[0], ids[0]], Array(501).fill(ids[0])]) {
      assert.throws(() => cart.clear("all", before.revision, invalid), /Выберите товары для удаления/);
    }
    assert.throws(() => cart.clear("all", 0, ids), /Корзина изменилась/);
    assert.throws(() => cart.clear("all", before.revision, [ids[0], randomUUID()]), /Выбранные товары изменились/);
    assert.throws(() => cart.clear(before.items[1].result.supplier, before.revision, ids), /Выбранные товары изменились/);
    assert.deepEqual(cart.view(), before);
    const cleared = cart.clear("all", before.revision, ids);
    assert.equal(cleared.revision, before.revision + 1);
    assert.deepEqual(cleared.items.map((item) => item.id), before.items.filter((item) => !ids.includes(item.id)).map((item) => item.id));
    assert.deepEqual(reopen().view(), cleared);
  });
});

test("PartKOM normalization retains actual ordering identifiers without altering search JSON", () => {
  const [offer] = parsePartKomApiResults([{ number: "A1", maker: "TEST", makerId: 101, providerId: 202,
    description: "Тест", price: 100, quantity: 4 }], "A1");
  assert.deepEqual(getPurchaseReference(offer), reference("part-kom"));
  assert.ok(!JSON.stringify(offer).includes("providerId"));
  const [invalid] = parsePartKomApiResults([{ number: "A1", maker: "TEST", makerId: 101, providerId: "unknown",
    description: "Тест", price: 100, quantity: 4 }], "A1");
  assert.equal(getPurchaseReference(invalid), null);
});

test("Forum Auto and Rossko exact and analog offers keep real references private", () => {
  const forumPayload = [{ gid: "fixture-gid", art: "A1", brand: "TEST", name: "Тест", price: 100, num: 4, whse: "Тестовый склад" }];
  const [forum] = parseForumAutoApiResults(forumPayload, "A1");
  assert.deepEqual(getPurchaseReference(forum), reference("forum-auto"));
  const [forumAnalog] = parseForumAutoApiAnalogResults(forumPayload, "OTHER", "TEST");
  assert.deepEqual(getPurchaseReference(forumAnalog), reference("forum-auto"));
  const rosskoPart = { guid: "fixture-guid", brand: "TEST", article: "A1", title: "Тест", crosses: [],
    stocks: [{ id: "fixture-stock", price: 100, quantity: 4, warehouse: "Тестовый склад", deliveryDays: null, deliveryStart: null, deliveryEnd: null }] };
  const [rossko] = normalizeRosskoApiSearchResults([rosskoPart], "A1");
  assert.deepEqual(getPurchaseReference(rossko), reference("rossko"));
  const [rosskoAnalog] = normalizeRosskoApiAnalogResults([{ ...rosskoPart, article: "OTHER", crosses: [rosskoPart] }], "OTHER", "TEST");
  assert.deepEqual(getPurchaseReference(rosskoAnalog), reference("rossko"));
  assert.ok(!JSON.stringify(rossko).includes("fixture-guid"));
  assert.ok(!JSON.stringify(rossko).includes("fixture-stock"));
});

test("new supplier cart offers persist, keep warehouses separate and merge repeats with updated quotes", async () => {
  await withCart((cart, reopen) => {
    for (const supplier of ["forum-auto", "rossko"]) {
      const add = (offer) => {
        const id = randomUUID();
        cart.registerOffer(id, offer);
        return cart.mutate("add", { offerId: id, quantity: 1, revision: cart.view().revision });
      };
      add(result(supplier));
      add(result(supplier));
      const other = result(supplier);
      other.warehouse = "Другой тестовый склад";
      attachPurchaseReference(other, supplier === "forum-auto" ? { supplier, warehouse: other.warehouse, gid: "other-fixture-gid" }
        : { ...reference(supplier), stockId: "other-fixture-stock" });
      add(other);
      const otherPrice = result(supplier);
      otherPrice.price = 101;
      add(otherPrice);
      const otherDelivery = result(supplier);
      otherDelivery.deliveryDate = "2028-03-15T12:00:00Z";
      add(otherDelivery);
      for (const quantity of [null, 0, undefined]) {
        const invalid = result(supplier);
        invalid.quantity = quantity;
        assert.throws(() => add(invalid), /не поддерживает/);
      }
    }
    const restored = reopen().view();
    assert.equal(restored.items.length, 4);
    assert.equal(restored.count, 10);
    assert.equal(restored.items.filter((item) => item.quantity === 4).length, 2);
    assert.ok(restored.items.filter((item) => item.quantity === 4).every((item) => item.result.deliveryDate === "2028-03-15T12:00:00Z"));
    assert.ok(!JSON.stringify(restored).includes("fixture-stock"));
  });
});

test("real checkout removes only confirmed quantities and preserves rejected items", async () => {
  const calls = [];
  const gateway = {
    refresh: async (lines) => lines,
    choices: async () => ({}),
    prepare: async (supplier, lines) => async () => {
      calls.push(supplier);
      return supplier === "armtek"
        ? { confirmed: [{ id: lines[0].id, acceptedQuantity: 1, orderIds: ["A-1"], message: "Часть количества" }], rejected: [] }
        : { confirmed: [], rejected: [{ id: lines[0].id, message: "Нет в наличии" }] };
    },
  };
  await withCart(async (cart, reopen) => {
    for (const supplier of ["armtek", "forum-auto"]) {
      const id = randomUUID();
      cart.registerOffer(id, result(supplier));
      cart.mutate("add", { offerId: id, quantity: 2, revision: cart.view().revision });
    }
    await cart.refreshForOrder(2, "all", new AbortController().signal);
    const response = await cart.order(2, "all", cart.view().items.map((item) => item.id), {}, new AbortController().signal);
    assert.deepEqual(calls, ["armtek", "forum-auto"]);
    assert.equal(response.results.length, 2);
    assert.equal(response.cart.count, 3);
    assert.equal(response.cart.revision, 3);
    assert.deepEqual(response.cart.pendingIds, []);
    assert.equal(reopen().view().count, 3);
  }, gateway);
});

test("refreshing the whole cart authorizes a supplier tab without another refresh", async () => {
  let refreshes = 0;
  const gateway = {
    refresh: async (lines) => { refreshes++; return lines; },
    choices: async () => ({}),
    prepare: async (_supplier, lines) => async () => ({
      confirmed: lines.map((item) => ({ id: item.id, acceptedQuantity: item.quantity, orderIds: ["A-1"] })), rejected: [],
    }),
  };
  await withCart(async (cart) => {
    for (const supplier of ["armtek", "forum-auto"]) {
      const id = randomUUID();
      cart.registerOffer(id, result(supplier));
      cart.mutate("add", { offerId: id, quantity: 1, revision: cart.view().revision });
    }
    await cart.refreshForOrder(2, "all", new AbortController().signal);
    const response = await cart.order(2, "armtek", cart.view().items.filter((item) => item.result.supplier === "armtek").map((item) => item.id), {}, new AbortController().signal);
    assert.equal(refreshes, 1);
    assert.equal(response.cart.count, 1);
    assert.equal(response.cart.items[0].result.supplier, "forum-auto");
  }, gateway);
});

test("real checkout sends only selected lines and leaves other cart goods untouched", async () => {
  const prepared = [];
  const choicesFor = [];
  const gateway = {
    refresh: async (lines) => lines,
    choices: async (suppliers) => { choicesFor.push(suppliers); return {}; },
    prepare: async (supplier, lines) => {
      prepared.push({ supplier, ids: lines.map((item) => item.id) });
      return async () => ({ confirmed: lines.map((item) => ({ id: item.id, acceptedQuantity: item.quantity, orderIds: ["A-1"] })), rejected: [] });
    },
  };
  await withCart(async (cart) => {
    for (const supplier of ["armtek", "forum-auto"]) {
      const id = randomUUID();
      cart.registerOffer(id, result(supplier));
      cart.mutate("add", { offerId: id, quantity: 1, revision: cart.view().revision });
    }
    const items = cart.view().items;
    const selected = [items[1].id];
    await cart.refreshForOrder(2, "all", new AbortController().signal);
    await cart.orderChoices(2, "all", new AbortController().signal, selected);
    assert.deepEqual(choicesFor, [["forum-auto"]]);
    await assert.rejects(cart.order(2, "all", [], {}, new AbortController().signal), /Выберите товары/);
    await assert.rejects(cart.order(2, "all", [items[0].id, items[0].id], {}, new AbortController().signal), /Выберите товары/);
    await assert.rejects(cart.order(2, "armtek", selected, {}, new AbortController().signal), /Выбранные товары изменились/);
    const response = await cart.order(2, "all", selected, {}, new AbortController().signal);
    assert.deepEqual(prepared, [{ supplier: "forum-auto", ids: selected }]);
    assert.equal(response.cart.items.length, 1);
    assert.equal(response.cart.items[0].id, items[0].id);
  }, gateway);
});

test("uncertain supplier response remains in cart and blocks duplicate checkout after restart", async () => {
  let calls = 0;
  const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => { calls++; throw new Error("Connection lost"); } };
  await withCart(async (cart, reopen) => {
    const id = randomUUID();
    cart.registerOffer(id, result());
    cart.mutate("add", { offerId: id, quantity: 1, revision: 0 });
    await cart.refreshForOrder(1, "armtek", new AbortController().signal);
    const response = await cart.order(1, "armtek", cart.view().items.map((item) => item.id), {}, new AbortController().signal);
    assert.equal(response.results[0].status, "uncertain");
    assert.equal(response.cart.count, 1);
    assert.equal(response.cart.pendingIds.length, 1);
    const restored = reopen();
    await assert.rejects(restored.order(1, "armtek", restored.view().items.map((item) => item.id), {}, new AbortController().signal), /сверить/);
    assert.throws(() => restored.clear("armtek", 1), /сверить/);
    assert.throws(() => restored.clear("all", 1, response.cart.pendingIds), /сверить/);
    assert.equal(calls, 1);
  }, gateway);
});

test("verified missing Forum Auto order can be unlocked while retaining the attempt record", async () => {
  const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => { throw new Error("Connection lost"); } };
  await withCart(async (cart, reopen, path) => {
    const offerId = randomUUID();
    cart.registerOffer(offerId, result("forum-auto"));
    cart.mutate("add", { offerId, quantity: 1, revision: 0 });
    await cart.refreshForOrder(1, "forum-auto", new AbortController().signal);
    const itemId = cart.view().items[0].id;
    const attempt = await cart.order(1, "forum-auto", [itemId], {}, new AbortController().signal);
    assert.equal(attempt.results[0].status, "uncertain");
    assert.deepEqual(attempt.cart.pendingIds, [itemId]);
    assert.throws(() => cart.resolveUncertainLine(itemId, attempt.cart.revision, false), /Подтвердите/);
    assert.throws(() => cart.resolveUncertainLine(itemId, attempt.cart.revision - 1, true), /Корзина изменилась/);
    const resolved = cart.resolveUncertainLine(itemId, attempt.cart.revision, true);
    assert.equal(resolved.count, 1);
    assert.deepEqual(resolved.pendingIds, []);
    const restored = reopen();
    assert.deepEqual(restored.view().pendingIds, []);
    const database = new DatabaseSync(path);
    try {
      assert.equal(database.prepare("SELECT COUNT(*) AS count FROM purchase_order_attempt WHERE state = 'uncertain'").get().count, 1);
      assert.equal(database.prepare("SELECT resolution FROM purchase_order_resolution").get().resolution, "customer_verified_missing");
    } finally { database.close(); }
    assert.throws(() => restored.resolveUncertainLine(itemId, resolved.revision, true), /Не найдена/);
  }, gateway);
});

for (const supplier of suppliers) {
  for (const placed of [true, false]) {
    test(`manual ${placed ? "placed" : "missing"} reconciliation for ${supplier} persists without resubmitting`, async () => {
      let submissions = 0;
      const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => {
        submissions++; throw new Error("Connection lost after sending");
      } };
      await withCart(async (cart, reopen, path) => {
        const offerId = randomUUID();
        cart.registerOffer(offerId, result(supplier));
        cart.mutate("add", { offerId, quantity: 2, revision: 0 });
        await cart.refreshForOrder(1, supplier, new AbortController().signal);
        const itemId = cart.view().items[0].id;
        await cart.order(1, supplier, [itemId], {}, new AbortController().signal);
        cart = reopen();
        for (const flags of [[undefined, undefined], [false, false], [true, true], ["true", false], [null, true]]) {
          assert.throws(() => cart.resolveUncertainLine(itemId, 1, ...flags), /Подтвердите/);
        }
        assert.throws(() => cart.mutate("remove", { id: itemId, revision: 1 }), /сверить/);
        assert.throws(() => cart.mutate("update", { id: itemId, quantity: 1, revision: 1 }), /сверить/);
        assert.throws(() => cart.resolveUncertainLine(itemId, 0, !placed, placed), /Корзина изменилась/);
        const resolved = cart.resolveUncertainLine(itemId, 1, !placed, placed);
        assert.equal(resolved.revision, 2);
        assert.equal(resolved.count, placed ? 0 : 2);
        assert.deepEqual(resolved.pendingIds, []);
        cart = reopen();
        assert.deepEqual(cart.view(), resolved);
        assert.throws(() => cart.resolveUncertainLine(itemId, 2, !placed, placed), /Не найдена/);
        assert.equal(submissions, 1);
        const database = new DatabaseSync(path);
        try {
          assert.equal(database.prepare("SELECT COUNT(*) AS count FROM purchase_order_attempt").get().count, 1);
          const record = database.prepare("SELECT line_id, resolution FROM purchase_order_resolution").get();
          assert.equal(record.line_id, itemId);
          assert.equal(record.resolution, placed ? "customer_verified_placed" : "customer_verified_missing");
        } finally { database.close(); }
        if (!placed) {
          cart.mutate("update", { id: itemId, quantity: 1, revision: 2 });
          assert.equal(cart.mutate("remove", { id: itemId, revision: 3 }).count, 0);
        }
      }, gateway);
    });
  }
}

test("resolving one line of a grouped order leaves its other lines blocked", async () => {
  const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => {
    throw new Error("Connection lost");
  } };
  await withCart(async (cart, reopen) => {
    for (const article of ["A1", "A2"]) {
      const offerId = randomUUID();
      const offer = result("armtek");
      offer.article = article;
      cart.registerOffer(offerId, offer);
      cart.mutate("add", { offerId, quantity: 1, revision: cart.view().revision });
    }
    const [first, second] = cart.view().items;
    await cart.refreshForOrder(2, "all", new AbortController().signal);
    await cart.order(2, "all", [first.id, second.id], {}, new AbortController().signal);
    cart.resolveUncertainLine(first.id, 2, false, true);
    cart = reopen();
    assert.deepEqual(cart.view().pendingIds, [second.id]);
    assert.throws(() => cart.mutate("remove", { id: second.id, revision: 3 }), /сверить/);
    assert.throws(() => cart.clear("all", 3), /сверить/);
    assert.deepEqual(cart.resolveUncertainLine(second.id, 3, true).pendingIds, []);
    assert.equal(cart.view().count, 1);
  }, gateway);
});

test("manual reconciliation rejects active pending attempts and rolls back storage failures", async () => {
  await withCart(async (cart, _reopen, path) => {
    const offerId = randomUUID();
    cart.registerOffer(offerId, result("part-kom"));
    cart.mutate("add", { offerId, quantity: 1, revision: 0 });
    const itemId = cart.view().items[0].id;
    const repository = new SqliteCartRepository(path);
    const attemptId = repository.beginOrder("part-kom", [itemId]);
    try {
      assert.throws(() => cart.resolveUncertainLine(itemId, 1, false, true), /Не найдена/);
      repository.markOrderUncertain(attemptId);
      const database = new DatabaseSync(path);
      try {
        database.exec("CREATE TRIGGER reject_cart_save BEFORE UPDATE ON purchase_cart BEGIN SELECT RAISE(ABORT, 'test failure'); END");
        assert.throws(() => cart.resolveUncertainLine(itemId, 1, false, true), /test failure/);
        assert.equal(cart.view().count, 1);
        assert.deepEqual(cart.view().pendingIds, [itemId]);
        assert.equal(database.prepare("SELECT COUNT(*) AS count FROM purchase_order_resolution").get().count, 0);
      } finally { database.close(); }
    } finally { repository.close(); }
  });
});

test("legacy attempt resolutions migrate to individual lines without unlocking unresolved orders", async () => {
  const directory = mkdtempSync(join(tmpdir(), "aggregator-cart-migration-"));
  const path = join(directory, "cart.sqlite");
  const resolvedIds = [randomUUID(), randomUUID()];
  const unresolvedId = randomUUID();
  const database = new DatabaseSync(path);
  try {
    database.exec(`CREATE TABLE purchase_order_resolution (attempt_id TEXT PRIMARY KEY, resolved_at TEXT NOT NULL,
      resolution TEXT NOT NULL CHECK (resolution = 'customer_verified_missing')) STRICT;
      CREATE TABLE purchase_order_attempt (id TEXT PRIMARY KEY, supplier TEXT NOT NULL, line_ids TEXT NOT NULL,
      started_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending', 'uncertain'))) STRICT;`);
    const insert = database.prepare("INSERT INTO purchase_order_attempt VALUES (?, 'forum-auto', ?, '2026-10-20T00:00:00Z', 'uncertain')");
    insert.run("legacy-resolved", JSON.stringify(resolvedIds));
    insert.run("legacy-unresolved", JSON.stringify([unresolvedId]));
    database.prepare("INSERT INTO purchase_order_resolution VALUES ('legacy-resolved', '2026-10-20T01:00:00Z', 'customer_verified_missing')").run();
    for (let index = 0; index < 2; index++) {
      const repository = new SqliteCartRepository(path);
      try { assert.deepEqual(repository.pendingLineIds(), [unresolvedId]); } finally { repository.close(); }
    }
    assert.deepEqual(database.prepare("SELECT line_id FROM purchase_order_resolution ORDER BY line_id").all().map((row) => row.line_id), resolvedIds.toSorted());
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM purchase_order_attempt").get().count, 2);
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("an uncertain Forum Auto fault exposes only its safe supplier code", async () => {
  for (const code of [25, 30]) {
    const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => {
      throw new SupplierIntegrationError("Internal upstream details", { diagnosticCode: `forum_auto_fault_${code}` });
    } };
    await withCart(async (cart) => {
      const offerId = randomUUID();
      cart.registerOffer(offerId, result("forum-auto"));
      cart.mutate("add", { offerId, quantity: 1, revision: 0 });
      await cart.refreshForOrder(1, "forum-auto", new AbortController().signal);
      const response = await cart.order(1, "forum-auto", [cart.view().items[0].id], {}, new AbortController().signal);
      assert.match(response.results[0].message, new RegExp(`код ${code}`));
      assert.doesNotMatch(response.results[0].message, /Internal upstream details/);
    }, gateway);
  }
});

test("an uncertain Forum Auto response shows its order number for supplier verification", async () => {
  const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async () => async () => {
    throw new SupplierIntegrationError("Forum-Auto order confirmation is incomplete", {
      publicMessage: "Forum Auto вернул заказ №42, но не подтвердил выбранную позицию. Найдите заказ по номеру в кабинете поставщика.",
    });
  } };
  await withCart(async (cart) => {
    const offerId = randomUUID();
    cart.registerOffer(offerId, result("forum-auto"));
    cart.mutate("add", { offerId, quantity: 1, revision: 0 });
    await cart.refreshForOrder(1, "forum-auto", new AbortController().signal);
    const response = await cart.order(1, "forum-auto", [cart.view().items[0].id], {}, new AbortController().signal);
    assert.match(response.results[0].message, /№42/);
    assert.deepEqual(response.cart.pendingIds, [cart.view().items[0].id]);
  }, gateway);
});

test("an existing Forum Auto cart line obtains a fresh product id before order", async () => {
  const gateway = { refresh: async (lines) => lines.map((item) => ({ ...item, reference: reference("forum-auto"), result: { ...item.result, price: 125 } })),
    choices: async () => ({}), prepare: async (_supplier, lines) => async () => ({ confirmed: [{ id: lines[0].id, acceptedQuantity: 2, orderIds: ["F-1"] }], rejected: [] }) };
  await withCart(async (cart, _reopen, path) => {
    const oldLine = structuredClone(line("forum-auto"));
    delete oldLine.reference.gid;
    const repository = new SqliteCartRepository(path);
    assert.equal(repository.save({ revision: 1, lines: [oldLine] }, 0), true);
    repository.close();
    assert.equal(cart.view().items.length, 1);
    await assert.rejects(cart.order(1, "forum-auto", cart.view().items.map((item) => item.id), {}, new AbortController().signal), /Сначала обновите/);
    const refreshed = await cart.refreshForOrder(1, "forum-auto", new AbortController().signal);
    assert.equal(refreshed.revision, 2);
    assert.equal(refreshed.items[0].result.price, 125);
    assert.equal((await cart.order(2, "forum-auto", cart.view().items.map((item) => item.id), {}, new AbortController().signal)).cart.count, 0);
  }, gateway);
});

test("supplier refresh matches a legacy Forum Auto row and rejects ambiguous or insufficient offers", async () => {
  const oldLine = structuredClone(line("forum-auto"));
  delete oldLine.reference.gid;
  const fresh = result("forum-auto", 3);
  fresh.price = 125;
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
    emit({ type: "result", result: fresh });
    emit({ type: "supplier_status", supplier: "forum-auto", status: "completed" });
  });
  const [updated] = await service.refresh([oldLine], new AbortController().signal);
  assert.equal(updated.reference.gid, "fixture-gid");
  assert.equal(updated.result.price, 125);
  const ambiguous = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
    emit({ type: "result", result: fresh });
    emit({ type: "result", result: result("forum-auto") });
    emit({ type: "supplier_status", supplier: "forum-auto", status: "completed" });
  });
  assert.equal((await ambiguous.refresh([oldLine], new AbortController().signal))[0].refreshIssue.reason, "check_failed");
  const scarce = result("forum-auto", 1);
  const insufficient = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
    emit({ type: "result", result: scarce });
    emit({ type: "supplier_status", supplier: "forum-auto", status: "completed" });
  });
  assert.equal((await insufficient.refresh([oldLine], new AbortController().signal))[0].refreshIssue.reason, "insufficient_stock");
});

test("cart refresh uses the current PartKOM price for equivalent offers with sufficient stock and preserves the selected terms", async () => {
  const offer = { number: "64193", maker: "Osram", makerId: 101, providerId: 202, description: "Лампа H4",
    placement: "Н. Новгород", expectedDate: "2026-12-05", price: 136.39, quantity: 1000 };
  const [saved] = parsePartKomApiResults([offer], offer.number);
  const searches = [];
  const submissions = [];
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
    searches.push(query);
    const refreshed = [offer, { ...offer, price: 136.38 }, { ...offer, price: 136.37, quantity: 4 },
      { ...offer, price: 99, providerId: 303 }, { ...offer, price: 98, placement: "Другой склад" },
      { ...offer, price: 97, expectedDate: "2026-12-08" }, { ...offer, price: 96, flagReturnImpossible: 1 }];
    for (const result of parsePartKomApiResults(refreshed, query.article)) emit({ type: "result", result });
    emit({ type: "supplier_status", supplier: "part-kom", status: "completed" });
  });
  const gateway = { refresh: service.refresh.bind(service), choices: async () => ({}), prepare: async (_supplier, lines) => async () => {
    submissions.push(...lines);
    return { confirmed: [{ id: lines[0].id, acceptedQuantity: 5, orderIds: ["fixture-1"] }], rejected: [] };
  } };
  await withCart(async (cart, reopen) => {
    const offerId = randomUUID();
    assert.equal(cart.registerOffer(offerId, saved), true);
    cart.mutate("add", { offerId, quantity: 5, revision: 0 });
    cart = reopen();
    const signal = new AbortController().signal;
    const refreshed = await cart.refreshForOrder(1, "all", signal);
    const [item] = refreshed.items;
    assert.equal(item.unavailable, null);
    assert.equal(item.result.price, 136.38);
    assert.equal(item.result.warehouse, saved.warehouse);
    assert.equal(item.result.deliveryDate, saved.deliveryDate);
    assert.equal(item.result.quantity, 1000);
    assert.equal(item.quantity, 5);
    assert.equal(submissions.length, 0);
    await cart.order(refreshed.revision, "part-kom", [item.id], { partKom: { deliveryId: "regular" } }, signal);
    assert.equal(submissions[0].result.price, 136.38);
    assert.deepEqual(submissions[0].reference, reference("part-kom"));
    assert.deepEqual(searches, [{ article: "64193", suppliers: ["part-kom"], preserveArticleSuffix: true, brands: ["Osram"], partKomMakerId: "101" }]);
  }, gateway);
});

test("PartKOM refresh accepts equivalent relative delivery times and blocks conflicting dates or insufficient stock", async (t) => {
  const offer = { number: "A1", maker: "TEST", makerId: 101, providerId: 202, description: "Тестовая деталь",
    placement: "Тестовый склад", expectedHours: 24, guaranteedHours: 48, price: 100, quantity: 1 };
  const saved = line("part-kom");
  let now = new Date("2026-11-28T12:00:00Z").getTime();
  const currentTime = t.mock.method(Date, "now", () => now++);
  const options = [offer, { ...offer, price: 101 }];
  let emitted = [];
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
    emitted = parsePartKomApiResults(options, query.article);
    for (const result of emitted) emit({ type: "result", result });
    emit({ type: "supplier_status", supplier: "part-kom", status: "completed" });
  });
  const signal = new AbortController().signal;
  assert.equal((await service.refresh([saved], signal))[0].refreshIssue.reason, "insufficient_stock");
  assert.equal(emitted[0].deliveryDate, emitted[1].deliveryDate);
  assert.equal(emitted[0].deliveryDateTo, emitted[1].deliveryDateTo);
  assert.equal(currentTime.mock.callCount(), 1);

  options[0].quantity = 5;
  options[1].quantity = 7;
  assert.equal((await service.refresh([saved], signal))[0].result.price, 100);

  options[1].expectedHours = 36;
  assert.equal((await service.refresh([saved], signal))[0].refreshIssue.reason, "check_failed");
});

test("refresh failure keeps the cart unchanged and cannot authorize a real order", async () => {
  let sends = 0;
  const gateway = { refresh: async () => { throw new Error("Supplier unavailable"); }, choices: async () => ({}),
    prepare: async () => async () => { sends++; return { confirmed: [], rejected: [] }; } };
  await withCart(async (cart) => {
    const offerId = randomUUID();
    cart.registerOffer(offerId, result());
    const before = cart.mutate("add", { offerId, quantity: 2, revision: 0 });
    await assert.rejects(cart.refreshForOrder(before.revision, "armtek", new AbortController().signal), /Supplier unavailable/);
    assert.deepEqual(cart.view(), before);
    await assert.rejects(cart.order(before.revision, "armtek", before.items.map((item) => item.id), {}, new AbortController().signal), /Сначала обновите/);
    assert.equal(sends, 0);
  }, gateway);
});

test("selected refresh ignores an unavailable unselected offer and authorizes only the verified ids", async () => {
  const checked = [];
  const submitted = [];
  const gateway = { refresh: async (lines) => {
    checked.push(lines.map((line) => line.result.article));
    if (lines.some((line) => line.result.article === "MISSING")) throw new SupplierIntegrationError("Missing fixture offer");
    return lines;
  }, choices: async () => ({}), prepare: async (_supplier, lines) => async () => {
    submitted.push(...lines.map((line) => line.id));
    return { confirmed: lines.map((line) => ({ id: line.id, acceptedQuantity: line.quantity, orderIds: ["fixture-1"] })), rejected: [] };
  } };
  await withCart(async (cart) => {
    for (const article of ["A1", "MISSING"]) {
      const offerId = randomUUID();
      const offer = result();
      offer.article = article;
      cart.registerOffer(offerId, offer);
      cart.mutate("add", { offerId, quantity: 1, revision: cart.view().revision });
    }
    const [available, missing] = cart.view().items;
    const signal = new AbortController().signal;
    await assert.rejects(cart.refreshForOrder(2, "all", signal), /Missing fixture/);
    for (const ids of [[], [available.id, available.id], [randomUUID()]]) {
      await assert.rejects(cart.refreshForOrder(2, "all", signal, ids));
    }
    await assert.rejects(cart.refreshForOrder(2, "part-kom", signal, [available.id]), /Выбранные товары/);
    await cart.refreshForOrder(2, "armtek", signal, [available.id]);
    await assert.rejects(cart.order(2, "all", [available.id, missing.id], {}, signal), /Сначала обновите/);
    assert.deepEqual(submitted, []);
    const response = await cart.order(2, "all", [available.id], {}, signal);
    assert.deepEqual(submitted, [available.id]);
    assert.deepEqual(response.cart.items.map((item) => item.id), [missing.id]);
    assert.deepEqual(checked, [["A1", "MISSING"], ["A1"]]);
  }, gateway);
});

test("pending unselected orders do not block refreshing and ordering another cart line", async () => {
  let submissions = 0;
  const gateway = { refresh: async (lines) => lines, choices: async () => ({}), prepare: async (_supplier, lines) => async () => {
    if (++submissions === 1) throw new Error("Connection lost");
    return { confirmed: lines.map((line) => ({ id: line.id, acceptedQuantity: line.quantity, orderIds: ["fixture-2"] })), rejected: [] };
  } };
  await withCart(async (cart) => {
    for (const supplier of ["armtek", "part-kom"]) {
      const offerId = randomUUID();
      cart.registerOffer(offerId, result(supplier));
      cart.mutate("add", { offerId, quantity: 1, revision: cart.view().revision });
    }
    const [uncertain, available] = cart.view().items;
    const signal = new AbortController().signal;
    await cart.refreshForOrder(2, "all", signal);
    await cart.order(2, "armtek", [uncertain.id], {}, signal);
    assert.deepEqual((await cart.refreshForOrder(2, "all", signal)).pendingIds, [uncertain.id]);
    await assert.rejects(cart.refreshForOrder(2, "all", signal, [uncertain.id]), /сверить/);
    await cart.refreshForOrder(2, "all", signal, [available.id]);
    const response = await cart.order(2, "all", [available.id], {}, signal);
    assert.deepEqual(response.cart.pendingIds, [uncertain.id]);
    assert.equal(submissions, 2);
  }, gateway);
});

test("cart refresh accepts both supported VAZ article forms while retaining supplier, brand and warehouse identifiers", async () => {
  for (const supplier of ["armtek", "part-kom"]) {
    for (const [original, actual] of [["21211803027", "21210-1803027"], ["21210-1803027", "2121-1803027"]]) {
      const oldLine = line(supplier);
      oldLine.result.article = original;
      const fresh = result(supplier);
      fresh.article = actual;
      const service = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
        emit({ type: "result", result: fresh });
        emit({ type: "supplier_status", supplier, status: "completed" });
      });
      const [updated] = await service.refresh([oldLine], new AbortController().signal);
      assert.equal(updated.result.article, actual);
      assert.deepEqual(updated.reference, oldLine.reference);
      for (const change of [() => { fresh.brand = "OTHER"; }, () => { fresh.brand = "TEST"; fresh.article = "21213-1803027"; }]) {
        change();
        assert.equal((await service.refresh([oldLine], new AbortController().signal))[0].refreshIssue.reason, "not_found");
      }
      fresh.article = actual;
      attachPurchaseReference(fresh, supplier === "armtek" ? { supplier, keyzak: "OTHER" } : { supplier, makerId: "101", providerId: "999" });
      assert.equal((await service.refresh([oldLine], new AbortController().signal))[0].refreshIssue.reason, "not_found");
    }
  }
});

test("offer refresh records unavailable reasons per item without exposing upstream failures", async () => {
  const item = line("armtek");
  for (const mode of ["missing", "ambiguous", "insufficient", "failed"]) {
    const service = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
      if (mode === "ambiguous") for (let index = 0; index < 2; index++) emit({ type: "result", result: result() });
      if (mode === "insufficient") emit({ type: "result", result: result("armtek", 1) });
      emit({ type: "supplier_status", supplier: "armtek", status: mode === "failed" ? "error" : "completed", details: "private supplier payload" });
    });
    const [checked] = await service.refresh([item], new AbortController().signal);
    assert.equal(checked.refreshIssue.reason, mode === "missing" ? "not_found" : mode === "insufficient" ? "insufficient_stock" : "check_failed");
    assert.ok(checked.refreshIssue.message);
    assert.doesNotMatch(checked.refreshIssue.message, /private supplier payload/);
    assert.deepEqual(checked.result, item.result);
  }
});

test("opening refresh preserves available items while missing and failed lines are delete-only on the server", async () => {
  const searches = [];
  const submitted = [];
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
    searches.push(query.article);
    if (query.article !== "MISSING" && query.article !== "ERROR") {
      const fresh = result(); fresh.article = query.article; fresh.price = 125;
      emit({ type: "result", result: fresh });
    }
    emit({ type: "supplier_status", supplier: "armtek", status: query.article === "ERROR" ? "error" : "completed" });
  });
  const gateway = { refresh: service.refresh.bind(service), choices: async () => ({}), prepare: async (_supplier, lines) => async () => {
    submitted.push(...lines.map((line) => line.result.article));
    return { confirmed: lines.map((line) => ({ id: line.id, acceptedQuantity: line.quantity, orderIds: ["fixture-1"] })), rejected: [] };
  } };
  await withCart(async (cart) => {
    for (const article of ["MISSING", "AVAILABLE", "ERROR"]) {
      const offerId = randomUUID(); const offer = result(); offer.article = article;
      cart.registerOffer(offerId, offer);
      cart.mutate("add", { offerId, quantity: 1, revision: cart.view().revision });
    }
    const view = await cart.refreshForOrder(3, "all", new AbortController().signal);
    const [missing, available, failed] = view.items;
    assert.equal(missing.unavailable.reason, "not_found");
    assert.equal(available.unavailable, null);
    assert.equal(available.result.price, 125);
    assert.equal(failed.unavailable.reason, "check_failed");
    assert.equal(missing.result.price, 100);
    for (const item of [missing, failed]) {
      assert.throws(() => cart.mutate("update", { id: item.id, quantity: 2, revision: view.revision }), /только удалить/);
      await assert.rejects(cart.orderChoices(view.revision, "all", new AbortController().signal, [item.id]), /недоступные/);
      await assert.rejects(cart.order(view.revision, "all", [item.id], {}, new AbortController().signal), /недоступные/);
    }
    const afterRemove = cart.mutate("remove", { id: failed.id, revision: view.revision });
    const afterQuantity = cart.mutate("update", { id: available.id, quantity: 2, revision: afterRemove.revision });
    const ordered = await cart.order(afterQuantity.revision, "all", [available.id], {}, new AbortController().signal);
    assert.deepEqual(submitted, ["AVAILABLE"]);
    assert.deepEqual(ordered.cart.items.map((item) => item.id), [missing.id]);
    assert.equal(ordered.cart.items[0].unavailable.reason, "not_found");
    assert.deepEqual(searches, ["MISSING", "AVAILABLE", "ERROR"]);
    assert.equal(cart.mutate("remove", { id: missing.id, revision: ordered.cart.revision }).count, 0);
  }, gateway);
});

test("a later opening refresh can restore an unavailable line without persisting invented availability", async () => {
  let present = false;
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (_query, emit) => {
    if (present) emit({ type: "result", result: result() });
    emit({ type: "supplier_status", supplier: "armtek", status: "completed" });
  });
  await withCart(async (cart, reopen) => {
    const offerId = randomUUID(); cart.registerOffer(offerId, result());
    cart.mutate("add", { offerId, quantity: 1, revision: 0 });
    assert.equal((await cart.refreshForOrder(1, "all", new AbortController().signal)).items[0].unavailable.reason, "not_found");
    cart = reopen();
    assert.equal((await cart.refreshForOrder(1, "all", new AbortController().signal)).items[0].unavailable.reason, "not_found");
    present = true;
    assert.equal((await cart.refreshForOrder(1, "all", new AbortController().signal)).items[0].unavailable, null);
  }, { refresh: service.refresh.bind(service), choices: async () => ({}), prepare: async () => { throw new Error("not submitted"); } });
});

test("a partial refresh respects abort and never converts a supplier error to confirmed absence", async () => {
  const items = [line(), line()]; items[1].result.article = "SECOND";
  for (const status of ["auth_error", "timeout", "error"]) {
    const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
      emit({ type: "result", result: Object.assign(result(), { article: query.article }) });
      emit({ type: "supplier_status", supplier: "armtek", status: query.article === "SECOND" ? "completed" : status });
    });
    const checked = await service.refresh(items, new AbortController().signal);
    assert.equal(checked[0].refreshIssue.reason, "check_failed");
    assert.equal(checked[1].refreshIssue, undefined);
  }
  const controller = new AbortController();
  const aborted = new RealOrderApplicationService(new SupplierSessionManager(), async () => { controller.abort(new Error("fixture abort")); });
  await assert.rejects(aborted.refresh(items, controller.signal), /fixture abort/);
});

test("supplier order parsers require matching real confirmations", () => {
  const armtek = line("armtek");
  assert.deepEqual(parseArmtekOrderResult({ ITEMS: [{ PIN: "A1", BRAND: "TEST", KEYZAK: "TEST01", REMAIN: "0",
    RESULT: [{ KWMENG: "2", KEYZAK: "TEST01", VBELN: "A-1" }] }] }, [armtek]).confirmed[0].acceptedQuantity, 2);
  assert.deepEqual(parseArmtekOrderResult({ ITEMS: [{ PIN: "A1", BRAND: "TEST", KEYZAK: "TEST01", REMAIN: "0",
    RESULT: [{ KWMENG: "2", KEYZAK: "TEST01", VBELN: "A-1", PRICE: "100.50", DLVDT: "20261016090000" }] }] }, [armtek])
    .confirmed[0].armtekOrders, [{ orderId: "A-1", quantity: 2, price: 100.5, deliveryAt: "16.10.2026 09:00" }]);
  assert.deepEqual(parseArmtekOrderDetails({ HEADER: [{ ORDER: "A-1", ORDER_STATUS: "Создан",
    ORDER_DATE: "20261015134654", ORDER_SUM: "201.00", INCOTERMS_TXT: "Доставка до клиента" }],
  ITEMS: [{ PIN: "A1", BRAND: "TEST", STATUS: "В работе" }] }, { orderId: "A-1", quantity: 2 }, armtek),
  { orderId: "A-1", quantity: 2, status: "Создан", createdAt: "15.10.2026 13:46", total: 201,
    deliveryType: "Доставка до клиента", itemStatus: "В работе" });
  assert.throws(() => parseArmtekOrderResult({ ITEMS: [{ PIN: "A1", BRAND: "TEST", KEYZAK: "TEST01", REMAIN: "0", RESULT: [] }] }, [armtek]));
  const forum = line("forum-auto");
  assert.equal(parseForumAutoOrderResult([{ did: 42, arTovs: [{ gid: "fixture-gid", k1: 2 }] }], forum).confirmed[0].orderIds[0], "42");
  assert.deepEqual(parseForumAutoOrderResult([{ did: 42, dtc: "15.10.2026 12:30:00", status: "Отправлен на бронирование",
    mdt: "17.10.2026 09:00:00", arTovs: [{ gid: "fixture-gid", k1: 2, k2: 1, k3: 0, brand: "TEST",
      nr: "A1", tovname: "Деталь", price: 120, sum: 240 }] }], forum).confirmed[0].forumAutoOrder,
  { orderId: "42", orderedQuantity: 2, status: "Отправлен на бронирование", createdAt: "15.10.2026 12:30:00",
    deliveryAt: "17.10.2026 09:00:00", brand: "TEST", article: "A1", title: "Деталь",
    reservedQuantity: 1, confirmedQuantity: 0, price: 120, total: 240 });
  assert.deepEqual(parseForumAutoOrderResult([{ did: 42, status: { invalid: true }, arTovs: [{ gid: "fixture-gid", k1: 2,
    k2: -1, k3: 3, price: "bad", sum: Infinity }] }], forum).confirmed[0].forumAutoOrder,
  { orderId: "42", orderedQuantity: 2 });
  assert.throws(() => parseForumAutoOrderResult([{ did: 42, arTovs: [] }], forum));
  assert.throws(() => parseForumAutoOrderResult([{ did: 42, arTovs: [{ gid: "other-gid", k1: 2 }] }], forum),
    (error) => error.publicMessage.includes("№42") && !error.publicMessage.includes("other-gid"));
  assert.throws(() => parseForumAutoOrderResult([], forum),
    (error) => error.publicMessage.includes("пустой ответ") && !error.publicMessage.includes("№"));
  assert.throws(() => parseForumAutoOrderResult({ error: "private upstream detail" }, forum),
    (error) => error.publicMessage.includes("ошибку без документированного кода")
      && !error.publicMessage.includes("private upstream detail"));
  assert.throws(() => parseForumAutoOrderResult({ did: "invalid", arTovs: [] }, forum),
    (error) => error.publicMessage.includes("без корректного номера"));
  const partKom = line("part-kom");
  assert.equal(parsePartKomMotion([{ orderNumber: "P-1", detailNum: "A1", providerId: 202, quantity: 2 }], partKom).confirmed[0].acceptedQuantity, 2);
  assert.deepEqual(parsePartKomMotion([{ orderNumber: "P-1", orderDate: "2026-10-15 12:33:00", detailNum: "A1", maker: "TEST",
    description: "Тестовая деталь", providerId: 202, quantity: 2, price: "1483.07", stateTxt: "Принят в работу",
    expectedDate: "2026-10-17", guaranteedDate: "2026-10-20", placement: "Склад", refusalCount: 0,
    storeCount: 0, releaseCount: 0, comment: "Комментарий" }], partKom).confirmed[0].partKomOrders,
  [{ orderNumber: "P-1", quantity: 2, orderDate: "2026-10-15 12:33:00", detailNum: "A1", maker: "TEST",
    description: "Тестовая деталь", price: 1483.07, stateTxt: "Принят в работу", expectedDate: "2026-10-17",
    guaranteedDate: "2026-10-20", placement: "Склад", refusalCount: 0, storeCount: 0, releaseCount: 0,
    comment: "Комментарий" }]);
  assert.deepEqual(parsePartKomMotion([{ orderNumber: "P-2", detailNum: "A1", providerId: 202, quantity: 2,
    stateTxt: { unexpected: "data" }, price: "invalid", refusalCount: -1 }], partKom).confirmed[0].partKomOrders,
  [{ orderNumber: "P-2", quantity: 2, detailNum: "A1" }]);
  assert.equal(parsePartKomMotion([], partKom), null);
  const rossko = line("rossko");
  const credentials = { key1: "fixture-one", key2: "fixture-two" };
  const envelope = buildRosskoOrderEnvelope(credentials,
    { deliveryId: "1", addressId: null, paymentId: "2", companyId: null, name: "Тест", phone: "+70000000000", deliveryParts: false }, [rossko]);
  assert.match(envelope, /<ros:stock>fixture-stock<\/ros:stock>/);
  const xml = `<Envelope><Body><CheckoutResult><success>true</success><ItemsList><Item><partnumber>A1</partnumber><brand>TEST</brand>
    <stock>fixture-stock</stock><count>2</count><order_id>77</order_id></Item></ItemsList></CheckoutResult></Body></Envelope>`;
  assert.equal(parseRosskoOrderResult(xml, [rossko]).confirmed[0].orderIds[0], "77");
  const detailed = parseRosskoOrderResult(xml.replace("<count>2</count>", "<count>2</count><price>120.50</price><total_price>241.00</total_price>"), [rossko]);
  assert.deepEqual(detailed.confirmed[0].rosskoOrders, [{ orderId: "77", quantity: 2, price: 120.5, total: 241 }]);
  parseRosskoOrdersDetails(`<Envelope><Body><OrdersResult><success>true</success><OrdersList><Order><id>77</id><total_price>241.00</total_price>
    <created_date>15.10.2026 13:33:00</created_date><delivery_date>16.10.2026</delivery_date>
    <detail><delivery_type>Курьерская доставка</delivery_type><delivery_address>Тестовый адрес</delivery_address>
    <payment_type>Банковский платёж</payment_type></detail><parts><part><partnumber>A1</partnumber><brand>TEST</brand>
    <guid>fixture-guid</guid><count>2</count><status>1</status></part></parts></Order></OrdersList></OrdersResult></Body></Envelope>`, detailed, [rossko]);
  assert.equal(detailed.confirmed[0].rosskoOrders[0].status, "Комплектуется");
  assert.equal(detailed.confirmed[0].rosskoOrders[0].deliveryAddress, "Тестовый адрес");
  assert.equal(detailed.confirmed[0].rosskoOrders[0].orderTotal, 241);
  assert.throws(() => parseRosskoOrderResult(xml.replace("fixture-stock", "wrong-stock"), [rossko]));
});

test("Forum Auto verifies an incomplete creation response with a read-only order lookup", async () => {
  const calls = [];
  const orderedLine = line("forum-auto");
  const attemptId = "11111111-1111-4111-8111-111111111111";
  const request = async (method, params) => {
    calls.push({ method, params: Object.fromEntries(params) });
    return method === "addgoodstoorder" ? [{ did: 42, arTovs: [] }]
      : [{ did: 42, status: "Отправлен на бронирование", arTovs: [{ gid: "fixture-gid", k1: 2 }] }];
  };
  const response = await placeForumAutoOrder(orderedLine, { login: "fixture", password: "fixture" }, new AbortController().signal, attemptId, request);
  assert.equal(response.confirmed[0].forumAutoOrder.status, "Отправлен на бронирование");
  assert.deepEqual(calls.map(({ method }) => method), ["addgoodstoorder", "listorders"]);
  assert.deepEqual({ tid: calls[0].params.tid, num: calls[0].params.num }, { tid: "fixture-gid", num: "2" });
  assert.match(calls[0].params.eoid, /^[1-9]\d*$/);
  assert.deepEqual(calls[1].params, { did: "42" });
  await assert.rejects(placeForumAutoOrder(orderedLine, { login: "fixture", password: "fixture" },
    new AbortController().signal, attemptId, async (method) => method === "addgoodstoorder" ? [{ did: 42, arTovs: [] }]
      : [{ did: 42, arTovs: [{ gid: "different-gid", k1: 2 }] }]), /incomplete/);
});

test("Forum Auto checks an externally tagged order after a lost creation response without resubmitting it", async () => {
  const orderedLine = line("forum-auto");
  const calls = [];
  let externalOrderId;
  const response = await placeForumAutoOrder(orderedLine, { login: "fixture", password: "fixture" },
    new AbortController().signal, "22222222-2222-4222-8222-222222222222", async (method, params) => {
      calls.push(method);
      if (method === "addgoodstoorder") {
        externalOrderId = params.get("eoid");
        throw new Error("Connection lost");
      }
      assert.deepEqual(Object.fromEntries(params), { did: "0" });
      return [{ did: 71, eoid: externalOrderId, arTovs: [{ gid: "fixture-gid", k1: 2 }] }];
    });
  assert.equal(response.confirmed[0].orderIds[0], "71");
  assert.deepEqual(calls, ["addgoodstoorder", "listorders"]);
});

test("Forum Auto treats a documented order refusal as rejected without leaving an uncertain attempt", async () => {
  const orderedLine = line("forum-auto");
  for (const [status, payload] of [[200, { FaultCode: 28 }], [400, { faultcode: "28" }],
    [200, [{ FaultCode: 28 }]], [200, { errors: { FaultCode: 28 } }], [400, { errors: { FaultCode: 28 } }]]) {
    let calls = 0;
    const response = await placeForumAutoOrder(orderedLine, { login: "fixture", password: "fixture" },
      new AbortController().signal, "33333333-3333-4333-8333-333333333333", async (method) => {
        calls++;
        assert.equal(method, "addgoodstoorder");
        return parseForumAutoApiResponse({ status, contentType: "application/json", setCookie: [],
          body: JSON.stringify(payload) }, method);
      });
    assert.deepEqual(response, { confirmed: [], rejected: [{ id: orderedLine.id,
      message: "Forum Auto отклонил количество: оно меньше кратности упаковки." }] });
    assert.equal(calls, 1);
  }
});

test("PartKOM motion parser accepts normalized article formatting and numeric string counts", () => {
  const orderedLine = line("part-kom");
  orderedLine.result.article = "W-9142";
  const parsed = parsePartKomMotion([{
    orderNumber: 90123, detailNum: " w 9142 ", providerId: " 202 ", quantity: "2",
    refusalCount: "0", storeCount: "1", releaseCount: "0", price: "600.50",
  }], orderedLine);
  assert.equal(parsed.confirmed.length, 1);
  assert.equal(parsed.confirmed[0].acceptedQuantity, 2);
  assert.deepEqual(parsed.confirmed[0].orderIds, ["90123"]);
  assert.equal(parsed.confirmed[0].partKomOrders[0].storeCount, 1);
  assert.equal(parsed.confirmed[0].partKomOrders[0].price, 600.5);
});

test("PartKOM treats documented refusal codes and auth rejections as rejected without polling motion", async () => {
  const orderedLine = line("part-kom");
  const credentials = { login: "fixture", password: "fixture" };
  const details = { partKom: { deliveryId: "regular" } };
  const cases = [
    [200, [{ errorCode: 12, message: "price changed" }], /Изменение цены \(код 12\)/],
    [200, { "0": { error_code: "11" } }, /Требуемое количество недоступно \(код 11\)/],
    [400, { errors: [{ code: 18 }] }, /меньше установленной минимальной \(код 18\)/],
    [200, { success: false, data: [{ error: 21 }] }, /Деталь отсутствует на складе \(код 21\)/],
    [401, { error: "unauthorized" }, /доступ к API/],
  ];
  for (const [status, payload, pattern] of cases) {
    let motionCalls = 0;
    const response = await placePartKomOrder(orderedLine, credentials, details, "11111111-1111-4111-8111-111111111111",
      new AbortController().signal, {
        postOrder: async () => ({ status, contentType: "text/html; charset=utf-8", setCookie: [], body: `\uFEFF${JSON.stringify(payload)}` }),
        getMotion: async () => { motionCalls++; return []; },
        wait: async () => {},
      });
    assert.equal(response.confirmed.length, 0);
    assert.equal(response.rejected.length, 1);
    assert.match(response.rejected[0].message, pattern);
    assert.equal(motionCalls, 0);
  }
});

test("PartKOM recovers confirmation from delayed motion after non-JSON content type, timeout, or technical error 13", async () => {
  const orderedLine = line("part-kom");
  const credentials = { login: "fixture", password: "fixture" };
  const details = { partKom: { deliveryId: "regular" } };
  const attemptId = "22222222-2222-4222-8222-222222222222";
  const scenarios = [
    async () => ({ status: 200, contentType: "text/html", setCookie: [], body: "\uFEFF" }),
    async () => { throw new SupplierTimeoutError("POST timed out"); },
    async () => ({ status: 200, contentType: "application/json", setCookie: [], body: JSON.stringify([{ errorCode: 13 }]) }),
  ];
  for (const postOrder of scenarios) {
    let polls = 0;
    let seenReference = "";
    const response = await placePartKomOrder(orderedLine, credentials, details, attemptId, new AbortController().signal, {
      postOrder,
      getMotion: async (reference) => {
        seenReference = reference;
        polls++;
        if (polls === 1) throw new SupplierIntegrationError("Temporary 502");
        if (polls < 4) return [];
        return [{ orderNumber: "PK-777", detailNum: "a1", providerId: 202, quantity: 2, stateTxt: "Принят в работу" }];
      },
      wait: async () => {},
    });
    assert.equal(seenReference, "22222222222242228222222222222222");
    assert.equal(polls, 4);
    assert.equal(response.confirmed.length, 1);
    assert.deepEqual(response.confirmed[0].orderIds, ["PK-777"]);
  }
});

test("PartKOM falls back to POST order confirmation when motion indexing stays empty", async () => {
  const orderedLine = line("part-kom");
  const response = await placePartKomOrder(orderedLine, { login: "fixture", password: "fixture" },
    { partKom: { deliveryId: "regular" } }, "33333333-3333-4333-8333-333333333333", new AbortController().signal, {
      postOrder: async () => ({
        status: 200, contentType: "application/json", setCookie: [],
        body: JSON.stringify([{ orderNumber: "PK-888", detailNum: "A1", providerId: "202", quantity: 2, price: 100 }]),
      }),
      getMotion: async () => [],
      wait: async () => {},
    });
  assert.equal(response.confirmed.length, 1);
  assert.deepEqual(response.confirmed[0].orderIds, ["PK-888"]);
});

test("uncertain PartKOM item does not interrupt subsequent PartKOM or other supplier orders", async () => {
  const submitted = [];
  const gateway = {
    refresh: async (lines) => lines,
    choices: async () => ({ partKom: getPartKomOrderChoices() }),
    prepare: async (supplier, lines) => async () => {
      submitted.push({ supplier, article: lines[0].result.article });
      if (supplier === "part-kom" && lines[0].result.article === "PK-FAIL") {
        throw new SupplierIntegrationError("PartKOM order status cannot be confirmed", {
          publicMessage: "PartKOM не подтвердил статус заказа в истории. Проверьте кабинет поставщика перед повторной попыткой.",
        });
      }
      return {
        confirmed: lines.map((item) => ({
          id: item.id, acceptedQuantity: item.quantity, orderIds: [`ORD-${item.result.article}`],
          ...(supplier === "part-kom" ? { partKomOrders: [{ orderNumber: `ORD-${item.result.article}`, quantity: item.quantity, detailNum: item.result.article }] } : {}),
        })),
        rejected: [],
      };
    },
  };
  await withCart(async (cart) => {
    const offers = [
      attachPurchaseReference({ ...result("part-kom", 3), article: "PK-1" }, { supplier: "part-kom", makerId: "101", providerId: "202" }),
      attachPurchaseReference({ ...result("part-kom", 3), article: "PK-FAIL" }, { supplier: "part-kom", makerId: "101", providerId: "203" }),
      attachPurchaseReference({ ...result("part-kom", 3), article: "PK-2" }, { supplier: "part-kom", makerId: "101", providerId: "204" }),
      attachPurchaseReference({ ...result("armtek", 3), article: "ARM-1" }, { supplier: "armtek", keyzak: "TEST01" }),
    ];
    let revision = 0;
    for (const offer of offers) {
      const offerId = randomUUID();
      assert.equal(cart.registerOffer(offerId, offer), true);
      revision = cart.mutate("add", { offerId, quantity: 1, revision }).revision;
    }
    const signal = new AbortController().signal;
    const refreshed = await cart.refreshForOrder(revision, "all", signal);
    const ids = refreshed.items.map((item) => item.id);
    const response = await cart.order(refreshed.revision, "all", ids, { partKom: { deliveryId: "regular" } }, signal);
    assert.deepEqual(submitted, [
      { supplier: "part-kom", article: "PK-1" },
      { supplier: "part-kom", article: "PK-FAIL" },
      { supplier: "part-kom", article: "PK-2" },
      { supplier: "armtek", article: "ARM-1" },
    ]);
    assert.deepEqual(response.results.map((entry) => entry.status), ["confirmed", "uncertain", "confirmed", "confirmed"]);
    assert.match(response.results[1].message, /PK-FAIL/);
    assert.equal(response.cart.items.length, 1);
    assert.equal(response.cart.items[0].result.article, "PK-FAIL");
    assert.deepEqual(response.cart.pendingIds, [response.cart.items[0].id]);
  }, gateway);
});

test("partial cart refreshes retain per-item verification across revision bumps with independent expiry", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  let partKomPrice = 100;
  let failSecond = false;
  const gateway = {
    refresh: async (lines) => lines.map((item) => {
      if (failSecond && item.reference.supplier === "part-kom") {
        return { ...item, refreshIssue: { reason: "not_found", message: "Товара больше нет." } };
      }
      if (item.reference.supplier === "part-kom") {
        return { ...item, result: { ...item.result, price: partKomPrice } };
      }
      return item;
    }),
    choices: async () => ({}),
    prepare: async (_supplier, lines) => async () => ({
      confirmed: lines.map((item) => ({ id: item.id, acceptedQuantity: item.quantity, orderIds: [`ord-${item.id}`] })),
      rejected: [],
    }),
  };
  await withCart(async (cart, _reopen, dbPath) => {
    const id1 = randomUUID();
    const id2 = randomUUID();
    const id3 = randomUUID();
    cart.registerOffer(id1, result("armtek", 3));
    cart.registerOffer(id2, result("part-kom", 3));
    cart.registerOffer(id3, result("forum-auto", 3));
    let state = cart.mutate("add", { offerId: id1, quantity: 1, revision: 0 });
    state = cart.mutate("add", { offerId: id2, quantity: 1, revision: state.revision });
    state = cart.mutate("add", { offerId: id3, quantity: 1, revision: state.revision });
    const [armtekItem, partKomItem, forumItem] = state.items;
    const signal = new AbortController().signal;

    // Refresh only armtek at t=0
    const afterArmtek = await cart.refreshForOrder(state.revision, "all", signal, [armtekItem.id]);
    assert.equal(afterArmtek.revision, state.revision);

    // Forum Auto was never refreshed -> order rejected
    await assert.rejects(cart.order(afterArmtek.revision, "all", [forumItem.id], {}, signal), /Сначала обновите/);

    // Advance 90s and refresh part-kom with a price change (bumps revision)
    now += 90_000;
    partKomPrice = 125;
    const afterPartKom = await cart.refreshForOrder(afterArmtek.revision, "all", signal, [partKomItem.id]);
    assert.equal(afterPartKom.revision, afterArmtek.revision + 1);

    // Armtek is still valid (90s < 120s) even though revision bumped when part-kom changed!
    const armtekOrdered = await cart.order(afterPartKom.revision, "armtek", [armtekItem.id], {}, signal);
    assert.equal(armtekOrdered.results[0].status, "confirmed");

    // Re-add armtek and refresh both armtek and part-kom at different times to verify independent expiry
    const id4 = randomUUID();
    cart.registerOffer(id4, result("armtek", 3));
    state = cart.mutate("add", { offerId: id4, quantity: 1, revision: armtekOrdered.cart.revision });
    const newArmtek = state.items.find((item) => item.result.supplier === "armtek");
    await cart.refreshForOrder(state.revision, "all", signal, [newArmtek.id]);
    now += 90_000;
    await cart.refreshForOrder(state.revision, "all", signal, [partKomItem.id]);
    // At +130s from newArmtek refresh, newArmtek is expired while partKomItem (40s old) is still valid
    now += 40_000;
    await assert.rejects(cart.order(state.revision, "all", [newArmtek.id], {}, signal), /Сначала обновите/);
    const pkOrdered = await cart.order(state.revision, "part-kom", [partKomItem.id], { partKom: { deliveryId: "regular" } }, signal);
    assert.equal(pkOrdered.results[0].status, "confirmed");

    // Concurrent external SQLite revision bump during unchanged refresh must be rejected
    const concurrentGateway = {
      ...gateway,
      refresh: async (lines) => {
        const db = new DatabaseSync(dbPath);
        try { db.prepare("UPDATE purchase_cart SET revision = revision + 1 WHERE id = 1").run(); }
        finally { db.close(); }
        return lines;
      },
    };
    const concurrentCart = new CartApplicationService(new SqliteCartRepository(dbPath), concurrentGateway);
    try {
      const current = concurrentCart.view();
      await assert.rejects(concurrentCart.refreshForOrder(current.revision, "all", signal, [forumItem.id]), /Корзина изменилась/);
    } finally { concurrentCart.close(); }
  }, gateway);
});

test("PartKOM motion parser accepts numeric detailNum, single-object payloads, and missing or remapped providerId", () => {
  const numericLine = line("part-kom");
  numericLine.result.article = "64193";
  const singleObject = parsePartKomMotion({
    orderNumber: 55101, detailNum: 64193, providerId: null, quantity: 2, stateTxt: "Принят в работу",
  }, numericLine);
  assert.equal(singleObject.confirmed.length, 1);
  assert.equal(singleObject.confirmed[0].acceptedQuantity, 2);
  assert.deepEqual(singleObject.confirmed[0].orderIds, ["55101"]);

  const remappedProvider = parsePartKomMotion([
    { orderNumber: "PK-REMAP", detailNum: "64193", providerId: 99999, quantity: 2, price: "1483.07" },
  ], numericLine);
  assert.equal(remappedProvider.confirmed.length, 1);
  assert.deepEqual(remappedProvider.confirmed[0].orderIds, ["PK-REMAP"]);

  // Wrong article or excess quantity must still be rejected.
  assert.throws(() => parsePartKomMotion([
    { orderNumber: "PK-WRONG", detailNum: "99999", providerId: 202, quantity: 2 },
  ], numericLine), /does not match/);
  assert.throws(() => parsePartKomMotion([
    { orderNumber: "PK-EXCESS", detailNum: "64193", providerId: 202, quantity: 3 },
  ], numericLine), /too many/);
});

test("PartKOM parses nested PHP/Yii2 error envelopes and text-only refusals cleanly without uncertain locks", async () => {
  const orderedLine = line("part-kom");
  const credentials = { login: "fixture", password: "fixture" };
  const details = { partKom: { deliveryId: "regular" } };
  const refusalCases = [
    [200, [{ error: { code: 12, message: "Изменение цены" } }], /Изменение цены \(код 12\)/],
    [200, { errors: { price: ["Изменение цены"] } }, /Изменение цены \(код 12\)/],
    [200, { errors: { "0": ["Деталь отсутствует на складе"] } }, /Деталь отсутствует на складе \(код 21\)/],
    [200, { result: [{ errorCode: 10 }] }, /Предложение не актуально.*код 10/],
    [200, [{ detailNum: "A1", errorMessage: "Требуемое количество недоступно" }], /Требуемое количество недоступно \(код 11\)/],
  ];
  for (const [status, payload, pattern] of refusalCases) {
    let motionCalls = 0;
    const response = await placePartKomOrder(orderedLine, credentials, details, "44444444-4444-4444-8444-444444444444",
      new AbortController().signal, {
        postOrder: async () => ({ status, contentType: "application/json", setCookie: [], body: JSON.stringify(payload) }),
        getMotion: async () => { motionCalls++; return []; },
        wait: async () => {},
      });
    assert.equal(response.confirmed.length, 0);
    assert.equal(response.rejected.length, 1);
    assert.match(response.rejected[0].message, pattern);
    assert.equal(motionCalls, 0);
  }
});

test("PartKOM confirms via returned reference, avoids redundant polling after POST confirmation, and ignores benign code on confirmed items", async () => {
  const orderedLine = line("part-kom");
  const credentials = { login: "fixture", password: "fixture" };
  const details = { partKom: { deliveryId: "regular" } };

  // 1) POST returns a truncated/server-generated reference without orderNumber -> poll that reference too.
  const polledRefs = [];
  const byReturnedRef = await placePartKomOrder(orderedLine, credentials, details, "55555555-5555-4555-8555-555555555555",
    new AbortController().signal, {
      postOrder: async () => ({
        status: 200, contentType: "application/json", setCookie: [],
        body: JSON.stringify([{ detailNum: "A1", reference: "PK_SHORT_REF_1", quantity: 2 }]),
      }),
      getMotion: async (reference) => {
        polledRefs.push(reference);
        if (reference === "PK_SHORT_REF_1") {
          return [{ orderNumber: "PK-901", detailNum: "A1", providerId: 202, quantity: 2, stateTxt: "Принят в работу" }];
        }
        return [];
      },
      wait: async () => {},
    });
  assert.deepEqual(byReturnedRef.confirmed[0].orderIds, ["PK-901"]);
  assert.ok(polledRefs.includes("PK_SHORT_REF_1"));

  // 2) POST already returns confirmed orderNumber (even with a benign `code` field and no providerId) -> at most 1 fast enrichment call, 0 sleeps.
  let waitCalls = 0;
  let motionCalls = 0;
  const fromPost = await placePartKomOrder(orderedLine, credentials, details, "66666666-6666-4666-8666-666666666666",
    new AbortController().signal, {
      postOrder: async () => ({
        status: 200, contentType: "application/json", setCookie: [],
        body: JSON.stringify([{ orderNumber: "PK-902", detailNum: "A1", quantity: 2, price: 100, code: 10 }]),
      }),
      getMotion: async () => { motionCalls++; return []; },
      wait: async () => { waitCalls++; },
    });
  assert.deepEqual(fromPost.confirmed[0].orderIds, ["PK-902"]);
  assert.equal(waitCalls, 0);
  assert.ok(motionCalls <= 1);
});

test("PartKOM falls back to filtered order history diff when motion/{reference} stays empty without matching pre-existing orders", async () => {
  const orderedLine = line("part-kom");
  orderedLine.result.article = "OC-90";
  const credentials = { login: "fixture", password: "fixture" };
  const details = { partKom: { deliveryId: "regular" } };
  const existingRow = { orderNumber: "PK-OLD-1", detailNum: "OC90", providerId: 202, quantity: 2, orderDate: "2026-12-10 10:00:00" };
  const unrelatedNewRow = { orderNumber: "PK-OTHER-9", detailNum: "W9142", providerId: 202, quantity: 1, orderDate: "2026-12-14 21:00:00" };
  const newRow = { orderNumber: "PK-NEW-2", detailNum: "OC90", providerId: 999, quantity: 2, orderDate: "2026-12-14 21:00:00", stateTxt: "Принят в работу" };

  let postSent = false;
  let listCalls = 0;
  const confirmed = await placePartKomOrder(orderedLine, credentials, details, "77777777-7777-4777-8777-777777777777",
    new AbortController().signal, {
      postOrder: async () => {
        postSent = true;
        return { status: 200, contentType: "application/json", setCookie: [], body: "[]" };
      },
      getMotion: async () => [],
      listMotion: async (query) => {
        listCalls++;
        assert.equal(query.limit, 50);
        return postSent ? [unrelatedNewRow, newRow, existingRow] : [existingRow];
      },
      wait: async () => {},
    });
  assert.equal(confirmed.confirmed.length, 1);
  assert.deepEqual(confirmed.confirmed[0].orderIds, ["PK-NEW-2"]);
  assert.ok(listCalls >= 2);

  // If no new row appeared beyond the pre-order baseline, must NOT confirm the old order!
  await assert.rejects(
    placePartKomOrder(orderedLine, credentials, details, "88888888-8888-4888-8888-888888888888",
      new AbortController().signal, {
        postOrder: async () => ({ status: 200, contentType: "application/json", setCookie: [], body: "[]" }),
        getMotion: async () => [],
        listMotion: async () => [existingRow],
        wait: async () => {},
      }),
    /cannot be confirmed/,
  );
});

test("PartKOM motion HTTP response parser handles 404, empty bodies, single-object envelopes, double-JSON, and auth/IP errors", () => {
  assert.deepEqual(parsePartKomMotionHttpResponse({ status: 404, body: '{"message":"Not Found"}', setCookie: [], contentType: "application/json" }), []);
  assert.deepEqual(parsePartKomMotionHttpResponse({ status: 200, body: "\uFEFF  ", setCookie: [], contentType: "text/html" }), []);
  assert.deepEqual(
    parsePartKomMotionHttpResponse({ status: 200, body: JSON.stringify({ success: true, data: { orderNumber: "PK-1", detailNum: "A1", quantity: 1 } }), setCookie: [], contentType: "application/json" }),
    { orderNumber: "PK-1", detailNum: "A1", quantity: 1 },
  );
  assert.deepEqual(
    parsePartKomMotionHttpResponse({ status: 200, body: JSON.stringify(JSON.stringify([{ orderNumber: "PK-2" }])), setCookie: [], contentType: "application/json" }),
    [{ orderNumber: "PK-2" }],
  );
  assert.throws(
    () => parsePartKomMotionHttpResponse({ status: 401, body: '{"error":"unauthorized"}', setCookie: [], contentType: "application/json" }),
    /rejected the configured credentials/,
  );
  assert.throws(
    () => parsePartKomMotionHttpResponse({ status: 403, body: '{"message":"Wrong IP address"}', setCookie: [], contentType: "application/json" }),
    /server IP address/,
  );
});

test("PartKOM treats text-only technical error as uncertain and recovers confirmation from motion", async () => {
  const orderedLine = line("part-kom");
  let polls = 0;
  const response = await placePartKomOrder(orderedLine, { login: "fixture", password: "fixture" },
    { partKom: { deliveryId: "regular" } }, "99999999-9999-4999-8999-999999999999", new AbortController().signal, {
      postOrder: async () => ({
        status: 200, contentType: "application/json", setCookie: [],
        body: JSON.stringify({ error: "Техническая ошибка" }),
      }),
      getMotion: async () => {
        polls++;
        return [{ orderNumber: "PK-TECH-1", detailNum: "A1", quantity: 2 }];
      },
      wait: async () => {},
    });
  assert.equal(polls, 1);
  assert.deepEqual(response.confirmed[0].orderIds, ["PK-TECH-1"]);
});

test("PartKOM search normalization accepts numeric offer.number so numeric articles stay orderable on refresh", () => {
  const offers = parsePartKomApiResults([
    { number: 333114, maker: "KYB", makerId: 346351, providerId: 7965, description: "Амортизатор", price: 4200, quantity: 4 },
  ], "333114");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].article, "333114");
  assert.equal(getPurchaseReference(offers[0])?.providerId, "7965");
});
