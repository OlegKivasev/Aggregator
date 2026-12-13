import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DocumentLockManager } from "../src/backend/documents/document-lock-manager.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

test("DocumentLockManager handles acquire, conflict (other user & same user second tab), renew, release, and TTL expiry", () => {
  let fakeNow = 1_700_000_000_000;
  const manager = new DocumentLockManager({ ttlMs: 30_000, now: () => fakeNow });
  const docId = randomUUID();

  // First user acquires lock
  const r1 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-1",
    userId: "u-alice",
    userName: "Алиса Иванова",
  });
  assert.equal(r1.owned, true);
  assert.equal(r1.lock.userName, "Алиса Иванова");
  assert.equal(r1.lock.sameUser, true);

  // Second user tries to open same document -> blocked
  const r2 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-bob-1",
    userId: "u-bob",
    userName: "Боб Петров",
  });
  assert.equal(r2.owned, false);
  assert.equal(r2.lock.userName, "Алиса Иванова");
  assert.equal(r2.lock.sameUser, false);

  // Same user in a second tab -> ALSO blocked (sameUser: true)
  const r3 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-2",
    userId: "u-alice",
    userName: "Алиса Иванова",
  });
  assert.equal(r3.owned, false);
  assert.equal(r3.lock.sameUser, true);

  // Non-owner cannot release
  assert.equal(manager.release({ documentType: "receipt", documentId: docId, tabId: "tab-bob-1" }), false);

  // Owner renews after 20s -> lock stays alive at 40s
  fakeNow += 20_000;
  const renew = manager.renew({ documentType: "receipt", documentId: docId, tabId: "tab-alice-1", userId: "u-alice" });
  assert.equal(renew.owned, true);
  fakeNow += 20_000;
  assert.equal(manager.status({ documentType: "receipt", documentId: docId, tabId: "tab-bob-1", userId: "u-bob" }).locked, true);

  // Owner releases -> Bob can immediately acquire
  assert.equal(manager.release({ documentType: "receipt", documentId: docId, tabId: "tab-alice-1" }), true);
  const r4 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-bob-1",
    userId: "u-bob",
    userName: "Боб Петров",
  });
  assert.equal(r4.owned, true);
  assert.equal(r4.lock.userName, "Боб Петров");

  // TTL auto-expiry after 31s -> Alice can acquire even if Bob crashed without releasing
  fakeNow += 31_000;
  const r5 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-2",
    userId: "u-alice",
    userName: "Алиса Иванова",
  });
  assert.equal(r5.owned, true);
  assert.equal(r5.lock.userName, "Алиса Иванова");
});

test("HTTP /api/document-locks requires auth, allows non-markup users, blocks concurrent editor, and releases cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agg-doc-locks-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  let auth;
  let server;
  try {
    auth = new UserAuthService(join(dir, "auth.sqlite"), "Администратор", "admin-pass-123");
    const purchasingUser = auth.createUser({
      fio: "Киреев Андрей",
      password: "user-pass-123",
      permissions: ["purchasing"],
    });
    assert.ok(purchasingUser.id);

    const app = {
      listSupplierSessions: () => [],
      validateSupplierSessions: async () => [],
      search: async () => [],
      streamSearch: async () => [],
      getSearchHistory: () => [],
      deleteSearchHistory: () => false,
      getMarkupSettings: () => ({ rules: [] }),
      updateMarkupSettings: () => ({ rules: [] }),
      getSupplierPriorities: () => ({ order: [] }),
      updateSupplierPriorities: () => ({ order: [] }),
      getRosskoOrderSettings: () => ({ deliveryType: "000000001" }),
      updateRosskoOrderSettings: () => ({ deliveryType: "000000001" }),
      getApplicabilityApiKeyState: () => ({ configured: false }),
      saveApplicabilityApiKey: () => ({ configured: false }),
      deleteApplicabilityApiKey: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ proxies: [], selectedRouteId: null }),
      addApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      importApplicabilityProxies: () => ({ added: 0, skipped: 0, state: { proxies: [], selectedRouteId: null } }),
      selectApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      deleteApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      resetApplicabilityProxyUsage: () => ({ proxies: [], selectedRouteId: null }),
      listSavedApplicabilityArticles: () => ({ articles: [], total: 0, counts: { found: 0, notFound: 0 } }),
      searchApplicability: async () => ({ results: [] }),
      deleteSavedApplicabilityArticle: () => false,
      getApplicabilityVehicle: async () => null,
      listApplicabilityMakes: async () => [],
      listApplicabilityModels: async () => [],
      listApplicabilityModifications: async () => [],
    };
    server = createAggregatorServer({ application: app, publicDir: join(process.cwd(), "src/frontend"), auth });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const docId = randomUUID();

    // 1. Unauthenticated request -> 401
    const unauth = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "receipt", documentId: docId, tabId: "tab-unauth" }),
    });
    assert.equal(unauth.status, 401);

    // Helper to sign in
    const signIn = async (fio, password) => {
      const res = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fio, password }),
      });
      assert.equal(res.status, 200);
      return (res.headers.get("set-cookie") || "").split(";")[0];
    };

    const adminCookie = await signIn("Администратор", "admin-pass-123");
    const buyerCookie = await signIn("Киреев Андрей", "user-pass-123");

    // 2. Non-markup user (purchasing only) acquires lock
    const a1 = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: buyerCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-kireev-1" }),
    });
    assert.equal(a1.status, 200);
    const d1 = await a1.json();
    assert.equal(d1.owned, true);
    assert.equal(d1.lock.userName, "Киреев Андрей");

    // 3. Admin opens same document -> blocked with editor name
    const a2 = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-admin-1" }),
    });
    assert.equal(a2.status, 200);
    const d2 = await a2.json();
    assert.equal(d2.owned, false);
    assert.equal(d2.lock.userName, "Киреев Андрей");
    assert.equal(d2.lock.sameUser, false);

    // 4. First user releases via sendBeacon-style text/plain payload
    const rel = await fetch(`${base}/api/document-locks/release`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", Cookie: buyerCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-kireev-1" }),
    });
    assert.equal(rel.status, 200);
    assert.equal((await rel.json()).released, true);

    // 5. Admin retries -> acquires lock cleanly
    const a3 = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-admin-1" }),
    });
    assert.equal(a3.status, 200);
    const d3 = await a3.json();
    assert.equal(d3.owned, true);
    assert.equal(d3.lock.userName, "Администратор");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    rmSync(dir, { recursive: true, force: true });
  }
});
