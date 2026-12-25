import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { armtekSearchItems, armtekVkorgItems, getArmtekResponseMaxBytes, getArmtekWarehouse, getOptionalArmtekStoreNames, isArmtekReturnImpossible, parseArmtekDeliveryDates, parseArmtekQuantity } from "../src/backend/suppliers/armtek/armtek-api-adapter.ts";
import { supplierMaxResponseBytes } from "../src/backend/config.ts";
import { SearchApplicationService } from "../src/backend/application/search-application-service.ts";
import { createHash } from "node:crypto";
import { parseArmtekApiAccountState } from "../src/backend/suppliers/armtek/armtek-api-account-state.ts";
import {
  findPartKomMakerId,
  parsePartKomApiAnalogResults,
  parsePartKomArticleBrands,
  parsePartKomApiResponse,
  parsePartKomApiResults,
  PartKomApiAdapter,
  verifyPartKomApiCredentials,
} from "../src/backend/suppliers/part-kom/part-kom-api-adapter.ts";
import {
  buildRosskoSoapEnvelope,
  normalizeRosskoApiAnalogResults,
  normalizeRosskoApiSearchResults,
  parseRosskoCheckoutDetails,
  parseRosskoSearchParts,
  parseRosskoXml,
} from "../src/backend/suppliers/rossko/rossko-api-adapter.ts";
import { parseMotorDetalQuantity } from "../src/backend/suppliers/motordetal/motordetal-api-adapter.ts";
import { renderDeliveryWarehouse, renderOfferMultiplicityBadge } from "../src/frontend/result-formatting.js";
import {
  createMladovSearchFailure,
  encodeWindows1251,
  isMladovRejectedSearchStatus,
  isMladovSearchResultItem,
  parseMladovQuantity,
} from "../src/backend/suppliers/mladov/mladov-web-adapter.ts";
import {
  createStpartsBatchParams,
  parseStpartsApiAnalogResults,
  parseStpartsApiBrands,
  parseStpartsApiResponse,
  parseStpartsApiResults,
  StpartsApiAdapter,
} from "../src/backend/suppliers/stparts/stparts-api-adapter.ts";
import {
  ForumAutoApiAdapter,
  parseForumAutoApiAnalogResults,
  parseForumAutoApiBrands,
  parseForumAutoApiResponse,
  parseForumAutoApiResults,
  verifyForumAutoCredentials,
} from "../src/backend/suppliers/forum-auto/forum-auto-api-adapter.ts";
import { gotoStparts, isStpartsSessionPageAuthorized } from "../src/backend/suppliers/stparts/stparts-site-auth.ts";
import { runSupplierSearch } from "../src/backend/suppliers/run-supplier-search.ts";
import { SupplierAuthError, SupplierIntegrationError, SupplierTimeoutError } from "../src/backend/suppliers/errors.ts";
import { SupplierSessionManager } from "../src/backend/session/session-manager.ts";
import { buildIncompleteSearchWarnings, buildSupplierResultTooltip, formatDeliveryDate } from "../src/frontend/supplier-search-summary.js";
import { resolveRosskoCredentials } from "../scripts/rossko-soap-search.mjs";

const port = 31847;
const baseUrl = `http://127.0.0.1:${port}`;

test("Armtek keeps both delivery interval dates", () => {
  const dates = parseArmtekDeliveryDates("20260725", "20260728");

  assert.ok(dates.deliveryDate);
  assert.ok(dates.deliveryDateTo);
  assert.ok(Date.parse(dates.deliveryDate) < Date.parse(dates.deliveryDateTo));
  assert.equal(new Date(dates.deliveryDate).getDate(), 25);
  assert.equal(new Date(dates.deliveryDateTo).getDate(), 28);
});

test("Armtek rejects impossible calendar delivery dates", () => {
  assert.deepEqual(parseArmtekDeliveryDates("20260230", undefined), {
    deliveryDate: null,
    deliveryDateTo: null,
  });
});

test("Armtek accepts the direct VKORG array returned by WebService", () => {
  assert.deepEqual(armtekVkorgItems([{ VKORG: "4000" }]), [{ VKORG: "4000" }]);
  assert.deepEqual(armtekVkorgItems({ ARRAY: { VKORG: "4000" } }), [{ VKORG: "4000" }]);
});

test("Armtek accepts the direct search array returned by WebService", () => {
  assert.deepEqual(armtekSearchItems([{ PIN: "90915YZZJ1", PRICE: "691.22" }]), [{ PIN: "90915YZZJ1", PRICE: "691.22" }]);
});

test("Armtek normalizes only valid available quantities", () => {
  assert.equal(parseArmtekQuantity(" 12 "), 12);
  assert.equal(parseArmtekQuantity("1,5"), 1.5);
  assert.equal(parseArmtekQuantity("0"), 0);
  assert.equal(parseArmtekQuantity("10+"), null);
  assert.equal(parseArmtekQuantity("-1"), null);
  assert.equal(parseArmtekQuantity(12), null);
  assert.equal(parseArmtekQuantity(undefined), null);
});

test("Armtek identifies only confirmed zero return days as non-returnable", () => {
  assert.equal(isArmtekReturnImpossible(0), true);
  assert.equal(isArmtekReturnImpossible(" 0 "), true);
  assert.equal(isArmtekReturnImpossible("00"), true);
  assert.equal(isArmtekReturnImpossible(1), false);
  assert.equal(isArmtekReturnImpossible("1"), false);
  assert.equal(isArmtekReturnImpossible(undefined), false);
});

test("MotorDetal exposes only valid positive offer quantity", () => {
  assert.equal(parseMotorDetalQuantity(8), 8);
  assert.equal(parseMotorDetalQuantity(0.5), 0.5);
  assert.equal(parseMotorDetalQuantity(0), null);
  assert.equal(parseMotorDetalQuantity(-1), null);
  assert.equal(parseMotorDetalQuantity("8"), null);
  assert.equal(parseMotorDetalQuantity(Number.NaN), null);
  assert.equal(parseMotorDetalQuantity(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(parseMotorDetalQuantity(null), null);
});

test("Mladov parses exact stock text without inventing availability", () => {
  assert.equal(parseMladovQuantity(" 12 "), 12);
  assert.equal(parseMladovQuantity("1,5"), 1.5);
  assert.equal(parseMladovQuantity("0"), 0);
  assert.equal(parseMladovQuantity("12 шт."), null);
  assert.equal(parseMladovQuantity("> 10"), null);
  assert.equal(parseMladovQuantity("-1"), null);
  assert.equal(parseMladovQuantity(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(parseMladovQuantity(undefined), null);
});

test("Mladov encodes Cyrillic search articles as Windows-1251 form data", () => {
  assert.equal(encodeWindows1251("ауцацуацу"), "%E0%F3%F6%E0%F6%F3%E0%F6%F3");
});

test("Mladov treats only client validation statuses as rejected searches", () => {
  assert.equal(isMladovRejectedSearchStatus(400), true);
  assert.equal(isMladovRejectedSearchStatus(422), true);
  assert.equal(isMladovRejectedSearchStatus(401), false);
  assert.equal(isMladovRejectedSearchStatus(500), false);
});

test("Mladov treats rows without product data as no-result rows", () => {
  assert.equal(isMladovSearchResultItem({ article: "", brand: "", title: "Ничего не найдено", price: Number.NaN }), false);
  assert.equal(isMladovSearchResultItem({ article: "АУЦАЦУ", brand: "LADA", title: "Деталь", price: 100 }), true);
});

test("Mladov reports the failed search stage without exposing the upstream error", () => {
  const failure = createMladovSearchFailure("catalog-search", new Error("socket hang up"));

  assert.ok(failure instanceof SupplierIntegrationError);
  assert.equal(failure.publicMessage, "сбой на этапе «получение результатов»");
  assert.equal(failure.diagnosticCode, "mladov-catalog-search");
  assert.doesNotMatch(failure.publicMessage, /socket hang up/i);
});

test("Armtek allows the observed large store directory without relaxing other response limits", () => {
  const observedStoreDirectoryBytes = 10_327_764;

  assert.ok(getArmtekResponseMaxBytes("ws_user/getStoreList") >= observedStoreDirectoryBytes);
  assert.equal(getArmtekResponseMaxBytes("ws_search/search"), supplierMaxResponseBytes);
});

test("analog search invokes only an adapter with explicit analog support", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("armtek");
  let receivedQuery;
  const adapters = [
    {
      id: "armtek",
      displayName: "Armtek",
      timeoutMs: 1000,
      async ensureSession() {
        return sessionManager.getSession("armtek");
      },
      async search() {
        assert.fail("ordinary search must not run for an analog request");
      },
      async searchAnalogs(query) {
        receivedQuery = query;
      },
    },
    {
      id: "rossko",
      displayName: "Rossko",
      timeoutMs: 1000,
      async ensureSession() {
        assert.fail("adapter without analog support must not run");
      },
      async search() {},
    },
  ];
  const service = new SearchApplicationService(adapters, sessionManager, () => undefined);
  const events = [];
  const query = { mode: "analogs", article: "90915YZZJ1", brand: "TOYOTA", suppliers: ["armtek", "rossko"] };

  await service.streamSearch(query, (event) => events.push(event), new AbortController().signal);

  assert.deepEqual(receivedQuery, query);
  assert.deepEqual(events, [
    { type: "search_started", article: "90915YZZJ1", suppliers: ["armtek"] },
    { type: "supplier_status", supplier: "armtek", status: "searching", details: undefined },
    { type: "supplier_status", supplier: "armtek", status: "completed", details: undefined },
    { type: "search_completed", article: "90915YZZJ1" },
  ]);
});

test("brand discovery invokes only an adapter with explicit brand support", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("armtek");
  let receivedQuery;
  const service = new SearchApplicationService([
    {
      id: "armtek",
      displayName: "Armtek",
      timeoutMs: 1000,
      async ensureSession() {
        return sessionManager.getSession("armtek");
      },
      async search() {
        assert.fail("ordinary search must not run for a brand request");
      },
      async searchBrands(query, _context, onBrands) {
        receivedQuery = query;
        onBrands(["Brand A", "Brand A", "Brand B"]);
      },
    },
    {
      id: "rossko",
      displayName: "Rossko",
      timeoutMs: 1000,
      async ensureSession() {
        assert.fail("adapter without brand support must not run");
      },
      async search() {},
    },
  ], sessionManager, () => undefined);
  const events = [];
  const query = { mode: "brands", article: "90915YZZJ1", suppliers: ["armtek", "rossko"] };

  await service.streamSearch(query, (event) => events.push(event), new AbortController().signal);

  assert.deepEqual(receivedQuery, query);
  assert.deepEqual(events, [
    { type: "search_started", article: "90915YZZJ1", suppliers: ["armtek"] },
    { type: "supplier_status", supplier: "armtek", status: "searching", details: undefined },
    { type: "brand_candidates", supplier: "armtek", brands: ["Brand A", "Brand B"] },
    { type: "supplier_status", supplier: "armtek", status: "completed", details: undefined },
    { type: "search_completed", article: "90915YZZJ1" },
  ]);
});

test("Armtek does not expose an internal warehouse code when optional store-name lookup fails", async () => {
  const stores = await getOptionalArmtekStoreNames(
    async () => {
      throw new SupplierIntegrationError("Store directory is unavailable");
    },
    new AbortController().signal,
  );

  assert.equal(stores.size, 0);
  assert.equal(getArmtekWarehouse({ KEYZAK: "0000041375" }, stores), null);
  assert.equal(getArmtekWarehouse({ KEYZAK: "0000041375" }, new Map([["0000041375", "Основной склад"]])), "Основной склад");
});

test("Armtek account state is accepted only for the login that discovered it", () => {
  const login = "test-account";
  const loginHash = createHash("sha256").update(login).digest("hex");
  const state = { loginHash, vkorg: "4000", kunnrRg: "123456" };

  assert.deepEqual(parseArmtekApiAccountState(state, login), { vkorg: "4000", kunnrRg: "123456" });
  assert.equal(parseArmtekApiAccountState(state, "another-account"), null);
  assert.equal(parseArmtekApiAccountState({ ...state, kunnrRg: "" }, login), null);
});

test("Rossko SOAP envelope escapes API keys and search text", () => {
  const envelope = buildRosskoSoapEnvelope("GetSearch", {
    KEY1: "key<&",
    KEY2: 'second"key',
    text: "A&B",
    delivery_id: "000000002",
  });

  assert.match(envelope, /<ros:KEY1>key&lt;&amp;<\/ros:KEY1>/);
  assert.match(envelope, /<ros:KEY2>second&quot;key<\/ros:KEY2>/);
  assert.match(envelope, /<ros:text>A&amp;B<\/ros:text>/);
});

test("Rossko selects the first address-compatible delivery from checkout details", () => {
  const xml = `<?xml version="1.0"?>
    <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
      <soap:Body><GetCheckoutDetailsResponse><CheckoutDetailsResult>
        <success>true</success>
        <DeliveryType>
          <delivery><id>000000001</id><name>Самовывоз со склада</name></delivery>
          <delivery><id>000000002</id><name>Курьерская доставка</name></delivery>
        </DeliveryType>
        <DeliveryAddress><address>
          <id>112233</id><city>Самара</city>
          <Delivery><ids><id>000000002</id></ids></Delivery>
        </address></DeliveryAddress>
      </CheckoutDetailsResult></GetCheckoutDetailsResponse></soap:Body>
    </soap:Envelope>`;

  assert.deepEqual(parseRosskoCheckoutDetails(xml), {
    deliveryId: "000000002",
    addressId: "112233",
  });
});

test("Rossko falls back to documented pickup when an account has no delivery address", () => {
  const xml = `<Envelope><Body><CheckoutDetailsResult>
    <success>true</success>
    <DeliveryType><delivery><id>000000001</id><name>Самовывоз со склада</name></delivery></DeliveryType>
    <DeliveryAddress />
  </CheckoutDetailsResult></Body></Envelope>`;

  assert.deepEqual(parseRosskoCheckoutDetails(xml), { deliveryId: "000000001" });
});

test("Rossko parses top-level products and nested crosses without mixing them", () => {
  const xml = `<Envelope><Body><SearchResult>
    <Success>true</Success><Text>OC47</Text><PartsList><Part>
      <guid>main-guid</guid><brand>KNECHT</brand><partnumber>OC 47@7804</partnumber><name>Фильтр &amp; корпус</name>
      <stocks><stock><id>HST1</id><price>194.04</price><count>20</count><delivery>1</delivery><description>Основной склад</description></stock></stocks>
      <crosses><Part>
        <guid>cross-guid</guid><brand>MANN</brand><partnumber>W 68/3</partnumber><name>Аналог</name>
        <stocks><stock><id>HST2</id><price>200</price><count>3</count><deliveryStart>2026-09-08T10:00:00+03:00</deliveryStart><deliveryEnd>2026-09-08T15:00:00+03:00</deliveryEnd><description>Партнёрский склад</description></stock></stocks>
      </Part></crosses>
    </Part></PartsList>
  </SearchResult></Body></Envelope>`;
  const parts = parseRosskoSearchParts(xml);
  const exact = normalizeRosskoApiSearchResults(parts, "OC47");
  const analogs = normalizeRosskoApiAnalogResults(parts, "OC47", "KNECHT");

  assert.equal(parts.length, 1);
  assert.equal(parts[0].crosses.length, 1);
  assert.equal(exact.length, 1);
  assert.equal(exact[0].brand, "KNECHT");
  assert.equal(exact[0].article, "OC 47");
  assert.equal(exact[0].quantity, 20);
  assert.equal(exact[0].warehouse, "Основной склад");
  assert.equal(analogs.length, 1);
  assert.equal(analogs[0].brand, "MANN");
  assert.equal(analogs[0].isAnalog, true);
  assert.equal(analogs[0].deliveryDateApproximate, true);
  assert.ok(analogs[0].deliveryDateTo);
});

test("Rossko diagnostic uses saved API keys unless an explicit pair is supplied", () => {
  const savedCredentials = { login: "rossko-api-k1:saved-k1", password: "saved-k2" };

  assert.deepEqual(resolveRosskoCredentials({}, savedCredentials), { key1: "saved-k1", key2: "saved-k2" });
  assert.deepEqual(resolveRosskoCredentials({ ROSSKO_KEY1: "override-k1", ROSSKO_KEY2: "override-k2" }, savedCredentials), {
    key1: "override-k1",
    key2: "override-k2",
  });
  assert.throws(() => resolveRosskoCredentials({ ROSSKO_KEY1: "override-k1" }, savedCredentials), /must be set together/);
  assert.throws(() => resolveRosskoCredentials({}, { login: "legacy-login", password: "legacy-password" }), /No saved Rossko API keys/);
});

test("Rossko treats a documented not-found search response as empty", () => {
  const xml = `<Envelope><Body><SearchResult>
    <Success>false</Success><Text>0532.T5</Text>
  </SearchResult></Body></Envelope>`;

  assert.deepEqual(parseRosskoSearchParts(xml), []);
});

test("Rossko treats its observed not-found message as an empty result", () => {
  const xml = `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="https://api.rossko.ru/">
    <SOAP-ENV:Body><ns1:GetSearchResponse><ns1:SearchResult>
      <ns1:success>false</ns1:success><ns1:message>Ничего не найдено</ns1:message>
    </ns1:SearchResult></ns1:GetSearchResponse></SOAP-ENV:Body>
  </SOAP-ENV:Envelope>`;

  assert.deepEqual(parseRosskoSearchParts(xml), []);
});

test("Rossko treats an empty unsuccessful parts list without a message as empty", () => {
  const xml = `<Envelope><Body><SearchResult>
    <Success>false</Success><Text>0532.T5</Text><PartsList />
  </SearchResult></Body></Envelope>`;

  assert.deepEqual(parseRosskoSearchParts(xml), []);
});

test("Rossko preserves unsuccessful search responses with an error message", () => {
  const xml = `<Envelope><Body><SearchResult>
    <Success>false</Success><Message>Delivery is unavailable</Message>
  </SearchResult></Body></Envelope>`;

  assert.throws(() => parseRosskoSearchParts(xml), /unsuccessful search/);
});

test("Rossko rejects XML entity declarations", () => {
  assert.throws(
    () => parseRosskoXml('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>'),
    SupplierIntegrationError,
  );
  assert.throws(() => parseRosskoXml("<foo></foo><"), SupplierIntegrationError);
});

test("PartKOM normalizes exact official API offers", () => {
  const results = parsePartKomApiResults([
    {
      number: "VAP-021-2375",
      maker: "ВОЛГААВТОПРОМ",
      makerId: 346351,
      description: "Вал карданный",
      price: "6900,27",
      quantity: 3,
      placement: "Москва",
      expectedDate: "2026-07-28 10:30:00",
      guaranteedDate: "2026-07-29 18:00:00",
      flagReturnImpossible: 1,
    },
    { number: "VAP-021-2375A", maker: "Brand", description: "Other", price: 100, quantity: 1 },
  ], "VAP0212375");

  assert.equal(results.length, 1);
  assert.equal(results[0].price, 6900.27);
  assert.equal(results[0].quantity, 3);
  assert.equal(results[0].warehouse, "Москва");
  assert.equal(results[0].deliveryDateApproximate, false);
  assert.ok(results[0].deliveryDate);
  assert.ok(results[0].deliveryDateTo);
  assert.equal(results[0].isReturnable, false);
});

test("Forum-Auto normalizes documented listGoods offers", () => {
  const results = parseForumAutoApiResults([
    {
      brand: "KNECHT",
      art: "OC 47",
      name: "Фильтр масляный",
      d_deliv: 1,
      num: 30,
      price: "194.04",
      whse: "MSK",
      is_returnable: 0,
    },
    { brand: "KNECHT", art: "OC 470", name: "Другой товар", num: 1, price: "200" },
    { brand: "KNECHT", art: "OC 47", name: "Без подтверждённого остатка", num: null, price: "195" },
  ], "OC47");

  assert.equal(results.length, 2);
  assert.equal(results[0].supplier, "forum-auto");
  assert.equal(results[0].quantity, 30);
  assert.equal(results[0].warehouse, "MSK");
  assert.equal(results[0].price, 194.04);
  assert.equal(results[0].deliveryDateApproximate, true);
  assert.ok(results[0].deliveryDate);
  assert.equal(results[0].link, "https://itrade.forum-auto.ru/shop/index.html?article=OC+47");
  assert.equal(results[0].isReturnable, false);
  assert.equal(results[1].quantity, null);
  assert.equal(results[1].isReturnable, undefined);
});

test("Forum-Auto analog search excludes the selected original position", () => {
  const results = parseForumAutoApiAnalogResults([
    { brand: "TOYOTA", art: "90915-YZZJ1", name: "Original", num: 1, price: 100 },
    { brand: "MANN", art: "W 68/3", name: "Analog", num: 2, price: 90 },
  ], "90915YZZJ1", "Toyota");

  assert.deepEqual(results.map((result) => [result.brand, result.article, result.isAnalog]), [["MANN", "W 68/3", true]]);
});

test("Forum-Auto treats documented no-goods and rejected-search faults as empty listGoods responses", () => {
  assert.deepEqual(parseForumAutoApiResponse({
    status: 200,
    body: "<html><body>Invalid article</body></html>",
    setCookie: [],
    contentType: "text/html; charset=utf-8",
  }, "listgoods"), []);
  assert.deepEqual(parseForumAutoApiResponse({
    status: 200,
    body: JSON.stringify({ error: "Invalid article" }),
    setCookie: [],
    contentType: "application/json; charset=utf-8",
  }, "listgoods"), []);
  assert.deepEqual(parseForumAutoApiResponse({
    status: 400,
    body: "",
    setCookie: [],
    contentType: null,
  }, "listgoods"), []);
  assert.deepEqual(parseForumAutoApiResponse({
    status: 200,
    body: JSON.stringify({ FaultCode: 1 }),
    setCookie: [],
    contentType: "application/json; charset=utf-8",
  }, "listgoods"), []);
  assert.deepEqual(parseForumAutoApiResponse({
    status: 200,
    body: JSON.stringify({ FaultCode: 27 }),
    setCookie: [],
    contentType: "application/json; charset=utf-8",
  }, "listgoods"), []);
});

test("Forum-Auto validates credentials through clientInfo and uses documented search parameters", async () => {
  const credentials = { login: "api-user", password: " secret " };
  const calls = [];
  const request = async (method, params, _signal, _timeoutMs, receivedCredentials) => {
    calls.push({ method, params: params.toString(), credentials: receivedCredentials });
    return method === "clientinfo" ? [{ name: "client", value: "name" }] : [];
  };

  await verifyForumAutoCredentials(credentials, request);
  const adapter = new ForumAutoApiAdapter(request);
  const sessionManager = new SupplierSessionManager();
  sessionManager.setForumAutoCredentials(credentials);
  await adapter.search({ article: "OC 47" }, { signal: new AbortController().signal, timeoutMs: 1000 }, () => {}, sessionManager);
  await adapter.searchAnalogs({ mode: "analogs", article: "OC 47", brand: "KNECHT" }, { signal: new AbortController().signal, timeoutMs: 1000 }, () => {}, sessionManager);
  await adapter.searchBrands({ mode: "brands", article: "OC 47" }, { signal: new AbortController().signal, timeoutMs: 1000 }, () => {}, sessionManager);

  assert.deepEqual(calls, [
    { method: "clientinfo", params: "", credentials },
    { method: "listgoods", params: "art=OC+47&cross=0", credentials },
    { method: "listgoods", params: "art=OC+47&cross=1&br=KNECHT", credentials },
    { method: "listbrands", params: "art=OC+47", credentials },
  ]);
});

test("brand discovery parsers retain only valid supplier brands", () => {
  assert.deepEqual(parsePartKomArticleBrands([
    { id: 1, name: "Brand A" },
    { id: 2, name: " Brand A " },
    { id: 3, name: "Brand B" },
    { id: 4, name: "" },
  ]), ["Brand A", "Brand B"]);
  assert.deepEqual(parseStpartsApiBrands([
    { brand: "Brand A" },
    { brand: " Brand A " },
    { brand: "Brand B" },
    { brand: 1 },
  ]), ["Brand A", "Brand B"]);
  assert.deepEqual(parseForumAutoApiBrands([
    { art: "ABC-123", brand: "Brand A" },
    { art: "ABC123", brand: "Brand A" },
    { art: "OTHER", brand: "Brand B" },
    { art: "ABC-123", brand: "" },
  ], "ABC123"), ["Brand A"]);
});

test("PartKOM discards a reversed delivery interval returned by the API", () => {
  const [result] = parsePartKomApiResults([{
    number: "2084001",
    maker: "FEBEST",
    makerId: 346351,
    description: "Шпилька колёсная",
    price: 176.49,
    quantity: 1,
    placement: "Н. Новгород",
    expectedDate: "2026-07-28 04:24:00",
    guaranteedDate: "2026-07-28 01:00:00",
  }], "2084-001");

  assert.ok(result.deliveryDate);
  assert.equal(result.deliveryDateTo, null);
  assert.equal(result.deliveryDateApproximate, false);
});

test("PartKOM does not treat null delivery duration as zero hours", () => {
  const [result] = parsePartKomApiResults([{
    number: "ABC-123",
    maker: "Brand",
    description: "Part",
    price: 100,
    quantity: 1,
    expectedHours: null,
    expectedDays: null,
  }], "ABC-123");

  assert.equal(result.deliveryDate, null);
  assert.equal(result.deliveryDateTo, null);
  assert.equal(result.deliveryDateApproximate, true);
});

test("PartKOM rejects malformed quantities instead of inventing availability", () => {
  const common = {
    number: "ABC-123",
    maker: "Brand",
    description: "Part",
    price: 100,
  };
  const results = parsePartKomApiResults([
    { ...common, quantity: " 4 " },
    { ...common, quantity: true },
    { ...common, quantity: -1 },
    { ...common },
  ], "ABC-123");

  assert.deepEqual(results.map((result) => result.quantity), [4]);
});

test("STParts normalizes exact API offers", () => {
  const results = parseStpartsApiResults({ "VAP0212375": {
    availability: "38",
    brand: "ВолгаАвтоПром",
    deliveryPeriod: 24,
    description: "ВАЛ КАРДАННЫЙ ВАЗ-2121 ЗАДНИЙ",
    supplierDescription: '<b><font color="green">OD880</font></b>',
    number: "VAP-021-2375",
    price: 6900.27,
    supplierColor: "D5F5D9",
  } }, "VAP-021-2375");

  assert.equal(results.length, 1);
  assert.equal(results[0].price, 6900.27);
  assert.equal(results[0].quantity, 38);
  assert.equal(results[0].warehouse, "OD880");
  assert.equal(results[0].warehouseColor, "green");
});

test("STParts reads warehouse color from supplier description HTML", () => {
  const quoted = parseStpartsApiResults([{
    availability: 1,
    brand: "Brand",
    description: "Part",
    number: "ABC-123",
    price: 100,
    supplierDescription: '<font color="#0000ff">POS123</font>',
  }], "ABC-123");
  const unquoted = parseStpartsApiResults([{
    availability: 1,
    brand: "Brand",
    description: "Part",
    number: "ABC-123",
    price: 100,
    supplierDescription: "<font color=red>POS456</font>",
  }], "ABC-123");

  assert.equal(quoted[0].warehouseColor, "blue");
  assert.equal(unquoted[0].warehouseColor, "red");
});

test("STParts accepts a CSS hex supplier color", () => {
  const results = parseStpartsApiResults([{
    availability: 1,
    brand: "Brand",
    description: "Part",
    number: "ABC-123",
    price: 100,
    supplierColor: "#0000ff",
    supplierDescription: "POS123",
  }], "ABC-123");

  assert.equal(results[0].warehouseColor, "blue");
});

test("STParts omits a duplicate delivery interval end", () => {
  const results = parseStpartsApiResults([{
    availability: 1,
    brand: "Stellox",
    deliveryPeriod: 48,
    deliveryPeriodMax: 48,
    description: "Part",
    number: "0590554SX",
    price: 4669,
  }], "0590554SX");

  assert.ok(results[0].deliveryDate);
  assert.equal(results[0].deliveryDateTo, null);
});

test("STParts exposes only exact positive availability as quantity", () => {
  const common = {
    brand: "Brand",
    description: "Part",
    number: "ABC-123",
    price: 100,
  };
  const results = parseStpartsApiResults([
    { ...common, availability: "7" },
    { ...common, availability: -1 },
    { ...common, availability: "unknown" },
    { ...common, availability: 0 },
  ], "ABC-123");

  assert.deepEqual(results.map((result) => result.quantity), [7, null, null]);
});

test("delivery formatter keeps an approximate marker for date ranges", () => {
  assert.equal(formatDeliveryDate("2000-07-26T00:00:00.000Z", true, "2000-07-26T12:00:00.000Z"), "~26.07.2000");
  assert.equal(formatDeliveryDate("2000-07-26T00:00:00.000Z", true, "2000-07-27T00:00:00.000Z"), "~26.07.2000 - 27.07.2000");
});

test("delivery formatter names today, tomorrow and the day after tomorrow", () => {
  const today = new Date();
  const todayAtNoon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 12);
  const dayAfterTomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2, 12);

  assert.equal(formatDeliveryDate(todayAtNoon.toISOString()), "Сегодня");
  assert.equal(formatDeliveryDate(todayAtNoon.toISOString(), true), "~Сегодня");
  assert.equal(formatDeliveryDate(tomorrow.toISOString()), "Завтра");
  assert.equal(formatDeliveryDate(dayAfterTomorrow.toISOString()), "Послезавтра");
  assert.equal(
    formatDeliveryDate(tomorrow.toISOString(), false, dayAfterTomorrow.toISOString()),
    `${tomorrow.toLocaleDateString("ru-RU")} - ${dayAfterTomorrow.toLocaleDateString("ru-RU")}`,
  );
});

test("STParts rejects malformed and non-exact API offers", () => {
  const results = parseStpartsApiResults([
    { brand: "Brand", number: "ABC-123", description: "Part", price: 100, availability: 1 },
    { brand: "Brand", number: "ABC-1234", description: "Other", price: 100, availability: 1 },
    { brand: "Brand", number: "ABC-123", description: "No price", price: 0, availability: 1 },
  ], "ABC-123");

  assert.deepEqual(results.map((result) => result.title), ["Part"]);
});

test("STParts analog normalization excludes only the requested brand and article pair", () => {
  const common = {
    availability: 1,
    description: "Part",
    price: 100,
  };
  const results = parseStpartsApiAnalogResults([
    { ...common, brand: "Selected Brand", number: "SOURCE-1" },
    { ...common, brand: "Selected Brand", number: "ANALOG-1" },
    { ...common, brand: "Other Brand", number: "SOURCE-1" },
    { ...common, brand: "Other Brand", number: "ANALOG-2", availability: 0 },
  ], "SOURCE-1", "Selected Brand");

  assert.deepEqual(results.map((result) => [result.brand, result.article, result.quantity, result.isAnalog]), [
    ["Selected Brand", "ANALOG-1", 1, true],
    ["Other Brand", "SOURCE-1", 1, true],
  ]);
});

test("STParts analog search requests offers for the selected brand and article", async () => {
  const calls = [];
  const adapter = new StpartsApiAdapter(async (path, params, _signal, _timeoutMs, credentials, options) => {
    calls.push({
      path,
      params: new URLSearchParams(params),
      credentials,
      method: options?.method ?? "GET",
    });
    return [
      { availability: 1, brand: "Selected Brand", number: "SOURCE-1", description: "Original", price: 100 },
      { availability: 1, brand: "Analog Brand", number: "ANALOG-1", description: "Analog", price: 90 },
    ];
  });
  const sessionManager = new SupplierSessionManager();
  sessionManager.setStpartsCredentials({ login: "test", password: "secret" });
  const results = [];

  await adapter.searchAnalogs(
    { mode: "analogs", article: "SOURCE-1", brand: "Selected Brand" },
    { signal: new AbortController().signal, timeoutMs: 1000 },
    (result) => results.push(result),
    sessionManager,
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "search/articles/");
  assert.equal(calls[0].params.get("number"), "SOURCE-1");
  assert.equal(calls[0].params.get("brand"), "Selected Brand");
  assert.equal(calls[0].params.get("useOnlineStocks"), "0");
  assert.equal(calls[0].params.get("withOutAnalogs"), "0");
  assert.equal(calls[0].method, "GET");
  assert.deepEqual(calls[0].credentials, { login: "test", password: "secret" });
  assert.deepEqual(results.map((result) => [result.supplier, result.article, result.isAnalog]), [
    ["stparts", "ANALOG-1", true],
  ]);
});

test("STParts treats an empty API result map as no offers", () => {
  assert.deepEqual(parseStpartsApiResults({}, "1072"), []);
});

test("STParts treats ABCP not-found responses from offer searches as no offers", () => {
  const response = {
    status: 400,
    body: JSON.stringify({ errorCode: 301, errorMessage: "Object not found" }),
    setCookie: [],
    contentType: "application/json",
  };

  assert.deepEqual(parseStpartsApiResponse("search/brands/", { ...response, status: 404 }), []);
  assert.deepEqual(parseStpartsApiResponse("search/articles/", response), []);
  assert.deepEqual(parseStpartsApiResponse("search/batch", response), []);
  assert.throws(
    () => parseStpartsApiResponse("user/info", response),
    /error code 301/,
  );
});

test("STParts splits batch searches at the ABCP limit", () => {
  const batches = createStpartsBatchParams(Array.from({ length: 101 }, (_value, index) => `Brand ${index}`), "ABC-123");

  assert.equal(batches.length, 2);
  assert.equal(batches[0].get("search[99][brand]"), "Brand 99");
  assert.equal(batches[1].get("search[0][brand]"), "Brand 100");
  assert.equal(batches[1].get("search[0][number]"), "ABC-123");
});

test("STParts batches brands and caches repeated searches", async () => {
  const calls = [];
  const requester = async (path, params, _signal, _timeoutMs, _credentials, options) => {
    calls.push({ path, params: new URLSearchParams(params), method: options?.method ?? "GET" });
    if (path === "search/brands/") {
      return [{ brand: "Brand A" }, { brand: "Brand B" }, { brand: "Brand A" }];
    }
    return [{ brand: "Brand A", number: "ABC-123", description: "Part", price: 100, availability: 1 }];
  };
  const adapter = new StpartsApiAdapter(requester);
  const sessionManager = new SupplierSessionManager();
  sessionManager.setStpartsCredentials({ login: "test", password: "secret" });
  const results = [];
  const context = { signal: new AbortController().signal, timeoutMs: 1000 };

  await Promise.all([
    adapter.search({ article: "ABC-123" }, context, (result) => results.push(result), sessionManager),
    adapter.search({ article: "ABC123" }, context, (result) => results.push(result), sessionManager),
  ]);
  await adapter.search({ article: "ABC-123" }, context, (result) => results.push(result), sessionManager);

  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => [call.path, call.method]), [["search/brands/", "GET"], ["search/batch", "POST"]]);
  assert.equal(calls[0].params.get("useOnlineStocks"), "0");
  assert.equal(calls[1].params.get("search[0][brand]"), "Brand A");
  assert.equal(calls[1].params.get("search[1][brand]"), "Brand B");
  assert.equal(results.length, 3);
});

test("STParts validates sessions without running a product search", async () => {
  const calls = [];
  const adapter = new StpartsApiAdapter(async (path) => {
    calls.push(path);
    return { id: "test-user" };
  });
  const sessionManager = new SupplierSessionManager();
  sessionManager.setStpartsCredentials({ login: "test", password: "secret" });

  await adapter.validateSession({ signal: new AbortController().signal, timeoutMs: 1000 }, sessionManager);

  assert.deepEqual(calls, ["user/info"]);
});

test("STParts session validation rejects malformed user information", async () => {
  const adapter = new StpartsApiAdapter(async () => ({}));
  const sessionManager = new SupplierSessionManager();
  sessionManager.setStpartsCredentials({ login: "test", password: "secret" });

  await assert.rejects(
    adapter.validateSession({ signal: new AbortController().signal, timeoutMs: 1000 }, sessionManager),
    /invalid user information/,
  );
});

test("STParts allows fifteen seconds for the initial navigation by default", async () => {
  let gotoOptions;
  const page = {
    async goto(_url, options) {
      gotoOptions = options;
    },
    async waitForTimeout() {},
  };

  await gotoStparts(page, "https://stparts.ru/");

  assert.equal(gotoOptions.timeout, 15_000);
});

test("STParts identifies an expired stored session from its login page", () => {
  assert.equal(isStpartsSessionPageAuthorized('<form id="lgnform"><input name="login" /></form>'), false);
  assert.equal(isStpartsSessionPageAuthorized('<a href="/logout/">Logout</a>'), true);
});

test("STParts rejects an invalid API search payload", () => {
  assert.throws(() => parseStpartsApiResults("invalid", "ABC-123"), /invalid search response/);

});

test("PartKOM validates API credentials without running a product search", async () => {
  const calls = [];
  const adapter = new PartKomApiAdapter(async (path, params, _signal, _timeoutMs, credentials) => {
    calls.push({ path, params: params.toString(), credentials });
    return [{ id: 1, name: "Brand", country: "RU" }];
  });
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: "api-user", password: " secret " });

  await adapter.validateSession({ signal: new AbortController().signal, timeoutMs: 1000 }, sessionManager);

  assert.deepEqual(calls, [{
    path: "search/brands",
    params: "",
    credentials: { login: "api-user", password: " secret " },
  }]);
});

test("PartKOM connection accepts a successful non-array brands payload", async () => {
  const calls = [];
  await verifyPartKomApiCredentials({ login: "api-user", password: "secret" }, async (path, params) => {
    calls.push({ path, params: params.toString() });
    return { brands: [{ id: 1, name: "Brand" }] };
  });

  assert.deepEqual(calls, [{ path: "search/brands", params: "" }]);
});

test("PartKOM connection reports an explicit API error payload", async () => {
  await assert.rejects(
    verifyPartKomApiCredentials({ login: "api-user", password: "secret" }, async () => ({ message: "Wrong IP address" })),
    (error) => {
      assert.match(error.message, /rejected the server IP address/);
      assert.equal(error.publicMessage, "PartKOM API access is not allowed from this server IP address");
      return true;
    },
  );
});

test("PartKOM connection recognizes an IP restriction in problem JSON", async () => {
  await assert.rejects(
    verifyPartKomApiCredentials({ login: "api-user", password: "secret" }, async () => ({
      title: "Request rejected",
      detail: "Wrong IP address",
      status: 400,
    })),
    (error) => {
      assert.equal(error.publicMessage, "PartKOM API access is not allowed from this server IP address");
      return true;
    },
  );
});

test("PartKOM HTTP boundary recognizes an IP restriction before classifying status", () => {
  assert.throws(
    () => parsePartKomApiResponse({
      status: 400,
      body: JSON.stringify({ title: "Request rejected", detail: "Wrong IP address", status: 400 }),
      setCookie: [],
      contentType: "application/problem+json; charset=utf-8",
    }),
    (error) => {
      assert.equal(error.publicMessage, "PartKOM API access is not allowed from this server IP address");
      return true;
    },
  );
});

test("PartKOM HTTP boundary accepts documented JSON strings with a non-standard media type", () => {
  const brands = [{ id: 1, name: "Brand", country: "RU" }];
  assert.deepEqual(parsePartKomApiResponse({
    status: 200,
    body: JSON.stringify(brands),
    setCookie: [],
    contentType: "text/plain; charset=utf-8",
  }), brands);
});

test("PartKOM HTTP boundary accepts a BOM-prefixed JSON string", () => {
  const brands = [{ id: 1, name: "Brand", country: "RU" }];
  assert.deepEqual(parsePartKomApiResponse({
    status: 200,
    body: `\uFEFF${JSON.stringify(brands)}`,
    setCookie: [],
    contentType: "text/plain; charset=utf-8",
  }), brands);
});

test("PartKOM HTTP boundary unwraps the observed success/data envelope", () => {
  const brands = [{ id: 1, name: "Brand", country: "RU" }];
  assert.deepEqual(parsePartKomApiResponse({
    status: 200,
    body: JSON.stringify({ success: true, data: brands }),
    setCookie: [],
    contentType: "application/json",
  }), brands);
});

test("PartKOM offer normalization accepts data from the observed response envelope", () => {
  const payload = parsePartKomApiResponse({
    status: 200,
    body: JSON.stringify({
      success: true,
      data: [{
        number: "ABC-123",
        maker: "Brand",
        makerId: 42,
        description: "Part",
        price: 100,
        quantity: 1,
      }],
    }),
    setCookie: [],
    contentType: "application/json",
  });

  assert.equal(parsePartKomApiResults(payload, "ABC-123").length, 1);
});

test("PartKOM resolves the selected article brand without mixing similarly formatted names", () => {
  const brands = [
    { id: 41, name: "Brand Other" },
    { id: 42, name: "Brand-Name" },
  ];

  assert.equal(findPartKomMakerId(brands, " brand name "), "42");
  assert.equal(findPartKomMakerId(brands, "Brand"), null);
});

test("PartKOM analog normalization excludes the requested original detail", () => {
  const common = {
    maker: "Brand",
    makerId: 42,
    description: "Part",
    price: 100,
    quantity: 1,
  };
  const results = parsePartKomApiAnalogResults([
    { ...common, number: "SOURCE-1", detailGroup: "Original" },
    { ...common, number: "REPLACEMENT-1", detailGroup: "ReplacementOriginal" },
    { ...common, number: "ANALOG-1", detailGroup: "ReplacementNonOriginal" },
    { ...common, number: "UNKNOWN-1", detailGroup: "Unknown" },
  ]);

  assert.deepEqual(results.map((result) => [result.article, result.quantity, result.isAnalog]), [
    ["REPLACEMENT-1", 1, true],
    ["ANALOG-1", 1, true],
  ]);
});

test("PartKOM analog search binds substitutes to the selected article brand", async () => {
  const calls = [];
  const adapter = new PartKomApiAdapter(async (path, params) => {
    calls.push({ path, params: new URLSearchParams(params) });
    if (path === "search/articule-brands") {
      return [
        { id: 41, name: "Other Brand" },
        { id: 42, name: "Selected Brand" },
      ];
    }
    return [{
      number: "ANALOG-1",
      maker: "Analog Brand",
      makerId: 77,
      description: "Analog part",
      price: 100,
      quantity: 1,
      detailGroup: "ReplacementNonOriginal",
    }];
  });
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: "api-user", password: "secret" });
  const results = [];

  await adapter.searchAnalogs(
    { mode: "analogs", article: "SOURCE-1", brand: "Selected Brand" },
    { signal: new AbortController().signal, timeoutMs: 1000 },
    (result) => results.push(result),
    sessionManager,
  );

  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, "search/articule-brands");
  assert.equal(calls[0].params.get("number"), "SOURCE-1");
  assert.equal(calls[1].path, "search/offers");
  assert.equal(calls[1].params.get("number"), "SOURCE-1");
  assert.equal(calls[1].params.get("maker_id"), "42");
  assert.equal(calls[1].params.get("find_substitutes"), "1");
  assert.deepEqual(results.map((result) => [result.supplier, result.article, result.isAnalog]), [
    ["part-kom", "ANALOG-1", true],
  ]);
});

test("PartKOM analog search does not request unscoped substitutes when the selected brand is absent", async () => {
  const calls = [];
  const adapter = new PartKomApiAdapter(async (path) => {
    calls.push(path);
    return [{ id: 41, name: "Other Brand" }];
  });
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: "api-user", password: "secret" });

  await adapter.searchAnalogs(
    { mode: "analogs", article: "SOURCE-1", brand: "Selected Brand" },
    { signal: new AbortController().signal, timeoutMs: 1000 },
    () => assert.fail("no analog result should be emitted"),
    sessionManager,
  );

  assert.deepEqual(calls, ["search/articule-brands"]);
});

test("PartKOM reports an unsupported successful brands payload without exposing it", async () => {
  await assert.rejects(
    verifyPartKomApiCredentials({ login: "api-user", password: "secret" }, async () => ({ unexpected: "private data" })),
    (error) => {
      assert.equal(error.publicMessage, "PartKOM API returned an unsupported brands response");
      assert.doesNotMatch(error.publicMessage, /private data/);
      assert.equal(error.diagnosticCode, "partkom_brands_object_unexpected-string");
      assert.doesNotMatch(error.diagnosticCode, /private/);
      return true;
    },
  );
});

test("PartKOM session validation reports an explicit API error payload", async () => {
  const adapter = new PartKomApiAdapter(async () => ({ message: "Wrong IP address" }));
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: "api-user", password: "secret" });

  await assert.rejects(
    adapter.validateSession({ signal: new AbortController().signal, timeoutMs: 1000 }, sessionManager),
    /rejected the server IP address/,
  );
});

test("PartKOM session validation rejects malformed brand data", async () => {
  const adapter = new PartKomApiAdapter(async () => ({}));
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: "api-user", password: "secret" });

  await assert.rejects(
    adapter.validateSession({ signal: new AbortController().signal, timeoutMs: 1000 }, sessionManager),
    /invalid brands response/,
  );
});

test("supplier authentication failure triggers session disconnection", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("stparts");
  let disconnected = false;
  const events = [];
  const adapter = {
    id: "stparts",
    displayName: "STParts",
    timeoutMs: 1000,
    async ensureSession() {
      return sessionManager.getSession("stparts");
    },
    async search() {
      throw new SupplierAuthError("expired");
    },
  };

  await runSupplierSearch({
    adapter,
    sessionManager,
    query: { article: "TEST-1" },
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    onAuthError: () => {
      disconnected = true;
    },
  });

  assert.equal(disconnected, true);
  assert.equal(events.at(-1).status, "auth_error");
});

test("supplier search discards invalid results without stopping valid supplier output", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("rossko");
  const events = [];
  const adapter = {
    id: "rossko",
    displayName: "Rossko",
    timeoutMs: 1000,
    async ensureSession() {
      return sessionManager.getSession("rossko");
    },
    async search(_query, _context, onResult) {
      onResult({
        supplier: "rossko",
        brand: "Brand",
        article: "ABC-123",
        title: "Part",
        price: 1,
        warehouse: null,
        deliveryDate: null,
        deliveryDateApproximate: false,
        isAnalog: "yes",
        link: "https://rossko.ru/invalid-analog-flag",
      });
      onResult({
        supplier: "rossko",
        brand: "Brand",
        article: "ABC-123",
        title: "Part",
        price: 1,
        warehouse: null,
        deliveryDate: null,
        deliveryDateApproximate: false,
        link: "https://rossko.ru/product",
      });
    },
  };

  await runSupplierSearch({
    adapter,
    sessionManager,
    query: { article: "ABC-123" },
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
  });

  assert.deepEqual(events.map((event) => event.type === "supplier_status" ? [event.status, event.details] : event.type), [
    ["searching", undefined],
    "result",
    ["completed", undefined],
  ]);
});

test("supplier search reports an integration error when every result is invalid", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("rossko");
  const events = [];
  const adapter = {
    id: "rossko",
    displayName: "Rossko",
    timeoutMs: 1000,
    async ensureSession() {
      return sessionManager.getSession("rossko");
    },
    async search(_query, _context, onResult) {
      onResult({
        supplier: "rossko",
        brand: "Brand",
        article: "ABC-123",
        title: "Part",
        price: 100,
        warehouse: null,
        deliveryDate: null,
        deliveryDateApproximate: false,
        link: "javascript:bad",
      });
    },
  };

  await runSupplierSearch({
    adapter,
    sessionManager,
    query: { article: "ABC-123" },
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
  });

  assert.deepEqual(events, [
    { type: "supplier_status", supplier: "rossko", status: "searching", details: undefined },
    { type: "supplier_status", supplier: "rossko", status: "error", details: "Supplier search failed" },
  ]);
});

test("supplier search exposes only an explicitly safe integration message", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("armtek");
  const events = [];
  const adapter = {
    id: "armtek",
    displayName: "Armtek",
    timeoutMs: 1000,
    async ensureSession() {
      return sessionManager.getSession("armtek");
    },
    async search() {
      throw new SupplierIntegrationError("private upstream payload", {
        publicMessage: "Armtek search request failed",
      });
    },
  };

  await runSupplierSearch({
    adapter,
    sessionManager,
    query: { article: "2084001" },
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
  });

  assert.deepEqual(events, [
    { type: "supplier_status", supplier: "armtek", status: "searching", details: undefined },
    { type: "supplier_status", supplier: "armtek", status: "error", details: "Armtek search request failed" },
  ]);
});

test("supplier search only recognizes typed timeout errors", async () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.markAuthorized("rossko");
  const events = [];
  const adapter = {
    id: "rossko",
    displayName: "Rossko",
    timeoutMs: 1000,
    async ensureSession() {
      return sessionManager.getSession("rossko");
    },
    async search() {
      throw new Error("response contains timeout marker https://private.invalid/?token=secret");
    },
  };

  await runSupplierSearch({ adapter, sessionManager, query: { article: "ABC-123" }, signal: new AbortController().signal, emit: (event) => events.push(event) });
  assert.deepEqual(events.at(-1), { type: "supplier_status", supplier: "rossko", status: "error", details: "Supplier search failed" });

  adapter.search = async () => {
    throw new SupplierTimeoutError("internal timeout details");
  };
  events.length = 0;
  await runSupplierSearch({ adapter, sessionManager, query: { article: "ABC-123" }, signal: new AbortController().signal, emit: (event) => events.push(event) });
  assert.deepEqual(events.at(-1), { type: "supplier_status", supplier: "rossko", status: "timeout", details: "Supplier search timed out" });
});

test("supplier search does not emit events for an already aborted request", async () => {
  const controller = new AbortController();
  controller.abort(new Error("Client disconnected"));
  const events = [];
  await runSupplierSearch({
    adapter: { id: "rossko", displayName: "Rossko", timeoutMs: 1000, async ensureSession() { throw new Error("unreachable"); }, async search() {} },
    sessionManager: new SupplierSessionManager(),
    query: { article: "ABC-123" },
    signal: controller.signal,
    emit: (event) => events.push(event),
  });
  assert.deepEqual(events, []);
});

test("session manager preserves password whitespace", () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.setArmtekCredentials({ login: " user ", password: " password " });
  assert.deepEqual(sessionManager.getArmtekCredentials(), { login: "user", password: " password " });
});

test("session manager keeps STParts API credentials only in runtime memory", () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.setStpartsCredentials({ login: "api-user", password: " password " });

  assert.deepEqual(sessionManager.getStpartsCredentials(), { login: "api-user", password: " password " });
  sessionManager.clearStpartsCredentials();
  assert.equal(sessionManager.getStpartsCredentials(), null);
});

test("session manager keeps PartKOM API credentials only in runtime memory", () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.setPartKomCredentials({ login: " api-user ", password: " password " });

  assert.deepEqual(sessionManager.getPartKomCredentials(), { login: "api-user", password: " password " });
  sessionManager.clearPartKomCredentials();
  assert.equal(sessionManager.getPartKomCredentials(), null);
});

test("session manager keeps Forum-Auto API credentials only in runtime memory", () => {
  const sessionManager = new SupplierSessionManager();
  sessionManager.setForumAutoCredentials({ login: " api-user ", password: " password " });

  assert.deepEqual(sessionManager.getForumAutoCredentials(), { login: "api-user", password: " password " });
  sessionManager.clearForumAutoCredentials();
  assert.equal(sessionManager.getForumAutoCredentials(), null);
});

test("incomplete search warnings list only failed suppliers", () => {
  assert.deepEqual(buildIncompleteSearchWarnings(
    ["rossko", "armtek", "part-kom", "stparts", "forum-auto", "motordetal", "mladov"],
    {
      rossko: "completed",
      armtek: "completed",
      "part-kom": "timeout",
      stparts: "auth_error",
      motordetal: "error",
    },
    { rossko: "Rossko", armtek: "Armtek", "part-kom": "PartKOM", stparts: "STParts", "forum-auto": "Forum-Auto", motordetal: "MotorDetal", mladov: "Механик Ладов" },
  ), [
    "PartKOM: время ожидания истекло",
    "STParts: требуется авторизация",
    "Forum-Auto: нет итогового ответа",
    "MotorDetal: поиск не выполнен",
    "Механик Ладов: нет итогового ответа",
  ]);

  assert.deepEqual(buildIncompleteSearchWarnings(
    ["forum-auto", "mladov"],
    { "forum-auto": "error", mladov: "error" },
    { "forum-auto": "Forum-Auto", mladov: "Механик Ладов" },
    { "forum-auto": "Forum-Auto API returned unsupported response" },
  ), [
    "Forum-Auto: Forum-Auto API returned unsupported response",
    "Механик Ладов: поиск не выполнен",
  ]);
});

test("supplier result tooltip includes duration for every selected supplier", () => {
  assert.equal(buildSupplierResultTooltip(
    ["rossko", "armtek"],
    [{ supplier: "rossko" }, { supplier: "rossko" }],
    { rossko: 38_200, armtek: 1_000 },
    { rossko: "Rossko", armtek: "Armtek" },
  ), "Rossko: 2 позиций (38,2 с)\nArmtek: 0 позиций (1,0 с)");
});

async function waitForServer(server) {
  const timeout = AbortSignal.timeout(10_000);

  while (!timeout.aborted) {
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: timeout });
      if (response.ok) {
        return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  throw new Error("Server did not become ready within 10 seconds");
}

function requestWithHost(host) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: "127.0.0.1", port, path: "/api/health", headers: { Host: host } }, (response) => {
      response.resume();
      response.once("end", () => resolve(response.statusCode));
    });
    request.once("error", reject);
    request.end();
  });
}

test("server entrypoint smoke test", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "autoservice-server-test-"));
  const server = spawn(process.execPath, ["src/backend/server.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "test", PORT: String(port), STATE_DIR: stateDir },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  server.stderr.setEncoding("utf8");
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  try {
    await waitForServer(server);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await requestWithHost("["), 200);

    const index = await fetch(`${baseUrl}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get("content-type") ?? "", /^text\/html/);
    assert.match(await index.text(), /<!DOCTYPE html>/i);

    const oversizedBody = await fetch(`${baseUrl}/api/suppliers/rossko/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "x".repeat(17_000),
    });
    assert.equal(oversizedBody.status, 413);
    assert.deepEqual(await oversizedBody.json(), { message: "Request body is too large" });

    const malformedValidation = await fetch(`${baseUrl}/api/suppliers/sessions/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ article: "TEST-1", suppliers: ["unknown"] }),
    });
    assert.equal(malformedValidation.status, 400);
    assert.deepEqual(await malformedValidation.json(), { message: "suppliers must contain supported supplier IDs" });

    const traversal = await fetch(`${baseUrl}/%2e%2e/package.json`);
    assert.equal(traversal.status, 404);
  } finally {
    server.kill("SIGTERM");
    await once(server, "exit");
    await rm(stateDir, { recursive: true, force: true });
  }

  assert.equal(stderr, "");
});

test("PartKOM parses and renders stats, provider flags, reliable brand, warranty and minQuantity", () => {
  const [rich, plain] = parsePartKomApiResults([
    {
      number: "333114",
      maker: "KYB",
      makerId: 346351,
      providerId: 10802,
      description: "Амортизатор",
      price: 4200,
      quantity: 8,
      placement: "Москва",
      expectedDate: "2026-12-28 12:00:00",
      minQuantity: 2,
      statSuccessPercent: 94,
      statRefusalPercent: 6,
      isBadProvider: 1,
      isFastProvider: 1,
      reliableBrand: 1,
      warrantyId: 12,
    },
    {
      number: "333114",
      maker: "KYB",
      makerId: 346351,
      providerId: 10803,
      description: "Амортизатор",
      price: 4300,
      quantity: 4,
      placement: "Самара",
      expectedDate: "2026-12-28 12:00:00",
      minQuantity: 1,
      statRefusalPercent: 0,
      isBadProvider: 0,
      isFastProvider: 0,
      reliableBrand: 0,
      warrantyId: 0,
    },
  ], "333114");

  assert.equal(rich.partKomSuccessPercent, 94);
  assert.equal(rich.partKomRefusalPercent, 6);
  assert.equal(rich.partKomBadProvider, true);
  assert.equal(rich.partKomFastProvider, true);
  assert.equal(rich.partKomReliableBrand, true);
  assert.equal(rich.partKomMinOrderQty, 2);
  assert.equal(rich.partKomWarranty, true);

  const deliveryHtml = renderDeliveryWarehouse(rich);
  assert.match(deliveryHtml, /autopiter-badge--reliable/);
  assert.match(deliveryHtml, /⚡ Быстрый/);
  assert.match(deliveryHtml, /Риск срока/);
  assert.match(deliveryHtml, />94%</);
  assert.match(deliveryHtml, /Отказ 6%/);
  assert.match(deliveryHtml, /Гарантия/);
  assert.match(renderOfferMultiplicityBadge(rich), /×2/);

  assert.equal(plain.partKomMinOrderQty, undefined);
  assert.equal(plain.partKomBadProvider, undefined);
  assert.equal(plain.partKomFastProvider, undefined);
  assert.equal(plain.partKomReliableBrand, undefined);
  assert.equal(plain.partKomWarranty, undefined);
  assert.equal(renderOfferMultiplicityBadge(plain), "");
  assert.doesNotMatch(renderDeliveryWarehouse(plain), /autopiter-meta/);
});

test("Armtek renders VENSL, PARNR, RDPRF and MINBM badges", () => {
  const partner = {
    supplier: "armtek",
    warehouse: "Склад партнёра",
    armtekSuccessPercent: 86,
    armtekPartnerWarehouse: true,
    armtekMultiplicity: 2,
    armtekMinOrderQty: 4,
  };
  const own = {
    supplier: "armtek",
    warehouse: "Самара",
    armtekSuccessPercent: 98,
    armtekOwnWarehouse: true,
    armtekMultiplicity: 2,
    armtekMinOrderQty: 2,
  };

  const partnerHtml = renderDeliveryWarehouse(partner);
  assert.match(partnerHtml, /Партнёр/);
  assert.match(partnerHtml, />86%</);
  assert.match(renderOfferMultiplicityBadge(partner), /×2/);
  assert.match(renderOfferMultiplicityBadge(partner), /от 4/);

  const ownHtml = renderDeliveryWarehouse(own);
  assert.match(ownHtml, /warehouse-code--green/);
  assert.match(ownHtml, />98%</);
  assert.doesNotMatch(ownHtml, /Партнёр/);
  assert.match(renderOfferMultiplicityBadge(own), /×2/);
  assert.doesNotMatch(renderOfferMultiplicityBadge(own), /от 2/);
});
