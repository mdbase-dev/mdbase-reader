import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";

import { expect, test } from "@playwright/test";

// A cold eligible visit to the production build: the idle PDFium hint and the
// offline-shell installer must share one download (mdbase-reader#518).
const dist = resolve(process.env.READER_DIST ?? resolve(import.meta.dirname, "../dist"));
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
};

test("a cold eligible visit downloads PDFium once", async ({ browser }) => {
  test.setTimeout(120_000);
  const pdfium = [];
  // Like Reader's host: validators on every file and must-revalidate on PDFium.
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://127.0.0.1");
    let file = join(dist, decodeURIComponent(pathname));
    if (!file.startsWith(dist + "/") || !(await stat(file).catch(() => undefined))?.isFile()) {
      file = join(dist, "index.html");
    }
    const body = await readFile(file);
    const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`;
    const isPdfium = /\/pdfium[^/]*\.wasm$/u.test(pathname);
    const headers = {
      "Content-Type": types[extname(file)] ?? "application/octet-stream",
      "Cache-Control": isPdfium ? "public, max-age=0, must-revalidate" : "no-cache",
      ETag: etag,
    };
    const status = request.headers["if-none-match"] === etag ? 304 : 200;
    if (isPdfium) pdfium.push({ status, purpose: request.headers["sec-purpose"] ?? null });
    response.writeHead(status, headers);
    response.end(status === 200 ? body : undefined);
  });
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  const context = await browser.newContext({ serviceWorkers: "allow" });
  try {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/?preview=1`);
    await page.getByText("An anthology of attention", { exact: true }).first().waitFor();
    // The hint is issued on idle; the shell is complete once it controls the page.
    await expect.poll(() => pdfium.some(({ purpose }) => purpose === "prefetch")).toBe(true);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
      timeout: 90_000,
    });
    expect(pdfium.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(pdfium.length).toBeGreaterThanOrEqual(2);
  } finally {
    await context.close();
    server.close();
  }
});
