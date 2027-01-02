import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";

const integrationSecret = "browser-emp-restrictions-ip-secret-32bytes";

test("store employee order restrictions, locked statuses, and workplace vs home IP restrictions work across desktop, tablet, and mobile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-emp-ip-browser-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const sampleOffer = attachPurchaseReference({
    supplier: "rossko",
    brand: "MANN",
    article: "W71295",
    title: "Фильтр масляный MANN W712/95",
    price: 520,
    quantity: 6,
    deliveryDate: "2026-12-29",
    warehouse: "Склад Центр",
  }, { supplier: "rossko", partGuid: "fixture-guid", stockId: "fixture-stock" });

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: {
      streamSearch: async (_query, emit) => {
        emit({ type: "supplier_started", supplier: "rossko" });
        emit({ type: "result", result: sampleOffer });
        emit({ type: "supplier_completed", supplier: "rossko", count: 1 });
        emit({ type: "done" });
      },
      listSupplierSessions: () => [
        { supplier: "rossko", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null },
      ],
      partKomOrderHistory: async () => ({ orders: [], limited: false }),
      supplierOrderHistory: async () => ({ orders: [], limited: false }),
      realCartOrder: {
        refresh: async (lines) => lines,
        choices: async () => ({}),
        prepare: async (_supplier, lines) => async () => ({
          confirmed: lines.map((item) => ({
            id: item.id,
            acceptedQuantity: item.quantity,
            orderIds: ["RSK-777"],
          })),
          rejected: [],
        }),
      },
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    // Seed 1C statuses & 2 work orders (1 active "В работе", 1 locked "Готов к проверке")
    const allStatuses = ["В работе", "Готов к проверке", "Готов к отправке", "Обратить внимание", "Завершен"];
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: allStatuses }),
    })).status, 200);

    const activeDocId = randomUUID();
    const lockedDocId = randomUUID();
    const productId = randomUUID();
    const workId = randomUUID();

    const activeCard = {
      documentId: activeDocId,
      number: "ЗН-000910",
      date: "2026-12-27T10:15:00",
      vehicleName: "Toyota RAV4 | Е555КХ163",
      status: "В работе",
      responsibleFio: "Менеджер Магазина",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required",
      amountDue: 4200,
    };
    const lockedCard = {
      documentId: lockedDocId,
      number: "ЗН-000911",
      date: "2026-12-27T09:40:00",
      counterpartyName: "ООО АвтоПарк",
      vehicleName: "Договор № 77",
      status: "Готов к проверке",
      responsibleFio: "Менеджер Магазина",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required",
      amountDue: 2700,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(activeCard),
    })).status, 200);
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(lockedCard),
    })).status, 200);

    // Connect 1C worker
    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];
    const connRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: "{}",
    });
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const makeDetails = (isLegal = false) => ({
      customer: isLegal ? "ООО АвтоПарк" : "Соколов Игорь",
      customerId: randomUUID(),
      contract: isLegal ? "Договор № 77" : "Основной договор",
      contractId: randomUUID(),
      mileage: 84200,
      vin: "JTMRFREV40D123456",
      keySlot: 5,
      isLegalEntity: isLegal,
      cashPayment: !isLegal,
      vat: false,
      vatIncluded: true,
      vatRate: 20,
      total: 4200,
      cashTotal: isLegal ? null : 4200,
      discountAmount: 0,
      discountPercent: 0,
      header: {
        organization: "ИП Автосервис",
        warehouse: "Основной склад",
        kind: "Ремонт",
        posted: true,
        certificateCount: 0,
        certificateAmount: 0,
      },
      goods: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId,
          name: "Фильтр масляный MANN W712/95",
          article: "W712/95",
          quantity: 1,
          price: 2700,
          original: 0,
          replacement: 0,
          returnDays: null,
          discountPercent: 0,
          discountAmount: 0,
          total: 2700,
          stock: 6,
          seller: "Менеджер Магазина",
          performer: "Сидоров И.П.",
        },
      ],
      work: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId: workId,
          name: "Замена масла и фильтра ДВС",
          performer: "Сидоров И.П.",
          price: 1500,
          hours: 1,
          multiplier: 1,
          total: 1500,
          seller: "Менеджер Магазина",
        },
      ],
    });

    // Background 1C mock loops for repairs refresh + nomenclature/orderEdit
    workerLoop = Promise.all([
      (async () => {
        while (!stopWorker) {
          try {
            const refPoll = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, {
              headers: secretHeaders,
            }).catch(() => null);
            if (!refPoll?.ok) continue;
            const refData = await refPoll.json().catch(() => null);
            const job = refData?.request;
            if (!job) continue;
            const cards = (Array.isArray(job.documentIds) ? job.documentIds : []).map((id) =>
              id === lockedDocId ? lockedCard : activeCard,
            );
            const isLocked = job.documentIds?.[0] === lockedDocId;
            await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: cards,
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: makeDetails(isLocked) } : {}),
              }),
            });
          } catch {
            if (stopWorker) break;
          }
        }
      })(),
      (async () => {
        while (!stopWorker) {
          try {
            const stockPoll = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, {
              headers: workerHeaders,
            }).catch(() => null);
            if (!stockPoll?.ok) continue;
            const stockData = await stockPoll.json().catch(() => null);
            const job = stockData?.request;
            if (!job) continue;
            const oe = job.options?.orderEdit;
            let orderEdit = undefined;
            if (oe?.action === "openOrders") {
              orderEdit = { view: "openOrders", items: [], totalCount: 0, hasMore: false };
            } else if (oe?.action === "getOrder") {
              const isLocked = oe.documentId === lockedDocId;
              orderEdit = {
                view: "getOrder",
                found: true,
                documentType: "workOrder",
                card: isLocked ? lockedCard : activeCard,
                details: makeDetails(isLocked),
                drafts: [],
              };
            } else if (oe?.action === "listPerformers") {
              orderEdit = { view: "listPerformers", items: [{ id: randomUUID(), name: "Сидоров Иван Петрович" }] };
            } else if (oe?.action === "documents" && oe.operation === "lookup" && oe.field === "userId") {
              orderEdit = { view: "documents", operation: "lookup", items: [{ id: randomUUID(), name: "Менеджер Магазина (1С)" }] };
            }
            await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
              method: "POST",
              headers: workerHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "completed",
                products: [
                  {
                    id: productId,
                    name: "Фильтр масляный MANN W712/95",
                    code: "00-000712",
                    article: "W712/95",
                    brand: "MANN",
                    quantity: 6,
                    price: 2700,
                    storagePlace: "A-02",
                  },
                ],
                hasMore: false,
                ...(orderEdit ? { orderEdit } : {}),
              }),
            });
          } catch {
            if (stopWorker) break;
          }
        }
      })(),
    ]);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    const setupRoutes = async (page) => {
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
          return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
        }
        if (url.origin !== origin) return route.abort();
        return route.continue();
      });
    };

    const assertNoHorizontalOverflow = async (page, label) => {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        metrics.scrollWidth <= metrics.clientWidth + 1,
        `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
      );
    };

    // 1. Admin configures «Сотрудник магазина (1С)» preset in Position Dialog + IP restrictions on Employee across 1440x900, 960x600, 390x844
    const adminContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "10.50.0.10" },
    });
    const adminPage = await adminContext.newPage();
    const pageErrors = [];
    adminPage.on("pageerror", (err) => pageErrors.push(err.message));
    await setupRoutes(adminPage);

    await adminContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
      headers: { "X-Forwarded-For": "10.50.0.10" },
    });

    await adminPage.goto(origin);
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-users").click();

    // Open Position Dialog -> click «+ Новая должность» -> switch to «Заказ-наряды» -> click preset «Сотрудник магазина (1С)»
    await adminPage.locator("#user-positions-open").click();
    const posDialog = adminPage.locator("#user-positions-dialog");
    await posDialog.waitFor({ state: "visible" });
    await posDialog.locator("#user-positions-add").click();
    const posForm = posDialog.locator("#user-positions-form");
    await posForm.waitFor({ state: "visible" });
    await posForm.locator('input[name="name"]').fill("Сотрудник магазина");
    await posForm.locator('#user-position-permissions input[value="markup"]').check();
    await posForm.locator('#user-position-permissions input[value="repairs"]').check();
    await posForm.locator('#user-position-permissions input[value="nomenclature"]').check();
    await posForm.locator('[data-position-section="pricing"]').click();
    await posForm.locator('[data-pricing-preset="full_with_order"]').click();
    await posForm.locator('[data-position-section="repairs"]').click();

    const storePresetBtn = posForm.locator('[data-repairs-preset="store_employee"]');
    await storePresetBtn.waitFor({ state: "visible" });
    await storePresetBtn.click();

    assert.equal(await posForm.locator('input[name="orderCanEditOrders"]').isChecked(), true);
    assert.equal(await posForm.locator('input[name="orderForbidGoodsPriceEdit"]').isChecked(), true);
    assert.equal(await posForm.locator('input[name="orderForbidUnpost"]').isChecked(), true);
    assert.equal(await posForm.locator('input[name="orderForbidDeletionMark"]').isChecked(), true);
    assert.equal(await posForm.locator('input[name="orderForbidEditCompletedOrders"]').isChecked(), true);

    // Check layout across Desktop 1440x900, Tablet 960x600, Mobile 390x844 while Position Dialog is open
    for (const [w, h, lbl] of [[1440, 900, "desktop-pos"], [960, 600, "tablet-pos"], [390, 844, "mobile-pos"]]) {
      await adminPage.setViewportSize({ width: w, height: h });
      await assertNoHorizontalOverflow(adminPage, lbl);
      if (w === 390) {
        const fontSize = await posForm.locator('input[name="name"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        assert.ok(fontSize >= 16, `Expected mobile input font-size >= 16px, got ${fontSize}px`);
      }
    }
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    await posForm.locator('button[type="submit"]').click();
    await posDialog.locator('#user-positions-list li', { hasText: "Сотрудник магазина" }).waitFor({ state: "visible" });
    await posDialog.locator("#user-positions-close").click();

    // Create Store Employee via API with 1C user, then configure IP restriction via UI in user card
    const positionsBody = await (await adminContext.request.get(`${origin}/api/users/positions`)).json();
    const storePos = positionsBody.positions.find((p) => p.name === "Сотрудник магазина");
    assert.ok(storePos);

    const createEmpRes = await adminContext.request.post(`${origin}/api/users`, {
      data: {
        fio: "Менеджер Магазина",
        password: "store-password-123",
        positionId: storePos.id,
        permissions: ["markup", "nomenclature", "repairs"],
        oneCUser: { id: randomUUID(), name: "Менеджер Магазина (1С)" },
      },
    });
    assert.equal(createEmpRes.status(), 201);

    // Reload users settings and configure IP restrictions via UI («+ Текущий IP» button!)
    await adminPage.reload();
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-users").click();

    const empRow = adminPage.locator(".users-list__row").filter({
      has: adminPage.locator("summary strong", { hasText: "Менеджер Магазина" }),
    });
    await empRow.locator("summary").click();
    await empRow.locator("[data-user-security-toggle]").click();

    const ipEnabledCheckbox = empRow.locator('input[name="ipRestrictionsEnabled"]');
    await ipEnabledCheckbox.check();
    await empRow.locator(".users-ip-suggest-btn", { hasText: "10.50.0.10" }).click();
    assert.match(await empRow.locator('textarea[name="ipAllowedIps"]').inputValue(), /10\.50\.0\.10/);

    // Verify mobile input font-size >= 16px on IP textarea too
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(adminPage, "mobile-user-ip");
    const ipTextareaFontSize = await empRow.locator('textarea[name="ipAllowedIps"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(ipTextareaFontSize >= 16, `Expected mobile IP textarea font-size >= 16px, got ${ipTextareaFontSize}px`);
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    await empRow.locator('button[type="submit"]').click();
    await empRow.locator('.auth-feedback[data-state="success"]').waitFor({ state: "visible" });
    assert.match(await empRow.locator("summary").first().textContent(), /IP-доступ \(1 IP/);
    await adminContext.close();

    // 2. Store Employee on WORKPLACE IP (10.50.0.10) — Desktop Workspace (1440x900)
    const workContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "10.50.0.10" },
    });
    await workContext.addInitScript(() => {
      localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1");
    });
    const workPage = await workContext.newPage();
    workPage.on("pageerror", (err) => pageErrors.push(err.message));
    await setupRoutes(workPage);

    const workLogin = await workContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Менеджер Магазина", password: "store-password-123" },
      headers: { "X-Forwarded-For": "10.50.0.10" },
    });
    assert.equal(workLogin.status(), 200);

    await workPage.goto(origin);
    await workPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    assert.equal(await workPage.locator("#auth-remote-badge").count(), 0);

    // Switch to «Заказ-наряды»
    await workPage.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    const activeOrderRow = workPage.locator(".dg-repairs-journal tbody tr").filter({ hasText: "910" }).first();
    await activeOrderRow.waitFor({ state: "visible" });

    // Right-click row context menu: «Провести» & «Создать на основании» visible, «Отмена проведения» & «Пометить на удаление» HIDDEN!
    await activeOrderRow.click({ button: "right" });
    const ctxMenu = workPage.locator(".dg-ctx-menu:not([hidden])").first();
    await ctxMenu.waitFor({ state: "visible" });
    const ctxText = await ctxMenu.textContent();
    assert.match(ctxText, /Провести/);
    assert.match(ctxText, /Создать на основании/);
    assert.doesNotMatch(ctxText, /Отмена проведения/);
    assert.doesNotMatch(ctxText, /Пометить на удаление/);
    await workPage.keyboard.press("Escape");

    // Double-click active work order ("В работе"): catalog goods price is NOT editable, quantity IS editable, admin-only Organization/Number are read-only
    await activeOrderRow.dblclick();
    const orderDialog = workPage.locator('dialog[aria-labelledby="repair-order-title"]');
    await orderDialog.waitFor({ state: "visible" });
    await orderDialog.locator("tr.order-committed-row").first().waitFor({ state: "visible" });

    const goodsCommittedRow = orderDialog.locator("#repair-order-goods tr.order-committed-row").first();
    assert.equal(await goodsCommittedRow.locator('[data-dg-edit-cell="quantity"]').count(), 1, "Goods quantity must be editable");
    assert.equal(await goodsCommittedRow.locator('[data-dg-edit-cell="price"]').count(), 0, "Catalog goods price must NOT be editable when forbidGoodsPriceEdit is true");

    // Admin-only header field Organization is readOnly while operational Mileage is editable
    assert.equal(await orderDialog.locator('input[data-ro-field="mileage"]').getAttribute("readonly"), null);
    assert.notEqual(await orderDialog.locator('input[data-ro-field="organizationId"]').getAttribute("readonly"), null);
    await assertNoHorizontalOverflow(workPage, "desktop-workplace-order");

    // Return to list and open locked-status order ("Готов к проверке"): shows lock reason banner and no «Провести» save button
    await workPage.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    const lockedRow = workPage.locator(".dg-repairs-journal tbody tr").filter({ hasText: "911" }).first();
    await lockedRow.waitFor({ state: "visible" });
    await lockedRow.dblclick();
    await orderDialog.locator(".dg-ro-banner").waitFor({ state: "visible" });
    assert.match(await orderDialog.locator(".dg-ro-banner").textContent(), /Готов к проверке/);
    assert.equal(await orderDialog.locator('[data-order-pc-save="post"]').count(), 0);
    await workContext.close();

    // 3. Same Store Employee on HOME PC IP (178.45.100.22) across Desktop (1440x900), Tablet (960x600), and Mobile (390x844)
    const homeContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "178.45.100.22" },
    });
    await homeContext.addInitScript(() => {
      localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0");
    });
    const homePage = await homeContext.newPage();
    homePage.on("pageerror", (err) => pageErrors.push(err.message));
    await setupRoutes(homePage);

    const homeLogin = await homeContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Менеджер Магазина", password: "store-password-123" },
      headers: { "X-Forwarded-For": "178.45.100.22" },
    });
    assert.equal(homeLogin.status(), 200);

    await homePage.goto(origin);
    await homePage.waitForFunction(() => window.aggregatorAuthState?.ready);

    // Zero auxiliary badges or IP/home labels anywhere on the page; «Заказ-наряды» tab is hidden, «Проценка» & «Номенклатура» open without create/edit buttons
    assert.equal(await homePage.locator("#auth-remote-badge").count(), 0);
    const toolbarText = await homePage.locator("#auth-toolbar").textContent();
    assert.doesNotMatch(toolbarText, /домашн|удалён|только просмотр|IP/i);
    assert.equal(await homePage.locator("#repairs-function-tab").isHidden(), true);
    assert.equal(await homePage.locator("#markup-function-tab").isHidden(), false);
    assert.equal(await homePage.locator("#nomenclature-function-tab").isHidden(), false);

    // Pricing ("Проценка") is enabled on home IP -> ALL position pricingSettings (order history, cart, checkout, garage) MUST be available without IP restriction!
    assert.equal(await homePage.locator("#history-toggle").isVisible(), true);
    assert.equal(await homePage.locator("#garage-toggle").isVisible(), true);
    await homePage.locator("#article-input").fill("W71295");
    await homePage.locator("#submit-button").click();
    await homePage.locator("#results-body .cart-offer-button").first().waitFor({ state: "visible" });
    assert.equal(await homePage.locator("#results-body .cart-quantity").first().isVisible(), true);
    assert.equal(await homePage.locator("#results-body .garage-offer-button").first().isVisible(), true);
    await homePage.locator("#results-body .cart-offer-button").first().click();
    await homePage.locator("#cart-toggle").waitFor({ state: "visible" });
    await homePage.locator("#cart-toggle").click();
    await homePage.locator("#cart-modal").waitFor({ state: "visible" });
    assert.equal(await homePage.locator("#cart-checkout").isVisible(), true);
    await homePage.locator("#cart-close").click();
    await homePage.locator("#history-toggle").click();
    await homePage.locator("#history-modal").waitFor({ state: "visible" });
    await homePage.locator("#history-close").click();

    await homePage.locator("#nomenclature-function-tab").click();
    await homePage.locator("#nomenclature-function").waitFor({ state: "visible" });
    assert.equal(await homePage.locator("#nomenclature-create-open").isVisible(), false);

    for (const [w, h, lbl] of [[1440, 900, "desktop-home"], [960, 600, "tablet-home"], [390, 844, "mobile-home"]]) {
      await homePage.setViewportSize({ width: w, height: h });
      await assertNoHorizontalOverflow(homePage, lbl);
    }

    await homeContext.close();

    // 4. PC UI Kit Default on Any Window Width + Employee UI Kit Toggle + Phone Automatic Mobile Mode
    const pcNarrowContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "10.50.0.10" },
    });
    const pcPage = await pcNarrowContext.newPage();
    pcPage.on("pageerror", (err) => pageErrors.push(err.message));
    await setupRoutes(pcPage);

    const pcLogin = await pcNarrowContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Менеджер Магазина", password: "store-password-123" },
      headers: { "X-Forwarded-For": "10.50.0.10" },
    });
    assert.equal(pcLogin.status(), 200);

    await pcPage.goto(origin);
    await pcPage.waitForFunction(() => window.aggregatorAuthState?.ready);

    // Default on PC is Desktop Workspace UI Kit, and non-admin employee sees #dw-mode-toggle even without #settings-toggle
    assert.equal(await pcPage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), true);
    assert.equal(await pcPage.locator("#settings-toggle").isVisible(), false);
    assert.equal(await pcPage.locator("#dw-mode-toggle").isVisible(), true);
    assert.match(await pcPage.locator("#dw-mode-toggle").textContent(), /Мобильный вид/);

    await pcPage.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    await pcPage.locator(".dg-repairs-journal tbody tr").filter({ hasText: "910" }).first().waitFor({ state: "visible" });

    // Shrinking PC browser window below 1201px (1024px -> 960px -> 780px -> 640px, and even 460px on a 1920px PC monitor) MUST keep PC UI Kit active!
    await pcPage.evaluate(() => {
      Object.defineProperty(window.screen, "width", { get: () => 1920, configurable: true });
    });
    for (const [w, h] of [[1024, 768], [960, 600], [780, 700], [640, 700], [460, 700]]) {
      await pcPage.setViewportSize({ width: w, height: h });
      assert.equal(
        await pcPage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")),
        true,
        `PC UI Kit must stay active when window is resized to ${w}x${h}`,
      );
      assert.equal(await pcPage.locator("#dw-sidebar").isVisible(), true, `PC sidebar visible at ${w}x${h}`);
      assert.equal(await pcPage.locator("#repairs-pc-mount").isVisible(), true, `PC DataGrid table visible at ${w}x${h}`);
      assert.equal(await pcPage.locator("#dw-mode-toggle").isVisible(), true, `UI Kit switcher visible at ${w}x${h}`);
      await assertNoHorizontalOverflow(pcPage, `pc-narrow-${w}x${h}`);
    }

    // At narrowed PC window (960x600), non-admin employee manually toggles to Mobile/Compact UI and back to PC UI Kit
    await pcPage.setViewportSize({ width: 960, height: 600 });
    await pcPage.locator("#dw-mode-toggle").click();
    await pcPage.waitForFunction(() => !document.documentElement.classList.contains("desktop-workspace"));
    assert.equal(await pcPage.evaluate(() => localStorage.getItem("autoservice.desktopWorkspaceEnabled")), "0");
    assert.equal(await pcPage.locator("#dw-sidebar").isVisible(), false);
    assert.equal(await pcPage.locator(".function-tabs").isVisible(), true);
    assert.equal(await pcPage.locator("#dw-mode-toggle").isVisible(), true, "Non-admin keeps switcher in narrowed mobile view");
    assert.match(await pcPage.locator("#dw-mode-toggle").textContent(), /Вид ПК/);
    await assertNoHorizontalOverflow(pcPage, "pc-toggled-mobile-960");

    // Employee switches back to PC UI Kit at 960x600 and reloads — stays in PC UI Kit without FOUC
    await pcPage.locator("#dw-mode-toggle").click();
    await pcPage.waitForFunction(() => document.documentElement.classList.contains("desktop-workspace"));
    assert.equal(await pcPage.evaluate(() => localStorage.getItem("autoservice.desktopWorkspaceEnabled")), "1");
    await pcPage.reload();
    await pcPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    assert.equal(await pcPage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), true);
    assert.equal(await pcPage.locator("#dw-sidebar").isVisible(), true);
    await pcNarrowContext.close();

    // 5. Real Phone Context (iPhone 390x844 touch + mobile UA) -> automatically opens Mobile UI, hides PC toggle
    const phoneContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      extraHTTPHeaders: { "X-Forwarded-For": "10.50.0.10" },
    });
    const phonePage = await phoneContext.newPage();
    phonePage.on("pageerror", (err) => pageErrors.push(err.message));
    await setupRoutes(phonePage);
    const phoneLogin = await phoneContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Менеджер Магазина", password: "store-password-123" },
      headers: { "X-Forwarded-For": "10.50.0.10" },
    });
    assert.equal(phoneLogin.status(), 200);
    await phonePage.goto(origin);
    await phonePage.waitForFunction(() => window.aggregatorAuthState?.ready);
    assert.equal(await phonePage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), false);
    assert.equal(await phonePage.locator("#dw-sidebar").isVisible(), false);
    assert.equal(await phonePage.locator("#dw-mode-toggle").isVisible(), false);
    assert.equal(await phonePage.locator(".function-tabs").isVisible(), true);
    await assertNoHorizontalOverflow(phonePage, "real-phone-390x844");
    await phoneContext.close();

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorker = true;
    await browser?.close().catch(() => {});
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    await workerLoop?.catch(() => {});
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});
