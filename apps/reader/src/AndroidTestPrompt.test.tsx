// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import {
  AndroidTestPrompt,
  androidTestPromptKey,
  androidTestPromptVisit,
  androidWebBrowser,
  finishAndroidTestPrompt,
  recordAndroidTestVisit,
} from "./AndroidTestPrompt.js";
import { renderToStaticMarkup } from "./testing/i18n.js";

const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile";

function memoryStorage(initial: Record<string, string> = {}): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

describe("Android test prompt", () => {
  it("is for Android browsers only, not the Android app or other platforms", () => {
    expect(androidWebBrowser(android, null)).toBe(true);
    expect(androidWebBrowser(android, "android")).toBe(false);
    expect(androidWebBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", null)).toBe(
      false,
    );
    expect(androidWebBrowser("Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0", null)).toBe(false);
  });

  it("first shows on a return visit and keeps showing until answered", () => {
    const store = memoryStorage();
    const shown = Array.from({ length: androidTestPromptVisit + 1 }, () =>
      recordAndroidTestVisit(store),
    );
    expect(shown).toEqual([
      ...Array.from({ length: androidTestPromptVisit - 1 }, () => false),
      true,
      true,
    ]);
    finishAndroidTestPrompt(store);
    expect(store.getItem(androidTestPromptKey)).toBe("done");
    expect(recordAndroidTestVisit(store)).toBe(false);
  });

  it("stays hidden when this browser cannot remember a dismissal", () => {
    expect(recordAndroidTestVisit(null)).toBe(false);
    const failing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(recordAndroidTestVisit(failing)).toBe(false);
    expect(() => finishAndroidTestPrompt(failing)).not.toThrow();
  });

  it("offers to join or not now", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <AndroidTestPrompt onJoin={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(host.querySelector("[role=status]")?.textContent).toContain(
      "Reader for Android is in testing on Google Play.",
    );
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Join the test",
      "Not now",
    ]);
  });
});
