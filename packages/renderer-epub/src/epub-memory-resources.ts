/**
 * Publication resources held in this page's memory instead of the service
 * worker's cache. Native shells use this: iOS WKWebView runs no service worker
 * for its `capacitor://` app origin, and the Android shell's local asset server
 * answers its own origin. Every EPUB resource Reader shows is read through
 * `publicationFetch` (Readium's fetcher and the resource inliner), and content
 * documents are moved into blob URLs, so no request needs to reach a network or
 * worker for resources of an open publication.
 */

interface MemoryResource {
  readonly body: Blob;
  readonly mediaType: string;
}

const resources = new Map<string, MemoryResource>();

export function putMemoryPublicationResource(url: string, body: Blob, mediaType: string): void {
  resources.set(resourceKey(url), { body, mediaType });
}

export function deleteMemoryPublicationResource(url: string): void {
  resources.delete(resourceKey(url));
}

/** The resource's response, or null when this page holds no resource at that URL. */
export function memoryPublicationResponse(url: string, method = "GET"): Response | null {
  const resource = resources.get(resourceKey(url));
  if (!resource) {
    return null;
  }
  const headers = new Headers({
    "cache-control": "no-store",
    "content-length": String(resource.body.size),
    "content-type": resource.mediaType,
    "x-content-type-options": "nosniff",
  });
  return new Response(method.toUpperCase() === "HEAD" ? null : resource.body, { headers });
}

/** `fetch` that answers resources of publications held in memory first. */
export async function publicationFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const held = memoryPublicationResponse(requestUrl(input), method);
  return held ?? fetch(input, init);
}

export function requestUrl(input: RequestInfo | URL): string {
  if (input instanceof Request) {
    return input.url;
  }
  return input instanceof URL ? input.href : new URL(input, location.href).href;
}

function resourceKey(value: string): string {
  const url = new URL(value, location.href);
  url.search = "";
  url.hash = "";
  return url.href;
}
