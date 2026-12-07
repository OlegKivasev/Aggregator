import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeHidScannerKey, normalizeScannedBarcode } from "../src/frontend/hid-barcode-scanner.js";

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
