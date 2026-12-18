import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

const secret = "isolated-repair-status-change-secret";
const json = (data, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(data),
});

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "repair-status-change-"));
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
    const sendCard = (card) => request("/api/integration/1c/repairs", {
      method: "POST",
      ...json(card, { Authorization: `Bearer ${secret}` }),
    });
    await run({ request, login, sendCard, dbPath });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
}

test("senior mechanic with assigned 1C user can change repair status via stock=30 worker, while unauthorized users and invalid statuses are rejected", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claimStock = async (version, waitSeconds = 0) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = (job, repairStatus, status = "completed") => request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status, products: [], hasMore: false, ...(repairStatus ? { repairStatus } : {}) }, workerHeaders),
    });

    const seniorPositionRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Старший механик",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: { statuses: [], showStatus: true, showAssignee: true },
      }, admin),
    });
    assert.equal(seniorPositionRes.status, 201);
    const seniorPosition = (await seniorPositionRes.json()).position;
    assert.equal(seniorPosition.canChangeRepairStatus, true);

    const regularPositionRes = await request("/api/users/positions", {
      method: "POST",
      ...json({ name: "Механик", hideArticle: false, hideBrand: false, showAllOpenRepairs: false, canChangeRepairStatus: false }, admin),
    });
    assert.equal(regularPositionRes.status, 201);
    const regularPosition = (await regularPositionRes.json()).position;
    assert.equal(regularPosition.canChangeRepairStatus, undefined);

    const oneCUserId = randomUUID();
    const seniorCreate = await request("/api/users", {
      method: "POST",
      ...json({ fio: "Старший Механик", password: "user-pass", permissions: ["repairs"], positionId: seniorPosition.id }, admin),
    });
    assert.equal(seniorCreate.status, 201);
    const seniorUser = (await seniorCreate.json()).user;

    const regularCreate = await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Обычный Механик",
        password: "user-pass",
        permissions: ["repairs"],
        positionId: regularPosition.id,
        oneCUser: { id: randomUUID(), name: "Механик 1С" },
      }, admin),
    });
    assert.equal(regularCreate.status, 201);

    const seniorCookie = await login("Старший Механик", "user-pass");
    const regularCookie = await login("Обычный Механик", "user-pass");

    const order = {
      documentId: randomUUID(),
      number: "ЗН-001",
      date: "2026-12-10T09:00:00",
      vehicleName: "Toyota Camry | А123ВС163",
      counterpartyName: "ООО «Автопарк»",
      status: "В работе",
      responsibleFio: "Обычный Механик",
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
    };
    const individualOrder = {
      documentId: randomUUID(),
      number: "ЗН-002",
      date: "2026-12-10T08:50:00",
      vehicleName: "Kia Rio | Е111КХ163",
      status: "В работе",
      responsibleFio: "Обычный Механик",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    };
    assert.equal((await sendCard(order)).status, 200);
    assert.equal((await sendCard(individualOrder)).status, 200);

    // Without an assigned 1C user, senior mechanic does NOT get canChangeStatus and POST returns 403.
    const listBeforeMapping = await (await request("/api/repairs", { headers: seniorCookie })).json();
    assert.equal(listBeforeMapping.canChangeStatus, undefined);
    const forbiddenNoOneC = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, seniorCookie),
    });
    assert.equal(forbiddenNoOneC.status, 403);

    // Regular mechanic with 1C user still cannot change status because position lacks canChangeRepairStatus.
    const listRegular = await (await request("/api/repairs", { headers: regularCookie })).json();
    assert.equal(listRegular.canChangeStatus, undefined);
    const forbiddenRegular = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, regularCookie),
    });
    assert.equal(forbiddenRegular.status, 403);

    // Admin without 1C user also gets 403.
    const forbiddenAdmin = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, admin),
    });
    assert.equal(forbiddenAdmin.status, 403);

    // Assign 1C user to senior mechanic.
    const patchSenior = await request("/api/users", {
      method: "PATCH",
      ...json({
        id: seniorUser.id,
        fio: seniorUser.fio,
        permissions: ["repairs"],
        positionId: seniorPosition.id,
        oneCUser: { id: oneCUserId, name: "Иванов С.М." },
      }, admin),
    });
    assert.equal(patchSenior.status, 200);
    assert.deepEqual((await patchSenior.json()).user.oneCUser, { id: oneCUserId, name: "Иванов С.М." });

    const listAfterMapping = await (await request("/api/repairs", { headers: seniorCookie })).json();
    assert.equal(listAfterMapping.canChangeStatus, true);

    // Individual (non-legal) repair orders cannot have their status changed even by senior mechanic with 1C user.
    const forbiddenIndividual = await request(`/api/repairs/${individualOrder.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, seniorCookie),
    });
    assert.equal(forbiddenIndividual.status, 403);
    assert.match((await forbiddenIndividual.json()).message, /юридических лиц/i);

    // Disallowed target statuses are rejected before touching 1C.
    for (const badStatus of ["Завершен", "Обратить внимание", ""]) {
      const badRes = await request(`/api/repairs/${order.documentId}/status`, {
        method: "POST",
        ...json({ status: badStatus }, seniorCookie),
      });
      assert.equal(badRes.status, 400);
    }

    // Worker v29 is rejected immediately with 503.
    await claimStock(29, 0);
    const oldWorkerRes = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, seniorCookie),
    });
    assert.equal(oldWorkerRes.status, 503);

    // Worker v30 handles "Готов к проверке" and updates SQLite immediately.
    await claimStock(30, 0);
    const pendingReview = request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, seniorCookie),
    });
    const reviewJob = await claimStock(30, 5);
    assert.equal(reviewJob.options.repairStatus.action, "setStatus");
    assert.equal(reviewJob.options.repairStatus.documentId, order.documentId);
    assert.equal(reviewJob.options.repairStatus.status, "Готов к проверке");
    assert.equal(reviewJob.options.repairStatus.userId, oneCUserId);
    assert.equal(reviewJob.options.repairStatus.userName, "Иванов С.М.");
    const updatedCard = { ...order, status: "Готов к проверке" };
    assert.equal((await completeStock(reviewJob, {
      ok: true,
      documentId: order.documentId,
      status: "Готов к проверке",
      previousStatus: "В работе",
      changed: true,
      card: updatedCard,
    })).status, 200);
    const reviewResponse = await pendingReview;
    assert.equal(reviewResponse.status, 200);
    assert.match(reviewResponse.headers.get("server-timing") ?? "", /^repair-status;dur=/);
    const reviewBody = await reviewResponse.json();
    assert.equal(reviewBody.status, "Готов к проверке");
    assert.equal(reviewBody.changed, true);
    assert.equal(reviewBody.removed, false);
    assert.equal(reviewBody.repair.status, "Готов к проверке");

    // SQLite now has the updated status directly.
    const listUpdated = await (await request("/api/repairs", { headers: seniorCookie })).json();
    assert.equal(listUpdated.repairs[0].status, "Готов к проверке");

    // Business error from 1C (e.g. document locked) returns 400 with exact message.
    const pendingError = request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к отправке" }, seniorCookie),
    });
    const errorJob = await claimStock(30, 5);
    assert.equal((await completeStock(errorJob, {
      ok: false,
      error: "Заказ-наряд сейчас открыт другим пользователем в 1С.",
    })).status, 200);
    const errorResponse = await pendingError;
    assert.equal(errorResponse.status, 400);
    assert.equal((await errorResponse.json()).message, "Заказ-наряд сейчас открыт другим пользователем в 1С.");

    // Transition to "Готов к отправке" succeeds.
    const pendingSend = request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к отправке" }, seniorCookie),
    });
    const sendJob = await claimStock(30, 5);
    assert.equal(sendJob.options.repairStatus.status, "Готов к отправке");
    assert.equal((await completeStock(sendJob, {
      ok: true,
      documentId: order.documentId,
      status: "Готов к отправке",
      previousStatus: "Готов к проверке",
      changed: true,
      card: { ...order, status: "Готов к отправке" },
    })).status, 200);
    const sendResponse = await pendingSend;
    assert.equal(sendResponse.status, 200);
    assert.equal((await sendResponse.json()).repair.status, "Готов к отправке");

    // Transition back to "В работе" succeeds.
    const pendingBack = request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "В работе" }, seniorCookie),
    });
    const backJob = await claimStock(30, 5);
    assert.equal(backJob.options.repairStatus.status, "В работе");
    assert.equal((await completeStock(backJob, {
      ok: true,
      documentId: order.documentId,
      status: "В работе",
      previousStatus: "Готов к отправке",
      changed: true,
      card: { ...order, status: "В работе" },
    })).status, 200);
    const backResponse = await pendingBack;
    assert.equal(backResponse.status, 200);
    assert.equal((await backResponse.json()).repair.status, "В работе");
  });
});

test("SQLite migration enables can_change_repair_status for existing all_open_repairs positions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repair-position-migrate-"));
  const dbPath = join(dir, "garage.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE aggregator_users (
        id TEXT PRIMARY KEY NOT NULL, fio TEXT NOT NULL, fio_key TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
        is_admin INTEGER NOT NULL CHECK (is_admin IN (0, 1)),
        permissions TEXT NOT NULL, created_at TEXT NOT NULL, position_id TEXT
      ) STRICT;
      CREATE TABLE aggregator_user_positions (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
        hide_article INTEGER NOT NULL CHECK (hide_article IN (0, 1)),
        hide_brand INTEGER NOT NULL CHECK (hide_brand IN (0, 1)),
        all_open_repairs INTEGER NOT NULL DEFAULT 0 CHECK (all_open_repairs IN (0, 1)),
        repair_settings TEXT
      ) STRICT;
      INSERT INTO aggregator_user_positions VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Старший механик', 'старший механик', 0, 0, 1, NULL);
      INSERT INTO aggregator_user_positions VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Механик', 'механик', 1, 1, 0, NULL);
    `);
    db.close();

    const auth = new UserAuthService(dbPath, "Администратор", "test-admin-password");
    try {
      const checkDb = new DatabaseSync(dbPath);
      const rows = checkDb.prepare("SELECT name, all_open_repairs, can_change_repair_status FROM aggregator_user_positions ORDER BY name").all();
      checkDb.close();
      assert.deepEqual(rows.map((r) => ({ name: r.name, allOpen: r.all_open_repairs, canChange: r.can_change_repair_status })), [
        { name: "Механик", allOpen: 0, canChange: 0 },
        { name: "Старший механик", allOpen: 1, canChange: 1 },
      ]);
    } finally {
      auth.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("position allowedStatusTargets controls allowed 1C statuses on /api/repairs/:id/status and /api/repairs/documents", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claimStock = async (version, waitSeconds = 0) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = (job, extra = {}, status = "completed") => request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status, products: [], hasMore: false, ...extra }, workerHeaders),
    });

    // Publish 1C statuses directory
    const putStatuses = await request("/api/integration/1c/repairs/statuses", {
      method: "PUT",
      ...json({ statuses: ["В работе", "Готов к проверке", "Готов к отправке", "Обратить внимание", "Отложен до согласования", "Завершен"] }, {
        Authorization: `Bearer ${secret}`,
      }),
    });
    assert.equal(putStatuses.status, 200);

    // Position with custom allowedStatusTargets
    const customPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Мастер-приёмщик",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: {
          statuses: [],
          showStatus: true,
          showAssignee: true,
          allowedStatusTargets: ["В работе", "Обратить внимание", "Отложен до согласования"],
        },
      }, admin),
    });
    assert.equal(customPosRes.status, 201);
    const customPos = (await customPosRes.json()).position;
    assert.deepEqual(customPos.repairSettings.allowedStatusTargets, ["В работе", "Обратить внимание", "Отложен до согласования"]);

    // Position with canChangeRepairStatus=true but empty allowedStatusTargets
    const emptyPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Наблюдатель",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: { statuses: [], showStatus: true, showAssignee: false, allowedStatusTargets: [] },
      }, admin),
    });
    assert.equal(emptyPosRes.status, 201);
    const emptyPos = (await emptyPosRes.json()).position;

    const masterOneCId = randomUUID();
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Мастер Иван",
        password: "user-pass",
        permissions: ["repairs"],
        positionId: customPos.id,
        oneCUser: { id: masterOneCId, name: "Мастер 1С" },
      }, admin),
    })).status, 201);

    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Наблюдатель Олег",
        password: "user-pass",
        permissions: ["repairs"],
        positionId: emptyPos.id,
        oneCUser: { id: randomUUID(), name: "Наблюдатель 1С" },
      }, admin),
    })).status, 201);

    const masterCookie = await login("Мастер Иван", "user-pass");
    const emptyCookie = await login("Наблюдатель Олег", "user-pass");

    const order = {
      documentId: randomUUID(),
      number: "ЗН-101",
      date: "2026-12-10T10:00:00",
      vehicleName: "Skoda Octavia | В777ОР163",
      counterpartyName: "ООО «Логистика»",
      status: "В работе",
      responsibleFio: "Мастер Иван",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    };
    assert.equal((await sendCard(order)).status, 200);

    // Master receives exact configured allowedStatusTargets in /api/repairs
    const masterList = await (await request("/api/repairs", { headers: masterCookie })).json();
    assert.equal(masterList.canChangeStatus, true);
    assert.deepEqual(masterList.allowedStatusTargets, ["В работе", "Обратить внимание", "Отложен до согласования"]);

    // Position with empty allowedStatusTargets cannot change status
    const emptyList = await (await request("/api/repairs", { headers: emptyCookie })).json();
    assert.equal(emptyList.canChangeStatus, undefined);
    assert.equal(emptyList.allowedStatusTargets, undefined);
    const emptyTry = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "В работе" }, emptyCookie),
    });
    assert.equal(emptyTry.status, 400);

    // Disallowed default status ("Готов к проверке") is rejected with 400 before touching 1C
    await claimStock(30, 0);
    const rejectedDefault = await request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Готов к проверке" }, masterCookie),
    });
    assert.equal(rejectedDefault.status, 400);

    // Custom configured 1C status ("Обратить внимание") succeeds via 1C worker!
    const pendingCustom = request(`/api/repairs/${order.documentId}/status`, {
      method: "POST",
      ...json({ status: "Обратить внимание" }, masterCookie),
    });
    const customJob = await claimStock(30, 5);
    assert.equal(customJob.options.repairStatus.status, "Обратить внимание");
    assert.equal((await completeStock(customJob, {
      repairStatus: {
        ok: true,
        documentId: order.documentId,
        status: "Обратить внимание",
        previousStatus: "В работе",
        changed: true,
        card: { ...order, status: "Обратить внимание" },
      },
    })).status, 200);
    const customResp = await pendingCustom;
    assert.equal(customResp.status, 200);
    assert.equal((await customResp.json()).repair.status, "Обратить внимание");

    // /api/repairs/documents operation="states" filters items for non-admin by allowedStatusTargets
    const stWork = randomUUID();
    const stAttention = randomUUID();
    const stReview = randomUUID();
    const stDone = randomUUID();
    await claimStock(41, 0);
    const pendingStates = request("/api/repairs/documents", {
      method: "POST",
      ...json({ operation: "states", documentId: order.documentId, workOrder: true, archive: false }, masterCookie),
    });
    const statesJob = await claimStock(41, 5);
    assert.equal(statesJob.options.orderEdit.operation, "states");
    assert.equal((await completeStock(statesJob, {
      orderEdit: {
        view: "documents",
        operation: "states",
        documentId: order.documentId,
        version: "v1",
        items: [
          { id: stWork, name: "В работе", current: false },
          { id: stAttention, name: "Обратить внимание", current: true },
          { id: stReview, name: "Готов к проверке", current: false },
          { id: stDone, name: "Завершен", current: false, completionVariant: "success" },
        ],
      },
    })).status, 200);
    const statesResp = await pendingStates;
    assert.equal(statesResp.status, 200);
    const statesBody = await statesResp.json();
    assert.deepEqual(statesBody.items.map((x) => x.name), ["В работе", "Обратить внимание"]);

    // /api/repairs/documents setState & batchSetState reject disallowed statuses with 403 before hitting 1C
    const forbiddenSetState = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "setState",
        documentId: order.documentId,
        workOrder: true,
        archive: false,
        stateId: stReview,
        stateName: "Готов к проверке",
        version: "v1",
      }, masterCookie),
    });
    assert.equal(forbiddenSetState.status, 403);

    const forbiddenBatch = await request("/api/repairs/documents", {
      method: "POST",
      ...json({
        operation: "batchSetState",
        targets: [{ id: order.documentId, workOrder: true, archive: false }],
        stateId: stDone,
        stateName: "Завершен",
        completionVariant: "success",
      }, masterCookie),
    });
    assert.equal(forbiddenBatch.status, 403);
  });
});

test("position draftFields restricts and forwards noWriteOff, noAccounting, and performerId on /api/repairs/:id/drafts", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claimStock = async (version, waitSeconds = 0) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = (job, extra = {}, status = "completed") => request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status, products: [], hasMore: false, ...extra }, workerHeaders),
    });

    // Position 1: default draft fields (no total, noWriteOff, noAccounting; performer disabled)
    const restrictedPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Механик ограниченный",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canAddOrderDrafts: true,
        repairSettings: {
          statuses: [],
          showStatus: true,
          showAssignee: true,
          draftFields: {
            price: true,
            quantity: true,
            total: false,
            noWriteOff: false,
            noAccounting: false,
            performer: false,
          },
        },
      }, admin),
    });
    assert.equal(restrictedPosRes.status, 201);
    const restrictedPos = (await restrictedPosRes.json()).position;
    assert.deepEqual(restrictedPos.repairSettings.draftFields, {
      price: true,
      quantity: true,
      total: false,
      noWriteOff: false,
      noAccounting: false,
      performer: false,
    });

    // Position 2: extended draft fields (total + noWriteOff + noAccounting enabled)
    const extendedPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Старший механик расширенный",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canAddOrderDrafts: true,
        repairSettings: {
          statuses: [],
          showStatus: true,
          showAssignee: true,
          draftFields: {
            price: true,
            quantity: true,
            total: true,
            noWriteOff: true,
            noAccounting: true,
            performer: true,
          },
        },
      }, admin),
    });
    assert.equal(extendedPosRes.status, 201);
    const extendedPos = (await extendedPosRes.json()).position;

    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Механик Базовый",
        password: "user-pass",
        permissions: ["repairs"],
        positionId: restrictedPos.id,
        oneCUser: { id: randomUUID(), name: "Механик 1" },
      }, admin),
    })).status, 201);
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({
        fio: "Механик Расширенный",
        password: "user-pass",
        permissions: ["repairs"],
        positionId: extendedPos.id,
        oneCUser: { id: randomUUID(), name: "Механик 2" },
      }, admin),
    })).status, 201);

    const basicCookie = await login("Механик Базовый", "user-pass");
    const extendedCookie = await login("Механик Расширенный", "user-pass");

    const order = {
      documentId: randomUUID(),
      number: "ЗН-205",
      date: "2026-12-16T10:00:00",
      vehicleName: "Kia Ceed | Е205АВ163",
      status: "В работе",
      responsibleFio: "Механик Базовый",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    };
    assert.equal((await sendCard(order)).status, 200);

    // /api/repairs returns configured draftFields
    const basicList = await (await request("/api/repairs", { headers: basicCookie })).json();
    assert.equal(basicList.canEditDrafts, true);
    assert.deepEqual(basicList.draftFields, restrictedPos.repairSettings.draftFields);

    const extList = await (await request("/api/repairs", { headers: extendedCookie })).json();
    assert.equal(extList.canEditDrafts, true);
    assert.deepEqual(extList.draftFields, extendedPos.repairSettings.draftFields);

    // Restricted mechanic gets 403 before touching 1C when sending noWriteOff, noAccounting, or performerId
    await claimStock(41, 0);
    for (const badBody of [
      { add: [{ itemType: "goods", name: "Болт", quantity: 1, price: 100, noWriteOff: true }], update: [], remove: [] },
      { add: [{ itemType: "goods", name: "Болт", quantity: 1, price: 100, noAccounting: true }], update: [], remove: [] },
      { add: [{ itemType: "work", name: "Замена", quantity: 1, price: 500, performerId: randomUUID() }], update: [], remove: [] },
    ]) {
      const res = await request(`/api/repairs/${order.documentId}/drafts`, {
        method: "POST",
        ...json(badBody, basicCookie),
      });
      assert.equal(res.status, 403);
    }

    // Extended mechanic can save draft with noWriteOff + noAccounting, forwarded to 1C worker
    const pendingSave = request(`/api/repairs/${order.documentId}/drafts`, {
      method: "POST",
      ...json({
        add: [{ itemType: "goods", name: "Смазка", quantity: 2, price: 350, noWriteOff: true, noAccounting: true }],
        update: [],
        remove: [],
      }, extendedCookie),
    });
    const saveJob = await claimStock(41, 5);
    assert.equal(saveJob.options.orderEdit.action, "saveDrafts");
    assert.equal(saveJob.options.orderEdit.add[0].noWriteOff, true);
    assert.equal(saveJob.options.orderEdit.add[0].noAccounting, true);
    const createdDraftId = randomUUID();
    assert.equal((await completeStock(saveJob, {
      orderEdit: {
        view: "saveDrafts",
        ok: true,
        documentId: order.documentId,
        drafts: [{
          id: createdDraftId,
          itemType: "goods",
          draftAction: "add",
          existsInBase: false,
          name: "Смазка",
          quantity: 2,
          price: 350,
          noWriteOff: true,
          noAccounting: true,
          authorName: "Механик 2",
          addedAt: "2026-12-16T10:15:00",
        }],
        draftsCount: 1,
        missingDraftsCount: 1,
      },
    })).status, 200);
    const saveRes = await pendingSave;
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.drafts[0].noWriteOff, true);
    assert.equal(saveJson.drafts[0].noAccounting, true);
  });
});

test("mechanic assigned on work-order goods sees active and archived orders with overall totals via HTTP", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claimStock = async (version, waitSeconds = 0) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = (job, extra = {}, status = "completed") => request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status, products: [], hasMore: false, ...extra }, workerHeaders),
    });

    // Create two restricted mechanics (showAllOpenRepairs = false)
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Белякин Сергей Александрович", password: "mechanic-password", permissions: ["repairs"] }, admin),
    })).status, 201);
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Иванов Иван Иванович", password: "mechanic-password", permissions: ["repairs"] }, admin),
    })).status, 201);

    const belyakin = await login("Белякин Сергей Александрович", "mechanic-password");
    const ivanov = await login("Иванов Иван Иванович", "mechanic-password");

    // Import an active work order owned by Musin, where Belyakin is assigned on a good row
    const activeDocId = randomUUID();
    assert.equal((await sendCard({
      documentId: activeDocId,
      number: "НФНФ-010555",
      date: "2026-12-19T00:38:00",
      vehicleName: "Lada 2109 | А111АА163",
      status: "В работе",
      responsibleFio: "Мусин Максим Владимирович",
      goodsPerformers: ["Белякин Сергей Александрович", "Мусин Максим Владимирович"],
      paymentStatus: "payment_required",
      amountDue: 15128,
      total: 15128,
      paidAmount: 0,
    })).status, 200);

    // Belyakin sees the work order with full overall total (15128); Ivanov does not
    const belyakinActive = await (await request("/api/repairs", { headers: belyakin })).json();
    assert.equal(belyakinActive.repairs.length, 1);
    assert.equal(belyakinActive.repairs[0].documentId, activeDocId);
    assert.equal(belyakinActive.repairs[0].total, 15128);
    assert.equal(belyakinActive.repairs[0].amountDue, 15128);

    const ivanovActive = await (await request("/api/repairs", { headers: ivanov })).json();
    assert.equal(ivanovActive.repairs.length, 0);

    // Archive list + archive doc: Belyakin sees archived work orders where he is in goodsPerformers
    await claimStock(46, 0);
    const archivedDocId = randomUUID();
    const pendingArchive = request("/api/repairs/archive?limit=20", { headers: belyakin });
    const archiveJob = await claimStock(46, 5);
    assert.equal(archiveJob.options.customers.view, "archiveOrders");
    assert.equal((await completeStock(archiveJob, {
      customers: {
        view: "archiveOrders",
        items: [
          {
            documentId: archivedDocId,
            documentType: "workOrder",
            number: "НФНФ-010500",
            date: "2026-12-18T12:00:00",
            status: "Завершен",
            cancelled: false,
            unposted: false,
            isLegalEntity: false,
            customerId: randomUUID(),
            customerName: "Lada 2109 | А111АА163",
            contractId: "",
            contractName: "",
            vehicleName: "Lada 2109 | А111АА163",
            responsibleFio: "Мусин Максим Владимирович",
            goodsPerformers: ["Белякин Сергей Александрович", "Мусин Максим Владимирович"],
            contactName: "",
            contactPhone: "",
            mileage: 100000,
            total: 15128,
            paidAmount: 15128,
            amountDue: 0,
            paymentStatus: "paid",
            goodsCount: 2,
            worksCount: 0,
          },
          {
            documentId: randomUUID(),
            documentType: "workOrder",
            number: "НФНФ-010501",
            date: "2026-12-18T11:00:00",
            status: "Завершен",
            cancelled: false,
            unposted: false,
            isLegalEntity: false,
            customerId: randomUUID(),
            customerName: "Kia Rio | В222ВВ163",
            contractId: "",
            contractName: "",
            vehicleName: "Kia Rio | В222ВВ163",
            responsibleFio: "Мусин Максим Владимирович",
            goodsPerformers: ["Мусин Максим Владимирович"],
            contactName: "",
            contactPhone: "",
            mileage: 50000,
            total: 5000,
            paidAmount: 5000,
            amountDue: 0,
            paymentStatus: "paid",
            goodsCount: 1,
            worksCount: 0,
          },
        ],
        hasMore: false,
        offset: 0,
        limit: 20,
        totalCount: 2,
      },
    })).status, 200);
    const archiveRes = await pendingArchive;
    assert.equal(archiveRes.status, 200);
    const archiveJson = await archiveRes.json();
    assert.equal(archiveJson.items.length, 1);
    assert.equal(archiveJson.items[0].documentId, archivedDocId);
    assert.equal(archiveJson.items[0].total, 15128);
  });
});
