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
  formatRecurrenceSummary,
  getSamaraParts,
} from "../src/backend/reminders/reminder-schedule.ts";
import { ReminderService } from "../src/backend/reminders/reminder-store.ts";

const adminPassword = "admin-password";
const employeePassword = "employee-password";

test("reminder schedule engine computes work-hours clamping, custom nagging, and all recurrence rules in Europe/Samara", () => {
  // 2027-01-04 is Monday in Europe/Samara
  const monday21 = buildSamaraMs(2027, 1, 4, 21, 15);
  const clamped = clampToWorkHours(monday21, true);
  const cp = getSamaraParts(clamped);
  assert.equal(cp.year, 2027);
  assert.equal(cp.month, 1);
  assert.equal(cp.day, 5);
  assert.equal(cp.hour, 8);
  assert.equal(cp.minute, 0);

  // Unclamped when workHoursOnly = false
  assert.equal(clampToWorkHours(monday21, false), monday21);

  // Nagging 45 minutes from 19:30 -> 20:15 -> snaps to next morning 08:00 when workHoursOnly = true
  const monday1930 = buildSamaraMs(2027, 1, 4, 19, 30);
  const nagNext = computeNextNagAt(monday1930, 45, true);
  const np = getSamaraParts(nagNext);
  assert.equal(np.day, 5);
  assert.equal(np.hour, 8);
  assert.equal(np.minute, 0);

  // Daily recurrence at 09:00
  const mon0900 = buildSamaraMs(2027, 1, 4, 9, 0);
  const nextDaily = computeNextRecurrenceAt(
    { kind: "daily", interval: 2, unit: "days", weekdays: [], monthDay: null, time: "09:00", endAt: null },
    mon0900,
    buildSamaraMs(2027, 1, 4, 10, 0),
  );
  const dp = getSamaraParts(nextDaily);
  assert.equal(dp.day, 6);
  assert.equal(dp.hour, 9);

  // Weekdays skips Saturday/Sunday (2027-01-08 is Friday)
  const fri10 = buildSamaraMs(2027, 1, 8, 10, 0);
  const nextWeekday = computeNextRecurrenceAt(
    { kind: "weekdays", interval: 1, unit: "days", weekdays: [], monthDay: null, time: "09:00", endAt: null },
    fri10,
    fri10,
  );
  const wp = getSamaraParts(nextWeekday);
  assert.equal(wp.day, 11); // Monday
  assert.equal(wp.isoWeekday, 1);

  // Monthly on 31st clamps cleanly to Feb 28 in non-leap year 2027
  const jan31 = buildSamaraMs(2027, 1, 31, 9, 0);
  const nextMonthly = computeNextRecurrenceAt(
    { kind: "monthly", interval: 1, unit: "months", weekdays: [], monthDay: 31, time: "09:00", endAt: null },
    jan31,
    buildSamaraMs(2027, 1, 31, 10, 0),
  );
  const mp = getSamaraParts(nextMonthly);
  assert.equal(mp.month, 2);
  assert.equal(mp.day, 28);

  // After-completion custom interval (e.g. 90 minutes)
  const afterComp = computeNextRecurrenceAt(
    { kind: "after_completion", interval: 90, unit: "minutes", weekdays: [], monthDay: null, time: null, endAt: null },
    mon0900,
    buildSamaraMs(2027, 1, 4, 12, 0),
  );
  assert.equal(afterComp, buildSamaraMs(2027, 1, 4, 13, 30));

  const summary = formatRecurrenceSummary(
    { kind: "weekly", interval: 1, unit: "weeks", weekdays: [1, 3, 5], monthDay: null, time: "09:30", endAt: null },
    45,
    true,
    true,
  );
  assert.match(summary, /Пн, Ср, Пт/);
  assert.match(summary, /09:30/);
  assert.match(summary, /45 мин/);
});

test("ReminderService handles login/session digest deduplication, nagging advancement, recurring reschedule, and shared completion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reminders-unit-"));
  let fakeNow = buildSamaraMs(2027, 1, 4, 9, 0); // Monday 09:00
  const admin = { id: "u-admin", fio: "Кивасёв Олег", isAdmin: true, permissions: [] };
  const emp1 = { id: "u-emp1", fio: "Петров Иван", isAdmin: false, permissions: ["repairs"] };
  const emp2 = { id: "u-emp2", fio: "Сидоров Павел", isAdmin: false, permissions: ["repairs"] };

  const service = new ReminderService(join(dir, "rem.sqlite"), {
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
    // 1. Admin creates nagging reminder for emp1 (every 30 min, work hours only, show on login)
    const created = service.createReminder(admin, {
      title: "Проверить подъёмник №2",
      body: "Проверить уровень масла и тросы",
      priority: "high",
      targetMode: "user",
      assigneeUserIds: [emp1.id],
      nagIntervalMinutes: 30,
      workHoursOnly: true,
      showOnLogin: true,
      allowSnooze: true,
      dueAt: fakeNow,
    });
    assert.equal(created.assignedByAdmin, true);
    assert.equal(created.recipientCount, 1);

    // 2. Employee logs in -> immediately sees it, next_remind_at advances by 30m
    const dueLogin = service.collectAndMarkDue(emp1, "login");
    assert.equal(dueLogin.shouldOpenModal, true);
    assert.equal(dueLogin.items.length, 1);
    assert.equal(dueLogin.items[0].id, created.id);
    assert.equal(dueLogin.items[0].myRecipient.nextRemindAt, fakeNow + 30 * 60_000);
    assert.ok(dueLogin.items[0].myRecipient.seenAt === fakeNow);

    // 3. Employee refreshes page 5 minutes later (trigger=session) -> NOT shown again!
    fakeNow += 5 * 60_000;
    const dueF5 = service.collectAndMarkDue(emp1, "session");
    assert.equal(dueF5.items.length, 0);

    // 4. 25 more minutes pass (30m total) -> nagging fires again!
    fakeNow += 25 * 60_000;
    const dueNag = service.collectAndMarkDue(emp1, "poll");
    assert.equal(dueNag.items.length, 1);
    assert.equal(dueNag.items[0].myRecipient.nagCount, 1);

    // 5. Next morning (Tuesday 08:30) with same persistent cookie -> session daily digest fires ONCE
    fakeNow = buildSamaraMs(2027, 1, 5, 8, 30);
    const dueNextDay = service.collectAndMarkDue(emp1, "session");
    assert.equal(dueNextDay.items.length, 1);
    assert.equal(dueNextDay.shouldOpenModal, true);

    // 6. Employee tries to delete admin reminder -> 403 Forbidden!
    assert.throws(() => service.deleteReminder(emp1, created.id), (err) => err.statusCode === 403);

    // 7. Admin creates SHARED group reminder by position (emp1 + emp2) with daily recurrence
    const shared = service.createReminder(admin, {
      title: "Убрать ремзону",
      targetMode: "position",
      targetPositionId: "pos-mech",
      completionMode: "shared",
      recurrence: { kind: "daily", interval: 1, unit: "days", time: "18:00" },
      dueAt: fakeNow,
    });
    assert.equal(shared.recipientCount, 2);
    assert.equal(shared.completionMode, "shared");

    // emp1 completes it -> rescheduled for both emp1 and emp2, admin gets creator notification!
    const completed = service.completeReminder(emp1, shared.id, "Убрано");
    assert.ok(completed.rescheduledTo > fakeNow);
    const adminSummary = service.getSummary(admin);
    assert.equal(adminSummary.unreadCreatorNotifications, 1);
    assert.equal(adminSummary.creatorNotifications[0].actorFio, emp1.fio);
  } finally {
    service.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("HTTP /api/reminders/* enforces RBAC, non-snoozable lock, required comment, and live SSE push", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reminders-http-"));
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

    // Unauthenticated rejected
    assert.equal((await fetch(`${base}/api/reminders`)).status, 401);

    const adminCookie = await login("Администратор", adminPassword);

    // Create an employee with ONLY "repairs" permission (proving reminders work for all employees!)
    const createEmpRes = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Механик Иванов", password: employeePassword, permissions: ["repairs"] }),
    });
    assert.equal(createEmpRes.status, 201);
    const empUser = (await createEmpRes.json()).user;
    const empCookie = await login("Механик Иванов", employeePassword);

    // Employee CANNOT assign reminder to admin (403)
    const forbidAssign = await fetch(`${base}/api/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ title: "Чужая задача", targetMode: "all" }),
    });
    assert.equal(forbidAssign.status, 403);

    // Employee CANNOT view scope=assigned or scope=all (403)
    assert.equal((await fetch(`${base}/api/reminders?scope=assigned`, { headers: { Cookie: empCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/reminders?scope=all`, { headers: { Cookie: empCookie } })).status, 403);

    // Employee CAN create, edit, and delete personal reminder
    const selfRes = await fetch(`${base}/api/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ title: "Купить перчатки", nagIntervalMinutes: 120 }),
    });
    assert.equal(selfRes.status, 201);
    const selfItem = (await selfRes.json()).item;
    assert.equal(selfItem.canEdit, true);
    assert.equal(selfItem.canDelete, true);

    const delSelf = await fetch(`${base}/api/reminders/${selfItem.id}`, {
      method: "DELETE",
      headers: { Cookie: empCookie, Origin: base },
    });
    assert.equal(delSelf.status, 200);

    // Open live SSE stream for employee BEFORE admin creates an urgent non-snoozable reminder
    const sseController = new AbortController();
    const sseResponse = await fetch(`${base}/api/reminders/stream`, {
      headers: { Cookie: empCookie },
      signal: sseController.signal,
    });
    assert.equal(sseResponse.status, 200);
    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";
    const readNextEvent = async (matchType, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const idx = sseBuffer.indexOf("\n\n");
        if (idx >= 0) {
          const chunk = sseBuffer.slice(0, idx);
          sseBuffer = sseBuffer.slice(idx + 2);
          const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (dataLine) {
            const parsed = JSON.parse(dataLine.slice(6));
            if (parsed.type === matchType) return parsed;
          }
          continue;
        }
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      throw new Error(`Timed out waiting for SSE event ${matchType}`);
    };

    const connectedEvt = await readNextEvent("connected");
    assert.equal(connectedEvt.type, "connected");

    // Admin assigns urgent, non-snoozable, comment-required reminder due NOW to employee
    const adminCreate = await fetch(`${base}/api/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        title: "Срочно сверить VIN",
        priority: "urgent",
        targetMode: "user",
        assigneeUserIds: [empUser.id],
        allowSnooze: false,
        requireComment: true,
        nagIntervalMinutes: 15,
        dueAt: Date.now() - 1000,
        link: { kind: "repairs", query: "А123ВС" },
      }),
    });
    assert.equal(adminCreate.status, 201);
    const adminTask = (await adminCreate.json()).item;

    // Employee receives live "due" SSE event immediately!
    const liveDue = await readNextEvent("due");
    assert.equal(liveDue.payload.shouldOpenModal, true);
    assert.equal(liveDue.payload.items[0].id, adminTask.id);
    sseController.abort();

    // Employee CANNOT snooze (403), CANNOT delete (403), CANNOT complete without comment (400)
    const snoozeAttempt = await fetch(`${base}/api/reminders/${adminTask.id}/snooze`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ minutes: 30 }),
    });
    assert.equal(snoozeAttempt.status, 403);

    const deleteAttempt = await fetch(`${base}/api/reminders/${adminTask.id}`, {
      method: "DELETE",
      headers: { Cookie: empCookie, Origin: base },
    });
    assert.equal(deleteAttempt.status, 403);

    const emptyCommentComplete = await fetch(`${base}/api/reminders/${adminTask.id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ comment: "" }),
    });
    assert.equal(emptyCommentComplete.status, 400);

    // Completing with comment succeeds!
    const okComplete = await fetch(`${base}/api/reminders/${adminTask.id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ comment: "VIN сверен, всё верно" }),
    });
    assert.equal(okComplete.status, 200);
    const completedData = await okComplete.json();
    assert.equal(completedData.item.myRecipient.status, "completed");
    assert.equal(completedData.item.myRecipient.completionComment, "VIN сверен, всё верно");

    // Admin summary shows unread completion notification
    const adminSum = await (await fetch(`${base}/api/reminders/summary`, { headers: { Cookie: adminCookie } })).json();
    assert.equal(adminSum.summary.unreadCreatorNotifications, 1);
  } finally {
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
