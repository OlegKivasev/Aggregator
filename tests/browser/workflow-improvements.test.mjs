import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { SearchApplicationService } from "../../src/backend/application/search-application-service.ts";
import { SupplierSessionManager } from "../../src/backend/session/session-manager.ts";
import { buildStandaloneCertificateHtml } from "../../src/frontend/sales-certificates-print.js";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("gift certificate prints strictly on 1 A4 landscape page with zero overflow", async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const html = buildStandaloneCertificateHtml({
      code: "AC-ZNUA-TH29",
      nominalAmount: 10000,
      availableAmount: 10000,
      perpetual: true,
      expiresAt: "",
      contactName: "Нестеров Павел Александрович",
    });
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const pdfBuffer = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const pdfText = pdfBuffer.toString("latin1");
    const pageMatches = pdfText.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
    assert.equal(pageMatches.length, 1, `Expected certificate PDF to be strictly 1 page, got ${pageMatches.length}`);
  } finally {
    await browser.close();
  }
});

test("browser E2E verifies priorities, warnings, stale-offer alert, cart indicator exclusion, and responsive layout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-workflow-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-e2e-pass");
  const searchOffers = [
    attachPurchaseReference({
      supplier: "armtek",
      brand: "MILES",
      article: "6PK1200",
      title: "Ремень поликлиновой Miles 6PK1200",
      quantity: 10,
      price: 500,
      warehouse: "Склад А",
      deliveryDate: "2026-12-10T12:00:00Z",
      deliveryDateApproximate: false,
      isReturnable: true,
      link: "https://etp.armtek.ru/product/6PK1200",
    }, { supplier: "armtek", keyzak: "A1" }),
    attachPurchaseReference({
      supplier: "rossko",
      brand: "MILES",
      article: "6PK1200",
      title: "Ремень поликлиновой Miles 6PK1200",
      quantity: 8,
      price: 500,
      warehouse: "Склад Б",
      deliveryDate: "2026-12-10T12:00:00Z",
      deliveryDateApproximate: false,
      isReturnable: true,
      link: "https://rossko.ru/product/6PK1200",
    }, { supplier: "rossko", guid: "R1", stockId: "S1", partGuid: "P1" }),
  ];

  const sessions = new SupplierSessionManager();
  sessions.markAuthorized("armtek");
  sessions.markAuthorized("rossko");
  const adapters = [
    {
      id: "armtek",
      displayName: "Armtek",
      timeoutMs: 2000,
      async ensureSession() { return sessions.getSession("armtek"); },
      async search(_query, _context, onResult) { onResult(searchOffers[0]); },
    },
    {
      id: "rossko",
      displayName: "Rossko",
      timeoutMs: 2000,
      async ensureSession() { return sessions.getSession("rossko"); },
      async search(_query, _context, onResult) { onResult(searchOffers[1]); },
    },
  ];
  const search = new SearchApplicationService(adapters, sessions, (supplier) => sessions.markUnauthorized(supplier));
  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => sessions.getAllSessions(),
      streamSearch: search.streamSearch.bind(search),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  const pageErrors = [];
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginRes = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-e2e-pass" },
    });
    assert.equal(loginRes.status(), 200);

    // Pre-configure priorities (rossko before armtek) and warning trigger (Miles + ремень) via real HTTP API
    const savePrio = await context.request.put(`${origin}/api/ui-preferences/supplier-priorities`, {
      data: { priorities: ["rossko", "armtek", "part-kom"] },
    });
    assert.equal(savePrio.status(), 200);
    const saveWarn = await context.request.put(`${origin}/api/ui-preferences/product-warnings`, {
      data: {
        rules: [{
          id: "miles-belts",
          enabled: true,
          brand: "Miles",
          keywords: "ремень",
          article: "",
          supplier: "",
          message: "Ремни Miles свистят, лучше не заказывать",
        }],
      },
    });
    assert.equal(saveWarn.status(), 200);

    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      return route.continue();
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator('#rossko-auth-form[data-authorized="true"]').waitFor({ state: "attached" });

    // 1. Open Settings and verify both new tabs render cleanly
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-supplier-priorities").click();
    await page.locator("#supplier-priorities-host .supplier-priority-row").first().waitFor({ state: "visible" });
    const firstPriorityText = await page.locator("#supplier-priorities-host .supplier-priority-row__name").first().textContent();
    assert.equal(firstPriorityText.trim(), "Rossko");

    await page.locator("#settings-tab-product-warnings").click();
    await page.locator("#product-warnings-host .product-warning-rule-row").first().waitFor({ state: "visible" });
    const ruleText = await page.locator("#product-warnings-host .product-warning-rule-row__msg").first().textContent();
    assert.match(ruleText, /свистят/);
    // Edit existing warning rule in place via pencil button
    await page.locator("#product-warnings-host .product-warning-rule-btn").first().click();
    await page.locator("#product-warnings-host [data-pw-message]").fill("Ремни Miles свистят (обновлено)");
    await page.locator("#product-warnings-host [data-pw-add]").click();
    await page.locator("#product-warnings-host .product-warning-rule-row__msg", { hasText: "обновлено" }).waitFor({ state: "visible" });
    await page.locator("#settings-close").click();

    // 2. Run search and verify BOTH offers render and Rossko ranks first + has "Лучшая цена" despite identical price & date
    await page.locator("#article-input").fill("6PK1200");
    await page.locator("#submit-button").click();
    await page.waitForFunction(() => document.querySelectorAll("#results-body tr.main-result-row").length === 2);

    const firstSupplier = await page.locator('#results-body tr.main-result-row').nth(0).locator('[data-column="supplier"]').textContent();
    const secondSupplier = await page.locator('#results-body tr.main-result-row').nth(1).locator('[data-column="supplier"]').textContent();
    assert.equal(firstSupplier.trim(), "Rossko", "Higher-priority supplier must rank first when price & delivery date match");
    assert.equal(secondSupplier.trim(), "Armtek", "Lower-priority supplier must rank second");
    assert.equal(await page.locator('#results-body tr.main-result-row').nth(0).locator(".main-best-price").isVisible(), true);
    assert.equal(await page.locator('#results-body tr.main-result-row').nth(1).locator(".main-best-price").count(), 0);

    // 3. Verify warning trigger "!" badge renders & opens popover with reason
    const warningBtn = page.locator("#results-body .offer-warning-trigger").first();
    assert.equal(await warningBtn.isVisible(), true);
    await warningBtn.click();
    const popover = page.locator(".offer-warning-popover");
    await popover.waitFor({ state: "visible" });
    assert.match(await popover.textContent(), /Ремни Miles свистят/);

    // 4. Verify clickable product card triggers exist on both rows
    assert.equal(await page.locator("#results-body .part-card-icon-btn").count(), 2);

    // 5. Add Rossko offer to cart -> verify cart badge = 1 -> create custom tab with excludeFromIndicator -> verify badge hides!
    await page.locator("#results-body tr.main-result-row").first().locator(".cart-offer-button").click();
    await page.waitForFunction(() => {
      const badge = document.querySelector("#cart-badge");
      return badge && !badge.hidden && badge.textContent.trim() === "1";
    });
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-modal").waitFor({ state: "visible" });
    await page.locator("#cart-new-tab").click();
    const customTab = page.locator('#cart-tabs [data-cart-supplier^="custom-"]').last();
    const customTabId = await customTab.getAttribute("data-cart-supplier");
    assert.ok(customTabId);
    // Assign the item to the custom tab and check "Не отображать в общей индикации"
    await page.waitForFunction(() => Boolean(document.querySelector("#cart-tab-exclude-indicator")));
    const cartState = await (await context.request.get(`${origin}/api/cart`)).json();
    const cartTabs = await (await context.request.get(`${origin}/api/cart/tabs`)).json();
    assert.equal(cartState.items.length, 1);
    const updatedTab = { ...cartTabs.tabs[0], itemIds: [cartState.items[0].id] };
    const putTabs = await context.request.put(`${origin}/api/cart/tabs`, {
      data: { revision: cartTabs.revision, tabs: [updatedTab] },
    });
    assert.equal(putTabs.status(), 200);
    await page.locator("#cart-close").click();
    await page.locator("#cart-toggle").click();
    await page.locator(`#cart-tabs [data-cart-supplier="${customTabId}"]`).click();
    const excludeIndicator = page.locator("#cart-tab-exclude-indicator");
    await excludeIndicator.waitFor({ state: "visible" });
    await excludeIndicator.check();
    await page.locator("#cart-close").click();
    // Badge must now be hidden while cart toggle stays visible!
    await page.waitForFunction(() => {
      const toggle = document.querySelector("#cart-toggle");
      const badge = document.querySelector("#cart-badge");
      return toggle && !toggle.hidden && badge && badge.hidden;
    });

    // 6. Verify stale offer click shows prominent error toast alert
    await page.evaluate(() => {
      const btn = document.querySelector("#results-body .cart-offer-button");
      if (btn) {
        btn.classList.add("is-stale");
        delete btn.dataset.cartOfferId;
      }
    });
    await page.locator("#results-body .cart-offer-button").first().click();
    const errorToast = page.locator(".cart-toast.is-error");
    await errorToast.waitFor({ state: "visible" });
    assert.match(await errorToast.textContent(), /устарел/i);

    // 7. Verify zero horizontal overflow at desktop (1440px) & mobile (390px)
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(desktopOverflow, true, "Desktop 1440px should have no horizontal overflow");
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(mobileOverflow, true, "Mobile 390px should have no horizontal overflow");
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
