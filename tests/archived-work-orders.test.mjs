import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { isOpenRepair } from "../src/backend/repairs/repair-card.ts";
import { parseArchiveOrdersParams } from "../src/backend/customers/customers-contract.ts";

const secret = "isolated-archived-work-orders-secret";
const json = (data, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(data),
});

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "archived-work-orders-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  const dbPath = process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(dbPath, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path, init) => fetch(`${origin}${path}`, init);
    const login = async (fio, password = "test-admin-password") => {
      const response = await request("/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(response.status, 200);
      return { Cookie: response.headers.get("set-cookie").split(";")[0] };
    };
    await run({ request, login });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
}

test("isOpenRepair treats completed and cancelled statuses as archived", () => {
  assert.equal(isOpenRepair("В работе"), true);
  assert.equal(isOpenRepair("Готов к проверке"), true);
  assert.equal(isOpenRepair("Завершен"), false);
  assert.equal(isOpenRepair("Завершён"), false);
  assert.equal(isOpenRepair("Завершен успешно"), false);
  assert.equal(isOpenRepair("Завершён успешно"), false);
  assert.equal(isOpenRepair("Отменен"), false);
  assert.equal(isOpenRepair("Отменён"), false);
});

test("archived work order opens via getOrder, allows edits/drafts without polluting active repairs, and moves to active on reopen", async () => {
  await withServer(async ({ request, login }) => {
    const adminCookie = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, adminCookie) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const usersList = (await (await request("/api/users", { headers: adminCookie })).json()).users;
    const adminUser = usersList.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    const patchAdmin = await request("/api/users", {
      method: "PATCH",
      ...json({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }, adminCookie),
    });
    assert.equal(patchAdmin.status, 200);

    const claimStock = async (version = 41, waitSeconds = 2) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = async (job, orderEdit) => {
      const res = await request("/api/integration/1c/nomenclature/stock-results", {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, orderEdit }, workerHeaders),
      });
      assert.equal(res.status, 200, `completeStock failed: ${await res.clone().text()}`);
      return res;
    };

    const docId = randomUUID();
    const customerId = randomUUID();
    const productId = randomUUID();
    const makeCard = (status, total = 5000) => ({
      documentId: docId,
      number: "0ЗНФ-000050",
      date: "2026-12-07T10:15:00",
      vehicleName: "УАЗ Патриот А123БВ77",
      status,
      responsibleFio: "Иванов И.И.",
      counterpartyName: "ООО Тест",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "paid",
      amountDue: 0,
      total,
      paidAmount: total,
    });
    const makeDetails = (total = 5000) => ({
      customer: "ООО Тест",
      customerId,
      contract: "УАЗ Патриот А123БВ77",
      isLegalEntity: true,
      mileage: 120000,
      vin: "",
      keySlot: 0,
      cashPayment: false,
      goods: [{
        name: "Блок управления",
        article: "3163",
        productId,
        stock: 3,
        quantity: 1,
        price: total,
        original: 0,
        replacement: 0,
        returnDays: null,
        discountPercent: 0,
        discountAmount: 0,
        total,
        seller: "",
        awaitingDelivery: false,
        lineNumber: 1,
      }],
      work: [],
      total,
      cashTotal: null,
      cardTotal: total,
      paidAmount: total,
      discountAmount: 0,
      discountPercent: 0,
    });

    // Register worker version 41
    await claimStock(41, 0);

    // 1. Open archived work order via GET /api/repairs/open-orders/:id
    const getPending = request(`/api/repairs/open-orders/${docId}`, { headers: adminCookie });
    const getJob = await claimStock(41, 2);
    assert.equal(getJob.options.orderEdit.action, "getOrder");
    assert.equal(getJob.options.orderEdit.documentId, docId);
    await completeStock(getJob, {
      view: "getOrder",
      found: true,
      documentType: "workOrder",
      card: makeCard("Завершен успешно"),
      details: makeDetails(5000),
      drafts: [],
    });
    const getRes = await getPending;
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.documentType, "workOrder");
    assert.equal(getBody.isArchived, true);
    assert.equal(getBody.canEditHeader, true);
    assert.equal(getBody.canEditPermanent, true);
    assert.equal(getBody.canChangeStatus, true);
    assert.equal(getBody.card.status, "Завершен успешно");

    // 2. Edit archived work order while keeping it completed -> succeeds, active repairs list remains empty
    const editPending = request(`/api/repairs/${docId}/apply`, {
      method: "POST",
      ...json({
        header: { mileage: 125000 },
        addItems: [{ itemType: "goods", productId, quantity: 1, price: 2500 }],
      }, adminCookie),
    });
    const editJob = await claimStock(41, 2);
    assert.equal(editJob.options.orderEdit.action, "applyAdminChanges");
    await completeStock(editJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: docId,
      posted: true,
      addedCount: 1,
      updatedCount: 0,
      deletedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      card: makeCard("Завершен успешно", 7500),
      details: makeDetails(7500),
      drafts: [],
      draftsCount: 0,
      missingDraftsCount: 0,
    });
    const editRes = await editPending;
    assert.equal(editRes.status, 200);
    const editBody = await editRes.json();
    assert.equal(editBody.card.total, 7500);
    assert.equal(editBody.card.status, "Завершен успешно");

    // Verify active repairs list was NOT polluted with the completed work order
    const activeAfterEdit = await (await request("/api/repairs", { headers: adminCookie })).json();
    assert.equal(activeAfterEdit.repairs.length, 0);

    // 3. Save drafts on archived work order -> succeeds, active repairs list still empty
    const draftPending = request(`/api/repairs/${docId}/drafts`, {
      method: "POST",
      ...json({
        add: [{ itemType: "goods", productId, name: "Фильтр", quantity: 1, price: 500 }],
      }, adminCookie),
    });
    const draftJob = await claimStock(41, 2);
    assert.equal(draftJob.options.orderEdit.action, "saveDrafts");
    await completeStock(draftJob, {
      view: "saveDrafts",
      ok: true,
      documentId: docId,
      drafts: [],
      draftsCount: 1,
      missingDraftsCount: 0,
      card: makeCard("Завершен успешно", 7500),
    });
    assert.equal((await draftPending).status, 200);
    const activeAfterDraft = await (await request("/api/repairs", { headers: adminCookie })).json();
    assert.equal(activeAfterDraft.repairs.length, 0);

    // 4. Re-open archived work order by setting status to "В работе" -> enters active repairs list
    const reopenPending = request(`/api/repairs/${docId}/apply`, {
      method: "POST",
      ...json({ header: { status: "В работе" } }, adminCookie),
    });
    const reopenJob = await claimStock(41, 2);
    await completeStock(reopenJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: docId,
      posted: true,
      addedCount: 0,
      updatedCount: 0,
      deletedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      card: makeCard("В работе", 7500),
      details: makeDetails(7500),
      drafts: [],
      draftsCount: 0,
      missingDraftsCount: 0,
    });
    assert.equal((await reopenPending).status, 200);
    const activeAfterReopen = await (await request("/api/repairs", { headers: adminCookie })).json();
    assert.equal(activeAfterReopen.repairs.length, 1);
    assert.equal(activeAfterReopen.repairs[0].documentId, docId);
    assert.equal(activeAfterReopen.repairs[0].status, "В работе");
  });
});

test("frontend module versions match between repairs-ui and desktop-workspace and route archived workOrders to orderView", async () => {
  const [repairsUi, desktopWs, pcHeader, orderView] = await Promise.all([
    readFile(resolve("src/frontend/repairs-ui.js"), "utf8"),
    readFile(resolve("src/frontend/desktop-workspace.js"), "utf8"),
    readFile(resolve("src/frontend/repair-order-pc-header.js"), "utf8"),
    readFile(resolve("src/frontend/repair-order-view.js"), "utf8"),
  ]);
  const repairsImport = repairsUi.match(/repair-order-view\.js\?v=[\w-]+/)?.[0];
  const desktopImport = desktopWs.match(/repair-order-view\.js\?v=[\w-]+/)?.[0];
  assert.ok(repairsImport, "repairs-ui.js should import repair-order-view.js with version query");
  assert.equal(repairsImport, desktopImport, "desktop-workspace.js and repairs-ui.js must share one repair-order-view.js module instance");
  assert.match(repairsUi, /if \(item\?\.documentType === "workOrder"\) \{\s*orderView\.openArchivedWorkOrder\(item, trigger\);/);
  assert.match(pcHeader, /archive: isArchived/);
  assert.match(orderView, /openArchivedWorkOrder\(item, trigger\)/);
  assert.match(orderView, /documentType: isOrder \? "customerOrder" : "workOrder"/);
});

test("Ctrl+K palette searches archived work orders and customer orders, places them after all other groups, and styles them distinctly", async () => {
  const [repairsUi, desktopWs, desktopCss] = await Promise.all([
    readFile(resolve("src/frontend/repairs-ui.js"), "utf8"),
    readFile(resolve("src/frontend/desktop-workspace.js"), "utf8"),
    readFile(resolve("src/frontend/desktop-workspace.css"), "utf8"),
  ]);
  assert.match(repairsUi, /openArchiveOrder\(item\)\s*\{[\s\S]*?openArchiveOrder\(item\.documentId,\s*item,\s*null\)/);
  assert.match(desktopWs, /fetch\(`\/api\/repairs\/archive\?\$\{params\.toString\(\)\}`/);
  assert.match(desktopWs, /schedulePaletteArchiveSearch\(paletteInput\.value\)/);
  assert.match(desktopWs, /bridge\?\.openArchiveOrder/);

  const formsIdx = desktopWs.indexOf('group: "Формы и разделы"');
  const archiveIdx = desktopWs.indexOf("Архив З-Н и З-П");
  assert.ok(formsIdx > 0, "Формы и разделы group should exist in buildPaletteItems");
  assert.ok(archiveIdx > formsIdx, "Archived З-Н and З-П group must be appended strictly after all other groups");

  assert.match(desktopCss, /\.dw-palette__group--archive\b/);
  assert.match(desktopCss, /\.dw-palette__item--archive\b/);
  assert.match(desktopCss, /\.dw-palette__item--archive-cancelled\b/);
  assert.match(desktopCss, /\.dw-palette__badge--archive\b/);
  assert.match(desktopWs, /compact:\s*"1"/);

  const compactJob = parseArchiveOrdersParams(new URLSearchParams("docType=all&clientType=all&offset=0&limit=12&compact=1&query=067"));
  assert.equal(compactJob.compact, true);
  assert.equal(compactJob.query, "067");
  assert.equal(compactJob.limit, 12);
  const fullJob = parseArchiveOrdersParams(new URLSearchParams("docType=all&clientType=all&offset=0&limit=50&query=067"));
  assert.equal(fullJob.compact, undefined);
  assert.throws(() => parseArchiveOrdersParams(new URLSearchParams("compact=yes")), /compact/);
});
