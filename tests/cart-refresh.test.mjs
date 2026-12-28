import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { RealOrderApplicationService } from "../src/backend/application/real-order-application-service.ts";
import { SearchApplicationService } from "../src/backend/application/search-application-service.ts";
import { attachPurchaseReference } from "../src/backend/purchasing/purchase-offer.ts";
import { SupplierSessionManager } from "../src/backend/session/session-manager.ts";
import { AutopiterApiAdapter } from "../src/backend/suppliers/autopiter/autopiter-api-adapter.ts";
import { PartKomApiAdapter, parsePartKomApiResponse } from "../src/backend/suppliers/part-kom/part-kom-api-adapter.ts";
import { ForumAutoApiAdapter } from "../src/backend/suppliers/forum-auto/forum-auto-api-adapter.ts";
import { parseRosskoSearchParts } from "../src/backend/suppliers/rossko/rossko-api-adapter.ts";
import { SupplierIntegrationError } from "../src/backend/errors.ts";

const origins = {
  armtek: "https://etp.armtek.ru/",
  "part-kom": "https://www.part-kom.ru/",
  "forum-auto": "https://itrade.forum-auto.ru/",
  rossko: "https://samara.rossko.ru/",
  autopiter: "https://autopiter.ru/",
};

const makeRef = (supplier, index) => {
  if (supplier === "armtek") return { supplier, keyzak: `KZ${index}` };
  if (supplier === "part-kom") return { supplier, makerId: String(100 + index), providerId: String(200 + index) };
  if (supplier === "forum-auto") return { supplier, warehouse: `WH-${index}`, gid: `gid-${index}` };
  if (supplier === "rossko") return { supplier, partGuid: `guid-${index}`, stockId: `stock-${index}` };
  return { supplier: "autopiter", detailUid: `uid-${index}`, sellerId: String(10 + index) };
};

const makeLine = (supplier, article, brand, index, price = 100, refOverride) => {
  const reference = refOverride ?? makeRef(supplier, index);
  const result = attachPurchaseReference({
    supplier,
    brand,
    article,
    title: `Товар ${article} ${brand}`,
    price,
    quantity: 5,
    warehouse: `WH-${index}`,
    deliveryDate: null,
    deliveryDateApproximate: false,
    link: origins[supplier],
  }, reference);
  return { id: randomUUID(), result, quantity: 1, reference };
};

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
  signal?.addEventListener("abort", onAbort, { once: true });
});

test("cart refresh runs bounded concurrent lookups across suppliers with per-supplier caps and round-robin scheduling", async (t) => {
  const lines = [
    makeLine("armtek", "A-1", "BrandA", 1),
    makeLine("armtek", "A-2", "BrandA", 2),
    makeLine("armtek", "A-3", "BrandA", 3),
    makeLine("armtek", "A-4", "BrandA", 4),
    makeLine("part-kom", "P-1", "BrandP", 5),
    makeLine("part-kom", "P-2", "BrandP", 6),
    makeLine("part-kom", "P-3", "BrandP", 7),
    makeLine("forum-auto", "F-1", "BrandF", 8),
    makeLine("forum-auto", "F-2", "BrandF", 9),
    makeLine("rossko", "R-1", "BrandR", 10),
    makeLine("rossko", "R-2", "BrandR", 11),
    makeLine("autopiter", "AP-1", "BrandAP", 12),
    makeLine("autopiter", "AP-2", "BrandAP", 13),
    makeLine("autopiter", "AP-3", "BrandAP", 14),
    makeLine("armtek", "A-1", "BrandA2", 15), // duplicate (armtek, A-1) with second brand
  ];
  let totalActive = 0;
  let peakTotal = 0;
  const activeBySupplier = new Map();
  const peakBySupplier = new Map();
  const startedOrder = [];
  const queries = [];

  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit, signal) => {
    const supplier = query.suppliers[0];
    queries.push(query);
    startedOrder.push(`${supplier}:${query.article}`);
    totalActive++;
    peakTotal = Math.max(peakTotal, totalActive);
    const current = (activeBySupplier.get(supplier) ?? 0) + 1;
    activeBySupplier.set(supplier, current);
    peakBySupplier.set(supplier, Math.max(peakBySupplier.get(supplier) ?? 0, current));
    try {
      await wait(35, signal);
      for (const line of lines.filter((item) => item.reference.supplier === supplier && item.result.article === query.article)) {
        emit({ type: "result", result: attachPurchaseReference({ ...line.result, price: line.result.price + 10 }, line.reference) });
      }
      emit({ type: "supplier_status", supplier, status: "completed" });
    } finally {
      totalActive--;
      activeBySupplier.set(supplier, activeBySupplier.get(supplier) - 1);
    }
  });

  const started = performance.now();
  const refreshed = await service.refresh(lines, new AbortController().signal);
  const elapsed = performance.now() - started;
  t.diagnostic(`15 lines (14 unique supplier+article across 5 suppliers): ${elapsed.toFixed(1)} ms, peak total=${peakTotal}, peaks=${JSON.stringify([...peakBySupplier])}`);

  assert.equal(queries.length, 14, "duplicate (armtek, A-1) shares one lookup");
  assert.equal(peakTotal, 6, "total pool caps concurrency at 6");
  assert.equal(peakBySupplier.get("autopiter"), 1, "Autopiter is capped at 1 concurrent search");
  for (const supplier of ["armtek", "part-kom", "forum-auto", "rossko"]) {
    assert.ok((peakBySupplier.get(supplier) ?? 0) <= 2, `${supplier} concurrency <= 2`);
  }
  assert.deepEqual(startedOrder.slice(0, 5), ["armtek:A-1", "part-kom:P-1", "forum-auto:F-1", "rossko:R-1", "autopiter:AP-1"],
    "round-robin starts all five suppliers immediately");
  assert.deepEqual(refreshed.map((line) => line.id), lines.map((line) => line.id), "preserves input line order");
  assert.ok(refreshed.every((line) => !line.refreshIssue && line.result.price === 110));
  const mergedArmtekQuery = queries.find((q) => q.suppliers[0] === "armtek" && q.article === "A-1");
  assert.deepEqual(mergedArmtekQuery.brands, ["BrandA", "BrandA2"]);
});

test("Autopiter cart refresh filters FindCatalog by cart brands and skips unrelated catalogs", async (t) => {
  const soapCalls = [];
  const cookie = "AuthCoocies=fixture-cookie";
  const soapEnvelope = (method, inner) => ({
    status: 200,
    contentType: "text/xml; charset=utf-8",
    setCookie: [],
    body: `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method}Response xmlns="http://www.autopiter.ru/"><${method}Result>${inner}</${method}Result></${method}Response></soap:Body></soap:Envelope>`,
  });
  const catalogs = Array.from({ length: 50 }, (_, index) => {
    const brand = index === 3 ? "Prc" : index === 19 ? "Lynx" : index === 42 ? "Auger" : `OtherBrand${index}`;
    return `<SearchCatalogModel><ArticleId>${1000 + index}</ArticleId><CatalogName>${brand}</CatalogName><Number>1234</Number></SearchCatalogModel>`;
  }).join("");
  const adapter = new AutopiterApiAdapter(async (method, fields) => {
    soapCalls.push({ method, fields });
    if (method === "FindCatalog") return soapEnvelope("FindCatalog", catalogs);
    if (method === "GetPriceId") {
      const id = Number(fields.ArticleId);
      const brand = id === 1003 ? "Prc" : id === 1019 ? "Lynx" : id === 1042 ? "Auger" : "Other";
      return soapEnvelope("GetPriceId", `<PriceSearchModel><Number>1234</Number><CatalogName>${brand}</CatalogName><Name>Деталь ${brand}</Name><SalePrice>250</SalePrice><NumberOfAvailable>10</NumberOfAvailable><TypeRefusal>0</TypeRefusal><CurrencyName>RUB</CurrencyName><DetailUid>uid-${brand}</DetailUid><SellerId>10</SellerId><Region>Москва</Region></PriceSearchModel>`);
    }
    throw new Error(`Unexpected SOAP method ${method}`);
  });
  const sessions = new SupplierSessionManager();
  sessions.setAutopiterCredentials({ login: "100", password: "secret" });
  sessions.updateAutopiterCookie(null, cookie);
  sessions.markAuthorized("autopiter");
  const searchService = new SearchApplicationService([adapter], sessions, () => {});
  const realOrder = new RealOrderApplicationService(sessions, (query, emit, signal) => searchService.streamSearch(query, emit, signal), null, adapter);

  const lines = [
    makeLine("autopiter", "1234", "Prc", 1, 200, { supplier: "autopiter", detailUid: "uid-Prc", sellerId: "10" }),
    makeLine("autopiter", "1234", "Lynx", 2, 200, { supplier: "autopiter", detailUid: "uid-Lynx", sellerId: "10" }),
    makeLine("autopiter", "1234", "Auger", 3, 200, { supplier: "autopiter", detailUid: "uid-Auger", sellerId: "10" }),
  ];

  const refreshed = await realOrder.refresh(lines, new AbortController().signal);
  const priceCalls = soapCalls.filter((call) => call.method === "GetPriceId");
  t.diagnostic(`Autopiter 50 catalogs with 3 cart brands: ${soapCalls.length} total SOAP calls (1 FindCatalog + ${priceCalls.length} GetPriceId instead of 50)`);
  assert.equal(soapCalls.filter((call) => call.method === "FindCatalog").length, 1);
  assert.deepEqual(priceCalls.map((call) => call.fields.ArticleId), ["1003", "1019", "1042"]);
  assert.ok(refreshed.every((line) => !line.refreshIssue && line.result.price === 250));
});

test("PartKOM and Forum Auto adapters narrow cart refresh requests by maker_id and single brand", async () => {
  const partKomParams = [];
  const partKomAdapter = new PartKomApiAdapter(async (_path, params) => {
    partKomParams.push(Object.fromEntries(params));
    return [
      { number: "OP6292", maker: "Filtron", makerId: 101, providerId: 202, description: "Фильтр", placement: "Склад", price: 320, quantity: 5 },
      { number: "OP6292", maker: "Mann", makerId: 102, providerId: 203, description: "Фильтр", placement: "Склад", price: 420, quantity: 5 },
    ];
  });
  const forumAutoParams = [];
  const forumAutoAdapter = new ForumAutoApiAdapter(async (_method, params) => {
    forumAutoParams.push(Object.fromEntries(params));
    return [
      { gid: "gid-1", brand: "Ossca", art: "1234", name: "Деталь", price: 150, num: 4, whse: "WH-1" },
      { gid: "gid-2", brand: "Lynx", art: "1234", name: "Деталь", price: 180, num: 4, whse: "WH-2" },
    ];
  });
  const sessions = new SupplierSessionManager();
  sessions.setPartKomCredentials({ login: "u", password: "p" });
  sessions.markAuthorized("part-kom");
  sessions.setForumAutoCredentials({ login: "u", password: "p" });
  sessions.markAuthorized("forum-auto");
  const searchService = new SearchApplicationService([partKomAdapter, forumAutoAdapter], sessions, () => {});
  const realOrder = new RealOrderApplicationService(sessions, (query, emit, signal) => searchService.streamSearch(query, emit, signal));

  // Single maker / single brand -> narrowed
  const singleRes = await realOrder.refresh([
    makeLine("part-kom", "OP6292", "Filtron", 1, 300, { supplier: "part-kom", makerId: "101", providerId: "202" }),
    makeLine("forum-auto", "1234", "Ossca", 1, 140, { supplier: "forum-auto", warehouse: "WH-1", gid: "gid-1" }),
  ], new AbortController().signal);
  assert.ok(singleRes.every((line) => !line.refreshIssue));
  assert.equal(partKomParams[0].maker_id, "101");
  assert.equal(forumAutoParams[0].br, "Ossca");

  // Multiple makers / multiple brands on same article -> 1 shared request without narrowing
  const multiRes = await realOrder.refresh([
    makeLine("part-kom", "OP6292", "Filtron", 1, 300, { supplier: "part-kom", makerId: "101", providerId: "202" }),
    makeLine("part-kom", "OP6292", "Mann", 2, 400, { supplier: "part-kom", makerId: "102", providerId: "203" }),
    makeLine("forum-auto", "1234", "Ossca", 1, 140, { supplier: "forum-auto", warehouse: "WH-1", gid: "gid-1" }),
    makeLine("forum-auto", "1234", "Lynx", 2, 170, { supplier: "forum-auto", warehouse: "WH-2", gid: "gid-2" }),
  ], new AbortController().signal);
  assert.ok(multiRes.every((line) => !line.refreshIssue));
  assert.equal(partKomParams.length, 2);
  assert.equal(partKomParams[1].maker_id, undefined);
  assert.equal(forumAutoParams.length, 2);
  assert.equal(forumAutoParams[1].br, undefined);
});

test("Rossko non-analog parser skips nested crosses while keeping exact parts", () => {
  const xml = `<Envelope><Body><SearchResult><success>true</success><PartsList>
    <Part><guid>g1</guid><brand>Filtron</brand><partnumber>OP6292</partnumber><name>Фильтр</name>
      <stocks><stock><id>s1</id><price>300</price><count>4</count><description>Склад</description></stock></stocks>
      <crosses><part><guid>c1</guid><brand>Mann</brand><partnumber>W712</partnumber><name>Аналог</name>
        <stocks><stock><id>cs1</id><price>500</price><count>2</count><description>Склад</description></stock></stocks>
      </part></crosses>
    </Part></PartsList></SearchResult></Body></Envelope>`;
  const withoutCrosses = parseRosskoSearchParts(xml, false);
  const withCrosses = parseRosskoSearchParts(xml, true);
  assert.equal(withoutCrosses[0].stocks.length, 1);
  assert.equal(withoutCrosses[0].crosses.length, 0);
  assert.equal(withCrosses[0].crosses.length, 1);
});

test("cart refresh aborts active lookups and waits for workers before throwing on unexpected error", async () => {
  let abortedCount = 0;
  let active = 0;
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, _emit, signal) => {
    active++;
    try {
      if (query.article === "BOOM") throw new Error("Unexpected internal failure");
      await wait(5000, signal);
    } catch (error) {
      if (signal.aborted) abortedCount++;
      throw error;
    } finally {
      active--;
    }
  });
  const lines = [
    makeLine("armtek", "SLOW-1", "Brand", 1),
    makeLine("part-kom", "SLOW-2", "Brand", 2),
    makeLine("forum-auto", "BOOM", "Brand", 3),
  ];
  await assert.rejects(service.refresh(lines, new AbortController().signal), /Unexpected internal failure/);
  assert.equal(active, 0, "all workers settled before rejection returned");
  assert.equal(abortedCount, 2, "sibling in-flight lookups were aborted");
});

test("cart refresh scales cleanly to 500 lines and continues independent suppliers when one fails", async () => {
  const suppliers = ["armtek", "part-kom", "forum-auto", "rossko", "autopiter"];
  const lines = Array.from({ length: 500 }, (_, index) => {
    const supplier = suppliers[index % suppliers.length];
    return makeLine(supplier, `ART-${Math.floor(index / 5)}`, `B${index % 3}`, index);
  });
  const seen = new Set();
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
    const supplier = query.suppliers[0];
    const key = `${supplier}:${query.article}`;
    assert.equal(seen.has(key), false);
    seen.add(key);
    if (supplier === "rossko") throw new SupplierIntegrationError("Rossko down");
    for (const line of lines.filter((item) => item.reference.supplier === supplier && item.result.article === query.article)) {
      emit({ type: "result", result: attachPurchaseReference({ ...line.result }, line.reference) });
    }
    emit({ type: "supplier_status", supplier, status: "completed" });
  });
  const refreshed = await service.refresh(lines, new AbortController().signal);
  assert.equal(refreshed.length, 500);
  assert.equal(refreshed.filter((line) => line.reference.supplier === "rossko" && line.refreshIssue?.reason === "check_failed").length, 100);
  assert.equal(refreshed.filter((line) => line.reference.supplier !== "rossko" && !line.refreshIssue).length, 400);
});

test("PartKOM cart refresh falls back without maker_id when maker_id lookup fails and preserves matched VAZ offers when secondary variant fails", async () => {
  assert.deepEqual(parsePartKomApiResponse({ status: 204, body: "", setCookie: [], contentType: "application/json" }), []);
  assert.deepEqual(parsePartKomApiResponse({ status: 200, body: "null", setCookie: [], contentType: "application/json" }), []);
  assert.deepEqual(parsePartKomApiResponse({ status: 200, body: JSON.stringify({ success: true, data: null }), setCookie: [], contentType: "application/json" }), []);

  const partKomCalls = [];
  const partKomAdapter = new PartKomApiAdapter(async (_path, params) => {
    const query = Object.fromEntries(params);
    partKomCalls.push(query);
    if (query.maker_id) {
      throw new SupplierIntegrationError("PartKOM API returned HTTP 400", {
        publicMessage: "PartKOM API is temporarily unavailable",
      });
    }
    if (query.number === "11180-3709810") {
      throw new SupplierIntegrationError("PartKOM API returned HTTP 500", {
        publicMessage: "PartKOM API is temporarily unavailable",
      });
    }
    return [
      {
        number: "11183709810",
        maker: "Авар",
        makerId: 505,
        providerId: 707,
        description: "Блок кнопок с/подъем.1118",
        placement: "Н. Новгород",
        price: 971.41,
        quantity: 3,
      },
    ];
  });
  const sessions = new SupplierSessionManager();
  sessions.setPartKomCredentials({ login: "u", password: "p" });
  sessions.markAuthorized("part-kom");
  const searchService = new SearchApplicationService([partKomAdapter], sessions, () => {});
  const realOrder = new RealOrderApplicationService(sessions, (query, emit, signal) => searchService.streamSearch(query, emit, signal));

  const matchedLine = makeLine("part-kom", "11183709810", "Авар", 1, 971.41, {
    supplier: "part-kom",
    makerId: "505",
    providerId: "707",
  });
  const [checkedMatched] = await realOrder.refresh([matchedLine], new AbortController().signal);
  assert.equal(checkedMatched.refreshIssue, undefined);
  assert.equal(checkedMatched.result.price, 971.41);
  assert.equal(checkedMatched.result.quantity, 3);
  assert.deepEqual(
    partKomCalls.map((call) => [call.number, call.maker_id ?? null]),
    [
      ["11183709810", "505"],
      ["11183709810", null],
      ["11180-3709810", "505"],
      ["11180-3709810", null],
    ],
  );

  const missingLine = makeLine("part-kom", "11183709810", "Авар", 2, 971.41, {
    supplier: "part-kom",
    makerId: "505",
    providerId: "999",
  });
  const [checkedMissing] = await realOrder.refresh([missingLine], new AbortController().signal);
  assert.equal(checkedMissing.refreshIssue?.reason, "check_failed");
});
