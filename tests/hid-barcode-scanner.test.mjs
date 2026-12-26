import assert from "node:assert/strict";
import { test } from "node:test";
import { createHidBarcodeScanner, decodeHidScannerKey, normalizeScannedBarcode } from "../src/frontend/hid-barcode-scanner.js";

test("decodeHidScannerKey decodes physical digits, numpad, letters, and punctuation regardless of Russian layout", () => {
  assert.equal(decodeHidScannerKey({ key: "4", code: "Digit4", shiftKey: false }), "4");
  assert.equal(decodeHidScannerKey({ key: "9", code: "Numpad9", shiftKey: false }), "9");
  // Russian keyboard layout active while scanner sends physical US scan codes
  assert.equal(decodeHidScannerKey({ key: "ф", code: "KeyA", shiftKey: false }), "a");
  assert.equal(decodeHidScannerKey({ key: "Ф", code: "KeyA", shiftKey: true }), "A");
  assert.equal(decodeHidScannerKey({ key: "и", code: "KeyB", shiftKey: false }), "b");
  assert.equal(decodeHidScannerKey({ key: "-", code: "Minus", shiftKey: false }), "-");
  assert.equal(decodeHidScannerKey({ key: "_", code: "Minus", shiftKey: true }), "_");
  assert.equal(decodeHidScannerKey({ key: "№", code: "Digit3", shiftKey: true }), "#");
  assert.equal(decodeHidScannerKey({ key: ".", code: "Slash", shiftKey: false }), "/");
});

test("decodeHidScannerKey falls back to RU_TO_EN mapping when event.code is missing", () => {
  assert.equal(decodeHidScannerKey({ key: "Ф", code: "", shiftKey: true }), "A");
  assert.equal(decodeHidScannerKey({ key: "и", code: "", shiftKey: false }), "b");
  assert.equal(decodeHidScannerKey({ key: "№", code: "", shiftKey: true }), "#");
  assert.equal(decodeHidScannerKey({ key: "5", code: "", shiftKey: false }), "5");
});

test("decodeHidScannerKey ignores modifiers, shortcuts, and non-character keys", () => {
  assert.equal(decodeHidScannerKey({ key: "Shift", code: "ShiftLeft", shiftKey: true }), null);
  assert.equal(decodeHidScannerKey({ key: "a", code: "KeyA", ctrlKey: true }), null);
  assert.equal(decodeHidScannerKey({ key: "a", code: "KeyA", altKey: true }), null);
  assert.equal(decodeHidScannerKey({ key: "a", code: "KeyA", metaKey: true }), null);
  assert.equal(decodeHidScannerKey({ key: "a", code: "KeyA", isComposing: true }), null);
  assert.equal(decodeHidScannerKey({ key: "ArrowDown", code: "ArrowDown" }), null);
  assert.equal(decodeHidScannerKey({ key: "Escape", code: "Escape" }), null);
});

test("normalizeScannedBarcode strips control characters, trims whitespace, and caps length", () => {
  assert.equal(normalizeScannedBarcode("  2000043626425\r\n "), "2000043626425");
  assert.equal(normalizeScannedBarcode("\u0002ABC-123\u0003"), "ABC-123");
  assert.equal(normalizeScannedBarcode("   "), "");
  assert.equal(normalizeScannedBarcode("1".repeat(250)).length, 200);
});

test("createHidBarcodeScanner intercepts F7 prefix both outside inputs and inside an editable form input", () => {
  const prevDocument = globalThis.document;
  const prevElement = globalThis.Element;
  class FakeElement {
    constructor(tagName, value = "") {
      this.tagName = tagName;
      this.value = value;
      this.readOnly = false;
      this.disabled = false;
      this.isContentEditable = false;
    }
    getAttribute() { return "text"; }
  }
  const listeners = new Map();
  const bodyEl = new FakeElement("BODY");
  const headerInput = new FakeElement("INPUT", "Иванов");
  globalThis.Element = FakeElement;
  globalThis.document = {
    activeElement: bodyEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };

  let clock = 1000;
  const scanned = [];
  const scanner = createHidBarcodeScanner({
    isActive: () => true,
    onScan: (code) => scanned.push(code),
    now: () => clock,
  });

  const fire = (key, code, target) => {
    let defaultPrevented = false;
    let stopped = false;
    const ev = {
      key,
      code,
      target,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      preventDefault() { defaultPrevented = true; },
      stopImmediatePropagation() { stopped = true; },
    };
    listeners.get("keydown")(ev);
    return { defaultPrevented, stopped };
  };

  try {
    // 1. F7 + barcode + Enter outside inputs
    assert.equal(fire("F7", "F7", bodyEl).defaultPrevented, true);
    for (const d of "2000043626425") {
      clock += 8;
      fire(d, `Digit${d}`, bodyEl);
    }
    clock += 10;
    assert.equal(fire("Enter", "Enter", bodyEl).defaultPrevented, true);
    assert.deepEqual(scanned, ["2000043626425"]);

    // 2. F7 + barcode + Enter while focused inside an editable header input (e.g. Customer field)
    clock += 500;
    globalThis.document.activeElement = headerInput;
    assert.equal(fire("F7", "F7", headerInput).defaultPrevented, true);
    for (const d of "4607001234567") {
      clock += 8;
      assert.equal(fire(d, `Digit${d}`, headerInput).defaultPrevented, true);
    }
    clock += 10;
    assert.equal(fire("Enter", "Enter", headerInput).defaultPrevented, true);
    assert.deepEqual(scanned, ["2000043626425", "4607001234567"]);
    assert.equal(headerInput.value, "Иванов");

    // 3. Normal typing in the editable input after F7 window expires is NOT prevented
    clock += 500;
    assert.equal(fire("a", "KeyA", headerInput).defaultPrevented, false);
  } finally {
    scanner.destroy();
    globalThis.document = prevDocument;
    globalThis.Element = prevElement;
  }
});
