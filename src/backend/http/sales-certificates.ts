import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  parseCreateCertificateInput,
  parseTopUpInput,
  parseUpdateCertificateInput,
  type CertificatesRequest,
} from "../sales/certificates-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const itemRoute = /^\/api\/sales\/certificates\/([^/]+)$/;
const topUpRoute = /^\/api\/sales\/certificates\/([^/]+)\/top-up$/;

function decodeId(raw: string): string {
  try {
    return parseUuid(decodeURIComponent(raw));
  } catch {
    throw new NomenclatureError(400, "invalid_certificate", "Некорректный идентификатор сертификата.");
  }
}

export async function serveSalesCertificates(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  actorName: string,
  recheckAccess: (requireAdmin: boolean) => boolean,
  reportError: () => void,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  const method = request.method ?? "GET";
  const pathname = url.pathname;
  const isMutation = method !== "GET";

  if (isMutation && !recheckAccess(true)) {
    serveJson(response, 403, { code: "forbidden", message: "Управлять сертификатами может только администратор." });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);

  try {
    let job: CertificatesRequest;
    if (pathname === "/api/sales/certificates") {
      if (method === "GET") {
        const status = url.searchParams.get("status") ?? "all";
        if (status !== "all" && status !== "active" && status !== "archive") {
          throw new NomenclatureError(400, "invalid_certificate", "Некорректный фильтр статуса сертификатов.");
        }
        job = { action: "list", status };
      } else if (method === "POST") {
        const body = await readJsonBody(request, 32 * 1024);
        const input = parseCreateCertificateInput(body);
        job = { action: "create", actionId: randomUUID(), actorName, ...input };
      } else {
        response.setHeader("Allow", "GET, POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
    } else if (pathname === "/api/sales/certificates/generate-code") {
      if (method !== "POST") {
        response.setHeader("Allow", "POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
      job = { action: "generateCode", actionId: randomUUID() };
    } else if (topUpRoute.test(pathname)) {
      if (method !== "POST") {
        response.setHeader("Allow", "POST");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
      const id = decodeId(topUpRoute.exec(pathname)![1]);
      const body = await readJsonBody(request, 16 * 1024);
      const input = parseTopUpInput(body);
      job = { action: "topUp", actionId: randomUUID(), actorName, id, ...input };
    } else if (itemRoute.test(pathname)) {
      const id = decodeId(itemRoute.exec(pathname)![1]);
      if (method === "GET") {
        job = { action: "details", id };
      } else if (method === "PATCH") {
        const body = await readJsonBody(request, 32 * 1024);
        const patch = parseUpdateCertificateInput(body);
        job = { action: "update", actionId: randomUUID(), actorName, id, ...patch };
      } else if (method === "DELETE") {
        job = { action: "delete", actionId: randomUUID(), actorName, id };
      } else {
        response.setHeader("Allow", "GET, PATCH, DELETE");
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return;
      }
    } else {
      serveJson(response, 404, { message: "Маршрут сертификатов не найден." });
      return;
    }

    const started = performance.now();
    const result = await service.loadCertificates(job, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess(isMutation)) {
      throw new NomenclatureError(403, "forbidden", isMutation
        ? "Управлять сертификатами может только администратор."
        : "Нет доступа к разделу «Продажи».");
    }
    response.setHeader(
      "Server-Timing",
      `sales-certificates;dur=${(performance.now() - started).toFixed(1)};desc="${job.action}"`,
    );
    if (!result.ok) {
      serveJson(response, 400, { code: "certificate_error", message: result.error });
      return;
    }
    serveJson(response, method === "POST" && job.action === "create" ? 201 : 200, result);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout"
        ? "1С не ответила вовремя. Повторите запрос по сертификатам."
        : error.code === "stock_failed"
          ? "Не удалось выполнить операцию с сертификатами в 1С."
          : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось обработать запрос по сертификатам." });
    }
  } finally {
    response.removeListener("close", abort);
  }
}
