import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import {
  parseDailyReportActionRequest,
  parseDailyReportSaveRequest,
  parseDailyReportsRequest,
  parsePersonnelResult,
  validatePersonnelResponse,
} from "../src/backend/personnel/personnel-contract.ts";

const integration = "/api/integration/1c/nomenclature";
const adminPassword = "admin-password";

test("daily report contract parsers validate list, get, save, and action payloads", () => {
  assert.deepEqual(parseDailyReportsRequest("/api/daily-reports/lookups", new URLSearchParams()), {
    view: "dailyReportsLookups",
  });

  const empId = randomUUID();
  const authorId = randomUUID();
  const shiftId = randomUUID();
  const docId = randomUUID();

  const listReq = parseDailyReportsRequest("/api/daily-reports/list", new URLSearchParams({
    from: "2026-12-01",
    to: "2026-12-31",
    employeeId: empId,
    authorId,
    workShiftId: shiftId,
    search: "Киреев",
    sortBy: "reportDate",
    sortDir: "asc",
    offset: "10",
    limit: "25",
    tail: "1",
  }));
  assert.deepEqual(listReq, {
    view: "dailyReportsList",
    from: "2026-12-01",
    to: "2026-12-31",
    reportDate: "",
    employeeId: empId,
    authorId,
    workShiftId: shiftId,
    search: "Киреев",
    sortBy: "reportDate",
    sortDir: "asc",
    offset: 10,
    limit: 25,
    tail: true,
  });

  assert.deepEqual(parseDailyReportsRequest(`/api/daily-reports/${docId}`, new URLSearchParams()), {
    view: "dailyReportGet",
    id: docId,
  });

  const saveReq = parseDailyReportSaveRequest({
    reportDate: "2026-12-26",
    workShiftId: shiftId,
    post: true,
    rows: [
      { employeeId: empId, startTime: "09:00", endTime: "14:00", durationText: "05:00" },
    ],
  }, { name: "Администратор" });
  assert.equal(saveReq.view, "dailyReportSave");
  assert.equal(saveReq.post, true);
  assert.equal(saveReq.rows.length, 1);

  // End time < start time rejected
  assert.throws(() => parseDailyReportSaveRequest({
    reportDate: "2026-12-26",
    post: true,
    rows: [{ employeeId: empId, startTime: "18:00", endTime: "09:00" }],
  }, { name: "Администратор" }), /меньше времени начала/);

  // Empty start time rejected when posting
  assert.throws(() => parseDailyReportSaveRequest({
    reportDate: "2026-12-26",
    post: true,
    rows: [{ employeeId: empId, startTime: "", endTime: "" }],
  }, { name: "Администратор" }), /Заполните время/);

  const actionReq = parseDailyReportActionRequest({
    docId,
    command: "unpost",
  }, { name: "Администратор" });
  assert.equal(actionReq.view, "dailyReportAction");
  assert.equal(actionReq.command, "unpost");

  const listResult = parsePersonnelResult({
    view: "dailyReportsList",
    offset: 0,
    limit: 50,
    totalCount: 1,
    hasMore: false,
    sortBy: "reportDate",
    sortDir: "asc",
    items: [
      {
        id: docId,
        number: "000000001",
        date: "2026-12-26T10:00:00",
        reportDate: "2026-12-26",
        weekdayNumber: 6,
        weekdayName: "Суббота",
        posted: true,
        deletionMark: false,
        workShiftId: shiftId,
        workShiftName: "Основная смена",
        warehouseName: "Основной склад (ИП КИВАСЁВ)",
        authorId,
        authorName: "Кивасёв Олег",
        employeesText: "Киреев Андрей Александрович",
        rowsCount: 1,
        minSeconds: 18000,
        maxSeconds: 18000,
        normSeconds: 32400,
        hoursText: "5",
        isDeviation: true,
      },
    ],
  });
  validatePersonnelResponse(listReq, listResult);
});

test("HTTP /api/daily-reports/* enforces position RBAC, v55 worker gate, and Server-Timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "daily-reports-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  const auth = new UserAuthService(dbPath, "Администратор", adminPassword);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const shiftId = randomUUID();
  const empId = randomUUID();
  const authorId = randomUUID();
  const docId = randomUUID();

  try {
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const login = async (fio, password) => {
      const r = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ fio, password }),
      });
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie").split(";")[0];
    };

    const adminCookie = await login("Администратор", adminPassword);

    // 1. Unauthenticated -> 401
    const unauthRes = await fetch(`${base}/api/daily-reports/lookups`);
    assert.equal(unauthRes.status, 401);

    // 2. Create two positions: "Без отчётов" and "Отчёты просмотр" (without personnel permission!)
    const createPos = async (name, dailyReportsSettings) => {
      const r = await fetch(`${base}/api/users/positions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
        body: JSON.stringify({
          name,
          hideArticle: false,
          hideBrand: false,
          dailyReportsSettings,
        }),
      });
      assert.equal(r.status, 201);
      const { position } = await r.json();
      return position;
    };

    const posHidden = await createPos("Без ежедневных отчётов", {
      canView: false, canCreateEdit: false, canUnpost: false, canDeletionMark: false,
    });
    const posViewOnly = await createPos("Ежедневные отчёты просмотр", {
      canView: true, canCreateEdit: false, canUnpost: false, canDeletionMark: false,
    });
    assert.deepEqual(posViewOnly.dailyReportsSettings, {
      canView: true, canCreateEdit: false, canUnpost: false, canDeletionMark: false,
    });

    const createUser = async (fio, positionId) => {
      const r = await fetch(`${base}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
        body: JSON.stringify({ fio, password: "user-pass-1", permissions: ["markup"], positionId }),
      });
      assert.equal(r.status, 201);
    };
    await createUser("Сотрудник Без Отчётов", posHidden.id);
    await createUser("Сотрудник Просмотр", posViewOnly.id);

    const hiddenCookie = await login("Сотрудник Без Отчётов", "user-pass-1");
    const viewOnlyCookie = await login("Сотрудник Просмотр", "user-pass-1");

    // 3. No canView -> 403
    const deniedList = await fetch(`${base}/api/daily-reports/list`, { headers: { Cookie: hiddenCookie } });
    assert.equal(deniedList.status, 403);

    // 4. View-only cannot save / post / unpost / delete -> 403
    const deniedSave = await fetch(`${base}/api/daily-reports/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: viewOnlyCookie, Origin: base },
      body: JSON.stringify({ reportDate: "2026-12-30", post: true, rows: [] }),
    });
    assert.equal(deniedSave.status, 403);

    for (const command of ["post", "unpost", "toggleDeletionMark"]) {
      const deniedAct = await fetch(`${base}/api/daily-reports/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: viewOnlyCookie, Origin: base },
        body: JSON.stringify({ docId, command }),
      });
      assert.equal(deniedAct.status, 403);
    }

    // 5. Wrong HTTP method -> 405
    const wrongMethod = await fetch(`${base}/api/daily-reports/list`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: "{}",
    });
    assert.equal(wrongMethod.status, 405);

    // 6. Enable 1C integration and verify worker version gate: v54 -> 503, v55 -> 200
    const tokenRes = await fetch(`${base}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({}),
    });
    assert.equal(tokenRes.status, 200);
    const { token } = await tokenRes.json();

    // Poll with v54 -> should reject dailyReportsLookups with 503 (needs v55)
    await fetch(`${base}${integration}/requests?waitSeconds=0&stock=54`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const oldWorkerRes = await fetch(`${base}/api/daily-reports/lookups`, {
      headers: { Cookie: viewOnlyCookie },
    });
    assert.equal(oldWorkerRes.status, 503);

    // Poll with v55 and complete lookups
    await fetch(`${base}${integration}/requests?waitSeconds=0&stock=55`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const lookupsPromise = fetch(`${base}/api/daily-reports/lookups`, {
      headers: { Cookie: viewOnlyCookie },
    });
    const pollRes = await fetch(`${base}${integration}/requests?waitSeconds=5&stock=55`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pollRes.status, 200);
    const { request: job } = await pollRes.json();
    assert.equal(job.options?.personnel?.view, "dailyReportsLookups");

    const postRes = await fetch(`${base}${integration}/stock-results`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel: {
          view: "dailyReportsLookups",
          defaultWorkShiftId: shiftId,
          workShifts: [{ id: shiftId, name: "Основная смена", warehouseName: "Основной склад" }],
          employees: [{ id: empId, name: "Слепышева Елена Сергеевна", groupName: "Сотрудники магазина" }],
          authors: [{ id: authorId, name: "Кивасёв Олег" }],
        },
      }),
    });
    assert.equal(postRes.status, 200);

    const okRes = await lookupsPromise;
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get("server-timing") || "", /daily-reports;dur=.*desc="dailyReportsLookups"/);
    const okData = await okRes.json();
    assert.equal(okData.defaultWorkShiftId, shiftId);
    assert.equal(okData.employees.length, 1);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
