import { isHtml } from "./document-media.js";

import type { Annotation } from "@mdbase-reader/core";

/**
 * Whether Reader can show the annotation's passage. In a web copy a quotation is enough, because
 * the passage is found by its text; that is all the browser extension saves. Elsewhere a
 * quotation or a human-written page label alone is not a navigable selector.
 */
export function hasPassageAnchor({
  target,
  document,
}: Pick<Annotation, "target" | "document">): boolean {
  return Boolean(
    target?.pdf ??
    target?.epub ??
    target?.html ??
    target?.position ??
    (target?.quote?.exact && document && isHtml("", document.file)),
  );
}
