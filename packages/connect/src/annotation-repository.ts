import { sourceLink } from "@mdbase-reader/core";

import { sourceAnnotations } from "./annotation-query.js";
import { annotationSourcePages } from "./annotation-source-pages.js";
import * as sources from "./annotation-source.js";
import { CreateFollowThrough } from "./create-follow-through.js";
import { annotationFromDocument, annotationFrontmatter } from "./mapping.js";
import {
  annotationPathCandidates,
  currentNameTemplates,
  type ReaderNaming,
} from "./naming-templates.js";
import {
  preflightDeleteRecord,
  deleteRecord,
  updateRecord,
  mapConcurrent,
  readerConnectBulkConcurrency,
  recordPathById,
} from "./repository-client.js";

import type { MdbaseClient, wire } from "@mdbase-dev/sdk";
import type {
  Annotation,
  AnnotationListOptions,
  AnnotationDeletionPlan,
  AnnotationId,
  AnnotationRepository,
  CollectionId,
  MutationId,
  ReaderRequestOptions,
  SourceId,
} from "@mdbase-reader/core";

export class ConnectAnnotationRepository implements AnnotationRepository {
  readonly #deletePreflights = new Map<string, wire.Preflight>();

  readonly #creates: CreateFollowThrough;
  readonly #naming: ReaderNaming | undefined;

  constructor(
    private readonly client: MdbaseClient,
    /** Keeps each create until the collection confirms it; one per client by default. */
    creates?: CreateFollowThrough,
    /** The collection's name templates; Reader's default names without one. */
    naming?: ReaderNaming,
  ) {
    this.#creates = creates ?? new CreateFollowThrough(client);
    this.#naming = naming;
  }

  async sourceIdsWithAnnotations(
    _collection: CollectionId,
    options: ReaderRequestOptions = {},
  ): Promise<readonly SourceId[]> {
    return [...(await this.#buildIndex(options)).keys()] as SourceId[];
  }

  async annotationCountsBySource(
    _collection: CollectionId,
    options: ReaderRequestOptions = {},
  ): Promise<ReadonlyMap<SourceId, number>> {
    return new Map(
      [...(await this.#buildIndex(options))].map(([source, paths]) => [
        source as SourceId,
        paths.length,
      ]),
    );
  }

  async listAll(
    collection: CollectionId,
    options: AnnotationListOptions = {},
  ): Promise<readonly Annotation[]> {
    if (options.paths?.size === 0) {
      return [];
    }
    const annotations: Annotation[] = [];
    let published = 0;
    const publish = (): void => {
      if (options.onProgress) {
        options.onProgress([...annotations]);
      }
      published = annotations.length;
    };
    // Each page carries whole annotations, so a page is one request however many it holds.
    for await (const page of annotationSourcePages(this.client, options, { body: true })) {
      for (const { record, source } of page) {
        let annotation: Annotation;
        try {
          annotation = annotationFromDocument(collection, record, source);
        } catch {
          // Invalid records do not belong in the overview.
          continue;
        }
        if (!options.sourceIds || options.sourceIds.has(annotation.sourceId)) {
          annotations.push(annotation);
        }
      }
      // A snapshot copies the whole list: the first page shows at once, and later ones wait
      // until the list has grown by a quarter.
      if (annotations.length - published >= Math.max(1, Math.ceil(published / 4))) {
        publish();
      }
      options.signal?.throwIfAborted();
    }
    if (annotations.length > published) {
      publish();
    }
    return annotations;
  }

  async listForSource(
    collection: CollectionId,
    source: SourceId,
    options: ReaderRequestOptions = {},
  ): Promise<readonly Annotation[]> {
    const records = await sourceAnnotations(this.client, source, options);
    options.signal?.throwIfAborted();
    const annotations = await mapConcurrent(
      [...records.values()],
      readerConnectBulkConcurrency,
      // Found by the link to this source, or by its bare ID: either way the source is known.
      (document) => this.#map(collection, document, source),
    );
    options.signal?.throwIfAborted();
    return annotations;
  }

  async create(annotation: Annotation, idempotencyKey: MutationId): Promise<Annotation> {
    const templates = await currentNameTemplates(this.#naming);
    const candidates = await annotationPathCandidates(templates.annotation, annotation);
    const result = await this.#creates.create({
      key: idempotencyKey,
      collectionId: annotation.collectionId,
      kind: "annotation",
      recordId: annotation.id,
      label: annotationLabel(annotation),
      candidates,
      linksTo: [annotation.sourceId],
      input: {
        type: "reader-annotation",
        frontmatter: annotationFrontmatter(annotation),
        body: annotation.body,
      },
    });
    // Reader wrote this link to the source it already knows.
    return this.#map(annotation.collectionId, result, annotation.sourceId);
  }

  async updateBody(input: {
    readonly annotation: Annotation;
    readonly body: string;
    readonly modifiedAt: Annotation["createdAt"];
  }): Promise<Annotation> {
    const { annotation } = input;
    if (!annotation.path || !annotation.recordRevision) {
      throw new Error("An annotation path and revision are required for editing.");
    }
    const result = await updateRecord(
      this.client,
      { path: annotation.path },
      {
        ifRevision: annotation.recordRevision,
        patch: { modified_at: input.modifiedAt },
        body: input.body,
      },
    );
    // The revision check guarantees the source link is the one already resolved.
    return this.#map(annotation.collectionId, result, annotation.sourceId);
  }

  async updateColor(
    input: Parameters<NonNullable<AnnotationRepository["updateColor"]>>[0],
  ): Promise<Annotation> {
    const { annotation, color, modifiedAt } = input;
    if (!annotation.path || !annotation.recordRevision) {
      throw new Error("An annotation path and revision are required for changing its colour.");
    }
    const result = await updateRecord(
      this.client,
      { path: annotation.path },
      { ifRevision: annotation.recordRevision, patch: { color, modified_at: modifiedAt } },
    );
    // The revision check guarantees the source link is the one already resolved.
    return this.#map(annotation.collectionId, result, annotation.sourceId);
  }

  async moveOwner(
    input: Parameters<NonNullable<AnnotationRepository["moveOwner"]>>[0],
  ): Promise<Annotation> {
    const { annotation, owner, modifiedAt } = input;
    if (
      !annotation.path ||
      !annotation.recordRevision ||
      owner.collectionId !== annotation.collectionId
    ) {
      throw new Error("Moving requires a saved annotation and an owner in the same collection.");
    }
    const result = await updateRecord(
      this.client,
      { path: annotation.path },
      {
        ifRevision: annotation.recordRevision,
        patch: { source: sourceLink(owner), modified_at: modifiedAt },
      },
    );
    return this.#map(annotation.collectionId, result, owner.id);
  }

  async preflightDelete(annotation: Annotation): Promise<AnnotationDeletionPlan> {
    const { path, recordRevision } = canonicalIdentity(annotation);
    const result = await preflightDeleteRecord(this.client, { path }, recordRevision);
    this.#deletePreflights.set(deletionKey(path, recordRevision), result);
    return {
      annotationId: annotation.id,
      path,
      expectedRevision: recordRevision,
      brokenLinkPaths: uniquePaths(result.broken),
    };
  }

  async delete(annotation: Annotation, plan: AnnotationDeletionPlan): Promise<void> {
    const { path, recordRevision } = canonicalIdentity(annotation);
    const key = deletionKey(path, recordRevision);
    const preflight = this.#deletePreflights.get(key);
    if (!preflight || plan.path !== path || plan.expectedRevision !== recordRevision) {
      throw new Error("Annotation deletion requires a current preflight confirmation.");
    }
    try {
      await deleteRecord(this.client, { path }, recordRevision, preflight);
      // A create still waiting for the collection must not bring it back.
      await this.#creates.forget(annotation.id);
    } finally {
      this.#deletePreflights.delete(key);
    }
  }

  async get(
    collection: CollectionId,
    id: AnnotationId,
    options: ReaderRequestOptions = {},
  ): Promise<Annotation | null> {
    const path = await recordPathById(this.client, id, options);
    if (!path) {
      return null;
    }
    const result = await this.client.get(
      { path: path },
      { ...options, include: { effective: true, body: true, document: true } },
    );
    return this.#map(collection, result);
  }

  /** Maps a record; `source` is its resolved source when the caller already knows it. */
  async #map(
    collection: CollectionId,
    record: Parameters<typeof annotationFromDocument>[1],
    source?: SourceId,
  ): Promise<Annotation> {
    return annotationFromDocument(
      collection,
      record,
      source ?? (await sources.resolveAnnotationSource(this.client, record.path)),
    );
  }

  async #buildIndex(options: ReaderRequestOptions): Promise<Map<string, string[]>> {
    const index = new Map<string, string[]>();
    for await (const page of annotationSourcePages(this.client, options)) {
      for (const { path, source } of page) {
        const paths = index.get(source) ?? [];
        paths.push(path);
        index.set(source, paths);
      }
    }
    return index;
  }
}

function canonicalIdentity(annotation: Annotation): {
  readonly path: string;
  readonly recordRevision: NonNullable<Annotation["recordRevision"]>;
} {
  if (!annotation.path || !annotation.recordRevision) {
    throw new Error("An annotation path and revision are required for deletion.");
  }
  return { path: annotation.path, recordRevision: annotation.recordRevision };
}

function deletionKey(path: string, revision: string): string {
  return `${path}\n${revision}`;
}

function uniquePaths(links: readonly { readonly path: string }[] | undefined): readonly string[] {
  return [...new Set(links?.map(({ path }) => path) ?? [])].sort((left, right) =>
    left.localeCompare(right),
  );
}

/** A few words that say which annotation a notice is about. */
function annotationLabel(annotation: Annotation): string {
  const text = (annotation.target?.quote?.exact ?? annotation.body)
    .replace(/!\[\[[^\]]*\]\]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!text) {
    return annotation.annotationType === "area" ? "An area highlight" : "An annotation";
  }
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
}
