import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { documentInput, documentResult } from "../src/backend/repairs/documents.ts";

const DOC_ID = "11111111-2222-4333-8444-555555555555";
const FILE_PDF_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1";
const FILE_SVG_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("receiptFiles and receiptFileDownload contracts validate cleanly", () => {
  const listJob = documentInput({ operation: "receiptFiles", documentId: DOC_ID }, true);
  assert.deepEqual(listJob, { operation: "receiptFiles", documentId: DOC_ID });

  const dlJob = documentInput({ operation: "receiptFileDownload", documentId: DOC_ID, fileId: FILE_PDF_ID }, true);
  assert.deepEqual(dlJob, { operation: "receiptFileDownload", documentId: DOC_ID, fileId: FILE_PDF_ID });

  const listRes = documentResult({
    view: "documents",
    operation: "receiptFiles",
    documentId: DOC_ID,
    items: [
      {
        id: FILE_PDF_ID,
        name: "v6_8AD6_13",
        extension: "pdf",
        fileName: "v6_8AD6_13.pdf",
        size: 12345,
        modifiedAt: "2026-12-18T07:28:11Z",
        editor: "Андрей Киреев",
        description: "",
        encrypted: false,
        signed: false,
      },
    ],
  });
  assert.equal(listRes.operation, "receiptFiles");
  assert.equal(listRes.items.length, 1);
  assert.equal(listRes.items[0].fileName, "v6_8AD6_13.pdf");

  const dlRes = documentResult({
    view: "documents",
    operation: "receiptFileDownload",
    documentId: DOC_ID,
    file: {
      id: FILE_PDF_ID,
      name: "v6_8AD6_13",
      extension: "pdf",
      fileName: "v6_8AD6_13.pdf",
      size: 5,
      dataBase64: Buffer.from("%PDF-").toString("base64"),
    },
  });
  assert.equal(dlRes.operation, "receiptFileDownload");
  assert.equal(dlRes.file.fileName, "v6_8AD6_13.pdf");
});

test("GET /api/purchasing/receipts/:docId/files/:fileId enforces v46, inline PDF, and forces attachment for SVG/HTML", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-receipt-files-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "db.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  try {
    await new Promise((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", res); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, opts) => fetch(origin + path, opts);
    const { token } = await (await req("/api/nomenclature/connection", { method: "POST", ...json({}) })).json();
    const auth = { Authorization: `Bearer ${token}` };

    // v45 worker -> 503 stock_unsupported
    assert.equal((await req("/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45", { headers: auth })).status, 200);
    const unsupported = await req(`/api/purchasing/receipts/${DOC_ID}/files/${FILE_PDF_ID}`);
    assert.equal(unsupported.status, 503);

    // v46 worker -> serves PDF inline
    assert.equal((await req("/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=46", { headers: auth })).status, 200);
    const pdfBytes = Buffer.from("%PDF-1.4\nhello", "utf8");
    const pdfPromise = req(`/api/purchasing/receipts/${DOC_ID}/files/${FILE_PDF_ID}`);
    const job1 = await (await req("/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=46", { headers: auth })).json();
    assert.equal(job1.request?.options?.orderEdit?.operation, "receiptFileDownload");
    assert.equal(job1.request?.options?.orderEdit?.fileId, FILE_PDF_ID);
    await req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job1.request.id,
        leaseId: job1.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        orderEdit: {
          view: "documents",
          operation: "receiptFileDownload",
          documentId: DOC_ID,
          file: {
            id: FILE_PDF_ID,
            name: "Накладная 1732",
            extension: "pdf",
            fileName: "Накладная 1732.pdf",
            size: pdfBytes.length,
            dataBase64: pdfBytes.toString("base64"),
          },
        },
      }, auth),
    });
    const pdfRes = await pdfPromise;
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
    assert.match(pdfRes.headers.get("content-disposition") || "", /^inline;.*filename\*=UTF-8''/i);
    assert.equal(pdfRes.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await pdfRes.arrayBuffer()), pdfBytes);

    // SVG must NEVER be served inline (XSS prevention)
    const svgBytes = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "utf8");
    const svgPromise = req(`/api/purchasing/receipts/${DOC_ID}/files/${FILE_SVG_ID}`);
    const job2 = await (await req("/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=46", { headers: auth })).json();
    await req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job2.request.id,
        leaseId: job2.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        orderEdit: {
          view: "documents",
          operation: "receiptFileDownload",
          documentId: DOC_ID,
          file: {
            id: FILE_SVG_ID,
            name: "evil",
            extension: "svg",
            fileName: "evil.svg",
            size: svgBytes.length,
            dataBase64: svgBytes.toString("base64"),
          },
        },
      }, auth),
    });
    const svgRes = await svgPromise;
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("content-type"), "application/octet-stream");
    assert.match(svgRes.headers.get("content-disposition") || "", /^attachment;/i);
    assert.equal(svgRes.headers.get("x-content-type-options"), "nosniff");

    // 1C error returns clean escaped HTML when opened in browser tab
    const errPromise = req(`/api/purchasing/receipts/${DOC_ID}/files/${FILE_PDF_ID}`, {
      headers: { Accept: "text/html" },
    });
    const job3 = await (await req("/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=46", { headers: auth })).json();
    await req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job3.request.id,
        leaseId: job3.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        orderEdit: {
          view: "documents",
          operation: "receiptFileDownload",
          error: "Файл превышает 10 МБ <script>",
        },
      }, auth),
    });
    const errRes = await errPromise;
    assert.equal(errRes.status, 409);
    const errHtml = await errRes.text();
    assert.match(errHtml, /Файл превышает 10 МБ &lt;script&gt;/);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
