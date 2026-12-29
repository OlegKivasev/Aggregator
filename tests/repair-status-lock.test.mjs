import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

function cookieHeader(response) {
  const list = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie")].filter(Boolean);
  return list.map((item) => item.split(";", 1)[0]).join("; ");
}

async function withServer(check) {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-status-lock-"));
  const dbPath = join(dir, "garage.sqlite");
  const prevDb = process.env.GARAGE_DB_PATH;
  const prevSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const secret = "onec-status-lock-test-secret-1234567890";
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;

  const start = async () => {
    const auth = new UserAuthService(dbPath, "Администратор", "admin-pass-123");
    const server = createAggregatorServer({
      application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
      publicDir: resolve("src/frontend"),
      auth,
    });
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    return {
      auth,
      server,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      async stop() {
        auth.close();
        server.closeAllConnections();
        await new Promise((res) => server.close(res));
      },
    };
  };

  let cur = await start();
  try {
    await check({
      secret,
      get baseUrl() { return cur.baseUrl; },
      async restart() {
        await cur.stop();
        cur = await start();
      },
    });
  } finally {
    await cur.stop();
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    if (prevSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = prevSecret;
    await rm(dir, { recursive: true, force: true });
  }
}

test("admin can selectively lock/unlock a repair order status and employees are blocked across all status mutation endpoints", async () => {
  await withServer(async (ctx) => {
    const adminLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = cookieHeader(adminLogin);

    // Create a position that allows full status changes and order editing.
    const posRes = await fetch(`${ctx.baseUrl}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "Мастер-приёмщик",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canChangeRepairStatus: true,
        repairSettings: {
          statuses: ["В работе", "Готов к проверке", "Готов к отправке", "Проблемный"],
          showStatus: true,
          showAssignee: true,
          allowedStatusTargets: ["В работе", "Готов к проверке", "Готов к отправке", "Проблемный"],
          orderRestrictions: { canEditOrders: true, canEditOrderHeader: true },
        },
      }),
    });
    assert.equal(posRes.status, 201);
    const posId = (await posRes.json()).position.id;

    // Create employee with 1C user assigned.
    const empRes = await fetch(`${ctx.baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Петров Иван",
        password: "petrov-password",
        permissions: ["repairs"],
        positionId: posId,
        oneCUser: { id: randomUUID(), name: "Петров И." },
      }),
    });
    assert.equal(empRes.status, 201);

    const empLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Петров Иван", password: "petrov-password" }),
    });
    assert.equal(empLogin.status, 200);
    const empCookie = cookieHeader(empLogin);

    // Import two repair orders from 1C.
    const lockedId = randomUUID();
    const normalId = randomUUID();
    for (const [docId, num, status] of [
      [lockedId, "ЗН-0001", "Проблемный"],
      [normalId, "ЗН-0002", "В работе"],
    ]) {
      const imp = await fetch(`${ctx.baseUrl}/api/integration/1c/repairs`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.secret}`,
        },
        body: JSON.stringify({
          documentId: docId,
          number: num,
          date: "2026-12-29T10:00:00",
          vehicleName: "Lada Vesta",
          status,
          counterpartyName: "ООО Тест",
        }),
      });
      assert.equal(imp.status, 200);
    }

    // Employee CANNOT lock a repair status (403).
    const empLockAttempt = await fetch(`${ctx.baseUrl}/api/repairs/${lockedId}/status-lock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({ locked: true }),
    });
    assert.equal(empLockAttempt.status, 403);

    // Admin locks status on lockedId.
    const lockRes = await fetch(`${ctx.baseUrl}/api/repairs/${lockedId}/status-lock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ locked: true }),
    });
    assert.equal(lockRes.status, 200);
    const lockJson = await lockRes.json();
    assert.equal(lockJson.statusLocked, true);
    assert.equal(lockJson.statusLock.lockedByFio, "Администратор");

    // Re-importing the card from 1C preserves the lock!
    const reimp = await fetch(`${ctx.baseUrl}/api/integration/1c/repairs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ctx.secret}`,
      },
      body: JSON.stringify({
        documentId: lockedId,
        number: "ЗН-0001",
        date: "2026-12-29T10:00:00",
        vehicleName: "Lada Vesta",
        status: "Проблемный",
        counterpartyName: "ООО Тест",
      }),
    });
    assert.equal(reimp.status, 200);

    // Lock persists across server restart!
    await ctx.restart();

    // GET /api/repairs marks lockedId with statusLocked: true and leaves normalId unlocked.
    const listRes = await fetch(`${ctx.baseUrl}/api/repairs`, {
      headers: { Cookie: empCookie },
    });
    assert.equal(listRes.status, 200);
    const { repairs } = await listRes.json();
    const lockedCard = repairs.find((r) => r.documentId === lockedId);
    const normalCard = repairs.find((r) => r.documentId === normalId);
    assert.equal(lockedCard?.statusLocked, true);
    assert.equal(normalCard?.statusLocked, undefined);

    // 1. Employee blocked on POST /api/repairs/:id/status
    const directStatus = await fetch(`${ctx.baseUrl}/api/repairs/${lockedId}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({ status: "В работе" }),
    });
    assert.equal(directStatus.status, 403);
    assert.match((await directStatus.json()).message, /заблокирован администратором/i);

    // 2. Employee blocked on POST /api/repairs/:id/apply when changing header.status
    const applyStatus = await fetch(`${ctx.baseUrl}/api/repairs/${lockedId}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({ header: { status: "В работе" } }),
    });
    assert.equal(applyStatus.status, 403);
    assert.match((await applyStatus.json()).message, /заблокирован администратором/i);

    // 3. Employee blocked on POST /api/repairs/documents (setState)
    const setStateRes = await fetch(`${ctx.baseUrl}/api/repairs/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({
        operation: "setState",
        documentId: lockedId,
        workOrder: true,
        archive: false,
        stateId: randomUUID(),
        stateName: "В работе",
        version: "1",
      }),
    });
    assert.equal(setStateRes.status, 403);
    assert.match((await setStateRes.json()).message, /заблокирован администратором/i);

    // 4. Employee blocked on POST /api/repairs/documents (batchSetState) if any target is locked
    const batchRes = await fetch(`${ctx.baseUrl}/api/repairs/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie },
      body: JSON.stringify({
        operation: "batchSetState",
        targets: [
          { id: normalId, workOrder: true, archive: false },
          { id: lockedId, workOrder: true, archive: false },
        ],
        stateName: "В работе",
      }),
    });
    assert.equal(batchRes.status, 403);
    assert.match((await batchRes.json()).message, /заблокирован администратором/i);

    // Admin unlocks status -> list reflects unlocked state.
    const unlockRes = await fetch(`${ctx.baseUrl}/api/repairs/${lockedId}/status-lock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ locked: false }),
    });
    assert.equal(unlockRes.status, 200);
    assert.equal((await unlockRes.json()).statusLocked, false);

    const listAfterUnlock = await (await fetch(`${ctx.baseUrl}/api/repairs`, {
      headers: { Cookie: empCookie },
    })).json();
    assert.equal(listAfterUnlock.repairs.find((r) => r.documentId === lockedId)?.statusLocked, undefined);
  });
});
