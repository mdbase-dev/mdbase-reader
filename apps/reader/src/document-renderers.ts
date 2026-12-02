import { isEpub, isHtml, isPdf } from "./document-media.js";
import { lazyFeature } from "./lazy-feature.js";

import type { SourceSummary } from "@mdbase-reader/core";

export const PdfViewerSurface = lazyFeature(
  async () => ({ default: (await import("@mdbase-reader/renderer-pdf")).PdfViewerSurface }),
  "the PDF renderer",
);
export const EpubViewerSurface = lazyFeature(
  async () => ({ default: (await import("@mdbase-reader/renderer-epub")).EpubViewerSurface }),
  "the EPUB renderer",
);
export const HtmlViewerSurface = lazyFeature(
  async () => ({ default: (await import("@mdbase-reader/renderer-html")).HtmlViewerSurface }),
  "the HTML renderer",
);

/** The selected/restored document's renderer starts downloading alongside its bytes. */
export function preloadDocumentRenderer(mediaType: string, file: string): void {
  if (isPdf(mediaType, file)) {
    PdfViewerSurface.preload();
  } else if (isEpub(mediaType, file)) {
    EpubViewerSurface.preload();
  } else if (isHtml(mediaType, file)) {
    HtmlViewerSurface.preload();
  }
}

/** Use an idle turn of the focused library to load code only. The viewer owns
 * its worker and document bytes once a reader opens a PDF. */
export function warmLibraryPdfRenderer(
  sources: readonly Pick<SourceSummary, "documents">[],
): (() => void) | undefined {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (!sources.length || connection?.saveData || typeof window.requestIdleCallback !== "function") {
    return undefined;
  }
  const idle = window.requestIdleCallback(() => {
    if (sources.some(({ documents: [first] }) => first && isPdf(first.mediaType, first.file))) {
      PdfViewerSurface.preload();
    }
  });
  return () => window.cancelIdleCallback(idle);
}
