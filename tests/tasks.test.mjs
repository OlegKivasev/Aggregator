import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import {
  buildSamaraMs,
  clampToWorkHours,
  computeNextNagAt,
  computeNextRecurrenceAt,
  formatReminderSummary,
  getSamaraParts,
} from "../src/backend/tasks/task-schedule.ts";
import { TaskService } from "../src/backend/tasks/task-store.ts";

const adminPassword = "admin-password";
const employeePassword = "employee-password";

test("task reminder schedule computes work-hours clamping, custom nagging, and recurrence in Europe/Samara", () => {
  const monday21 = buildSamaraMs(2027, 1, 4, 21, 15);
  const clamped = clampToWorkHours(monday21, true);
  const cp = getSamaraParts(clamped);
  assert.equal(cp.day, 5);
  assert.equal(cp.hour, 8);
  assert.equal(cp.minute, 0);
  assert.equal(clampToWorkHours(monday21, false), monday21);

  const monday1930 = buildSamaraMs(2027, 1, 4, 19, 30);
  const np = getSamaraParts(computeNextNagAt(monday1930, 45, true));
  assert.equal(np.day, 5);
  assert.equal(np.hour, 8);

  const fri10 = buildSamaraMs(2027, 1, 8, 10, 0);
  const wp = getSamaraParts(computeNextRecurrenceAt(
    { kind: "weekdays", interval: 1, unit: "days", weekdays: [], monthDay: null, time: "09:00", endAt: null },
    fri10,
    fri10,
  ));
  assert.equal(wp.day, 11);
  assert.equal(wp.isoWeekday, 1);

  const jan31 = buildSamaraMs(2027, 1, 31, 9, 0);
  const mp = getSamaraParts(computeNextRecurrenceAt(
    { kind: "monthly", interval: 1, unit: "months", weekdays: [], monthDay: 31, time: "09:00", endAt: null },
    jan31,
    buildSamaraMs(2027, 1, 31, 10, 0),
  ));
  assert.equal(mp.month, 2);
  assert.equal(mp.day, 28);

  const afterComp = computeNextRecurrenceAt(
    { kind: "after_completion", interval: 90, unit: "minutes", weekdays: [], monthDay: null, time: null, endAt: null },
    jan31,
    buildSamaraMs(2027, 1, 4, 12, 0),
  );
  assert.equal(afterComp, buildSamaraMs(2027, 1, 4, 13, 30));

  const sum = formatReminderSummary(
    true,
    { kind: "weekly", interval: 1, unit: "weeks", weekdays: [1, 3, 5], monthDay: null, time: "09:30", endAt: null },
    45,
    true,
    true,
  );
  assert.match(sum, /Пн, Ср, Пт/);
  assert.match(sum, /45 мин/);
});

test("TaskService integrates quiet tasks, checklists, done/not_done toggling, login/nagging reminders, and recurring cycle reset", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-unified-unit-"));
  let fakeNow = buildSamaraMs(2027, 1, 4, 9, 0);
  const admin = { id: "u-admin", fio: "Кивасёв Олег", isAdmin: true, permissions: [] };
  const emp1 = { id: "u-emp1", fio: "Петров Иван", isAdmin: false, permissions: ["repairs"] };
  const emp2 = { id: "u-emp2", fio: "Сидоров Павел", isAdmin: false, permissions: ["repairs"] };

  const service = new TaskService(join(dir, "tasks.sqlite"), {
    now: () => fakeNow,
    tickIntervalMs: 0,
    getAssigneesCatalog: () => ({
      users: [
        { id: admin.id, fio: admin.fio, isAdmin: true, positionId: null, online: true },
        { id: emp1.id, fio: emp1.fio, isAdmin: false, positionId: "pos-mech", online: true },
        { id: emp2.id, fio: emp2.fio, isAdmin: false, positionId: "pos-mech", online: false },
      ],
      positions: [{ id: "pos-mech", name: "Автомеханик" }],
    }),
  });

  try {
    // 1. Quiet task (reminder OFF) -> never pops up on login!
    const quiet = service.createTask(admin, {
      title: "Разобрать стеллаж фильтров",
      targetMode: "user",
      assigneeUserIds: [emp1.id],
      reminder: { enabled: false },
    });
    assert.equal(quiet.reminder.enabled, false);
    assert.equal(service.collectAndMarkDue(emp1, "login").items.length, 0);

    // 2. Task WITH reminder (every 30 min, work hours, show on login, checklist)
    const reminded = service.createTask(admin, {
      title: "Проверить подъёмник №2",
      priority: "high",
      targetMode: "user",
      assigneeUserIds: [emp1.id],
      checklist: ["Уровень масла", "Тросы"],
      reminder: {
        enabled: true,
        startAt: fakeNow,
        showOnLogin: true,
        nagIntervalMinutes: 30,
        workHoursOnly: true,
      },
    });
    assert.equal(reminded.reminder.enabled, true);

    // Login digest returns ONLY the task with reminder enabled!
    const dueLogin = service.collectAndMarkDue(emp1, "login");
    assert.equal(dueLogin.shouldOpenModal, true);
    assert.equal(dueLogin.items.length, 1);
    assert.equal(dueLogin.items[0].id, reminded.id);
    assert.equal(dueLogin.items[0].myAssignee.nextRemindAt, fakeNow + 30 * 60_000);

    // F5 5 minutes later -> NOT shown again
    fakeNow += 5 * 60_000;
    assert.equal(service.collectAndMarkDue(emp1, "session").items.length, 0);

    // 25 more minutes -> nagging fires
    fakeNow += 25 * 60_000;
    const dueNag = service.collectAndMarkDue(emp1, "poll");
    assert.equal(dueNag.items.length, 1);
    assert.equal(dueNag.items[0].myAssignee.nagCount, 1);

    // Employee marks quiet task NOT DONE with reason, then DONE, then back to TODO
    const nd = service.setTaskStatus(emp1, quiet.id, "not_done", "Нет времени");
    assert.equal(nd.item.myAssignee.status, "not_done");
    assert.equal(nd.item.myAssignee.statusNote, "Нет времени");
    assert.equal(service.setTaskStatus(emp1, quiet.id, "done", "Сделал").item.myAssignee.status, "done");
    assert.equal(service.setTaskStatus(emp1, quiet.id, "todo", "").item.myAssignee.status, "todo");

    // Employee cannot delete admin task
    assert.throws(() => service.deleteTask(emp1, quiet.id), (err) => err.statusCode === 403);

    // 3. Shared recurring task with checklist -> completing reschedules AND resets checklist!
    const recurring = service.createTask(admin, {
      title: "Ежедневная уборка ремзоны",
      targetMode: "position",
      targetPositionId: "pos-mech",
      completionMode: "shared",
      checklist: ["Вынести мусор", "Выключить компрессор"],
      reminder: {
        enabled: true,
        startAt: fakeNow,
        recurrence: { kind: "daily", interval: 1, unit: "days", time: "18:00" },
      },
    });
    service.toggleChecklistItem(emp1, recurring.id, recurring.checklist[0].id, true);
    assert.equal(service.getTaskDetail(admin, recurring.id).checklistDone, 1);

    const comp = service.setTaskStatus(emp1, recurring.id, "done", "Убрано");
    assert.ok(comp.rescheduledTo > fakeNow);
    const afterCycle = service.getTaskDetail(admin, recurring.id);
    assert.equal(afterCycle.checklistDone, 0, "Checklist must reset for next recurring cycle");
    assert.equal(afterCycle.assignees.every((a) => a.status === "todo"), true);
    assert.ok(service.getSummary(admin).unreadNotificationsCount >= 1);
  } finally {
    service.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("HTTP /api/tasks/* enforces RBAC, snooze lock, required comment, and unified live SSE push", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-unified-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;

  const auth = new UserAuthService(dbPath, "Администратор", adminPassword);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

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

    assert.equal((await fetch(`${base}/api/tasks`)).status, 401);

    const adminCookie = await login("Администратор", adminPassword);
    const empPosRes = await fetch(`${base}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ name: "Менеджер", permissions: ["repairs", "tasks"], hideArticle: false, hideBrand: false }),
    });
    assert.equal(empPosRes.status, 201);
    const empPos = (await empPosRes.json()).position;

    const mechPosRes = await fetch(`${base}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ name: "Автомеханик", permissions: ["repairs"], hideArticle: false, hideBrand: false }),
    });
    assert.equal(mechPosRes.status, 201);
    const mechPos = (await mechPosRes.json()).position;

    const empRes = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Механик Смирнов", password: employeePassword, positionId: empPos.id }),
    });
    const empUser = (await empRes.json()).user;
    const empCookie = await login("Механик Смирнов", employeePassword);

    const noTasksRes = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Автомеханик Без Задач", password: employeePassword, positionId: mechPos.id }),
    });
    assert.equal(noTasksRes.status, 201);
    const noTasksUser = (await noTasksRes.json()).user;
    const noTasksCookie = await login("Автомеханик Без Задач", employeePassword);

    // Auto-mechanic without "tasks" permission gets 403 on all /api/tasks/* AND /api/batteries/* endpoints
    for (const p of ["/api/tasks", "/api/tasks/summary", "/api/tasks/due", "/api/tasks/stream"]) {
      assert.equal((await fetch(`${base}${p}`, { headers: { Cookie: noTasksCookie } })).status, 403, `Expected 403 on ${p} for mechanic without tasks`);
    }
    assert.equal((await fetch(`${base}/api/batteries/document-context`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: noTasksCookie, Origin: base },
      body: JSON.stringify({ documentType: "workOrder", documentId: "11111111-1111-4111-8111-111111111111", productIds: [] }),
    })).status, 403, "Auto-mechanic without sales/nomenclature/canEditOrders must get 403 on /api/batteries/*");

    // Assignees catalog must EXCLUDE auto-mechanics & positions without "tasks" permission
    const assigneesBody = await (await fetch(`${base}/api/tasks/assignees`, { headers: { Cookie: adminCookie } })).json();
    assert.equal(assigneesBody.users.some((u) => u.id === noTasksUser.id), false, "Mechanic without tasks must not be in assignees");
    assert.equal(assigneesBody.positions.some((p) => p.id === mechPos.id), false, "Position without tasks must not be in assignees");
    assert.equal(assigneesBody.users.some((u) => u.id === empUser.id), true);
    assert.equal(assigneesBody.positions.some((p) => p.id === empPos.id), true);

    // Employee forbidden from assigning to others
    assert.equal((await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ title: "Чужая", targetMode: "all" }),
    })).status, 403);

    // Open single unified SSE stream for employee
    const sseController = new AbortController();
    const sseResponse = await fetch(`${base}/api/tasks/stream`, {
      headers: { Cookie: empCookie },
      signal: sseController.signal,
    });
    assert.equal(sseResponse.status, 200);
    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const waitSse = async (type, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const idx = buf.indexOf("\n\n");
        if (idx >= 0) {
          const chunk = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (line) {
            const parsed = JSON.parse(line.slice(6));
            if (parsed.type === type) return parsed;
          }
          continue;
        }
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
      throw new Error(`Timed out waiting for SSE ${type}`);
    };
    await waitSse("connected");

    // Admin creates urgent task with non-snoozable reminder + required comment due NOW
    const createRes = await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        title: "Срочно сверить VIN",
        priority: "urgent",
        targetMode: "user",
        assigneeUserIds: [empUser.id],
        reminder: {
          enabled: true,
          startAt: Date.now() - 1000,
          allowSnooze: false,
          requireComment: true,
          nagIntervalMinutes: 15,
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const task = (await createRes.json()).item;

    // Live due SSE delivered immediately!
    const liveDue = await waitSse("due");
    assert.equal(liveDue.payload.shouldOpenModal, true);
    assert.equal(liveDue.payload.items[0].id, task.id);
    sseController.abort();

    // Snooze rejected (403), empty comment on done rejected (400), done with comment succeeds (200)
    assert.equal((await fetch(`${base}/api/tasks/${task.id}/snooze`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ minutes: 30 }),
    })).status, 403);

    assert.equal((await fetch(`${base}/api/tasks/${task.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ status: "done", note: "" }),
    })).status, 400);

    const okDone = await fetch(`${base}/api/tasks/${task.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ status: "done", note: "VIN проверен" }),
    });
    assert.equal(okDone.status, 200);
    assert.equal((await okDone.json()).item.myAssignee.status, "done");

    // 1 shared task assigned to multiple employees must count as 1 in assignedOpenCount (not N assignees!)
    const emp2Res = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Второй Сотрудник", password: "emp2-password-123", positionId: empPos.id }),
    });
    assert.equal(emp2Res.status, 201);
    const emp3Res = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Третий Сотрудник", password: "emp3-password-123", positionId: empPos.id }),
    });
    assert.equal(emp3Res.status, 201);

    const groupRes = await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        title: "Заказать запчасти на Hover",
        targetMode: "all",
        completionMode: "shared",
      }),
    });
    assert.equal(groupRes.status, 201);
    const groupBody = await groupRes.json();
    assert.equal(groupBody.item.assigneeCount, 3);
    assert.equal(groupBody.summary.assignedOpenCount, 1, "1 task assigned to 3 employees must count as 1, not 3");
  } finally {
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
