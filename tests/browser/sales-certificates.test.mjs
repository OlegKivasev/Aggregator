import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

function makeStore() {
  const idActive = randomUUID();
  const idExpired = randomUUID();
  const idDepleted = randomUUID();
  const docId = randomUUID();

  const certs = new Map([
    [idActive, {
      id: idActive,
      code: "AC-4829-7315",
      isPerpetual: true,
      expiresAt: null,
      totalAmount: 5000,
      spentAmount: 1500,
      availableAmount: 3500,
      status: "active",
      contactName: "Иван Петров",
      contactPhone: "+7 927 111-22-33",
      comment: "Подарок от коллег",
      createdAt: "2026-12-01T10:00:00",
      createdBy: "Админ",
      usageCount: 1,
      lastUsedAt: "2026-12-04T15:30:00",
      canDelete: false,
    }],
    [idExpired, {
      id: idExpired,
      code: "AC-1001-2025",
      isPerpetual: false,
      expiresAt: "2026-01-15",
      totalAmount: 3000,
      spentAmount: 0,
      availableAmount: 3000,
      status: "expired",
      contactName: "",
      contactPhone: "",
      comment: "",
      createdAt: "2025-11-10T09:00:00",
      createdBy: "Админ",
      usageCount: 0,
      lastUsedAt: null,
      canDelete: true,
    }],
    [idDepleted, {
      id: idDepleted,
      code: "AC-2002-0000",
      isPerpetual: true,
      expiresAt: null,
      totalAmount: 2000,
      spentAmount: 2000,
      availableAmount: 0,
      status: "depleted",
      contactName: "Сергей Смирнов",
      contactPhone: "+7 917 555-66-77",
      comment: "",
      createdAt: "2026-10-05T11:20:00",
      createdBy: "Админ",
      usageCount: 1,
      lastUsedAt: "2026-11-12T16:40:00",
      canDelete: false,
    }],
  ]);

  const usagesByCert = new Map([
    [idActive, [{
      documentId: docId,
      documentType: "workOrder",
      documentNumber: "000412",
      documentDate: "2026-12-04T15:30:00",
      usedAt: "2026-12-04T15:30:00",
      documentTotal: 4200,
      certAmount: 1500,
      counterpartyName: "Toyota Camry А123ВС163",
      clientName: "Иван Петров",
      clientPhone: "+7 927 111-22-33",
      vehicle: "Toyota Camry А123ВС163",
      responsibleName: "Иванов Алексей",
      actorName: "Админ",
      items: [
        { kind: "product", name: "Масло моторное 5W-30 4л", article: "OIL-5W30", quantity: 1, unit: "шт", amountAfterCert: 2800, amountBeforeCert: 3800, certAmount: 1000 },
        { kind: "work", name: "Замена масла и фильтра", article: "", quantity: 1, unit: "", amountAfterCert: 1400, amountBeforeCert: 1900, certAmount: 500 },
      ],
    }]],
  ]);

  const historyByCert = new Map([
    [idActive, [{
      id: randomUUID(),
      date: "2026-12-01T10:00:00",
      operationType: "Создание",
      delta: 5000,
      totalAfter: 5000,
      actor: "Админ",
      source: "Агрегатор",
      comment: "Подарок от коллег",
    }]],
  ]);

  const listSummary = () => {
    const items = [...certs.values()];
    return {
      totalCount: items.length,
      activeCount: items.filter((c) => c.status === "active").length,
      archiveCount: items.filter((c) => c.status !== "active").length,
      totalAvailable: items.filter((c) => c.status === "active").reduce((s, c) => s + c.availableAmount, 0),
      totalSpent: items.reduce((s, c) => s + c.spentAmount, 0),
      totalCredited: items.reduce((s, c) => s + c.totalAmount, 0),
    };
  };

  const handle = (req) => {
    if (req.action === "list") {
      return { ok: true, items: [...certs.values()], summary: listSummary() };
    }
    if (req.action === "generateCode") {
      return { ok: true, code: "AC-7777-8888" };
    }
    if (req.action === "create") {
      const id = randomUUID();
      const cert = {
        id,
        code: req.code || "AC-7777-8888",
        isPerpetual: req.isPerpetual,
        expiresAt: req.expiresAt,
        totalAmount: req.amount,
        spentAmount: 0,
        availableAmount: req.amount,
        status: "active",
        contactName: req.contactName || "",
        contactPhone: req.contactPhone || "",
        comment: req.comment || "",
        createdAt: "2026-12-06T12:00:00",
        createdBy: req.actorName || "Админ",
        usageCount: 0,
        lastUsedAt: null,
        canDelete: true,
      };
      certs.set(id, cert);
      historyByCert.set(id, [{
        id: randomUUID(),
        date: cert.createdAt,
        operationType: "Создание",
        delta: cert.totalAmount,
        totalAfter: cert.totalAmount,
        actor: cert.createdBy,
        source: "Агрегатор",
        comment: cert.comment || "Создание подарочного сертификата",
      }]);
      return { ok: true, certificate: cert };
    }
    if (req.action === "topUp") {
      const cert = certs.get(req.id);
      cert.totalAmount += req.amount;
      cert.availableAmount += req.amount;
      if (cert.status === "depleted" && cert.availableAmount > 0) cert.status = "active";
      return { ok: true, certificate: { ...cert } };
    }
    if (req.action === "update") {
      const cert = certs.get(req.id);
      if (req.code !== undefined) cert.code = req.code;
      if (req.amount !== undefined) {
        cert.totalAmount = req.amount;
        cert.availableAmount = Math.max(0, cert.totalAmount - cert.spentAmount);
      }
      if (req.isPerpetual !== undefined) cert.isPerpetual = req.isPerpetual;
      if (req.expiresAt !== undefined) cert.expiresAt = req.expiresAt;
      if (req.contactName !== undefined) cert.contactName = req.contactName;
      if (req.contactPhone !== undefined) cert.contactPhone = req.contactPhone;
      if (req.comment !== undefined) cert.comment = req.comment;
      return { ok: true, certificate: { ...cert } };
    }
    if (req.action === "details") {
      const cert = certs.get(req.id);
      return {
        ok: true,
        certificate: { ...cert },
        usages: usagesByCert.get(req.id) ?? [],
        balanceHistory: historyByCert.get(req.id) ?? [],
      };
    }
    if (req.action === "delete") {
      certs.delete(req.id);
      return { ok: true, deletedId: req.id };
    }
    return { ok: false, error: "Unsupported" };
  };

  return { idActive, idExpired, handle };
}

test("Sales -> Certificates UI supports full admin CRUD, statistics, read-only employee, 0 extra GETs, and mobile layout", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "ag-certs-ui-"));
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
  const origin = `http://127.0.0.1:${server.address().port}`;

  // Login admin via API & rotate nomenclature key + create read-only sales user
  const loginRes = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fio: "Админ", password }),
  });
  const adminCookie = loginRes.headers.getSetCookie()[0].split(";")[0];
  const { token } = await (await fetch(`${origin}/api/nomenclature/connection`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({}),
  })).json();
  await fetch(`${origin}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ fio: "Продавец", password: "user-pass", permissions: ["sales"] }),
  });

  // Start background mock 1C v27 worker
  const store = makeStore();
  let stopped = false;
  let listRequestsCount = 0;
  const workerLoop = (async () => {
    while (!stopped) {
      const res = await fetch(`${origin}${integration}/requests?waitSeconds=1&stock=27`, {
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null);
      if (!res?.ok) continue;
      const { request } = await res.json();
      if (!request) continue;
      if (request.options?.certificates?.action === "list") listRequestsCount += 1;
      const certPayload = store.handle(request.options.certificates);
      await fetch(`${origin}${integration}/stock-results`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: request.id,
          leaseId: request.leaseId,
          status: "completed",
          products: [],
          hasMore: false,
          lastSortValue: null,
          certificates: certPayload,
        }),
      });
    }
  })();
  t.after(async () => { stopped = true; await workerLoop; });

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());

  // 1. Admin desktop 1440px
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(origin);
  await page.fill("#auth-fio", "Админ");
  await page.fill("#auth-password", password);
  await page.click("#auth-login-button");
  await page.waitForSelector("#sales-function-tab:not([hidden])");
  await page.click("#sales-function-tab");
  await page.waitForSelector("#sales-cert-rows tr");

  assert.equal(listRequestsCount, 1, "Initial load should make exactly 1 GET list request");
  assert.equal(await page.locator("#sales-cert-rows tr").count(), 1, "Default filter shows active certificates");

  // Switch to archive and search — must make 0 extra GET requests!
  await page.click('[data-cert-filter="archive"]');
  assert.equal(await page.locator("#sales-cert-rows tr").count(), 2, "Archive shows expired + depleted");
  await page.fill("#sales-cert-search", "1001");
  assert.equal(await page.locator("#sales-cert-rows tr").count(), 1);
  await page.click("#sales-cert-search-clear");
  await page.click('[data-cert-filter="active"]');
  assert.equal(listRequestsCount, 1, "Filtering and searching must trigger 0 extra 1C requests");

  // Create new certificate (default perpetual checked)
  await page.click("#sales-cert-create-btn");
  assert.equal(await page.locator("#sales-cert-perpetual").isChecked(), true);
  await page.click("#sales-cert-gen-code");
  await page.waitForFunction(() => document.querySelector("#sales-cert-code").value === "AC-7777-8888");
  await page.fill("#sales-cert-amount", "4000");
  await page.fill("#sales-cert-contact-name", "Дмитрий");
  await page.click("#sales-cert-form-submit");
  await page.waitForSelector('#sales-cert-rows tr:has-text("AC-7777-8888")');
  assert.equal(listRequestsCount, 1, "Create updates list in place with 0 extra GET");

  // Top up newly created certificate by +1000
  const newRow = page.locator('#sales-cert-rows tr:has-text("AC-7777-8888")');
  await newRow.locator('button:has-text("+ Пополнить")').click();
  await page.click('[data-topup-add="1000"]');
  await page.click("#sales-cert-topup-submit");
  await page.waitForSelector('#sales-cert-rows tr:has-text("AC-7777-8888"):has-text("5 000")');
  assert.equal(listRequestsCount, 1, "Top-up updates list in place with 0 extra GET");

  // Open statistics on used certificate (AC-4829-7315): unified balance history + hover popover on debit row
  await page.locator('#sales-cert-rows tr:has-text("AC-4829-7315") button:has-text("Статистика")').click();
  await page.waitForSelector("#sales-cert-detail-dialog[open]");
  await page.waitForSelector('#sales-cert-detail-body:has-text("История баланса")');
  await page.waitForSelector('#sales-cert-detail-body:has-text("Списание")');
  await page.waitForSelector('#sales-cert-detail-body:has-text("Было 5 000")');
  assert.equal(await page.locator('#sales-cert-detail-body:has-text("Масло моторное")').count(), 0, "Product items are not shown");
  await page.locator(".sales-history-row--usage").first().hover();
  await page.waitForSelector("#sales-cert-usage-popover:not([hidden])");
  await page.waitForSelector('#sales-cert-usage-popover:has-text("Заказ-наряд № 000412")');
  await page.waitForSelector('#sales-cert-usage-popover:has-text("Toyota Camry А123ВС163")');
  await page.waitForSelector('#sales-cert-usage-popover:has-text("+7 927 111-22-33")');
  await page.waitForSelector('#sales-cert-usage-popover:has-text("Осталось к оплате")');
  await page.waitForSelector('#sales-cert-usage-popover:has-text("4 200")');
  assert.equal(await page.locator('#sales-cert-detail-body button:has-text("Удалить")').isDisabled(), true);
  await page.click("#sales-cert-detail-close");
  assert.equal(listRequestsCount, 1, "Closing statistics dialog makes 0 extra GETs");

  // Open print preview modal -> verify A4 blank, QR code SVG, stamp reminder, and 0 extra 1C GETs
  await page.locator('#sales-cert-rows tr:has-text("AC-4829-7315") button:has-text("Печать")').click();
  await page.waitForSelector("#sales-cert-print-dialog[open]");
  await page.waitForSelector('#sales-cert-print-reminder:has-text("Поставить печать")');
  await page.waitForSelector('#sales-cert-print-preview:has-text("Подарочный")');
  await page.waitForSelector('#sales-cert-print-preview:has-text("Самарская область, г. Нефтегорск, ул. Промышленности, 6")');
  await page.waitForSelector('#sales-cert-print-preview:has-text("Без оригинальной печати")');
  await page.waitForSelector('#sales-cert-print-preview svg[aria-label="QR-код сертификата"]');
  await page.click("#sales-cert-print-close");
  assert.equal(listRequestsCount, 1, "Opening print preview makes 0 extra 1C GETs");

  // Delete unused certificate (AC-7777-8888) via details dialog
  await page.locator('#sales-cert-rows tr:has-text("AC-7777-8888") button:has-text("Статистика")').click();
  await page.waitForSelector('#sales-cert-detail-body button:has-text("Удалить"):not([disabled])');
  await page.click('#sales-cert-detail-body button:has-text("Удалить")');
  await page.waitForSelector("#sales-cert-delete-dialog[open]");
  await page.click("#sales-cert-delete-confirm");
  await page.waitForFunction(() => !document.querySelector("#sales-cert-rows").textContent.includes("AC-7777-8888"));

  // Desktop horizontal overflow check
  const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(desktopOverflow, false, "No horizontal overflow on 1440px");

  // Mobile 390px horizontal overflow check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(mobileOverflow, false, "No horizontal overflow on 390px");
  await context.close();

  // 2. Read-only employee with "sales" permission
  const empCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const empPage = await empCtx.newPage();
  await empPage.goto(origin);
  await empPage.fill("#auth-fio", "Продавец");
  await empPage.fill("#auth-password", "user-pass");
  await empPage.click("#auth-login-button");
  await empPage.waitForSelector("#sales-cert-rows tr");
  assert.equal(await empPage.locator("#sales-cert-create-btn").isVisible(), false, "Non-admin cannot see Create button");
  assert.equal(await empPage.locator('#sales-cert-rows button:has-text("+ Пополнить")').count(), 0, "Non-admin cannot see Top-up button");
  assert.equal(await empPage.locator('#sales-cert-rows button:has-text("Статистика")').count(), 1, "Non-admin can view Statistics");
  await empCtx.close();
});
