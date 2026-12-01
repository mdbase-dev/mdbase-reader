import { i18n } from "@lingui/core";
import { t as translate, msg } from "@lingui/core/macro";
import {
  openReaderRecord,
  sourceFromDocument,
  type Mdbase,
  type JsonObject,
  type RecordCheckpointStore,
  type RecordCheckpointOptions,
  type RecordSession,
  type RecordSessionState,
  type RecordSessionSnapshot,
} from "@mdbase-reader/connect";
import { describeError } from "@mdbase-reader/connect/native";

import {
  sessionCheckpoints,
  loadNoteDraft,
  clearNoteDraftIfCurrent,
  type NoteDraft,
} from "./drafts.js";

import type { Source } from "@mdbase-reader/core";

/** The source fields edited beside the note, as the session compares them. */
export interface SourceDetails {
  readonly title: string;
  readonly tags: readonly string[];
}

export interface SourceNoteSnapshot {
  readonly state: RecordSessionState;
  readonly body: string;
  /** The title and tags with this panel's unsaved edits. */
  readonly details: SourceDetails;
  /** The collection's copy this note was last saved against. */
  readonly source: Source;
  /** The collection's newer note, while `state` is `conflict`. */
  readonly remote: Source | null;
  readonly problem: string | null;
  /** Unsaved text from an earlier panel waits for explicit review. */
  readonly restored: boolean;
  /** The browser could not keep a copy of unsaved text. */
  readonly localProblem: string | null;
}

export interface NoteDraftStore {
  checkpoint: RecordCheckpointStore;
  load(collectionId: string, sourceId: string): Promise<NoteDraft | null>;
  clear(collectionId: string, sourceId: string, expected: NoteDraft): Promise<void>;
}

const browserSession: NoteDraftStore = {
  checkpoint: sessionCheckpoints,
  load: loadNoteDraft,
  clear: clearNoteDraftIfCurrent,
};
const localProblem = msg`Your browser could not keep a copy of this note. Keep the panel open until it is saved.`;
export class SourceNoteSession {
  private record: RecordSession | null = null;
  readonly #listeners = new Set<() => void>();
  #snapshot: SourceNoteSnapshot;

  constructor(
    private readonly mdbase: Mdbase,
    private readonly base: Source,
    private readonly store: NoteDraftStore = browserSession,
    private readonly publish: (source: Source) => void = () => undefined,
  ) {
    this.#snapshot = {
      state: "saved",
      body: base.body,
      details: { title: base.title, tags: base.tags },
      source: base,
      remote: null,
      problem: null,
      restored: false,
      localProblem: null,
    };
  }

  async start(): Promise<void> {
    if (this.record) {
      return;
    }
    const { collectionId, id } = this.base;
    const draft = await this.store.load(collectionId, id);
    const missingRef = draft?.requestId && !draft.recovery;
    const lease = await openReaderRecord(this.mdbase, collectionId, this.base, {
      store: this.store.checkpoint,
      ...(draft && !missingRef ? { importDraft: previousDraft(draft) } : {}),
    });
    try {
      const copied = draft && matchesPreviousNote(lease.session.getSnapshot(), draft);
      if (missingRef && !copied) {
        throw new Error(
          "This earlier edit needs its original recovery information. Your local text has been retained.",
        );
      }
      if (copied) {
        await this.store.clear(collectionId, id, draft);
      }
    } catch (error) {
      lease.release();
      throw error;
    }
    this.record = lease.session;
    this.record.subscribe(() => this.#sync());
    this.#sync();
  }

  getSnapshot = (): SourceNoteSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  edit(body: string): void {
    if (!this.#snapshot.restored && body !== this.#snapshot.body) {
      this.record?.setBody(body);
    }
  }

  /** A changed title or tags, autosaved with the note. An empty title is not saved. */
  editDetails(details: Partial<SourceDetails>): void {
    const current = this.#snapshot.details;
    const patch = detailsPatch(current, {
      title: details.title?.trim() ? details.title : current.title,
      tags: details.tags ?? current.tags,
    });
    if (patch && !this.#snapshot.restored) {
      this.record?.patchFrontmatter(patch);
    }
  }

  save(): void {
    if (!this.#snapshot.restored) {
      void this.record?.flush();
    }
  }

  refresh(): void {
    this.#sync();
  }

  async resolve(keep: "mine" | "theirs"): Promise<void> {
    if (!this.record) {
      return;
    }
    try {
      if (this.record.getSnapshot().checkpoint?.needsReview) {
        await this.record.reviewDraft(keep);
      } else {
        this.record.resolve({ keep });
      }
      if (keep === "mine") {
        await this.record.flush();
      }
    } catch (error) {
      this.#snapshot = {
        ...this.#snapshot,
        problem: describeError(error)?.message ?? translate`Reader could not open the source note.`,
      };
      this.#emit();
    }
  }

  #sync(): void {
    if (!this.record) {
      return;
    }
    const next = this.#project(this.record.getSnapshot());
    const published = next.source.recordRevision !== this.#snapshot.source.recordRevision;
    this.#snapshot = next;
    this.#emit();
    if (published) {
      this.publish(next.source);
    }
  }

  #project(record: RecordSessionSnapshot): SourceNoteSnapshot {
    const previous = this.#snapshot as SourceNoteSnapshot | undefined;
    const details = sourceDetails(record.frontmatter);
    return {
      state: record.state,
      body: record.body,
      // The same object while unchanged, so views comparing it redraw only on a change.
      details:
        previous?.details.title === details.title && sameTags(previous.details.tags, details.tags)
          ? previous.details
          : details,
      source: sourceFromDocument(this.base.collectionId, record.record),
      remote: record.remote ? sourceFromDocument(this.base.collectionId, record.remote) : null,
      problem:
        record.state === "deleted"
          ? translate`This source is no longer in the collection. Your text is kept in this panel.`
          : (record.problem?.message ?? null),
      restored: !!record.checkpoint?.needsReview,
      localProblem: record.checkpoint?.problem ? i18n._(localProblem) : null,
    };
  }

  #emit(): void {
    this.#listeners.forEach((listener) => listener());
  }
}

function previousDraft(draft: NoteDraft): NonNullable<RecordCheckpointOptions["importDraft"]> {
  return {
    body: draft.body,
    baseBody: draft.baseBody,
    ...(draft.baseFrontmatter ? { baseFrontmatter: draft.baseFrontmatter } : {}),
    ...(draft.patch ? { fields: draft.patch } : {}),
    ...(draft.recovery ? { recovery: draft.recovery } : {}),
  };
}

/** Check the exact previous copy before removing it after an import. */
function matchesPreviousNote(record: RecordSessionSnapshot, draft: NoteDraft): boolean {
  const checkpoint = record.checkpoint;
  return (
    !!checkpoint?.stored &&
    record.body === draft.body &&
    checkpoint.baseBody === draft.baseBody &&
    record.recovery?.mutationId === (draft.recovery?.mutationId ?? draft.requestId) &&
    includesFields(checkpoint.baseFrontmatter, draft.baseFrontmatter) &&
    includesFields(record.frontmatter, draft.patch)
  );
}

function includesFields(current: JsonObject, expected: JsonObject | undefined): boolean {
  return Object.entries(expected ?? {}).every(
    ([key, value]) => JSON.stringify(current[key]) === JSON.stringify(value),
  );
}

function sourceDetails(frontmatter: JsonObject): SourceDetails {
  const { title, tags } = frontmatter;
  return {
    title: typeof title === "string" ? title : "",
    tags: Array.isArray(tags) ? tags.filter((tag) => typeof tag === "string") : [],
  };
}

/** The fields of `to` that differ from `from`, or null when none do. */
function detailsPatch(from: SourceDetails, to: SourceDetails): JsonObject | null {
  const patch: JsonObject = {};
  if (to.title !== from.title) {
    patch["title"] = to.title;
  }
  if (!sameTags(to.tags, from.tags)) {
    patch["tags"] = [...to.tags];
  }
  return Object.keys(patch).length ? patch : null;
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}
