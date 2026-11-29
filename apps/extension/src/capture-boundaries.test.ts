// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { isExtensionMessage } from "./messages.js";
import { capturePage, pagePdfBytes } from "./page-capture.js";
import { CaptureWriter } from "./save-capture.js";
import { capture, draft, fixture } from "./testing/save-capture-fixture.js";

afterEach(() => vi.unstubAllGlobals());

it("accepts only the panel's message types and complete invocation payloads", () => {
  const type = "mdbase-reader/invoke";
  for (const value of [null, [], "invoke", {}, { type: "mdbase-reader/unknown" }, { type }]) {
    expect(isExtensionMessage(value)).toBe(false);
  }
  for (const tabId of [undefined, null, "3", -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(isExtensionMessage({ type, tabId, intent: "capture" })).toBe(false);
  }
  for (const intent of [undefined, {}, "delete"]) {
    expect(isExtensionMessage({ type, tabId: 0, intent })).toBe(false);
  }
  for (const intent of ["capture", "highlight", "note"]) {
    expect(isExtensionMessage({ type, tabId: 0, intent })).toBe(true);
  }
  for (const name of ["selection", "posts-changed"]) {
    expect(isExtensionMessage({ type: `mdbase-reader/${name}` })).toBe(true);
  }
});

it.each(["chrome://settings", "file:///paper.pdf", "about:blank", "javascript:void(0)"])(
  "rejects %s before reading page content",
  (href) => {
    vi.stubGlobal("document", { location: { href } });
    expect(() => capturePage()).toThrow("reader/https-only");
  },
);

it("preserves seeded PDF bytes at the message limit and refuses one extra byte", async () => {
  let seed = 403;
  const bytes = Uint8Array.from({ length: 257 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(bytes)));
  expect(await pagePdfBytes(capture.canonicalUrl, bytes.length)).toEqual({
    base64: btoa(String.fromCharCode(...bytes)),
  });
  expect(await pagePdfBytes(capture.canonicalUrl, bytes.length - 1)).toEqual({
    error: "too-large",
  });
});

it("reuses the committed clip while the previous panel still awaits acknowledgement", async () => {
  const f = fixture();
  const commit = f.commit.getMockImplementation();
  if (!commit) {
    throw new Error("Missing fixture commit");
  }
  let markCommitted!: () => void;
  const committed = new Promise<void>((resolve) => {
    markCommitted = resolve;
  });
  let loseResponse!: (reason: Error) => void;
  const response = new Promise<void>((_, reject) => {
    loseResponse = reject;
  });
  f.commit.mockImplementationOnce(async (plan) => {
    const source = await commit(plan);
    markCommitted();
    await response;
    return source;
  });
  const first = expect(f.save({ highlight: false })).rejects.toThrow("offline");
  await committed;
  try {
    const reopened = new CaptureWriter(f.storage);
    const result = await reopened.save({
      collection: f.collection,
      capture,
      draft: { ...draft, highlight: false },
      known: null,
      lookedUp: true,
      onSource: f.onSource,
      onProgress: vi.fn(),
    });
    expect(result.existing).toBe(true);
    expect(f.commit).toHaveBeenCalledOnce();
    expect(
      await f.storage.get(`capture-import:${f.collection.collectionId}:${capture.canonicalUrl}`),
    ).toBeNull();
  } finally {
    loseResponse(new Error("offline"));
    await first;
  }
});
