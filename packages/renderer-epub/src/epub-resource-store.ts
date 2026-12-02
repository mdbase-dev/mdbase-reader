import { t } from "@lingui/core/macro";

import { EpubArchive } from "./epub-archive.js";
import { buildEpubManifest, type PreparedEpubManifest } from "./epub-manifest.js";
import {
  deleteMemoryPublicationResource,
  putMemoryPublicationResource,
} from "./epub-memory-resources.js";
import { epubResourceUrl } from "./epub-path.js";
import { epubResourceMode } from "./epub-resource-mode.js";

const CACHE_NAME = "mdbase-reader-epub-v1";
const RESOURCE_PREFIX = "/__mdbase-reader/epub/";
const WORKER_PATH = "/reader-epub-sw.js";
const EXTRACTION_CONCURRENCY = 6;

export interface PreparedEpubPublication {
  readonly manifest: Readonly<Record<string, unknown>>;
  readonly baseUrl: string;
  readonly packagePath: string;
  close(): Promise<void>;
}

/** Where an open publication's resources are held while it is shown. */
interface PublicationResourceLayer {
  put(url: string, resource: Blob, mediaType: string): Promise<void>;
  delete(url: string): Promise<unknown>;
}

const memoryLayer: PublicationResourceLayer = {
  put(url, resource, mediaType) {
    putMemoryPublicationResource(url, resource, mediaType);
    return Promise.resolve();
  },
  delete(url) {
    deleteMemoryPublicationResource(url);
    return Promise.resolve();
  },
};

async function openResourceLayer(): Promise<PublicationResourceLayer> {
  if (epubResourceMode() === "memory") {
    return memoryLayer;
  }
  await ensurePublicationWorker();
  const cache = await caches.open(CACHE_NAME);
  return {
    put: (url, resource, mediaType) => cache.put(url, resourceResponse(resource, mediaType)),
    delete: (url) => cache.delete(url),
  };
}

export async function prepareEpubPublication(blob: Blob): Promise<PreparedEpubPublication> {
  const sessionId = crypto.randomUUID();
  const baseUrl = new URL(`${RESOURCE_PREFIX}${sessionId}/`, location.href).href;
  // The archive and its manifest don't need the service worker. Wait for both
  // before publishing resources, including when one side fails.
  const [resources, publication] = await Promise.allSettled([
    openResourceLayer(),
    readPublication(blob, baseUrl),
  ]);
  if (publication.status === "rejected") {
    throw publication.reason;
  }
  const { archive, prepared } = publication.value;
  if (resources.status === "rejected") {
    await archive.close();
    throw resources.reason;
  }
  const cachedUrls: string[] = [];
  const layer = resources.value;
  try {
    await mapConcurrent(archive.entries, EXTRACTION_CONCURRENCY, async (entry) => {
      const mediaType = prepared.mediaTypes.get(entry.path) ?? mediaTypeForPath(entry.path);
      const resource = await archive.readBlob(entry.path, mediaType);
      const url = epubResourceUrl(baseUrl, entry.path);
      await layer.put(url, resource, mediaType);
      cachedUrls.push(url);
    });
    const manifestUrl = `${baseUrl}manifest.json`;
    const manifestBody = new Blob([JSON.stringify(prepared.manifest)], {
      type: "application/webpub+json",
    });
    await layer.put(manifestUrl, manifestBody, manifestBody.type);
    cachedUrls.push(manifestUrl);
    let closed = false;
    return {
      manifest: prepared.manifest,
      packagePath: prepared.packagePath,
      baseUrl,
      async close() {
        if (!closed) {
          closed = true;
          await Promise.all(cachedUrls.map((url) => layer.delete(url)));
          await archive.close();
        }
      },
    };
  } catch (reason) {
    try {
      await Promise.all(cachedUrls.map((url) => layer.delete(url)));
    } finally {
      await archive.close();
    }
    throw reason;
  }
}

async function readPublication(
  blob: Blob,
  baseUrl: string,
): Promise<{ archive: EpubArchive; prepared: PreparedEpubManifest }> {
  const archive = await EpubArchive.open(blob);
  try {
    return { archive, prepared: await buildEpubManifest(archive, baseUrl) };
  } catch (reason) {
    await archive.close();
    throw reason;
  }
}

async function ensurePublicationWorker(): Promise<void> {
  if (!("serviceWorker" in navigator) || !("caches" in globalThis)) {
    throw new Error(
      t({ message: "This browser cannot provide the isolated EPUB resource layer." }),
    );
  }
  const registration = await navigator.serviceWorker.register(WORKER_PATH, { scope: "/" });
  await navigator.serviceWorker.ready;
  if (navigator.serviceWorker.controller) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      navigator.serviceWorker.removeEventListener("controllerchange", onController);
      reject(
        new Error(
          t({ message: "The EPUB resource layer could not take control of this Reader tab." }),
        ),
      );
    }, 8_000);
    function onController(): void {
      window.clearTimeout(timeout);
      navigator.serviceWorker.removeEventListener("controllerchange", onController);
      resolve();
    }
    navigator.serviceWorker.addEventListener("controllerchange", onController);
    if (navigator.serviceWorker.controller) {
      onController();
      return;
    }
    const worker = registration.active ?? registration.waiting ?? registration.installing;
    worker?.postMessage("claim-reader-clients");
  });
}

function resourceResponse(resource: Blob, mediaType: string): Response {
  const headers = new Headers({
    "cache-control": "no-store",
    "content-length": String(resource.size),
    "content-type": mediaType,
    "x-content-type-options": "nosniff",
  });
  return new Response(resource, { headers });
}

function mediaTypeForPath(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase();
  return MEDIA_TYPES[extension ?? ""] ?? "application/octet-stream";
}

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  html: "text/html; charset=utf-8",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  ncx: "application/x-dtbncx+xml",
  opf: "application/oebps-package+xml",
  otf: "font/otf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  xhtml: "application/xhtml+xml",
  xml: "application/xml",
};

async function mapConcurrent<Value>(
  values: readonly Value[],
  concurrency: number,
  task: (value: Value) => Promise<void>,
): Promise<void> {
  let index = 0;
  // Wait for every helper to stop writing before the caller removes partial results.
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) {
        const value = values[index];
        index += 1;
        if (value !== undefined) {
          await task(value);
        }
      }
    }),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
}
