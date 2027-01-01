import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveDailyReportsAccess, type AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  parseDailyReportActionRequest,
  parseDailyReportSaveRequest,
  parseDailyReportsRequest,
} from "../personnel/personnel-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const DAILY_REPORT_SAVE_PATH = "/api/daily-reports/save";
const DAILY_REPORT_ACTION_PATH = "/api/daily-reports/action";

function assertDailyReportsView(user: AuthenticatedUser | null | undefined): void {
  if (!user) return;
  const access = resolveDailyReportsAccess(user);
  if (!access.canView) {
    throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Ежедневные отчёты».");
  }
}

function assertDailyReportsSave(user: AuthenticatedUser | null | undefined): void {
  if (!user) return;
  const access = resolveDailyReportsAccess(user);
  if (!access.canView || !access.canCreateEdit) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Создание и редактирование ежедневных отчётов запрещено настройками должности.",
    );
  }
}

function assertDailyReportsAction(
  user: AuthenticatedUser | null | undefined,
  command: "post" | "unpost" | "toggleDeletionMark",
): void {
  if (!user) return;
  const access = resolveDailyReportsAccess(user);
  if (!access.canView) {
    throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Ежедневные отчёты».");
  }
  if (command === "post" && !access.canCreateEdit) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Проведение ежедневных отчётов запрещено настройками должности.",
    );
  }
  if (command === "unpost" && !access.canUnpost) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Отмена проведения ежедневных отчётов запрещена настройками должности.",
    );
  }
  if (command === "toggleDeletionMark" && !access.canDeletionMark) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Пометка ежедневных отчётов на удаление запрещена настройками должности.",
    );
  }
}

export async function serveDailyReports(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  reportError: () => void,
  readCurrentUser?: () => AuthenticatedUser | null,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");

  const isSavePath = url.pathname === DAILY_REPORT_SAVE_PATH;
  const isActionPath = url.pathname === DAILY_REPORT_ACTION_PATH;
  if (isSavePath || isActionPath) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
  } else if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  try {
    const current = readCurrentUser ? readCurrentUser() : undefined;
    if (readCurrentUser && !current) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Ежедневные отчёты».");
    }

    let payloadRequest;
    if (isSavePath) {
      if (readCurrentUser) assertDailyReportsSave(current);
      const body = await readJsonBody(request, 64 * 1024);
      payloadRequest = parseDailyReportSaveRequest(body, {
        name: current?.oneCUser?.name || current?.fio || "",
        oneCUserId: current?.oneCUser?.id,
      });
    } else if (isActionPath) {
      const body = await readJsonBody(request, 8 * 1024);
      payloadRequest = parseDailyReportActionRequest(body, {
        name: current?.oneCUser?.name || current?.fio || "",
        oneCUserId: current?.oneCUser?.id,
      });
      if (readCurrentUser) assertDailyReportsAction(current, payloadRequest.command);
    } else {
      if (readCurrentUser) assertDailyReportsView(current);
      payloadRequest = parseDailyReportsRequest(url.pathname, url.searchParams);
    }

    const started = performance.now();
    const result = await service.loadPersonnel(payloadRequest, controller.signal);
    if (response.destroyed) return;

    if (readCurrentUser) {
      const freshUser = readCurrentUser();
      if (!freshUser) {
        throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Ежедневные отчёты».");
      }
      if (isSavePath) {
        assertDailyReportsSave(freshUser);
      } else if (isActionPath && payloadRequest.view === "dailyReportAction") {
        assertDailyReportsAction(freshUser, payloadRequest.command);
      } else {
        assertDailyReportsView(freshUser);
      }
    }

    response.setHeader(
      "Server-Timing",
      `daily-reports;dur=${(performance.now() - started).toFixed(1)};desc="${payloadRequest.view}"`,
    );
    serveJson(response, 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout"
        ? "1С не ответила вовремя. Повторите запрос раздела «Ежедневные отчёты»."
        : error.code === "stock_failed"
          ? "Не удалось выполнить операцию в 1С."
          : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось выполнить запрос раздела «Ежедневные отчёты»." });
    }
  } finally {
    response.removeListener("close", abort);
  }
}
