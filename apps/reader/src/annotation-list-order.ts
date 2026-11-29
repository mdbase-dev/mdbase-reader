import {
  documentKey as fileKey,
  highlightColorKey,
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
  hasComment?: boolean;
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
  const matches: Annotation[] = [];
  for (const entry of index) {
    const passed =
      filter === "all" ||
      (filter === "comments" ? entryHasComment(entry) : entry.annotation.annotationType === filter);
    if (passed && (!search || (entry.text ??= annotationSearchText(entry)).includes(search))) {
      matches.push(entry.annotation);
    }
  }
  return matches;
}

export function annotationFilterCounts(
  index: ReturnType<typeof indexAnnotations>,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  let comments = 0;
  for (const entry of index) {
    const type = entry.annotation.annotationType;
    counts.set(type, (counts.get(type) ?? 0) + 1);
    comments += Number(entryHasComment(entry));
  }
  counts.set("all", index.length);
  counts.set("comments", comments);
  return counts;
}

function entryHasComment(entry: AnnotationSearchEntry): boolean {
  return (entry.hasComment ??= Boolean(annotationBodyContent(entry.annotation.body).note.trim()));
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
  return (
    (annotation.annotationType === "highlight" || Boolean(annotation.target?.quote)) &&
    highlightColorKey(annotation.color) === color
  );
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
const documentOrderKeys = new WeakMap<
  Annotation,
  { readonly file: string; readonly at: Position }
>();

function documentOrderKey(annotation: Annotation): {
  readonly file: string;
  readonly at: Position;
} {
  let key = documentOrderKeys.get(annotation);
  if (!key) {
    key = { file: annotationDocumentKey(annotation), at: position(annotation) };
    documentOrderKeys.set(annotation, key);
  }
  return key;
}

function compareDocumentOrder(a: Annotation, b: Annotation): number {
  // Offsets are only comparable inside the same file, revision and coordinate basis.
  const left = documentOrderKey(a);
  const right = documentOrderKey(b);
  const ap = left.at;
  const bp = right.at;
  return (
    left.file.localeCompare(right.file) ||
    ap.kind - bp.kind ||
    sectionOrder.compare(ap.section, bp.section) ||
    ap.offset - bp.offset ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}
