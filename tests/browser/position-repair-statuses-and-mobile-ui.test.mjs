import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integrationSecret = "position-repair-statuses-mobile-ui-secret-32b";

test("position allowedStatusTargets and tablet/mobile work-order UI Kit colors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-pos-repair-statuses-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;
  const recordedStatusChanges = [];
  const recordedDraftSaves = [];

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    // 1. Seed 1C statuses & one rich legal-entity work order
    const allStatuses = [
      "В работе",
      "Готов к проверке",
      "Готов к отправке",
      "Обратить внимание",
      "Отложен до согласования",
      "Завершен",
    ];
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: allStatuses }),
    })).status, 200);

    const docId = randomUUID();
    let cardState = {
      documentId: docId,
      number: "ЗН-000482",
      date: "2026-12-16T09:30:00",
      vehicleName: "Toyota Land Cruiser Prado | А777МР163",
      status: "В работе",
      responsibleFio: "Мастер Тестовый",
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
      paymentStatus: "payment_required",
      amountDue: 18450,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(cardState),
    })).status, 200);

    // Connect 1C worker for status changes & repair refresh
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

    const detailsSnapshot = () => ({
      customer: "Иванов Алексей Петрович",
      contract: "Договор ТО № 42/2026",
      mileage: 118400,
      vin: "JTEBR3FJ00K123456",
      keySlot: 7,
      cashPayment: true,
      total: 18450,
      cashTotal: 17520,
      cardTotal: 18450,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      goods: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId: randomUUID(),
          name: "Масло моторное 5W-30 Синтетика 5л",
          article: "08880-80845",
          quantity: 1,
          price: 6850,
          total: 6850,
          discountPercent: 0,
          discountAmount: 0,
          stock: 6,
          original: 4,
          replacement: 2,
          returnDays: null,
          seller: "Кладовщик А.",
          addedAt: "2026-12-16T09:40:00",
        },
        {
          rowId: randomUUID(),
          lineNumber: 2,
          productId: randomUUID(),
          name: "Фильтр масляный оригинальный Toyota",
          article: "90915-YZZJ3",
          quantity: 2,
          price: 2200,
          total: 4400,
          discountPercent: 0,
          discountAmount: 0,
          stock: 12,
          original: 12,
          replacement: 0,
          returnDays: null,
          seller: "Кладовщик А.",
          addedAt: "2026-12-16T09:42:00",
        },
      ],
      work: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          name: "Замена масла ДВС и масляного фильтра",
          performer: "Петров И.С.",
          price: 2400,
          hours: 1,
          multiplier: 1,
          total: 2400,
          seller: "Мастер Тестовый",
        },
        {
          rowId: randomUUID(),
          lineNumber: 2,
          name: "Диагностика ходовой части и тормозной системы",
          performer: "Сидоров А.В.",
          price: 4800,
          hours: 2,
          multiplier: 1,
          total: 4800,
          seller: "Мастер Тестовый",
        },
      ],
    });

    const stateItems = [
      { id: randomUUID(), name: "В работе" },
      { id: randomUUID(), name: "Готов к проверке" },
      { id: randomUUID(), name: "Готов к отправке" },
      { id: randomUUID(), name: "Обратить внимание" },
      { id: randomUUID(), name: "Отложен до согласования" },
      { id: randomUUID(), name: "Завершен", completionVariant: "success" },
    ];

    // Background 1C workers: repairs refresh + stock=41 documents/repairStatus
    workerLoop = (async () => {
      const refreshPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const replyRes = await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: [cardState],
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: detailsSnapshot() } : {}),
              }),
            });
            if (!replyRes.ok) console.error("refresh reply failed:", replyRes.status, await replyRes.text());
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      const stockPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=41&waitSeconds=1`, { headers: workerHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const oe = job.options?.orderEdit;
            if (oe?.action === "documents" && oe.operation === "states") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "documents",
                    operation: "states",
                    documentId: docId,
                    version: "v1",
                    items: stateItems.map((s) => ({ ...s, current: s.name === cardState.status })),
                  },
                }),
              });
            } else if (oe?.action === "documents" && oe.operation === "setState") {
              const matched = stateItems.find((s) => s.id === oe.stateId);
              const target = matched?.name || oe.stateName || "";
              recordedStatusChanges.push(target);
              cardState = { ...cardState, status: target };
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "documents",
                    operation: "setState",
                    documentId: docId,
                    state: target,
                    completed: false,
                    card: cardState,
                  },
                }),
              });
            } else if (oe?.action === "saveDrafts") {
              recordedDraftSaves.push(oe);
              const savedDrafts = (oe.add || []).map((entry) => ({
                id: randomUUID(),
                itemType: entry.itemType || "goods",
                draftAction: entry.draftAction || "add",
                existsInBase: Boolean(entry.productId),
                ...(entry.productId ? { productId: entry.productId } : {}),
                name: entry.name || "Позиция",
                ...(entry.article ? { article: entry.article } : {}),
                quantity: Number(entry.quantity) || 1,
                price: Number(entry.price) || 0,
                ...(entry.noWriteOff ? { noWriteOff: true } : {}),
                ...(entry.noAccounting ? { noAccounting: true } : {}),
                ...(entry.targetRowId ? { targetRowId: entry.targetRowId } : {}),
                ...(entry.targetLineNumber ? { targetLineNumber: entry.targetLineNumber } : {}),
                authorName: oe.authorName || "Мастер 1С",
                addedAt: "2026-12-16T10:20:00",
              }));
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "saveDrafts",
                    ok: true,
                    documentId: docId,
                    drafts: savedDrafts,
                    draftsCount: savedDrafts.length,
                    missingDraftsCount: 0,
                    card: cardState,
                  },
                }),
              });
            }
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      await Promise.all([refreshPoll, stockPoll]);
    })();

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript(() => {
      localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0");
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/notifications/orders" && route.request().method() === "GET") {
        return route.fulfill({
          status: 200,
          json: { unreadCount: 0, unreadCancellationCount: 0, latestId: 0, nextBefore: null, nextBeforePriority: null, entries: [] },
        });
      }
      return route.continue();
    });

    const login = async (fio, password) => {
      const res = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(res.status(), 200);
    };
    const ready = async () => {
      await page.waitForFunction(() => window.aggregatorAuthState?.ready);
      await page.waitForTimeout(250);
    };

    // 2. Admin opens Position Settings -> Заказ-наряды and selects custom 1C statuses
    await login("Администратор", "admin-pass-123");
    await page.goto(origin);
    await ready();

    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-users").click();
    await page.locator("#user-positions-open").click();

    const posDialog = page.locator("#user-positions-dialog");
    await posDialog.waitFor({ state: "visible" });
    await posDialog.getByRole("button", { name: "Новая должность" }).click();
    await posDialog.getByRole("textbox", { name: "Название" }).fill("Старший мастер");
    await posDialog.locator('#user-position-permissions input[value="repairs"]').check();
    await posDialog.getByRole("tab", { name: /Заказ-наряды/ }).click();

    const changeCheck = posDialog.locator('input[name="canChangeRepairStatus"]');
    const allowedBox = posDialog.locator("#user-position-allowed-statuses-box");
    const allowedList = posDialog.locator("#user-position-allowed-statuses");

    // Disabled until canChangeRepairStatus is checked
    assert.equal(await changeCheck.isChecked(), false);
    assert.equal(await allowedBox.evaluate((el) => el.classList.contains("is-disabled")), true);

    await posDialog.locator('input[name="showAllOpenRepairs"]').check();
    await changeCheck.check();
    assert.equal(await allowedBox.evaluate((el) => el.classList.contains("is-disabled")), false);

    // Checkboxes populated from 1C open statuses (terminal "Завершен" is excluded by /api/repairs/statuses)
    const labels = await allowedList.locator("label").allTextContents();
    assert.equal(labels.length, allStatuses.length - 1);

    // Select custom 4 statuses via "Снять все" + manual picks
    await posDialog.locator("#user-position-allowed-statuses-none").click();
    for (const status of ["В работе", "Готов к проверке", "Обратить внимание", "Отложен до согласования"]) {
      await allowedList.locator("label", { hasText: status }).locator("input").check();
    }
    assert.match((await posDialog.locator("#user-position-allowed-status-note").textContent()) ?? "", /4/);

    // Configure draft fields: enable drafts + total + noWriteOff + noAccounting
    const draftFieldsBox = posDialog.locator("#user-position-draft-fields-box");
    assert.equal(await draftFieldsBox.evaluate((el) => el.classList.contains("is-disabled")), true);
    await posDialog.locator('input[name="canAddOrderDrafts"]').check();
    assert.equal(await draftFieldsBox.evaluate((el) => el.classList.contains("is-disabled")), false);
    assert.equal(await posDialog.locator('input[name="draftFieldTotal"]').isChecked(), false);
    assert.equal(await posDialog.locator('input[name="draftFieldNoWriteOff"]').isChecked(), false);
    assert.equal(await posDialog.locator('input[name="draftFieldNoAccounting"]').isChecked(), false);
    await posDialog.locator('input[name="draftFieldTotal"]').check();
    await posDialog.locator('input[name="draftFieldNoWriteOff"]').check();
    await posDialog.locator('input[name="draftFieldNoAccounting"]').check();

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await draftFieldsBox.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "positions-draft-fields.png") });
    }

    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText("Смена статуса (4)").waitFor();
    await posDialog.getByText("Черновики (сумма, не спис., не учит.)").waitFor();
    await posDialog.getByRole("button", { name: "Закрыть должности" }).click();

    const { positions } = await (await context.request.get(`${origin}/api/users/positions`)).json();
    const masterPos = positions.find((p) => p.name === "Старший мастер");
    assert.ok(masterPos);
    assert.deepEqual(
      [...masterPos.repairSettings.allowedStatusTargets].sort(),
      ["В работе", "Готов к проверке", "Обратить внимание", "Отложен до согласования"].sort(),
    );
    assert.deepEqual(masterPos.repairSettings.draftFields, {
      price: true,
      quantity: true,
      total: true,
      noWriteOff: true,
      noAccounting: true,
      performer: true,
    });

    // Create employee with this position & 1C user
    assert.equal((await context.request.post(`${origin}/api/users`, {
      data: {
        fio: "Мастер Тестовый",
        password: "emp-password-123",
        permissions: ["repairs"],
        positionId: masterPos.id,
        oneCUser: { id: randomUUID(), name: "Мастер 1С" },
      },
    })).status(), 201);

    // 3. Employee opens work order on TABLET (1024x768) with active New Year green theme
    await login("Мастер Тестовый", "emp-password-123");
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(origin);
    await ready();
    await page.evaluate(() => { document.documentElement.dataset.theme = "new-year"; });

    await page.locator("#repairs-rows .repair-order-link").first().waitFor({ state: "visible" });
    await page.locator("#repairs-rows .repair-order-link").first().click();

    const orderDialog = page.locator('dialog.repair-order[aria-labelledby="repair-order-title"]');
    await orderDialog.waitFor({ state: "visible" });
    const changeStatusBtn = orderDialog.locator(".repair-header-edit");
    await changeStatusBtn.waitFor({ state: "visible" });

    // Verify tablet UI Kit emerald colors & zero horizontal overflow
    const tabletAudit = await orderDialog.evaluate((dlg) => {
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      const statusBtn = dlg.querySelector(".repair-header-edit");
      const activeTab = dlg.querySelector('.repair-order-tabs [aria-selected="true"]');
      const activeTabSum = activeTab?.querySelector(".repair-order-tab-sum");
      const activePay = dlg.querySelector('.repair-order-payment button[aria-pressed="true"]');
      const thead = dlg.querySelector(".repair-order-table thead");
      return {
        accent,
        overflow: dlg.scrollWidth > dlg.clientWidth + 1,
        statusBtnColor: statusBtn ? getComputedStyle(statusBtn).color : "",
        tabBorder: activeTab ? getComputedStyle(activeTab).borderBottomColor : "",
        tabSumColor: activeTabSum ? getComputedStyle(activeTabSum).color : "",
        payBg: activePay ? getComputedStyle(activePay).backgroundColor : "",
        theadBg: thead ? getComputedStyle(thead).backgroundColor : "",
      };
    });
    // New Year theme --accent is #165b49 -> rgb(22, 91, 73); --accent-dark is #0e4436 -> rgb(14, 68, 54)
    assert.equal(tabletAudit.overflow, false, "Tablet work order must not overflow horizontally");
    assert.equal(tabletAudit.statusBtnColor, "rgb(14, 68, 54)", `Change-status button should use UI Kit primary hover ink, got ${tabletAudit.statusBtnColor}`);
    assert.equal(tabletAudit.tabBorder, "rgb(22, 91, 73)", `Active tab underline should use UI Kit primary, got ${tabletAudit.tabBorder}`);
    assert.equal(tabletAudit.tabSumColor, "rgb(22, 91, 73)", `Active tab sum should use UI Kit primary, got ${tabletAudit.tabSumColor}`);
    assert.equal(tabletAudit.payBg, "rgb(22, 91, 73)", `Active payment button should use UI Kit primary, got ${tabletAudit.payBg}`);
    assert.equal(tabletAudit.theadBg, "rgb(230, 236, 243)", `Table header should use UI Kit --dg-chrome-strong, got ${tabletAudit.theadBg}`);

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "work-order-tablet-goods.png") });
    }

    // Open status popup and verify ONLY the 4 configured 1C statuses are offered
    await changeStatusBtn.click();
    const statePopup = page.locator("dialog.doc-popup[open]");
    await statePopup.waitFor({ state: "visible" });
    const stateSelect = statePopup.locator("select");
    await stateSelect.waitFor({ state: "visible" });
    const offeredOptions = await stateSelect.locator("option").evaluateAll((opts) =>
      opts.filter((o) => o.value).map((o) => o.textContent.trim()),
    );
    assert.deepEqual(
      [...offeredOptions].sort(),
      ["В работе", "Готов к проверке", "Обратить внимание", "Отложен до согласования"].sort(),
    );

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "work-order-tablet-status-popup.png") });
    }

    // Apply custom 1C status "Обратить внимание"
    await stateSelect.selectOption({ label: "Обратить внимание" });
    await statePopup.getByRole("button", { name: "Применить" }).click();
    await statePopup.waitFor({ state: "hidden" });
    assert.deepEqual(recordedStatusChanges, ["Обратить внимание"]);

    // Reopen work order (stateButton closes dialog on success) and switch to Works tab on tablet
    await page.locator("#repairs-rows .repair-order-link").first().click();
    await orderDialog.waitFor({ state: "visible" });
    await orderDialog.locator(".repair-order-tabs button", { hasText: "Работы" }).waitFor({ state: "visible" });
    await orderDialog.locator(".repair-order-tabs button", { hasText: "Работы" }).click();
    await orderDialog.locator(".repair-order-performer-chip").first().click();
    const chipBg = await orderDialog.locator('.repair-order-performer-chip[aria-pressed="true"]').evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(chipBg, "rgb(22, 91, 73)", `Active performer chip must use UI Kit primary, got ${chipBg}`);

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "work-order-tablet-works.png") });
    }

    // 4. Resize to MOBILE (390x844) and verify UI Kit colors + responsive layout (zero overflow, no slate overrides)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await orderDialog.locator(".repair-order-tabs button", { hasText: "Товары" }).click();
    await page.waitForTimeout(100);

    const mobileAudit = await orderDialog.evaluate((dlg) => {
      const statusBtn = dlg.querySelector(".repair-header-edit");
      const activeTab = dlg.querySelector('.repair-order-tabs [aria-selected="true"]');
      const activePay = dlg.querySelector('.repair-order-payment button[aria-pressed="true"]');
      const scroll = dlg.querySelector(".repair-order-scroll");
      return {
        dialogOverflow: dlg.scrollWidth > dlg.clientWidth + 1,
        scrollOverflow: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : false,
        statusBtnColor: statusBtn ? getComputedStyle(statusBtn).color : "",
        tabBorder: activeTab ? getComputedStyle(activeTab).borderBottomColor : "",
        payBg: activePay ? getComputedStyle(activePay).backgroundColor : "",
      };
    });
    assert.equal(mobileAudit.dialogOverflow, false, "Mobile dialog must not overflow horizontally");
    assert.equal(mobileAudit.scrollOverflow, false, "Mobile scroll body must not overflow horizontally");
    assert.equal(mobileAudit.statusBtnColor, "rgb(14, 68, 54)", `Mobile change-status button must use UI Kit primary hover ink, got ${mobileAudit.statusBtnColor}`);
    assert.equal(mobileAudit.tabBorder, "rgb(22, 91, 73)", `Mobile active tab underline must use UI Kit primary (not #456177), got ${mobileAudit.tabBorder}`);
    assert.equal(mobileAudit.payBg, "rgb(22, 91, 73)", `Mobile active payment button must use UI Kit primary (not #324b61), got ${mobileAudit.payBg}`);

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "work-order-mobile-goods.png") });
    }

    await orderDialog.locator(".repair-order-tabs button", { hasText: "Работы" }).click();
    await page.waitForTimeout(100);
    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "work-order-mobile-works.png") });
    }
    // 4b. Employee with configured draftFields edits goods row on OnePlus Pad Lite (960x600):
    //     - stacked seller name on top + addedAt below
    //     - editable «Сумма», enabled «Не списывать» & «Не учитывать» checkboxes
    await page.setViewportSize({ width: 960, height: 600 });
    await page.waitForTimeout(150);
    await orderDialog.locator(".repair-order-tabs button", { hasText: "Товары" }).click();
    await page.waitForTimeout(150);

    const sellerStackCheck = await orderDialog.locator("td.repair-order-seller").first().evaluate((cell) => {
      const nameEl = cell.querySelector(".repair-order-seller-name");
      const addedEl = cell.querySelector(".repair-order-added-at");
      const nameRect = nameEl?.getBoundingClientRect();
      const addedRect = addedEl?.getBoundingClientRect();
      return {
        text: cell.innerText,
        name: nameEl?.textContent?.trim() ?? "",
        added: addedEl?.textContent?.trim() ?? "",
        nameBottom: nameRect?.bottom ?? 0,
        addedTop: addedRect?.top ?? 0,
      };
    });
    assert.equal(sellerStackCheck.name, "Кладовщик А.");
    assert.equal(sellerStackCheck.added, "16.12.2026 09:40");
    assert.equal(sellerStackCheck.text.includes(" / "), false);
    assert.ok(
      sellerStackCheck.addedTop >= sellerStackCheck.nameBottom - 1,
      `Expected addedAt stacked below seller name, got ${JSON.stringify(sellerStackCheck)}`,
    );

    const firstRow = orderDialog.locator("#repair-order-goods tbody tr").first();
    await firstRow.locator("[data-order-committed-edit]").click();
    const totalInput = firstRow.locator("[data-order-committed-total]");
    await totalInput.waitFor({ state: "visible" });
    const noWriteOffCb = firstRow.locator('input[type="checkbox"][aria-label="Не списывать"]');
    const noAccountingCb = firstRow.locator('input[type="checkbox"][aria-label="Не учитывать"]');
    assert.equal(await noWriteOffCb.isDisabled(), false, "noWriteOff checkbox must be enabled for this position");
    assert.equal(await noAccountingCb.isDisabled(), false, "noAccounting checkbox must be enabled for this position");

    // Edit Сумма -> Price updates live
    await totalInput.fill("7500");
    assert.equal(await firstRow.locator("[data-order-committed-price]").inputValue(), "7500");

    // Toggle both flags & capture tablet screenshot
    await noWriteOffCb.check();
    await noAccountingCb.check();
    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "padlite-draft-fields-and-stacked-seller.png") });
    }

    // Save draft and verify payload sent to 1C contains noWriteOff=true & noAccounting=true
    await orderDialog.locator(".order-save-bar__submit").click();
    await orderDialog.locator(".order-save-bar__feedback--success").waitFor({ state: "visible" });
    assert.equal(recordedDraftSaves.length, 1);
    assert.equal(recordedDraftSaves[0].add[0].draftAction, "edit");
    assert.equal(recordedDraftSaves[0].add[0].price, 7500);
    assert.equal(recordedDraftSaves[0].add[0].noWriteOff, true);
    assert.equal(recordedDraftSaves[0].add[0].noAccounting, true);
    await orderDialog.locator(".repair-order-close").click();

    // 5. Admin editable work order on OnePlus Pad Lite (960x600) & iPhone 13 (390x844):
    //    - compact «Не спис.» / «Не учит.» flags, visible «Продавец», visible Edit/Delete icons on BOTH tablet and mobile
    await login("Администратор", "admin-pass-123");
    await page.setViewportSize({ width: 960, height: 600 });
    await page.goto(origin);
    await ready();
    await page.evaluate(() => { document.documentElement.dataset.theme = "new-year"; });
    await page.locator("#repairs-function-tab").click();
    await page.locator("#repairs-rows .repair-order-link").first().waitFor({ state: "visible" });
    await page.locator("#repairs-rows .repair-order-link").first().click();

    await orderDialog.waitFor({ state: "visible" });
    await orderDialog.locator("[data-order-committed-edit]").first().waitFor({ state: "visible" });

    const padLiteMetrics = await orderDialog.evaluate((dlg) => {
      const dlgRect = dlg.getBoundingClientRect();
      const seller = dlg.querySelector("td.repair-order-seller");
      const editBtn = dlg.querySelector("[data-order-committed-edit]");
      const delBtn = dlg.querySelector("[data-order-committed-delete]");
      const flagHeaders = [...dlg.querySelectorAll("thead th.doc-flag")].map((th) => ({
        text: th.textContent.trim(),
        w: Math.round(th.getBoundingClientRect().width),
      }));
      return {
        dlgRight: Math.round(dlgRect.right),
        sellerRight: seller ? Math.round(seller.getBoundingClientRect().right) : 0,
        sellerW: seller ? Math.round(seller.getBoundingClientRect().width) : 0,
        editRect: editBtn ? editBtn.getBoundingClientRect() : null,
        delRect: delBtn ? delBtn.getBoundingClientRect() : null,
        flagHeaders,
      };
    });
    assert.deepEqual(padLiteMetrics.flagHeaders.map((h) => h.text), ["Не спис.", "Не учит."]);
    for (const fh of padLiteMetrics.flagHeaders) {
      assert.ok(fh.w <= 60, `Flag column "${fh.text}" must stay compact on tablet, got ${fh.w}px`);
    }
    assert.ok(padLiteMetrics.sellerW >= 70 && padLiteMetrics.sellerRight <= padLiteMetrics.dlgRight,
      `Seller column must be visible inside tablet dialog: ${JSON.stringify(padLiteMetrics)}`);
    assert.ok(padLiteMetrics.editRect && padLiteMetrics.editRect.left >= 0 && padLiteMetrics.editRect.right <= padLiteMetrics.dlgRight,
      `Edit icon must be visible inside tablet dialog: ${JSON.stringify(padLiteMetrics.editRect)}`);
    assert.ok(padLiteMetrics.delRect && padLiteMetrics.delRect.left >= 0 && padLiteMetrics.delRect.right <= padLiteMetrics.dlgRight,
      `Delete icon must be visible inside tablet dialog: ${JSON.stringify(padLiteMetrics.delRect)}`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    const iphoneMetrics = await orderDialog.evaluate((dlg) => {
      const dlgRect = dlg.getBoundingClientRect();
      const actionsCell = dlg.querySelector("td.order-inline-row__actions-cell");
      const editBtn = dlg.querySelector("[data-order-committed-edit]");
      const delBtn = dlg.querySelector("[data-order-committed-delete]");
      return {
        dlgW: Math.round(dlgRect.width),
        actionsW: actionsCell ? Math.round(actionsCell.getBoundingClientRect().width) : 0,
        editRect: editBtn ? editBtn.getBoundingClientRect() : null,
        delRect: delBtn ? delBtn.getBoundingClientRect() : null,
      };
    });
    assert.ok(iphoneMetrics.actionsW >= 200, `Mobile actions cell must span card width (not 1%), got ${iphoneMetrics.actionsW}px`);
    assert.ok(iphoneMetrics.editRect && iphoneMetrics.editRect.left >= 0 && iphoneMetrics.editRect.right <= iphoneMetrics.dlgW,
      `iPhone 13 Edit icon must be inside viewport, got ${JSON.stringify(iphoneMetrics.editRect)}`);
    assert.ok(iphoneMetrics.delRect && iphoneMetrics.delRect.left >= 0 && iphoneMetrics.delRect.right <= iphoneMetrics.dlgW,
      `iPhone 13 Delete icon must be inside viewport, got ${JSON.stringify(iphoneMetrics.delRect)}`);

    assert.deepEqual(pageErrors, []);
  } finally {
    stopWorker = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    await workerLoop?.catch(() => {});
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});
