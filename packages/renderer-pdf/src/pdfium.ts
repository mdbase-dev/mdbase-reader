/** Absolute URL so the blob worker and metadata reader use the same packaged asset. */
export const PDFIUM_WASM_URL = new URL("@embedpdf/pdfium/pdfium.wasm", import.meta.url).href;
