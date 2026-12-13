import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { inventoryInput, inventoryResult } from "../src/backend/inventory/inventory-contract.ts";

test("inventory contract validates all operations and rejects malformed payloads", () => {
  const whId = randomUUID();
  const orgId = randomUUID();
  const docId = randomUUID();
  const prodId = randomUUID();

  const listReq = inventoryInput({ operation: "list", query: "НФ", from: "", to: "", offset: 0, warehouse: "", organization: "", deviations: "any" });
  assert.equal(listReq.operation, "list");
  assert.equal(listReq.deviations, "any");

  const saveReq = inventoryInput({
    operation: "save",
    documentId: docId,
    version: "v1",
    date: "2026-12-13T18:00:00",
    warehouseId: whId,
    cellId: "",
    organizationId: orgId,
    comment: "Сверка крепежа",
    endDate: "",
    basisNumber: "15",
    basisDate: "2026-12-13T00:00:00",
    commissionId: "",
    signMol1Id: "",
    signMol2Id: "",
    signInspectorId: "",
    rows: [{
      productId: prodId,
      unitId: "",
      characteristicId: "",
      batchId: "",
      cellId: "",
      series: "",
      linkKey: 0,
      agreed: true,
      qty: 12.5,
      qtyAccounting: 10,
      price: 150.25,
      sum: 1878.13,
      sumAccounting: 1502.5,
    }],
  });
  assert.equal(saveReq.rows.length, 1);
  assert.equal(saveReq.rows[0].agreed, true);

  assert.throws(() => inventoryInput({ operation: "unknown" }));
  assert.throws(() => inventoryInput({ operation: "list", deviations: "bad" }));

  const parsedRes = inventoryResult({
    view: "inventory",
    operation: "save",
    documentId: docId,
    version: "v2",
    number: "НФНФ-000003",
    date: "2026-12-13T18:00:00",
    rowsCount: 1,
  });
  assert.equal(parsedRes.operation, "save");
  assert.equal(parsedRes.number, "НФНФ-000003");
});

test("POST /api/inventory/documents enforces admin-only access, v40 worker gate, and Server-Timing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-inventory-http-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const whId = randomUUID();
  const orgId = randomUUID();
  const docId = randomUUID();
  const oneCUserId = randomUUID();

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Login as admin
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

    const adminLoginData = await adminLogin.json();
    const setOneCRes = await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminLoginData.user.id,
        fio: adminLoginData.user.fio,
        permissions: adminLoginData.user.permissions,
        oneCUser: { id: oneCUserId, name: "Кивасёв Олег Владимирович" },
      }),
    });
    assert.equal(setOneCRes.status, 200);

    // Create non-admin user with nomenclature + purchasing permissions
    const createEmp = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Менеджер Склада",
        password: "emp-pass-123",
        permissions: ["nomenclature", "purchasing"],
      }),
    });
    assert.equal(createEmp.status, 201);
    const empLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Менеджер Склада", password: "emp-pass-123" }),
    });
    assert.equal(empLogin.status, 200);
    const empCookie = empLogin.headers.get("set-cookie").split(";")[0];

    // Non-admin must be rejected with 403
    const forbidden = await fetch(`${baseUrl}/api/inventory/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({ operation: "list", query: "", from: "", to: "", offset: 0, warehouse: "", organization: "", deviations: "" }),
    });
    assert.equal(forbidden.status, 403);

    // Rotate 1C integration key
    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();

    // Connect old worker v39 -> must immediately reject inventory with 503 stock_unsupported
    const pollV39 = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=39`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pollV39.status, 200);

    const rejectedV39 = await fetch(`${baseUrl}/api/inventory/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ operation: "list", query: "", from: "", to: "", offset: 0, warehouse: "", organization: "", deviations: "" }),
    });
    assert.equal(rejectedV39.status, 503);

    // Connect v40 worker -> must succeed with Server-Timing: inventory
    const pollV40Init = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=40`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pollV40Init.status, 200);

    const listPromise = fetch(`${baseUrl}/api/inventory/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ operation: "list", query: "", from: "", to: "", offset: 0, warehouse: "", organization: "", deviations: "" }),
    });

    // Claim task as v40 worker
    const claimRes = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=40`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const claimed = await claimRes.json();
    const job = claimed.request;
    assert.ok(job);
    assert.equal(job.options.orderEdit.action, "inventory");
    assert.equal(job.options.orderEdit.operation, "list");

    const postRes = await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results?nextStock=40`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        orderEdit: {
          view: "inventory",
          operation: "list",
          hasMore: false,
          defaults: {
            warehouseId: whId,
            warehouse: "Основной склад",
            organizationId: orgId,
            organization: "ИП КИВАСЁВ",
            useCells: false,
            priceTypes: [],
            warehouses: [{ id: whId, name: "Основной склад" }],
            organizations: [{ id: orgId, name: "ИП КИВАСЁВ" }],
          },
          items: [{
            id: docId,
            date: "2026-10-14T16:35:18",
            number: "НФНФ-000002",
            warehouse: "Основной склад (ИП КИВАСЁВ)",
            cell: "",
            organization: "ИП КИВАСЁВ",
            comment: "",
            author: "Кивасёв Олег Владимирович",
            deletionMark: false,
            rowsCount: 282,
            surplus: 1660,
            shortage: 715,
            qty: 13572,
            qtyAccounting: 12627,
            sum: 0,
            sumAccounting: 288834.71,
            deviationStatus: "both",
          }],
        },
      }),
    });
    assert.equal(postRes.status, 200);

    const listRes = await listPromise;
    assert.equal(listRes.status, 200);
    assert.match(listRes.headers.get("server-timing") || "", /^inventory;dur=\d+;desc="list"$/);
    const listData = await listRes.json();
    assert.equal(listData.items.length, 1);
    assert.equal(listData.items[0].number, "НФНФ-000002");
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
