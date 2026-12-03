/** Absolute URL so the blob worker and metadata reader use the same packaged asset. */
export const PDFIUM_WASM_URL = new URL("@embedpdf/pdfium/pdfium.wasm", import.meta.url).href;

export function prefetchPdfium(): void {
  if (document.head.querySelector(`link[rel="prefetch"][href="${PDFIUM_WASM_URL}"]`)) {
    return;
  }
  const hint = document.createElement("link");
  hint.rel = "prefetch";
  hint.as = "fetch";
  hint.href = PDFIUM_WASM_URL;
  // Match the worker's CORS fetch with same-origin credentials and empty integrity.
  hint.crossOrigin = "anonymous";
  hint.fetchPriority = "low";
  hint.referrerPolicy = "no-referrer";
  document.head.append(hint);
}
