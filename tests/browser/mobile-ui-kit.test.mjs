import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Mobile & Tablet UI Kit (mobile-ui-kit.css + mobile-ui-kit.js) matches PC palette and invariants on 960x600 tablet and 390x844 phone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-mobile-ui-kit-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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

    const loginRes = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
    });
    assert.equal(loginRes.status(), 200);

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.evaluate(() => { document.documentElement.dataset.theme = "new-year"; });

    // Mount a live showcase dialog using ONLY mobile-ui-kit.js + mobile-ui-kit.css primitives
    const initialTier = await page.evaluate(async () => {
      const kit = await import("/mobile-ui-kit.js");
      window.__mtTierEvents = [];
      kit.watchViewportTier((tier) => window.__mtTierEvents.push(tier));

      const dlg = document.createElement("dialog");
      dlg.id = "mt-kit-demo";
      dlg.className = "mt-sheet";

      const head = document.createElement("div");
      head.className = "mt-sheet__head";
      const headRow = document.createElement("div");
      headRow.className = "mt-sheet__head-row";
      const titleBox = document.createElement("div");
      const h2 = document.createElement("h2");
      h2.className = "mt-sheet__title";
      h2.textContent = "Заказ-наряд 482 от 16.12.2026";
      const sub = document.createElement("p");
      sub.className = "mt-sheet__subtitle";
      sub.textContent = "UI Kit Mobile & Tablet";
      titleBox.append(h2, sub);
      const headActions = document.createElement("div");
      headActions.style.display = "flex";
      headActions.style.gap = "8px";
      headActions.style.alignItems = "center";
      headActions.append(
        kit.createStatusBadge("В работе", "brand"),
        kit.createTouchButton({ label: "Изменить статус", variant: "secondary" }),
        kit.createTouchIconButton({ icon: "×", label: "Закрыть" }),
      );
      headRow.append(titleBox, headActions);
      head.append(headRow);

      const saveBar = kit.createMobileSaveBar({
        summary: "Черновики — корректировки: 1",
        note: "Изменения сохранятся как черновики на проверку администратору",
        submitLabel: "Сохранить",
        cancelLabel: "Отменить",
        onSubmit: () => {},
        onCancel: () => {},
      });

      const facts = document.createElement("div");
      facts.className = "mt-facts";
      for (const [label, value] of [
        ["Покупатель", "Иванов Алексей Петрович"],
        ["Пробег", "118 400 км"],
        ["Ответственный", "Мастер Тестовый"],
      ]) {
        const item = document.createElement("div");
        item.className = "mt-facts__item";
        item.innerHTML = `<span class="mt-facts__label">${label}</span><span class="mt-facts__value">${value}</span>`;
        facts.append(item);
      }

      const body = document.createElement("div");
      body.className = "mt-sheet__body";

      const tabs = kit.createMobileTabs([
        { id: "goods", label: "Товары (2)", sumText: "11 250,00 ₽", badge: { text: "Черн. 1", tone: "warn" }, active: true },
        { id: "work", label: "Работы (2)", sumText: "7 200,00 ₽", active: false },
      ]);
      const chips = kit.createFilterChips([
        { id: "all", label: "Все", active: true },
        { id: "p1", label: "Петров И.С.", active: false },
      ]);
      chips.style.margin = "10px 0";

      const search = document.createElement("input");
      search.type = "search";
      search.className = "mt-input";
      search.placeholder = "Поиск по товарам...";
      search.style.marginBottom = "10px";

      const host = document.createElement("div");
      host.className = "mt-table-host";
      const table = document.createElement("table");
      table.className = "mt-table mt-table--card-mobile";
      const thead = document.createElement("thead");
      const headTr = document.createElement("tr");
      const cols = [
        { label: "Наименование" },
        { label: "Кол-во", cls: "mt-numeric" },
        { label: "Цена", cls: "mt-numeric" },
        { label: "Не списывать", short: "Не спис.", cls: "mt-flag-col" },
        { label: "Не учитывать", short: "Не учит.", cls: "mt-flag-col" },
        { label: "Сумма", cls: "mt-numeric" },
        { label: "Продавец" },
        { label: "", cls: "mt-sticky-actions" },
      ];
      for (const col of cols) {
        const th = document.createElement("th");
        if (col.cls) th.className = col.cls;
        th.append(kit.createResponsiveHeaderLabel(col.label, col.short));
        headTr.append(th);
      }
      thead.append(headTr);

      const tbody = document.createElement("tbody");
      const tr = document.createElement("tr");
      tr.className = "is-editing";
      const mkTd = (content, cls = "", label = "") => {
        const td = document.createElement("td");
        if (cls) td.className = cls;
        if (label) {
          const l = document.createElement("span");
          l.className = "mt-cell-label";
          l.textContent = label;
          td.append(l);
        }
        td.append(typeof content === "string" ? document.createTextNode(content) : content);
        return td;
      };
      const cb1 = document.createElement("input");
      cb1.type = "checkbox";
      cb1.checked = true;
      cb1.setAttribute("aria-label", "Не списывать");
      const cb2 = document.createElement("input");
      cb2.type = "checkbox";
      cb2.setAttribute("aria-label", "Не учитывать");
      const actWrap = document.createElement("div");
      actWrap.style.display = "inline-flex";
      actWrap.style.gap = "6px";
      actWrap.append(
        kit.createTouchIconButton({ icon: "✎", label: "Редактировать", variant: "primary" }),
        kit.createTouchIconButton({ icon: "×", label: "Удалить", variant: "danger" }),
      );
      tr.append(
        mkTd("Масло моторное 5W-30 Синтетика 5л", "mt-cell-full"),
        mkTd("1", "mt-numeric", "Кол-во"),
        mkTd("6 850,00", "mt-numeric", "Цена"),
        mkTd(cb1, "mt-flag-col", "Не списывать"),
        mkTd(cb2, "mt-flag-col", "Не учитывать"),
        mkTd("6 850,00", "mt-numeric", "Сумма"),
        mkTd(kit.createStackedCell("Кладовщик А.", kit.formatCompactDateTime("2026-12-16T09:40:00")), "", "Продавец"),
        mkTd(actWrap, "mt-sticky-actions"),
      );
      tbody.append(tr);
      table.append(thead, tbody);
      host.append(table);

      const confirmBar = kit.createMobileConfirmBar({
        text: "Перевести заказ в статус «Готов к проверке»?",
        confirmLabel: "Да",
        cancelLabel: "Нет",
        onConfirm: () => {},
        onCancel: () => {},
      });
      confirmBar.style.marginTop = "12px";

      body.append(tabs, chips, search, host, confirmBar);

      const footer = document.createElement("div");
      footer.className = "mt-sheet__footer";
      footer.append(
        kit.createSegmentedControl([
          { id: "cash", label: "Наличными", active: true },
          { id: "card", label: "Картой", active: false },
        ], { ariaLabel: "Способ оплаты" }),
        kit.createTouchButton({ label: "Провести", variant: "primary" }),
      );

      dlg.append(head, saveBar, facts, body, footer);
      document.body.append(dlg);
      dlg.showModal();
      return kit.getViewportTier();
    });
    assert.equal(initialTier, "desktop");

    // 1. TABLET: OnePlus Pad Lite (960x600)
    await page.setViewportSize({ width: 960, height: 600 });
    await page.waitForTimeout(150);

    const tabletCheck = await page.evaluate(async () => {
      const kit = await import("/mobile-ui-kit.js");
      const dlg = document.getElementById("mt-kit-demo");
      const dlgRect = dlg.getBoundingClientRect();
      const primaryBtn = dlg.querySelector(".mt-btn--primary");
      const activeTab = dlg.querySelector('.mt-tab[aria-selected="true"]');
      const activeSeg = dlg.querySelector('.mt-segmented__btn[aria-pressed="true"]');
      const flagHeaders = [...dlg.querySelectorAll("thead th.mt-flag-col")].map((th) => ({
        visibleText: th.querySelector(".mt-head-short")?.textContent?.trim() ?? "",
        shortDisplay: getComputedStyle(th.querySelector(".mt-head-short")).display,
        fullDisplay: getComputedStyle(th.querySelector(".mt-head-full")).display,
        w: Math.round(th.getBoundingClientRect().width),
      }));
      const stackPrimary = dlg.querySelector(".mt-cell-stack__primary").getBoundingClientRect();
      const stackSecondary = dlg.querySelector(".mt-cell-stack__secondary").getBoundingClientRect();
      const stickyActions = dlg.querySelector("tbody td.mt-sticky-actions");
      const stickyRect = stickyActions.getBoundingClientRect();
      return {
        tier: kit.getViewportTier(),
        overflow: dlg.scrollWidth > dlg.clientWidth + 1,
        primaryBg: getComputedStyle(primaryBtn).backgroundColor,
        tabBorder: getComputedStyle(activeTab).borderBottomColor,
        segBg: getComputedStyle(activeSeg).backgroundColor,
        flagHeaders,
        stackPrimaryBottom: stackPrimary.bottom,
        stackSecondaryTop: stackSecondary.top,
        stickyPosition: getComputedStyle(stickyActions).position,
        stickyInside: stickyRect.left >= dlgRect.left && stickyRect.right <= dlgRect.right + 1,
      };
    });

    assert.equal(tabletCheck.tier, "tablet");
    assert.equal(tabletCheck.overflow, false, "Tablet .mt-sheet must not overflow horizontally");
    assert.equal(tabletCheck.primaryBg, "rgb(22, 91, 73)", "Primary button must match PC UI Kit New Year emerald");
    assert.equal(tabletCheck.tabBorder, "rgb(22, 91, 73)", "Active tab underline must match PC UI Kit primary");
    assert.equal(tabletCheck.segBg, "rgb(22, 91, 73)", "Active segmented toggle must match PC UI Kit primary");
    assert.deepEqual(tabletCheck.flagHeaders.map((h) => h.visibleText), ["Не спис.", "Не учит."]);
    for (const fh of tabletCheck.flagHeaders) {
      assert.equal(fh.shortDisplay, "inline");
      assert.equal(fh.fullDisplay, "none");
      assert.ok(fh.w <= 60, `Compact tablet flag header must be <= 60px, got ${fh.w}px`);
    }
    assert.ok(tabletCheck.stackSecondaryTop >= tabletCheck.stackPrimaryBottom - 1, "Stacked cell secondary line must sit below primary");
    assert.equal(tabletCheck.stickyPosition, "sticky");
    assert.equal(tabletCheck.stickyInside, true);

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "mt-uikit-tablet-960x600.png") });
    }

    // 2. PHONE: iPhone 13 (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);

    const phoneCheck = await page.evaluate(async () => {
      const kit = await import("/mobile-ui-kit.js");
      const dlg = document.getElementById("mt-kit-demo");
      const dlgRect = dlg.getBoundingClientRect();
      const primaryBtn = dlg.querySelector(".mt-btn--primary");
      const searchInput = dlg.querySelector(".mt-input");
      const actionsCell = dlg.querySelector("tbody td.mt-sticky-actions");
      const iconBtns = [...actionsCell.querySelectorAll(".mt-icon-btn")].map((b) => b.getBoundingClientRect());
      return {
        tier: kit.getViewportTier(),
        tierEvents: window.__mtTierEvents,
        overflow: dlg.scrollWidth > dlg.clientWidth + 1,
        dlgW: Math.round(dlgRect.width),
        primaryHeight: Math.round(primaryBtn.getBoundingClientRect().height),
        inputFontSize: parseFloat(getComputedStyle(searchInput).fontSize),
        actionsW: Math.round(actionsCell.getBoundingClientRect().width),
        iconBtns: iconBtns.map((r) => ({ left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) })),
        allIconsInside: iconBtns.every((r) => r.left >= 0 && r.right <= dlgRect.width + 1 && r.width >= 36 && r.height >= 36),
      };
    });

    assert.equal(phoneCheck.tier, "phone");
    assert.ok(phoneCheck.tierEvents.includes("tablet") && phoneCheck.tierEvents.includes("phone"));
    assert.equal(phoneCheck.overflow, false, "Phone .mt-sheet must not overflow horizontally");
    assert.ok(phoneCheck.primaryHeight >= 44, `Phone primary button must be >= 44px tall, got ${phoneCheck.primaryHeight}px`);
    assert.equal(phoneCheck.inputFontSize, 16, "Phone input font-size must be 16px to prevent iOS Safari zoom");
    assert.ok(phoneCheck.actionsW >= 200, `Phone card actions cell must span card width (not 1%), got ${phoneCheck.actionsW}px`);
    assert.equal(
      phoneCheck.allIconsInside,
      true,
      `All phone action icon buttons must be visible and >= 36px: ${JSON.stringify(phoneCheck)}`,
    );

    if (process.env.MOBILE_UI_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.MOBILE_UI_SCREENSHOT_DIR, "mt-uikit-phone-390x844.png") });
    }

    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    await rm(dir, { recursive: true, force: true });
  }
});
