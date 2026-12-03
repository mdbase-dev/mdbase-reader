// eslint-disable-next-line no-restricted-imports -- This entry contains the Wasm URL and resource hint only.
import { prefetchPdfium } from "@mdbase-reader/renderer-pdf/pdfium";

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

/** Warm static PDF code while the library is idle. The document and worker open on demand. */
export function warmLibraryPdfRenderer(
  sources: readonly Pick<SourceSummary, "documents">[],
): (() => void) | undefined {
  if (!sources.length || typeof window.requestIdleCallback !== "function") {
    return undefined;
  }
  const idle = window.requestIdleCallback(() => {
    const { connection } = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    // A visible window the person is using elsewhere is not an idle library visit.
    if (
      connection?.saveData ||
      connection?.effectiveType === "slow-2g" ||
      document.hidden ||
      !document.hasFocus()
    ) {
      return;
    }
    if (sources.some(({ documents: [first] }) => first && isPdf(first.mediaType, first.file))) {
      PdfViewerSurface.preload();
      prefetchPdfium();
    }
  });
  return () => window.cancelIdleCallback(idle);
}
