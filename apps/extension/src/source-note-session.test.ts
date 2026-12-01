// @vitest-environment happy-dom
import { sourceFromDocument } from "@mdbase-reader/connect";
import { createTestApp } from "@mdbase-reader/connect/testing";
import { collectionId } from "@mdbase-reader/core";
import { afterEach, expect, it, vi } from "vitest";

import { memoryCheckpoints } from "./panel-checkpoint.fixtures.js";
import { SourceNoteSession, type NoteDraftStore } from "./source-note-session.js";

import type { NoteDraft } from "./drafts.js";
import type { MdbaseClient } from "@mdbase-dev/sdk";
import type { TestApp } from "@mdbase-reader/connect/testing";
import type { Source } from "@mdbase-reader/core";

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0)) {
    await close();
  }
  vi.restoreAllMocks();
});
async function fixture(
  draft?: NoteDraft,
  open = true,
): Promise<{
  app: TestApp;
  client: MdbaseClient;
  source: Source;
  session: SourceNoteSession;
  store: NoteDraftStore;
  publish: ReturnType<typeof vi.fn>;
  stored: () => NoteDraft | null;
}> {
  const app = await createTestApp({
    collections: [
      {
        name: "Reading",
        records: [
          {
            path: "sources/note.md",
            types: ["reader-source"],
            frontmatter: { id: "note", title: "Title", tags: ["first"] },
            body: "Original",
          },
        ],
      },
    ],
  });
  cleanup.push(() => app.close());
  const client = app.client();
  const source = sourceFromDocument(
    collectionId(client.collection),
    await client.get({ path: "sources/note.md" }, { include: { body: true, effective: true } }),
  );
  let stored = draft ?? null;
  const store: NoteDraftStore = {
    checkpoint: memoryCheckpoints(),
    load: () => Promise.resolve(stored),
    clear: vi.fn((_collection, _source, expected) => {
      if (stored === expected) {
        stored = null;
      }
      return Promise.resolve();
    }),
  };
  const publish = vi.fn();
  const session = new SourceNoteSession(app.mdbase, source, store, publish);
  if (open) {
    await session.start();
  }
  return { app, client, source, session, store, publish, stored: () => stored };
}
it("autosaves the note and details with a native record lease", async () => {
  const { session, source, client, store, publish } = await fixture();
  session.edit("Edited");
  session.editDetails({ title: "New title", tags: ["changed"] });
  await vi.waitFor(() =>
    expect((store.checkpoint as ReturnType<typeof memoryCheckpoints>).entries.size).toBe(1),
  );
  session.save();
  await vi.waitFor(() => expect(session.getSnapshot().state).toBe("saved"));
  const record = await client.get({ path: source.path }, { include: { body: true } });
  expect(record.body).toBe("Edited");
  expect(record.frontmatter).toMatchObject({ title: "New title", tags: ["changed"] });
  await vi.waitFor(() =>
    expect((store.checkpoint as ReturnType<typeof memoryCheckpoints>).entries.size).toBe(0),
  );
  expect(publish).toHaveBeenCalled();
});
it("restores unsent text and saves against its original base", async () => {
  const { session, stored } = await fixture({ body: "Restored", baseBody: "Original" });
  expect(session.getSnapshot()).toMatchObject({ body: "Restored", restored: true });
  session.save();
  expect(session.getSnapshot().restored).toBe(true);
  await session.resolve("mine");
  expect(session.getSnapshot().state).toBe("saved");
  expect(stored()).toBeNull();
});
it.each(["mine", "theirs"] as const)(
  "asks before replacing a changed recovered base: %s",
  async (choice) => {
    const { session, client } = await fixture({ body: "Recovered", baseBody: "Old base" });
    const update = vi.spyOn(client, "update");
    expect(session.getSnapshot()).toMatchObject({ state: "conflict", body: "Recovered" });
    expect(update).not.toHaveBeenCalled();
    await session.resolve(choice);
    await vi.waitFor(() => expect(session.getSnapshot().state).toBe("saved"));
    expect(session.getSnapshot().body).toBe(choice === "mine" ? "Recovered" : "Original");
    expect(update.mock.calls.length).toBe(choice === "mine" ? 1 : 0);
  },
);
it("observes remote body changes and retains conflicting local text", async () => {
  const { session, app, source } = await fixture();
  session.edit("Local");
  app.replica().editElsewhere(source.path, { body: "Remote" });
  await vi.waitFor(() =>
    expect(session.getSnapshot()).toMatchObject({
      state: "conflict",
      body: "Local",
      remote: { body: "Remote" },
    }),
  );
  await session.resolve("theirs");
  expect(session.getSnapshot().body).toBe("Remote");
});
it("keeps title and tag changes in the browser checkpoint when the panel closes", async () => {
  const { session, store } = await fixture();
  session.editDetails({ title: "Unsent title", tags: ["new"] });
  window.dispatchEvent(new Event("pagehide"));
  await vi.waitFor(() =>
    expect((store.checkpoint as ReturnType<typeof memoryCheckpoints>).entries.size).toBe(1),
  );
  expect(session.getSnapshot().details).toEqual({ title: "Unsent title", tags: ["new"] });
});
it("retains older request-only recovery without inventing a native witness", async () => {
  const draft = { body: "Uncertain text", baseBody: "Original", requestId: "earlier-request" };
  const { session, stored, client } = await fixture(draft, false);
  const update = vi.spyOn(client, "update");
  await expect(session.start()).rejects.toThrow("original recovery information");
  expect(stored()).toEqual(draft);
  expect(update).not.toHaveBeenCalled();
});
