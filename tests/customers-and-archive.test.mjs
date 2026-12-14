import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import {
  customerDocumentForUser,
  customersHistoryForUser,
  parseArchiveOrdersParams,
  parseCustomersResult,
  validateCustomersResponse,
} from "../src/backend/customers/customers-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const secret = "customers-archive-test-secret-0123456789";
const workerHeader = { Authorization: `Bearer ${secret}` };

test("customers & archive contracts validate requests, worker v31, responses, and visibility", () => {
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, customers: { view: "list" } }),
    31,
  );
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, customers: { view: "archiveOrders" } }),
    31,
  );

  const parsedArchive = parseArchiveOrdersParams(new URLSearchParams({
    docType: "workOrder", clientType: "legal", dateFrom: "2026-01-01", dateTo: "2026-12-31", query: "ГАЗель", offset: "50", limit: "25",
  }));
  assert.deepEqual(parsedArchive, {
    view: "archiveOrders",
    query: "ГАЗель",
    docType: "workOrder",
    clientType: "legal",
    dateFrom: "2026-01-01",
    dateTo: "2026-12-31",
    offset: 50,
    limit: 25,
  });

  assert.throws(() => parseArchiveOrdersParams(new URLSearchParams({ dateFrom: "2026-12-31", dateTo: "2026-01-01" })));
  assert.throws(() => parseArchiveOrdersParams(new URLSearchParams({ docType: "invalid" })));

  const customerId = randomUUID();
  const docId = randomUUID();
  const productId = randomUUID();
  const history = parseCustomersResult({
    view: "history",
    found: true,
    scope: "customer",
    customer: { id: customerId, name: "ООО Автопарк", isLegalEntity: true, inactive: false, contactName: "Иван", phone: "+79001112233", plate: "", vin: "" },
    contract: null,
    query: "",
    usedSynonyms: false,
    goods: [{
      date: "2026-11-10T10:00:00",
      name: "Фильтр масляный | MANN",
      article: "W712/95",
      productId,
      isTemporary: false,
      quantity: 2,
      unitPrice: 750,
      total: 1500,
      documentId: docId,
      documentType: "workOrder",
      documentNumber: "НФ-000123",
      documentStatus: "Завершен",
      mileage: 112000,
      contractId: "",
      contractName: "",
      lineNumber: 1,
    }],
    works: [],
    goodsTotalCount: 1,
    worksTotalCount: 0,
    goodsTotalSum: 1500,
    worksTotalSum: 0,
    goodsHasMore: false,
    worksHasMore: false,
  });
  validateCustomersResponse({ view: "history", scope: "customer", customerId }, history);
  assert.throws(() => validateCustomersResponse({ view: "card", customerId }, history));

  const hidden = customersHistoryForUser(history, { hideArticle: true, hideBrand: true });
  assert.equal(hidden.hideArticles, true);
  assert.equal(hidden.goods[0].article, "");
  assert.equal(hidden.goods[0].name, "Фильтр масляный");

  const doc = parseCustomersResult({
    view: "document",
    found: true,
    document: {
      documentId: docId, documentType: "workOrder", number: "НФ-000123", date: "2026-11-10T10:00:00",
      status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
      customerId, customerName: "ООО Автопарк", contractId: "", contractName: "",
      mileage: 112000, vin: "", keySlot: 0, cashPayment: false, responsibleFio: "Мастер",
      contactName: "Иван", contactPhone: "+79001112233", comment: "",
      goods: [{
        lineNumber: 1, name: "Колодки | TRW", article: "GDB1550", productId, isTemporary: false,
        quantity: 1, price: 3200, unitPrice: 3200, discountPercent: 0, discountAmount: 0, total: 3200, seller: "Продавец",
      }],
      works: [], goodsTotal: 3200, worksTotal: 0, total: 3200, paidAmount: 3200, amountDue: 0, paymentStatus: "paid",
    },
  });
  const maskedDoc = customerDocumentForUser(doc, { hideArticle: true, hideBrand: true });
  assert.equal(maskedDoc.hideArticles, true);
  assert.equal(maskedDoc.document.goods[0].article, "");
  assert.equal(maskedDoc.document.goods[0].name, "Колодки");
});

test("customers & archive HTTP API enforce v31 gating, permissions, visibility, tamper protection, deduplication and Server-Timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "customers-archive-http-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "admin-pass" })).headers.get("set-cookie").split(";", 1)[0];

    // Create a restricted mechanic position (hideArticle + hideBrand)
    const posRes = await post("/api/users/positions", {
      name: "Механик-ограниченный", hideArticle: true, hideBrand: true, allOpenRepairs: false,
    }, { Cookie: adminCookie });
    assert.equal(posRes.status, 201);
    const positionId = (await posRes.json()).position.id;

    // Mechanic with ONLY repairs permission (NO customers permission!)
    const mechCreate = await post("/api/users", {
      fio: "Механик Тест", password: "user-pass", permissions: ["repairs"], positionId,
    }, { Cookie: adminCookie });
    assert.equal(mechCreate.status, 201);
    const mechCookie = (await post("/api/auth/login", { fio: "Механик Тест", password: "user-pass" })).headers.get("set-cookie").split(";", 1)[0];

    // Manager with customers permission
    const mgrCreate = await post("/api/users", {
      fio: "Менеджер Покупатели", password: "user-pass", permissions: ["customers"],
    }, { Cookie: adminCookie });
    assert.equal(mgrCreate.status, 201);
    const mgrCookie = (await post("/api/auth/login", { fio: "Менеджер Покупатели", password: "user-pass" })).headers.get("set-cookie").split(";", 1)[0];

    // Permission checks
    assert.equal((await fetch(`${origin}/api/customers`, { headers: { Cookie: mechCookie } })).status, 403);
    assert.equal((await fetch(`${origin}/api/repairs/archive`, { headers: { Cookie: mgrCookie } })).status, 403);

    // Connect nomenclature worker token
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const stockHeaders = { Authorization: `Bearer ${token}` };

    // v30 worker must immediately reject customers & archive with 503 stock_unsupported
    const pollV30 = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=30`, { headers: stockHeaders });
    assert.equal(pollV30.status, 200);
    const v30Resp = await fetch(`${origin}/api/customers`, { headers: { Cookie: mgrCookie } });
    assert.equal(v30Resp.status, 503);
    assert.equal((await v30Resp.json()).code, "stock_unsupported");
    const v30Archive = await fetch(`${origin}/api/repairs/archive`, { headers: { Cookie: mechCookie } });
    assert.equal(v30Archive.status, 503);

    // Upgrade worker to v31
    const pollV31 = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=31`, { headers: stockHeaders });
    assert.equal(pollV31.status, 200);

    const customerId = randomUUID();
    const contractId = randomUUID();
    const archiveOrderId = randomUUID();
    const historyDocId = randomUUID();
    const unrelatedDocId = randomUUID();

    // Test deduplication of two concurrent GET /api/customers?clientType=legal into 1 queue job!
    const req1 = fetch(`${origin}/api/customers?clientType=legal`, { headers: { Cookie: mgrCookie } });
    const req2 = fetch(`${origin}/api/customers?clientType=legal`, { headers: { Cookie: adminCookie } });

    const claimed1 = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    assert.ok(claimed1);
    assert.equal(claimed1.options.customers.view, "list");
    assert.equal(claimed1.options.customers.clientType, "legal");

    // Verify no second job was created
    const claimedNone = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=31`, { headers: stockHeaders })).json()).request;
    assert.equal(claimedNone, null);

    const completeStock = (job, customers) => post("/api/integration/1c/nomenclature/stock-results", {
      requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, customers,
    }, stockHeaders);

    await completeStock(claimed1, {
      view: "list",
      items: [{
        id: customerId, name: "ООО Вектор", isLegalEntity: true, inactive: false,
        contactName: "Сергей", phone: "+79990001122", plate: "", vin: "", vehicleYear: null,
        inn: "6312000111", contractsCount: 2, matchedContracts: [],
      }],
      hasMore: false, offset: 0, limit: 50, totalCount: 1,
    });

    const [res1, res2] = await Promise.all([req1, req2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.match(res1.headers.get("server-timing") ?? "", /customers;dur=.*desc="list"/);
    assert.equal((await res1.json()).items[0].name, "ООО Вектор");

    // Mechanic opens Archive -> sees completed order -> opens details -> articles & brands are masked!
    const archListReq = fetch(`${origin}/api/repairs/archive?docType=all`, { headers: { Cookie: mechCookie } });
    const archJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    assert.equal(archJob.options.customers.view, "archiveOrders");
    await completeStock(archJob, {
      view: "archiveOrders",
      items: [{
        documentId: archiveOrderId, documentType: "order", number: "НФ-000555", date: "2026-10-05T12:30:00",
        status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
        customerId, customerName: "ООО Вектор", contractId, contractName: "ГАЗель NEXT | А111АА163",
        vehicleName: "ГАЗель NEXT | А111АА163", responsibleFio: "Механик Тест", contactName: "Сергей",
        contactPhone: "+79990001122", mileage: 85000, total: 4500, paidAmount: 4500, amountDue: 0,
        paymentStatus: "paid", goodsCount: 1, worksCount: 1,
      }],
      hasMore: false, offset: 0, limit: 50, totalCount: 1,
    });
    const archListRes = await archListReq;
    assert.equal(archListRes.status, 200);
    assert.match(archListRes.headers.get("server-timing") ?? "", /repairs-archive;dur=.*desc="list"/);
    const archListData = await archListRes.json();
    assert.equal(archListData.canOpenCustomers, false);
    assert.equal(archListData.items.length, 1);

    // Mechanic opens archived order details -> masked article & brand!
    const archDocReq = fetch(`${origin}/api/repairs/archive/${archiveOrderId}`, { headers: { Cookie: mechCookie } });
    const archDocJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    assert.equal(archDocJob.options.customers.view, "document");
    assert.equal(archDocJob.options.customers.requireCompleted, true);
    await completeStock(archDocJob, {
      view: "document",
      found: true,
      document: {
        documentId: archiveOrderId, documentType: "order", number: "НФ-000555", date: "2026-10-05T12:30:00",
        status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
        customerId, customerName: "ООО Вектор", contractId, contractName: "ГАЗель NEXT | А111АА163",
        mileage: 85000, vin: "X96A21R22K0001234", keySlot: 0, cashPayment: false, responsibleFio: "Механик Тест",
        contactName: "Сергей", contactPhone: "+79990001122", comment: "Плановое ТО",
        goods: [{
          lineNumber: 1, name: "Масло моторное 5W-40 | SHELL", article: "SH-5W40-4L", productId: randomUUID(),
          isTemporary: false, quantity: 1, price: 3000, unitPrice: 3000, discountPercent: 0, discountAmount: 0, total: 3000, seller: "Менеджер",
        }],
        works: [{ lineNumber: 1, name: "Замена масла", performer: "Механик Тест", quantity: 1, multiplier: 1, price: 1500, total: 1500, seller: "Менеджер" }],
        goodsTotal: 3000, worksTotal: 1500, total: 4500, paidAmount: 4500, amountDue: 0, paymentStatus: "paid",
      },
    });
    const archDocRes = await archDocReq;
    assert.equal(archDocRes.status, 200);
    const archDocData = await archDocRes.json();
    assert.equal(archDocData.hideArticles, true);
    assert.equal(archDocData.document.goods[0].article, "");
    assert.equal(archDocData.document.goods[0].name, "Масло моторное 5W-40");

    // Mechanic opens scoped history from that archived order -> server verifies ownership first, then returns signed docProof + masked articles
    const archHistReq = fetch(`${origin}/api/repairs/archive/${archiveOrderId}/history?scope=contract`, { headers: { Cookie: mechCookie } });
    const archHistOwnerJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    assert.equal(archHistOwnerJob.options.customers.view, "document");
    await completeStock(archHistOwnerJob, {
      view: "document",
      found: true,
      document: {
        documentId: archiveOrderId, documentType: "order", number: "НФ-000555", date: "2026-10-05T12:30:00",
        status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
        customerId, customerName: "ООО Вектор", contractId, contractName: "ГАЗель NEXT | А111АА163",
        mileage: 85000, vin: "X96A21R22K0001234", keySlot: 0, cashPayment: false, responsibleFio: "Механик Тест",
        contactName: "Сергей", contactPhone: "+79990001122", comment: "Плановое ТО",
        goods: [], works: [], goodsTotal: 0, worksTotal: 0, total: 0, paidAmount: 0, amountDue: 0, paymentStatus: "paid",
      },
    });
    const archHistJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    assert.equal(archHistJob.options.customers.view, "history");
    assert.equal(archHistJob.options.customers.archiveDocumentId, archiveOrderId);
    await completeStock(archHistJob, {
      view: "history", found: true, scope: "contract",
      customer: { id: customerId, name: "ООО Вектор", isLegalEntity: true, inactive: false, contactName: "Сергей", phone: "+79990001122", plate: "", vin: "" },
      contract: { id: contractId, name: "ГАЗель NEXT | А111АА163", plate: "А111АА163", vin: "X96A21R22K0001234", vehicleYear: 2021 },
      query: "", usedSynonyms: false,
      goods: [{
        date: "2026-08-01T10:00:00", name: "Фильтр воздушный | FILTRON", article: "AP123", productId: randomUUID(),
        isTemporary: false, quantity: 1, unitPrice: 900, total: 900, documentId: historyDocId, documentType: "workOrder",
        documentNumber: "НФ-000111", documentStatus: "Завершен", mileage: 75000, contractId, contractName: "ГАЗель NEXT | А111АА163", lineNumber: 1,
      }],
      works: [], goodsTotalCount: 1, worksTotalCount: 0, goodsTotalSum: 900, worksTotalSum: 0, goodsHasMore: false, worksHasMore: false,
    });
    const archHistRes = await archHistReq;
    assert.equal(archHistRes.status, 200);
    const archHistData = await archHistRes.json();
    assert.equal(archHistData.hideArticles, true);
    assert.equal(archHistData.goods[0].article, "");
    assert.equal(archHistData.goods[0].name, "Фильтр воздушный");
    assert.ok(archHistData.goods[0].docProof, "signed docProof issued for scoped document read");

    // Tampered document without valid docProof is rejected with 404 without hitting 1C
    const tampered = await fetch(`${origin}/api/repairs/archive/${archiveOrderId}/history/documents/${unrelatedDocId}?type=order&grant=invalid`, {
      headers: { Cookie: mechCookie },
    });
    assert.equal(tampered.status, 404);

    // User WITH «customers» permission AND hideArticle+hideBrand position also gets masked history & document via /api/customers/*
    const maskedCreate = await post("/api/users", {
      fio: "Скрытый Менеджер", password: "user-pass", permissions: ["customers", "repairs"], positionId,
    }, { Cookie: adminCookie });
    assert.equal(maskedCreate.status, 201);
    const maskedCookie = (await post("/api/auth/login", { fio: "Скрытый Менеджер", password: "user-pass" })).headers.get("set-cookie").split(";", 1)[0];

    const custHistReq = fetch(`${origin}/api/customers/${customerId}/history`, { headers: { Cookie: maskedCookie } });
    const custHistJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    await completeStock(custHistJob, {
      view: "history", found: true, scope: "customer",
      customer: { id: customerId, name: "ООО Вектор", isLegalEntity: true, inactive: false, contactName: "Сергей", phone: "+79990001122", plate: "", vin: "" },
      contract: null, query: "", usedSynonyms: false,
      goods: [{
        date: "2026-08-01T10:00:00", name: "Фильтр воздушный | FILTRON", article: "AP123", productId: randomUUID(),
        isTemporary: false, quantity: 1, unitPrice: 900, total: 900, documentId: historyDocId, documentType: "workOrder",
        documentNumber: "НФ-000111", documentStatus: "Завершен", mileage: 75000, contractId, contractName: "ГАЗель NEXT | А111АА163", lineNumber: 1,
      }],
      works: [], goodsTotalCount: 1, worksTotalCount: 0, goodsTotalSum: 900, worksTotalSum: 0, goodsHasMore: false, worksHasMore: false,
    });
    const custHistRes = await custHistReq;
    assert.equal(custHistRes.status, 200);
    const custHistData = await custHistRes.json();
    assert.equal(custHistData.hideArticles, true);
    assert.equal(custHistData.goods[0].article, "");
    assert.equal(custHistData.goods[0].name, "Фильтр воздушный");

    const custDocReq = fetch(`${origin}/api/customers/documents/${historyDocId}?type=order`, { headers: { Cookie: maskedCookie } });
    const custDocJob = (await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=31`, { headers: stockHeaders })).json()).request;
    await completeStock(custDocJob, {
      view: "document", found: true,
      document: {
        documentId: historyDocId, documentType: "workOrder", number: "НФ-000111", date: "2026-08-01T10:00:00",
        status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
        customerId, customerName: "ООО Вектор", contractId, contractName: "ГАЗель NEXT | А111АА163",
        mileage: 75000, vin: "", keySlot: 0, cashPayment: false, responsibleFio: "Другой мастер",
        contactName: "Сергей", contactPhone: "+79990001122", comment: "",
        goods: [{
          lineNumber: 1, name: "Фильтр воздушный | FILTRON", article: "AP123", productId: randomUUID(),
          isTemporary: false, quantity: 1, price: 900, unitPrice: 900, discountPercent: 0, discountAmount: 0, total: 900, seller: "Менеджер",
        }],
        works: [], goodsTotal: 900, worksTotal: 0, total: 900, paidAmount: 900, amountDue: 0, paymentStatus: "paid",
      },
    });
    const custDocRes = await custDocReq;
    assert.equal(custDocRes.status, 200);
    const custDocData = await custDocRes.json();
    assert.equal(custDocData.hideArticles, true);
    assert.equal(custDocData.document.goods[0].article, "");
    assert.equal(custDocData.document.goods[0].name, "Фильтр воздушный");
  } finally {
    await new Promise((done) => server.close(done));
    process.env.GARAGE_DB_PATH = previous[0];
    process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
