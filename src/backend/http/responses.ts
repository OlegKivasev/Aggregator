import type { ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

export const securityHeaders = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export function writeSseEvent(response: ServerResponse, event: unknown): void {
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function serveJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const acceptEncoding = response.req?.headers?.["accept-encoding"];
  const acceptsGzip = typeof acceptEncoding === "string" && /\bgzip\b/i.test(acceptEncoding);
  if (acceptsGzip && body.length >= 1024) {
    const compressed = gzipSync(body, { level: 4 });
    response.writeHead(statusCode, {
      ...securityHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "Content-Length": String(compressed.length),
      Vary: "Accept-Encoding",
    });
    response.end(compressed);
    return;
  }
  response.writeHead(statusCode, {
    ...securityHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
  });
  response.end(body);
}
