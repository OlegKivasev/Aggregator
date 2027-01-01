import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { securityHeaders, serveJson } from "./responses.ts";
import {
  ReminderError,
  type CreateReminderInput,
  type ReminderPriority,
  type ReminderScope,
} from "../reminders/reminder-contract.ts";
import type { ReminderService } from "../reminders/reminder-store.ts";

const FALLBACK_DEV_USER: AuthenticatedUser = {
  id: "admin",
  fio: "Администратор",
  isAdmin: true,
  permissions: ["markup", "applicability", "repairs", "nomenclature", "purchasing", "personnel", "sales", "customers", "money"],
};

function requireObjectPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ReminderError(400, "Ожидался JSON-объект параметров напоминания.");
  }
  return payload as Record<string, unknown>;
}

export async function serveReminders(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: ReminderService,
  getCurrentUser?: () => AuthenticatedUser | null,
  onInternalError?: (error: unknown) => void,
): Promise<boolean> {
  if (url.pathname !== "/api/reminders" && !url.pathname.startsWith("/api/reminders/")) {
    return false;
  }

  const user = getCurrentUser ? getCurrentUser() : FALLBACK_DEV_USER;
  if (!user) {
    serveJson(response, 401, { message: "Требуется авторизация." });
    return true;
  }

  const method = (request.method ?? "GET").toUpperCase();

  // SSE stream endpoint
  if (url.pathname === "/api/reminders/stream") {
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
        try {
          response.end();
        } catch {
          // ignore
        }
      }
    };
    request.once("close", cleanup);
    response.once("close", cleanup);
    return true;
  }

  response.setHeader("Cache-Control", "no-store");

  try {
    if (url.pathname === "/api/reminders/assignees") {
      if (method !== "GET") {
        serveJson(response, 405, { message: "Method not allowed" });
        return true;
      }
      serveJson(response, 200, service.listAssigneesFor(user));
      return true;
    }

    if (url.pathname === "/api/reminders/summary") {
      if (method !== "GET") {
        serveJson(response, 405, { message: "Method not allowed" });
        return true;
      }
      serveJson(response, 200, { summary: service.getSummary(user) });
      return true;
    }

    if (url.pathname === "/api/reminders/due") {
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

    if (url.pathname === "/api/reminders/events/read") {
      if (method !== "POST") {
        serveJson(response, 405, { message: "Method not allowed" });
        return true;
      }
      serveJson(response, 200, service.markCreatorNotificationsRead(user));
      return true;
    }

    if (url.pathname === "/api/reminders") {
      if (method === "GET") {
        const scope = (url.searchParams.get("scope") ?? "mine") as ReminderScope;
        const priority = (url.searchParams.get("priority") ?? "") as ReminderPriority | "";
        const status = (url.searchParams.get("status") ?? "") as "active" | "overdue" | "snoozed" | "completed" | "";
        const assigneeId = url.searchParams.get("assigneeId") ?? "";
        const source = (url.searchParams.get("source") ?? "") as "admin" | "personal" | "";
        const q = url.searchParams.get("q") ?? "";
        serveJson(response, 200, service.listReminders(user, { scope, priority, status, assigneeId, source, q }));
        return true;
      }
      if (method === "POST") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя создавать напоминания." });
          return true;
        }
        const body = requireObjectPayload(await readJsonBody(request, 64 * 1024));
        const created = service.createReminder(user, body as unknown as CreateReminderInput);
        serveJson(response, 201, { item: created, summary: service.getSummary(user) });
        return true;
      }
      serveJson(response, 405, { message: "Method not allowed" });
      return true;
    }

    const actionMatch = /^\/api\/reminders\/([a-f0-9-]{36})\/(complete|snooze|seen|reopen)$/i.exec(url.pathname);
    if (actionMatch) {
      if (method !== "POST") {
        serveJson(response, 405, { message: "Method not allowed" });
        return true;
      }
      const reminderId = actionMatch[1];
      const action = actionMatch[2];
      if (action === "seen") {
        const item = service.markSeen(user, reminderId);
        serveJson(response, 200, { item, summary: service.getSummary(user) });
        return true;
      }
      const rawBody = await readJsonBody(request, 16 * 1024).catch((err) => {
        if (err instanceof RequestBodyError && err.statusCode === 400 && err.message.includes("empty")) return {};
        throw err;
      });
      const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      if (action === "complete") {
        const result = service.completeReminder(user, reminderId, body.comment);
        serveJson(response, 200, result);
        return true;
      }
      if (action === "snooze") {
        const result = service.snoozeReminder(user, reminderId, {
          minutes: typeof body.minutes === "number" ? body.minutes : undefined,
          untilMs: typeof body.untilMs === "number" ? body.untilMs : undefined,
          preset: typeof body.preset === "string" ? body.preset : undefined,
        });
        serveJson(response, 200, result);
        return true;
      }
      if (action === "reopen") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя возобновлять напоминания." });
          return true;
        }
        const result = service.reopenReminder(user, reminderId);
        serveJson(response, 200, result);
        return true;
      }
    }

    const itemMatch = /^\/api\/reminders\/([a-f0-9-]{36})$/i.exec(url.pathname);
    if (itemMatch) {
      const reminderId = itemMatch[1];
      if (method === "GET") {
        serveJson(response, 200, { item: service.getReminderDetail(user, reminderId) });
        return true;
      }
      if (method === "PUT") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя редактировать напоминания." });
          return true;
        }
        const body = requireObjectPayload(await readJsonBody(request, 64 * 1024));
        const updated = service.updateReminder(user, reminderId, body as unknown as CreateReminderInput);
        serveJson(response, 200, { item: updated, summary: service.getSummary(user) });
        return true;
      }
      if (method === "DELETE") {
        if (!user.isAdmin && user.readOnly) {
          serveJson(response, 403, { message: "В режиме «Только просмотр» нельзя удалять напоминания." });
          return true;
        }
        const result = service.deleteReminder(user, reminderId);
        serveJson(response, 200, { ...result, summary: service.getSummary(user) });
        return true;
      }
      serveJson(response, 405, { message: "Method not allowed" });
      return true;
    }

    serveJson(response, 404, { message: "Маршрут напоминаний не найден." });
    return true;
  } catch (error) {
    if (error instanceof ReminderError) {
      serveJson(response, error.statusCode, { message: error.message });
      return true;
    }
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
      return true;
    }
    onInternalError?.(error);
    serveJson(response, 500, { message: "Ошибка обработки напоминаний." });
    return true;
  }
}
