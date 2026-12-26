import assert from "node:assert/strict";
import { test } from "node:test";
import { attachPcSelectAllShortcut, isPcSelectAllShortcut } from "../src/frontend/onec-ui-kit.js";

test("isPcSelectAllShortcut matches Ctrl+A, Cmd+A, and Russian layout Ctrl+Ф while rejecting Alt/Shift combos", () => {
  assert.equal(isPcSelectAllShortcut({ ctrlKey: true, code: "KeyA", key: "a" }), true);
  assert.equal(isPcSelectAllShortcut({ metaKey: true, code: "KeyA", key: "a" }), true);
  assert.equal(isPcSelectAllShortcut({ ctrlKey: true, code: "KeyA", key: "ф" }), true);
  assert.equal(isPcSelectAllShortcut({ ctrlKey: true, code: "", key: "Ф" }), true);
  assert.equal(isPcSelectAllShortcut({ ctrlKey: true, shiftKey: true, code: "KeyA", key: "A" }), false);
  assert.equal(isPcSelectAllShortcut({ ctrlKey: true, altKey: true, code: "KeyA", key: "a" }), false);
  assert.equal(isPcSelectAllShortcut({ ctrlKey: false, code: "KeyA", key: "a" }), false);
});

test("attachPcSelectAllShortcut selects all rows on Ctrl+A/Ctrl+Ф, clears text selection, and ignores text inputs", () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevElement = globalThis.Element;

  class FakeElement {
    constructor(isEditable = false) {
      this.isEditable = isEditable;
    }
    closest(selector) {
      if (this.isEditable && selector.includes("input")) return this;
      return null;
    }
  }

  const listeners = new Map();
  let clearedRanges = 0;
  globalThis.Element = FakeElement;
  globalThis.window = {
    getSelection: () => ({ removeAllRanges: () => { clearedRanges += 1; } }),
  };
  globalThis.document = {
    documentElement: { classList: { contains: (cls) => cls === "desktop-workspace" } },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };

  let active = true;
  let selectAllCalls = 0;
  const shortcut = attachPcSelectAllShortcut({
    isActive: () => active,
    onSelectAll: () => {
      selectAllCalls += 1;
      return true;
    },
  });

  const fire = (overrides) => {
    let prevented = false;
    const ev = {
      defaultPrevented: false,
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      code: "KeyA",
      key: "a",
      target: new FakeElement(false),
      preventDefault() { prevented = true; },
      ...overrides,
    };
    listeners.get("keydown")?.(ev);
    return prevented;
  };

  try {
    // 1. Ctrl+A outside inputs -> prevents default, clears browser selection, calls onSelectAll
    assert.equal(fire({ key: "a" }), true);
    assert.equal(selectAllCalls, 1);
    assert.equal(clearedRanges, 1);

    // 2. Russian layout Ctrl+Ф -> also selects all rows
    assert.equal(fire({ key: "ф" }), true);
    assert.equal(selectAllCalls, 2);
    assert.equal(clearedRanges, 2);

    // 3. Inside an input -> leaves native browser Ctrl+A intact
    assert.equal(fire({ target: new FakeElement(true) }), false);
    assert.equal(selectAllCalls, 2);

    // 4. When inactive -> does nothing
    active = false;
    assert.equal(fire({}), false);
    assert.equal(selectAllCalls, 2);
  } finally {
    shortcut.destroy();
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.Element = prevElement;
  }
});
