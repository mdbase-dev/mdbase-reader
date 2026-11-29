import {
  annotationSourceValue,
  resolveAnnotationSources,
  stringField,
  type AnnotationLinkTargets,
} from "./annotation-source.js";
import { completeReaderPages } from "./repository-client.js";

import type { MdbaseClient, RecordView } from "@mdbase-dev/sdk";
import type { AnnotationListOptions, SourceId } from "@mdbase-reader/core";

/** A listed annotation and the source its `source` link reaches. */
export interface ListedAnnotation {
  readonly path: string;
  readonly source: SourceId;
  /** The record as listed: with its body only when the listing asked for bodies. */
  readonly record: RecordView;
}

/**
 * The most annotations in a page that carries their bodies: small enough that the first page
 * shows soon and a page stays well inside the replica's 1 MiB budget, which would otherwise
 * end it early.
 */
const bodyPage = 200;

/**
 * Every annotation with its resolved source, a page at a time. Annotations are listed with a
 * query that follows no link, then each page's `source` links go to the link resolver: a
 * link-following query is bounded by collection size and refuses past 1000 records.
 *
 * With `body`, each page carries whole annotations, so listing them takes a request per page
 * rather than one per annotation.
 */
export async function* annotationSourcePages(
  client: MdbaseClient,
  options: AnnotationListOptions,
  read: { readonly body?: boolean } = {},
): AsyncGenerator<ListedAnnotation[]> {
  if (options.paths?.size === 0) {
    return;
  }
  // Source IDs by record path and link targets by folder, shared by every page's resolution:
  // a listing's pages are read from one view of the collection.
  const ids = new Map<string, SourceId | undefined>();
  const links: AnnotationLinkTargets = new Map();
  const signal = options.signal ? { signal: options.signal } : {};
  for (const scope of annotationQueryScopes(options.paths)) {
    const selected = scope ? new Set(scope) : null;
    options.signal?.throwIfAborted();
    const query = {
      types: ["reader-annotation"],
      ...(scope
        ? { where: scope.map((path) => `file.path == ${JSON.stringify(path)}`).join(" || ") }
        : {}),
      ...(read.body ? { limit: bodyPage } : {}),
    };
    for await (const page of completeReaderPages(client, query, {
      ...signal,
      include: read.body ? { effective: true, body: true } : { effective: true },
    })) {
      const records = page.records.filter((record) => !selected || selected.has(record.path));
      const sources = await resolveAnnotationSources(
        client,
        records.map((record) => ({ path: record.path, reference: annotationSourceValue(record) })),
        signal,
        ids,
        links,
      );
      options.signal?.throwIfAborted();
      yield records.flatMap((record) =>
        listedAnnotation(record, sources.get(record.path), options.sourceIds),
      );
    }
  }
}

function annotationQueryScopes(paths?: ReadonlySet<string>): (string[] | null)[] {
  if (!paths) {
    return [null];
  }
  const listed = [...paths];
  const scopes: string[][] = [];
  for (let offset = 0; offset < listed.length; offset += 100) {
    scopes.push(listed.slice(offset, offset + 100));
  }
  return scopes;
}

function listedAnnotation(
  record: RecordView,
  source: SourceId | undefined,
  sourceIds?: ReadonlySet<SourceId>,
): ListedAnnotation[] {
  const fields = record.effective ?? record.frontmatter;
  return stringField(fields["id"]) && source && (!sourceIds || sourceIds.has(source))
    ? [{ path: record.path, source, record }]
    : [];
}
