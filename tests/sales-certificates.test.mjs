import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { QRCodeReader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource } from "@zxing/library";
import { encodeQrMatrix, buildStandaloneCertificateHtml } from "../src/frontend/sales-certificates-print.js";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parseCertificatesResult,
  parseCreateCertificateInput,
  parseTopUpInput,
  parseUpdateCertificateInput,
  validateCertificatesResponse,
} from "../src/backend/sales/certificates-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const integration = "/api/integration/1c/nomenclature";
const basePath = "/api/sales/certificates";
const password = "test-password";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

function sampleCert(overrides = {}) {
  return {
    id: randomUUID(),
    code: "AC-4829-7315",
    isPerpetual: true,
    expiresAt: null,
    totalAmount: 5000,
    spentAmount: 1500,
    availableAmount: 3500,
    status: "active",
    contactName: "Иван Петров",
    contactPhone: "+7 927 111-22-33",
    comment: "День рождения",
    createdAt: "2026-12-01T10:00:00",
    createdBy: "Администратор",
    usageCount: 1,
    lastUsedAt: "2026-12-03T14:20:00",
    canDelete: false,
    ...overrides,
  };
}

test("certificates contracts validate inputs, worker version 27, and 1C responses strictly", () => {
  const created = parseCreateCertificateInput({
    code: " GIFT-100 ",
    amount: 5000,
    isPerpetual: true,
    contactName: "Анна",
    contactPhone: "+7 900 000-00-00",
    comment: "",
  });
  assert.equal(created.code, "GIFT-100");
  assert.equal(created.isPerpetual, true);
  assert.equal(created.expiresAt, null);

  assert.throws(() => parseCreateCertificateInput({ code: "A", amount: 0, isPerpetual: true }));
  assert.throws(() => parseCreateCertificateInput({ code: "A", amount: 1000, isPerpetual: false, expiresAt: null }));
  assert.throws(() => parseCreateCertificateInput({ code: "A", amount: 1000, isPerpetual: false, expiresAt: "2026-02-30" }));
  assert.throws(() => parseTopUpInput({ amount: -10, comment: "" }));
  assert.throws(() => parseUpdateCertificateInput({ isPerpetual: false, expiresAt: null }));

  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      certificates: { action: "list", status: "all" },
    }),
    27,
  );

  const cert = sampleCert();
  const listRes = parseCertificatesResult({
    ok: true,
    items: [cert],
    summary: {
      totalCount: 1,
      activeCount: 1,
      archiveCount: 0,
      totalAvailable: 3500,
      totalSpent: 1500,
      totalCredited: 5000,
    },
  });
  validateCertificatesResponse({ action: "list", status: "all" }, listRes);

  assert.throws(() => validateCertificatesResponse({ action: "details", id: randomUUID() }, listRes));
});

async function setupServer(t) {
  const dir = await mkdtemp(join(tmpdir(), "ag-certs-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "state.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  const auth = new UserAuthService(dbPath, "Админ", password);
  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [],
    },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  });
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;

  const login = async (fio, pwd) => {
    const res = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      ...json({ fio, password: pwd }),
    });
    assert.equal(res.status, 200);
    return res.headers.getSetCookie()[0].split(";")[0];
  };

  const adminCookie = await login("Админ", password);
  const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
    method: "POST",
    ...json({}, { Cookie: adminCookie }),
  });
  assert.equal(keyRes.status, 200);
  const { token } = await keyRes.json();

  const createUser = async (fio, permissions) => {
    const res = await fetch(`${origin}/api/users`, {
      method: "POST",
      ...json({ fio, password: "user-pass", permissions }, { Cookie: adminCookie }),
    });
    assert.equal(res.status, 201);
    return login(fio, "user-pass");
  };

  const pollAndAnswer = async (stockVersion, handler) => {
    const reqRes = await fetch(`${origin}${integration}/requests?waitSeconds=1&stock=${stockVersion}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(reqRes.status, 200);
    const { request } = await reqRes.json();
    if (!request) return null;
    const certPayload = handler(request.options.certificates);
    const postRes = await fetch(`${origin}${integration}/stock-results`, {
      method: "POST",
      ...json(
        {
          requestId: request.id,
          leaseId: request.leaseId,
          status: "completed",
          products: [],
          hasMore: false,
          lastSortValue: null,
          certificates: certPayload,
        },
        { Authorization: `Bearer ${token}` },
      ),
    });
    assert.equal(postRes.status, 200);
    return request;
  };

  return { origin, adminCookie, token, createUser, pollAndAnswer };
}

test("sales certificates enforce worker v27, permissions (admin vs read-only), deduplication, and Server-Timing", async (t) => {
  const { origin, adminCookie, token, createUser, pollAndAnswer } = await setupServer(t);
  const viewerCookie = await createUser("Менеджер Продаж", ["sales"]);
  const noAccessCookie = await createUser("Механик", ["repairs"]);

  // Identify worker as v26 -> must fail with 503 stock_unsupported
  const poll26 = await fetch(`${origin}${integration}/requests?waitSeconds=0&stock=26`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(poll26.status, 200);
  const unsupportedRes = await fetch(`${origin}${basePath}`, { headers: { Cookie: adminCookie } });
  assert.equal(unsupportedRes.status, 503);
  const unsupportedBody = await unsupportedRes.json();
  assert.equal(unsupportedBody.code, "stock_unsupported");

  // Upgrade worker heartbeat to v27
  const poll27 = await fetch(`${origin}${integration}/requests?waitSeconds=0&stock=27`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(poll27.status, 200);

  // User without "sales" gets 403
  const deniedList = await fetch(`${origin}${basePath}`, { headers: { Cookie: noAccessCookie } });
  assert.equal(deniedList.status, 403);

  // Read-only "sales" user cannot mutate (POST/PATCH/DELETE/top-up/generate-code -> 403)
  for (const [method, path, body] of [
    ["POST", basePath, { code: "X1", amount: 1000, isPerpetual: true }],
    ["POST", `${basePath}/generate-code`, undefined],
    ["PATCH", `${basePath}/${randomUUID()}`, { comment: "x" }],
    ["POST", `${basePath}/${randomUUID()}/top-up`, { amount: 500, comment: "" }],
    ["DELETE", `${basePath}/${randomUUID()}`, undefined],
  ]) {
    const res = await fetch(`${origin}${path}`, {
      method,
      ...(body ? json(body, { Cookie: viewerCookie }) : { headers: { Cookie: viewerCookie } }),
    });
    assert.equal(res.status, 403, `${method} ${path} must forbid non-admin`);
  }

  // Parallel GETs from admin + viewer deduplicate into ONE 1C job!
  const cert = sampleCert();
  const [resA, resB, handledJob] = await Promise.all([
    fetch(`${origin}${basePath}?status=all`, { headers: { Cookie: adminCookie } }),
    fetch(`${origin}${basePath}?status=all`, { headers: { Cookie: viewerCookie } }),
    pollAndAnswer(27, (req) => {
      assert.equal(req.action, "list");
      return {
        ok: true,
        items: [cert],
        summary: {
          totalCount: 1,
          activeCount: 1,
          archiveCount: 0,
          totalAvailable: 3500,
          totalSpent: 1500,
          totalCredited: 5000,
        },
      };
    }),
  ]);
  assert.ok(handledJob);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  assert.match(resA.headers.get("server-timing") ?? "", /^sales-certificates;dur=/);

  // Admin creates certificate -> passes actorName and returns 201
  const createdCert = sampleCert({ id: randomUUID(), code: "AC-9999-1111", totalAmount: 3000, spentAmount: 0, availableAmount: 3000, usageCount: 0, canDelete: true });
  const [createRes] = await Promise.all([
    fetch(`${origin}${basePath}`, {
      method: "POST",
      ...json(
        { code: "AC-9999-1111", amount: 3000, isPerpetual: true, contactName: "Олег", contactPhone: "", comment: "" },
        { Cookie: adminCookie },
      ),
    }),
    pollAndAnswer(27, (req) => {
      assert.equal(req.action, "create");
      assert.equal(req.actorName, "Админ");
      assert.ok(req.actionId);
      return { ok: true, certificate: createdCert };
    }),
  ]);
  assert.equal(createRes.status, 201);
  assert.equal((await createRes.json()).certificate.code, "AC-9999-1111");

  // Business error on DELETE used certificate -> 400 with message from 1C
  const [delErrRes] = await Promise.all([
    fetch(`${origin}${basePath}/${cert.id}`, { method: "DELETE", headers: { Cookie: adminCookie } }),
    pollAndAnswer(27, (req) => {
      assert.equal(req.action, "delete");
      return { ok: false, error: "Нельзя удалить сертификат с историей оплат." };
    }),
  ]);
  assert.equal(delErrRes.status, 400);
  assert.match((await delErrRes.json()).message, /историей оплат/);
});

test("certificate QR encoder produces ISO/IEC 18004 matrices readable by ZXing and standalone A4 monochrome HTML", () => {
  const reader = new QRCodeReader();
  for (const code of ["AC-F738-6NDE", "AC-4829-7315", "CERT-2026-998877"]) {
    const matrix = encodeQrMatrix(code);
    const n = matrix.length;
    const quiet = 4;
    const scale = 6;
    const size = (n + quiet * 2) * scale;
    const luminances = new Uint8ClampedArray(size * size);
    luminances.fill(255);
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (matrix[r][c]) {
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              luminances[((r + quiet) * scale + dy) * size + ((c + quiet) * scale + dx)] = 0;
            }
          }
        }
      }
    }
    const decoded = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminances, size, size)))).getText();
    assert.equal(decoded, code);
  }

  const html = buildStandaloneCertificateHtml(sampleCert({ code: "AC-F738-6NDE", totalAmount: 10000, contactName: "Нестеров Павел" }), {
    includePrintBar: true,
  });
  assert.match(html, /Подарочный<br>сертификат/);
  assert.match(html, /AC-F738-6NDE/);
  assert.match(html, /Самарская область, г\. Нефтегорск, ул\. Промышленности, 6/);
  assert.match(html, /Без оригинальной печати/);
  assert.match(html, /при утере сертификат аннулируется/i);
});
