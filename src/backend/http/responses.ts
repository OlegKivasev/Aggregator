import type { ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

export const securityHeaders = {
  "Accept-CH": "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version",
  "Content-Security-Policy": contentSecurityPolicy,
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=()",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
};

const stealthNotFoundBody = Buffer.from("Not Found", "utf8");

export function appendSetCookie(response: ServerResponse, cookieValue: string): void {
  const existing = response.getHeader("Set-Cookie");
  if (existing === undefined) {
    response.setHeader("Set-Cookie", cookieValue);
  } else if (Array.isArray(existing)) {
    response.setHeader("Set-Cookie", [...existing.map(String), cookieValue]);
  } else {
    response.setHeader("Set-Cookie", [String(existing), cookieValue]);
  }
}

export function serveStealthNotFound(response: ServerResponse, headOnly = false): void {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(stealthNotFoundBody.length),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  };
  if (process.env.NODE_ENV === "production") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  response.writeHead(404, headers);
  response.end(headOnly ? undefined : stealthNotFoundBody);
}

export function responseSecurityHeaders(): Record<string, string> {
  return process.env.NODE_ENV === "production"
    ? { ...securityHeaders, "Strict-Transport-Security": "max-age=31536000; includeSubDomains" }
    : { ...securityHeaders };
}

export function writeSseEvent(response: ServerResponse, event: unknown): void {
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function serveJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const defaultCacheHeaders: Record<string, string> = response.hasHeader("cache-control") ? {} : { "Cache-Control": "no-store" };
  const acceptEncoding = response.req?.headers?.["accept-encoding"];
  const acceptsGzip = typeof acceptEncoding === "string" && /\bgzip\b/i.test(acceptEncoding);
  if (acceptsGzip && body.length >= 1024) {
    const compressed = gzipSync(body, { level: 4 });
    response.writeHead(statusCode, {
      ...responseSecurityHeaders(),
      ...defaultCacheHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "Content-Length": String(compressed.length),
      Vary: "Accept-Encoding",
    });
    response.end(compressed);
    return;
  }
  response.writeHead(statusCode, {
    ...responseSecurityHeaders(),
    ...defaultCacheHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
  });
  response.end(body);
}
