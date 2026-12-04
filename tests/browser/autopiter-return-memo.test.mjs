import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";

test("autopiter return memo banner appears on Autopiter offers and requires confirmation before adding to cart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "autopiter-memo-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");

  let mockOffers = [];
  const cartAddCalls = [];
  const server = createAggregatorServer({
    application: {
      streamSearch: async (query, emit) => {
        const suppliers = ["armtek", "autopiter"];
        emit({ type: "search_started", article: query.article, suppliers });
        for (const result of mockOffers) {
          emit({ type: "result", result });
        }
        for (const supplier of suppliers) {
          emit({ type: "supplier_status", supplier, status: "completed" });
        }
        emit({ type: "search_completed", article: query.article });
      },
    },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.pathname === "/api/cart/items" && req.method() === "POST") {
        cartAddCalls.push(req.postDataJSON());
      }
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || url.pathname === "/api/search" || url.pathname.startsWith("/api/cart")) {
        return route.continue();
      }
      const responses = {
        "/api/auth/session": { enabled: false, user: null },
        "/api/suppliers/sessions": {
          sessions: [
            { supplier: "armtek", authorized: true },
            { supplier: "autopiter", authorized: true },
          ],
        },
        "/api/repairs": { repairs: [] },
        "/api/garage/vehicles": { vehicles: [] },
        "/api/search/local-stock": { available: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);

    // 1. Search with only Armtek -> banner stays hidden, adding to cart does NOT show memo dialog
    mockOffers = [{
      offerId: "armtek-offer-1",
      supplier: "armtek",
      brand: "MANN",
      article: "W712/75",
      title: "Фильтр масляный",
      price: 650,
      quantity: 5,
      deliveryDate: "2026-12-06",
      isAnalog: false,
      isReturnable: true,
    }];
    await page.fill("#article-input", "W712/75");
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForSelector("#results-body tr.main-result-row");
    assert.equal(await page.locator("#autopiter-return-banner").isVisible(), false);

    // 2. Search with Autopiter offer -> banner appears with animation class
    mockOffers = [attachPurchaseReference({
      supplier: "autopiter",
      brand: "MAHLE",
      article: "OC90",
      title: "Фильтр масляный OC 90",
      price: 480,
      quantity: 3,
      warehouse: "Тестовый склад",
      deliveryDate: "2026-12-07",
      deliveryDateApproximate: false,
      link: "https://autopiter.ru/",
      isAnalog: false,
      isReturnable: true,
    }, { supplier: "autopiter", detailUid: "fixture-detail", sellerId: "10" })];
    await page.fill("#article-input", "OC90");
    await page.locator('#search-form button[type="submit"]').click();
    const banner = page.locator("#autopiter-return-banner");
    await banner.waitFor({ state: "visible" });
    assert.equal(await banner.evaluate((el) => el.classList.contains("is-alerting")), true);

    // 3. Click banner -> opens structured memo dialog in info mode
    await banner.click();
    const dialog = page.locator("#autopiter-return-dialog");
    await dialog.waitFor({ state: "visible" });
    assert.equal(await page.locator("#autopiter-return-confirm-box").isVisible(), false);
    const text = await dialog.textContent();
    assert.match(text, /500 ₽/);
    assert.match(text, /14 календарных дней/);
    assert.match(text, /10%, 25% или 50%/);
    assert.match(text, /Рекламационного акта/);
    await page.click("#autopiter-return-dialog-ok");
    await dialog.waitFor({ state: "hidden" });

    // 4. Click "Add to cart" on Autopiter offer -> opens confirmation mode; "Не добавлять" cancels without POST
    const cartBtn = page.locator('#results-body .cart-offer-button[data-cart-supplier="autopiter"]').first();
    await cartBtn.click();
    await dialog.waitFor({ state: "visible" });
    assert.equal(await page.locator("#autopiter-return-confirm-box").isVisible(), true);
    assert.equal(await page.locator("#autopiter-return-dialog-accept").isDisabled(), true);
    await page.click("#autopiter-return-dialog-decline");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(cartAddCalls.length, 0, "Declining must not add Autopiter offer to cart");

    // 5. Click "Add to cart" again, check confirmation box, click "Добавить в корзину" -> sends POST /api/cart/items
    await cartBtn.click();
    await dialog.waitFor({ state: "visible" });
    await page.check("#autopiter-return-confirm-check");
    assert.equal(await page.locator("#autopiter-return-dialog-accept").isDisabled(), false);
    await page.click("#autopiter-return-dialog-accept");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForTimeout(100);
    assert.equal(cartAddCalls.length, 1);
    assert.match(cartAddCalls[0].offerId, /^[0-9a-f-]{36}$/);

    // 6. Mobile 390px layout has no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const bannerOverflow = await banner.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(bannerOverflow <= 1, `Banner overflow=${bannerOverflow}`);
    await banner.click();
    await dialog.waitFor({ state: "visible" });
    const dialogOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(dialogOverflow <= 1, `Dialog overflow=${dialogOverflow}`);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
