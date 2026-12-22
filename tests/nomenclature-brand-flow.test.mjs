import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const PUBLIC_DIR = resolve(process.cwd(), "src/frontend");
const SCREENSHOT_DIR = process.env.BRAND_FLOW_SCREENSHOT_DIR || "";

const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ttf", "font/ttf"],
]);

function createMockServer() {
  const patches = [];
  let failNextPatch = false;

  const productsByBarcode = new Map([
    ["4600001", [{ id: "11111111-1111-4111-8111-111111111111", name: "Фильтр масляный W712", prices: { purchase: null, retail: null, retailCashless: null }, statistics: null }]],
    ["4600002", [{ id: "22222222-2222-4222-8222-222222222222", name: "Свеча зажигания BKR6E", prices: { purchase: null, retail: null, retailCashless: null }, statistics: null }]],
    ["4600003", [{ id: "33333333-3333-4333-8333-333333333333", name: "Щётка стеклоочистителя 600мм | BOSCH", prices: { purchase: null, retail: null, retailCashless: null }, statistics: null }]],
  ]);

  const cardsById = new Map([
    ["11111111-1111-4111-8111-111111111111", { id: "11111111-1111-4111-8111-111111111111", name: "Фильтр масляный W712", article: "W712", brandId: null, brand: "", categoryId: "", category: "" }],
    ["22222222-2222-4222-8222-222222222222", { id: "22222222-2222-4222-8222-222222222222", name: "Свеча зажигания BKR6E", article: "BKR6E", brandId: null, brand: "", categoryId: "", category: "" }],
    ["33333333-3333-4333-8333-333333333333", { id: "33333333-3333-4333-8333-333333333333", name: "Щётка стеклоочистителя 600мм | BOSCH", article: "3397008538", brandId: "brand-bosch", brand: "BOSCH", categoryId: "cat-wipers", category: "Щётки" }],
  ]);

  const categories = [
    { id: "cat-filters", name: "Фильтры" },
    { id: "cat-spark", name: "Свечи" },
    { id: "cat-wipers", name: "Щётки" },
  ];

  const categoryRules = [
    { id: "r1", triggers: "фильтр", categoryId: "cat-filters", categoryName: "Фильтры", active: true },
    { id: "r2", triggers: "свеча", categoryId: "cat-spark", categoryName: "Свечи", active: true },
  ];

  const brands = [
    { id: "brand-mann", name: "MANN-FILTER" },
    { id: "brand-bosch", name: "BOSCH" },
    { id: "brand-lynx", name: "LYNXauto" },
  ];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const { pathname } = url;

    const sendJson = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };

    if (pathname === "/api/auth/session" || pathname === "/api/auth/me") {
      return sendJson(200, { enabled: true, authenticated: true, user: { id: "u1", fio: "Тест", isAdmin: true, permissions: ["nomenclature"] } });
    }
    if (pathname === "/api/nomenclature/connection") {
      return sendJson(200, { configured: true, online: true });
    }
    if (pathname === "/api/nomenclature/categories") {
      return sendJson(200, { items: categories });
    }
    if (pathname === "/api/nomenclature/category-rules") {
      return sendJson(200, { rules: categoryRules });
    }
    if (pathname === "/api/nomenclature/brands") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const filtered = q ? brands.filter((b) => b.name.toLowerCase().includes(q)) : brands;
      return sendJson(200, { items: filtered });
    }
    if (pathname === "/api/nomenclature/lookups" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || "{}");
      const products = productsByBarcode.get(body.barcode) || [];
      return sendJson(200, {
        lookup: {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          barcode: body.barcode,
          status: products.length ? "found" : "not_found",
          products,
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
        },
      });
    }
    if (pathname.startsWith("/api/nomenclature/products/")) {
      const id = decodeURIComponent(pathname.slice("/api/nomenclature/products/".length));
      if (req.method === "GET") {
        const card = cardsById.get(id);
        return card ? sendJson(200, card) : sendJson(404, { message: "Товар не найден" });
      }
      if (req.method === "PATCH") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw || "{}");
        if (failNextPatch) {
          failNextPatch = false;
          return sendJson(500, { message: "Временная ошибка связи с 1С" });
        }
        patches.push({ id, body });
        const existing = cardsById.get(id);
        if (existing) {
          existing.name = body.name ?? existing.name;
          existing.brandId = body.brandId ?? null;
          existing.brand = brands.find((b) => b.id === body.brandId)?.name || "";
          existing.categoryId = body.categoryId ?? "";
          existing.category = categories.find((c) => c.id === body.categoryId)?.name || "";
        }
        return sendJson(200, { ok: true, id, ...body });
      }
    }
    if (pathname.startsWith("/api/")) {
      return sendJson(200, { ok: true, items: [] });
    }

    // Static files from src/frontend
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = resolve(PUBLIC_DIR, rel);
    if (!filePath.startsWith(`${PUBLIC_DIR}${sep}`) && filePath !== resolve(PUBLIC_DIR, "index.html")) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    try {
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": CONTENT_TYPES.get(extname(filePath)) || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  return {
    server,
    patches,
    setFailNextPatch: (v) => { failNextPatch = v; },
  };
}

test("Continuous mobile brand & category flow works on phone (390x844), tablet (960x600), and stays hidden on desktop", async () => {
  const mock = createMockServer();
  await new Promise((resolvePromise) => mock.server.listen(0, "127.0.0.1", resolvePromise));
  const { port } = mock.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch();
  try {
    // === 1. PHONE (390x844) with New Year theme ===
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await phoneCtx.newPage();

    // Stub getUserMedia so camera error gracefully falls back to allowManualOnCameraError while keeping continuous overlay alive
    await page.addInitScript(() => {
      window.localStorage.setItem("aggregator.siteTheme", "new-year");
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const err = new DOMException("No physical camera in test", "NotFoundError");
            throw err;
          },
        },
      });
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#nomenclature-function-tab");
    await page.click("#nomenclature-function-tab");
    await page.waitForSelector("#nomenclature-brand-flow:not([hidden])");

    // Verify theme color on phone button (New Year theme: --accent #165b49 -> rgb(22, 91, 73))
    const btnStyles = await page.evaluate(() => {
      document.documentElement.dataset.theme = "new-year";
      const btn = document.querySelector("#nomenclature-brand-flow");
      const cs = getComputedStyle(btn);
      return {
        borderColor: cs.borderColor,
        height: btn.getBoundingClientRect().height,
        visible: btn.getBoundingClientRect().width > 0,
      };
    });
    assert.equal(btnStyles.visible, true);
    assert.equal(btnStyles.borderColor, "rgb(22, 91, 73)", "Flow button must inherit New Year --mt-primary accent");
    assert.ok(btnStyles.height >= 40, "Flow button height must be >= 40px");

    // Open continuous brand flow
    await page.click("#nomenclature-brand-flow");
    await page.waitForSelector("#nomenclature-preview[open].is-continuous");
    await page.waitForSelector("#nbf-overlay");

    // Simulate scanning barcode 4600001
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("aggregator-brand-flow-scan", { detail: { barcode: "4600001" } }));
    });
    await page.waitForSelector("#nbf-sheet.is-open");
    await page.waitForSelector(".nbf-product-name");

    // Check product name + auto-matched category in searchable input
    const productName = await page.textContent(".nbf-product-name");
    assert.equal(productName, "Фильтр масляный W712");
    const selectedCategory = await page.$eval("#nbf-category-input", (el) => el.value);
    assert.equal(selectedCategory, "Фильтры", "Category input must be auto-filled by rule");

    // Verify typing/searching category works identically to brand
    await page.fill("#nbf-category-input", "свеч");
    await page.waitForSelector(".nbf-brand-option");
    assert.equal(await page.textContent(".nbf-brand-option"), "Свечи");
    // Restore to Фильтры via search & tap
    await page.fill("#nbf-category-input", "фильтр");
    await page.click(".nbf-brand-option");
    assert.equal(await page.$eval("#nbf-category-input", (el) => el.value), "Фильтры");

    // Check layout geometry on 390x844 (zero horizontal overflow, buttons >= 40px, inside viewport)
    const phoneGeometry = await page.evaluate(() => {
      const sheet = document.querySelector("#nbf-sheet");
      const body = document.querySelector("#nbf-sheet-body");
      const footerBtns = [...document.querySelectorAll("#nbf-sheet-footer button")].map((b) => b.getBoundingClientRect());
      const rect = sheet.getBoundingClientRect();
      return {
        sheetScrollWidth: sheet.scrollWidth,
        sheetClientWidth: sheet.clientWidth,
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        rectLeft: rect.left,
        rectRight: rect.right,
        viewportWidth: window.innerWidth,
        minFooterBtnHeight: Math.min(...footerBtns.map((r) => r.height)),
      };
    });
    assert.ok(phoneGeometry.sheetScrollWidth <= phoneGeometry.sheetClientWidth + 1, "No horizontal overflow in phone sheet");
    assert.ok(phoneGeometry.bodyScrollWidth <= phoneGeometry.bodyClientWidth + 1, "No horizontal overflow in phone sheet body");
    assert.ok(phoneGeometry.rectLeft >= 0 && phoneGeometry.rectRight <= phoneGeometry.viewportWidth + 1, "Sheet fits viewport");
    assert.ok(phoneGeometry.minFooterBtnHeight >= 40, "Footer buttons must be >= 40px tall");

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, "phone-brand-flow-sheet.png") });
    }

    // Search brand "MANN" and tap MANN-FILTER -> auto-save & close sheet!
    await page.fill("#nbf-brand-input", "MANN");
    await page.waitForSelector(".nbf-brand-option");
    await page.click(".nbf-brand-option");

    // Sheet closes automatically, camera resumes, counter updates to Готово: 1
    await page.waitForSelector("#nbf-sheet", { state: "hidden" });
    await page.waitForFunction(() => document.querySelector("#nbf-counter")?.textContent?.includes("Готово: 1"));
    assert.equal(mock.patches.length, 1);
    assert.equal(mock.patches[0].body.brandId, "brand-mann");
    assert.equal(mock.patches[0].body.categoryId, "cat-filters");
    assert.equal(mock.patches[0].body.name, "Фильтр масляный W712 | MANN-FILTER");

    // Anti-duplicate cooldown: scanning 4600001 immediately must NOT reopen sheet
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("aggregator-brand-flow-scan", { detail: { barcode: "4600001" } }));
    });
    await page.waitForTimeout(150);
    const sheetStillHidden = await page.$eval("#nbf-sheet", (el) => el.hidden);
    assert.equal(sheetStillHidden, true, "Duplicate barcode within cooldown must be ignored");

    // Undo button restores previous snapshot
    await page.click("#nbf-toast-undo");
    await page.waitForFunction(() => document.querySelector("#nbf-counter")?.textContent?.includes("Готово: 0"));
    assert.equal(mock.patches.length, 2);
    assert.equal(mock.patches[1].body.brandId, null);
    assert.equal(mock.patches[1].body.name, "Фильтр масляный W712");

    // Stamp mode: pin MANN-FILTER (from recent chips!) + enable
    await page.click("#nbf-stamp-btn");
    await page.waitForSelector("#nbf-sheet.is-open");
    await page.click("#nbf-sheet-body .mt-chip");
    await page.click("#nbf-sheet-footer .mt-btn--primary");
    await page.waitForSelector("#nbf-sheet", { state: "hidden" });
    const stampText = await page.textContent("#nbf-stamp-btn");
    assert.ok(stampText.includes("MANN-FILTER"), "Stamp pill should show pinned brand");

    // Scan 4600002 (empty brand) -> saves directly without opening sheet!
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("aggregator-brand-flow-scan", { detail: { barcode: "4600002" } }));
    });
    await page.waitForFunction(() => document.querySelector("#nbf-counter")?.textContent?.includes("Готово: 1"));
    assert.equal(mock.patches.length, 3);
    assert.equal(mock.patches[2].body.brandId, "brand-mann");
    assert.equal(mock.patches[2].body.categoryId, "cat-spark", "Auto-category still applied in Stamp mode");

    // Scan 4600003 (already has BOSCH) -> Stamp must NOT overwrite silently, must open warning sheet!
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("aggregator-brand-flow-scan", { detail: { barcode: "4600003" } }));
    });
    await page.waitForSelector("#nbf-sheet.is-open .nbf-warning");
    const warnText = await page.textContent(".nbf-warning");
    assert.ok(warnText.includes("BOSCH"), "Warning must mention existing brand");

    // Test background save error + retry
    mock.setFailNextPatch(true);
    await page.click("#nbf-sheet-footer .mt-btn--primary");
    await page.waitForSelector("#nbf-errors-btn:not([hidden])");
    await page.click("#nbf-errors-btn");
    await page.waitForSelector(".nbf-error-row");
    await page.click("#nbf-sheet-footer .mt-btn--primary"); // Повторить все
    await page.waitForSelector("#nbf-errors-btn", { state: "hidden" });

    await phoneCtx.close();

    // === 2. TABLET (960x600) with New Year theme ===
    const tabletCtx = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true });
    const tPage = await tabletCtx.newPage();
    await tPage.addInitScript(() => {
      window.localStorage.setItem("aggregator.siteTheme", "new-year");
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: async () => { throw new DOMException("No camera", "NotFoundError"); } },
      });
    });
    await tPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await tPage.waitForSelector("#nomenclature-function-tab");
    await tPage.click("#nomenclature-function-tab");
    await tPage.click("#nomenclature-brand-flow");
    await tPage.waitForSelector("#nbf-overlay");
    await tPage.evaluate(() => {
      document.documentElement.dataset.theme = "new-year";
      document.dispatchEvent(new CustomEvent("aggregator-brand-flow-scan", { detail: { barcode: "4600001" } }));
    });
    await tPage.waitForSelector("#nbf-sheet.is-open");
    await tPage.waitForTimeout(260);

    const tabletGeom = await tPage.evaluate(() => {
      const sheet = document.querySelector("#nbf-sheet");
      const footer = document.querySelector("#nbf-sheet-footer");
      const rect = sheet.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      return {
        width: rect.width,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        footerBottom: footerRect.bottom,
        scrollWidth: sheet.scrollWidth,
        clientWidth: sheet.clientWidth,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };
    });
    assert.ok(tabletGeom.width <= 645, "Tablet sheet should be centered and <= 640px");
    assert.ok(tabletGeom.left >= 0 && tabletGeom.right <= tabletGeom.viewportWidth + 1);
    assert.ok(tabletGeom.footerBottom <= tabletGeom.viewportHeight + 1, "Tablet sheet footer must be fully inside viewport");
    assert.ok(tabletGeom.scrollWidth <= tabletGeom.clientWidth + 1);

    if (SCREENSHOT_DIR) {
      await tPage.screenshot({ path: resolve(SCREENSHOT_DIR, "tablet-brand-flow-sheet.png") });
    }
    await tabletCtx.close();

    // === 3. DESKTOP (1440x900) — flow button must stay hidden ===
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const dPage = await desktopCtx.newPage();
    await dPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await dPage.waitForFunction(() => document.documentElement.classList.contains("desktop-workspace"));
    const desktopHidden = await dPage.evaluate(() => {
      const btn = document.querySelector("#nomenclature-brand-flow");
      return getComputedStyle(btn).display === "none";
    });
    assert.equal(desktopHidden, true, "Mobile flow button must be hidden on desktop workspace");

    // === 4. Vertical (90° and 270°) 1D EAN-13 barcode decoding on rectangular canvas ===
    const verticalDecode = await dPage.evaluate(async () => {
      await new Promise((resolveScript, rejectScript) => {
        const s = document.createElement("script");
        s.src = "/vendor/zxing-browser.min.js?v=0.2.1";
        s.onload = () => resolveScript();
        s.onerror = () => rejectScript(new Error("ZXing load failed"));
        document.head.append(s);
      });
      const { decodeCanvasWithRotation, decodeCanvasWithFilters } = await import("/barcode-scanner.js?v=flow-scan-3");
      const reader = new window.ZXingBrowser.BrowserMultiFormatReader(new Map([[3, true]]));

      // EAN-13 bit pattern for "4607001770015" (valid checksum)
      const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
      const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
      const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
      const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
      const code = "4607001770015";
      const parity = PARITY[Number(code[0])];
      let bits = "101";
      for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? L : G)[Number(code[i])];
      bits += "01010";
      for (let i = 7; i <= 12; i++) bits += R[Number(code[i])];
      bits += "101";

      const makeBarcodeCanvas = (angleDeg, { bg = "#fff", fg = "#000", blur = "", glare = false } = {}) => {
        const horiz = document.createElement("canvas");
        const moduleW = 3;
        const quiet = 24;
        horiz.width = bits.length * moduleW + quiet * 2;
        horiz.height = 120;
        const hctx = horiz.getContext("2d");
        hctx.fillStyle = bg;
        hctx.fillRect(0, 0, horiz.width, horiz.height);
        hctx.fillStyle = fg;
        for (let i = 0; i < bits.length; i++) {
          if (bits[i] === "1") hctx.fillRect(quiet + i * moduleW, 12, moduleW, 96);
        }

        // Place onto a rectangular 520x380 frame rotated by angleDeg
        const frame = document.createElement("canvas");
        frame.width = 520;
        frame.height = 380;
        const fctx = frame.getContext("2d");
        fctx.fillStyle = bg;
        fctx.fillRect(0, 0, frame.width, frame.height);
        fctx.save();
        if (blur) fctx.filter = blur;
        fctx.translate(frame.width / 2, frame.height / 2);
        fctx.rotate((angleDeg * Math.PI) / 180);
        fctx.drawImage(horiz, -horiz.width / 2, -horiz.height / 2);
        fctx.restore();

        if (glare) {
          // Strong uneven lighting: dark shadow on left, bright glare on right
          const grad = fctx.createLinearGradient(0, 0, frame.width, 0);
          grad.addColorStop(0, "rgba(0,0,0,0.68)");
          grad.addColorStop(0.5, "rgba(0,0,0,0.05)");
          grad.addColorStop(1, "rgba(255,255,255,0.55)");
          fctx.fillStyle = grad;
          fctx.fillRect(0, 0, frame.width, frame.height);
        }
        return frame;
      };

      const rotCanvas = document.createElement("canvas");
      const rotCtx = rotCanvas.getContext("2d", { willReadFrequently: true });
      const filterCanvas = document.createElement("canvas");
      const filterCtx = filterCanvas.getContext("2d", { willReadFrequently: true });
      const decode = reader.decodeFromCanvas.bind(reader);
      const filterOpts = { rotatedCanvas: rotCanvas, rotatedDrawing: rotCtx, filterCanvas, filterDrawing: filterCtx };

      return {
        deg0: decodeCanvasWithRotation(makeBarcodeCanvas(0), decode, rotCanvas, rotCtx).getText(),
        deg90: decodeCanvasWithRotation(makeBarcodeCanvas(90), decode, rotCanvas, rotCtx).getText(),
        deg270: decodeCanvasWithRotation(makeBarcodeCanvas(270), decode, rotCanvas, rotCtx).getText(),
        lowContrastBlurry: decodeCanvasWithFilters(
          makeBarcodeCanvas(0, { bg: "#c8c8c8", fg: "#9a9a9a", blur: "blur(0.7px)" }),
          decode,
          { ...filterOpts, filterMode: "contrast" },
        ).getText(),
        glareVertical: decodeCanvasWithFilters(
          makeBarcodeCanvas(90, { glare: true }),
          decode,
          { ...filterOpts, filterMode: "adaptive" },
        ).getText(),
      };
    });
    assert.equal(verticalDecode.deg0, "4607001770015", "Horizontal EAN-13 must decode");
    assert.equal(verticalDecode.deg90, "4607001770015", "Vertical 90° EAN-13 must decode on rectangular frame");
    assert.equal(verticalDecode.deg270, "4607001770015", "Vertical 270° EAN-13 must decode on rectangular frame");
    assert.equal(verticalDecode.lowContrastBlurry, "4607001770015", "Low-contrast + blurry EAN-13 must decode via contrast/sharpen filter");
    assert.equal(verticalDecode.glareVertical, "4607001770015", "Uneven glare + shadow vertical EAN-13 must decode via adaptive threshold filter");

    await desktopCtx.close();
  } finally {
    await browser.close();
    mock.server.close();
  }
});
