import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const shiftMainId = randomUUID();
const shiftNightId = randomUUID();
const empElenaId = randomUUID();
const empAndreyId = randomUUID();
const authorOlegId = randomUUID();

const doc1Id = randomUUID(); // 30.12.2026 Wed, 10h -> normal
const doc2Id = randomUUID(); // 26.12.2026 Sat, 5h  -> DEVIATION (red #ffc7ce!)
const doc3Id = randomUUID(); // 20.12.2026 Sun, 9h  -> normal

function weekdayRu(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const js = new Date(y, m - 1, d).getDay();
  const num = js === 0 ? 7 : js;
  const names = ["", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
  return { num, name: names[num], normSec: num >= 6 ? 32400 : 36000 };
}

function hhmmToSec(t) {
  if (!t) return 0;
  const [h, m] = t.split(":").map(Number);
  return h * 3600 + m * 60;
}

function formatHours(sec) {
  if (!sec) return "0";
  return (sec / 3600).toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
}

function buildDocSummary(doc) {
  const wd = weekdayRu(doc.reportDate);
  const secs = doc.rows.map((r) => r.durationSeconds);
  const minSeconds = secs.length ? Math.min(...secs) : 0;
  const maxSeconds = secs.length ? Math.max(...secs) : 0;
  const hoursText = minSeconds === maxSeconds
    ? formatHours(minSeconds)
    : `${formatHours(minSeconds)}–${formatHours(maxSeconds)}`;
  const isDeviation = doc.rows.length === 0 || minSeconds !== wd.normSec || maxSeconds !== wd.normSec;
  return {
    id: doc.id,
    number: doc.number,
    date: doc.date,
    reportDate: doc.reportDate,
    weekdayNumber: wd.num,
    weekdayName: wd.name,
    posted: doc.posted,
    deletionMark: doc.deletionMark,
    workShiftId: doc.workShiftId,
    workShiftName: doc.workShiftName,
    warehouseName: doc.warehouseName,
    authorId: doc.authorId,
    authorName: doc.authorName,
    employeesText: doc.rows.map((r) => r.employeeName).join(", "),
    rowsCount: doc.rows.length,
    minSeconds,
    maxSeconds,
    normSeconds: wd.normSec,
    hoursText,
    isDeviation,
  };
}

function buildDocObject(doc) {
  const sum = buildDocSummary(doc);
  return {
    id: sum.id,
    number: sum.number,
    date: sum.date,
    reportDate: sum.reportDate,
    weekdayNumber: sum.weekdayNumber,
    weekdayName: sum.weekdayName,
    posted: sum.posted,
    deletionMark: sum.deletionMark,
    workShiftId: sum.workShiftId,
    workShiftName: sum.workShiftName,
    warehouseName: sum.warehouseName,
    authorId: sum.authorId,
    authorName: sum.authorName,
    hoursText: sum.hoursText,
    normSeconds: sum.normSeconds,
    isDeviation: sum.isDeviation,
    rows: doc.rows,
  };
}

function startMockWorker(base, token, store, counters) {
  let stopped = false;
  const abortCtrl = new AbortController();
  const run = async () => {
    while (!stopped) {
      let poll;
      try {
        poll = await fetch(`${base}${integration}/requests?waitSeconds=1&stock=55`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: abortCtrl.signal,
        });
      } catch {
        break;
      }
      if (!poll.ok) break;
      const { request } = await poll.json();
      if (!request) continue;

      const p = request.options?.personnel;
      let result = null;
      if (p?.view === "dailyReportsLookups") {
        counters.lookups += 1;
        result = {
          view: "dailyReportsLookups",
          defaultWorkShiftId: shiftMainId,
          workShifts: [
            { id: shiftMainId, name: "Основная смена", warehouseName: "Основной склад (ИП КИВАСЁВ)" },
            { id: shiftNightId, name: "Выходная смена", warehouseName: "Основной склад (ИП КИВАСЁВ)" },
          ],
          employees: [
            { id: empElenaId, name: "Слепышева Елена Сергеевна", groupName: "Сотрудники магазина" },
            { id: empAndreyId, name: "Киреев Андрей Александрович", groupName: "Автомеханики" },
          ],
          authors: [{ id: authorOlegId, name: "Кивасёв Олег Владимирович" }],
        };
      } else if (p?.view === "dailyReportsList") {
        counters.list += 1;
        let filtered = store.docs.map(buildDocSummary);
        if (p.reportDate) filtered = filtered.filter((d) => d.reportDate === p.reportDate);
        if (p.from) filtered = filtered.filter((d) => d.reportDate >= p.from);
        if (p.to) filtered = filtered.filter((d) => d.reportDate <= p.to);
        if (p.employeeId) {
          filtered = filtered.filter((d) => {
            const full = store.docs.find((x) => x.id === d.id);
            return full?.rows.some((r) => r.employeeId === p.employeeId);
          });
        }
        if (p.authorId) filtered = filtered.filter((d) => d.authorId === p.authorId);
        if (p.workShiftId) filtered = filtered.filter((d) => d.workShiftId === p.workShiftId);
        if (p.search) {
          const q = p.search.toLowerCase();
          filtered = filtered.filter((d) =>
            d.employeesText.toLowerCase().includes(q)
            || d.weekdayName.toLowerCase().includes(q)
            || d.reportDate.includes(q));
        }
        filtered.sort((a, b) => {
          const cmp = a.reportDate.localeCompare(b.reportDate);
          return p.sortDir === "asc" ? cmp : -cmp;
        });
        result = {
          view: "dailyReportsList",
          offset: 0,
          limit: p.limit,
          totalCount: filtered.length,
          hasMore: false,
          sortBy: p.sortBy,
          sortDir: p.sortDir,
          items: filtered,
        };
      } else if (p?.view === "dailyReportGet") {
        counters.get += 1;
        const found = store.docs.find((d) => d.id === p.id);
        result = {
          view: "dailyReportGet",
          document: buildDocObject(found),
        };
      } else if (p?.view === "dailyReportSave") {
        counters.save += 1;
        const existingIdx = p.id ? store.docs.findIndex((d) => d.id === p.id) : -1;
        const id = existingIdx >= 0 ? store.docs[existingIdx].id : randomUUID();
        const empMap = new Map([
          [empElenaId, "Слепышева Елена Сергеевна"],
          [empAndreyId, "Киреев Андрей Александрович"],
        ]);
        const shiftMap = new Map([
          [shiftMainId, { name: "Основная смена", warehouseName: "Основной склад (ИП КИВАСЁВ)" }],
          [shiftNightId, { name: "Выходная смена", warehouseName: "Основной склад (ИП КИВАСЁВ)" }],
        ]);
        const shiftInfo = shiftMap.get(p.workShiftId || shiftMainId);
        const rows = (p.rows || []).map((r, idx) => {
          const startSec = hhmmToSec(r.startTime);
          const endSec = hhmmToSec(r.endTime);
          const durSec = endSec > startSec ? endSec - startSec : hhmmToSec(r.durationText);
          const h = Math.floor(durSec / 3600);
          const m = Math.floor((durSec % 3600) / 60);
          return {
            lineNumber: idx + 1,
            employeeId: r.employeeId,
            employeeName: empMap.get(r.employeeId) || "Сотрудник",
            startTime: r.startTime || "",
            endTime: r.endTime || "",
            durationText: durSec > 0 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : "",
            durationSeconds: durSec,
          };
        });
        const nextDoc = {
          id,
          number: p.number || `00000000${store.docs.length + 1}`,
          date: p.date || "2027-01-01T12:00:00",
          reportDate: p.reportDate,
          posted: Boolean(p.post),
          deletionMark: false,
          workShiftId: p.workShiftId || shiftMainId,
          workShiftName: shiftInfo?.name || "Основная смена",
          warehouseName: shiftInfo?.warehouseName || "",
          authorId: authorOlegId,
          authorName: "Кивасёв Олег Владимирович",
          rows,
        };
        if (existingIdx >= 0) store.docs[existingIdx] = nextDoc;
        else store.docs.unshift(nextDoc);
        const sum = buildDocSummary(nextDoc);
        result = {
          view: "dailyReportSave",
          document: buildDocObject(nextDoc),
          listItem: sum,
        };
      } else if (p?.view === "dailyReportAction") {
        counters.action += 1;
        const found = store.docs.find((d) => d.id === p.docId);
        if (p.command === "post") found.posted = true;
        else if (p.command === "unpost") found.posted = false;
        else if (p.command === "toggleDeletionMark") {
          found.deletionMark = !found.deletionMark;
          if (found.deletionMark) found.posted = false;
        }
        result = {
          view: "dailyReportAction",
          id: found.id,
          command: p.command,
          posted: found.posted,
          deletionMark: found.deletionMark,
        };
      }

      if (result) {
        await fetch(`${base}${integration}/stock-results`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            requestId: request.id,
            leaseId: request.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            lastSortValue: null,
            personnel: result,
          }),
        });
      }
    }
  };
  const promise = run();
  return () => {
    stopped = true;
    abortCtrl.abort();
    return promise;
  };
}

test("Playwright E2E: Daily Reports PC (1440x900), Tablet (960x600), Phone (390x844), red deviation rows, create/unpost/delete, and position RBAC", async () => {
  const dir = await mkdtemp(join(tmpdir(), "daily-reports-e2e-"));
  const screenshotDir = process.env.DR_SCREENSHOT_DIR || join(dir, "shots");
  await mkdir(screenshotDir, { recursive: true });
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;

  const auth = new UserAuthService(dbPath, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const store = {
    docs: [
      {
        id: doc1Id,
        number: "000000030",
        date: "2026-12-30T19:05:00",
        reportDate: "2026-12-30",
        posted: true,
        deletionMark: false,
        workShiftId: shiftMainId,
        workShiftName: "Основная смена",
        warehouseName: "Основной склад (ИП КИВАСЁВ)",
        authorId: authorOlegId,
        authorName: "Кивасёв Олег Владимирович",
        rows: [
          {
            lineNumber: 1,
            employeeId: empElenaId,
            employeeName: "Слепышева Елена Сергеевна",
            startTime: "09:00",
            endTime: "19:00",
            durationText: "10:00",
            durationSeconds: 36000,
          },
        ],
      },
      {
        id: doc2Id,
        number: "000000026",
        date: "2026-12-26T14:05:00",
        reportDate: "2026-12-26",
        posted: true,
        deletionMark: false,
        workShiftId: shiftMainId,
        workShiftName: "Основная смена",
        warehouseName: "Основной склад (ИП КИВАСЁВ)",
        authorId: authorOlegId,
        authorName: "Кивасёв Олег Владимирович",
        rows: [
          {
            lineNumber: 1,
            employeeId: empAndreyId,
            employeeName: "Киреев Андрей Александрович",
            startTime: "09:00",
            endTime: "14:00",
            durationText: "05:00",
            durationSeconds: 18000,
          },
        ],
      },
      {
        id: doc3Id,
        number: "000000020",
        date: "2026-12-20T18:05:00",
        reportDate: "2026-12-20",
        posted: true,
        deletionMark: false,
        workShiftId: shiftMainId,
        workShiftName: "Основная смена",
        warehouseName: "Основной склад (ИП КИВАСЁВ)",
        authorId: authorOlegId,
        authorName: "Кивасёв Олег Владимирович",
        rows: [
          {
            lineNumber: 1,
            employeeId: empElenaId,
            employeeName: "Слепышева Елена Сергеевна",
            startTime: "09:00",
            endTime: "18:00",
            durationText: "09:00",
            durationSeconds: 32400,
          },
        ],
      },
    ],
  };

  const counters = { lookups: 0, list: 0, get: 0, save: 0, action: 0 };
  let stopWorker = () => {};
  let browser;

  try {
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // Configure 1C token + create view-only user via API
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ fio: "Администратор", password }),
    });
    const adminCookie = loginRes.headers.get("set-cookie").split(";")[0];

    const tokenRes = await fetch(`${base}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({}),
    });
    const { token } = await tokenRes.json();
    await fetch(`${base}${integration}/requests?waitSeconds=0&stock=55`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    stopWorker = startMockWorker(base, token, store, counters);

    // Create position with view-only Daily Reports (NO personnel permission on user!)
    const posRes = await fetch(`${base}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        name: "Контролёр табеля",
        hideArticle: false,
        hideBrand: false,
        dailyReportsSettings: {
          canView: true,
          canCreateEdit: false,
          canUnpost: false,
          canDeletionMark: false,
        },
      }),
    });
    const { position: viewerPos } = await posRes.json();
    await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({
        fio: "Наблюдатель Отчётов",
        password: "viewer-password",
        permissions: ["markup"],
        positionId: viewerPos.id,
      }),
    });

    browser = await chromium.launch({ headless: true });

    // ─── 1. PC 1440×900 (Admin full workflow) ────────────────────────────
    const pcContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await pcContext.newPage();
    const jsErrors = [];
    const apiResponses = [];
    page.on("response", async (res) => {
      const p = new URL(res.url()).pathname;
      if (p.startsWith("/api/daily-reports/")) {
        apiResponses.push({ url: p, status: res.status(), body: await res.text().catch(() => "") });
      }
    });
    page.on("pageerror", (e) => jsErrors.push(e.message));

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", password);
    await page.click("#auth-login-button");
    await page.waitForSelector('#dw-sections-nav [data-dw-section-id="company"]', { timeout: 10000 });

    // Open Компания -> Ежедневные отчёты
    await page.click('#dw-sections-nav [data-dw-section-id="company"]');
    await page.click('#dw-flyout-grid [data-dw-catalog-id="fn:daily-reports"]');
    try {
      await page.waitForSelector("#daily-reports-function tbody tr[data-doc-id]", { timeout: 6000 });
    } catch (err) {
      const diag = await page.evaluate(() => {
        const sec = document.querySelector("#daily-reports-function");
        const tbody = sec?.querySelector("tbody");
        const fb = sec?.querySelector(".dr-feedback");
        return {
          hidden: sec?.hidden,
          rowCount: tbody?.children?.length ?? -1,
          feedback: fb?.textContent || "",
          tableRect: sec?.querySelector("table")?.getBoundingClientRect()?.toJSON?.(),
          firstTrRect: tbody?.firstElementChild?.getBoundingClientRect()?.toJSON?.(),
        };
      });
      throw new Error(`${err.message}\nJS errors: ${JSON.stringify(jsErrors)}\nAPI: ${JSON.stringify(apiResponses)}\nCounters: ${JSON.stringify(counters)}\nDiag: ${JSON.stringify(diag)}`);
    }

    // Verify columns: NO "Продолжительность дня", NO clipped headers, NO native <select> in PC view
    const listAudit = await page.evaluate(() => {
      const sec = document.querySelector("#daily-reports-function");
      const headers = [...sec.querySelectorAll("thead th")].map((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn") || th.querySelector("span, svg");
        const style = getComputedStyle(th);
        const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          text: th.textContent.trim(),
          clipped: labelEl
            ? (labelEl.scrollWidth > labelEl.clientWidth + 1 || labelEl.getBoundingClientRect().width > availW + 2)
            : false,
        };
      });
      const nativeSelects = [...sec.querySelectorAll("select")].filter((s) => s.offsetParent !== null).length;
      const shell = sec.querySelector(".dr-shell");
      const toolbar = sec.querySelector(".dr-list-view .dg-toolbar");
      const secRect = sec.getBoundingClientRect();
      const tbRect = toolbar?.getBoundingClientRect();
      const shellStyle = shell ? getComputedStyle(shell) : null;
      const rows = [...sec.querySelectorAll("tbody tr[data-doc-id]")].map((tr) => ({
        id: tr.dataset.docId,
        date: tr.querySelector(".dr-col-date")?.textContent?.trim(),
        hours: tr.querySelector(".dr-col-hours")?.textContent?.trim(),
        isDev: tr.classList.contains("dr-row--deviation"),
        bg: getComputedStyle(tr.querySelector("td:nth-child(2)")).backgroundColor,
      }));
      return {
        headers,
        nativeSelects,
        rows,
        shellHasDocSection: Boolean(shell?.classList.contains("dg-doc-section")),
        shellPadding: shellStyle
          ? [shellStyle.paddingTop, shellStyle.paddingRight, shellStyle.paddingBottom, shellStyle.paddingLeft]
          : [],
        toolbarBg: toolbar ? getComputedStyle(toolbar).backgroundColor : "",
        toolbarFlush: Boolean(
          tbRect
          && Math.abs(tbRect.top - secRect.top) <= 1
          && Math.abs(tbRect.left - secRect.left) <= 1
          && Math.abs(tbRect.right - secRect.right) <= 1,
        ),
      };
    });

    assert.equal(listAudit.nativeSelects, 0, "PC view must have 0 visible native <select>");
    assert.equal(listAudit.shellHasDocSection, false, "Outer ledger shell must NOT use padded .dg-doc-section");
    assert.deepEqual(listAudit.shellPadding, ["0px", "0px", "0px", "0px"], "Outer ledger shell must have 0px padding");
    assert.equal(listAudit.toolbarBg, "rgb(255, 255, 255)", "Top command toolbar with Создать must have pure white background");
    assert.equal(listAudit.toolbarFlush, true, "Top command toolbar must sit flush edge-to-edge with section");
    assert.ok(!listAudit.headers.some((h) => h.text.includes("Продолжительность дня")), "Empty Продолжительность дня column must be hidden");
    assert.ok(!listAudit.headers.some((h) => h.clipped), `No clipped table headers: ${JSON.stringify(listAudit.headers)}`);
    // Newest on top: 30.12.2026 -> 26.12.2026 -> 20.12.2026
    assert.deepEqual(listAudit.rows.map((r) => r.date), ["30.12.2026", "26.12.2026", "20.12.2026"]);
    // Red highlight ONLY on 26.12.2026 (Sat 5h vs 9h norm)!
    const devRow = listAudit.rows.find((r) => r.date === "26.12.2026");
    const normRow1 = listAudit.rows.find((r) => r.date === "30.12.2026");
    const normRow2 = listAudit.rows.find((r) => r.date === "20.12.2026");
    assert.equal(devRow.isDev, true);
    assert.equal(devRow.bg, "rgb(255, 199, 206)");
    assert.equal(normRow1.isDev, false);
    assert.equal(normRow2.isDev, false);

    await page.screenshot({ path: join(screenshotDir, "dr-pc-list.png") });

    // Left-click single selection, Ctrl+Click multi-selection, UI Kit cursor & amber #fde68a / #fcd34d highlight!
    await page.click(`#daily-reports-function tbody tr[data-doc-id="${doc1Id}"]`);
    const hoverBg = await page.evaluate((id) =>
      getComputedStyle(document.querySelector(`#daily-reports-function tbody tr[data-doc-id="${id}"] td:nth-child(2)`)).backgroundColor,
    doc1Id);
    assert.equal(hoverBg, "rgb(252, 211, 77)", "Selected+hovered row must have UI Kit amber #fcd34d background");
    await page.mouse.move(10, 10);
    const selAfterSingle = await page.evaluate((id) => {
      const tr = document.querySelector(`#daily-reports-function tbody tr[data-doc-id="${id}"]`);
      const td = tr?.querySelector("td:nth-child(2)");
      return {
        selected: [...document.querySelectorAll("#daily-reports-function tbody tr.is-selected")].map((r) => r.dataset.docId),
        hasDgRow: Boolean(tr?.classList.contains("dg-row")),
        cursor: tr ? getComputedStyle(tr).cursor : "",
        bg: td ? getComputedStyle(td).backgroundColor : "",
        feedback: document.querySelector("#daily-reports-function .dr-feedback:not([hidden])")?.textContent || "",
      };
    }, doc1Id);
    assert.deepEqual(selAfterSingle.selected, [doc1Id], "Single left-click must select clicked row");
    assert.equal(selAfterSingle.hasDgRow, true, "List rows must use UI Kit .dg-row");
    assert.equal(selAfterSingle.cursor, "pointer", "List rows must show pointer cursor on hover");
    assert.equal(selAfterSingle.bg, "rgb(253, 230, 138)", "Selected row must have UI Kit amber #fde68a background");
    assert.equal(selAfterSingle.feedback, "", "No error banner after left-click selection");

    await page.click(`#daily-reports-function tbody tr[data-doc-id="${doc3Id}"]`, { modifiers: ["Control"] });
    const selAfterCtrl = await page.evaluate(() =>
      [...document.querySelectorAll("#daily-reports-function tbody tr.is-selected")].map((r) => r.dataset.docId),
    );
    assert.deepEqual(selAfterCtrl, [doc1Id, doc3Id], "Ctrl+Click must select multiple rows");

    // Double-click existing document -> MUST show distinct blue opening animation (.dg-loading-overlay, NOT .dg-posting-overlay!)
    let releaseDocGet = null;
    const docGetHold = new Promise((r) => { releaseDocGet = r; });
    const docRoutePattern = `**/api/daily-reports/${doc1Id}`;
    await page.route(docRoutePattern, async (route) => {
      await docGetHold;
      await route.continue();
    }, { times: 1 });
    const dblPromise = page.dblclick(`#daily-reports-function tbody tr[data-doc-id="${doc1Id}"]`);
    await page.waitForSelector(".dr-shell .dg-loading-overlay.is-visible", { timeout: 5000 });
    const loadingOverlayAudit = await page.evaluate(() => {
      const card = document.querySelector(".dr-shell .dg-loading-card");
      const visual = document.querySelector(".dr-shell .dg-loading-visual");
      const primary = getComputedStyle(document.documentElement).getPropertyValue("--dg-primary").trim();
      return {
        hasLoadingOverlay: Boolean(document.querySelector(".dr-shell .dg-loading-overlay")),
        hasPostingOverlay: Boolean(document.querySelector(".dr-shell .dg-posting-overlay")),
        title: document.querySelector(".dr-shell .dg-loading-card__title")?.textContent?.trim() || "",
        skeletonBars: document.querySelectorAll(".dr-shell .dg-loading-skeleton__bar").length,
        borderTopColor: card ? getComputedStyle(card).borderTopColor : "",
        visualColor: visual ? getComputedStyle(visual).color : "",
        primary,
      };
    });
    assert.equal(loadingOverlayAudit.hasLoadingOverlay, true, "Opening document must display distinct .dg-loading-overlay");
    assert.equal(loadingOverlayAudit.hasPostingOverlay, false, "Opening document must NOT reuse .dg-posting-overlay");
    assert.equal(loadingOverlayAudit.title, "Открытие ежедневного отчёта");
    assert.equal(loadingOverlayAudit.skeletonBars, 3, "Loading overlay must render 3 skeleton shimmer bars");
    assert.notEqual(loadingOverlayAudit.borderTopColor, "rgb(37, 99, 235)", "Opening overlay must inherit active site theme (--dg-primary), NOT hardcoded blue");
    assert.equal(loadingOverlayAudit.borderTopColor, loadingOverlayAudit.visualColor, "Opening overlay card accent and icon must share theme --dg-primary");
    await page.screenshot({ path: join(screenshotDir, "dr-pc-loading-overlay.png") });
    releaseDocGet();
    await dblPromise;
    await page.waitForSelector(".dr-doc-view:not([hidden]) .dr-rows-table tbody tr");
    const docTableAudit = await page.evaluate(() => {
      const tbl = document.querySelector(".dr-doc-view .dr-rows-table");
      const tr = tbl?.querySelector("tbody tr");
      return {
        isEditorTable: Boolean(tbl?.classList.contains("dg-table--editor")),
        hasDgRow: Boolean(tr?.classList.contains("dg-row")),
        preSelected: tbl?.querySelectorAll("tbody tr.is-selected").length ?? -1,
        permanentInputs: tbl?.querySelectorAll("tbody input").length ?? -1,
      };
    });
    assert.equal(docTableAudit.isEditorTable, true, "Document table must use UI Kit .dg-table--editor");
    assert.equal(docTableAudit.hasDgRow, true, "Document rows must use UI Kit .dg-row");
    assert.equal(docTableAudit.preSelected, 0, "Opening an existing document must NOT pre-select row 1 in yellow");
    assert.equal(docTableAudit.permanentInputs, 0, "PC UI Kit editor table must render clean text cells until double-click");
    // Verify "Ещё ▾" on existing document has real commands (Обновить, Отменить проведение, Пометить на удаление)
    await page.click("#dr-doc-more-btn");
    const existingMoreItems = await page.evaluate(() =>
      [...document.querySelectorAll(".dr-doc-toolbar .dg-more-menu__list:not([hidden]) .dg-more-menu__item")].map((b) => b.textContent.trim()),
    );
    assert.ok(existingMoreItems.includes("Обновить"), `Existing doc 'Ещё' must include Обновить: ${JSON.stringify(existingMoreItems)}`);
    assert.ok(existingMoreItems.includes("Пометить на удаление"), `Existing doc 'Ещё' must include Пометить на удаление: ${JSON.stringify(existingMoreItems)}`);
    await page.keyboard.press("Escape");
    await page.screenshot({ path: join(screenshotDir, "dr-pc-opened.png") });
    await page.click('.dr-doc-toolbar button:has-text("← К списку")');
    await page.waitForSelector(".dr-list-view:not([hidden])");

    // Right-click 26.12.2026 AFTER left-clicking -> Отменить проведение (0 extra list queries!)
    const listCallsBeforeAction = counters.list;
    await page.click(`#daily-reports-function tbody tr[data-doc-id="${doc2Id}"]`, { button: "right" });
    await page.click('.dg-ctx-menu__item:has-text("Отменить проведение")');
    await page.click('.dg-confirm-dialog button:has-text("Отменить проведение")');
    await page.waitForSelector(`#daily-reports-function tbody tr[data-doc-id="${doc2Id}"] .dg-status-icon.is-draft`);
    assert.equal(counters.list, listCallsBeforeAction, "Unpost must update row locally with 0 extra list queries");

    // Right-click 26.12.2026 -> Пометить на удаление (must cross out ALL text columns in the row!)
    await page.click(`#daily-reports-function tbody tr[data-doc-id="${doc2Id}"]`, { button: "right" });
    await page.click('.dg-ctx-menu__item:has-text("Пометить на удаление")');
    await page.click('.dg-confirm-dialog button:has-text("Пометить на удаление")');
    await page.waitForSelector(`#daily-reports-function tbody tr[data-doc-id="${doc2Id}"].dr-row--deleted`);
    assert.equal(counters.list, listCallsBeforeAction, "Deletion mark must update row locally with 0 extra list queries");
    await page.mouse.move(10, 10);
    // Click another row so deleted row isn't selected and inspect full-row strikethrough
    await page.click(`#daily-reports-function tbody tr[data-doc-id="${doc1Id}"]`);
    const deletedCells = await page.evaluate((id) => {
      const tr = document.querySelector(`#daily-reports-function tbody tr[data-doc-id="${id}"]`);
      return [...tr.querySelectorAll("td")].slice(1).map((td) => ({
        text: td.textContent.trim(),
        lineThrough: getComputedStyle(td).textDecorationLine.includes("line-through"),
      }));
    }, doc2Id);
    assert.equal(deletedCells.length, 4, "Deleted row must have 4 data columns");
    assert.ok(
      deletedCells.every((c) => c.lineThrough),
      `ALL data columns of a deleted row must be crossed out (UI Kit): ${JSON.stringify(deletedCells)}`,
    );
    await page.screenshot({ path: join(screenshotDir, "dr-pc-deleted-list.png") });

    // Create new Daily Report
    await page.click("#dr-create-btn");
    await page.waitForSelector(".dr-doc-view:not([hidden])");

    // Verify A1 & A3 requirements on create form:
    const createAudit = await page.evaluate(() => {
      const doc = document.querySelector(".dr-doc-view");
      const reportDateVal = doc.querySelector('[data-dr-field="reportDate"]')?.value;
      const extraDetails = doc.querySelector(".dr-doc-extra");
      const extraOpen = extraDetails?.open;
      const extraText = extraDetails?.querySelector("summary")?.textContent || "";
      const hasDopTab = doc.textContent.includes("Дополнительно");
      const hasPlanBtn = doc.textContent.includes("Заполнить по плану");
      const hasComment = doc.textContent.includes("Комментарий");
      const hasEmptyMoreBtn = Boolean(doc.querySelector("#dr-doc-more-btn"));
      return { reportDateVal, extraOpen, extraText, hasDopTab, hasPlanBtn, hasComment, hasEmptyMoreBtn };
    });
    assert.equal(createAudit.reportDateVal, "", "Report date must be empty on creation (A3)");
    assert.equal(createAudit.extraOpen, false, "Number/Date/WorkShift must be hidden in closed Доп. реквизиты");
    assert.ok(createAudit.extraText.includes("Основная смена"), "Default work shift 'Основная смена' must be auto-filled");
    assert.equal(createAudit.hasDopTab, false, "Must NOT have Дополнительно tab");
    assert.equal(createAudit.hasPlanBtn, false, "Must NOT have Заполнить по плану button");
    assert.equal(createAudit.hasComment, false, "Must NOT have Комментарий field");
    assert.equal(createAudit.hasEmptyMoreBtn, false, "New unsaved document must NOT show an empty 'Ещё' button");

    // 1) Add row BEFORE choosing date -> time is empty; then pick weekday 2027-01-01 (Friday) -> auto-fills 08:00 - 18:00 (10:00)!
    await page.click('.dr-doc-section button:has-text("Добавить")');
    await page.waitForSelector(".dr-rows-table tbody tr td.dg-cell-editing input");
    await page.press(".dr-rows-table tbody tr td.dg-cell-editing input", "Escape");
    await page.fill('[data-dr-field="reportDate"]', "2027-01-01");
    await page.dispatchEvent('[data-dr-field="reportDate"]', "change");
    const weekdayRowDefaults = await page.evaluate(() => ({
      start: document.querySelector(".dr-rows-table tbody tr:first-child td.dr-col-start")?.textContent?.trim(),
      end: document.querySelector(".dr-rows-table tbody tr:first-child td.dr-col-end")?.textContent?.trim(),
      dur: document.querySelector(".dr-rows-table tbody tr:first-child td.dr-col-dur")?.textContent?.trim(),
    }));
    assert.deepEqual(weekdayRowDefaults, { start: "08:00", end: "18:00", dur: "10:00" }, "Weekday (Fri) must auto-fill 08:00-18:00 (10:00)");

    // Remove row 1, switch date to Saturday 2027-01-02 (weekend -> 09:00-18:00, 09:00) and add row!
    await page.click(".dr-rows-table tbody tr:first-child .dr-row-remove-btn");
    await page.fill('[data-dr-field="reportDate"]', "2027-01-02");
    await page.dispatchEvent('[data-dr-field="reportDate"]', "change");
    await page.click('.dr-doc-section button:has-text("Добавить")');
    await page.waitForSelector(".dr-rows-table tbody tr td.dg-cell-editing input");

    // Select employee -> auto-advances to startTime cell prefilled with 09:00 (weekend default)!
    await page.click('.dg-combo__menu button:has-text("Слепышева Елена Сергеевна")');
    await page.waitForSelector('.dr-rows-table tbody tr input[aria-label="Начало работы, строка 1"]');
    const startVal = await page.inputValue('.dr-rows-table tbody tr input[aria-label="Начало работы, строка 1"]');
    assert.equal(startVal, "09:00", "Weekend (Sat) new row must default startTime to 09:00");
    await page.press('.dr-rows-table tbody tr input[aria-label="Начало работы, строка 1"]', "Enter");
    await page.waitForSelector('.dr-rows-table tbody tr input[aria-label="Окончание работы, строка 1"]');
    const endVal = await page.inputValue('.dr-rows-table tbody tr input[aria-label="Окончание работы, строка 1"]');
    assert.equal(endVal, "18:00", "Weekend (Sat) new row must default endTime to 18:00");
    await page.press('.dr-rows-table tbody tr input[aria-label="Окончание работы, строка 1"]', "Enter");
    await page.waitForSelector('.dr-rows-table tbody tr input[aria-label="За смену (ч), строка 1"]');
    const durVal = await page.inputValue('.dr-rows-table tbody tr input[aria-label="За смену (ч), строка 1"]');
    assert.equal(durVal, "09:00", "Weekend (Sat) new row must default duration to 09:00");
    await page.press('.dr-rows-table tbody tr input[aria-label="За смену (ч), строка 1"]', "Enter");

    await page.screenshot({ path: join(screenshotDir, "dr-pc-create.png") });

    // Save & Post & Close -> updates list locally with 0 extra list requests
    const listBeforeSave = counters.list;
    await page.click('.dr-doc-toolbar button:has-text("Провести и закрыть")');
    await page.waitForSelector(".dr-list-view:not([hidden])");
    assert.equal(counters.list, listBeforeSave, "Save & close must insert/update row locally with 0 extra list queries");
    const firstDate = await page.textContent("#daily-reports-function tbody tr:first-child .dr-col-date");
    assert.equal(firstDate.trim(), "02.01.2027");

    // ─── 2. Tablet 960×600 (touch/mobile mode) ───────────────────────────
    const tabletContext = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true, isMobile: true });
    const tPage = await tabletContext.newPage();
    tPage.on("pageerror", (e) => jsErrors.push(e.message));
    await tPage.goto(base, { waitUntil: "domcontentloaded" });
    await tPage.fill("#auth-fio", "Администратор");
    await tPage.fill("#auth-password", password);
    await tPage.click("#auth-login-button");
    await tPage.waitForSelector("#personnel-function-tab:not([hidden])", { timeout: 10000 });
    await tPage.click("#personnel-function-tab");
    await tPage.click('#personnel-function [data-company-tab="daily-reports"]');
    await tPage.waitForSelector("#daily-reports-function tbody tr[data-doc-id]", { timeout: 10000 });
    const tabletCheck = await tPage.evaluate(() => {
      const sec = document.querySelector("#daily-reports-function");
      const railVisible = sec.querySelector(".dg-rail-control")?.offsetParent !== null;
      const firstRowTop = sec.querySelector("tbody tr[data-doc-id]")?.getBoundingClientRect().top ?? 9999;
      return {
        noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        railVisible,
        hasUndefinedText: sec.textContent.includes("undefined"),
        firstRowTop,
      };
    });
    assert.equal(tabletCheck.noOverflow, true, "Tablet 960x600 must have 0 horizontal overflow");
    assert.equal(tabletCheck.railVisible, false, "PC filter rail must be hidden on tablet");
    assert.equal(tabletCheck.hasUndefinedText, false, "No literal 'undefined' text on tablet");
    assert.ok(tabletCheck.firstRowTop < 480, `Table rows must be visible on tablet viewport, top=${tabletCheck.firstRowTop}`);
    await tPage.screenshot({ path: join(screenshotDir, "dr-tablet-list.png") });
    await tabletContext.close();

    // ─── 3. Phone 390×844 (iPhone 13) ────────────────────────────────────
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pPage = await phoneContext.newPage();
    pPage.on("pageerror", (e) => jsErrors.push(e.message));
    await pPage.goto(base, { waitUntil: "domcontentloaded" });
    await pPage.fill("#auth-fio", "Администратор");
    await pPage.fill("#auth-password", password);
    await pPage.click("#auth-login-button");
    await pPage.waitForSelector("#personnel-function-tab:not([hidden])", { timeout: 10000 });
    await pPage.click("#personnel-function-tab");
    await pPage.click('#personnel-function [data-company-tab="daily-reports"]');
    await pPage.waitForSelector("#daily-reports-function .dr-mcard", { timeout: 10000 });
    const phoneAudit = await pPage.evaluate(() => {
      const sec = document.querySelector("#daily-reports-function");
      const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
      const railVisible = sec.querySelector(".dg-rail-control")?.offsetParent !== null;
      const devCard = document.querySelector(".dr-mcard--deviation");
      const devBg = devCard ? getComputedStyle(devCard).backgroundColor : "";
      const firstCardTop = document.querySelector(".dr-mcard")?.getBoundingClientRect().top ?? 9999;
      const btnHeights = [...document.querySelectorAll(".dr-mcard__actions .mt-btn")].map((b) => b.getBoundingClientRect().height);
      return {
        noOverflow,
        railVisible,
        hasUndefinedText: sec.textContent.includes("undefined"),
        firstCardTop,
        devBg,
        minBtnHeight: Math.min(...btnHeights),
      };
    });
    assert.equal(phoneAudit.noOverflow, true, "Phone 390x844 must have 0 horizontal overflow");
    assert.equal(phoneAudit.railVisible, false, "PC filter rail must be hidden on phone");
    assert.equal(phoneAudit.hasUndefinedText, false, "No literal 'undefined' text on phone");
    assert.ok(phoneAudit.firstCardTop < 600, `Phone cards must be visible on viewport, top=${phoneAudit.firstCardTop}`);
    assert.equal(phoneAudit.devBg, "rgb(255, 199, 206)", "Phone deviation card must have #ffc7ce background");
    assert.ok(phoneAudit.minBtnHeight >= 38, `Phone action buttons must be touch-friendly (>=38px), got ${phoneAudit.minBtnHeight}`);
    await pPage.screenshot({ path: join(screenshotDir, "dr-phone-list.png") });
    await phoneContext.close();

    // ─── 4. Non-admin viewer without `personnel` permission ──────────────
    const viewerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vPage = await viewerContext.newPage();
    vPage.on("pageerror", (e) => jsErrors.push(e.message));
    await vPage.goto(base, { waitUntil: "domcontentloaded" });
    await vPage.fill("#auth-fio", "Наблюдатель Отчётов");
    await vPage.fill("#auth-password", "viewer-password");
    await vPage.click("#auth-login-button");
    await vPage.waitForSelector('#dw-sections-nav [data-dw-section-id="company"]', { timeout: 10000 });
    await vPage.click('#dw-sections-nav [data-dw-section-id="company"]');
    // Must see ONLY Daily Reports in Company (not Employees/Salary)
    const hasDaily = await vPage.isVisible('#dw-flyout-grid [data-dw-catalog-id="fn:daily-reports"]');
    const hasEmployees = await vPage.isVisible('#dw-flyout-grid [data-dw-catalog-id="fn:employees"]');
    assert.equal(hasDaily, true, "Viewer position with dailyReportsSettings.canView must see Ежедневные отчёты");
    assert.equal(hasEmployees, false, "Viewer without personnel permission must NOT see Сотрудники");
    await vPage.click('#dw-flyout-grid [data-dw-catalog-id="fn:daily-reports"]');
    await vPage.waitForSelector("#daily-reports-function tbody tr[data-doc-id]", { timeout: 10000 });
    const createVisible = await vPage.isVisible("#dr-create-btn");
    assert.equal(createVisible, false, "View-only position must NOT see Создать button");
    await viewerContext.close();

    await pcContext.close();
    assert.deepEqual(jsErrors, [], `Zero JS errors expected, got: ${jsErrors.join("; ")}`);
  } finally {
    await stopWorker();
    await browser?.close();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
