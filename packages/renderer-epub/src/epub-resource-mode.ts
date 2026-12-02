let mode: "service-worker" | "memory" = "service-worker";

/**
 * Hold publication resources in page memory rather than behind the EPUB
 * service worker. For native shells, whose WebViews do not run that worker for
 * the app's own origin; the web app keeps the worker. Call before opening an
 * EPUB.
 */
export function holdEpubResourcesInMemory(): void {
  mode = "memory";
}

export function epubResourceMode(): "service-worker" | "memory" {
  return mode;
}
