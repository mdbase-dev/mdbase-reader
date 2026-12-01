import { t } from "@lingui/core/macro";
import {
  openReaderRecord,
  sourceFromDocument,
  type Mdbase,
  type RecordLease,
} from "@mdbase-reader/connect";
import { describeError } from "@mdbase-reader/connect/native";
import { checkpointProblemMessage } from "@mdbase-reader/i18n/checkpoint-problem";

import { isEditStored, recordEditStatus, type RecordEditStatus } from "./record-edit-status.js";
import { clearSourceDraft, readSourceDraft, type DraftStorage } from "./source-draft-storage.js";
import { trackUnstoredSourceChanges } from "./unsaved-source-drafts.js";

import type { Source } from "@mdbase-reader/core";

export interface SourceDraftSnapshot {
  readonly readOnly?: boolean;
  readonly body: string;
  readonly status: RecordEditStatus;
  readonly error: string | null;
  readonly localProblem: string | null;
  readonly locallySaved: boolean;
  readonly recovered: boolean;
  readonly conflict: Source | null;
  readonly savedSource?: Source;
}

/** Projects the native lease into Reader’s source-note view. */
export class SourceDraftSession {
  private snapshot: SourceDraftSnapshot;
  private readonly listeners = new Set<() => void>();
  private lease: RecordLease | null = null;
  private opened: Promise<void> | null = null;
  private stopLease: (() => void) | undefined;
  private detached = false;
  private current: Source;

  constructor(
    private readonly mdbase: Mdbase,
    base: Source,
    private readonly storage: DraftStorage,
    private readonly publish: (source: Source) => void,
  ) {
    this.current = base;
    this.snapshot = {
      readOnly: true,
      body: base.body,
      status: "saved",
      error: null,
      locallySaved: false,
      localProblem: null,
      recovered: false,
      conflict: null,
    };
    this.open();
  }

  private open(): void {
    if (this.opened) {
      return;
    }
    this.opened = (async () => {
      const base = this.current;
      const legacy = readSourceDraft(this.storage, base);
      const lease = await openReaderRecord(this.mdbase, base.collectionId, base, {
        ...(legacy ? { importDraft: legacy } : {}),
      });
      const snap = lease.session.getSnapshot();
      if (
        legacy &&
        snap.checkpoint?.stored &&
        snap.body === legacy.body &&
        snap.checkpoint.baseRevision === legacy.baseRevision &&
        snap.checkpoint.baseBody === legacy.baseBody &&
        snap.recovery?.mutationId === legacy.recovery?.mutationId
      ) {
        try {
          clearSourceDraft(this.storage, base, legacy);
        } catch (error) {
          lease.release();
          throw error;
        }
      }
      this.lease = lease;
      this.stopLease = lease.session.subscribe(() => this.sync());
      this.sync();
    })().catch((error: unknown) => {
      this.opened = null;
      this.update({
        status: "error",
        error:
          describeError(error)?.message ??
          t`Reader could not save this note. Your draft is retained.`,
      });
    });
  }

  getSnapshot = (): SourceDraftSnapshot => this.snapshot;
  getText = (): string => this.snapshot.body;
  subscribe = (listener: () => void): (() => void) => {
    this.detached = false;
    this.listeners.add(listener);
    this.open();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.detached = true;
        void this.lease?.session.keepDraft().catch(() => undefined);
        this.releaseSaved();
      }
    };
  };
  edit = (body: string): void => {
    if (this.snapshot.readOnly || body === this.snapshot.body) {
      return;
    }
    this.lease?.session.setBody(body);
  };
  save = async (): Promise<void> => {
    this.open();
    await this.opened;
    if (this.lease && !this.snapshot.recovered) {
      await this.lease.session.flush();
    }
  };
  async flush(): Promise<Source> {
    await this.save();
    if (!this.lease || this.snapshot.conflict || !isEditStored(this.snapshot.status)) {
      throw new Error(
        this.snapshot.error ?? t`Resolve the source note conflict before continuing.`,
      );
    }
    return this.current;
  }
  resolve = async (choice: "local" | "remote"): Promise<void> => {
    const session = this.lease?.session;
    if (!session || !this.snapshot.conflict) {
      return;
    }
    try {
      const keep = choice === "local" ? "mine" : "theirs";
      if (session.getSnapshot().checkpoint?.needsReview) {
        await session.reviewDraft(keep);
      } else {
        session.resolve({ keep });
      }
      if (keep === "mine") {
        await session.flush();
      }
    } catch (error) {
      this.update({
        error:
          describeError(error)?.message ?? t`Resolve the source note conflict before continuing.`,
      });
    }
  };
  private sync(): void {
    if (!this.lease) {
      return;
    }
    const record = this.lease.session.getSnapshot();
    const source = sourceFromDocument(this.current.collectionId, record.record);
    const changed = source.recordRevision !== this.current.recordRevision;
    this.current = source;
    this.update({
      body: record.body,
      status: recordEditStatus(record),
      readOnly: !!record.checkpoint?.needsReview,
      recovered: !!record.checkpoint?.needsReview,
      locallySaved: !!record.checkpoint?.stored,
      localProblem: checkpointProblemMessage(record.checkpoint?.problem),
      error:
        record.state === "deleted"
          ? t`This source no longer exists. Your local draft has been retained.`
          : (describeError(record.problem)?.message ?? null),
      conflict: record.remote ? sourceFromDocument(source.collectionId, record.remote) : null,
      ...(changed ? { savedSource: source } : {}),
    });
    if (changed) {
      this.publish(source);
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
    this.update({ readOnly: true });
  }
  private update(value: Partial<SourceDraftSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...value };
    trackUnstoredSourceChanges(
      this,
      !isEditStored(this.snapshot.status) && !this.snapshot.locallySaved,
    );
    this.listeners.forEach((listener) => listener());
  }
}
