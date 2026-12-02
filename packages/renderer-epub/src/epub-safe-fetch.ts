import { t } from "@lingui/core/macro";

import { publicationFetch, requestUrl } from "./epub-memory-resources.js";
import { inlinePublicationResources } from "./epub-resource-inlining.js";

import type { FetchImplementation } from "@readium/shared";

const ACTIVE_ELEMENTS = "script, iframe, frame, frameset, object, embed, form, base";
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "xlink:href",
  "poster",
  "data",
  "action",
  "formaction",
]);
const ACTIVE_URL_PREFIXES = [
  "javascript:",
  "vbscript:",
  "data:text/html",
  "data:application/xhtml+xml",
];
const MAX_ACTIVE_URL_PREFIX_LENGTH = Math.max(...ACTIVE_URL_PREFIXES.map(({ length }) => length));

export const safePublicationFetch: FetchImplementation = async (input, init) => {
  const response = await publicationFetch(input, init);
  if (!response.ok || (init?.method ?? "GET").toUpperCase() === "HEAD") {
    return response;
  }
  const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "text/html" && mediaType !== "application/xhtml+xml") {
    return response;
  }
  const publication = sanitizePublicationDocument(await response.text(), mediaType);
  // A response held in page memory has no URL of its own.
  await inlinePublicationResources(publication, response.url || requestUrl(input));
  const sanitized = new XMLSerializer().serializeToString(publication);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.set("content-type", `${mediaType}; charset=utf-8`);
  return new Response(sanitized, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export function sanitizePublicationMarkup(markup: string, mediaType: string): string {
  return new XMLSerializer().serializeToString(sanitizePublicationDocument(markup, mediaType));
}

function sanitizePublicationDocument(markup: string, mediaType: string): Document {
  const document = new DOMParser().parseFromString(markup, parserMediaType(mediaType));
  if (document.querySelector("parsererror")) {
    throw new Error(t({ message: "EPUB content document contains invalid markup." }));
  }
  document.querySelectorAll(ACTIVE_ELEMENTS).forEach((element) => element.remove());
  document.querySelectorAll("meta[http-equiv]").forEach((element) => {
    if (element.getAttribute("http-equiv")?.toLowerCase() === "refresh") {
      element.remove();
    }
  });
  document.querySelectorAll("link[rel]").forEach((element) => {
    const relations = element.getAttribute("rel")?.toLowerCase().split(/\s+/u) ?? [];
    if (relations.some((relation) => UNSAFE_LINK_RELATIONS.has(relation))) {
      element.remove();
    }
  });
  document.querySelectorAll("*").forEach((element) => sanitizeElement(element));
  return document;
}

function sanitizeElement(element: Element): void {
  if (!element.hasAttributes()) {
    return;
  }
  for (const attribute of element.getAttributeNames()) {
    const name = attribute.toLowerCase();
    if (
      name.startsWith("on") ||
      name === "srcdoc" ||
      name === "ping" ||
      (URL_ATTRIBUTES.has(name) && unsafeActiveUrl(element.getAttribute(attribute)?.trim() ?? ""))
    ) {
      element.removeAttribute(attribute);
    }
  }
}

function unsafeActiveUrl(value: string): boolean {
  let compact = "";
  // Only the scheme and media type can match. A data URL can contain megabytes after them.
  for (
    let index = 0;
    index < value.length && compact.length < MAX_ACTIVE_URL_PREFIX_LENGTH;
    index += 1
  ) {
    if (value.charCodeAt(index) > 32) {
      compact += value.charAt(index);
    }
  }
  compact = compact.toLowerCase();
  return ACTIVE_URL_PREFIXES.some((prefix) => compact.startsWith(prefix));
}

function parserMediaType(mediaType: string): DOMParserSupportedType {
  return mediaType === "application/xhtml+xml" ? "application/xhtml+xml" : "text/html";
}

const UNSAFE_LINK_RELATIONS = new Set([
  "dns-prefetch",
  "modulepreload",
  "preconnect",
  "prefetch",
  "preload",
  "prerender",
]);
