import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveMoneyAccess, type AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { parseMoneyActionRequest, parseMoneyRequest } from "../personnel/personnel-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const MONEY_ACTION_PATH = "/api/money/documents/action";

function assertMoneyActionAllowed(
  user: AuthenticatedUser | null | undefined,
  command: "unpost" | "toggleDeletionMark",
): void {
  if (!user) return; // auth disabled in test harnesses without auth
  if (!user.isAdmin && !user.permissions.includes("money")) {
    throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Деньги».");
  }
  const access = resolveMoneyAccess(user);
  if (command === "unpost" && !access.canUnpost) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Отмена проведения документов в разделе «Деньги» запрещена настройками должности.",
    );
  }
  if (command === "toggleDeletionMark" && !access.canDeletionMark) {
    throw new NomenclatureError(
      403,
      "forbidden",
      "Пометка документов на удаление в разделе «Деньги» запрещена настройками должности.",
    );
  }
}

export async function serveMoney(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  recheckAccess: () => boolean,
  reportError: () => void,
  readCurrentUser?: () => AuthenticatedUser | null,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");

  const isActionPath = url.pathname === MONEY_ACTION_PATH;
  if (isActionPath) {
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
    let payloadRequest;
    if (isActionPath) {
      const current = readCurrentUser?.();
      if (readCurrentUser && !current) {
        throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Деньги».");
      }
      const body = await readJsonBody(request, 8 * 1024);
      payloadRequest = parseMoneyActionRequest(body, {
        name: current?.oneCUser?.name || current?.fio || "",
        oneCUserId: current?.oneCUser?.id,
      });
      if (readCurrentUser) {
        assertMoneyActionAllowed(current, payloadRequest.command);
      }
    } else {
      payloadRequest = parseMoneyRequest(url.pathname, url.searchParams);
    }

    const started = performance.now();
    const result = await service.loadPersonnel(payloadRequest, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Деньги».");
    }
    if (isActionPath && readCurrentUser && payloadRequest.view === "moneyDocumentAction") {
      assertMoneyActionAllowed(readCurrentUser(), payloadRequest.command);
    }
    response.setHeader(
      "Server-Timing",
      `money;dur=${(performance.now() - started).toFixed(1)};desc="${payloadRequest.view}"`,
    );
    serveJson(response, 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout"
        ? "1С не ответила вовремя. Повторите запрос раздела «Деньги»."
        : error.code === "stock_failed"
          ? "Не удалось выполнить операцию в 1С."
          : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось выполнить запрос раздела «Деньги»." });
    }
  } finally {
    response.removeListener("close", abort);
  }
}
