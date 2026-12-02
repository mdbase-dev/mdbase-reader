// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";

import {
  annotationDraftSnapshot,
  loadAnnotationDraft,
  saveAnnotationDraft,
} from "./annotation-drafts.js";
import { draftStorage, editorFixture } from "./editor.fixtures.js";
import { LocalDraftCheckpoint, flushLocalDraftCheckpoints } from "./local-draft-checkpoint.js";
import { SourceDraftSession } from "./source-draft-session.js";
import { trackUnstoredSourceChanges } from "./unsaved-source-drafts.js";

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  flushLocalDraftCheckpoints();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) {
    await close();
  }
});

it("flushes on hide/pagehide and never replays a cancelled checkpoint", () => {
  vi.useFakeTimers();
  const write = vi.fn();
  const checkpoint = new LocalDraftCheckpoint(write);
  checkpoint.schedule();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(write).toHaveBeenCalledOnce();
  checkpoint.schedule();
  window.dispatchEvent(new Event("pagehide"));
  expect(write).toHaveBeenCalledTimes(2);
  checkpoint.schedule();
  checkpoint.cancel();
  vi.advanceTimersByTime(4000);
  expect(write).toHaveBeenCalledTimes(2);
});

it("guards unloading a note until the SDK checkpoint commits", async () => {
  const { app, source, close } = await editorFixture();
  cleanup.push(close);
  const session = new SourceDraftSession(app.mdbase, source, draftStorage(), vi.fn());
  cleanup.push(() => trackUnstoredSourceChanges(session, false));
  await session.save();
  session.edit("Pending text");
  const pending = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(pending);
  expect(pending.defaultPrevented).toBe(true);
  window.dispatchEvent(new Event("pagehide"));
  await vi.waitFor(() => expect(session.getSnapshot().locallySaved).toBe(true));
  const stored = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(stored);
  expect(stored.defaultPrevented).toBe(false);
});

it("still warns on unload if the SDK checkpoint cannot be written", async () => {
  const { app, source, close } = await editorFixture();
  cleanup.push(close);
  const session = new SourceDraftSession(app.mdbase, source, draftStorage(), vi.fn());
  cleanup.push(() => trackUnstoredSourceChanges(session, false));
  await session.save();
  vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  session.edit("Keep this window open");
  window.dispatchEvent(new Event("pagehide"));
  await vi.waitFor(() => expect(session.getSnapshot().localProblem).toBeTruthy());
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(session.getSnapshot().locallySaved).toBe(false);
});

it("starts annotation checkpoints on unload but guards until IndexedDB commits", async () => {
  const key = "lifecycle-annotation";
  await loadAnnotationDraft(key);
  saveAnnotationDraft(key, { body: "Pending comment" });
  const pending = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(pending);
  expect(pending.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(annotationDraftSnapshot(key).saved).toBe(true));
  const stored = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(stored);
  expect(stored.defaultPrevented).toBe(false);
});
