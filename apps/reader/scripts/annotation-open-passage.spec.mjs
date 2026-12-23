import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { auditPdf } from "./reader-audit-documents.mjs";

// Show in document must win over the saved reading position when it opens a closed document
// (mdbase-reader#608). Asserted on the painted passage: the selected card, and at times the
// viewer's page number, were right while another page was on screen.
const root = resolve(import.meta.dirname, "..");
const article = `<article><h1>[test] Article</h1>${Array.from(
  { length: 60 },
  (_, index) => `<p>Paragraph ${index + 1} about patient attention and durable notes.</p>`,
).join("")}</article>`;

const pdfCase = (page, read) => ({
  name: `PDF page ${page} after reading page ${read}`,
  bytes: auditPdf(6),
  mediaType: "application/pdf",
  file: "[[files/reading.pdf]]",
  target: {
    quote: { exact: "Patient attention" },
    pdf: {
      pageIndex: page - 1,
      coordinateSpace: {
        profile: "embedpdf-selection-page-points-v1",
        box: "crop",
        origin: "top_left",
      },
      quadPoints: [[60, 110, 400, 110, 60, 130, 400, 130]],
    },
  },
  // EmbedPDF paints a highlight as a multiplied wash on its own page.
  passage: (view) => view.locator('[data-no-interaction] > [style*="multiply"]').first(),
  read: (view) =>
    view
      .locator("[data-reader-pdf-viewport]")
      .evaluate((pages, part) => pages.scrollTo(0, pages.scrollHeight * part), (read - 1) / 6),
});
const cases = [
  pdfCase(1, 4),
  pdfCase(5, 6),
  {
    name: "an article after reading to its end",
    bytes: Buffer.from(article),
    mediaType: "text/html",
    file: "[[files/reading.html]]",
    target: { quote: { exact: "Paragraph 3 about patient attention" }, html: { css: "article" } },
    passage: (view) =>
      view.frameLocator("iframe.html-viewer:visible").getByText("Paragraph 3 about"),
    read: (view) =>
      view
        .frameLocator("iframe.html-viewer:visible")
        .locator("body")
        .evaluate((body) => body.ownerDocument.defaultView.scrollTo(0, body.scrollHeight)),
  },
];

let server;
let origin;
test.beforeAll(async () => {
  server = await createServer({ root, server: { host: "127.0.0.1", port: 0 } });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
});
test.afterAll(() => server?.close());

for (const { name, bytes, mediaType, file, target, passage, read } of cases) {
  test(`Show in document opens ${name}`, async ({ page }) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(20_000);
    const revision = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const document = { file, fileId: "reading", revision };
    const saved = [];
    let source = {
      collectionId: "audit",
      id: "reading",
      path: "sources/reading.md",
      title: "[test] Reading",
      creators: [],
      tags: [],
      frontmatter: {},
      body: "",
      recordRevision: "rev-1",
      documents: [{ ...document, mediaType, role: "primary" }],
    };
    const annotation = {
      collectionId: "audit",
      id: "linked",
      sourceId: source.id,
      source: "[[sources/reading]]",
      path: "annotations/linked.md",
      recordRevision: "rev-1",
      createdAt: "2026-09-01T00:00:00Z",
      annotationType: "highlight",
      color: "yellow",
      tags: [],
      body: "[test] Comment",
      document,
      target,
    };
    await page.route(`${origin}/__reader-audit/**`, (route) => {
      const endpoint = new URL(route.request().url()).pathname.slice("/__reader-audit/".length);
      if (endpoint === "library") return route.fulfill({ json: [source] });
      if (endpoint === "source/reading") {
        if (route.request().method() === "PUT") {
          const change = route.request().postDataJSON();
          saved.push(change.reading?.position);
          source = { ...source, ...change, recordRevision: `rev-${saved.length + 1}` };
        }
        return route.fulfill({ json: source });
      }
      if (endpoint === "document/reading") {
        return route.fulfill({
          body: bytes,
          contentType: mediaType,
          headers: { "X-File-Revision": revision },
        });
      }
      return endpoint.startsWith("annotations/")
        ? route.fulfill({ json: [annotation] })
        : route.fulfill({ status: 404 });
    });
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`${origin}/test-fixtures/audit-reader.html`);
    const passageInView = async () => {
      await expect(passage(page)).toBeInViewport();
      // A late resume would move the document after it first showed the passage.
      await page.waitForTimeout(1_500);
      await expect(passage(page)).toBeInViewport();
    };

    // Read elsewhere, long enough for the position to be saved, then close the document.
    await page.getByRole("row", { name: /\[test\] Reading/ }).press("Enter");
    await read(page);
    await expect(passage(page)).not.toBeInViewport();
    await expect.poll(() => saved.length, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1_500);
    await page
      .getByRole("tab", { name: /Reading/ })
      .locator(".reader-tab-close")
      .click();
    await expect(passage(page)).toHaveCount(0);

    await page
      .getByRole("group", { name: "Show", exact: true })
      .getByRole("button", { name: "Annotations", exact: true })
      .click();
    const card = page.locator('[data-annotation-id="linked"]:visible').first();
    const show = card.getByRole("button", { name: "Show in document", exact: true });
    await card.hover();
    await show.click();
    await passageInView();

    // The way back is to where reading stopped, which the passage came before.
    await page.getByRole("button", { name: "Back to reading position" }).click();
    await expect(passage(page)).not.toBeInViewport();

    // Control: the same card with the document already open.
    if (!(await card.isVisible())) {
      await page.getByRole("button", { name: "Toggle Notes panel" }).click();
    }
    await card.hover();
    await show.click();
    await passageInView();
  });
}
