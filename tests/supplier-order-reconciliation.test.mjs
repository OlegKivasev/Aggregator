import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { supplierOrderReconciliationPath } from "../src/backend/http/supplier-order-reconciliation.ts";
import { NomenclatureService } from "../src/backend/nomenclature/nomenclature-service.ts";
import { autopiterItemsForReconciliation, compareReconciliation, reconciliationArticleKey } from "../src/backend/purchasing/supplier-order-reconciliation.ts";
import { matchOrdersAgainstOnecReconcile } from "../src/backend/purchasing/import-existing-matcher.ts";
import { samePurchaseArticle, samePurchaseOffer } from "../src/backend/purchasing/purchase-offer.ts";
import { compileHistorySearchQuery, matchesHistorySearchQuery, prepareHistoryOrderEntry } from "../src/frontend/order-history-search.js";
import { SupplierCounterparties } from "../src/backend/purchasing/supplier-counterparties.ts";
import { parseArmtekOrderHistory } from "../src/backend/suppliers/armtek/armtek-order.ts";
import { parseAutopiterInvoiceItems } from "../src/backend/suppliers/autopiter/autopiter-history.ts";
import { parsePartKomOrderHistory } from "../src/backend/suppliers/part-kom/part-kom-order.ts";
import { parseSupplierXml } from "../src/backend/suppliers/soap-xml.ts";

const supplierItem = (article, quantity, details = {}) => ({ article, brand: "LADA", title: article, quantity,
  fulfillment: "in_transit", ...details });
const localItem = (article, quantity, details = {}) => ({ article, brand: "LADA", title: article, quantity, brandAliases: "", ...details });

const diskArticle = "GD0366";
const diskInOnec = localItem(diskArticle, 2, { brand: "CTR" });
const autopiterDisk = (label, quantity = 2, id = 20) => `<OrderInformationItemModel><Id>${id}</Id><Number>${diskArticle}</Number>
  <CatalogName>Ctr</CatalogName><OrderCount>${quantity}</OrderCount><GetCount>0</GetCount>
  <Status><Id>1309</Id><Name>${label}</Name></Status></OrderInformationItemModel>`;
const autopiterInvoice = (date, ...items) => parseAutopiterInvoiceItems({ number: "95923577", date, quantity: 2 },
  parseSupplierXml(`<items>${items.join("")}</items>`).children);

test("Autopiter reconciliation counts equivalent rows per invoice and keeps conflicting data unverified", () => {
  const day = "2026-11-27";
  const original = autopiterDisk("Отправлено");
  const equivalent = autopiterDisk("Отправлено в город");
  const compare = (order) => compareReconciliation([diskInOnec], [...autopiterItemsForReconciliation(order)], true);

  assert.deepEqual(compare(autopiterInvoice(day, original, equivalent)), []);
  const [separate] = compare(autopiterInvoice(day, original, autopiterDisk("Отправлено", 2, 21)));
  assert.deepEqual([separate.status, separate.confirmed, separate.possible], ["extra", 4, 4]);

  const conflict = autopiterInvoice(day, original, autopiterDisk("Отправлено", 3));
  const truncated = { ...conflict, items: conflict.items.slice(0, 1), itemsLimited: true };
  for (const order of [conflict, truncated]) {
    const [question] = compare(order);
    assert.deepEqual([question.status, question.confirmed, question.possible], ["unverified", 0, 0]);
    assert.match(question.reason, /противоречивые данные/);
  }
});

test("a single POST compares positions from the 1C period with supplier orders by product", async () => {
  const dir = await mkdtemp(join(tmpdir(), "supplier-reconciliation-"));
  const db = join(dir, "orders.sqlite");
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = db;
  const calls = [];
  let limited = false;
  const day = "2026-11-28";
  const partKomArticle = "482034581R";
  const wires = "BLC0042";
  const { orders: partKomWireOrders } = parsePartKomOrderHistory([
    { orderNumber: "YAK61921129", orderDate: "2026-11-27 16:54:00", detailNum: wires, maker: "MILES", quantity: 1, storeCount: 1, releaseCount: 0 },
    { orderNumber: "YAK61398121", orderDate: "2026-11-12 13:56:00", detailNum: wires, maker: "MILES", quantity: 2, storeCount: 0, releaseCount: 2 },
  ]);
  const connected = ["part-kom", "armtek", "rossko", "forum-auto", "stparts"];
  const { orders: armtekOrders } = parseArmtekOrderHistory({ DATA: [
    { ORDER: "0498323681", ORDER_DATE: "20261128", PIN: "SP2111", BRAND: "HI-Q", KWMENG: "2", KWMENG_R: "2", Issued: "0",
      STATUS: "Позиция полностью поставлена" },
    { ORDER: "A-CANCELLED", ORDER_DATE: "20261128", PIN: "A-CANCELLED", BRAND: "LADA", KWMENG: "3", Issued: "0", REJECTED: "3" },
  ] });
  const otherHistories = {
    armtek: { limited: false, orders: [{ number: "A-1", date: day, items: [supplierItem("ACTIVE", 2)] }, ...armtekOrders] },
    rossko: { limited: false, orders: [{ number: "R-1", date: day, items: [supplierItem("MISSING-IN-1C", 3)] }] },
    "forum-auto": { limited: false, orders: [{ number: "F-1", date: day, items: [supplierItem("WITHOUT-MAPPING", 5)] }] },
  };
  const supplierHistory = [
    { number: "AUT-99", date: day, items: [supplierItem("11190-2902712-00", 1, { brand: "Лада" }), supplierItem("LOCAL-ONLY", 1, { fulfillment: "cancelled" })] },
    { number: "AUT-02", date: `${day} 15:40:00`, items: [supplierItem("1119-2902712", 1), supplierItem("SP1181", 2), supplierItem("REMOTE-ONLY", 3)] },
    { number: "OTHER-DAY", date: "2026-11-27", items: [supplierItem("LOCAL-ONLY", 50)] },
    autopiterInvoice(day, autopiterDisk("Отправлено"), autopiterDisk("Отправлено в город")),
  ];
  const server = createAggregatorServer({ publicDir: resolve("src/frontend"), application: {
    streamSearch: async () => {}, listSupplierSessions: () => connected.map((supplier) => ({ supplier, authorized: true })),
    supplierOrderHistory: async (query) => {
      calls.push(query);
      return query.supplier === "autopiter" ? { limited, orders: supplierHistory } : otherHistories[query.supplier];
    },
    partKomOrderHistory: async (archive) => {
      calls.push({ supplier: "part-kom", archive });
      return { limited: true, orders: [
        { number: "PK-1", date: `${day} 14:52:00`, items: [supplierItem(partKomArticle, 4, { brand: "Тольятти" }),
          supplierItem("PARTIALLY-RECEIVED", 1, { fulfillment: "delivered" }), supplierItem("PARTIALLY-RECEIVED", 1),
          supplierItem("FULLY-RECEIVED", 2, { fulfillment: "delivered" }),
          supplierItem("EXTRA-RECEIVED", 3, { fulfillment: "partial", deliveredQuantity: 2 })] },
        { number: "PK-2", date: day, items: [supplierItem("COMPLETED", 8, { fulfillment: "delivered" })] },
        { number: "PK-3", date: day, items: [supplierItem("CANCELLED", 8, { fulfillment: "cancelled" })] },
        { number: "PK-4", date: "2026-11-27", items: [supplierItem("OTHER-DAY", 8)] },
        ...partKomWireOrders,
      ] };
    },
  } });
  const counterparties = new SupplierCounterparties(db);
  const nomenclature = new NomenclatureService(db);
  try {
    const counterpartyId = "12345678-abcd-1234-abcd-123456789abc";
    counterparties.save("autopiter", { id: counterpartyId, name: "Автопитер", taxId: "" });
    const token = nomenclature.rotateKey();
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}${supplierOrderReconciliationPath}`;
    const firstDocument = [localItem("1119-2902712", 1, { brandAliases: "Лада" }), localItem("LOCAL-ONLY", 2), diskInOnec];
    const otherDocuments = [localItem("1119-2902712", 1), localItem("SP1181", 2),
      ...Array.from({ length: 500 }, (_, i) => localItem(`zero-${i}`, 0))];
    const body = { counterpartyId, from: day, to: day, items: [...firstDocument, ...otherDocuments] };
    const post = (data, key) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(data) });
    assert.equal((await post(body, "invalid")).status, 401);
    assert.equal((await post({ ...body, to: "2026-02-30" }, token)).status, 400);
    assert.equal((await post({ ...body, counterpartyId: "23456781-abcd-1234-abcd-123456789abc" }, token)).status, 422);
    assert.equal(calls.length, 0);

    const response = await post(body, token);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("Server-Timing"), /^supplier-order-reconciliation;dur=/);
    const result = await response.json();
    assert.deepEqual(calls, [{ supplier: "autopiter", from: day, to: day }]);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.rows.map(({ article, status, onec, confirmed, cancelled }) => [article, status, onec, confirmed, cancelled]), [
      ["LOCAL-ONLY", "shortage", 2, 0, 1], ["REMOTE-ONLY", "extra", 0, 3, 0],
    ]);
    assert.match(result.rows[1].reason, /В 1С за период/);

    limited = true;
    supplierHistory.push({ number: "AUT-02", date: day, items: [supplierItem("REMOTE-ONLY", 3)] });
    const incomplete = await (await post(body, token)).json();
    assert.equal(calls.length, 2);
    assert.equal(incomplete.warnings.length, 2);
    assert.ok(incomplete.rows.every(({ status }) => status === "unverified"));

    const partKomId = "23456781-abcd-1234-abcd-123456789abc";
    const armtekId = "34567891-abcd-1234-abcd-123456789abc";
    const rosskoId = "45678912-abcd-1234-abcd-123456789abc";
    const marketId = "56789123-abcd-1234-abcd-123456789abc";
    counterparties.save("part-kom", { id: partKomId, name: "Автоконтракты", taxId: "" });
    counterparties.save("armtek", { id: armtekId, name: "Армтек", taxId: "" });
    counterparties.save("rossko", { id: rosskoId, name: "Росско", taxId: "" });
    counterparties.save("stparts", { id: marketId, name: "Рынок", taxId: "" });
    assert.equal((await fetch(url)).status, 401);
    const scopeResponse = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(scopeResponse.status, 200);
    const { counterpartyIds: scopeIds } = await scopeResponse.json();
    assert.deepEqual(scopeIds, [partKomId, armtekId, rosskoId]);
    assert.equal(calls.length, 2, "the scope lookup must not contact suppliers");
    const allBody = { from: day, to: day, scopeIds, counterparties: [
      { id: partKomId, name: "Автоконтракты", items: [localItem(partKomArticle, 4), localItem("PARTIALLY-RECEIVED", 2),
        localItem("FULLY-RECEIVED", 2), localItem("EXTRA-RECEIVED", 1), localItem("PK-UNCERTAIN", 1)] },
      { id: armtekId, name: "Армтек", items: [localItem("ACTIVE", 2), localItem(partKomArticle, 1), localItem("SP2111", 2, { brand: "Sangsin" }),
        localItem("A-CANCELLED", 2)] },
      { id: counterpartyId, name: "Автопитер", items: [localItem("OFFLINE", 2)] },
      { id: marketId, name: "Рынок", items: [localItem("MARKET", 2)] },
      { id: null, name: "Без поставщика", items: [localItem("NO-COUNTERPARTY", 3)] },
    ] };
    assert.equal((await post({ ...allBody, counterparties: [...allBody.counterparties, allBody.counterparties[0]] }, token)).status, 400);
    assert.equal(calls.length, 2);
    const allResponse = await post(allBody, token);
    assert.equal(allResponse.status, 200);
    const all = await allResponse.json();
    assert.equal(all.scope, "all-active");
    assert.equal(all.sourcesRead, 3);
    assert.deepEqual(calls.slice(2), [{ supplier: "part-kom", archive: false }, { supplier: "armtek", from: day, to: day },
      { supplier: "rossko", period: { from: day, to: day } }]);
    const byArticle = new Map(all.rows.map((row) => [row.article, row]));
    assert.equal(all.rows.length, 8);
    assert.deepEqual(all.warnings, ["PartKOM · история достигла предела выдачи."]);
    const [partKomBrandQuestion, armtekShortage] = all.rows.filter((row) => row.article === partKomArticle);
    assert.match(partKomBrandQuestion.supplier, /PartKOM/);
    assert.deepEqual([partKomBrandQuestion.status, partKomBrandQuestion.brand, partKomBrandQuestion.onec, partKomBrandQuestion.confirmed],
      ["unverified", "LADA / Тольятти", 4, 4]);
    assert.match(partKomBrandQuestion.reason, /Разные бренды.*1С.*LADA.*у поставщика.*Тольятти/);
    assert.equal(armtekShortage.status, "shortage");
    assert.match(armtekShortage.supplier, /Armtek/);
    assert.equal(byArticle.get("MISSING-IN-1C").status, "extra");
    assert.match(byArticle.get("MISSING-IN-1C").supplier, /Rossko/);
    assert.match(byArticle.get("PK-UNCERTAIN").reason, /PartKOM.*предела/);
    const partial = byArticle.get("PARTIALLY-RECEIVED");
    assert.deepEqual([partial.status, partial.received, partial.highlight], ["received", 1, undefined]);
    const extra = byArticle.get("EXTRA-RECEIVED");
    assert.deepEqual([extra.status, extra.received, extra.highlight], ["extra", 2, undefined]);
    const armtekDisk = byArticle.get("SP2111");
    assert.deepEqual([armtekDisk.status, armtekDisk.received, armtekDisk.highlight], ["unverified", 2, undefined]);
    assert.match(armtekDisk.reason, /Sangsin.*HI-Q.*получено 2 шт/);
    assert.equal(byArticle.get("A-CANCELLED").highlight, "cancelled");
    assert.equal(byArticle.get("A-CANCELLED").cancelled, 3);
    for (const article of ["FULLY-RECEIVED", "COMPLETED", "CANCELLED", "MARKET", "WITHOUT-MAPPING", "OFFLINE", "NO-COUNTERPARTY", "OTHER-DAY"]) {
      assert.equal(byArticle.has(article), false, article);
    }

    const rollingPeriod = { from: "2026-11-01", to: "2026-12-02" };
    const wireInOnec = localItem(wires, 1, { brand: "MILES" });
    const partKomOnly = { ...rollingPeriod, scopeIds: [partKomId],
      counterparties: [{ id: partKomId, name: "Автоконтракты", items: [wireInOnec] }] };
    const rollingResponse = await post(partKomOnly, token);
    assert.equal(rollingResponse.status, 200);
    const rolling = await rollingResponse.json();
    assert.equal(rolling.rows.some(({ article }) => article === wires), false);
    assert.deepEqual(calls.slice(5), [{ supplier: "part-kom", archive: false }]);

    const historical = await post({ ...rollingPeriod, counterpartyId: partKomId, items: [wireInOnec] }, token);
    const historicalWires = (await historical.json()).rows.find(({ article }) => article === wires);
    assert.deepEqual([historicalWires.onec, historicalWires.confirmed, historicalWires.received], [1, 3, 2]);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    nomenclature.close();
    counterparties.close();
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test("settled receipts cover missing open quantities without creating a surplus", () => {
  const article = "BLC0042";
  const local = [localItem(article, 1)];
  const settled = supplierItem(article, 2, { fulfillment: "delivered" });
  const options = { activeOnly: true };

  const [received] = compareReconciliation(local, [settled], true, options);
  assert.deepEqual([received.status, received.confirmed, received.received, received.highlight], ["received", 1, 1, "received"]);
  const [extra] = compareReconciliation(local, [settled, supplierItem(article, 2)], true, options);
  assert.deepEqual([extra.status, extra.confirmed, extra.received], ["extra", 2, 0]);
  const [unknown] = compareReconciliation(local, [settled, supplierItem(article, 1, { fulfillment: "unknown" })], true, options);
  assert.deepEqual([unknown.status, unknown.confirmed, unknown.possible, unknown.received], ["unverified", 0, 1, 0]);
  const [shortage] = compareReconciliation([localItem(article, 3)], [settled], true, options);
  assert.deepEqual([shortage.status, shortage.confirmed, shortage.received], ["shortage", 2, 2]);
});

test("different brands for the same exact article stay unverified even when quantities agree", () => {
  const article = "482034581R";
  const local = [localItem(article, 4)];
  const remote = [supplierItem(article, 4, { brand: "Тольятти" })];
  const [question] = compareReconciliation(local, remote, false);
  assert.deepEqual([question.status, question.brand, question.onec, question.confirmed], ["unverified", "LADA / Тольятти", 4, 4]);
  const [differentQuantity] = compareReconciliation(local, [{ ...remote[0], quantity: 5 }], true);
  assert.deepEqual([differentQuantity.status, differentQuantity.onec, differentQuantity.confirmed], ["unverified", 4, 5]);
  const ambiguous = compareReconciliation([...local, localItem(article, 1, { brand: "OTHER" })], remote, true);
  assert.deepEqual(ambiguous.map(({ brand, status }) => [brand, status]),
    [["LADA", "unverified"], ["OTHER", "unverified"], ["Тольятти", "unverified"]]);
  const [extraBrand] = compareReconciliation(local, [...remote, supplierItem(article, 4)], true);
  assert.deepEqual([extraBrand.brand, extraBrand.status], ["Тольятти", "unverified"]);
  assert.equal(compareReconciliation([localItem("1119-2902712", 4)],
    [supplierItem("11190-2902712", 4, { brand: "Тольятти" })], true).length, 2);
  assert.deepEqual(compareReconciliation([localItem(article, 4, { brandAliases: "Тольятти" })], remote, true), []);
});

test("a shared brand spelling can be resolved against the order line article", () => {
  const local = [
    localItem("HQ-123", 2, { brand: "HighQ", brandAliases: "Sansing" }),
    localItem("S-456", 1, { brand: "Sansing" }),
  ];
  const remote = [
    supplierItem("HQ-123", 2, { brand: "Sansing" }),
    supplierItem("S-456", 1, { brand: "Sansing" }),
  ];
  assert.deepEqual(compareReconciliation(local, remote, true), []);
});

test("conflicting brands and unconfirmed supplier quantities do not appear as certain discrepancies", () => {
  const local = [localItem("MIX", 1, { brand: "ONE", brandAliases: "ALIAS" }), localItem("MIX", 1, { brand: "TWO", brandAliases: "ALIAS" }),
    localItem("PARTIAL", 3), localItem("CANCELLED", 4), localItem("NO-BRAND", 1)];
  const rows = compareReconciliation(local, [supplierItem("MIX", 2, { brand: "ALIAS" }), supplierItem("NO-BRAND", 1, { brand: null }),
    supplierItem("PARTIAL", 4, { fulfillment: "partial", deliveredQuantity: 2 }),
    supplierItem("CANCELLED", 4, { fulfillment: "partially_cancelled", fulfillmentQuantities: { delivered: 2, cancelled: 2 } })], true);
  assert.ok(rows.filter(({ article }) => article === "MIX" || article === "NO-BRAND").every(({ status }) => status === "unverified"));
  assert.deepEqual(rows.filter(({ article }) => article === "PARTIAL" || article === "CANCELLED")
    .map(({ status, confirmed, possible, cancelled }) => [status, confirmed, possible, cancelled]),
  [["unverified", 2, 4, 0], ["shortage", 2, 2, 2]]);
  const [noArticle, unmatched] = compareReconciliation([localItem("CHECK", 2)], [supplierItem("", 2)], true);
  assert.match(noArticle.reason, /артикул/);
  assert.equal(unmatched.status, "unverified");
});

test("leading or trailing punctuation does not prevent VAZ article variant matching", () => {
  const local = [localItem("2101.3708000", 1, { brand: "Прамо" })];
  const remote = [supplierItem("'21013708000", 1, { brand: "ПРАМО" })];
  assert.deepEqual(compareReconciliation(local, remote, true), []);
});

test("resolved historical cancellations and returns do not trigger false discrepancies when active quantities match", () => {
  const activePart = supplierItem("HF627381", 1, { brand: "HOFER", fulfillment: "in_transit" });
  const cancelledPart = supplierItem("HF627381", 1, { brand: "HOFER", fulfillment: "cancelled" });
  const localOne = [localItem("HF627381", 1, { brand: "Hofer" })];

  // User already cancelled the old order in 1C; 1 active in 1C matches 1 active at supplier -> no discrepancy
  assert.deepEqual(compareReconciliation(localOne, [activePart, cancelledPart], true, { activeOnly: true }), []);
  assert.deepEqual(compareReconciliation(localOne, [activePart, cancelledPart], true, { activeOnly: false }), []);

  // Same for an earlier return alongside matching active replacement quantity
  const activeTwo = supplierItem("3163-00-3769", 2, { brand: "УАЗ", fulfillment: "in_transit" });
  const returnedTwo = supplierItem("3163-00-3769", 2, { brand: "УАЗ", fulfillment: "returned", returnedQuantity: 2 });
  assert.deepEqual(compareReconciliation([localItem("3163-00-3769", 2, { brand: "УАЗ" })], [activeTwo, returnedTwo], true, { activeOnly: true }), []);

  // Delivered active order + earlier cancelled order gets "received" highlight (not "cancelled") so all-active skips it
  const deliveredPart = supplierItem("HF627381", 1, { brand: "HOFER", fulfillment: "delivered" });
  const [deliveredRow] = compareReconciliation(localOne, [deliveredPart, cancelledPart], true, { activeOnly: true });
  assert.deepEqual([deliveredRow.status, deliveredRow.highlight], ["received", "received"]);

  // Unresolved cancellation (1C still expects 2, supplier only has 1 active + 1 cancelled) MUST still flag shortage + cancelled highlight
  const [shortage] = compareReconciliation([localItem("HF627381", 2, { brand: "Hofer" })], [activePart, cancelledPart], true, { activeOnly: true });
  assert.deepEqual([shortage.status, shortage.onec, shortage.possible, shortage.cancelled, shortage.highlight],
    ["shortage", 2, 1, 1, "cancelled"]);
  assert.match(shortage.reason, /Есть отменённое количество/);
});

test("import existing-order matcher detects manually created 1C orders without false positives on duplicates", () => {
  const cpArmtek = "11111111-1111-4111-8111-111111111111";
  const cpPartkom = "22222222-2222-4222-8222-222222222222";
  const ordArmtekIn1C = "aaaaaaaa-1111-4111-8111-111111111111";
  const ordPartkomIn1C = "bbbbbbbb-1111-4111-8111-111111111111";
  const ordPartkomMissing = "cccccccc-1111-4111-8111-111111111111";
  const ordDuplicateNew = "dddddddd-1111-4111-8111-111111111111";
  const ordPartial = "eeeeeeee-1111-4111-8111-111111111111";

  const onecCounterparties = [
    {
      id: cpArmtek,
      name: "«Армтэк» ООО",
      items: [
        { article: "HEZ1004HSP", brand: "Motorherz", title: "датчик давления масла", quantity: 1, brandAliases: "" },
      ],
    },
    {
      id: cpPartkom,
      name: "«Автоконтракты» ООО",
      items: [
        { article: "51П1102110Б", brand: "RUSSIA", title: "Хомут", quantity: 2, brandAliases: "" },
        { article: "OC90", brand: "MAHLE", title: "Фильтр", quantity: 1, brandAliases: "KNECHT" },
      ],
    },
  ];

  const orders = [
    { id: ordArmtekIn1C, counterpartyId: cpArmtek, date: "2026-12-18", items: [{ article: "HEZ1004HSP", brand: "MOTORHERZ", quantity: 1 }] },
    { id: ordPartkomIn1C, counterpartyId: cpPartkom, date: "2026-12-18", items: [{ article: "51П1102110Б", brand: "RUSSIA", quantity: 2 }] },
    { id: ordPartkomMissing, counterpartyId: cpPartkom, date: "2026-12-18", items: [{ article: "2108100010211", brand: "ДАЙДО МЕТАЛЛ РУСЬ", quantity: 1 }] },
    // Duplicate of HEZ1004HSP ordered later: 1C only has qty=1 so the 2nd order MUST remain New!
    { id: ordDuplicateNew, counterpartyId: cpArmtek, date: "2026-12-18", items: [{ article: "HEZ1004HSP", brand: "MOTORHERZ", quantity: 1 }] },
    // Multi-item order where only OC90 is in 1C and MISSING-2 is not -> must NOT be marked imported and must roll back OC90!
    {
      id: ordPartial,
      counterpartyId: cpPartkom,
      date: "2026-12-17",
      items: [
        { article: "OC90", brand: "KNECHT", quantity: 1 },
        { article: "MISSING-2", brand: "LADA", quantity: 1 },
      ],
    },
  ];

  const matched = matchOrdersAgainstOnecReconcile(orders, new Set(), onecCounterparties, "2026-12-16", "2026-12-19");
  assert.deepEqual(matched.sort(), [ordArmtekIn1C, ordPartkomIn1C].sort());

  // When ordArmtekIn1C is already in SQLite registry, its qty=1 is subtracted so ordDuplicateNew is NOT falsely matched!
  const matchedWithRegistry = matchOrdersAgainstOnecReconcile(
    orders,
    new Set([ordArmtekIn1C]),
    onecCounterparties,
    "2026-12-16",
    "2026-12-19",
  );
  assert.deepEqual(matchedWithRegistry, [ordPartkomIn1C]);
});

test("auto-import and reconciliation normalize symbols, case, ё/е, and VAZ full/short articles identically", () => {
  // 1. Canonical VAZ & symbol/case/ё normalization
  const vazForms = [
    "2108-1006040",
    "21080-1006040",
    "2108-1006040-00",
    "21080-1006040-00",
    "2108/1006040",
    "'21080_1006040_00",
    "21080–1006040–00",
    " 2108 1006040 ",
  ];
  const canonical = reconciliationArticleKey("2108-1006040");
  assert.equal(canonical, "21080100604000");
  for (const form of vazForms) {
    assert.equal(reconciliationArticleKey(form), canonical, `Expected ${form} -> ${canonical}`);
  }
  // Distinct VAZ 5th digit and non-zero suffix must NOT collide with 21080100604000
  assert.equal(reconciliationArticleKey("21083-1006040"), "21083100604000");
  assert.notEqual(reconciliationArticleKey("21083-1006040"), canonical);
  assert.equal(reconciliationArticleKey("2108-1006040-10"), "21080100604010");
  assert.equal(reconciliationArticleKey("21080/1006040/10"), "21080100604010");
  assert.notEqual(reconciliationArticleKey("2108-1006040-10"), canonical);

  // Lowercase + ё->е + symbol stripping for alphanumeric Cyrillic/Latin articles
  assert.equal(reconciliationArticleKey("ЁЖ-12/34.AB_5"), "еж1234ab5");
  assert.equal(reconciliationArticleKey("еж 1234-ab5"), "еж1234ab5");

  // 2. Existing-order matcher in auto-import matches VAZ full/short + slashes/underscores + lowercase + ё/е brands
  const cpId = "33333333-3333-4333-8333-333333333333";
  const ordVazId = "ffffffff-1111-4111-8111-111111111111";
  const ordVazDistinctId = "ffffffff-2222-4222-8222-222222222222";
  const onec = [{
    id: cpId,
    name: "ПартКом",
    items: [
      { article: "2108-1006040", brand: "АВТОВАЗ", title: "Шестерня", quantity: 1, brandAliases: "Лада, L.A.D.A." },
      { article: "Ёж-100/20", brand: "Корё-Партс", title: "Втулка", quantity: 2, brandAliases: "" },
    ],
  }];
  const matched = matchOrdersAgainstOnecReconcile([
    {
      id: ordVazId,
      counterpartyId: cpId,
      date: "2026-12-18",
      items: [
        { article: "'21080/1006040_00", brand: "l a d a", quantity: 1 },
        { article: "ЕЖ 100.20", brand: "КОРЕ ПАРТС", quantity: 2 },
      ],
    },
    {
      id: ordVazDistinctId,
      counterpartyId: cpId,
      date: "2026-12-18",
      items: [{ article: "21083-1006040", brand: "LADA", quantity: 1 }],
    },
  ], new Set(), onec, "2026-12-16", "2026-12-19");
  assert.deepEqual(matched, [ordVazId]);

  // 3. Reconciliation compares VAZ with slash/underscore + lowercase + ё/е without discrepancies
  assert.deepEqual(
    compareReconciliation(
      [localItem("2108/1006040", 1, { brand: "Берёза-Авто", brandAliases: "Berezа" })],
      [supplierItem("'21080_1006040_00", 1, { brand: "БЕРЕЗА АВТО" })],
      true,
    ),
    [],
  );

  // 4. Purchase offer matching handles non-standard separators, lowercase, and ё/е
  assert.equal(samePurchaseArticle("2108/1006040", "21080-1006040"), true);
  assert.equal(samePurchaseArticle("ЁЖ-100", "еж 100"), true);
  assert.equal(
    samePurchaseOffer(
      { result: { article: "2108/1006040", brand: "Берёза-Авто" }, reference: { supplier: "armtek", keyzak: "k1" } },
      { result: { article: "21080-1006040", brand: "береза авто" }, reference: { supplier: "armtek", keyzak: "k1" } },
    ),
    true,
  );

  // 5. Auto-import / order history live search matches across VAZ variants, arbitrary symbols, case, and ё/е
  const entry = prepareHistoryOrderEntry({
    number: "ORD-1",
    date: "2026-12-18",
    items: [{ article: "2108-1006040", brand: "Берёза", title: "Ремень ГРМ", quantity: 1, fulfillment: "in_transit" }],
  }, "part-kom", "PartKOM", false);
  for (const query of ["'21080/1006040_00", "21080-1006040-00", "21080 1006040", "береза 21080100604000", "БЕРЁЗА 2108/1006040"]) {
    assert.equal(matchesHistorySearchQuery(entry, compileHistorySearchQuery(query)), true, `Search query "${query}" must match`);
  }
  assert.equal(matchesHistorySearchQuery(entry, compileHistorySearchQuery("21083-1006040")), false);
  assert.equal(matchesHistorySearchQuery(entry, compileHistorySearchQuery("2108-1006040-10")), false);
});
