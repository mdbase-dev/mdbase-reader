import { t } from "@lingui/core/macro";
import {
  annotationFromDocument,
  openReaderRecord,
  type Mdbase,
  type RecordLease,
} from "@mdbase-reader/connect";
import { describeError } from "@mdbase-reader/connect/native";
import { checkpointProblemMessage } from "@mdbase-reader/i18n/checkpoint-problem";

import { clearAnnotationDraftIfCurrent, type AnnotationLocalDraft } from "./annotation-drafts.js";
import { readLegacyEdits } from "./annotation-edit-recovery.js";
import { recordEditStatus } from "./record-edit-status.js";
import { trackAnnotationEdits } from "./unsaved-annotation-edits.js";

import type { AnnotationEditSnapshot } from "./annotation-edit-types.js";
import type { Annotation } from "@mdbase-reader/core";

export type { AnnotationEditSnapshot, PersistAnnotation } from "./annotation-edit-types.js";

/** Reader owns editor focus and deletion UI; the SDK lease owns the native draft and writer. */
export class AnnotationEditSession {
  readonly key: string;
  private snapshot: AnnotationEditSnapshot = {
    status: "loading",
    problem: null,
    conflict: null,
    locked: false,
    editing: false,
    textVersion: 0,
  };
  private lease: RecordLease | null = null;
  private opened: Promise<void> | null = null;
  private stopLease: (() => void) | undefined;
  private detached = false;
  private current: Annotation;
  private text: string;
  private readonly listeners = new Set<() => void>();
  private removed = false;
  private lockOwner: object | undefined;
  private editorOwner: object | undefined;
  constructor(
    private readonly mdbase: Mdbase,
    base: Annotation,
    private readonly publish: (annotation: Annotation) => void = () => undefined,
  ) {
    this.key = JSON.stringify([base.collectionId, base.sourceId, base.id]);
    this.current = base;
    this.text = base.body;
  }
  start(): void {
    if (this.opened) {
      return;
    }
    this.update({ status: "loading" });
    const base = this.current;
    this.opened = (async () => {
      if (!base.path) {
        throw new Error("An annotation path is required for editing.");
      }
      const legacy = await new Promise<AnnotationLocalDraft | null>((ready) =>
        readLegacyEdits(this.key, ready),
      );
      const lease = await openReaderRecord(this.mdbase, base.collectionId, base, {
        ...(legacy
          ? { importDraft: { body: legacy.body, baseBody: legacy.baseBody ?? null } }
          : {}),
      });
      const record = lease.session.getSnapshot();
      if (
        legacy &&
        record.checkpoint?.stored &&
        record.body === legacy.body &&
        record.checkpoint.baseBody === (legacy.baseBody ?? null)
      ) {
        try {
          await clearAnnotationDraftIfCurrent(this.key, legacy);
        } catch (error) {
          lease.release();
          throw error;
        }
      }
      this.lease = lease;
      this.stopLease = lease.session.subscribe(() => this.sync());
      this.sync(true);
    })().catch((error: unknown) => {
      this.opened = null;
      this.update({
        status: "error",
        problem: describeError(error)?.message ?? t`Could not save. Keep Reader open and retry.`,
      });
    });
  }
  getSnapshot = (): AnnotationEditSnapshot => this.snapshot;
  getText = (): string => this.text;
  getAnnotation = (): Annotation => this.current;
  subscribe = (listener: () => void): (() => void) => {
    this.detached = false;
    this.listeners.add(listener);
    this.start();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.detached = true;
        void this.lease?.session.keepDraft().catch(() => undefined);
        this.releaseSaved();
      }
    };
  };
  ownsEditor = (owner: object): boolean => this.editorOwner === owner;
  claimEditor(owner: object, transfer = false): boolean {
    if (this.snapshot.locked || (this.editorOwner && this.editorOwner !== owner && !transfer)) {
      return false;
    }
    if (this.editorOwner === owner) {
      return true;
    }
    this.editorOwner = owner;
    this.update({ editing: true, textVersion: this.snapshot.textVersion + 1 });
    return true;
  }
  releaseEditor(owner: object): void {
    if (this.ownsEditor(owner)) {
      this.editorOwner = undefined;
      this.update({ editing: false });
    }
  }
  edit = (body: string): void => {
    if (
      this.snapshot.locked ||
      !this.lease ||
      this.lease.session.getSnapshot().checkpoint?.needsReview ||
      body === this.text
    ) {
      return;
    }
    this.text = body;
    this.lease.session.setBody(body);
    this.lease.session.patchFrontmatter({ modified_at: new Date().toISOString() });
    this.update({ status: "unsaved" });
  };
  save = async (): Promise<void> => {
    if (this.snapshot.locked) {
      return;
    }
    this.start();
    await this.opened;
    if (!this.lease || this.lease.session.getSnapshot().checkpoint?.needsReview) {
      return;
    }
    await this.lease.session.flush();
    this.sync();
  };
  resolve = async (choice: "local" | "remote"): Promise<boolean> => {
    if (
      !this.lease ||
      !this.snapshot.conflict ||
      this.snapshot.status === "saving" ||
      this.snapshot.locked
    ) {
      return false;
    }
    const session = this.lease.session;
    const keep = choice === "local" ? "mine" : "theirs";
    try {
      if (session.getSnapshot().checkpoint?.needsReview) {
        await session.reviewDraft(keep);
      } else {
        session.resolve({ keep });
      }
      return true;
    } catch (error) {
      this.update({
        problem: describeError(error)?.message ?? t`Could not save. Keep Reader open and retry.`,
      });
      return false;
    }
  };
  discard = async (): Promise<boolean> => {
    if (!this.lease || this.snapshot.status === "saving" || this.snapshot.locked) {
      return false;
    }
    const session = this.lease.session;
    if (session.getSnapshot().checkpoint?.needsReview) {
      return this.resolve("remote");
    }
    if (session.getSnapshot().remote) {
      session.resolve({ keep: "theirs" });
    }
    const base = session.getSnapshot().record;
    session.setBody(base.body ?? "");
    session.patchFrontmatter({ modified_at: base.frontmatter["modified_at"] });
    this.sync();
    return true;
  };
  /** Disable edits first, then flush the SDK writer before a deletion preview begins. */
  lock = async (owner: object = this): Promise<boolean> => {
    if (this.lockOwner || !this.lease || this.lease.session.getSnapshot().checkpoint?.needsReview) {
      return false;
    }
    this.lockOwner = owner;
    this.update({ locked: true });
    const result = await this.lease.session.flush();
    this.sync();
    if (!result.ok) {
      this.unlock(owner);
      return false;
    }
    return true;
  };
  unlock = (owner: object = this): void => {
    if (this.lockOwner === owner) {
      this.lockOwner = undefined;
      this.update({ locked: false });
    }
  };
  deleted = (): void => {
    this.removed = true;
    this.stopLease?.();
    this.lease?.release();
    this.update({ status: "saved", locked: true });
  };
  private sync(loaded = false): void {
    if (!this.lease || this.removed) {
      return;
    }
    const record = this.lease.session.getSnapshot();
    const next = annotationFromDocument(
      this.current.collectionId,
      record.record,
      this.current.sourceId,
    );
    const published = next.recordRevision !== this.current.recordRevision;
    const previousText = this.text;
    this.current = next;
    const text = record.body;
    const changed = text !== previousText;
    this.text = text;
    const status = recordEditStatus(record.state);
    const saveProblem =
      describeError(record.problem)?.message ??
      (status === "error" ? t`Could not save. Keep Reader open and retry.` : null);
    this.update({
      status,
      needsReview: !!record.checkpoint?.needsReview,
      conflict: record.remote
        ? annotationFromDocument(next.collectionId, record.remote, next.sourceId)
        : null,
      problem: checkpointProblemMessage(record.checkpoint?.problem) ?? saveProblem,
      ...(changed || loaded ? { textVersion: this.snapshot.textVersion + 1 } : {}),
    });
    if (published) {
      this.publish(next);
    }
    this.releaseSaved();
  }
  private releaseSaved(): void {
    const record = this.lease?.session.getSnapshot();
    if (
      !this.detached ||
      record?.state !== "saved" ||
      record.dirty ||
      record.checkpoint?.stored ||
      record.recovery
    ) {
      return;
    }
    this.stopLease?.();
    this.stopLease = undefined;
    this.lease?.release();
    this.lease = null;
    this.opened = null;
  }
  private update(value: Partial<AnnotationEditSnapshot>): void {
    trackAnnotationEdits(
      this,
      this.current,
      !this.removed &&
        (this.text !== this.current.body ||
          Boolean(this.lease?.session.getSnapshot().checkpoint?.needsReview) ||
          Boolean(this.lease?.session.getSnapshot().dirty)),
    );
    if (
      Object.keys(value).every(
        (key) =>
          this.snapshot[key as keyof AnnotationEditSnapshot] ===
          value[key as keyof AnnotationEditSnapshot],
      )
    ) {
      return;
    }
    this.snapshot = { ...this.snapshot, ...value };
    this.listeners.forEach((listener) => listener());
  }
}
