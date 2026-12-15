import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Browser E2E: UI Kit shows non-blocking amber warning banner for concurrent users and hides it on release", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agg-doc-lock-e2e-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  let auth;
  let server;
  let browser;
  try {
    auth = new UserAuthService(join(dir, "auth.sqlite"), "Администратор", "admin-pass-123");
    auth.createUser({ fio: "Киреев Андрей", password: "user-pass-123", permissions: ["purchasing"] });

    const app = {
      listSupplierSessions: () => [],
      validateSupplierSessions: async () => [],
      search: async () => [],
      streamSearch: async () => [],
      getSearchHistory: () => [],
      deleteSearchHistory: () => false,
      getMarkupSettings: () => ({ rules: [] }),
      updateMarkupSettings: () => ({ rules: [] }),
      getSupplierPriorities: () => ({ order: [] }),
      updateSupplierPriorities: () => ({ order: [] }),
      getRosskoOrderSettings: () => ({ deliveryType: "000000001" }),
      updateRosskoOrderSettings: () => ({ deliveryType: "000000001" }),
      getApplicabilityApiKeyState: () => ({ configured: false }),
      saveApplicabilityApiKey: () => ({ configured: false }),
      deleteApplicabilityApiKey: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ proxies: [], selectedRouteId: null }),
      addApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      importApplicabilityProxies: () => ({ added: 0, skipped: 0, state: { proxies: [], selectedRouteId: null } }),
      selectApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      deleteApplicabilityProxy: () => ({ proxies: [], selectedRouteId: null }),
      resetApplicabilityProxyUsage: () => ({ proxies: [], selectedRouteId: null }),
      listSavedApplicabilityArticles: () => ({ articles: [], total: 0, counts: { found: 0, notFound: 0 } }),
      searchApplicability: async () => ({ results: [] }),
      deleteSavedApplicabilityArticle: () => false,
      getApplicabilityVehicle: async () => null,
      listApplicabilityMakes: async () => [],
      listApplicabilityModels: async () => [],
      listApplicabilityModifications: async () => [],
    };

    server = createAggregatorServer({ application: app, publicDir: join(process.cwd(), "src/frontend"), auth });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const signInCookie = async (fio, password) => {
      const res = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fio, password }),
      });
      assert.equal(res.status, 200);
      const [pair] = (res.headers.get("set-cookie") || "").split(";");
      const [name, ...rest] = pair.split("=");
      return { name: name.trim(), value: rest.join("=").trim(), url: base };
    };

    const cookie1 = await signInCookie("Киреев Андрей", "user-pass-123");
    const cookie2 = await signInCookie("Администратор", "admin-pass-123");

    browser = await chromium.launch({ headless: true });
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx1.addCookies([cookie1]);
    await ctx2.addCookies([cookie2]);

    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const jsErrors = [];
    page1.on("pageerror", (e) => jsErrors.push(e.message));
    page2.on("pageerror", (e) => jsErrors.push(e.message));

    await page1.goto(base, { waitUntil: "domcontentloaded" });
    await page2.goto(base, { waitUntil: "domcontentloaded" });

    const docId = randomUUID();

    // User 1 opens receipt
    const firstResult = await page1.evaluate(async (id) => {
      const kit = await import("/onec-ui-kit.js?v=dg-kit-15");
      window.__user1Dirty = false;
      const lock = await kit.acquireDocumentLock({
        documentType: "receipt",
        documentId: id,
        getEditing: () => window.__user1Dirty,
      });
      window.__testLock1 = lock;
      return { owned: lock.owned, hasOthers: lock.hasOthers, userName: lock.lock?.userName };
    }, docId);
    assert.equal(firstResult.owned, true);
    assert.equal(firstResult.hasOthers, false);
    assert.equal(firstResult.userName, "Киреев Андрей");

    // User 2 opens same receipt -> NOT blocked (owned=true, no is-doc-locked), sees amber warning banner
    const secondResult = await page2.evaluate(async (id) => {
      const kit = await import("/onec-ui-kit.js?v=dg-kit-15");
      const lock = await kit.acquireDocumentLock({ documentType: "receipt", documentId: id });
      window.__testLock2 = lock;
      const host = document.createElement("div");
      host.id = "lock-test-host";
      host.style.maxWidth = "860px";
      host.style.margin = "16px auto";

      const renderBanner = () => {
        host.replaceChildren();
        const others = lock.getOthers();
        kit.applyDocumentLockState(host, others.length > 0);
        if (!others.length) {
          host.dataset.cleared = "true";
          return;
        }
        host.append(kit.createDocumentLockBanner({
          others,
          documentLabel: "Приходная накладная",
          onRetry: async () => {
            await lock.retry();
            renderBanner();
          },
        }));
      };
      renderBanner();
      document.body.prepend(host);
      const banner = host.querySelector(".dg-doc-lock-banner");
      return {
        owned: lock.owned,
        hasOthers: lock.hasOthers,
        hasLockedClass: host.classList.contains("is-doc-locked"),
        bannerText: banner?.textContent || "",
        overflowX: banner ? banner.scrollWidth - banner.clientWidth : 0,
      };
    }, docId);

    assert.equal(secondResult.owned, true);
    assert.equal(secondResult.hasOthers, true);
    assert.equal(secondResult.hasLockedClass, false);
    assert.match(secondResult.bannerText, /Документ открыт у другого сотрудника/);
    assert.match(secondResult.bannerText, /Внимание/);
    assert.match(secondResult.bannerText, /Киреев Андрей/);
    assert.ok(secondResult.overflowX <= 1, `Banner horizontal overflow: ${secondResult.overflowX}px`);

    // User 1 starts editing -> User 2 clicks "Проверить снова" -> sees "Идёт редактирование"
    await page1.evaluate(async () => {
      window.__user1Dirty = true;
      await window.__testLock1.retry();
    });
    await page2.locator(".dg-doc-lock-banner__retry").click();
    await page2.waitForFunction(() => document.querySelector(".dg-doc-lock-banner")?.classList.contains("is-editing"));
    const editingText = await page2.locator(".dg-doc-lock-banner").textContent();
    assert.match(editingText, /Документ открыт и редактируется/);
    assert.match(editingText, /Идёт редактирование/);

    // User 1 closes document -> presence released
    await page1.evaluate(() => {
      window.__testLock1.release();
    });
    await page1.waitForTimeout(80);

    // User 2 clicks "Проверить снова" -> banner disappears cleanly
    await page2.locator(".dg-doc-lock-banner__retry").click();
    await page2.waitForFunction(() => document.querySelector("#lock-test-host")?.dataset.cleared === "true");
    const afterRetry = await page2.evaluate(() => {
      const host = document.querySelector("#lock-test-host");
      return {
        owned: window.__testLock2.isOwned(),
        hasOthers: window.__testLock2.hasOthers,
        hasLockedClass: host.classList.contains("is-doc-locked"),
        bannerExists: Boolean(document.querySelector(".dg-doc-lock-banner")),
      };
    });
    assert.equal(afterRetry.owned, true);
    assert.equal(afterRetry.hasOthers, false);
    assert.equal(afterRetry.hasLockedClass, false);
    assert.equal(afterRetry.bannerExists, false);
    assert.deepEqual(jsErrors, []);

    await page2.evaluate(() => window.__testLock2.release());
    await ctx1.close();
    await ctx2.close();
  } finally {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    rmSync(dir, { recursive: true, force: true });
  }
});
