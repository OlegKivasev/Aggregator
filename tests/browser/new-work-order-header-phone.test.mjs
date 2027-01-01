import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Новый заказ-наряд: Договор + Пробег в одной строке, Телефон для физлица и Механик + Телефон механика для юрлица", async () => {
  const directory = await mkdtemp(join(tmpdir(), "new-wo-header-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.TEST_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  const physId = "11111111-1111-4111-8111-111111111111";
  const legalId = "22222222-2222-4222-8222-222222222222";
  const contractId = "33333333-3333-4333-8333-333333333333";
  const orgId = "44444444-4444-4444-8444-444444444444";
  const whId = "55555555-5555-4555-8555-555555555555";
  const respId = "66666666-6666-4666-8666-666666666666";
  const workId = "77777777-7777-4777-8777-777777777777";
  const perfId = "88888888-8888-4888-8888-888888888888";
  let lastCreatePayload = null;

  try {
    const mockGet = {
      "/api/auth/session": { enabled: false, user: null },
      "/api/repairs": { repairs: [] },
      "/api/repairs/performers": { items: [{ id: perfId, name: "Петров Пётр Петрович" }] },
      "/api/suppliers/sessions": { sessions: [] },
      "/api/applicability/api-key": { configured: false },
      "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
      "/api/nomenclature/brands": { items: [] },
      "/api/nomenclature/categories": { items: [] },
    };

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();

      if (url.pathname.endsWith("/documents")) {
        const job = route.request().postDataJSON();
        if (job.operation === "lookup") {
          if (job.field === "partyId") {
            return route.fulfill({
              json: {
                items: [
                  { id: physId, name: "Lada Vesta | A123BC163", isLegal: false, phone: "+7 917 111-22-33" },
                  { id: legalId, name: "ООО Автопарк", isLegal: true, phone: "", mechanic: "Владимир", mechanicPhone: "89372171659" },
                ],
              },
            });
          }
          if (job.field === "contractId") {
            return route.fulfill({ json: { items: [{ id: contractId, name: "Основной договор" }] } });
          }
          if (job.field === "organizationId") {
            return route.fulfill({ json: { items: [{ id: orgId, name: "ИП КИВАСЁВ" }] } });
          }
          if (job.field === "warehouseId") {
            return route.fulfill({ json: { items: [{ id: whId, name: "Основной склад (ИП КИВАСЁВ)" }] } });
          }
          if (job.field === "responsibleId") {
            return route.fulfill({ json: { items: [{ id: respId, name: "Иванов И.И." }] } });
          }
          if (job.field === "serviceId") {
            return route.fulfill({ json: { items: [{ id: workId, name: "Адаптация генератора", article: "", price: 0 }] } });
          }
          return route.fulfill({ json: { items: [] } });
        }
        if (job.operation === "create") {
          lastCreatePayload = job;
          return route.fulfill({ json: { documentId: "99999999-9999-4999-8999-999999999999" } });
        }
        return route.fulfill({ json: {} });
      }
      if (mockGet[url.pathname]) return route.fulfill({ json: mockGet[url.pathname] });
      return route.fulfill({ json: {} });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.click('[data-dw-section-id="works"]');
    await page.locator("#dw-section-flyout").getByText("Заказ-наряды", { exact: true }).click();
    await page.locator("#repairs-function").getByRole("button", { name: /Создать/ }).click();

    const form = page.locator("#dw-order-host .dg-doc-form");
    await form.waitFor({ state: "visible" });

    // 1. Договор и Пробег, км находятся на одной строке (.dg-header-split-pair)
    const contractMileagePair = form.locator(".dg-doc-header-grid > .dg-header-split-pair").first();
    assert.match(await contractMileagePair.textContent(), /Договор.*Пробег, км/);

    // 2. По умолчанию (физлицо): видно поле «Телефон», поля «Механик» и «Телефон механика» скрыты
    const contactSlot = form.locator(".dg-header-contact-slot");
    assert.equal(await contactSlot.getByText("Телефон", { exact: true }).isVisible(), true);
    assert.equal(await contactSlot.getByText("Механик", { exact: true }).isVisible(), false);
    assert.equal(await contactSlot.getByText("Телефон механика", { exact: true }).isVisible(), false);

    // 3. Выбираем физлицо -> телефон предзаполняется, поля механика остаются скрыты
    const partyInput = form.locator(".dg-doc-header-grid .doc-picker input").first();
    await partyInput.click();
    await page.locator(".doc-choices").getByText("Lada Vesta | A123BC163").click();
    assert.equal(await contactSlot.locator('input[type="tel"]').first().inputValue(), "8 (917) 111-22-33");
    assert.equal(await contactSlot.getByText("Механик", { exact: true }).isVisible(), false);

    if (process.env.SAVE_NEW_WO_PHYS) {
      await page.screenshot({ path: process.env.SAVE_NEW_WO_PHYS });
    }

    // 4. Выбираем юрлицо -> появляется пара «Механик» + «Телефон механика», а одиночное «Телефон» скрыто
    await partyInput.click();
    await partyInput.fill("Автопарк");
    await page.locator(".doc-choices").getByText("ООО Автопарк").click();
    assert.equal(await contactSlot.getByText("Телефон", { exact: true }).isVisible(), false);
    assert.equal(await contactSlot.getByText("Механик", { exact: true }).isVisible(), true);
    assert.equal(await contactSlot.getByText("Телефон механика", { exact: true }).isVisible(), true);
    assert.equal(await contactSlot.locator('input[placeholder="Имя механика"]').inputValue(), "Владимир");
    assert.equal(await contactSlot.locator('.dg-header-split-pair input[type="tel"]').inputValue(), "8 (937) 217-16-59");

    if (process.env.SAVE_NEW_WO_LEGAL) {
      await page.screenshot({ path: process.env.SAVE_NEW_WO_LEGAL });
    }

    // 5. ПКМ в пустом месте таблицы товаров открывает меню с «Добавить товар», а на вкладке работ — «Добавить работу»
    await form.locator(".dg-doc-scroll").click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    assert.equal(await form.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").count(), 1);
    assert.match(await form.locator(".dg-ctx-menu:not([hidden])").textContent(), /Добавить товар/);
    await form.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").first().click();
    assert.equal(await form.locator(".dg-doc-scroll tbody tr.dg-row").count(), 1);

    // Возвращаем физлицо (в едином футере .repair-order-footer тумблер Наличными/Картой, по умолчанию Картой -> +5% на работы)
    assert.equal(await form.locator('.dg-checkbox-field input[type="checkbox"]').count(), 0, "Cash checkbox must be removed from new work order header");
    const payCashBtn = form.locator('.repair-order-footer .repair-order-payment [data-payment="cash"]');
    const payCardBtn = form.locator('.repair-order-footer .repair-order-payment [data-payment="card"]');
    // Для юрлица тумблер оплаты скрыт
    assert.equal(await payCashBtn.isVisible(), false, "Payment toggle must be hidden for legal entity");

    await partyInput.click();
    await partyInput.fill("Lada");
    await page.locator(".doc-choices").getByText("Lada Vesta | A123BC163").click();
    assert.equal(await payCashBtn.isVisible(), true);
    assert.equal(await payCardBtn.getAttribute("aria-pressed"), "true");
    assert.equal(await payCashBtn.getAttribute("aria-pressed"), "false");
    const payStyles = await payCardBtn.evaluate((btn) => {
      const s = getComputedStyle(btn);
      const other = btn.parentElement?.querySelector('[data-payment="cash"]');
      const os = other ? getComputedStyle(other) : null;
      return {
        activeBg: s.backgroundColor,
        activeColor: s.color,
        inactiveBg: os?.backgroundColor || "",
        inactiveBorder: os?.borderTopColor || "",
      };
    });
    assert.notEqual(payStyles.activeBg, "rgba(0, 0, 0, 0)", "Active payment toggle button must have solid brand background");
    assert.notEqual(payStyles.inactiveBg, "rgba(0, 0, 0, 0)", "Inactive payment toggle button must have solid canvas background");

    // 6. На вкладке «Работы»: выбор работы -> автопереход на Исполнитель (без «Не указан») -> Цена (+5% за карту) -> Кратность
    await form.locator(".dg-tab", { hasText: "Работы" }).click();
    await form.locator(".dg-doc-scroll").click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    assert.equal(await form.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").count(), 1);
    assert.match(await form.locator(".dg-ctx-menu:not([hidden])").textContent(), /Добавить работу/);
    await form.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").first().click();
    const workRow = form.locator(".dg-doc-scroll tbody tr.dg-row").first();
    await workRow.waitFor({ state: "visible" });

    // Выбираем работу -> фокус автоматически переходит в «Исполнитель» (без пустого варианта «Не указан»)
    await workRow.locator(".doc-choices").getByText("Адаптация генератора").click();
    const perfInput = workRow.locator('td[data-dg-edit-cell="performer"] input');
    await perfInput.waitFor({ state: "visible" });
    assert.equal(await workRow.locator('.order-performer-combo__option.is-default').count(), 0, "Work performer dropdown must not show «Не указан»");
    await workRow.locator('.order-performer-combo__option', { hasText: "Петров Пётр Петрович" }).click();

    // После выбора исполнителя фокус автоматически переходит в «Цена»
    const priceInput = workRow.locator('td[data-dg-edit-cell="price"] input');
    await priceInput.waitFor({ state: "visible" });
    await priceInput.fill("10000");
    // Сразу (до проведения!) сумма должна пересчитаться с наценкой +5% = 10 500,00
    assert.match((await workRow.locator('td[data-dg-edit-cell="sum"]').textContent() || "").replace(/\u00a0/g, " "), /10 500,00/);

    // Нажатие Enter на «Цене» фиксирует 10 500,00 и автоматически переводит фокус в «Кратность»
    await priceInput.press("Enter");
    const multInput = workRow.locator('td[data-dg-edit-cell="multiplier"] input');
    await multInput.waitFor({ state: "visible" });
    assert.match((await workRow.locator('td[data-dg-edit-cell="price"]').textContent() || "").replace(/\u00a0/g, " "), /10 500,00/);
    await multInput.fill("2");
    await multInput.press("Enter");
    assert.match((await workRow.locator('td[data-dg-edit-cell="sum"]').textContent() || "").replace(/\u00a0/g, " "), /21 000,00/);

    // Переключение тумблера на «Наличными» сразу снимает +5% (10 000 x 2 = 20 000), «Картой» — возвращает 21 000
    await payCashBtn.click();
    assert.equal(await payCashBtn.getAttribute("aria-pressed"), "true");
    const workRowCash = form.locator(".dg-doc-scroll tbody tr.dg-row").first();
    assert.match((await workRowCash.locator('td[data-dg-edit-cell="price"]').textContent() || "").replace(/\u00a0/g, " "), /10 000,00/);
    assert.match((await workRowCash.locator('td[data-dg-edit-cell="sum"]').textContent() || "").replace(/\u00a0/g, " "), /20 000,00/);
    await payCardBtn.click();
    assert.equal(await payCardBtn.getAttribute("aria-pressed"), "true");
    const workRowCard = form.locator(".dg-doc-scroll tbody tr.dg-row").first();
    assert.match((await workRowCard.locator('td[data-dg-edit-cell="price"]').textContent() || "").replace(/\u00a0/g, " "), /10 500,00/);
    assert.match((await workRowCard.locator('td[data-dg-edit-cell="sum"]').textContent() || "").replace(/\u00a0/g, " "), /21 000,00/);

    // Единый нижний леджер (.repair-order-footer): показывает разбивку «Работы» и крупное «Всего» как в открытом заказ-наряде
    const footerLedger = form.locator(".repair-order-footer .repair-order-footer__ledger");
    assert.equal(await footerLedger.isVisible(), true);
    const footerWorkSub = (await footerLedger.locator(".repair-order-subtotal-item", { hasText: "Работы" }).locator("dd").textContent() || "").replace(/\u00a0/g, " ");
    const footerGrand = (await footerLedger.locator(".repair-order-total-item dd").textContent() || "").replace(/\u00a0/g, " ");
    assert.match(footerWorkSub, /21 000,00/);
    assert.match(footerGrand, /21 000,00/);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
