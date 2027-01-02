import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { securityHeaders, serveJson } from "./responses.ts";
import {
  TaskError,
  type CreateTaskInput,
  type TaskPriority,
  type TaskScope,
  type TaskStatus,
} from "../tasks/task-contract.ts";
import type { TaskService } from "../tasks/task-store.ts";

const FALLBACK_DEV_USER: AuthenticatedUser = {
  id: "admin",
  fio: "Администратор",
  isAdmin: true,
  permissions: ["markup", "applicability", "repairs", "nomenclature", "purchasing", "personnel", "sales", "customers", "money"],
};

function requireObjectPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TaskError(400, "Ожидался JSON-объект параметров задачи.");
  }
  return payload as Record<string, unknown>;
}

export async function serveTasks(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: TaskService,
  getCurrentUser?: () => AuthenticatedUser | null,
  onInternalError?: (error: unknown) => void,
): Promise<boolean> {
  if (url.pathname !== "/api/tasks" && !url.pathname.startsWith("/api/tasks/")) {
    return false;
  }

  const user = getCurrentUser ? getCurrentUser() : FALLBACK_DEV_USER;
  if (!user) {
    serveJson(response, 401, { message: "Требуется авторизация." });
    return true;
  }
  if (!user.isAdmin && !user.permissions.includes("tasks")) {
    serveJson(response, 403, { message: "Нет доступа к разделу «Задачи»." });
    return true;
  }

  const method = (request.method ?? "GET").toUpperCase();

  // Unified real-time SSE stream for tasks & their reminders
  if (url.pathname === "/api/tasks/stream") {
    if (method !== "GET") {
      serveJson(response, 405, { message: "Method not allowed" });
      return true;
    }
    response.writeHead(200, {
      ...securityHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const unsubscribe = service.subscribeStream(user, response);
    const cleanup = () => {
      unsubscribe();
      if (!response.writableEnded) {
        try { response.end(); } catch { /* ignore */ }
      }
    };
    request.once("close", cleanup);
    response.once("close", cleanup);
    return true;
  }

  response.setHeader("Cache-Control", "no-store");

  try {
    if (url.pathname === "/api/tasks/assignees") {
      if (method !== "GET") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      serveJson(response, 200, service.listAssigneesFor(user));
      return true;
    }

    if (url.pathname === "/api/tasks/summary") {
      if (method !== "GET") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      serveJson(response, 200, { summary: service.getSummary(user) });
      return true;
    }

    if (url.pathname === "/api/tasks/due") {
      if (method !== "GET" && method !== "POST") {
        serveJson(response, 405, { message: "Method not allowed" });
        return true;
      }
      const rawTrigger = url.searchParams.get("trigger");
      const trigger = rawTrigger === "login" || rawTrigger === "session" || rawTrigger === "poll"
        ? rawTrigger
        : "session";
      serveJson(response, 200, service.collectAndMarkDue(user, trigger));
      return true;
    }

    if (url.pathname === "/api/tasks/notifications/read") {
      if (method !== "POST") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      serveJson(response, 200, service.markNotificationsRead(user));
      return true;
    }

    if (url.pathname === "/api/tasks") {
      if (method === "GET") {
        const scope = (url.searchParams.get("scope") ?? "mine") as TaskScope;
        const status = (url.searchParams.get("status") ?? "") as TaskStatus | "overdue" | "";
        const priority = (url.searchParams.get("priority") ?? "") as TaskPriority | "";
        const assigneeId = url.searchParams.get("assigneeId") ?? "";
        const source = (url.searchParams.get("source") ?? "") as "admin" | "personal" | "";
        const withReminder = (url.searchParams.get("withReminder") ?? "") as "1" | "0" | "";
        const q = url.searchParams.get("q") ?? "";
        serveJson(response, 200, service.listTasks(user, { scope, status, priority, assigneeId, source, withReminder, q }));
        return true;
      }
      if (method === "POST") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя создавать задачи." });
          return true;
        }
        const body = requireObjectPayload(await readJsonBody(request, 64 * 1024));
        const created = service.createTask(user, body as unknown as CreateTaskInput);
        serveJson(response, 201, { item: created, summary: service.getSummary(user) });
        return true;
      }
      serveJson(response, 405, { message: "Method not allowed" });
      return true;
    }

    const statusMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/status$/i.exec(url.pathname);
    if (statusMatch) {
      if (method !== "POST") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      const body = requireObjectPayload(await readJsonBody(request, 16 * 1024));
      const result = service.setTaskStatus(
        user,
        statusMatch[1],
        body.status,
        body.note,
        typeof body.userId === "string" ? body.userId : undefined,
      );
      serveJson(response, 200, result);
      return true;
    }

    const snoozeMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/snooze$/i.exec(url.pathname);
    if (snoozeMatch) {
      if (method !== "POST") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      const rawBody = await readJsonBody(request, 8 * 1024).catch((err) => {
        if (err instanceof RequestBodyError && err.statusCode === 400 && err.message.includes("empty")) return {};
        throw err;
      });
      const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      const result = service.snoozeTask(user, snoozeMatch[1], {
        minutes: typeof body.minutes === "number" ? body.minutes : undefined,
        untilMs: typeof body.untilMs === "number" ? body.untilMs : undefined,
        preset: typeof body.preset === "string" ? body.preset : undefined,
      });
      serveJson(response, 200, result);
      return true;
    }

    const checklistToggleMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/checklist\/([a-f0-9-]{36})\/toggle$/i.exec(url.pathname);
    if (checklistToggleMatch) {
      if (method !== "POST") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      const rawBody = await readJsonBody(request, 8 * 1024).catch((err) => {
        if (err instanceof RequestBodyError && err.statusCode === 400 && err.message.includes("empty")) return {};
        throw err;
      });
      const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      const result = service.toggleChecklistItem(
        user,
        checklistToggleMatch[1],
        checklistToggleMatch[2],
        typeof body.done === "boolean" ? body.done : undefined,
      );
      serveJson(response, 200, result);
      return true;
    }

    const commentsMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/comments$/i.exec(url.pathname);
    if (commentsMatch) {
      if (method !== "POST") { serveJson(response, 405, { message: "Method not allowed" }); return true; }
      const body = requireObjectPayload(await readJsonBody(request, 16 * 1024));
      serveJson(response, 201, service.addComment(user, commentsMatch[1], body.body));
      return true;
    }

    const itemMatch = /^\/api\/tasks\/([a-f0-9-]{36})$/i.exec(url.pathname);
    if (itemMatch) {
      const taskId = itemMatch[1];
      if (method === "GET") {
        serveJson(response, 200, { item: service.getTaskDetail(user, taskId) });
        return true;
      }
      if (method === "PUT") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя редактировать задачи." });
          return true;
        }
        const body = requireObjectPayload(await readJsonBody(request, 64 * 1024));
        const updated = service.updateTask(user, taskId, body as unknown as CreateTaskInput);
        serveJson(response, 200, { item: updated, summary: service.getSummary(user) });
        return true;
      }
      if (method === "DELETE") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя удалять задачи." });
          return true;
        }
        const result = service.deleteTask(user, taskId);
        serveJson(response, 200, { ...result, summary: service.getSummary(user) });
        return true;
      }
      serveJson(response, 405, { message: "Method not allowed" });
      return true;
    }

    serveJson(response, 404, { message: "Маршрут задач не найден." });
    return true;
  } catch (error) {
    if (error instanceof TaskError) {
      serveJson(response, error.statusCode, { message: error.message });
      return true;
    }
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
      return true;
    }
    onInternalError?.(error);
    serveJson(response, 500, { message: "Ошибка обработки задач." });
    return true;
  }
}
