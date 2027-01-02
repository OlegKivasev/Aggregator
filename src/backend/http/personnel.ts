import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveEmployeesAccess, type AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  applyOfficialSalaryOverlay,
  isSalaryOfficialPath,
  isSalaryPayoutCreatePath,
  parseCreateSalaryPayoutRequest,
  parsePersonnelRequest,
  parseSalaryOfficialUpdateRequest,
  type PersonnelRequest,
} from "../personnel/personnel-contract.ts";
import type { SalaryOfficialStore } from "../personnel/salary-official-store.ts";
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
  officialStore?: SalaryOfficialStore,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  const isOfficialUpdate = isSalaryOfficialPath(url.pathname);
  const isPayoutCreate = isSalaryPayoutCreatePath(url.pathname);
  if (isOfficialUpdate) {
    if (request.method !== "PUT") {
      response.setHeader("Allow", "PUT");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
  } else if (isPayoutCreate) {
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
    if (isOfficialUpdate) {
      const current = readCurrentUser?.() ?? null;
      if (current && !current.isAdmin && current.readOnly) {
        throw new NomenclatureError(403, "forbidden", "В режиме только просмотра настройка белой зарплаты недоступна.");
      }
      if (!officialStore) {
        throw new NomenclatureError(500, "unavailable", "Хранилище настроек белой зарплаты недоступно.");
      }
      const body = await readJsonBody(request, 8 * 1024);
      const { employeeId, monthlyAmount } = parseSalaryOfficialUpdateRequest(url.pathname, body);
      if (!recheckAccess()) {
        throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Компания».");
      }
      const saved = officialStore.set(employeeId, monthlyAmount);
      serveJson(response, 200, { employeeId, officialMonthly: saved });
      return;
    }

    let read: PersonnelRequest;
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

    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Компания».");
    }

    const officialMap = officialStore ? officialStore.getAll() : {};
    const officialEntries = Object.entries(officialMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([employeeId, monthlyAmount]) => ({ employeeId, monthlyAmount }));
    const hasOfficial = officialEntries.length > 0;
    if (
      hasOfficial
      && (read.view === "salaryRanking"
        || read.view === "salaryDetails"
        || read.view === "salaryPayoutContext"
        || read.view === "createSalaryPayout")
    ) {
      read = { ...read, officialSalaries: officialEntries };
    }

    const started = performance.now();
    const rawResult = await service.loadPersonnel(read, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Компания».");
    }
    let result = hasOfficial ? applyOfficialSalaryOverlay(rawResult, officialMap) : rawResult;
    if (result.view === "employees") {
      const current = readCurrentUser?.() ?? null;
      if (current && !resolveEmployeesAccess(current).fullAccess) {
        result = {
          view: "employees",
          items: result.items.map((item) => ({
            ...item,
            isMainResponsible: false,
            salary: null,
            salaryCurrency: "",
            position: item.isGroup ? "" : (item.hireDate ? item.position : "Не трудоустроен"),
            hireDate: "",
            dismissDate: "",
          })),
        };
      }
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
