import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

test("browser exports, edits, imports, and full-syncs search synonyms via Markdown on desktop, tablet, and mobile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "search-synonyms-md-sync-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [],
    },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const idBall = randomUUID();
  const idBoot = randomUUID();
  const idSeal = randomUUID();

  let synonymsState = [
    { id: idBall, name: "Опора шаровой", synonyms: ["Палец шаровой", "шкворень"] },
    { id: idBoot, name: "Пыльник", synonyms: ["Чехол"] },
    { id: idSeal, name: "Сальник", synonyms: ["Манжета"] },
  ];
  let listReadCount = 0;
  let syncCallCount = 0;
  let lastSyncRequest = null;
  let stopWorker = false;

  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });

    const pageErrors = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(origin, { waitUntil: "load" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", "admin-pass-123");
    await page.click("#auth-login-button");
    await page.waitForSelector("#auth-screen[hidden]", { state: "attached", timeout: 10_000 });
    await page.waitForSelector(".dg-synonyms-shell", { state: "attached", timeout: 10_000 });

    const keyRes = await page.request.post(`${origin}/api/nomenclature/connection`, { data: {} });
    assert.equal(keyRes.status(), 200, `connection key status=${keyRes.status()} body=${await keyRes.text()}`);
    const { token } = await keyRes.json();
    assert.ok(token, "Expected non-empty nomenclature worker token");
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const initPoll = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=48`, { headers: workerHeaders });
    assert.equal(initPoll.status, 200);

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=48`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        const req = job.options?.productEdit;
        if (req?.action === "searchSynonyms") {
          listReadCount += 1;
          body.productEdit = { action: "searchSynonyms", items: synonymsState };
        } else if (req?.action === "syncSearchSynonyms") {
          syncCallCount += 1;
          lastSyncRequest = req;
          let created = 0;
          let updated = 0;
          let deleted = 0;
          const deleteSet = new Set(req.deleteIds ?? []);
          if (deleteSet.size > 0) {
            const before = synonymsState.length;
            synonymsState = synonymsState.filter((g) => !deleteSet.has(g.id));
            deleted = before - synonymsState.length;
          }
          for (const item of req.upsert ?? []) {
            if (item.id) {
              const existing = synonymsState.find((g) => g.id === item.id);
              if (existing) {
                existing.name = item.name;
                existing.synonyms = [...item.synonyms];
                updated += 1;
              }
            } else {
              synonymsState.push({ id: randomUUID(), name: item.name, synonyms: [...item.synonyms] });
              created += 1;
            }
          }
          body.productEdit = {
            action: "syncSearchSynonyms",
            ok: true,
            created,
            updated,
            deleted,
            items: synonymsState,
          };
        }
        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=48`, {
          method: "POST",
          ...json(body, workerHeaders),
        });
      }
    })();

    await page.locator("#settings-toggle").evaluate((el) => el.click());
    await page.waitForSelector("#settings-drawer:not([hidden])", { timeout: 5000 });
    await page.click("#settings-tab-search-synonyms");
    await page.waitForSelector(".dg-synonyms-table tbody tr[data-id]", { timeout: 8000 });
    assert.equal(listReadCount, 1);
    assert.equal(await page.isVisible("#search-synonyms-more"), true, "More menu button should be mounted cleanly");

    // 1. Export MD downloads valid file with current groups
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click('button:has-text("Экспорт MD")'),
    ]);
    assert.equal(download.suggestedFilename(), "синонимы-поиска.md");

    // 2. Open Import MD panel, fill current groups from 1C, verify zero diff
    await page.click('button:has-text("Импорт MD")');
    await page.waitForSelector(".dg-synonyms-import:not([hidden])");
    await page.click('button:has-text("Подставить текущие из 1С")');
    const summaryZero = await page.textContent(".dg-synonyms-import__summary");
    assert.match(summaryZero || "", /Без изменений: 3/);
    assert.equal(await page.isDisabled('.dg-synonyms-import button:has-text("Применить в 1С")'), true);

    // 3. Load an edited .md file: rename Опора шаровой via ID, update Пыльник by name, add Помпа, omit Сальник
    const mdFile = join(dir, "synonyms-update.md");
    await writeFile(mdFile, [
      "# Синонимы поиска",
      "",
      "| Группа | Синонимы | ID |",
      "| --- | --- | --- |",
      `| Опора шаровая | шаровая опора, палец шаровой, шкворень | \`${idBall}\` |`,
      "| Пыльник | чехол, кожух | |",
      "| Помпа | насос водяной, водяной насос | |",
      "",
    ].join("\n"), "utf8");

    await page.setInputFiles('.dg-synonyms-import input[type="file"]', mdFile);
    await page.waitForFunction(() => (document.querySelector(".dg-synonyms-import__summary")?.textContent || "").includes("+ Создать: 1"));
    const summaryMerge = await page.textContent(".dg-synonyms-import__summary");
    assert.match(summaryMerge || "", /\+ Создать: 1/);
    assert.match(summaryMerge || "", /✎ Изменить: 2/);
    assert.match(summaryMerge || "", /× Удалить: 0/);

    // 4. Enable full sync (delete missing) -> Сальник marked for deletion
    await page.check('.dg-synonyms-import__check input[type="checkbox"]');
    const summaryFull = await page.textContent(".dg-synonyms-import__summary");
    assert.match(summaryFull || "", /× Удалить: 1/);

    // Apply -> confirm dialog -> single atomic sync call, zero extra list reloads
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "synonyms-md-desktop-1440.png") });
    }
    await page.click('.dg-synonyms-import button:has-text("Применить в 1С")');
    await page.waitForSelector(".dg-confirm-dialog[open]");
    await page.click('.dg-confirm-dialog button:has-text("Применить")');
    await page.waitForSelector(".dg-synonyms-import[hidden]", { state: "attached" });

    assert.equal(syncCallCount, 1);
    assert.equal(listReadCount, 1, "Sync response already carries fresh items; no second GET needed");
    assert.deepEqual(lastSyncRequest.deleteIds, [idSeal]);
    assert.equal(lastSyncRequest.upsert.length, 3);

    const rowNames = await page.locator(".dg-synonyms-table tbody .dg-synonyms-cell-name").allTextContents();
    assert.deepEqual(rowNames, ["Опора шаровая", "Помпа", "Пыльник"]);

    // 5. Check tablet (960x600) and mobile (390x844) layouts with Import MD open
    await page.click('button:has-text("Импорт MD")');
    await page.waitForSelector(".dg-synonyms-import:not([hidden])");

    for (const vp of [{ width: 960, height: 600 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      if (process.env.SCREENSHOT_DIR) {
        await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, `synonyms-md-${vp.width}x${vp.height}.png`) });
      }
      const metrics = await page.evaluate(() => {
        const ta = document.querySelector(".dg-synonyms-import__textarea");
        const fontSize = ta ? Number.parseFloat(getComputedStyle(ta).fontSize) : 0;
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          fontSize,
        };
      });
      assert.ok(metrics.overflow <= 1, `Horizontal overflow ${metrics.overflow} at ${vp.width}x${vp.height}`);
      if (vp.width <= 880) {
        assert.ok(metrics.fontSize >= 16, `Expected >=16px textarea font on mobile, got ${metrics.fontSize}`);
      }
    }

    // 6. RBAC: non-admin user gets 403 on /api/nomenclature/search-synonyms/sync
    auth.createUser({ fio: "Механик Тестовый", password: "worker-pass-123", permissions: ["nomenclature"] });
    const workerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const workerPage = await workerCtx.newPage();
    const loginRes = await workerPage.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Механик Тестовый", password: "worker-pass-123" },
    });
    assert.equal(loginRes.status(), 200);
    const forbiddenSync = await workerPage.request.post(`${origin}/api/nomenclature/search-synonyms/sync`, {
      data: { upsert: [{ name: "Помпа", synonyms: ["насос водяной"] }], deleteIds: [] },
    });
    assert.equal(forbiddenSync.status(), 403);
    await workerCtx.close();

    assert.deepEqual(pageErrors, []);
    await context.close();
    stopWorker = true;
    await workerLoop;
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
