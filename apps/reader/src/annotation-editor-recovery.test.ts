// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { openReaderRecord } from "@mdbase-reader/connect";
import {
  annotationId,
  collectionId,
  dateTime,
  recordRevision,
  sourceId,
  type Annotation,
} from "@mdbase-reader/core";
import { afterEach, expect, it, vi } from "vitest";

import { AnnotationCreationBuffer } from "./annotation-creation-buffer.js";
import {
  annotationDraftSnapshot,
  flushAnnotationDraft,
  saveAnnotationDraft,
} from "./annotation-drafts.js";
import { AnnotationEditSession } from "./annotation-edit-session.js";
import { editorFixture } from "./editor.fixtures.js";
import { trackAnnotationEdits } from "./unsaved-annotation-edits.js";

const annotation: Annotation = {
  id: annotationId("memory"),
  collectionId: collectionId("editor"),
  sourceId: sourceId("source"),
  source: "[[source]]",
  path: "annotations/memory.md",
  recordRevision: recordRevision("1"),
  annotationType: "note",
  tags: [],
  body: "Saved comment",
  createdAt: dateTime("2026-09-17T00:00:00Z"),
};
const sessions: AnnotationEditSession[] = [];
const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0)) {
    await close();
  }
  for (const session of sessions.splice(0)) {
    trackAnnotationEdits(session, annotation, false);
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("uses the SDK checkpoint during save and warns until the collection commits", async () => {
  const native = await editorFixture();
  closes.push(native.close);
  const persist = vi.spyOn(native.app.client(), "update");
  const session = new AnnotationEditSession(native.app.mdbase, native.annotation);
  sessions.push(session);
  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().status).toBe("saved"));
  const lease = await openReaderRecord(
    native.app.mdbase,
    native.annotation.collectionId,
    native.annotation,
  );
  let stored = false;
  const stop = lease.session.subscribe(() => {
    stored ||= lease.session.getSnapshot().checkpoint?.stored === true;
  });
  const local = vi.spyOn(Storage.prototype, "setItem");
  for (let i = 0; i < 40; i += 1) {
    session.edit(`Latest ${String(i)}`);
  }
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  await session.save();
  expect(persist).toHaveBeenCalledOnce();
  expect(session.getAnnotation().body).toBe("Latest 39");
  const saved = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(saved);
  expect(saved.defaultPrevented).toBe(false);
  expect(stored).toBe(true);
  await vi.waitFor(() => expect(lease.session.getSnapshot().checkpoint?.stored).toBe(false));
  stop();
  lease.release();
  expect(local).not.toHaveBeenCalled();
});
it("finishes the comment save after a confirmed replica receipt without inline records", async () => {
  const native = await editorFixture();
  closes.push(native.close);
  const client = native.app.client();
  const awaitReceipt = vi.mocked(client.awaitReceipt).getMockImplementation()!;
  const lookup = vi.mocked(client.awaitReceipt).mockImplementation(async (id, options) => {
    const result = await awaitReceipt(id, options);
    expect(result.state).toBe("confirmed");
    const receipt = { ...result };
    delete receipt.records;
    return receipt;
  });
  const session = new AnnotationEditSession(native.app.mdbase, native.annotation);
  sessions.push(session);
  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().status).toBe("saved"));
  session.edit("Revised comment");
  await session.save();
  expect(lookup).toHaveBeenCalled();
  const saved = await client.get({ path: native.annotation.path! }, { include: { body: true } });
  expect(saved.body).toBe("Revised comment");
  expect(session.getSnapshot()).toMatchObject({ status: "saved", conflict: null });
});
it("warns before losing an unfinished new annotation, without checkpointing its comment", async () => {
  const buffer = new AnnotationCreationBuffer("new-creation-unload", annotation);
  buffer.start();
  await vi.waitFor(() => expect(buffer.getSnapshot().ready).toBe(true));
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  try {
    buffer.replace({ body: "" });
    buffer.edit("New source comment");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(put).not.toHaveBeenCalled();
  } finally {
    buffer.replace(null);
  }
  const clean = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);
});
it("preserves a previous-version draft for recovery and removes it only after commit", async () => {
  const native = await editorFixture();
  closes.push(native.close);
  const record = native.annotation;
  const key = JSON.stringify([record.collectionId, record.sourceId, record.id]);
  saveAnnotationDraft(key, { body: "Old unfinished text", baseBody: record.body });
  flushAnnotationDraft(key);
  await vi.waitFor(() => expect(annotationDraftSnapshot(key).saved).toBe(true));
  const persist = vi.spyOn(native.app.client(), "update");
  const session = new AnnotationEditSession(native.app.mdbase, record);
  sessions.push(session);
  session.start();
  await vi.waitFor(() => expect(session.getText()).toBe("Old unfinished text"));
  expect(persist).not.toHaveBeenCalled();
  await session.save();
  expect(annotationDraftSnapshot(key).value).toBeNull();
  await vi.waitFor(() => expect(annotationDraftSnapshot(key).saved).toBe(true));
});

it("retains an acknowledged offline comment when the replica later refuses it", async () => {
  const native = await editorFixture();
  closes.push(native.close);
  const client = native.app.client();
  const replica = native.app.replica();
  replica.setOnline(false);
  const session = new AnnotationEditSession(native.app.mdbase, native.annotation);
  sessions.push(session);
  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().status).toBe("saved"));
  session.edit("Local pending comment");
  await session.save();
  expect(session.getText()).toBe("Local pending comment");
  const [pending] = await client.pendingWrites();
  replica.reject(pending!.receipt.mutation);
  replica.editElsewhere(native.annotation.path!, { body: "Other device's comment" });
  await vi.waitFor(() =>
    expect(session.getSnapshot().conflict?.body).toBe("Other device's comment"),
  );
  expect(session.getText()).toBe("Local pending comment");
  await session.resolve("remote");
  await vi.waitFor(() => expect(annotationDraftSnapshot(session.key).value).toBeNull());
  expect(session.getText()).toBe("Other device's comment");
});

it.each(["local", "remote"] as const)(
  "keeps a recovered conflict paused until choosing %s",
  async (choice) => {
    const native = await editorFixture();
    closes.push(native.close);
    const session = new AnnotationEditSession(native.app.mdbase, native.annotation);
    sessions.push(session);
    saveAnnotationDraft(session.key, {
      body: "Recovered comment",
      baseBody: native.annotation.body,
    });
    native.app.replica().editElsewhere(native.annotation.path!, { body: "Peer comment" });
    const detach = session.subscribe(vi.fn());
    await session.save();
    const peer = session.getSnapshot().conflict!;
    expect(peer.body).toBe("Peer comment");
    session.edit("Attempted edit during review");
    expect(session.getText()).toBe("Recovered comment");
    detach();
    expect(annotationDraftSnapshot(session.key).value).toBeNull();
    const reopened = new AnnotationEditSession(native.app.mdbase, peer);
    sessions.push(reopened);
    reopened.start();
    await reopened.save();
    const readBody = async (): Promise<string | undefined> =>
      (await native.app.client().get({ path: peer.path! }, { include: { body: true } })).body;
    expect(await readBody()).toBe("Peer comment");
    expect(reopened.getText()).toBe("Recovered comment");
    expect(reopened.getSnapshot().conflict?.body).toBe("Peer comment");
    await reopened.resolve(choice);
    await reopened.save();
    expect(await readBody()).toBe(choice === "local" ? "Recovered comment" : "Peer comment");
    await vi.waitFor(() => expect(annotationDraftSnapshot(session.key).value).toBeNull());
  },
);

it.each(["before open", "while open"])(
  "waits for a choice when the peer matches %s",
  async (when) => {
    const native = await editorFixture();
    closes.push(native.close);
    const session = new AnnotationEditSession(native.app.mdbase, native.annotation);
    sessions.push(session);
    const update = vi.spyOn(native.app.client(), "update");
    const body = "Recovered comment";
    saveAnnotationDraft(session.key, {
      body,
      baseBody: native.annotation.body,
      unresolvedConflict: true,
    });
    flushAnnotationDraft(session.key);
    if (when === "before open") {
      native.app.replica().editElsewhere(native.annotation.path!, { body });
    }
    session.start();
    await session.save();
    if (when === "while open") {
      expect(session.getSnapshot().conflict?.body).toBe(native.annotation.body);
      native.app.replica().editElsewhere(native.annotation.path!, { body });
    }
    await vi.waitFor(() => {
      expect(session.getSnapshot()).toMatchObject({ conflict: { body }, needsReview: true });
      expect(annotationDraftSnapshot(session.key).value).toBeNull();
    });
    await session.resolve("remote");
    expect(session.getText()).toBe(body);
    expect(update).not.toHaveBeenCalled();
  },
);
