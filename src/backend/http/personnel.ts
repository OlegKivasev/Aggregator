import type { IncomingMessage, ServerResponse } from "node:http";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { parsePersonnelRequest } from "../personnel/personnel-contract.ts";
import { serveJson } from "./responses.ts";

export async function servePersonnel(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  recheckAccess: () => boolean,
  reportError: () => void,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  try {
    const read = parsePersonnelRequest(url.pathname, url.searchParams);
    const started = performance.now();
    const result = await service.loadPersonnel(read, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Персонал».");
    }
    response.setHeader(
      "Server-Timing",
      `personnel;dur=${(performance.now() - started).toFixed(1)};desc="${read.view}"`,
    );
    serveJson(response, 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof NomenclatureError) {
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
