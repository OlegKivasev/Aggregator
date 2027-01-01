import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { TaskService } from "../src/backend/tasks/task-store.ts";

const adminPassword = "admin-password";
const employeePassword = "employee-password";

test("TaskService manages checklists, done/not_done/todo toggling, shared completion, comments, and RBAC", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-unit-"));
  const admin = { id: "u-admin", fio: "Кивасёв Олег", isAdmin: true, permissions: [] };
  const emp1 = { id: "u-emp1", fio: "Петров Иван", isAdmin: false, permissions: ["repairs"] };
  const emp2 = { id: "u-emp2", fio: "Сидоров Павел", isAdmin: false, permissions: ["repairs"] };

  const service = new TaskService(join(dir, "tasks.sqlite"), {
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
    // Admin creates task for emp1 with 2 checklist items
    const t = service.createTask(admin, {
      title: "Подготовить Camry к выдаче",
      description: "Проверить всё по списку перед звонком клиенту",
      priority: "high",
      targetMode: "user",
      assigneeUserIds: [emp1.id],
      checklist: ["Помыть кузов", "Проверить давление в шинах"],
    });
    assert.equal(t.assignedByAdmin, true);
    assert.equal(t.checklistTotal, 2);
    assert.equal(t.checklistDone, 0);

    // Employee opens task -> seenAt recorded
    const empDetail = service.getTaskDetail(emp1, t.id);
    assert.ok(empDetail.myAssignee.seenAt !== null);

    // Employee toggles checklist item 1
    const afterCl = service.toggleChecklistItem(emp1, t.id, t.checklist[0].id);
    assert.equal(afterCl.item.checklistDone, 1);

    // Employee marks task NOT DONE with reason
    const notDone = service.setTaskStatus(emp1, t.id, "not_done", "Не работает мойка");
    assert.equal(notDone.item.myAssignee.status, "not_done");
    assert.equal(notDone.item.myAssignee.statusNote, "Не работает мойка");

    // Employee later completes it (done), then toggles back to todo
    const doneRes = service.setTaskStatus(emp1, t.id, "done", "Готово");
    assert.equal(doneRes.item.myAssignee.status, "done");
    const todoRes = service.setTaskStatus(emp1, t.id, "todo", "");
    assert.equal(todoRes.item.myAssignee.status, "todo");

    // Employee cannot delete admin task
    assert.throws(() => service.deleteTask(emp1, t.id), (err) => err.statusCode === 403);

    // Shared group task by position: emp1 marks done -> updates both emp1 and emp2
    const shared = service.createTask(admin, {
      title: "Принять поставку фильтров",
      targetMode: "position",
      targetPositionId: "pos-mech",
      completionMode: "shared",
    });
    assert.equal(shared.assigneeCount, 2);
    const sharedDone = service.setTaskStatus(emp1, shared.id, "done", "Принято на склад");
    assert.equal(sharedDone.item.myAssignee.status, "done");
    assert.equal(service.getTaskDetail(admin, shared.id).doneAssigneeCount, 2);
    const emp2View = service.getTaskDetail(emp2, shared.id);
    assert.equal(emp2View.myAssignee.status, "done");
    assert.equal(emp2View.myAssignee.statusChangedByFio, emp1.fio);
  } finally {
    service.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("HTTP /api/tasks/* enforces RBAC, supports checklist/comments, and pushes status over unified SSE stream", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-http-"));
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
    const empRes = await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Механик Смирнов", password: employeePassword, permissions: ["repairs"] }),
    });
    const empUser = (await empRes.json()).user;
    const empCookie = await login("Механик Смирнов", employeePassword);

    // Employee forbidden from assigning to others or viewing assigned/all
    assert.equal((await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ title: "Чужая", targetMode: "all" }),
    })).status, 403);
    assert.equal((await fetch(`${base}/api/tasks?scope=assigned`, { headers: { Cookie: empCookie } })).status, 403);

    // Admin opens single unified SSE stream to catch live task status update
    const sseController = new AbortController();
    const sseResponse = await fetch(`${base}/api/reminders/stream`, {
      headers: { Cookie: adminCookie },
      signal: sseController.signal,
    });
    assert.equal(sseResponse.status, 200);
    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = "";
    const waitSse = async (type, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const idx = sseBuf.indexOf("\n\n");
        if (idx >= 0) {
          const chunk = sseBuf.slice(0, idx);
          sseBuf = sseBuf.slice(idx + 2);
          const line = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (line) {
            const parsed = JSON.parse(line.slice(6));
            if (parsed.type === type) return parsed;
          }
          continue;
        }
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
      }
      throw new Error(`Timed out waiting for SSE ${type}`);
    };
    await waitSse("connected");

    // Admin assigns task with checklist to employee
    const createRes = await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        title: "Проверить стенд развала",
        targetMode: "user",
        assigneeUserIds: [empUser.id],
        checklist: ["Калибровка датчиков", "Очистка мишеней"],
      }),
    });
    assert.equal(createRes.status, 201);
    const task = (await createRes.json()).item;

    // Employee marks task NOT DONE with reason -> Admin gets live task_status_notification over SSE!
    const statusRes = await fetch(`${base}/api/tasks/${task.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ status: "not_done", note: "Требуется калибровочный ключ" }),
    });
    assert.equal(statusRes.status, 200);
    const notif = await waitSse("task_status_notification");
    assert.equal(notif.status, "not_done");
    assert.equal(notif.note, "Требуется калибровочный ключ");
    sseController.abort();

    // Employee adds comment
    const commRes = await fetch(`${base}/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: empCookie, Origin: base },
      body: JSON.stringify({ body: "Ключ заказал у поставщика" }),
    });
    assert.equal(commRes.status, 201);
    const commDetail = (await commRes.json()).item;
    assert.ok(commDetail.comments.some((c) => c.body === "Ключ заказал у поставщика"));
  } finally {
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
