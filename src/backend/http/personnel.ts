import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  isSalaryPayoutCreatePath,
  parseCreateSalaryPayoutRequest,
  parsePersonnelRequest,
} from "../personnel/personnel-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

export async function servePersonnel(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  recheckAccess: () => boolean,
  reportError: () => void,
  readCurrentUser?: () => AuthenticatedUser | null,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  const isPayoutCreate = isSalaryPayoutCreatePath(url.pathname);
  if (isPayoutCreate) {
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
    let read;
    if (isPayoutCreate) {
      const current = readCurrentUser?.() ?? null;
      if (current && !current.isAdmin && current.readOnly) {
        throw new NomenclatureError(403, "forbidden", "В режиме только просмотра выдача зарплаты недоступна.");
      }
      const body = await readJsonBody(request, 16 * 1024);
      const issuerName = current?.oneCUser?.name || current?.fio || "";
      const issuerUserId = current?.oneCUser?.id || "";
      read = parseCreateSalaryPayoutRequest(url.pathname, body, issuerName, issuerUserId);
    } else {
      read = parsePersonnelRequest(url.pathname, url.searchParams);
    }
    const started = performance.now();
    const result = await service.loadPersonnel(read, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Компания».");
    }
    response.setHeader(
      "Server-Timing",
      `personnel;dur=${(performance.now() - started).toFixed(1)};desc="${read.view}"`,
    );
    serveJson(response, isPayoutCreate ? 201 : 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout"
        ? "1С не ответила вовремя. Повторите загрузку данных персонала."
        : error.code === "stock_failed"
          ? "Не удалось получить данные персонала из 1С."
          : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось загрузить данные персонала." });
    }
  } finally {
    response.removeListener("close", abort);
  }
}
