import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DocumentLockManager } from "../src/backend/documents/document-lock-manager.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

test("DocumentLockManager tracks concurrent non-blocking presence, editing flags, renew, release, and TTL expiry", () => {
  let fakeNow = 1_700_000_000_000;
  const manager = new DocumentLockManager({ ttlMs: 30_000, now: () => fakeNow });
  const docId = randomUUID();

  // First user opens document -> owned=true, no others
  const r1 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-1",
    userId: "u-alice",
    userName: "Алиса Иванова",
  });
  assert.equal(r1.owned, true);
  assert.equal(r1.hasOthers, false);
  assert.equal(r1.others.length, 0);
  assert.equal(r1.lock.userName, "Алиса Иванова");
  assert.equal(r1.lock.editing, false);

  // Second user opens same document -> NOT blocked (owned=true), sees Alice in others
  const r2 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-bob-1",
    userId: "u-bob",
    userName: "Боб Петров",
  });
  assert.equal(r2.owned, true);
  assert.equal(r2.hasOthers, true);
  assert.equal(r2.others.length, 1);
  assert.equal(r2.others[0].userName, "Алиса Иванова");
  assert.equal(r2.others[0].sameUser, false);
  assert.equal(r2.others[0].editing, false);

  // Same user in a second tab -> NOT blocked (owned=true), sees both Alice (sameUser=true) and Bob (sameUser=false)
  const r3 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-2",
    userId: "u-alice",
    userName: "Алиса Иванова",
    editing: true,
  });
  assert.equal(r3.owned, true);
  assert.equal(r3.others.length, 2);
  assert.equal(r3.others.some((o) => o.sameUser && o.userName === "Алиса Иванова"), true);
  assert.equal(r3.others.some((o) => !o.sameUser && o.userName === "Боб Петров"), true);

  // Non-owner cannot release another tab's session
  assert.equal(manager.release({ documentType: "receipt", documentId: docId, tabId: "tab-alice-1", userId: "u-bob" }), false);

  // Bob renews -> sees Alice's editing tab sorted first
  fakeNow += 20_000;
  const bobRenew = manager.renew({ documentType: "receipt", documentId: docId, tabId: "tab-bob-1", userId: "u-bob" });
  assert.equal(bobRenew.owned, true);
  assert.equal(bobRenew.others.length, 2);
  assert.equal(bobRenew.others[0].editing, true);

  // Alice releases both tabs -> Bob has no others
  assert.equal(manager.release({ documentType: "receipt", documentId: docId, tabId: "tab-alice-1" }), true);
  assert.equal(manager.release({ documentType: "receipt", documentId: docId, tabId: "tab-alice-2" }), true);
  const st = manager.status({ documentType: "receipt", documentId: docId, tabId: "tab-bob-1", userId: "u-bob" });
  assert.equal(st.owned, true);
  assert.equal(st.hasOthers, false);
  assert.equal(st.others.length, 0);

  // TTL auto-expiry after 31s -> Bob's session expires cleanly
  fakeNow += 31_000;
  const r5 = manager.acquire({
    documentType: "receipt",
    documentId: docId,
    tabId: "tab-alice-3",
    userId: "u-alice",
    userName: "Алиса Иванова",
  });
  assert.equal(r5.owned, true);
  assert.equal(r5.hasOthers, false);
  assert.equal(manager.size(), 1);
});

test("HTTP /api/document-locks requires auth, reports concurrent Aggregator <-> 1C presence without blocking, and releases cleanly", async () => {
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

    // 2. Non-markup user (purchasing only) opens supplierOrder -> owned=true, no others
    const a1 = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: buyerCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-kireev-1" }),
    });
    assert.equal(a1.status, 200);
    const d1 = await a1.json();
    assert.equal(d1.owned, true);
    assert.equal(d1.hasOthers, false);
    assert.equal(d1.lock.userName, "Киреев Андрей");

    // 3. Admin opens same document -> NOT blocked (owned=true), warned about Киреев Андрей in others
    const a2 = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-admin-1" }),
    });
    assert.equal(a2.status, 200);
    const d2 = await a2.json();
    assert.equal(d2.owned, true);
    assert.equal(d2.hasOthers, true);
    assert.equal(d2.others[0].userName, "Киреев Андрей");
    assert.equal(d2.others[0].sameUser, false);

    // 4. First user releases via sendBeacon-style text/plain payload
    const rel = await fetch(`${base}/api/document-locks/release`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", Cookie: buyerCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-kireev-1" }),
    });
    assert.equal(rel.status, 200);
    assert.equal((await rel.json()).released, true);

    // 5. Admin renews -> no others remain
    const a3 = await fetch(`${base}/api/document-locks/renew`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "tab-admin-1", editing: true }),
    });
    assert.equal(a3.status, 200);
    const d3 = await a3.json();
    assert.equal(d3.owned, true);
    assert.equal(d3.hasOthers, false);
    assert.equal(d3.lock.editing, true);

    // 6. Bidirectional 1C <-> Aggregator integration route (/api/integration/1c/document-locks/*)
    const saveKey = await fetch(`${base}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({}),
    });
    assert.equal(saveKey.status, 200);
    const { token: oneCToken } = await saveKey.json();
    assert.ok(oneCToken && oneCToken.length >= 32);

    // 6a. Missing Bearer token -> 401
    const bad1c = await fetch(`${base}/api/integration/1c/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "1c:form-1", userName: "Менеджер 1С" }),
    });
    assert.equal(bad1c.status, 401);

    // 6b. Aggregator -> 1C: 1C opens supplierOrder currently open & being edited by Admin in Aggregator
    // -> NOT blocked (owned=true), sees Admin with source="aggregator", editing=true in others!
    const oneCOpen = await fetch(`${base}/api/integration/1c/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${oneCToken}` },
      body: JSON.stringify({ documentType: "supplierOrder", documentId: docId, tabId: "1c:form-1", userId: "1c:u1", userName: "Менеджер 1С" }),
    });
    assert.equal(oneCOpen.status, 200);
    const oneCOpenData = await oneCOpen.json();
    assert.equal(oneCOpenData.owned, true);
    assert.equal(oneCOpenData.hasOthers, true);
    assert.equal(oneCOpenData.others[0].userName, "Администратор");
    assert.equal(oneCOpenData.others[0].source, "aggregator");
    assert.equal(oneCOpenData.others[0].editing, true);

    // 6c. 1C -> Aggregator + canonical workOrder <-> customerOrder presence matching
    const orderId = randomUUID();
    const oneCWin = await fetch(`${base}/api/integration/1c/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${oneCToken}` },
      body: JSON.stringify({ documentType: "workOrder", documentId: orderId, tabId: "1c:zn-1", userId: "1c:u2", userName: "Киреев Андрей Александрович", editing: true }),
    });
    assert.equal(oneCWin.status, 200);
    assert.equal((await oneCWin.json()).owned, true);

    // Aggregator opens same ЗаказПокупателя as customerOrder -> owned=true + warning about 1C user!
    const aggOpen = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "customerOrder", documentId: orderId, tabId: "tab-admin-2" }),
    });
    assert.equal(aggOpen.status, 200);
    const aggOpenData = await aggOpen.json();
    assert.equal(aggOpenData.owned, true);
    assert.equal(aggOpenData.hasOthers, true);
    assert.equal(aggOpenData.others[0].source, "1c");
    assert.equal(aggOpenData.others[0].userName, "Киреев Андрей Александрович");
    assert.equal(aggOpenData.others[0].editing, true);

    // 1C releases -> Aggregator renew shows no others
    const oneCRel = await fetch(`${base}/api/integration/1c/document-locks/release`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${oneCToken}` },
      body: JSON.stringify({ documentType: "workOrder", documentId: orderId, tabId: "1c:zn-1" }),
    });
    assert.equal((await oneCRel.json()).released, true);

    const aggNowAlone = await fetch(`${base}/api/document-locks/renew`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "customerOrder", documentId: orderId, tabId: "tab-admin-2" }),
    });
    const aggNowAloneData = await aggNowAlone.json();
    assert.equal(aggNowAloneData.owned, true);
    assert.equal(aggNowAloneData.hasOthers, false);

    // 7. Payment document presence allowed for purchasing/sales/repairs users
    const payRes = await fetch(`${base}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: buyerCookie },
      body: JSON.stringify({ documentType: "cashReceipt", documentId: randomUUID(), tabId: "tab-pay-1" }),
    });
    assert.equal(payRes.status, 200);
    assert.equal((await payRes.json()).owned, true);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    rmSync(dir, { recursive: true, force: true });
  }
});
