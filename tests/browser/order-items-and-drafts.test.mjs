import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "isolated-order-items-drafts-browser-secret";
const workerHeader = { Authorization: `Bearer ${secret}` };
const screenshotDir = process.env.ORDER_EDIT_SCREENSHOT_DIR || "";

test("senior mechanic adds catalog & missing light-red drafts; admin links, confirms, adds permanent items and saves with posting across desktop, tablet and mobile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "order-items-drafts-browser-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const prodFilterId = randomUUID();
  const prodSensorId = randomUUID();
  const prodPadsId = randomUUID();
  const workDiagId = randomUUID();
  const workNewId = randomUUID();
  const perfId = randomUUID();

  const workOrderId = randomUUID();
  const customerOrderId = randomUUID();

  let workOrderCard = {
    documentId: workOrderId,
    number: "НФНФ-009100",
    date: "2026-12-10T09:30:00",
    vehicleName: "Toyota RAV4 | К777АА163",
    status: "В работе",
    responsibleFio: "Старший Механик",
    contactPhone: "+7 917 555 00 11",
    goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    paymentStatus: "payment_required",
    amountDue: 1800,
  };

  let workOrderDetails = {
    customer: "Toyota RAV4 | К777АА163",
    contract: "",
    mileage: 84500,
    vin: "JTMBD33V105123456",
    keySlot: 4,
    cashPayment: false,
    total: 1800,
    cashTotal: null,
    cardTotal: 1800,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
    goods: [{
      name: "Масло моторное 5W-30 4л",
      article: "OIL-5W30",
      productId: randomUUID(),
      stock: 12,
      quantity: 1,
      price: 1800,
      original: 0,
      replacement: 0,
      returnDays: null,
      discountAmount: 0,
      discountPercent: 0,
      total: 1800,
      seller: "Администратор 1С",
    }],
    work: [],
  };

  let workOrderDrafts = [];
  let customerOrderDrafts = [];
  let customerOrderTotal = 950;
  let customerOrderGoods = [{
    name: "Свеча зажигания NGK",
    article: "BKR6E",
    productId: randomUUID(),
    stock: 20,
    quantity: 1,
    price: 950,
    original: 0,
    replacement: 0,
    returnDays: null,
    discountAmount: 0,
    discountPercent: 0,
    total: 950,
    seller: "Администратор 1С",
  }];

  const catalogGoods = [
    ...Array.from({ length: 12 }, (_, idx) => ({
      id: randomUUID(),
      itemType: "goods",
      name: `Фильтр воздушный нет на складе #${idx + 1}`,
      article: `000-OUT-${idx + 1}`,
      brand: "Generic",
      stock: 0,
      price: 450 + idx * 10,
    })),
    { id: prodFilterId, itemType: "goods", name: "Фильтр масляный Toyota", article: "90915-YZZE1", brand: "Toyota", stock: 14, price: 650 },
    { id: prodSensorId, itemType: "goods", name: "Датчик давления масла", article: "83530-28020", brand: "Denso", stock: 3, price: 1450 },
    { id: prodPadsId, itemType: "goods", name: "Колодки тормозные передние", article: "DB1482", brand: "Brembo", stock: 6, price: 3200 },
  ];
  const catalogWorks = [
    { id: workDiagId, itemType: "work", name: "Диагностика ходовой части", article: "", brand: "", stock: null, price: 1200 },
  ];

  const applyCalls = [];
  let stopWorkers = false;
  let browser;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "test-admin-password" })).headers.get("set-cookie").split(";", 1)[0];
    const adminUsers = (await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;
    const adminUser = adminUsers.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }),
    })).status, 200);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const nomenclatureHeader = { Authorization: `Bearer ${token}` };

    assert.equal((await post("/api/integration/1c/repairs", workOrderCard, workerHeader)).status, 200);

    // Background mock 1C repairs refresh worker
    const repairsWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: workerHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const draftsCount = workOrderDrafts.length;
          const missingDraftsCount = workOrderDrafts.filter((d) => !d.existsInBase).length;
          const cardWithDrafts = {
            ...workOrderCard,
            ...(draftsCount ? { draftsCount } : {}),
            ...(missingDraftsCount ? { missingDraftsCount } : {}),
          };
          const replyRes = await post("/api/integration/1c/repairs/refresh/results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "success",
            repairs: [cardWithDrafts],
            removedDocumentIds: [],
            ...(job.includeDetails ? {
              details: { ...workOrderDetails, ...(workOrderDrafts.length ? { drafts: workOrderDrafts } : {}) },
            } : {}),
          }, workerHeader);
          if (!replyRes.ok) console.error("repairs refresh reply error:", replyRes.status, await replyRes.text());
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    // Background mock 1C nomenclature/orderEdit stock=34 worker
    const stockWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=34&waitSeconds=1`, { headers: nomenclatureHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const oe = job.options?.orderEdit;
          if (!oe) continue;
          let orderEdit = null;
          if (oe.action === "listPerformers") {
            orderEdit = { view: "listPerformers", items: [{ id: perfId, name: "Петров Алексей" }] };
          } else if (oe.action === "searchCatalog") {
            const q = (oe.query || "").toLowerCase();
            const source = oe.itemType === "work" ? catalogWorks : catalogGoods;
            orderEdit = {
              view: "searchCatalog",
              itemType: oe.itemType,
              items: source.filter((item) => item.name.toLowerCase().includes(q) || item.article.toLowerCase().includes(q)),
            };
          } else if (oe.action === "createWork") {
            const work = { id: workNewId, name: oe.name, price: oe.price || 0 };
            catalogWorks.push({ ...work, itemType: "work", article: "", brand: "", stock: null });
            orderEdit = { view: "createWork", ok: true, created: true, work };
          } else if (oe.action === "openOrders") {
            orderEdit = {
              view: "openOrders",
              items: [{
                documentId: customerOrderId,
                documentType: "order",
                number: "ЗП-00412",
                date: "2026-12-10T10:15:00",
                status: "В работе",
                unposted: false,
                isLegalEntity: false,
                customerId: "",
                customerName: "Сидоров Сергей",
                contractId: "",
                contractName: "",
                responsibleFio: "Администратор 1С",
                contactName: "",
                contactPhone: "+7 900 111 22 33",
                total: customerOrderTotal,
                paidAmount: 0,
                amountDue: customerOrderTotal,
                paymentStatus: "payment_required",
                draftsCount: customerOrderDrafts.length,
                missingDraftsCount: customerOrderDrafts.filter((d) => !d.existsInBase).length,
              }],
              hasMore: false,
              totalCount: 1,
            };
          } else if (oe.action === "getOrder") {
            orderEdit = {
              view: "getOrder",
              found: true,
              documentType: "order",
              card: {
                documentId: customerOrderId,
                documentType: "order",
                number: "ЗП-00412",
                date: "2026-12-10T10:15:00",
                vehicleName: "Сидоров Сергей",
                status: "В работе",
                responsibleFio: "Администратор 1С",
                total: customerOrderTotal,
                draftsCount: customerOrderDrafts.length,
                missingDraftsCount: customerOrderDrafts.filter((d) => !d.existsInBase).length,
              },
              details: {
                customer: "Сидоров Сергей",
                contract: "",
                mileage: 0,
                vin: "",
                keySlot: 0,
                cashPayment: false,
                total: customerOrderTotal,
                cashTotal: null,
                discountAmount: 0,
                discountPercent: 0,
                goods: customerOrderGoods,
                work: [],
              },
              drafts: customerOrderDrafts,
            };
          } else if (oe.action === "saveDrafts") {
            const targetList = oe.documentId === customerOrderId ? customerOrderDrafts : workOrderDrafts;
            const removeSet = new Set(oe.remove || []);
            let nextList = targetList.filter((d) => !removeSet.has(d.id));
            for (const upd of oe.update || []) {
              nextList = nextList.map((d) => d.id === upd.id ? { ...d, quantity: upd.quantity ?? d.quantity } : d);
            }
            for (const add of oe.add || []) {
              const allCatalog = [...catalogGoods, ...catalogWorks];
              const found = add.productId ? allCatalog.find((c) => c.id === add.productId) : null;
              nextList.push({
                id: randomUUID(),
                itemType: add.itemType,
                existsInBase: Boolean(found),
                productId: found ? found.id : "",
                name: found ? found.name : add.name,
                enteredName: add.name,
                article: found ? found.article : (add.article || ""),
                quantity: add.quantity || 1,
                price: add.price > 0 ? add.price : (found ? found.price : 0),
                performerId: add.performerId || "",
                performerName: add.performerId === perfId ? "Петров Алексей" : "",
                authorName: oe.authorName,
                addedAt: "2026-12-10T11:00:00",
                comment: add.comment || "",
              });
            }
            if (oe.documentId === customerOrderId) customerOrderDrafts = nextList;
            else workOrderDrafts = nextList;
            const draftsCount = nextList.length;
            const missingDraftsCount = nextList.filter((d) => !d.existsInBase).length;
            const nextCard = oe.documentId === workOrderId
              ? { ...workOrderCard, ...(draftsCount ? { draftsCount } : {}), ...(missingDraftsCount ? { missingDraftsCount } : {}) }
              : undefined;
            if (nextCard) workOrderCard = nextCard;
            orderEdit = {
              view: "saveDrafts",
              ok: true,
              documentId: oe.documentId,
              drafts: nextList,
              draftsCount,
              missingDraftsCount,
              ...(nextCard ? { card: nextCard } : {}),
            };
          } else if (oe.action === "applyAdminChanges") {
            applyCalls.push(oe);
            const allCatalog = [...catalogGoods, ...catalogWorks];
            const rejectSet = new Set(oe.rejectDraftIds || []);
            const approveMap = new Map((oe.approveDrafts || []).map((a) => [a.draftId, a]));
            const remaining = [];
            let approvedCount = 0;
            let addedCount = 0;
            for (const d of workOrderDrafts) {
              if (rejectSet.has(d.id)) continue;
              const appr = approveMap.get(d.id);
              if (appr) {
                const pid = appr.productId || d.productId;
                const cat = allCatalog.find((c) => c.id === pid);
                const qty = appr.quantity ?? d.quantity;
                const price = appr.price ?? (cat?.price || d.price);
                const total = Math.round(qty * price * 100) / 100;
                if (d.itemType === "work") {
                  workOrderDetails.work.push({
                    name: cat?.name || d.name, performer: "Петров Алексей", price, hours: qty, multiplier: 1, total, seller: oe.userName,
                  });
                } else {
                  workOrderDetails.goods.push({
                    name: cat?.name || d.name, article: cat?.article || "", productId: pid, stock: cat?.stock ?? 0,
                    quantity: qty, price, original: 0, replacement: 0, returnDays: null, discountAmount: 0, discountPercent: 0, total, seller: oe.userName,
                  });
                }
                approvedCount += 1;
              } else {
                remaining.push(d);
              }
            }
            for (const item of oe.addItems || []) {
              const cat = allCatalog.find((c) => c.id === item.productId);
              const qty = item.quantity || 1;
              const price = item.price ?? (cat?.price || 0);
              const total = Math.round(qty * price * 100) / 100;
              if (item.itemType === "work") {
                workOrderDetails.work.push({
                  name: cat?.name || "Работа", performer: "Петров Алексей", price, hours: qty, multiplier: 1, total, seller: oe.userName,
                });
              } else {
                workOrderDetails.goods.push({
                  name: cat?.name || "Товар", article: cat?.article || "", productId: item.productId, stock: cat?.stock ?? 0,
                  quantity: qty, price, original: 0, replacement: 0, returnDays: null, discountAmount: 0, discountPercent: 0, total, seller: oe.userName,
                });
              }
              addedCount += 1;
            }
            workOrderDrafts = remaining;
            const newTotal = [...workOrderDetails.goods, ...workOrderDetails.work].reduce((s, r) => s + r.total, 0);
            workOrderDetails.total = Math.round(newTotal * 100) / 100;
            workOrderDetails.cardTotal = workOrderDetails.total;
            workOrderCard = {
              ...workOrderCard,
              amountDue: workOrderDetails.total,
              goodsReadiness: { totalPositions: workOrderDetails.goods.length, availablePositions: workOrderDetails.goods.length },
            };
            delete workOrderCard.draftsCount;
            delete workOrderCard.missingDraftsCount;
            orderEdit = {
              view: "applyAdminChanges",
              ok: true,
              documentId: oe.documentId,
              posted: approvedCount > 0 || addedCount > 0,
              addedCount,
              approvedCount,
              rejectedCount: rejectSet.size,
              details: workOrderDetails,
              drafts: remaining,
              draftsCount: remaining.length,
              missingDraftsCount: remaining.filter((d) => !d.existsInBase).length,
              card: workOrderCard,
            };
          }
          await post("/api/integration/1c/nomenclature/stock-results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            orderEdit,
          }, nomenclatureHeader);
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    // Wait briefly so worker stock=34 registers online
    await new Promise((r) => setTimeout(r, 150));

    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      browser = await chromium.launch({ headless: true, channel: "chrome" });
    }
    if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

    const pageErrors = [];
    const checkNoOverflow = async (page, label) => {
      const overflow = await page.evaluate(() => {
        const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const dialog = document.querySelector("dialog.repair-order[open]");
        const dialogOverflow = dialog ? dialog.scrollWidth - dialog.clientWidth : 0;
        return { docOverflow, dialogOverflow };
      });
      assert.ok(overflow.docOverflow <= 2, `${label}: document horizontal overflow ${overflow.docOverflow}px`);
      assert.ok(overflow.dialogOverflow <= 2, `${label}: dialog horizontal overflow ${overflow.dialogOverflow}px`);
    };

    // === PART 1: Admin creates position with canAddOrderDrafts via UI ===
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    adminPage.on("pageerror", (err) => pageErrors.push(`admin pageerror: ${err.message}`));

    await adminPage.goto(origin);
    await adminPage.fill("#auth-fio", "Администратор");
    await adminPage.fill("#auth-password", "test-admin-password");
    await adminPage.click("#auth-login-button");
    await adminPage.waitForSelector("#settings-toggle", { state: "visible" });

    await adminPage.click("#settings-toggle");
    await adminPage.click("#settings-tab-users");
    await adminPage.click("#user-positions-open");
    await adminPage.waitForSelector("#user-positions-dialog[open]");
    await adminPage.locator("#user-positions-dialog").getByRole("button", { name: "Новая должность" }).click();
    await adminPage.fill('#user-positions-form input[name="name"]', "Старший механик");
    await adminPage.check('#user-positions-form input[name="canAddOrderDrafts"]');
    await adminPage.click('#user-positions-form button[type="submit"]');
    await adminPage.waitForFunction(() => document.querySelector("#user-positions-list")?.textContent?.includes("Черновики в заказах"));
    await adminPage.click("#user-positions-close");
    await adminPage.click("#settings-close");

    // Fetch created position id and create Senior Mechanic user
    const positions = (await (await fetch(`${origin}/api/users/positions`, { headers: { Cookie: adminCookie } })).json()).positions;
    const seniorPos = positions.find((p) => p.name === "Старший механик");
    assert.equal(seniorPos.canAddOrderDrafts, true);
    assert.equal((await post("/api/users", {
      fio: "Старший Механик",
      password: "user-pass",
      permissions: ["repairs"],
      positionId: seniorPos.id,
    }, { Cookie: adminCookie })).status, 201);

    // === PART 2: Senior Mechanic adds catalog draft + light-red missing draft to Work Order & Customer Order ===
    const mechCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mechPage = await mechCtx.newPage();
    mechPage.on("pageerror", (err) => pageErrors.push(`mech pageerror: ${err.message}`));

    await mechPage.goto(origin);
    await mechPage.fill("#auth-fio", "Старший Механик");
    await mechPage.fill("#auth-password", "user-pass");
    await mechPage.click("#auth-login-button");
    await mechPage.waitForSelector("#repairs-rows tr[data-repair-document-id]");

    await mechPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await mechPage.waitForSelector('dialog.repair-order[open] [data-order-add-row="goods"]');

    // Table search filters committed goods in-memory (0 extra network calls)
    let catalogCallsBeforeFilter = 0;
    mechPage.on("request", (req) => {
      if (req.url().includes("/api/repairs/catalog-search")) catalogCallsBeforeFilter += 1;
    });
    await mechPage.fill('#repair-order-goods [data-order-table-search="goods"]', "несуществующийтовар");
    await mechPage.waitForSelector('#repair-order-goods .repair-order-panel-empty--search');
    assert.equal(catalogCallsBeforeFilter, 0, "Table search must filter locally with 0 catalog API calls");
    await mechPage.click('#repair-order-goods .repair-order-panel-empty--search button:has-text("Сбросить поиск")');
    await mechPage.waitForSelector('#repair-order-goods table.repair-order-table tbody tr');

    // Click «+ Добавить товар» -> inserts editable row at top of goods table
    await mechPage.click('#repair-order-goods [data-order-add-row="goods"]');
    const firstGoodsRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await firstGoodsRow.locator('[data-order-row-search="goods"]').fill("Фильтр");
    await firstGoodsRow.locator('.order-composer__option >> nth=0').waitFor({ state: "visible" });

    // In-stock item must appear BEFORE out-of-stock item even though server sent out-of-stock first
    const firstOptText = await firstGoodsRow.locator('.order-composer__option >> nth=0').innerText();
    const secondOptText = await firstGoodsRow.locator('.order-composer__option >> nth=1').innerText();
    assert.match(firstOptText, /Фильтр масляный Toyota/, "In-stock item must be listed first");
    assert.match(secondOptText, /Фильтр воздушный нет на складе/, "Out-of-stock item must follow in-stock items");

    // Interacting with the dropdown scrollbar edge & wheel scrolling MUST NOT close the dropdown
    const dropdownLoc = firstGoodsRow.locator(".order-inline-search-dropdown");
    const scrollMetrics = await dropdownLoc.evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      offsetWidth: node.offsetWidth,
      clientWidth: node.clientWidth,
    }));
    assert.ok(scrollMetrics.scrollHeight > scrollMetrics.clientHeight, "Dropdown must overflow vertically to render a scrollbar");
    const dropdownBox = await dropdownLoc.boundingBox();
    assert.ok(dropdownBox, "Dropdown must be visible");
    const scrollbarX = dropdownBox.x + dropdownBox.width - Math.max(4, Math.floor((scrollMetrics.offsetWidth - scrollMetrics.clientWidth) / 2));
    await mechPage.mouse.move(scrollbarX, dropdownBox.y + 30);
    await mechPage.mouse.down();
    await mechPage.mouse.move(scrollbarX, dropdownBox.y + 180, { steps: 6 });
    await mechPage.waitForTimeout(200);
    await mechPage.mouse.up();
    await mechPage.waitForTimeout(200);
    assert.equal(await dropdownLoc.isVisible(), true, "Dropdown must stay open after scrollbar interaction");
    await mechPage.mouse.move(dropdownBox.x + 80, dropdownBox.y + 80);
    await mechPage.mouse.wheel(0, 160);
    await mechPage.waitForTimeout(100);
    assert.equal(await dropdownLoc.isVisible(), true, "Dropdown must stay open after wheel scroll");
    assert.ok((await dropdownLoc.evaluate((node) => node.scrollTop)) > 0, "Dropdown must scroll smoothly");

    // Scroll back to top and click the first (in-stock) option
    await dropdownLoc.evaluate((node) => { node.scrollTop = 0; });
    await firstGoodsRow.locator('.order-composer__option >> nth=0').click();
    await mechPage.waitForSelector('#repair-order-goods tr.order-inline-row.order-table-row--draft');
    const pickedGoodRow = mechPage.locator('#repair-order-goods tr.order-inline-row >> nth=0');
    assert.equal(await pickedGoodRow.locator('[data-order-row-price="true"]').inputValue(), "650", "Default 1C price must be prefilled");
    await pickedGoodRow.locator('[data-order-row-price="true"]').fill("720");
    assert.equal(await pickedGoodRow.locator('.order-inline-row__actions-cell [data-order-row-edit="true"]').isVisible(), true);
    assert.equal(await pickedGoodRow.locator('.order-inline-row__actions-cell [data-order-row-remove="true"]').isVisible(), true);

    // Click «+ Добавить товар» again -> add missing-from-1C product as custom draft (must glow light red at top of table!)
    await mechPage.click('#repair-order-goods [data-order-add-row="goods"]');
    const newTopRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await newTopRow.locator('[data-order-row-search="goods"]').fill("Редкий датчик X99");
    await newTopRow.locator('[data-order-add-missing="goods"]').click();

    const missingBgMech = await mechPage.locator('#repair-order-goods tr.order-inline-row.is-missing').evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    assert.equal(missingBgMech, "rgb(253, 236, 236)", "Missing item row must glow light red (#fdecec)");

    // Switch to Works tab, click «+ Добавить работу», pick work, and edit Кратность / Цена / Сумма
    await mechPage.click("#repair-order-work-tab");
    await mechPage.click('#repair-order-work [data-order-add-row="work"]');
    const firstWorkRow = mechPage.locator('#repair-order-work table.repair-order-table tbody tr >> nth=0');
    await firstWorkRow.locator('[data-order-row-search="work"]').fill("Диагностика");
    await firstWorkRow.locator('.order-composer__option >> nth=0').click();
    const workRowAfterPick = mechPage.locator('#repair-order-work tr.order-inline-row >> nth=0');
    await workRowAfterPick.locator('select.order-edit-select').selectOption(perfId);
    await workRowAfterPick.locator('[data-order-row-qty="multiplier"]').fill("2");
    await workRowAfterPick.locator('[data-order-row-total="true"]').fill("3000");
    assert.equal(await workRowAfterPick.locator('[data-order-row-price="true"]').inputValue(), "1500", "Changing work total must recalculate unit price");
    if (screenshotDir) {
      await mechPage.screenshot({ path: join(screenshotDir, "05-mechanic-work-row-desktop.png") });
    }

    // Save drafts via «Сохранить»
    const saveBtnMech = mechPage.locator('[data-order-save-btn="true"]');
    assert.equal(await saveBtnMech.textContent(), "Сохранить");
    if (screenshotDir) {
      await mechPage.click("#repair-order-goods-tab");
      await mechPage.screenshot({ path: join(screenshotDir, "01-mechanic-drafts-desktop.png") });
    }
    await checkNoOverflow(mechPage, "mechanic desktop");
    await saveBtnMech.click();
    await mechPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("Черновики сохранены"));
    // Verify saved drafts for Senior Mechanic have editable price and right-side icon buttons (no text «Удалить» button)
    await mechPage.click("#repair-order-goods-tab");
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft button:has-text("Удалить")').count(), 0);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft .order-inline-row__actions-cell [data-order-draft-edit="true"]').count(), 2);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft .order-inline-row__actions-cell [data-order-draft-remove="true"]').count(), 2);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft:not(.is-missing) [data-order-draft-price="true"]').inputValue(), "720");
    if (screenshotDir) {
      await mechPage.screenshot({ path: join(screenshotDir, "06-mechanic-saved-drafts-desktop.png") });
    }
    await mechPage.click("dialog.repair-order[open] .repair-order-close");

    // Verify draft badge appears in Work Orders table
    const draftPillText = await mechPage.locator(`tr[data-repair-document-id="${workOrderId}"] .repairs-draft-pill--missing`).textContent();
    assert.match(draftPillText, /Черновики: 3 \(нет в базе: 1\)/);

    // Open «Заказы покупателя» mode and add a draft via «+ Добавить строку»
    await mechPage.click('#repairs-mode-switch [data-repairs-mode="orders"]');
    await mechPage.waitForSelector(`tr[data-open-order-document-id="${customerOrderId}"]`);
    await mechPage.click(`tr[data-open-order-document-id="${customerOrderId}"] .repair-order-link`);
    await mechPage.waitForSelector('dialog.repair-order[open] [data-order-add-row="order"]');
    await mechPage.click('#repair-order-goods [data-order-add-row="order"]');
    const orderTopRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await orderTopRow.locator('[data-order-row-search="goods"]').fill("Колодки");
    await orderTopRow.locator('.order-composer__option >> nth=0').click();
    await mechPage.click('[data-order-save-btn="true"]');
    await mechPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("Черновики сохранены"));
    await mechPage.click("dialog.repair-order[open] .repair-order-close");
    await mechCtx.close();

    // === PART 3: Admin reviews drafts inline in table, links light-red missing draft, confirms & rejects, adds permanent work, saves & posts ===
    await adminPage.click("#repairs-function-tab");
    await adminPage.click("#repairs-refresh");
    await adminPage.waitForSelector(`tr[data-repair-document-id="${workOrderId}"] .repairs-draft-pill--missing`);
    await adminPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await adminPage.waitForSelector("dialog.repair-order[open] tr.order-table-row--draft.is-missing");

    // Verify missing item is highlighted light red right in the goods table and checkbox is disabled until linked
    const missingRow = adminPage.locator('#repair-order-goods tr.order-table-row--draft.is-missing');
    assert.equal(await missingRow.evaluate((n) => getComputedStyle(n).backgroundColor), "rgb(253, 236, 236)");
    assert.equal(await missingRow.locator('input[type="checkbox"]').isDisabled(), true);

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "02-admin-review-desktop.png") });
    }

    // Link missing light-red draft to an existing 1C product via «Подобрать из базы» (subrow right under draft row)
    await missingRow.locator('button:has-text("Подобрать из базы")').click();
    await adminPage.locator('#repair-order-goods tr.order-inline-subrow .order-draft-link-picker input[type="search"]').fill("Датчик");
    await adminPage.waitForSelector('#repair-order-goods .order-draft-link-picker .order-composer__option');
    await adminPage.click('#repair-order-goods .order-draft-link-picker .order-composer__option >> nth=0');
    assert.equal(await adminPage.locator('#repair-order-goods tr.order-table-row--draft.is-missing').count(), 0, "Light-red state clears once linked to 1C item");

    // Confirm existing filter draft too
    await adminPage.locator('#repair-order-goods tr.order-table-row--draft:not(.is-approving) button:has-text("Подтвердить")').click();

    // Switch to Works tab: reject mechanic's diagnostic draft + click «+ Добавить работу» and create new work in 1C via the inline «+» icon button
    await adminPage.click("#repair-order-work-tab");
    await adminPage.locator('#repair-order-work tr.order-table-row--draft button:has-text("Отклонить")').click();
    await adminPage.click('#repair-order-work [data-order-add-row="work"]');
    assert.equal(await adminPage.locator('#repair-order-work tr.order-inline-row [data-order-row-remove="true"]').isVisible(), true);
    await adminPage.click('#repair-order-work tr.order-inline-row [data-order-row-create="work"]');
    await adminPage.fill("#repair-order-work tr.order-inline-subrow .order-create-work-form__name", "Замена датчика давления");
    await adminPage.fill("#repair-order-work tr.order-inline-subrow .order-create-work-form__price", "1600");
    await adminPage.click('#repair-order-work tr.order-inline-subrow .order-create-work-form button[type="submit"]');
    await adminPage.waitForSelector('#repair-order-work tr.order-inline-row.is-approving');

    // Responsive check BEFORE saving (sticky save bar visible on tablet & mobile too)
    await adminPage.setViewportSize({ width: 1024, height: 640 });
    await checkNoOverflow(adminPage, "admin tablet 1024x640");
    if (screenshotDir) {
      await adminPage.click("#repair-order-goods-tab");
      await adminPage.screenshot({ path: join(screenshotDir, "03-admin-tablet-1024x640.png") });
    }
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await checkNoOverflow(adminPage, "admin mobile 390x844");
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "04-admin-mobile-390x844.png") });
    }
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    // Click «Сохранить» -> posts document in 1C!
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));

    assert.equal(applyCalls.length, 1);
    assert.equal(applyCalls[0].approveDrafts.length, 2);
    assert.equal(applyCalls[0].rejectDraftIds.length, 1);
    assert.equal(applyCalls[0].addItems.length, 1);

    // Verify committed ledger now shows approved goods & created work AND table search filters works too
    await adminPage.click("#repair-order-goods-tab");
    const goodsText = await adminPage.locator("#repair-order-goods").innerText();
    assert.match(goodsText, /Фильтр масляный Toyota/);
    assert.match(goodsText, /Датчик давления масла/);
    await adminPage.fill('#repair-order-goods [data-order-table-search="goods"]', "Датчик");
    assert.equal(await adminPage.locator("#repair-order-goods table.repair-order-table tbody tr").count(), 1);
    await adminPage.fill('#repair-order-goods [data-order-table-search="goods"]', "");

    await adminPage.click("#repair-order-work-tab");
    const workText = await adminPage.locator("#repair-order-work").innerText();
    assert.match(workText, /Замена датчика давления/);

    await adminPage.click("dialog.repair-order[open] .repair-order-close");
    assert.equal(await adminPage.locator(`tr[data-repair-document-id="${workOrderId}"] .repairs-draft-pill`).count(), 0);

    await adminCtx.close();
    assert.deepEqual(pageErrors, [], `Unexpected browser runtime errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorkers = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
