import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("vehicle parts sales search filters by brand/model/query, switches price type, and displays stock + document links", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vehicle-parts-browser-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const brandLada = randomUUID();
  const modelVesta = randomUUID();
  const modelGranta = randomUUID();
  const retailPriceId = randomUUID();
  const cashlessPriceId = randomUUID();
  const docWorkOrderId = randomUUID();
  const docOrderId = randomUUID();
  const prodFilterId = randomUUID();
  const prodPadsId = randomUUID();
  const custId = randomUUID();

  let initRequests = 0;
  let modelRequests = 0;
  const salesRequests = [];
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const loginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      ...json({ fio: "Администратор", password: "test-admin-password" }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = loginRes.headers.get("set-cookie").split(";", 1)[0];

    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      ...json({}, { Cookie: adminCookie }),
    });
    const { token } = await keyRes.json();
    const nomWorkerHeader = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45`, { headers: nomWorkerHeader });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=45`, { headers: nomWorkerHeader }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        let body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

        if (job.options?.customers) {
          const req = job.options.customers;
          if (req.view === "vehiclePartsInit") {
            initRequests += 1;
            body.customers = {
              view: "vehiclePartsInit",
              brands: [
                { id: randomUUID(), name: "Audi", synonyms: "Ауди" },
                { id: brandLada, name: "Lada", synonyms: "ВАЗ, Лада" },
              ],
              priceTypes: [
                { id: retailPriceId, name: "Розничная" },
                { id: cashlessPriceId, name: "Безналичная" },
              ],
              defaultPriceTypeId: retailPriceId,
            };
          } else if (req.view === "vehicleOptions") {
            modelRequests += 1;
            body.customers = {
              view: "vehicleOptions",
              items: [
                { id: modelVesta, name: "Vesta", synonyms: "Веста" },
                { id: modelGranta, name: "Granta", synonyms: "Гранта" },
              ],
            };
          } else if (req.view === "vehiclePartsSales") {
            salesRequests.push(req);
            const useCashless = req.priceTypeId === cashlessPriceId;
            const allItems = [
              {
                date: "2026-12-28T14:20:00",
                documentId: docWorkOrderId,
                documentNumber: "НФНФ-002418",
                documentType: "workOrder",
                documentStatus: "Завершен успешно",
                mileage: 84500,
                customerId: custId,
                customerName: "Иванов Иван",
                isLegalEntity: false,
                contractId: "",
                contractName: "",
                vehicleBrand: "LADA",
                vehicleModel: "Vesta",
                plate: "А123БВ163",
                vin: "XTA00000000000001",
                productId: prodFilterId,
                name: "Фильтр масляный | MANN-FILTER",
                article: "W914/2",
                quantity: 1,
                salePrice: 610,
                saleTotal: 610,
                currentPrice: useCashless ? 720 : 650,
                stock: 12,
                stockDetails: {
                  original: 12,
                  replacements: [{ id: randomUUID(), name: "Фильтр-аналог | BOSCH", article: "P3274", quantity: 5 }],
                },
              },
              {
                date: "2026-12-20T11:00:00",
                documentId: docOrderId,
                documentNumber: "НФНФ-002390",
                documentType: "order",
                documentStatus: "В работе",
                mileage: 0,
                customerId: custId,
                customerName: "ООО АвтоТранс",
                isLegalEntity: true,
                contractId: "",
                contractName: "LADA Granta К777ММ163",
                vehicleBrand: "LADA",
                vehicleModel: "Granta",
                plate: "К777ММ163",
                vin: "XTA00000000000002",
                productId: prodPadsId,
                name: "Колодки тормозные | TRW",
                article: "GDB3332",
                quantity: 2,
                salePrice: 3100,
                saleTotal: 6200,
                currentPrice: useCashless ? 3600 : 3400,
                stock: 0,
                stockDetails: { original: 0, replacements: [] },
              },
            ];
            let filtered = allItems;
            if (req.modelId === modelVesta) filtered = filtered.filter((r) => r.vehicleModel === "Vesta");
            if (req.query) {
              const q = req.query.toLowerCase();
              filtered = filtered.filter((r) => r.name.toLowerCase().includes(q) || r.article.toLowerCase().includes(q));
            }
            const isTailDemo = !req.modelId && !req.query && req.priceTypeId === cashlessPriceId;
            let demoHasMore = isTailDemo && !req.tail;
            if (isTailDemo && req.tail) {
              if ((req.offset || 0) === 0) {
                filtered = [
                  ...Array.from({ length: 24 }, (_, idx) => ({
                    ...allItems[0],
                    documentId: randomUUID(),
                    documentNumber: `НФНФ-0001${String(idx).padStart(2, "0")}`,
                    name: `Старая запчасть #${idx + 1}`,
                  })),
                  {
                    ...allItems[1],
                    documentId: randomUUID(),
                    documentNumber: "НФНФ-000001",
                    name: "Самая ранняя запчасть (хвост)",
                  },
                ];
                demoHasMore = true;
              } else {
                filtered = [
                  {
                    ...allItems[0],
                    documentId: randomUUID(),
                    documentNumber: "НФНФ-000201",
                    name: "Подгруженная вверх запчасть #1",
                  },
                  {
                    ...allItems[0],
                    documentId: randomUUID(),
                    documentNumber: "НФНФ-000200",
                    name: "Подгруженная вверх запчасть #2",
                  },
                ];
                demoHasMore = false;
              }
            }
            body.customers = {
              view: "vehiclePartsSales",
              brandId: req.brandId,
              modelId: req.modelId || "",
              priceTypeId: req.priceTypeId || retailPriceId,
              priceTypeName: useCashless ? "Безналичная" : "Розничная",
              hasMore: demoHasMore,
              items: filtered,
            };
          }
        }

        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          ...json(body, nomWorkerHeader),
        }).catch(() => null);
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "test-admin-password" },
    });
    await page.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready), null, { timeout: 8_000 });

    // Open Vehicle Parts tab via desktop workspace
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "vehicle-parts" } }));
    });
    await page.locator("#vp-brand-input").waitFor({ state: "visible", timeout: 8_000 });
    await page.waitForFunction(() => !document.querySelector(".vp-status:not([hidden])"), null, { timeout: 8_000 });
    assert.equal(initRequests, 1);

    // Check no duplicate top header, error banner hidden by default, full-height table scroll container, and UI Kit footer
    const layoutMetrics = await page.evaluate(() => {
      const scrollRect = document.querySelector(".vp-scroll")?.getBoundingClientRect();
      return {
        hasHeader: Boolean(document.querySelector(".vp-header")),
        statusHidden: Boolean(document.querySelector(".vp-status")?.hidden),
        scrollH: scrollRect?.height ?? 0,
        footerCount: document.querySelector(".vp-footer .dg-footer__left .dg-footer__meta")?.textContent?.trim() || "",
        navBtnCount: document.querySelectorAll(".vp-footer .dg-footer__right .dg-nav-cluster .dg-nav-btn").length,
      };
    });
    assert.equal(layoutMetrics.hasHeader, false, "Top duplicate header must be removed");
    assert.equal(layoutMetrics.statusHidden, true, "Top status bar must be hidden when there is no error");
    assert.ok(layoutMetrics.scrollH >= 600, `Table container should stretch full height on 900px viewport, got ${layoutMetrics.scrollH}`);
    assert.equal(layoutMetrics.footerCount, "Всего: 0");
    assert.equal(layoutMetrics.navBtnCount, 4, "UI Kit 4-button navigation cluster must be in bottom-right footer");

    // Typing synonym "лада" must match "Lada" AND synonyms text must NOT be rendered in dropdown option
    await page.locator("#vp-brand-input").fill("лада");
    const ladaOpt = page.getByRole("option", { name: /Lada/i }).first();
    await ladaOpt.waitFor({ state: "visible", timeout: 5_000 });
    assert.equal(await page.getByRole("option", { name: /Audi/i }).count(), 0);
    assert.equal((await ladaOpt.textContent()).includes("ВАЗ"), false, "Synonyms must NOT be displayed in dropdown list");

    // Typing exact brand "lada" must keep dropdown filtered to "Lada" (not reset to full unfiltered list)
    await page.locator("#vp-brand-input").fill("lada");
    const firstOptText = await page.locator(".dg-select-menu__opt").first().textContent();
    assert.match(firstOptText || "", /Lada/i);
    assert.equal(await page.getByRole("option", { name: /Audi/i }).count(), 0);

    // Select brand Lada -> loads models & shows both Vesta (workOrder) and Granta (order)
    await page.getByRole("option", { name: /Lada/i }).first().click();

    await page.waitForFunction(
      () => {
        const text = document.querySelector("#vehicle-parts-function tbody")?.textContent || "";
        return text.includes("Фильтр масляный | MANN-FILTER") && text.includes("Колодки тормозные | TRW");
      },
      null,
      { timeout: 8_000 },
    );
    assert.equal(modelRequests, 1);

    // Verify both sale price (610) and current retail price (650) are shown, and footer count + nav buttons work
    const firstRowText = await page.locator("#vehicle-parts-function tbody tr").first().textContent();
    assert.match(firstRowText, /610/);
    assert.match(firstRowText, /650/);
    assert.match(firstRowText, /ЗН 2418/);
    assert.equal(
      (await page.locator(".vp-footer .dg-footer__left .dg-footer__meta").textContent())?.trim(),
      "Всего: 2",
    );
    await page.locator('.vp-footer .dg-nav-btn[aria-label="В конец списка"]').click();
    assert.equal(
      await page.locator("#vehicle-parts-function tbody tr.is-selected").getAttribute("data-vp-index"),
      "1",
    );
    await page.locator('.vp-footer .dg-nav-btn[aria-label="В начало списка"]').click();
    assert.equal(
      await page.locator("#vehicle-parts-function tbody tr.is-selected").getAttribute("data-vp-index"),
      "0",
    );

    // Switch price type to "Безналичная" -> current price updates to 720, hasMore=true
    await page.locator(".vp-field--price button").first().click();
    await page.getByRole("option", { name: "Безналичная" }).first().click();
    await page.waitForFunction(
      () => {
        const thText = document.querySelector("#vehicle-parts-function thead")?.textContent || "";
        const rowText = document.querySelector("#vehicle-parts-function tbody tr")?.textContent || "";
        return thText.includes("Безналичная") && rowText.includes("720");
      },
      null,
      { timeout: 8_000 },
    );

    // Click "В конец списка" when hasMore=true -> must jump to real tail in 1 click (tail=true) and scroll to very bottom
    await page.locator('.vp-footer .dg-nav-btn[aria-label="В конец списка"]').click();
    await page.waitForFunction(
      () => {
        const selected = document.querySelector("#vehicle-parts-function tbody tr.is-selected");
        return Boolean(selected && selected.textContent?.includes("Самая ранняя запчасть (хвост)"));
      },
      null,
      { timeout: 8_000 },
    );
    const tailState = await page.evaluate(() => {
      const sc = document.querySelector(".vp-scroll");
      const rows = document.querySelectorAll("#vehicle-parts-function tbody tr[data-vp-key]");
      const selected = document.querySelector("#vehicle-parts-function tbody tr.is-selected");
      return {
        rowCount: rows.length,
        selectedIdx: Number(selected?.getAttribute("data-vp-index") ?? -1),
        atBottom: sc ? (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) : false,
      };
    });
    assert.equal(tailState.selectedIdx, tailState.rowCount - 1, "Last row must be selected after jumping to end");
    assert.equal(tailState.atBottom, true, "Scroll container must be scrolled to the very bottom");
    assert.ok(salesRequests.some((r) => r.tail === true && (r.offset || 0) === 0), "Backend must receive tail=true on jump to end");

    // Scroll UP from tail mode -> must auto-load previous page upward (tail=true, offset=25) and prepend rows
    await page.evaluate(() => {
      const sc = document.querySelector(".vp-scroll");
      if (sc) sc.scrollTop = 0;
    });
    await page.waitForFunction(
      () => {
        const text = document.querySelector("#vehicle-parts-function tbody")?.textContent || "";
        return text.includes("Подгруженная вверх запчасть #1");
      },
      null,
      { timeout: 8_000 },
    );
    assert.ok(salesRequests.some((r) => r.tail === true && r.offset === 25), "Scrolling up in tail mode must request previous tail page");
    const afterPrepend = await page.evaluate(() => ({
      rowCount: document.querySelectorAll("#vehicle-parts-function tbody tr[data-vp-key]").length,
      selectedText: document.querySelector("#vehicle-parts-function tbody tr.is-selected")?.textContent || "",
      footerCount: document.querySelector(".vp-footer .dg-footer__left .dg-footer__meta")?.textContent?.trim() || "",
    }));
    assert.equal(afterPrepend.rowCount, 27, "Prepended rows must be added above existing tail rows");
    assert.match(afterPrepend.selectedText, /Самая ранняя запчасть \(хвост\)/, "Selected row must stay selected after prepend");
    assert.equal(afterPrepend.footerCount, "Всего: 27", "Plus sign must disappear once upward loading reaches real top");

    // Click "В начало списка" -> scrolls to top and selects very first row
    await page.locator('.vp-footer .dg-nav-btn[aria-label="В начало списка"]').click();
    await page.waitForFunction(
      () => {
        const selected = document.querySelector("#vehicle-parts-function tbody tr.is-selected");
        return Boolean(selected && selected.textContent?.includes("Подгруженная вверх запчасть #1"));
      },
      null,
      { timeout: 8_000 },
    );
    assert.equal(await page.evaluate(() => document.querySelector(".vp-scroll")?.scrollTop ?? -1), 0);

    // Filter by model synonym "веста" -> matches "Vesta" without showing synonym text, and filters table
    await page.locator("#vp-model-input").fill("веста");
    const vestaOpt = page.getByRole("option", { name: /Vesta/i }).first();
    await vestaOpt.waitFor({ state: "visible", timeout: 5_000 });
    assert.equal((await vestaOpt.textContent()).includes("Веста"), false, "Model synonyms must NOT be displayed in dropdown list");
    await vestaOpt.click();
    await page.waitForFunction(
      () => {
        const rows = document.querySelectorAll("#vehicle-parts-function tbody tr[data-vp-key]");
        return rows.length === 1 && rows[0].textContent.includes("Vesta");
      },
      null,
      { timeout: 8_000 },
    );

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);

    stopWorker = true;
    await workerLoop;
    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
