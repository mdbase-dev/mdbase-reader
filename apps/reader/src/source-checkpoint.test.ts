import { afterEach, expect, it, vi } from "vitest";

import { draftStorage, editorFixture, writeSourceDraft } from "./editor.fixtures.js";
import { SourceDraftSession } from "./source-draft-session.js";
import { readSourceDraft } from "./source-draft-storage.js";
import { trackUnstoredSourceChanges } from "./unsaved-source-drafts.js";

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0)) {
    await close();
  }
  vi.restoreAllMocks();
});
async function fixture(): Promise<
  Awaited<ReturnType<typeof editorFixture>> & {
    session: SourceDraftSession;
    storage: ReturnType<typeof draftStorage>;
    update: ReturnType<typeof vi.spyOn>;
  }
> {
  const native = await editorFixture();
  cleanup.push(native.close);
  const storage = draftStorage();
  const session = new SourceDraftSession(native.app.mdbase, native.source, storage, vi.fn());
  cleanup.push(() => trackUnstoredSourceChanges(session, false));
  await session.save();
  return { ...native, session, storage, update: vi.spyOn(native.app.client(), "update") };
}
it("shares large edits immediately and reports the SDK's durable copy before autosave", async () => {
  const { session, storage, update } = await fixture();
  const write = vi.spyOn(storage, "setItem");
  const body = "Large note. ".repeat(10_000);
  for (let i = 0; i < 20; i++) {
    session.edit(body + String(i));
    expect(session.getText()).toBe(body + String(i));
  }
  await vi.waitFor(() => expect(session.getSnapshot().locallySaved).toBe(true));
  expect(write).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it("retries legacy cleanup without losing either copy or submitting the recovered draft", async () => {
  const native = await editorFixture();
  cleanup.push(native.close);
  const storage = draftStorage();
  writeSourceDraft(storage, native.source, "Keep this older note");
  vi.spyOn(storage, "removeItem").mockImplementationOnce(() => {
    throw new Error("storage is busy");
  });
  const update = vi.spyOn(native.app.client(), "update");
  const session = new SourceDraftSession(native.app.mdbase, native.source, storage, vi.fn());
  cleanup.push(() => trackUnstoredSourceChanges(session, false));
  await vi.waitFor(() => expect(session.getSnapshot().status).toBe("error"));
  expect(readSourceDraft(storage, native.source)?.body).toBe("Keep this older note");
  await session.save();
  expect(session.getSnapshot()).toMatchObject({ recovered: true, body: "Keep this older note" });
  expect(readSourceDraft(storage, native.source)).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it("checkpoints during continuous typing", async () => {
  const { session, update } = await fixture();
  let stored = false;
  const stop = session.subscribe(() => {
    stored ||= session.getSnapshot().locallySaved;
  });
  try {
    for (let i = 0; i < 8; i++) {
      session.edit("Continuous " + String(i));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(stored).toBe(true);
    expect(update).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

it("flushes on last-view close and retains the independent native autosave", async () => {
  const { session, update } = await fixture();
  const detach = session.subscribe(vi.fn());
  session.edit("Closing immediately");
  detach();
  await vi.waitFor(() => expect(session.getSnapshot().locallySaved).toBe(true));
  await vi.waitFor(() => expect(update).toHaveBeenCalledOnce(), { timeout: 2000 });
  await vi.waitFor(() => expect(session.getSnapshot().locallySaved).toBe(false));
});
it.each([false, true])(
  "choosing remote preserves a newer other-window checkpoint: %s",
  async (otherWindow) => {
    const { session, storage, source, app } = await fixture();
    session.edit("Our checkpoint");
    session.edit("Pending newer text");
    if (otherWindow) {
      writeSourceDraft(storage, source, "Other window's draft");
    }
    app.replica().editElsewhere(source.path, { body: "Remote" });
    await vi.waitFor(() => expect(session.getSnapshot().conflict).not.toBeNull());
    await session.resolve("remote");
    expect(session.getText()).toBe("Remote");
    expect(readSourceDraft(storage, source)?.body ?? null).toBe(
      otherWindow ? "Other window's draft" : null,
    );
  },
);
