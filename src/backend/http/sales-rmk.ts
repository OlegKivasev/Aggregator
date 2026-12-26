import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { rmkInput } from "../sales/rmk-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

export async function serveSalesRmk(
  request: IncomingMessage,
  response: ServerResponse,
  service: NomenclatureService,
  readUser?: () => AuthenticatedUser | null | undefined,
): Promise<void> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const stop = () => controller.abort();
  response.once("close", stop);
  try {
    if (request.method !== "POST") throw new RequestBodyError(405, "Требуется POST.");
    if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      throw new RequestBodyError(415, "Требуется JSON.");
    }
    const initial = readUser?.();
    const job = rmkInput(await readJsonBody(request, 2 * 1024 * 1024));
    const check = () => {
      const user = readUser?.();
      const canScanForOrders = job.operation === "scanBarcode" && Boolean(user?.permissions.includes("repairs"));
      if (readUser && (!user || user.id !== initial?.id || user.oneCUser?.id !== initial?.oneCUser?.id || (!user.isAdmin && !user.permissions.includes("sales") && !canScanForOrders))) {
        throw new RequestBodyError(403, "Доступ к кассе РМК разрешён только пользователям с правом «Продажи».");
      }
      if (user && (job.operation === "submitCheck" || job.operation === "openShift" || job.operation === "closeShift") && !user.oneCUser) {
        throw new RequestBodyError(403, "Назначьте пользователя 1С в настройках для работы с кассой.");
      }
      return user;
    };
    const user = check();
    const actionId = job.operation === "submitCheck" && job.idempotencyKey ? job.idempotencyKey : randomUUID();
    const result = await service.loadOrderEdit(
      {
        ...job,
        action: "rmk",
        actionId,
        userId: user?.oneCUser?.id ?? "",
        userName: user?.oneCUser?.name ?? user?.fio ?? "Кассир",
        isAdmin: user ? user.isAdmin : true,
      },
      controller.signal,
    );
    if (response.destroyed) return;
    check();
    if (result.view !== "rmk") throw new RequestBodyError(503, "Получен ответ другого модуля 1С.");
    const duration = Math.max(0, Date.now() - startedAt);
    response.setHeader("Server-Timing", `rmk;dur=${duration};desc="${job.operation}"`);
    if ("error" in result && result.error) {
      serveJson(response, 409, { message: result.error });
    } else {
      serveJson(response, 200, {
        ...result,
        ...(job.operation === "bootstrap" ? {
          cashier: {
            fio: user?.fio ?? "Администратор",
            oneCUserName: user?.oneCUser?.name ?? "",
            oneCUserId: user?.oneCUser?.id ?? "",
            isAdmin: user ? user.isAdmin : true,
          },
        } : {}),
      });
    }
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof RequestBodyError || error instanceof NomenclatureError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else {
        serveJson(response, 503, { message: "Не удалось получить подтверждение 1С. Повторите попытку." });
      }
    }
  } finally {
    response.removeListener("close", stop);
  }
}
