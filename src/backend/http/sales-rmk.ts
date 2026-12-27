import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser, AutoLogoutEvent, ManualLogoutEvent } from "../auth/user-auth-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { rmkInput } from "../sales/rmk-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const MAX_REMEMBERED_USER_SETTINGS = 500;
const AUTO_CLOSE_SHIFT_TIMEOUT_MS = 30_000;
const MANUAL_LOGOUT_CLOSE_SHIFT_TIMEOUT_MS = 15_000;
const lastRmkSettingByUserId = new Map<string, string>();
const inFlightAutoCloseKeys = new Set<string>();

function rememberUserRmkSetting(userId: string | undefined, settingId: string | undefined): void {
  if (!userId || !settingId) return;
  if (lastRmkSettingByUserId.has(userId)) {
    lastRmkSettingByUserId.delete(userId);
  } else if (lastRmkSettingByUserId.size >= MAX_REMEMBERED_USER_SETTINGS) {
    const oldest = lastRmkSettingByUserId.keys().next().value;
    if (oldest) lastRmkSettingByUserId.delete(oldest);
  }
  lastRmkSettingByUserId.set(userId, settingId);
}

async function closeRmkShiftForLogout(params: {
  userId: string;
  fio: string;
  isAdmin: boolean;
  permissions: readonly string[];
  oneCUser: { id: string; name: string } | null;
  canCloseRmkShift: boolean;
  dedupeKey?: string;
  reasonLabel: string;
  timeoutMs: number;
  service: NomenclatureService;
  signal?: AbortSignal;
  recordEvent?: (entry: { userId: string; fio: string; success: boolean; details: string }) => void;
  onError?: (error: unknown) => void;
}): Promise<{ status: "skipped" | "closed" | "already_closed" | "error"; message?: string }> {
  const {
    userId, fio, isAdmin, permissions, oneCUser, canCloseRmkShift,
    dedupeKey, reasonLabel, timeoutMs, service, signal, recordEvent, onError,
  } = params;
  const canUseRmk = canCloseRmkShift && (isAdmin || permissions.includes("sales"));
  if (!canUseRmk || !oneCUser?.id) {
    return { status: "skipped" };
  }
  if (dedupeKey) {
    if (inFlightAutoCloseKeys.has(dedupeKey)) {
      return { status: "skipped" };
    }
    inFlightAutoCloseKeys.add(dedupeKey);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Shift close timeout")), timeoutMs);
  timeout.unref();
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      if (dedupeKey) inFlightAutoCloseKeys.delete(dedupeKey);
      return { status: "skipped" };
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
  }
  try {
    const settingId = lastRmkSettingByUserId.get(userId) ?? "";
    const result = await service.loadOrderEdit(
      {
        action: "rmk",
        operation: "closeShift",
        settingId,
        actionId: randomUUID(),
        userId: oneCUser.id,
        userName: oneCUser.name || fio || "Кассир",
        isAdmin,
      },
      controller.signal,
    );
    if (result.view !== "rmk") {
      const msg = "Получен ответ другого модуля 1С при закрытии смены.";
      recordEvent?.({
        userId,
        fio,
        success: false,
        details: `${reasonLabel}: ${msg}`,
      });
      return { status: "error", message: msg };
    }
    if ("error" in result && result.error) {
      const errText = String(result.error);
      if (/уже\s+закрыт/i.test(errText)) {
        return { status: "already_closed", message: errText };
      }
      recordEvent?.({
        userId,
        fio,
        success: false,
        details: `Не удалось закрыть смену (${reasonLabel}): ${errText}`,
      });
      return { status: "error", message: errText };
    }
    const reportNumber = "report" in result && result.report && typeof result.report === "object" && "number" in result.report
      ? String((result.report as { number?: unknown }).number ?? "").trim()
      : "";
    const details = `Кассовая смена закрыта (${reasonLabel})${reportNumber ? ` · Отчёт №${reportNumber}` : ""}`;
    recordEvent?.({
      userId,
      fio,
      success: true,
      details,
    });
    return { status: "closed", message: details };
  } catch (error) {
    if (!signal?.aborted) {
      const msg = error instanceof Error ? error.message : "Ошибка связи с 1С";
      recordEvent?.({
        userId,
        fio,
        success: false,
        details: `Не удалось закрыть смену (${reasonLabel}): ${msg}`,
      });
      onError?.(error);
    }
    return { status: "error", message: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onParentAbort);
    if (dedupeKey) inFlightAutoCloseKeys.delete(dedupeKey);
  }
}

export async function autoCloseRmkShiftOnLogout(params: {
  event: AutoLogoutEvent;
  service: NomenclatureService;
  signal?: AbortSignal;
  recordEvent?: (entry: { userId: string; fio: string; success: boolean; details: string }) => void;
  onError?: (error: unknown) => void;
}): Promise<{ status: "skipped" | "closed" | "already_closed" | "error"; message?: string }> {
  const { event, service, signal, recordEvent, onError } = params;
  return closeRmkShiftForLogout({
    userId: event.userId,
    fio: event.fio,
    isAdmin: event.isAdmin,
    permissions: event.permissions,
    oneCUser: event.oneCUser,
    canCloseRmkShift: event.canCloseRmkShift,
    dedupeKey: `${event.userId}:${event.cutoffMs}`,
    reasonLabel: `автовыход ${event.time}`,
    timeoutMs: AUTO_CLOSE_SHIFT_TIMEOUT_MS,
    service,
    signal,
    recordEvent,
    onError,
  });
}

export async function closeRmkShiftOnManualLogout(params: {
  event: ManualLogoutEvent;
  service: NomenclatureService;
  signal?: AbortSignal;
  recordEvent?: (entry: { userId: string; fio: string; success: boolean; details: string }) => void;
  onError?: (error: unknown) => void;
}): Promise<{ status: "skipped" | "closed" | "already_closed" | "error"; message?: string }> {
  const { event, service, signal, recordEvent, onError } = params;
  return closeRmkShiftForLogout({
    userId: event.userId,
    fio: event.fio,
    isAdmin: event.isAdmin,
    permissions: event.permissions,
    oneCUser: event.oneCUser,
    canCloseRmkShift: event.canCloseRmkShift,
    reasonLabel: "выход из аккаунта",
    timeoutMs: MANUAL_LOGOUT_CLOSE_SHIFT_TIMEOUT_MS,
    service,
    signal,
    recordEvent,
    onError,
  });
}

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
      const resolvedSettingId = ("activeSettingId" in result && typeof result.activeSettingId === "string" && result.activeSettingId)
        ? result.activeSettingId
        : ("settingId" in job && typeof job.settingId === "string" ? job.settingId : "");
      if (user?.id && resolvedSettingId) {
        rememberUserRmkSetting(user.id, resolvedSettingId);
      }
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
