import { Capacitor, CapacitorHttp } from "@capacitor/core";

/**
 * A `fetch` for Reader's own web services (`/api/capture`) from the native
 * shells. The app's pages are served by the shell itself: on Android the
 * WebView answers its own https host from the app bundle, and iOS pages run on
 * `capacitor://`, which the service's same-origin guard refuses. Requests go
 * through the native HTTP client to the deployment origin instead, stating that
 * origin as a same-origin page there would.
 */
export function nativeServiceFetch(deploymentOrigin: string): typeof fetch {
  const origin = new URL(deploymentOrigin).origin;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const target = new URL(`${url.pathname}${url.search}`, origin);
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    headers["origin"] = origin;
    headers["sec-fetch-site"] = "same-origin";
    const text =
      request.method === "GET" || request.method === "HEAD" ? undefined : await request.text();
    // The native clients serialise JSON bodies themselves; hand them the value.
    const body =
      text !== undefined && request.headers.get("content-type")?.startsWith("application/json")
        ? (JSON.parse(text) as unknown)
        : text;
    throwIfAborted(request.signal);
    const response = await CapacitorHttp.request({
      url: target.href,
      method: request.method,
      headers,
      ...(body === undefined ? {} : { data: body }),
      responseType: "arraybuffer",
    });
    // The native request cannot be cancelled; drop its result instead.
    throwIfAborted(request.signal);
    // Android reads an error response's body as text, not base64.
    const textBody = Capacitor.getPlatform() === "android" && response.status >= 400;
    return new Response(responseBytes(response.data, textBody), {
      status: response.status,
      headers: new Headers(response.headers),
    });
  };
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
}

/**
 * `arraybuffer` bodies cross the native bridge base64-encoded, except that both
 * platforms hand over a JSON body already parsed, and Android hands over an
 * error body as text.
 */
export function responseBytes(data: unknown, text = false): Uint8Array<ArrayBuffer> {
  if (typeof data !== "string" || text) {
    const body =
      typeof data === "string"
        ? data
        : data === undefined || data === null
          ? ""
          : JSON.stringify(data);
    return new TextEncoder().encode(body);
  }
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
