import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import type { DocumentLockManager } from "../documents/document-lock-manager.ts";
import { RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const DOC_TYPE_RE = /^[a-zA-Z0-9_-]{2,40}$/;
const DOC_ID_RE = /^[a-zA-Z0-9:_-]{2,120}$/;
const TAB_ID_RE = /^[a-zA-Z0-9:_-]{4,80}$/;

function parseField(raw: unknown, re: RegExp, name: string): string {
  if (typeof raw !== "string") throw new RequestBodyError(400, `Некорректное поле ${name}.`);
  const val = raw.trim();
  if (!re.test(val)) throw new RequestBodyError(400, `Некорректное поле ${name}.`);
  return val;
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
): Promise<boolean> {
  if (!url.pathname.startsWith("/api/document-locks")) return false;

  try {
    const user = readUser ? readUser() : undefined;
    if (readUser && !user) {
      serveJson(response, 401, { message: "Требуется авторизация." });
      return true;
    }

    const userId = user?.id ?? "anonymous";
    const userName = (user?.fio || user?.oneCUser?.name || "Сотрудник").trim();

    if (url.pathname === "/api/document-locks/status" && request.method === "GET") {
      const documentType = parseField(url.searchParams.get("documentType"), DOC_TYPE_RE, "documentType");
      const documentId = parseField(url.searchParams.get("documentId"), DOC_ID_RE, "documentId");
      const rawTab = url.searchParams.get("tabId");
      const tabId = rawTab ? parseField(rawTab, TAB_ID_RE, "tabId") : undefined;
      const result = manager.status({ documentType, documentId, tabId, userId });
      serveJson(response, 200, result);
      return true;
    }

    if (request.method !== "POST") {
      throw new RequestBodyError(405, "Требуется метод POST.");
    }

    const body = await readLockPayload(request);
    const documentType = parseField(body.documentType, DOC_TYPE_RE, "documentType");
    const documentId = parseField(body.documentId, DOC_ID_RE, "documentId");
    const tabId = parseField(body.tabId, TAB_ID_RE, "tabId");

    if (url.pathname === "/api/document-locks/acquire") {
      const result = manager.acquire({ documentType, documentId, tabId, userId, userName });
      serveJson(response, 200, result);
      return true;
    }

    if (url.pathname === "/api/document-locks/renew") {
      const result = manager.renew({ documentType, documentId, tabId, userId });
      serveJson(response, 200, result);
      return true;
    }

    if (url.pathname === "/api/document-locks/release") {
      const released = manager.release({ documentType, documentId, tabId });
      serveJson(response, 200, { released });
      return true;
    }

    serveJson(response, 404, { message: "Неизвестная операция блокировки документа." });
    return true;
  } catch (error) {
    if (error instanceof RequestBodyError) {
      serveJson(response, error.statusCode, { message: error.message });
    } else {
      serveJson(response, 500, { message: "Ошибка обработки блокировки документа." });
    }
    return true;
  }
}
