import {
  documentKey as fileKey,
  highlightColorKey,
  highlightColorKeys,
  type Annotation,
  type HighlightColorKey,
  type SourceId,
  type SourceSummary,
} from "@mdbase-reader/core";

import { annotationBodyContent } from "./annotation-body-content.js";
export type AnnotationFilter = "all" | "comments" | "highlight" | "area" | "note" | "bookmark";
export function browseAnnotations(
  annotations: readonly Annotation[],
  query: string,
  filter: AnnotationFilter,
  order: "document" | "newest",
): Annotation[] {
  return searchAnnotationIndex(indexAnnotations(annotations, order), query, filter);
}

/** Search text is normalized on demand and reused for subsequent queries. */
interface AnnotationSearchEntry {
  readonly annotation: Annotation;
  readonly source: SourceSummary | undefined;
  text?: string;
}
/**
 * `sources` is given when the list covers many sources: search then also matches a source's
 * title and authors, and document order keeps each source's annotations together, by title.
 */
export function indexAnnotations(
  annotations: readonly Annotation[],
  order: "document" | "newest",
  sources?: ReadonlyMap<SourceId, SourceSummary>,
): AnnotationSearchEntry[] {
  const title = (annotation: Annotation): string =>
    sources?.get(annotation.sourceId)?.title ?? annotation.source;
  return [...annotations]
    .sort(
      order === "newest"
        ? (a, b) => b.createdAt.localeCompare(a.createdAt)
        : sources
          ? (a, b) =>
              sectionOrder.compare(title(a), title(b)) ||
              a.sourceId.localeCompare(b.sourceId) ||
              compareDocumentOrder(a, b)
          : compareDocumentOrder,
    )
    .map((annotation) => ({ annotation, source: sources?.get(annotation.sourceId) }));
}

export function searchAnnotationIndex(
  index: ReturnType<typeof indexAnnotations>,
  query: string,
  filter: AnnotationFilter,
): Annotation[] {
  const search = query.trim().toLocaleLowerCase();
  if (filter === "comments") {
    return searchComments(index, search);
  }
  return index
    .filter(
      (entry) =>
        (filter === "all" || entry.annotation.annotationType === filter) &&
        (!search || (entry.text ??= annotationSearchText(entry)).includes(search)),
    )
    .map(({ annotation }) => annotation);
}

// The list rebuilds its index when annotations change, including edits to a comment.
const commentsByIndex = new WeakMap<
  readonly AnnotationSearchEntry[],
  readonly AnnotationSearchEntry[]
>();

function commentEntries(index: readonly AnnotationSearchEntry[]): readonly AnnotationSearchEntry[] {
  let comments = commentsByIndex.get(index);
  if (!comments) {
    comments = index.filter(({ annotation }) =>
      Boolean(annotationBodyContent(annotation.body).note.trim()),
    );
    commentsByIndex.set(index, comments);
  }
  return comments;
}

function searchComments(index: readonly AnnotationSearchEntry[], search: string): Annotation[] {
  const comments = commentEntries(index);
  if (!search) {
    return comments.map(({ annotation }) => annotation);
  }
  const matches: Annotation[] = [];
  for (const entry of comments) {
    if ((entry.text ??= annotationSearchText(entry)).includes(search)) {
      matches.push(entry.annotation);
    }
  }
  return matches;
}

function annotationSearchText({ annotation, source }: AnnotationSearchEntry): string {
  return [
    annotation.body,
    annotation.target?.quote?.exact,
    annotation.locator?.label,
    ...annotation.tags,
    ...(source ? [source.title, ...source.creators] : []),
  ]
    .join(" ")
    .toLocaleLowerCase();
}

/** A palette colour to list, or "" for any colour. */
export type AnnotationColorFilter = "" | HighlightColorKey;

/**
 * Whether an annotation shows in a colour: highlights and other passages do, missing or unknown
 * colours as yellow; a hex colour from another app matches no palette colour.
 */
export function annotationMatchesColor(
  annotation: Annotation,
  color: AnnotationColorFilter,
): boolean {
  if (!color) {
    return true;
  }
  return annotationPaletteColor(annotation) === color;
}

function annotationPaletteColor(annotation: Annotation): HighlightColorKey | null {
  return annotation.annotationType === "highlight" || annotation.target?.quote
    ? highlightColorKey(annotation.color)
    : null;
}

export function countAnnotationColors(
  index: readonly AnnotationSearchEntry[],
  filter: AnnotationFilter,
): ReadonlyMap<HighlightColorKey, number> {
  const counts = new Map<HighlightColorKey, number>();
  for (const color of highlightColorKeys) {
    counts.set(color, 0);
  }
  const entries =
    filter === "all"
      ? index
      : filter === "comments"
        ? commentEntries(index)
        : index.filter(({ annotation }) => annotation.annotationType === filter);
  for (const { annotation } of entries) {
    const color = annotationPaletteColor(annotation);
    if (color) {
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  }
  return counts;
}
function annotationDocumentKey(annotation: Annotation): string {
  const document = annotation.document;
  return document ? `${fileKey(document)}@${document.revision}` : "@";
}
interface Position {
  readonly kind: number;
  readonly section: string;
  readonly offset: number;
}
function position(annotation: Annotation): Position {
  const target = annotation.target;
  if (target?.pdf) {
    const pdf = target.pdf;
    const y = pdf.quadPoints[0]?.[1] ?? 0;
    return {
      kind: 0,
      section: `${String(pdf.pageIndex)}/${pdf.coordinateSpace.profile}/${pdf.coordinateSpace.origin}`,
      offset: pdf.coordinateSpace.origin === "top_left" ? y : -y,
    };
  }
  if (target?.position?.kind === "pdf") {
    // A page bookmark sorts before the page's passages.
    return { kind: 0, section: String(target.position.pageIndex), offset: 0 };
  }
  if (target?.epub) {
    return { kind: 1, section: target.epub.cfi.replace(/\[[^\]]*\]/gu, ""), offset: 0 };
  }
  if (target?.textPosition) {
    return {
      kind: 2,
      section: `${target.textPosition.basis.profile}/${target.textPosition.basis.hash}`,
      offset: target.textPosition.start,
    };
  }
  return { kind: 3, section: "", offset: 0 };
}
const sectionOrder = new Intl.Collator(undefined, { numeric: true });
function compareDocumentOrder(a: Annotation, b: Annotation): number {
  // Offsets are only comparable inside the same file, revision and coordinate basis.
  // Most passages in one source name exactly the same file and revision. Only differing
  // spellings need the canonical key (wikilinks, aliases and Unicode folding).
  if (a.document?.file !== b.document?.file || a.document?.revision !== b.document?.revision) {
    const documents = annotationDocumentKey(a).localeCompare(annotationDocumentKey(b));
    if (documents !== 0) {
      return documents;
    }
  }
  const ap = position(a),
    bp = position(b);
  return (
    ap.kind - bp.kind ||
    sectionOrder.compare(ap.section, bp.section) ||
    ap.offset - bp.offset ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}
