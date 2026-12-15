import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import type { DocumentLockManager, DocumentLockSource } from "../documents/document-lock-manager.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import { RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const DOC_TYPE_RE = /^[a-zA-Z0-9_-]{2,40}$/;
const DOC_ID_RE = /^[a-zA-Z0-9:_-]{2,120}$/;
const TAB_ID_RE = /^[a-zA-Z0-9:_-]{4,100}$/;

function canLockDocumentType(user: AuthenticatedUser | null | undefined, documentType: string): boolean {
  if (!user) return true;
  if (user.isAdmin) return true;
  const type = documentType.toLowerCase();
  if (type === "workorder" || type === "customerorder" || type === "order") {
    return user.permissions.includes("repairs") || user.permissions.includes("sales");
  }
  if (type === "supplierorder" || type === "receipt" || type === "priceset") {
    return user.permissions.includes("purchasing") || user.permissions.includes("nomenclature");
  }
  if (type === "nomenclature" || type === "product") {
    return user.permissions.includes("nomenclature");
  }
  if (type === "cashreceipt" || type === "bankreceipt") {
    return user.permissions.includes("repairs") || user.permissions.includes("sales") || user.permissions.includes("purchasing");
  }
  if (type === "inventory") {
    return false;
  }
  return false;
}

function parseField(raw: unknown, re: RegExp, name: string): string {
  if (typeof raw !== "string") throw new RequestBodyError(400, `Некорректное поле ${name}.`);
  const val = raw.trim();
  if (!re.test(val)) throw new RequestBodyError(400, `Некорректное поле ${name}.`);
  return val;
}

function parseOptionalText(raw: unknown, maxLen: number, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\0-\x1f]/g, " ").trim().slice(0, maxLen);
  return cleaned || fallback;
}

async function readLockPayload(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 8_192) throw new RequestBodyError(413, "Слишком большой запрос блокировки.");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) throw new RequestBodyError(400, "Пустое тело запроса блокировки.");
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new RequestBodyError(400, "Ожидается JSON-объект.");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof RequestBodyError) throw err;
    throw new RequestBodyError(400, "Некорректный JSON в запросе блокировки.");
  }
}

export async function serveDocumentLocks(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  manager: DocumentLockManager,
  readUser?: () => AuthenticatedUser | null | undefined,
  authenticateIntegration?: (token: string | undefined) => void,
): Promise<boolean> {
  const isBrowserRoute = url.pathname.startsWith("/api/document-locks");
  const isOneCRoute = url.pathname.startsWith("/api/integration/1c/document-locks");
  if (!isBrowserRoute && !isOneCRoute) return false;

  response.setHeader("Cache-Control", "no-store");

  try {
    const source: DocumentLockSource = isOneCRoute ? "1c" : "aggregator";
    const prefix = isOneCRoute ? "/api/integration/1c/document-locks" : "/api/document-locks";
    const action = url.pathname.slice(prefix.length);

    let sessionUserId = "anonymous";
    let sessionUserName = "Сотрудник";
    let browserUser: AuthenticatedUser | null | undefined;

    if (isOneCRoute) {
      const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.authorization ?? "")?.[1];
      if (!authenticateIntegration) {
        serveJson(response, 503, { message: "Интеграция 1С не настроена." });
        return true;
      }
      authenticateIntegration(token);
      sessionUserId = "1c";
      sessionUserName = "Пользователь 1С";
    } else {
      browserUser = readUser ? readUser() : undefined;
      if (readUser && !browserUser) {
        serveJson(response, 401, { message: "Требуется авторизация." });
        return true;
      }
      sessionUserId = browserUser?.id ?? "anonymous";
      sessionUserName = (browserUser?.fio || browserUser?.oneCUser?.name || "Сотрудник").trim();
    }

    if (action === "/status" && request.method === "GET") {
      const documentType = parseField(url.searchParams.get("documentType"), DOC_TYPE_RE, "documentType");
      if (!isOneCRoute && !canLockDocumentType(browserUser, documentType)) {
        serveJson(response, 403, { message: "Недостаточно прав для блокировки этого типа документов." });
        return true;
      }
      const documentId = parseField(url.searchParams.get("documentId"), DOC_ID_RE, "documentId");
      const rawTab = url.searchParams.get("tabId");
      const tabId = rawTab ? parseField(rawTab, TAB_ID_RE, "tabId") : undefined;
      const result = manager.status({ documentType, documentId, tabId, userId: sessionUserId });
      serveJson(response, 200, result);
      return true;
    }

    if (request.method !== "POST") {
      throw new RequestBodyError(405, "Требуется метод POST.");
    }

    const body = await readLockPayload(request);
    const documentType = parseField(body.documentType, DOC_TYPE_RE, "documentType");
    if (!isOneCRoute && !canLockDocumentType(browserUser, documentType)) {
      serveJson(response, 403, { message: "Недостаточно прав для блокировки этого типа документов." });
      return true;
    }
    const documentId = parseField(body.documentId, DOC_ID_RE, "documentId");
    const tabId = parseField(body.tabId, TAB_ID_RE, "tabId");

    const userId = isOneCRoute
      ? parseOptionalText(body.userId, 100, sessionUserId)
      : sessionUserId;
    const userName = isOneCRoute
      ? parseOptionalText(body.userName, 160, sessionUserName)
      : sessionUserName;

    const editing = typeof body.editing === "boolean" ? body.editing : undefined;

    if (action === "/acquire") {
      const result = manager.acquire({ documentType, documentId, tabId, userId, userName, source, editing });
      serveJson(response, 200, result);
      return true;
    }

    if (action === "/renew") {
      const result = manager.renew({
        documentType,
        documentId,
        tabId,
        userId,
        userName,
        source,
        reacquireIfFree: body.reacquireIfFree !== false,
        editing,
      });
      serveJson(response, 200, result);
      return true;
    }

    if (action === "/release") {
      const released = manager.release({
        documentType,
        documentId,
        tabId,
        ...(isOneCRoute ? {} : { userId: sessionUserId }),
      });
      serveJson(response, 200, { released });
      return true;
    }

    serveJson(response, 404, { message: "Неизвестная операция блокировки документа." });
    return true;
  } catch (error) {
    if (error instanceof RequestBodyError || error instanceof NomenclatureError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else {
      serveJson(response, 500, { message: "Ошибка обработки блокировки документа." });
    }
    return true;
  }
}
