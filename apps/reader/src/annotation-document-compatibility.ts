import { sameDocument } from "@mdbase-reader/core";

import type { Annotation } from "@mdbase-reader/core";
import type { ReadingSurface } from "@mdbase-reader/reading-surface";

/** A stale HTML position can only be recovered by checking its quotation on the opened file. */
export function needsHtmlQuotation(annotation: Annotation, surface: ReadingSurface): boolean {
  return (
    surface.kind === "html" &&
    Boolean(annotation.target?.html && annotation.target.quote?.exact) &&
    annotation.document !== undefined &&
    annotation.document.revision !== surface.document.document.revision
  );
}

/**
 * PDF geometry remains attached to a stable file across incremental saves, native annotations,
 * metadata edits, and other byte-only revisions. HTML quotations can be relocated in the
 * current document by the HTML renderer. EPUB CFIs remain version-specific: following a stale
 * CFI without checking its text could silently lead to the wrong passage. A PDF bookmark names
 * only a page, which likewise survives byte-only revisions.
 */
export function annotationMatchesSurface(annotation: Annotation, surface: ReadingSurface): boolean {
  const target = annotation.document;
  if (!target) {
    return true;
  }
  if (!sameDocument(target, surface.document.document)) {
    return false;
  }
  return (
    Boolean(annotation.target?.pdf) ||
    annotation.target?.position?.kind === "pdf" ||
    needsHtmlQuotation(annotation, surface) ||
    target.revision === surface.document.document.revision
  );
}
