import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { DocumentLockManager } from "../src/backend/documents/document-lock-manager.ts";
import { readProtectedJsonStateFile, writeProtectedJsonStateFileAtomic } from "../src/backend/session/encrypted-state-file.ts";

const integrationSecret = "security-hardening-test-secret-0123456789";

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "agg-security-hardening-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const prevSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [],
      getApplicabilityApiKeyState: () => ({ configured: false, persistent: false, maskedKey: null }),
      saveApplicabilityApiKey: () => ({ configured: true, persistent: false, maskedKey: "…12345" }),
      deleteApplicabilityApiKey: () => ({ configured: false, persistent: false, maskedKey: null }),
      getApplicabilityProxyState: () => ({
        persistent: false,
        activeRouteId: null,
        directLimited: false,
        lastSwitchReason: null,
        usage: { requestCount: 0, dataResponseCount: 0, emptyResponseCount: 0, failedRequestCount: 0 },
        directUsage: { requestCount: 0, dataResponseCount: 0, emptyResponseCount: 0, failedRequestCount: 0, windowStartedAt: null, resetAt: null, secondsUntilReset: null },
        proxies: [],
      }),
      addApplicabilityProxy: () => ({
        persistent: false,
        activeRouteId: null,
        directLimited: false,
        lastSwitchReason: null,
        usage: { requestCount: 0, dataResponseCount: 0, emptyResponseCount: 0, failedRequestCount: 0 },
        directUsage: { requestCount: 0, dataResponseCount: 0, emptyResponseCount: 0, failedRequestCount: 0, windowStartedAt: null, resetAt: null, secondsUntilReset: null },
        proxies: [],
      }),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ baseUrl, auth, dir });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = prevDb;
    if (prevSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = prevSecret;
    await rm(dir, { recursive: true, force: true });
  }
}

async function login(baseUrl, fio, password, extraHeaders = {}) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify({ fio, password }),
  });
  return res;
}

test("login rate-limits brute force per account and revokes sessions on password change", async () => {
  await withServer(async ({ baseUrl }) => {
    const adminLogin = await login(baseUrl, "Администратор", "admin-pass-123");
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get("set-cookie").split(";", 1)[0];

    const created = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Тест Сотрудник", password: "old-password-1", permissions: ["markup"] }),
    });
    assert.equal(created.status, 201);
    const { user } = await created.json();

    // Active session before password rotation
    const empLogin = await login(baseUrl, "Тест Сотрудник", "old-password-1", { "X-Forwarded-For": "198.51.100.10" });
    assert.equal(empLogin.status, 200);
    const empCookie = empLogin.headers.get("set-cookie").split(";", 1)[0];
    assert.equal((await fetch(`${baseUrl}/api/suppliers/sessions`, { headers: { Cookie: empCookie } })).status, 200);

    // Admin rotates employee password -> old session must be revoked immediately
    const rotated = await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: user.id, fio: user.fio, password: "new-password-2", permissions: ["markup"] }),
    });
    assert.equal(rotated.status, 200);
    assert.equal((await fetch(`${baseUrl}/api/suppliers/sessions`, { headers: { Cookie: empCookie } })).status, 401);

    // 5 failed logins trigger 429 with Retry-After on the 6th attempt
    for (let i = 0; i < 5; i += 1) {
      const fail = await login(baseUrl, "Тест Сотрудник", "wrong-pass", { "X-Forwarded-For": "198.51.100.20" });
      assert.equal(fail.status, 401);
    }
    const blocked = await login(baseUrl, "Тест Сотрудник", "new-password-2", { "X-Forwarded-For": "198.51.100.20" });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);

    // Different client IP is not blocked for the same account
    const okOtherIp = await login(baseUrl, "Тест Сотрудник", "new-password-2", { "X-Forwarded-For": "198.51.100.21" });
    assert.equal(okOtherIp.status, 200);
  });
});

test("RBAC restricts real orders, global UI preferences, applicability admin config, and document locks", async () => {
  await withServer(async ({ baseUrl }) => {
    const adminCookie = (await login(baseUrl, "Администратор", "admin-pass-123")).headers.get("set-cookie").split(";", 1)[0];

    const createUser = async (fio, permissions) => {
      const r = await fetch(`${baseUrl}/api/users`, {
        method: "POST",
        headers: { Cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ fio, password: "user-pass-123", permissions }),
      });
      assert.equal(r.status, 201);
      return (await login(baseUrl, fio, "user-pass-123")).headers.get("set-cookie").split(";", 1)[0];
    };

    const markupCookie = await createUser("Сотрудник Проценка", ["markup"]);
    const appCookie = await createUser("Сотрудник Применимость", ["applicability"]);

    // Markup employee can READ global rules, but CANNOT mutate them or place real supplier orders
    assert.equal((await fetch(`${baseUrl}/api/ui-preferences/markup`, { headers: { Cookie: markupCookie } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/ui-preferences/markup`, {
      method: "PUT", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "fixed", percent: 0, tiers: [], fallbackPercent: 0 }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/ui-preferences/supplier-priorities`, {
      method: "PUT", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ order: [] }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/ui-preferences/product-warnings`, {
      method: "PUT", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ rules: [] }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/cart/order`, {
      method: "POST", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ revision: 1, supplier: "rossko", itemIds: [], details: {} }),
    })).status, 403);

    // Applicability employee can READ api-key state, but CANNOT modify API key or proxies
    assert.equal((await fetch(`${baseUrl}/api/applicability/api-key`, { headers: { Cookie: appCookie } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/applicability/api-key`, {
      method: "PUT", headers: { Cookie: appCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: "stolen-key" }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/applicability/proxies`, {
      method: "POST", headers: { Cookie: appCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ protocol: "https", host: "8.8.8.8", port: 8443, login: "", password: "" }),
    })).status, 403);

    // Markup-only employee CANNOT acquire document locks on inventory or supplierOrder
    const docId = randomUUID();
    assert.equal((await fetch(`${baseUrl}/api/document-locks/acquire`, {
      method: "POST", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "inventory", documentId: docId, tabId: "tab-markup-1" }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/document-locks/acquire`, {
      method: "POST", headers: { Cookie: markupCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-markup-1" }),
    })).status, 403);

    // Cross-user release is blocked even if tabId matches
    const adminLock = await fetch(`${baseUrl}/api/document-locks/acquire`, {
      method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "workOrder", documentId: docId, tabId: "tab-shared-id" }),
    });
    assert.equal(adminLock.status, 200);
    const repairCookie = await createUser("Механик Блок", ["repairs"]);
    const stolenRelease = await fetch(`${baseUrl}/api/document-locks/release`, {
      method: "POST", headers: { Cookie: repairCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "workOrder", documentId: docId, tabId: "tab-shared-id" }),
    });
    assert.equal(stolenRelease.status, 200);
    assert.equal((await stolenRelease.json()).released, false);
  });
});

test("CSRF guard rejects cross-site mutations and security headers include CSP and Permissions-Policy", async () => {
  await withServer(async ({ baseUrl }) => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    assert.match(page.headers.get("permissions-policy") ?? "", /camera=\(self\)/);
    assert.equal(page.headers.get("x-frame-options"), "DENY");

    const adminCookie = (await login(baseUrl, "Администратор", "admin-pass-123")).headers.get("set-cookie").split(";", 1)[0];

    // Cross-site Sec-Fetch-Site rejected
    const csrf1 = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Sec-Fetch-Site": "cross-site" },
    });
    assert.equal(csrf1.status, 403);

    // Mismatched Origin rejected
    const csrf2 = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: adminCookie, Origin: "https://evil.example" },
    });
    assert.equal(csrf2.status, 403);

    // Form-encoded POST rejected
    const csrf3 = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: "fio=Attacker&password=123",
    });
    assert.equal(csrf3.status, 403);
  });
});

test("restricted mechanic only sees own open-orders and archive items and cannot open other mechanics' orders", async () => {
  await withServer(async ({ baseUrl }) => {
    const adminCookie = (await login(baseUrl, "Администратор", "admin-pass-123")).headers.get("set-cookie").split(";", 1)[0];
    const post = (path, data, headers = {}) => fetch(`${baseUrl}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
    });

    const posRes = await post("/api/users/positions", { name: "Механик-свои", hideArticle: true, hideBrand: true, allOpenRepairs: false }, { Cookie: adminCookie });
    assert.equal(posRes.status, 201);
    const positionId = (await posRes.json()).position.id;

    assert.equal((await post("/api/users", { fio: "Смирнов Иван", password: "user-pass-123", permissions: ["repairs"], positionId }, { Cookie: adminCookie })).status, 201);
    const mechCookie = (await login(baseUrl, "Смирнов Иван", "user-pass-123")).headers.get("set-cookie").split(";", 1)[0];

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const stockHeaders = { Authorization: `Bearer ${token}` };
    await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=41`, { headers: stockHeaders });

    const ownOrderId = randomUUID();
    const foreignOrderId = randomUUID();
    const customerId = randomUUID();

    // 1. Archive list filters out foreign mechanic's order
    const archListReq = fetch(`${baseUrl}/api/repairs/archive?docType=all`, { headers: { Cookie: mechCookie } });
    const archJob = (await (await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=41`, { headers: stockHeaders })).json()).request;
    await post("/api/integration/1c/nomenclature/stock-results", {
      requestId: archJob.id, leaseId: archJob.leaseId, status: "completed", products: [], hasMore: false,
      customers: {
        view: "archiveOrders",
        items: [
          {
            documentId: ownOrderId, documentType: "order", number: "НФ-1", date: "2026-10-01T10:00:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: false,
            customerId, customerName: "Свой клиент", contractId: "", contractName: "", vehicleName: "",
            responsibleFio: "Смирнов Иван", contactName: "", contactPhone: "", mileage: 0,
            total: 1000, paidAmount: 1000, amountDue: 0, paymentStatus: "paid", goodsCount: 0, worksCount: 1,
          },
          {
            documentId: foreignOrderId, documentType: "order", number: "НФ-2", date: "2026-10-02T10:00:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: false,
            customerId, customerName: "Чужой клиент", contractId: "", contractName: "", vehicleName: "",
            responsibleFio: "Другой Мастер", contactName: "", contactPhone: "", mileage: 0,
            total: 5000, paidAmount: 5000, amountDue: 0, paymentStatus: "paid", goodsCount: 0, worksCount: 1,
          },
        ],
        hasMore: false, offset: 0, limit: 50, totalCount: 2,
      },
    }, stockHeaders);
    const archListRes = await archListReq;
    assert.equal(archListRes.status, 200);
    const archData = await archListRes.json();
    assert.deepEqual(archData.items.map((item) => item.documentId), [ownOrderId]);
    assert.equal(archData.totalCount, 1);

    // 2. Direct archive document access for foreign order -> 403
    const foreignDocReq = fetch(`${baseUrl}/api/repairs/archive/${foreignOrderId}`, { headers: { Cookie: mechCookie } });
    const foreignDocJob = (await (await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=41`, { headers: stockHeaders })).json()).request;
    await post("/api/integration/1c/nomenclature/stock-results", {
      requestId: foreignDocJob.id, leaseId: foreignDocJob.leaseId, status: "completed", products: [], hasMore: false,
      customers: {
        view: "document", found: true,
        document: {
          documentId: foreignOrderId, documentType: "order", number: "НФ-2", date: "2026-10-02T10:00:00",
          status: "Завершен", cancelled: false, unposted: false, isLegalEntity: false,
          customerId, customerName: "Чужой клиент", contractId: "", contractName: "",
          mileage: 0, vin: "", keySlot: 0, cashPayment: true, responsibleFio: "Другой Мастер",
          contactName: "", contactPhone: "", comment: "", goods: [], works: [],
          goodsTotal: 0, worksTotal: 5000, total: 5000, paidAmount: 5000, amountDue: 0, paymentStatus: "paid",
        },
      },
    }, stockHeaders);
    assert.equal((await foreignDocReq).status, 403);
  });
});

test("DocumentLockManager enforces per-user lock cap for browser users", () => {
  const manager = new DocumentLockManager({ ttlMs: 30_000 });
  for (let i = 0; i < 50; i += 1) {
    const res = manager.acquire({ documentType: "workOrder", documentId: `doc-${i}`, tabId: `tab-${i}`, userId: "u-flood", userName: "Flood" });
    assert.equal(res.owned, true);
  }
  const over = manager.acquire({ documentType: "workOrder", documentId: "doc-51", tabId: "tab-51", userId: "u-flood", userName: "Flood" });
  assert.equal(over.owned, false);
});

test("protected JSON state files encrypt with AES-256-GCM and stay backward-compatible with legacy plaintext", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agg-enc-state-"));
  const filePath = join(dir, "tokens.json");
  const key = randomBytes(32);
  const wrongKey = randomBytes(32);
  const aad = "autoservice-aggregator:test:v1";
  try {
    writeProtectedJsonStateFileAtomic(filePath, { accessToken: "secret-jwt-123", refreshToken: "refresh-456" }, key, aad);
    const rawText = await readFile(filePath, "utf8");
    assert.equal(rawText.includes("secret-jwt-123"), false);
    assert.deepEqual(readProtectedJsonStateFile(filePath, key, aad), { accessToken: "secret-jwt-123", refreshToken: "refresh-456" });
    assert.equal(readProtectedJsonStateFile(filePath, wrongKey, aad), null);
    assert.equal(readProtectedJsonStateFile(filePath, null, aad), null);

    // Legacy plaintext file remains readable
    await writeFile(filePath, JSON.stringify({ accessToken: "legacy-token", refreshToken: "legacy-refresh" }), "utf8");
    assert.deepEqual(readProtectedJsonStateFile(filePath, key, aad), { accessToken: "legacy-token", refreshToken: "legacy-refresh" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
