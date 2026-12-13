import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { inventoryInput } from "../inventory/inventory-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

export async function serveInventory(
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
    const job = inventoryInput(await readJsonBody(request, 8 * 1024 * 1024));
    const check = () => {
      const user = readUser?.();
      if (readUser && (!user || user.id !== initial?.id || user.oneCUser?.id !== initial?.oneCUser?.id || !user.isAdmin)) {
        throw new RequestBodyError(403, "Доступ к инвентаризации запасов разрешён только администратору.");
      }
      if (user && (job.operation === "save" || job.operation === "batchAction") && !user.oneCUser) {
        throw new RequestBodyError(403, "Назначьте пользователя 1С в настройках.");
      }
      return user;
    };
    const user = check();
    const result = await service.loadOrderEdit(
      {
        ...job,
        action: "inventory",
        actionId: randomUUID(),
        userId: user?.oneCUser?.id ?? "",
        userName: user?.oneCUser?.name ?? "",
      },
      controller.signal,
    );
    if (response.destroyed) return;
    check();
    if (result.view !== "inventory") throw new RequestBodyError(503, "Получен ответ другого документа.");
    const duration = Math.max(0, Date.now() - startedAt);
    response.setHeader("Server-Timing", `inventory;dur=${duration};desc="${job.operation}"`);
    if ("error" in result && result.error) serveJson(response, 409, { message: result.error });
    else serveJson(response, 200, result);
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
