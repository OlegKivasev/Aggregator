import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parsePersonnelRequest,
  parsePersonnelResult,
  validatePersonnelResponse,
} from "../src/backend/personnel/personnel-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const integration = "/api/integration/1c/nomenclature";
const basePath = "/api/personnel/gross-profit";
const password = "test-password";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("personnel contracts validate requests, versions, and 1C responses strictly", () => {
  const empId = randomUUID();
  const productId = randomUUID();

  assert.deepEqual(
    parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })),
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
  );
  assert.deepEqual(
    parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "legal" })),
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "legal" },
  );
  assert.deepEqual(
    parsePersonnelRequest(`${basePath}/employees/${empId}`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "individual" })),
    { view: "grossProfitDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "individual" },
  );
  assert.deepEqual(
    parsePersonnelRequest(`${basePath}/employees/unassigned`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })),
    { view: "grossProfitDetails", employeeId: "unassigned", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
  );

  // Rejections
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-31", to: "2026-12-01" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-02-30", to: "2026-03-01" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "vip" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", extra: "1" })));
  assert.throws(() => parsePersonnelRequest(`${basePath}/employees/not-a-uuid`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })));

  // Worker version requirement
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      personnel: { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    }),
    26,
  );

  // Result parsing & response matching
  const ranking = parsePersonnelResult({
    view: "grossProfitRanking",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    summary: {
      employeesCount: 1,
      liveClients: 12,
      soldQuantity: 45,
      retailAmount: 120000,
      purchaseAmount: 78000,
      grossProfit: 42000,
      marginPercent: 35,
    },
    employees: [
      {
        id: empId,
        name: "Иванов Алексей",
        rank: 1,
        liveClients: 12,
        soldQuantity: 45,
        retailAmount: 120000,
        purchaseAmount: 78000,
        grossProfit: 42000,
        marginPercent: 35,
      },
    ],
  });
  validatePersonnelResponse({ view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" }, ranking);
  assert.throws(() => validatePersonnelResponse(
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "legal" },
    ranking,
  ));

  const details = parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 12,
      soldQuantity: 45,
      retailAmount: 120000,
      purchaseAmount: 78000,
      grossProfit: 42000,
      marginPercent: 35,
    },
    items: [
      {
        date: "2026-12-04T11:30:00",
        documentName: "Заказ покупателя 000101 от 04.12.2026",
        documentKind: "order",
        clientName: "Смирнов Олег",
        clientType: "individual",
        productId,
        productName: "Фильтр масляный | MANN",
        article: "W712/95",
        quantity: 2,
        retailPrice: 1250,
        retailAmount: 2500,
        purchasePrice: 800,
        purchaseAmount: 1600,
        grossProfit: 900,
        sellerName: "Петров Дмитрий",
        sellerDiffers: true,
      },
    ],
  });
  const clientId1 = randomUUID();
  const detailsWithClients = parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 1,
      soldQuantity: 2,
      retailAmount: 2500,
      purchaseAmount: 1600,
      grossProfit: 900,
      marginPercent: 36,
    },
    items: [
      {
        date: "2026-12-04T11:30:00",
        documentName: "Заказ-наряд 000101 от 04.12.2026",
        documentKind: "workOrder",
        paymentMode: "card",
        clientName: "Lada Niva 2121 | А021УО163",
        clientType: "individual",
        productId,
        productName: "Фильтр масляный | MANN",
        article: "W712/95",
        quantity: 2,
        retailPrice: 1250,
        retailAmount: 2500,
        purchasePrice: 800,
        purchaseAmount: 1600,
        grossProfit: 900,
        sellerName: "Петров Дмитрий",
        sellerDiffers: true,
      },
    ],
    clients: [
      {
        id: clientId1,
        name: "Lada Niva 2121 | А021УО163",
        clientType: "individual",
        brand: "Lada",
        model: "Niva 2121",
        plate: "А021УО163",
        phone: "+7 (999) 123-45-67",
      },
    ],
  });
  assert.equal(detailsWithClients.view, "grossProfitDetails");
  assert.equal(detailsWithClients.items[0]?.paymentMode, "card");
  assert.equal(detailsWithClients.clients?.length, 1);
  assert.equal(detailsWithClients.clients?.[0]?.plate, "А021УО163");
  assert.equal(detailsWithClients.clients?.[0]?.phone, "+7 (999) 123-45-67");

  // Duplicate client IDs rejected
  assert.throws(() => parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 1,
      soldQuantity: 0,
      retailAmount: 0,
      purchaseAmount: 0,
      grossProfit: 0,
      marginPercent: 0,
    },
    items: [],
    clients: [
      { id: clientId1, name: "A", clientType: "individual", brand: "Lada", model: "Granta", plate: "А001АА163", phone: "" },
      { id: clientId1, name: "B", clientType: "individual", brand: "Kia", model: "Rio", plate: "В002ВВ163", phone: "" },
    ],
  }));

  validatePersonnelResponse(
    { view: "grossProfitDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    details,
  );
  assert.throws(() => validatePersonnelResponse(
    { view: "grossProfitDetails", employeeId: randomUUID(), from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    details,
  ));
});

test("personnel HTTP API enforces auth, v26 worker gating, deduplication and Server-Timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "personnel-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, init) => fetch(origin + path, init);
    const login = async (fio) => {
      const res = await req("/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(res.status, 200);
      return res.headers.get("set-cookie").split(";", 1)[0];
    };

    const adminCookie = await login("Администратор");
    assert.equal(
      (await req("/api/users", { method: "POST", ...json({ fio: "Руководитель", password, permissions: ["personnel"] }, { Cookie: adminCookie }) })).status,
      201,
    );
    assert.equal(
      (await req("/api/users", { method: "POST", ...json({ fio: "Продавец", password, permissions: ["nomenclature"] }, { Cookie: adminCookie }) })).status,
      201,
    );
    const managerCookie = await login("Руководитель");
    const sellerCookie = await login("Продавец");

    // Auth & permission checks
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`)).status, 401);
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { headers: { Cookie: sellerCookie } })).status, 403);
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { method: "POST", headers: { Cookie: managerCookie } })).status, 405);

    const token = (await (await req("/api/nomenclature/connection", { method: "POST", ...json({}, { Cookie: adminCookie }) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claim = async (version, waitSeconds = 0) => {
      const res = await req(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const reply = (job, personnel) => req(`${integration}/stock-results`, {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel,
      }, workerHeaders),
    });

    // Worker v25 is rejected with 503 stock_unsupported
    assert.equal(await claim(25), null);
    const unsupported = await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { headers: { Cookie: managerCookie } });
    assert.equal(unsupported.status, 503);
    const unsupportedBody = await unsupported.json();
    assert.equal(unsupportedBody.code, "stock_unsupported");

    // Worker v26 registers and handles concurrent deduplicated requests in 1 job
    assert.equal(await claim(26), null);
    const empId = randomUUID();
    const pending1 = req(`${basePath}?from=2026-12-01&to=2026-12-31&clientType=all`, { headers: { Cookie: managerCookie } });
    const pending2 = req(`${basePath}?from=2026-12-01&to=2026-12-31&clientType=all`, { headers: { Cookie: adminCookie } });

    const job = await claim(26, 5);
    assert.ok(job);
    assert.deepEqual(job.options.personnel, {
      view: "grossProfitRanking",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "all",
    });
    // Second claim returns null because both requests share 1 deduplicated job
    assert.equal(await claim(26, 0), null);

    const rankingPayload = {
      view: "grossProfitRanking",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "all",
      summary: {
        employeesCount: 1,
        liveClients: 8,
        soldQuantity: 19,
        retailAmount: 55000,
        purchaseAmount: 35000,
        grossProfit: 20000,
        marginPercent: 36.4,
      },
      employees: [
        {
          id: empId,
          name: "Иванов Алексей",
          rank: 1,
          liveClients: 8,
          soldQuantity: 19,
          retailAmount: 55000,
          purchaseAmount: 35000,
          grossProfit: 20000,
          marginPercent: 36.4,
        },
      ],
    };
    assert.equal((await reply(job, rankingPayload)).status, 200);

    const [res1, res2] = await Promise.all([pending1, pending2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.match(res1.headers.get("server-timing") ?? "", /^personnel;dur=\d+\.\d+;desc="grossProfitRanking"$/);
    assert.deepEqual(await res1.json(), rankingPayload);
    assert.deepEqual(await res2.json(), rankingPayload);

    // Employee drill-down endpoint
    const detailsPending = req(`${basePath}/employees/${empId}?from=2026-12-01&to=2026-12-31&clientType=legal`, {
      headers: { Cookie: managerCookie },
    });
    const detailJob = await claim(26, 5);
    assert.deepEqual(detailJob.options.personnel, {
      view: "grossProfitDetails",
      employeeId: empId,
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "legal",
    });
    const detailsPayload = {
      view: "grossProfitDetails",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "legal",
      employee: {
        id: empId,
        name: "Иванов Алексей",
        liveClients: 3,
        soldQuantity: 6,
        retailAmount: 24000,
        purchaseAmount: 15000,
        grossProfit: 9000,
        marginPercent: 37.5,
      },
      items: [
        {
          date: "2026-12-03T10:15:00",
          documentName: "Заказ-наряд 000042 от 03.12.2026",
          documentKind: "workOrder",
          clientName: "«Автотранс» ООО",
          clientType: "legal",
          productId: randomUUID(),
          productName: "Колодки тормозные передние | TRW",
          article: "GDB1550",
          quantity: 2,
          retailPrice: 4500,
          retailAmount: 9000,
          purchasePrice: 2800,
          purchaseAmount: 5600,
          grossProfit: 3400,
          sellerName: "Сидорова Елена",
          sellerDiffers: true,
        },
      ],
    };
    assert.equal((await reply(detailJob, detailsPayload)).status, 200);
    const detailsRes = await detailsPending;
    assert.equal(detailsRes.status, 200);
    assert.match(detailsRes.headers.get("server-timing") ?? "", /^personnel;dur=\d+\.\d+;desc="grossProfitDetails"$/);
    assert.deepEqual(await detailsRes.json(), detailsPayload);
  } finally {
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
