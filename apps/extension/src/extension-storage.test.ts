import { afterEach, describe, expect, it, vi } from "vitest";

import { chromeStorageMirror } from "./chrome-storage.js";
import { emptyDraft, loadDraft, saveDraft, sessionCheckpoints } from "./drafts.js";
import { pageStatusEnabled } from "./page-status.js";
import { fakeChrome } from "./testing/fake-chrome.js";

afterEach(() => vi.unstubAllGlobals());

describe("Connect storage shared across extension contexts", () => {
  it("answers synchronously and writes through to chrome.storage.local", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    const storage = await chromeStorageMirror(fake.chrome.storage.local);
    storage.setItem("mdbase-connect:grant", "signed");
    expect(storage.getItem("mdbase-connect:grant")).toBe("signed");
    expect(fake.local.get("connect:mdbase-connect:grant")).toBe("signed");
    storage.removeItem("mdbase-connect:grant");
    expect(fake.local.has("connect:mdbase-connect:grant")).toBe(false);
  });

  it("follows grants written by another context", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    const storage = await chromeStorageMirror(fake.chrome.storage.local);
    await fake.chrome.storage.local.set({ "connect:mdbase-connect:grant": "from-panel" });
    expect(storage.getItem("mdbase-connect:grant")).toBe("from-panel");
  });
});

describe("session drafts", () => {
  it("restores unsaved text for the same tab and page, ignoring tracking parameters", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    const selection = { exact: "a passage" };
    await saveDraft(4, "https://example.com/story?utm_source=x", {
      draft: { ...emptyDraft, comment: "My note" },
      selection,
    });
    await expect(loadDraft(4, "https://www.example.com/story")).resolves.toMatchObject({
      draft: { comment: "My note", color: "yellow" },
      selection,
    });
    await expect(loadDraft(5, "https://example.com/story")).resolves.toBeNull();
  });

  it("keeps only the winning panel's record draft for this browser session", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    let last = Promise.resolve();
    const request = vi.fn((_name: string, work: () => Promise<void>) => {
      const next = last.then(work);
      last = next.catch(() => undefined);
      return next;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    const first = { revision: "first", value: "old text" };
    const second = { revision: "second", value: "new text" };
    await sessionCheckpoints.replace("note", null, first);
    const [edit, staleClear] = await Promise.allSettled([
      sessionCheckpoints.replace("note", first.revision, second),
      sessionCheckpoints.replace("note", first.revision, null),
    ]);
    expect(edit.status).toBe("fulfilled");
    expect(staleClear.status).toBe("rejected");
    expect(await sessionCheckpoints.read("note")).toEqual(second);
    expect(request.mock.calls.map(([name]) => name)).toEqual(
      Array(3).fill("record-checkpoint:note"),
    );
    expect(fake.local.size).toBe(0);
    fake.session.clear();
    expect(await sessionCheckpoints.read("note")).toBeNull();
  });

  it("does not keep empty drafts", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    await saveDraft(4, "https://example.com/a", {
      draft: { ...emptyDraft, comment: "x" },
      selection: null,
    });
    await saveDraft(4, "https://example.com/a", { draft: emptyDraft, selection: null });
    expect(fake.session.size).toBe(0);
  });
});

describe("site access", () => {
  it("follows Chrome's site access for HTTPS pages, which the reader can limit", async () => {
    const fake = fakeChrome();
    vi.stubGlobal("chrome", fake.chrome);
    const contains = vi.mocked(fake.chrome.permissions.contains as () => Promise<boolean>);
    contains.mockResolvedValue(true);
    await expect(pageStatusEnabled()).resolves.toBe(true);
    expect(contains).toHaveBeenCalledWith({ origins: ["https://*/*"] });
    contains.mockResolvedValue(false);
    await expect(pageStatusEnabled()).resolves.toBe(false);
  });
});
