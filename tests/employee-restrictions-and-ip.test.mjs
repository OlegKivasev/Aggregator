import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  extractRequestClientIp,
  matchesAllowedIps,
  normalizeIpOrCidr,
  parseUserIpRestrictions,
} from "../src/backend/auth/ip-access.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { productCardFixture } from "./fixtures/product-card.mjs";

const secret = "employee-restrictions-ip-integration-secret-32b";
const json = (data, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(data),
});

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "emp-restrictions-ip-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  const dbPath = (process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite"));
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(dbPath, "Администратор", "admin-pass-12345");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (path, init) => {
      try {
        return await fetch(`${origin}${path}`, init);
      } catch (error) {
        throw new Error(`Fetch ${init?.method ?? "GET"} ${path} failed: ${error?.cause?.message || error?.message}`, { cause: error });
      }
    };
    const login = async (fio, password = "admin-pass-12345", extraHeaders = {}) => {
      const response = await request("/api/auth/login", {
        method: "POST",
        ...json({ fio, password }, extraHeaders),
      });
      assert.equal(response.status, 200);
      return { Cookie: response.headers.get("set-cookie").split(";")[0] };
    };
    const sendCard = (card) => request("/api/integration/1c/repairs", {
      method: "POST",
      ...json(card, { Authorization: `Bearer ${secret}` }),
    });
    await run({ request, login, sendCard });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
}

test("ip-access normalizes IPv4/IPv6/CIDR, matches subnets, and trusts proxy headers only from loopback", () => {
  assert.equal(normalizeIpOrCidr("192.168.1.15"), "192.168.1.15");
  assert.equal(normalizeIpOrCidr("::ffff:192.168.1.15"), "192.168.1.15");
  assert.equal(normalizeIpOrCidr("10.20.30.0/24"), "10.20.30.0/24");
  assert.equal(normalizeIpOrCidr("2001:DB8::1"), "2001:0db8:0000:0000:0000:0000:0000:0001");
  assert.equal(normalizeIpOrCidr("2001:db8:abcd::/48"), "2001:0db8:abcd:0000:0000:0000:0000:0000/48");
  assert.equal(normalizeIpOrCidr("999.1.1.1"), null);
  assert.equal(normalizeIpOrCidr("192.168.1.1/33"), null);
  assert.equal(normalizeIpOrCidr("2001:db8::1/129"), null);

  const allowed = ["10.20.30.0/24", "85.113.44.10", "2001:db8:abcd::/48"];
  assert.equal(matchesAllowedIps("10.20.30.1", allowed), true);
  assert.equal(matchesAllowedIps("::ffff:10.20.30.254", allowed), true);
  assert.equal(matchesAllowedIps("10.20.31.1", allowed), false);
  assert.equal(matchesAllowedIps("85.113.44.10", allowed), true);
  assert.equal(matchesAllowedIps("85.113.44.11", allowed), false);
  assert.equal(matchesAllowedIps("2001:db8:abcd:0012::5", allowed), true);
  assert.equal(matchesAllowedIps("2001:db8:abce::5", allowed), false);

  assert.equal(
    extractRequestClientIp({
      headers: { "x-forwarded-for": "198.51.100.1, 85.113.44.10" },
      socket: { remoteAddress: "127.0.0.1" },
    }),
    "85.113.44.10",
  );
  assert.equal(
    extractRequestClientIp({
      headers: { "x-real-ip": "178.45.100.22" },
      socket: { remoteAddress: "::ffff:127.0.0.1" },
    }),
    "178.45.100.22",
  );
  // Direct non-loopback peer cannot spoof X-Forwarded-For
  assert.equal(
    extractRequestClientIp({
      headers: { "x-forwarded-for": "85.113.44.10" },
      socket: { remoteAddress: "203.0.113.99" },
    }),
    "203.0.113.99",
  );

  assert.throws(() => parseUserIpRestrictions({ enabled: true, allowedIps: [] }, ["markup", "nomenclature", "repairs"], ["markup", "nomenclature"]));
  assert.throws(() => parseUserIpRestrictions({ enabled: true, allowedIps: ["not-an-ip"] }, ["markup", "nomenclature", "repairs"], ["markup", "nomenclature"]));
  const parsed = parseUserIpRestrictions(
    {
      enabled: true,
      allowedIps: ["10.20.30.0/24", "::ffff:10.20.30.0/24", "85.113.44.10"],
      remoteReadOnly: true,
      remotePermissions: ["markup", "nomenclature"],
    },
    ["markup", "nomenclature", "repairs"],
    ["markup", "nomenclature"],
  );
  assert.deepEqual(parsed, {
    enabled: true,
    allowedIps: ["10.20.30.0/24", "85.113.44.10"],
    remoteReadOnly: true,
    remotePermissions: ["markup", "nomenclature"],
  });
});

test("flexible IP restrictions switch store employee between full workplace mode and fail-closed home read-only mode", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const adminCookie = await login("Администратор", "admin-pass-12345", { "X-Forwarded-For": "10.20.30.10" });
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, adminCookie) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const posRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Менеджер магазина",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: {
          statuses: ["В работе", "Готов к проверке", "Готов к отправке"],
          showStatus: true,
          showAssignee: true,
          allowedStatusTargets: ["В работе", "Готов к проверке", "Готов к отправке"],
          orderRestrictions: {
            canEditOrders: true,
            canCreatePayments: true,
            canEditOrderHeader: true,
            forbidGoodsPriceEdit: true,
            allowWorkPriceEdit: true,
            allowTemporaryGoodsPriceEdit: true,
            allowManualDiscounts: true,
            forbidUnpost: true,
            forbidDeletionMark: true,
            forbidEditCreatedPayments: true,
            forbidEditCompletedOrders: true,
            lockedStatuses: ["Готов к отправке", "Готов к проверке"],
            enforce1CStatusFlow: true,
            enforceCustomerRestrictions: true,
          },
        },
        pricingSettings: {
          canUseCart: true,
          canOrder: true,
          canViewOrderHistory: true,
          canViewOrderNotifications: true,
          canUseSearchHistory: true,
          canUseGarage: true,
        },
      }, adminCookie),
    });
    assert.equal(posRes.status, 201);
    const position = (await posRes.json()).position;

    const empOneCId = randomUUID();
    const createUserRes = await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Смирнов Алексей",
        password: "store-emp-password-123",
        positionId: position.id,
        permissions: ["markup", "nomenclature", "repairs"],
        oneCUser: { id: empOneCId, name: "Смирнов А.В." },
        ipRestrictions: {
          enabled: true,
          allowedIps: ["10.20.30.0/24"],
          remoteReadOnly: true,
          remotePermissions: ["markup", "nomenclature"],
        },
      }, adminCookie),
    });
    assert.equal(createUserRes.status, 201);
    const createdUser = (await createUserRes.json()).user;
    assert.equal(createdUser.ipRestrictions.enabled, true);
    assert.deepEqual(createdUser.ipRestrictions.allowedIps, ["10.20.30.0/24"]);

    const workOrderId = randomUUID();
    assert.equal((await sendCard({
      documentId: workOrderId,
      number: "ЗН-000701",
      date: "2026-12-27T10:00:00",
      vehicleName: "Kia Rio | В123ОР163",
      status: "В работе",
      responsibleFio: "Мастер Приёмщик",
    })).status, 200);

    // Employee logs in from workplace IP 10.20.30.55
    const empCookie = await login("Смирнов Алексей", "store-emp-password-123", { "X-Forwarded-For": "10.20.30.55" });
    const workHeaders = { ...empCookie, "X-Forwarded-For": "10.20.30.55" };
    const homeHeaders = { ...empCookie, "X-Forwarded-For": "178.45.100.22" };

    // Admin directory shows currentRequestIp and employee's recentIps
    const usersDirectoryRes = await request("/api/users", {
      headers: { ...adminCookie, "X-Forwarded-For": "10.20.30.10" },
    });
    assert.equal(usersDirectoryRes.status, 200);
    const usersDirectory = await usersDirectoryRes.json();
    assert.equal(usersDirectory.currentRequestIp, "10.20.30.10");
    const listedEmp = usersDirectory.users.find((u) => u.id === createdUser.id);
    assert.ok(Array.isArray(listedEmp.recentIps) && listedEmp.recentIps.includes("10.20.30.55"));

    // 1. On workplace IP: full assigned permissions (including repairs) & mutations allowed; zero IP fields in session payload
    const workSession = await (await request("/api/auth/session", { headers: workHeaders })).json();
    assert.deepEqual(workSession.user.permissions, ["markup", "nomenclature", "repairs"]);
    assert.equal("ipRestrictions" in workSession.user, false);
    assert.equal("ipRestricted" in workSession.user, false);
    assert.equal("remoteReadOnly" in workSession.user, false);
    assert.equal("readOnly" in workSession.user, false);
    assert.equal(workSession.user.pricingSettings.canUseCart, true);
    assert.equal(workSession.user.pricingSettings.canUseGarage, true);

    const workRepairsRes = await request("/api/repairs", { headers: workHeaders });
    assert.equal(workRepairsRes.status, 200);
    const workRepairs = await workRepairsRes.json();
    assert.equal(workRepairs.repairs.length, 1);
    assert.equal(workRepairs.canEditPermanent, true);
    assert.equal(workRepairs.orderPermissions.canEditOrders, true);

    const workPing = await (await request("/api/auth/ping", { method: "POST", headers: workHeaders })).json();
    assert.equal(workPing.ok, true);

    const workVehicleRes = await request("/api/garage/vehicles", {
      method: "POST",
      ...json({ name: "Рабочий авто" }, workHeaders),
    });
    assert.equal(workVehicleRes.status, 201);

    // 2. On home PC IP: repairs stripped, remoteReadOnly active, accessFingerprint changes
    const homePing = await (await request("/api/auth/ping", { method: "POST", headers: homeHeaders })).json();
    assert.equal(homePing.ok, true);
    assert.notEqual(homePing.accessFingerprint, workPing.accessFingerprint);

    const homeSession = await (await request("/api/auth/session", { headers: homeHeaders })).json();
    assert.deepEqual(homeSession.user.permissions, ["markup", "nomenclature"]);
    assert.equal("ipRestrictions" in homeSession.user, false);
    assert.equal("ipRestricted" in homeSession.user, false);
    assert.equal("remoteReadOnly" in homeSession.user, false);
    assert.equal(homeSession.user.readOnly, true);
    assert.equal(homeSession.user.pricingSettings.canUseCart, true);
    assert.equal(homeSession.user.pricingSettings.canOrder, true);
    assert.equal(homeSession.user.pricingSettings.canUseGarage, true);
    assert.equal(homeSession.user.pricingSettings.canViewOrderHistory, true);
    assert.equal(homeSession.user.pricingSettings.canViewOrderNotifications, true);
    assert.equal(homeSession.user.pricingSettings.canUseSearchHistory, true);

    // Work orders & documents completely blocked (403) from home IP
    assert.equal((await request("/api/repairs", { headers: homeHeaders })).status, 403);
    assert.equal((await request("/api/repairs/open-orders", { headers: homeHeaders })).status, 403);
    assert.equal((await request("/api/repairs/documents", {
      method: "POST",
      ...json({ operation: "lookup", field: "partyId", query: "Иванов" }, homeHeaders),
    })).status, 403);

    // Read-only pricing & nomenclature POST lookups ARE allowed through the remote-read-only guard from home IP
    await request("/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=0", { headers: workerHeaders });
    const localStockPending = request("/api/search/local-stock", {
      method: "POST",
      ...json({ items: [{ brand: "MANN", article: "W9142" }] }, homeHeaders),
    });
    localStockPending.catch(() => {});
    const localStockJobRes = await request("/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=2", { headers: workerHeaders });
    const localStockJob = (await localStockJobRes.json()).request;
    await request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: localStockJob.id,
        leaseId: localStockJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        pricingStock: [{ index: 0, kind: "original", quantity: 3 }],
      }, workerHeaders),
    });
    const localStockRes = await localStockPending;
    assert.equal(localStockRes.status, 200);

    // Product card from home IP projects canEditProduct: false & canEditReplacements: false
    const productId = randomUUID();
    const cardPending = request(`/api/nomenclature/products/${productId}`, { headers: homeHeaders });
    cardPending.catch(() => {});
    const claimRes = await request("/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=2", { headers: workerHeaders });
    const claimJob = (await claimRes.json()).request;
    const stockCardRes = await request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: claimJob.id,
        leaseId: claimJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productCard: {
          id: productId,
          view: claimJob.options?.productCard?.view ?? "card",
          data: productCardFixture(
            { name: "Фильтр масляный W914/2", article: "W914/2" },
            {
              canEditProduct: true,
              canEditReplacements: true,
              stockDetails: { original: 3, replacements: [] },
            },
          ),
        },
      }, workerHeaders),
    });
    assert.equal(stockCardRes.status, 200, `stockCardRes failed: ${await stockCardRes.clone().text()}`);
    const homeCardRes = await cardPending;
    assert.equal(homeCardRes.status, 200);
    const homeCardBody = await homeCardRes.json();
    assert.equal(homeCardBody.canEditProduct, false);
    assert.equal(homeCardBody.canEditReplacements, false);

    // Pricing ("Проценка") features — cart, tabs, order history checks, cancellations, garage — work in full per position settings without IP restriction
    assert.equal((await request("/api/cart", { headers: homeHeaders })).status, 200);
    const homeTabsGet = await request("/api/cart/tabs", { headers: homeHeaders });
    assert.equal(homeTabsGet.status, 200);
    const homeTabsState = await homeTabsGet.json();
    assert.equal((await request("/api/cart/tabs", {
      method: "PUT",
      ...json({ revision: homeTabsState.revision, tabs: [] }, homeHeaders),
    })).status, 200);
    assert.equal((await request("/api/order-cancellations", { headers: homeHeaders })).status, 200);
    assert.equal((await request("/api/order-cancellations/seen", {
      method: "POST",
      ...json({ notices: [{ id: randomUUID(), revision: 1 }] }, homeHeaders),
    })).status, 200);
    assert.equal((await request("/api/order-history/imported-orders/check", {
      method: "POST",
      ...json({ orders: [] }, homeHeaders),
    })).status, 200);
    const homeVehicleRes = await request("/api/garage/vehicles", {
      method: "POST",
      ...json({ name: "Домашний подбор авто" }, homeHeaders),
    });
    assert.equal(homeVehicleRes.status, 201);

    // 1C catalog mutation endpoints from home IP still fail closed with neutral 403 forbidden (never mentioning IP or home access)
    for (const [path, method, payload] of [
      ["/api/nomenclature/products", "POST", { name: "Новый товар" }],
      [`/api/nomenclature/products/${productId}`, "PATCH", { name: "Переименование" }],
    ]) {
      const res = await request(path, { method, ...json(payload, homeHeaders) });
      assert.equal(res.status, 403, `Expected 403 on ${method} ${path} from home IP`);
      const errBody = await res.json();
      assert.equal(errBody.code, "forbidden");
      assert.doesNotMatch(errBody.message, /IP|домашн|внешн|рабоч/i);
    }

    // If the position disables supplier ordering (canOrder: false), /api/cart/order is 403 on both workplace and home IP
    const posPatchRes = await request("/api/users/positions", {
      method: "PATCH",
      ...json({
        id: position.id,
        name: position.name,
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        canAddOrderDrafts: false,
        repairSettings: position.repairSettings,
        pricingSettings: {
          ...position.pricingSettings,
          canUseCart: true,
          canOrder: false,
        },
      }, adminCookie),
    });
    assert.equal(posPatchRes.status, 200);
    assert.equal((await request("/api/cart/order", {
      method: "POST",
      ...json({ revision: 0, supplier: "rossko", itemIds: [], details: {} }, homeHeaders),
    })).status, 403);
  });
});

test("store employee orderRestrictions enforce locked statuses, completed orders, price/discount/header/unpost/delete/payment rules and forward employeeRestrictions to 1C", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const adminCookie = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, adminCookie) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const claimStock = async (version = 46, waitSeconds = 2) => {
      const res = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, {
        headers: workerHeaders,
      });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const completeStock = async (job, orderEdit) => {
      const res = await request("/api/integration/1c/nomenclature/stock-results", {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, orderEdit }, workerHeaders),
      });
      assert.equal(res.status, 200, `completeStock failed: ${await res.clone().text()}`);
    };

    const posRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Продавец-консультант (1С)",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: {
          statuses: ["В работе", "Готов к проверке", "Готов к отправке"],
          showStatus: true,
          showAssignee: true,
          allowedStatusTargets: ["В работе", "Готов к проверке", "Готов к отправке"],
          orderRestrictions: {
            canEditOrders: true,
            canCreatePayments: true,
            canEditOrderHeader: true,
            forbidGoodsPriceEdit: true,
            allowWorkPriceEdit: true,
            allowTemporaryGoodsPriceEdit: true,
            allowManualDiscounts: true,
            forbidUnpost: true,
            forbidDeletionMark: true,
            forbidEditCreatedPayments: true,
            forbidEditCompletedOrders: true,
            lockedStatuses: ["Готов к отправке", "Готов к проверке"],
            enforce1CStatusFlow: true,
            enforceCustomerRestrictions: true,
          },
        },
      }, adminCookie),
    });
    assert.equal(posRes.status, 201);
    const pos = (await posRes.json()).position;
    assert.equal(pos.repairSettings.orderRestrictions.canEditOrders, true);
    assert.deepEqual(pos.repairSettings.orderRestrictions.lockedStatuses, ["Готов к отправке", "Готов к проверке"]);

    const empOneCId = randomUUID();
    const userRes = await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Козлов Дмитрий",
        password: "emp-order-password-123",
        positionId: pos.id,
        permissions: ["repairs", "nomenclature"],
        oneCUser: { id: empOneCId, name: "Козлов Д.С." },
      }, adminCookie),
    });
    assert.equal(userRes.status, 201);
    const empCookie = await login("Козлов Дмитрий", "emp-order-password-123");

    const activeDocId = randomUUID();
    const lockedDocId = randomUUID();
    const completedDocId = randomUUID();
    assert.equal((await sendCard({
      documentId: activeDocId,
      number: "ЗН-000801",
      date: "2026-12-27T11:00:00",
      vehicleName: "Hyundai Solaris | А111АА163",
      status: "В работе",
      responsibleFio: "Козлов Дмитрий",
    })).status, 200);
    assert.equal((await sendCard({
      documentId: lockedDocId,
      number: "ЗН-000802",
      date: "2026-12-27T11:15:00",
      counterpartyName: "ООО ТрансЛогистик",
      vehicleName: "Договор № 12",
      status: "Готов к проверке",
      responsibleFio: "Козлов Дмитрий",
    })).status, 200);

    await claimStock(46, 0);

    const emptyDetails = {
      customer: "Клиент Тест",
      contract: "Основной договор",
      mileage: 55000,
      vin: "Z94CT41DAFR123456",
      keySlot: 3,
      isLegalEntity: false,
      cashPayment: true,
      vat: false,
      vatIncluded: true,
      vatRate: 20,
      total: 0,
      cashTotal: 0,
      discountAmount: 0,
      discountPercent: 0,
      goods: [],
      work: [],
    };

    // 1. Active order ("В работе") is editable and forwards employeeRestrictions on apply
    const getActivePending = request(`/api/repairs/open-orders/${activeDocId}`, { headers: empCookie });
    getActivePending.catch(() => {});
    const getActiveJob = await claimStock(46, 2);
    await completeStock(getActiveJob, {
      view: "getOrder",
      found: true,
      documentType: "workOrder",
      card: {
        documentId: activeDocId,
        number: "ЗН-000801",
        date: "2026-12-27T11:00:00",
        vehicleName: "Hyundai Solaris | А111АА163",
        status: "В работе",
        responsibleFio: "Козлов Дмитрий",
      },
      details: emptyDetails,
      drafts: [],
    });
    const activeBody = await (await getActivePending).json();
    assert.equal(activeBody.canEditPermanent, true);
    assert.equal(activeBody.canEditHeader, true);
    assert.equal(activeBody.orderPermissions.forbidGoodsPriceEdit, true);
    assert.equal(activeBody.orderPermissions.isFullAdmin, false);
    assert.equal(activeBody.orderEditLockReason, undefined);

    // 2. Admin-only header fields are rejected with 403 for store employee
    for (const forbiddenHeader of [
      { number: "ЗН-999999" },
      { date: "2026-12-27T12:00:00" },
      { organizationId: randomUUID() },
      { finishedAt: "2026-12-27T15:00:00" },
      { paidAt: "2026-12-27T15:00:00" },
      { vat: true },
      { certificates: [{ id: randomUUID(), amount: 500 }] },
    ]) {
      const res = await request(`/api/repairs/${activeDocId}/apply`, {
        method: "POST",
        ...json({ header: forbiddenHeader }, empCookie),
      });
      assert.equal(res.status, 403, `Expected 403 for forbidden header ${JSON.stringify(forbiddenHeader)}`);
    }

    // Custom priceTypeId on /resolve-prices is blocked (403) when forbidGoodsPriceEdit is true
    const customPriceTypeRes = await request(`/api/repairs/${activeDocId}/resolve-prices`, {
      method: "POST",
      ...json({ productIds: [randomUUID()], priceTypeId: randomUUID() }, empCookie),
    });
    assert.equal(customPriceTypeRes.status, 403);

    // Operational header + items apply succeeds and sends employeeRestrictions to 1C
    const prodId = randomUUID();
    const applyPending = request(`/api/repairs/${activeDocId}/apply`, {
      method: "POST",
      ...json({
        header: { mileage: 56200, comment: "Замена масла" },
        addItems: [{ itemType: "goods", productId: prodId, quantity: 1, price: 900, discountPercent: 10 }],
      }, empCookie),
    });
    applyPending.catch(() => {});
    const applyJob = await claimStock(46, 2);
    assert.equal(applyJob.options.orderEdit.action, "applyAdminChanges");
    assert.deepEqual(applyJob.options.orderEdit.employeeRestrictions, {
      isAdmin: false,
      forbidGoodsPriceEdit: true,
      allowWorkPriceEdit: true,
      allowTemporaryGoodsPriceEdit: true,
      allowManualDiscounts: true,
      forbidUnpost: true,
      forbidDeletionMark: true,
      forbidEditCreatedPayments: true,
      forbidEditCompletedOrders: true,
      lockedStatuses: ["Готов к отправке", "Готов к проверке"],
      enforce1CStatusFlow: true,
      enforceCustomerRestrictions: true,
    });
    await completeStock(applyJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: activeDocId,
      posted: true,
      addedCount: 1,
      updatedCount: 0,
      deletedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      details: emptyDetails,
      drafts: [],
      draftsCount: 0,
      missingDraftsCount: 0,
    });
    assert.equal((await applyPending).status, 200);

    // 3. Locked status ("Готов к проверке") opens read-only with orderEditLockReason and blocks apply (403)
    const getLockedPending = request(`/api/repairs/open-orders/${lockedDocId}`, { headers: empCookie });
    getLockedPending.catch(() => {});
    const getLockedJob = await claimStock(46, 2);
    await completeStock(getLockedJob, {
      view: "getOrder",
      found: true,
      documentType: "workOrder",
      card: {
        documentId: lockedDocId,
        number: "ЗН-000802",
        date: "2026-12-27T11:15:00",
        counterpartyName: "ООО ТрансЛогистик",
        vehicleName: "Договор № 12",
        status: "Готов к проверке",
        responsibleFio: "Козлов Дмитрий",
      },
      details: { ...emptyDetails, isLegalEntity: true },
      drafts: [],
    });
    const lockedBody = await (await getLockedPending).json();
    assert.equal(lockedBody.canEditPermanent, false);
    assert.equal(lockedBody.canEditHeader, false);
    assert.match(lockedBody.orderEditLockReason, /Готов к проверке/);

    const applyOnLockedRes = await request(`/api/repairs/${lockedDocId}/apply`, {
      method: "POST",
      ...json({ addItems: [{ itemType: "goods", productId: prodId, quantity: 1, price: 900 }] }, empCookie),
    });
    assert.equal(applyOnLockedRes.status, 403);

    // 4. Completed order ("Завершен успешно") opens read-only and blocks apply & archive status revert
    const getCompletedPending = request(`/api/repairs/open-orders/${completedDocId}`, { headers: empCookie });
    getCompletedPending.catch(() => {});
    const getCompletedJob = await claimStock(46, 2);
    await completeStock(getCompletedJob, {
      view: "getOrder",
      found: true,
      documentType: "workOrder",
      card: {
        documentId: completedDocId,
        number: "ЗН-000803",
        date: "2026-12-26T16:00:00",
        vehicleName: "Toyota Camry | С777СС163",
        status: "Завершен успешно",
        responsibleFio: "Козлов Дмитрий",
      },
      details: emptyDetails,
      drafts: [],
    });
    const completedBody = await (await getCompletedPending).json();
    assert.equal(completedBody.canEditPermanent, false);
    assert.equal(completedBody.canChangeStatus, false);
    assert.match(completedBody.orderEditLockReason, /заверш/i);

    const revertArchiveStateRes = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "setState",
        documentId: completedDocId,
        workOrder: true,
        archive: true,
        stateId: randomUUID(),
        version: "v1",
      }, empCookie),
    });
    assert.equal(revertArchiveStateRes.status, 403);

    // 5. Unpost, deletion mark, and editing already-created payment documents are blocked (403)
    const unpostRes = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "relatedAction",
        command: "unpost",
        targets: [{ id: activeDocId, kind: "workOrder" }],
      }, empCookie),
    });
    assert.equal(unpostRes.status, 403);

    const delMarkRes = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "relatedAction",
        command: "toggleDeletionMark",
        targets: [{ id: activeDocId, kind: "workOrder" }],
      }, empCookie),
    });
    assert.equal(delMarkRes.status, 403);

    const existingPayId = randomUUID();
    const editExistingPayRes = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "paymentSave",
        kind: "cashReceipt",
        documentId: existingPayId,
        version: "v1",
        post: true,
        date: "2026-12-27T12:00:00",
        accountId: randomUUID(),
        partyId: randomUUID(),
        organizationId: randomUUID(),
        sum: 1500,
        rows: [{ sum: 1500, advance: false }],
      }, empCookie),
    });
    assert.equal(editExistingPayRes.status, 403);

    // Opening existing payment via paymentPrepare forces editable: false
    const prepExistingPending = request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "paymentPrepare",
        kind: "cashReceipt",
        documentId: existingPayId,
      }, empCookie),
    });
    prepExistingPending.catch(() => {});
    const prepExistingJob = await claimStock(46, 2);
    assert.equal(prepExistingJob.options.orderEdit.employeeRestrictions.forbidEditCreatedPayments, true);
    await completeStock(prepExistingJob, {
      view: "documents",
      operation: "paymentPrepare",
      documentId: existingPayId,
      version: "v1",
      paymentDoc: {
        kind: "cashReceipt",
        number: "ПКО-00012",
        date: "2026-12-27T12:00:00",
        posted: true,
        deletionMark: false,
        editable: true,
        organizationId: randomUUID(),
        organization: "Автосервис",
        accountId: randomUUID(),
        account: "Основная касса",
        accountBalance: 10000,
        partyId: randomUUID(),
        party: "Клиент Тест",
        operationType: "ОтПокупателя",
        cashFlowItemId: "",
        cashFlowItem: "",
        sum: 1500,
        comment: "",
        incomingNumber: "",
        incomingDate: "",
        paymentPurpose: "",
        baseDocumentId: activeDocId,
        rows: [{ line: 1, method: "вручную", sum: 1500, advance: false, contractId: "", contract: "", orderId: activeDocId, orderTitle: "ЗН-000801", documentTitle: "", invoiceTitle: "", cashFlowItemId: "", cashFlowItem: "" }],
      },
    });
    const prepExistingBody = await (await prepExistingPending).json();
    assert.equal(prepExistingBody.paymentDoc.editable, false);

    // 6. Disabling temporary goods, work price edit, and manual discounts enforces 403 on each
    const tightenPosRes = await request("/api/users/positions", {
      method: "PATCH",
      ...json({
        id: pos.id,
        name: "Продавец-консультант (строгий)",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: {
          ...pos.repairSettings,
          orderRestrictions: {
            ...pos.repairSettings.orderRestrictions,
            allowWorkPriceEdit: false,
            allowTemporaryGoodsPriceEdit: false,
            allowManualDiscounts: false,
          },
        },
      }, adminCookie),
    });
    assert.equal(tightenPosRes.status, 200);

    assert.equal((await request("/api/repairs/works", {
      method: "POST",
      ...json({ name: "Шиномонтаж R16", price: 1200 }, empCookie),
    })).status, 403);

    assert.equal((await request(`/api/repairs/${activeDocId}/apply`, {
      method: "POST",
      ...json({
        addItems: [{ itemType: "goods", temporaryName: "Временная гайка", quantity: 1, price: 150 }],
      }, empCookie),
    })).status, 403);

    assert.equal((await request(`/api/repairs/${activeDocId}/apply`, {
      method: "POST",
      ...json({
        addItems: [{ itemType: "goods", productId: prodId, quantity: 1, price: 900, discountPercent: 5 }],
      }, empCookie),
    })).status, 403);

    assert.equal((await request(`/api/repairs/${activeDocId}/apply`, {
      method: "POST",
      ...json({
        updateItems: [{ itemType: "work", lineNumber: 1, price: 2500 }],
      }, empCookie),
    })).status, 403);
  });
});
