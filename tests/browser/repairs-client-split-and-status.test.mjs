import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "browser-repairs-split-status-secret-32";
const workerHeader = { Authorization: `Bearer ${secret}` };

const detailsFixture = {
  customer: "ООО «Автопарк»",
  contract: "Toyota Camry | А123ВС163",
  mileage: 98500,
  vin: "JTNBF4HK003012345",
  keySlot: 4,
  cashPayment: false,
  total: 3460,
  cashTotal: null,
  cardTotal: 3460,
  paidAmount: 0,
  discountAmount: 0,
  discountPercent: 0,
  goods: [
    {
      name: "Свеча зажигания никель 8 кл.",
      article: "A17DVRM",
      productId: randomUUID(),
      stock: 8,
      quantity: 4,
      price: 240,
      original: 0,
      replacement: 0,
      returnDays: null,
      discountPercent: 0,
      discountAmount: 0,
      total: 960,
      seller: "Киреев Андрей Александрович",
      addedAt: "2026-12-10T09:41:12",
    },
  ],
  work: [
    { name: "Диагностика подвески", performer: "Иванов Иван", price: 1500, hours: 1, multiplier: 1, total: 1500, seller: "Мусин Максим", addedAt: "2026-12-10T09:15:00" },
    { name: "Замена свечей зажигания", performer: "Петров Пётр", price: 600, hours: 1, multiplier: 1, total: 600, seller: "Мусин Максим", addedAt: "2026-12-10T09:22:00" },
    { name: "Проверка давления топлива", performer: "Иванов Иван", price: 400, hours: 1, multiplier: 1, total: 400, seller: "Мусин Максим", addedAt: "2026-12-10T09:30:00" },
  ],
};

test("repairs split legal/individual with fast switcher, and senior mechanic with assigned 1C user changes status from list and order dialog", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repairs-split-status-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  let browser;
  let stopWorker = false;
  let workerLoop;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });
    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "test-admin-password" }))
      .headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const stockHeader = { Authorization: `Bearer ${token}` };

    const oneCUsers = [
      { id: randomUUID(), name: "Сидоров Старший 1С" },
      { id: randomUUID(), name: "Админ 1С" },
    ];
    const cards = [
      {
        documentId: randomUUID(), number: "ЗН-101", date: "2026-12-10T10:30:00",
        vehicleName: "Kia Rio | Е111КХ163", status: "В работе", responsibleFio: "Мастер 1",
        goodsReadiness: { totalPositions: 3, availablePositions: 3 }, paymentStatus: "payment_required", amountDue: 4500,
      },
      {
        documentId: randomUUID(), number: "ЗН-102", date: "2026-12-10T10:15:00",
        vehicleName: "Toyota Camry | А123ВС163", counterpartyName: "ООО «Автопарк»",
        contactName: "Иван Петров", contactPhone: "+7 (900) 111-22-33",
        status: "В работе", responsibleFio: "Мастер 2",
        goodsReadiness: { totalPositions: 4, availablePositions: 2 }, paymentStatus: "payment_required", amountDue: 12400,
      },
      {
        documentId: randomUUID(), number: "ЗН-103", date: "2026-12-10T09:50:00",
        vehicleName: "Lada Vesta | М777ОО163", status: "Готов к проверке", responsibleFio: "Мастер 1",
        goodsReadiness: { totalPositions: 1, availablePositions: 1 }, paymentStatus: "paid", amountDue: 0,
      },
      {
        documentId: randomUUID(), number: "ЗН-104", date: "2026-12-10T09:10:00",
        vehicleName: "Hyundai Solaris | О555ОО163", counterpartyName: "ООО «Логистика»",
        status: "Обратить внимание", responsibleFio: "Мастер 2",
        goodsReadiness: { totalPositions: 2, availablePositions: 0 }, paymentStatus: "partially_paid", amountDue: 3200,
      },
    ];
    for (const card of cards) {
      assert.equal((await post("/api/integration/1c/repairs", card, workerHeader)).status, 200);
    }

    const posRes = await post("/api/users/positions", {
      name: "Старший механик",
      hideArticle: false,
      hideBrand: false,
      showAllOpenRepairs: true,
      canChangeRepairStatus: false,
      repairSettings: { statuses: [], showStatus: true, showAssignee: true },
    }, { Cookie: adminCookie });
    assert.equal(posRes.status, 201);
    const position = (await posRes.json()).position;

    assert.equal((await post("/api/users", {
      fio: "Старший Механик",
      password: "senior-password",
      permissions: ["repairs"],
      positionId: position.id,
    }, { Cookie: adminCookie })).status, 201);

    // Background 1C stock=30 worker simulator for 1C users list and status changes.
    const statusRequestsReceived = [];
    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=30&waitSeconds=2`, { headers: stockHeader });
          if (!res.ok) continue;
          const job = (await res.json()).request;
          if (!job) continue;
          if (job.options?.supplierOrders?.view === "users") {
            await post("/api/integration/1c/nomenclature/stock-results", {
              requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false,
              supplierOrders: { view: "users", users: oneCUsers },
            }, stockHeader);
          } else if (job.options?.repairStatus?.action === "setStatus") {
            statusRequestsReceived.push(job.options.repairStatus);
            const targetCard = cards.find((c) => c.documentId === job.options.repairStatus.documentId);
            const previousStatus = targetCard.status;
            targetCard.status = job.options.repairStatus.status;
            await post("/api/integration/1c/nomenclature/stock-results", {
              requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false,
              repairStatus: {
                ok: true,
                documentId: targetCard.documentId,
                status: targetCard.status,
                previousStatus,
                changed: previousStatus !== targetCard.status,
                card: targetCard,
              },
            }, stockHeader);
          }
        } catch {
          if (stopWorker) break;
        }
      }
    })();

    // Ensure stock worker has polled once.
    await new Promise((r) => setTimeout(r, 150));

    // Also poll repair refresh worker once to mark it online.
    await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=0`, { headers: workerHeader });

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // This suite exercises the classic dialog. The workspace select is covered in desktop-workspace.
    await context.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    const page = await context.newPage();
    const errors = [];
    const repairListGets = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (req.method() === "GET" && url.pathname === "/api/repairs") repairListGets.push(url.pathname);
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users|repairs|nomenclature\/1c-users)/.test(url.pathname)) {
        return route.continue();
      }
      return route.fulfill({ json: { sessions: [], vehicles: [], articles: [], brandCounts: [], hasMore: false } });
    });

    // 1. Admin enables status change on "Старший механик" position and assigns a 1C user to non-admin employee!
    await context.request.post(`${origin}/api/auth/login`, { data: { fio: "Администратор", password: "test-admin-password" } });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-users").click();

    await page.locator("#user-positions-open").click();
    const posDialog = page.locator("#user-positions-dialog");
    await posDialog.getByRole("button", { name: "Изменить должность Старший механик" }).click();
    await posDialog.getByRole("tab", { name: /Заказ-наряды/ }).click();
    await posDialog.getByRole("checkbox", { name: /Менять статус/ }).check();
    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText(/Смена статуса/).waitFor();
    await posDialog.getByRole("button", { name: "Закрыть должности" }).click();

    const seniorRow = page.locator(".users-list__row").filter({ has: page.locator("summary strong", { hasText: "Старший Механик" }) });
    await seniorRow.locator("summary").click();
    const oneCSelect = seniorRow.locator('[name="oneCUserId"]');
    await oneCSelect.locator(`option[value="${oneCUsers[0].id}"]`).waitFor({ state: "attached" });
    await oneCSelect.selectOption(oneCUsers[0].id);
    await seniorRow.locator('[type="submit"]').click();
    await seniorRow.getByText("Изменения сохранены.", { exact: true }).waitFor();
    assert.equal(await seniorRow.locator("summary").getByText(`1С: ${oneCUsers[0].name}`).isVisible(), true);

    // 2. Senior mechanic logs in and verifies legal/individual split + switcher!
    await context.request.post(`${origin}/api/auth/login`, { data: { fio: "Старший Механик", password: "senior-password" } });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#repairs-rows tr[data-repair-document-id]").first().waitFor();

    // Verify order in "Все" mode: Юр. лица group header -> legal cards -> Физ. лица group header -> individual cards!
    const allRowMeta = await page.locator("#repairs-rows tr").evaluateAll((rows) => rows.map((row) => ({
      group: row.dataset.repairGroup ?? null,
      clientType: row.dataset.repairClientType ?? null,
      text: row.textContent.trim(),
    })));
    assert.equal(allRowMeta[0].group, "legal");
    assert.match(allRowMeta[0].text, /Юр\. лица.*2/);
    assert.equal(allRowMeta[1].clientType, "legal");
    assert.equal(allRowMeta[2].clientType, "legal");
    assert.equal(allRowMeta[3].group, "individual");
    assert.match(allRowMeta[3].text, /Физ\. лица.*2/);
    assert.equal(allRowMeta[4].clientType, "individual");
    assert.equal(allRowMeta[5].clientType, "individual");

    // Verify switcher counts and 0 network requests when toggling.
    const getsBeforeSwitch = repairListGets.length;
    const btnAll = page.locator('#repairs-client-filter [data-client-filter="all"]');
    const btnLegal = page.locator('#repairs-client-filter [data-client-filter="legal"]');
    const btnIndividual = page.locator('#repairs-client-filter [data-client-filter="individual"]');
    assert.equal(await btnAll.locator("[data-client-count]").textContent(), "4");
    assert.equal(await btnLegal.locator("[data-client-count]").textContent(), "2");
    assert.equal(await btnIndividual.locator("[data-client-count]").textContent(), "2");

    await btnLegal.click();
    assert.equal(await btnLegal.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#repairs-rows tr[data-repair-group]").count(), 0);
    assert.equal(await page.locator("#repairs-rows tr[data-repair-client-type='legal']").count(), 2);
    assert.equal(await page.locator("#repairs-count").textContent(), "2 из 4");

    await btnIndividual.click();
    assert.equal(await btnIndividual.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#repairs-rows tr[data-repair-client-type='individual']").count(), 2);
    assert.equal(await page.locator("#repairs-count").textContent(), "2 из 4");

    await btnAll.click();
    assert.equal(await page.locator("#repairs-rows tr[data-repair-group]").count(), 2);
    assert.equal(await page.locator("#repairs-count").textContent(), "4");
    assert.equal(repairListGets.length, getsBeforeSwitch, "client filter switching performs 0 GET /api/repairs requests");

    if (process.env.REPAIRS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.REPAIRS_SCREENSHOT_DIR, "repairs-desktop-split.png"), fullPage: true });
    }

    // 3. List has NO inline status change buttons; status changes happen only inside opened order dialog with confirmation.
    const getsBeforeStatus = repairListGets.length;
    assert.equal(await page.locator("#repairs-rows .repairs-status-action").count(), 0);
    const camryRow = page.locator(`#repairs-rows tr[data-repair-document-id="${cards[1].documentId}"]`);

    // 4. Senior mechanic opens the order dialog, tests cancellation, then confirms "Готов к проверке" and "Готов к отправке"!
    const refreshPoll = (async () => {
      const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=5`, { headers: workerHeader });
      const job = (await res.json()).request;
      assert.equal(job.includeDetails, true);
      await post("/api/integration/1c/repairs/refresh/results", {
        requestId: job.id,
        leaseId: job.leaseId,
        status: "success",
        repairs: [cards[1]],
        removedDocumentIds: [],
        details: detailsFixture,
      }, workerHeader);
    })();
    await camryRow.locator(".repair-order-link").click();
    await refreshPoll;
    const orderDialog = page.locator("dialog.repair-order[open]");
    await orderDialog.locator(".repair-order-status-bar").waitFor({ state: "visible" });
    assert.equal(await orderDialog.locator(".repair-order-status-bar__current").textContent(), "В работе");

    // Verify legal entity footer hides payment toggle and shows Goods / Work / Total breakdown.
    assert.equal(await orderDialog.locator(".repair-order-payment").isVisible(), false);
    const footerText = (await orderDialog.locator(".repair-order-footer dl").textContent()).replaceAll("\u00a0", " ");
    assert.match(footerText, /Товары.*960,00/);
    assert.match(footerText, /Работы.*2 500,00/);
    assert.match(footerText, /Всего.*3 460,00/);

    // Verify stacked seller + addedAt formatting in goods table (seller on top, timestamp below).
    const sellerCell = orderDialog.locator("#repair-order-goods tbody td.repair-order-seller").first();
    assert.equal((await sellerCell.locator(".repair-order-seller-name").textContent()).trim(), "Киреев Андрей Александрович");
    assert.equal((await sellerCell.locator(".repair-order-added-at").textContent()).trim(), "10.12.2026 09:41");
    assert.equal((await sellerCell.innerText()).includes(" / "), false);
    const sellerStackLayout = await sellerCell.evaluate((cell) => {
      const nameRect = cell.querySelector(".repair-order-seller-name")?.getBoundingClientRect();
      const addedRect = cell.querySelector(".repair-order-added-at")?.getBoundingClientRect();
      return {
        nameBottom: nameRect?.bottom ?? 0,
        addedTop: addedRect?.top ?? 0,
      };
    });
    assert.ok(
      sellerStackLayout.addedTop >= sellerStackLayout.nameBottom - 1,
      `Expected addedAt below seller name, got ${JSON.stringify(sellerStackLayout)}`,
    );

    // Clicking a status button asks for confirmation and does NOT send a request until confirmed.
    await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="Готов к проверке"]').click();
    const confirmBox = orderDialog.locator(".repair-order-status-confirm:not(.repair-order-dirty-confirm)");
    await confirmBox.waitFor({ state: "visible" });
    assert.match(await confirmBox.textContent(), /Изменить статус заказа № ЗН-102 на «Готов к проверке»\?/);
    assert.equal(statusRequestsReceived.length, 0);

    if (process.env.REPAIRS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.REPAIRS_SCREENSHOT_DIR, "repairs-desktop-dialog-goods.png"), fullPage: true });
    }

    // Cancel dismisses confirmation with 0 requests.
    await confirmBox.locator(".repair-order-status-confirm__no").click();
    await confirmBox.waitFor({ state: "hidden" });
    assert.equal(statusRequestsReceived.length, 0);

    // Switch to Works tab and test per-performer breakdown + instant client-side filtering!
    await orderDialog.getByRole("tab", { name: /Работы \(3\)/ }).click();
    const performersBar = orderDialog.locator(".repair-order-performers");
    await performersBar.waitFor({ state: "visible" });
    const ivanovChip = performersBar.locator('[data-performer-filter="Иванов Иван"]');
    const petrovChip = performersBar.locator('[data-performer-filter="Петров Пётр"]');
    assert.match((await ivanovChip.textContent()).replaceAll("\u00a0", " "), /Иванов Иван.*1 900,00.*2/);
    assert.match((await petrovChip.textContent()).replaceAll("\u00a0", " "), /Петров Пётр.*600,00.*1/);
    assert.equal(await orderDialog.locator("#repair-order-work tbody tr").count(), 3);

    if (process.env.REPAIRS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.REPAIRS_SCREENSHOT_DIR, "repairs-desktop-dialog-work.png"), fullPage: true });
    }

    await ivanovChip.click();
    assert.equal(await ivanovChip.getAttribute("aria-pressed"), "true");
    assert.equal(await orderDialog.locator("#repair-order-work tbody tr").count(), 2);
    await petrovChip.click();
    assert.equal(await orderDialog.locator("#repair-order-work tbody tr").count(), 1);
    await performersBar.locator('[data-performer-filter="__all__"]').click();
    assert.equal(await orderDialog.locator("#repair-order-work tbody tr").count(), 3);
    assert.equal(repairListGets.length, getsBeforeStatus, "performer filtering performs 0 network requests");

    // Confirm changes status to "Готов к проверке".
    await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="Готов к проверке"]').click();
    await confirmBox.locator(".repair-order-status-confirm__yes").click();
    await orderDialog.locator(".repair-order-status-bar__current").getByText("Готов к проверке", { exact: true }).waitFor();
    assert.equal(statusRequestsReceived.length, 1);
    assert.equal(statusRequestsReceived[0].userId, oneCUsers[0].id);
    assert.equal(statusRequestsReceived[0].status, "Готов к проверке");
    assert.equal(await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="Готов к проверке"]').isDisabled(), true);
    assert.equal(repairListGets.length, getsBeforeStatus, "dialog status change updates list in place with 0 extra GETs");

    // Confirm transition to "Готов к отправке".
    await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="Готов к отправке"]').click();
    await confirmBox.locator(".repair-order-status-confirm__yes").click();
    await orderDialog.locator(".repair-order-status-bar__current").getByText("Готов к отправке", { exact: true }).waitFor();
    assert.equal(statusRequestsReceived.length, 2);
    assert.equal(statusRequestsReceived[1].status, "Готов к отправке");
    assert.equal(repairListGets.length, getsBeforeStatus, "dialog status change updates list in place with 0 extra GETs");

    // Confirm returning back to "В работе" works too.
    await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="В работе"]').click();
    await confirmBox.locator(".repair-order-status-confirm__yes").click();
    await orderDialog.locator(".repair-order-status-bar__current").getByText("В работе", { exact: true }).waitFor();
    assert.equal(statusRequestsReceived.length, 3);
    assert.equal(statusRequestsReceived[2].status, "В работе");

    // Return to "Готов к отправке" to verify green pill in list.
    await orderDialog.locator('.repair-order-status-btn[data-repair-status-target="Готов к отправке"]').click();
    await confirmBox.locator(".repair-order-status-confirm__yes").click();
    await orderDialog.locator(".repair-order-status-bar__current").getByText("Готов к отправке", { exact: true }).waitFor();
    assert.equal(statusRequestsReceived.length, 4);
    assert.equal(repairListGets.length, getsBeforeStatus, "dialog status change updates list in place with 0 extra GETs");

    await orderDialog.locator(".repair-order-close").click();
    assert.equal(await camryRow.getAttribute("data-repair-signal"), "send", "row highlighted green with data-repair-signal='send'");
    assert.equal(await camryRow.locator("td").first().evaluate((cell) => getComputedStyle(cell).backgroundColor), "rgb(239, 250, 243)");
    assert.equal(await camryRow.locator(".repairs-status-ready-send").textContent(), "Готов к отправке");

    // Opening an individual order must NOT show status change controls.
    const individualRow = page.locator(`#repairs-rows tr[data-repair-document-id="${cards[0].documentId}"]`);
    const individualRefreshPoll = (async () => {
      const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=5`, { headers: workerHeader });
      const job = (await res.json()).request;
      await post("/api/integration/1c/repairs/refresh/results", {
        requestId: job.id,
        leaseId: job.leaseId,
        status: "success",
        repairs: [cards[0]],
        removedDocumentIds: [],
        details: { ...detailsFixture, customer: cards[0].vehicleName, contract: "" },
      }, workerHeader);
    })();
    await individualRow.locator(".repair-order-link").click();
    await individualRefreshPoll;
    await orderDialog.locator(".repair-order-facts").waitFor({ state: "visible" });
    assert.equal(await orderDialog.locator(".repair-order-status-bar").isVisible(), false);
    await orderDialog.locator(".repair-order-close").click();

    // 5. Check mobile viewport (390px): 0 horizontal overflow and clean divider layout.
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(mobileOverflow, false, "no horizontal overflow at 390px");
    if (process.env.REPAIRS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.REPAIRS_SCREENSHOT_DIR, "repairs-mobile-split.png"), fullPage: true });
    }

    stopWorker = true;
    await workerLoop;
    assert.deepEqual(errors, []);
  } finally {
    stopWorker = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await workerLoop?.catch(() => {});
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
