import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  parseCreateBatterySerialInput,
  parseDocumentContextInput,
  parseSetBatteryStatusInput,
  parseUpdateBatterySerialInput,
  type BatteriesRequest,
  type BatterySerialStatus,
} from "../batteries/batteries-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const itemRoute = /^\/api\/batteries\/([^/]+)$/;
const statusRoute = /^\/api\/batteries\/([^/]+)\/status$/;
const VALID_STATUSES = new Set(["all", "in_stock", "reserved", "sold", "written_off"]);

function decodeId(raw: string): string {
  try {
    return parseUuid(decodeURIComponent(raw));
  } catch {
    throw new NomenclatureError(400, "invalid_battery_serial", "Некорректный идентификатор серийного номера.");
  }
}

export async function serveBatteries(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  actorName: string,
  hasAccess: () => boolean,
  reportError: () => void,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (!hasAccess()) {
    serveJson(response, 403, { code: "forbidden", message: "Нет доступа к разделу «Аккумуляторы»." });
    return;
  }

  const method = request.method ?? "GET";
  const pathname = url.pathname;
  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);

  try {
    let job: BatteriesRequest;
    if (pathname === "/api/batteries") {
      if (method === "GET") {
        const status = url.searchParams.get("status") ?? "all";
        if (!VALID_STATUSES.has(status)) {
          throw new NomenclatureError(400, "invalid_battery_serial", "Некорректный фильтр статуса.");
        }
        const query = (url.searchParams.get("query") ?? "").trim().slice(0, 160);
        const productIdParam = (url.searchParams.get("productId") ?? "").trim();
        const productId = productIdParam ? parseUuid(productIdParam) : "";
        job = { action: "list", status: status as "all" | BatterySerialStatus, query, productId };
      } else if (method === "POST") {
        const body = await readJsonBody(request, 64 * 1024);
        const input = parseCreateBatterySerialInput(body);
        job = { action: "create", actionId: randomUUID(), author: actorName, ...input };
      } else {
        response.setHeader("Allow", "GET, POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
    } else if (pathname === "/api/batteries/document-context") {
      if (method !== "POST") {
        response.setHeader("Allow", "POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
      const body = await readJsonBody(request, 64 * 1024);
      const input = parseDocumentContextInput(body);
      job = { action: "documentContext", ...input };
    } else if (statusRoute.test(pathname)) {
      if (method !== "POST") {
        response.setHeader("Allow", "POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
      const id = decodeId(statusRoute.exec(pathname)![1]);
      const body = await readJsonBody(request, 16 * 1024);
      const input = parseSetBatteryStatusInput(body);
      job = { action: "setStatus", actionId: randomUUID(), id, ...input };
    } else if (itemRoute.test(pathname)) {
      const id = decodeId(itemRoute.exec(pathname)![1]);
      if (method === "PATCH") {
        const body = await readJsonBody(request, 16 * 1024);
        const input = parseUpdateBatterySerialInput(body);
        job = { action: "update", actionId: randomUUID(), id, ...input };
      } else if (method === "DELETE") {
        job = { action: "delete", actionId: randomUUID(), id };
      } else {
        response.setHeader("Allow", "PATCH, DELETE");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
    } else {
      serveJson(response, 404, { message: "Маршрут аккумуляторов не найден." });
      return;
    }

    const started = performance.now();
    const result = await service.loadBatteries(job, controller.signal);
    if (response.destroyed) return;
    if (!hasAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Аккумуляторы».");
    }
    response.setHeader(
      "Server-Timing",
      `batteries;dur=${(performance.now() - started).toFixed(1)};desc="${job.action}"`,
    );
    if (!result.ok) {
      serveJson(response, 400, { code: "battery_serial_error", message: result.error });
      return;
    }
    serveJson(response, method === "POST" && job.action === "create" ? 201 : 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
      return;
    }
    if (error instanceof NomenclatureError) {
      serveJson(response, error.statusCode, { code: error.code, message: error.message });
      return;
    }
    reportError();
    serveJson(response, 500, { message: "Не удалось выполнить запрос по серийным номерам аккумуляторов." });
  } finally {
    response.removeListener("close", abort);
  }
}
