import { afterEach, expect, it, vi } from "vitest";

import { ensureHostMessage, ensureOffscreenDocument } from "./offscreen-document.js";
import { fakeChrome } from "./testing/fake-chrome.js";

vi.mock("./background-i18n.js", () => ({ backgroundLocaleReady: Promise.resolve() }));
vi.mock("./page-status-worker.js", () => ({ pageStatusConnect: vi.fn() }));
vi.mock("./offscreen-document.js", { spy: true });

afterEach(() => vi.unstubAllGlobals());

it("handles only extension-page host requests and ignores toolbar clicks without a tab ID", async () => {
  const fake = fakeChrome();
  const event = { addListener: vi.fn() };
  const clicked = vi.fn<(listener: (tab: { id?: number; windowId: number }) => void) => void>();
  const root = "chrome-extension://reader/";
  Object.assign(fake.chrome.runtime, {
    id: "reader",
    getURL: (path: string) => root + path,
    onInstalled: event,
  });
  Object.assign(fake.chrome.tabs, { onRemoved: event });
  Object.assign(fake.chrome.action, { onClicked: { addListener: clicked } });
  const open = vi.fn(() => Promise.resolve());
  Object.assign(fake.chrome, {
    commands: { onCommand: event },
    contextMenus: { onClicked: event, removeAll: vi.fn(), create: vi.fn() },
    sidePanel: { open },
  });
  vi.stubGlobal("chrome", fake.chrome);
  vi.mocked(ensureOffscreenDocument).mockResolvedValue(undefined);
  await import("./background.js");

  const click = clicked.mock.calls[0]?.[0];
  if (!click) {
    throw new Error("Toolbar listener missing");
  }
  click({ windowId: 1 });
  expect(open).not.toHaveBeenCalled();
  expect(fake.session.size).toBe(0);
  expect(fake.chrome.runtime.sendMessage).not.toHaveBeenCalled();
  click({ windowId: 1, id: 0 });
  expect(open).toHaveBeenCalledWith({ windowId: 1 });
  expect(fake.session.get("intent:0")).toBe("capture");

  const sender = { id: "reader", url: root + "capture.html" };
  const message = { type: ensureHostMessage };
  const reply = vi.fn();
  for (const malformed of [null, [], {}, ensureHostMessage, { type: 43 }]) {
    fake.emit("message", malformed, sender, reply);
  }
  fake.emit("message", message, { ...sender, url: "https://example.org/" }, reply);
  fake.emit("message", message, { ...sender, id: "other" }, reply);
  expect(ensureOffscreenDocument).not.toHaveBeenCalled();
  expect(reply).not.toHaveBeenCalled();
  fake.emit("message", message, sender, reply);
  await Promise.resolve();
  expect(ensureOffscreenDocument).toHaveBeenCalledOnce();
  expect(reply).toHaveBeenCalledWith({ ok: true });
});
