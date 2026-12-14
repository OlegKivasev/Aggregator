import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { responseSecurityHeaders, serveJson } from "./responses.ts";

const contentTypes = new Map<string, string>([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ttf", "font/ttf"],
  [".woff2", "font/woff2"],
]);

export async function serveStatic(pathname: string, response: ServerResponse, publicDir: string): Promise<void> {
  const filePath = pathname === "/" ? resolve(publicDir, "index.html") : resolve(publicDir, `.${pathname}`);
  if (!filePath.startsWith(`${publicDir}${sep}`)) {
    serveJson(response, 404, { message: "Not found" });
    return;
  }

  try {
    const content = await readFile(filePath);
    const ext = extname(filePath);
    const contentType = contentTypes.get(ext) ?? "application/octet-stream";
    const headers: Record<string, string> = { ...responseSecurityHeaders(), "Content-Type": contentType };
    if (ext === ".ttf" || ext === ".woff2") {
      headers["Cache-Control"] = "public, max-age=31536000, immutable";
    }
    response.writeHead(200, headers);
    response.end(content);
  } catch {
    serveJson(response, 404, { message: "Not found" });
  }
}
