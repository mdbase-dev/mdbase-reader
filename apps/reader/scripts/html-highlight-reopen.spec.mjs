import { resolve } from "node:path";

import { MemoryReplica } from "@mdbase-dev/sdk/testing";
import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { annotationFixture } from "./audit-annotation-fixture.mjs";

test("a saved HTML highlight follows a unique quotation after an SDK file replacement", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const sdk = await new MemoryReplica({ confirmDelayMs: 0 }).client();
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const path = "files/article.html";
    const quote = "The chosen passage.";
    const opening = "<p>" + "Opening<br>".repeat(100) + "</p>";
    const passage = `<p>${quote}</p>`;
    const article = (paragraphs) => `<article>${opening}${paragraphs}</article>`;
    const upload = async (paragraphs, options) => {
      const write = await sdk.files.upload(
        path,
        new TextEncoder().encode(article(paragraphs)),
        options,
      );
      await write.confirmed;
      return sdk.files.get(write.fileId);
    };
    let file = await upload(passage);
    const original = file;
    const annotation = annotationFixture([], () => false);
    await page.route(origin + "/__reader-audit/**", async (route) => {
      const endpoint = new URL(route.request().url()).pathname.slice("/__reader-audit/".length);
      const source = {
        collectionId: "audit",
        id: "essay",
        path: "sources/essay.md",
        title: "Essay",
        creators: [],
        tags: [],
        frontmatter: {},
        body: "",
        recordRevision: "rev-1",
        documents: [
          {
            file: `[[${path}]]`,
            fileId: original.id,
            revision: original.digest,
            mediaType: "text/html",
            role: "primary",
          },
        ],
      };
      if (endpoint === "library") return route.fulfill({ json: [source] });
      if (endpoint === "source/essay") return route.fulfill({ json: source });
      if (endpoint === "document/" + file.id) {
        return route.fulfill({
          body: Buffer.from(await sdk.files.download(file)),
          contentType: "text/html",
          headers: { "X-File-Revision": file.digest },
        });
      }
      if (endpoint.startsWith("annotations/")) {
        return annotation(endpoint.slice("annotations/".length), route.request(), (json) =>
          route.fulfill({ json }),
        );
      }
      return route.fulfill({ status: 404 });
    });

    await page.goto(origin + "/test-fixtures/audit-reader.html");
    await page.getByRole("row", { name: /Essay/ }).press("Enter");
    const frame = page.frameLocator("iframe.html-viewer:visible");
    const selected = frame.getByText(quote, { exact: true });
    await selected.evaluate((element) => {
      const doc = element.ownerDocument;
      const range = doc.createRange();
      range.selectNodeContents(element);
      doc.getSelection().removeAllRanges();
      doc.getSelection().addRange(range);
      doc.dispatchEvent(new doc.defaultView.PointerEvent("pointerup", { bubbles: true }));
    });
    await page
      .getByRole("toolbar", { name: "Selected text" })
      .getByRole("group", { name: "Highlight in a colour" })
      .getByRole("button")
      .first()
      .click();
    const painted = () =>
      frame
        .locator("body")
        .evaluate((body) =>
          [
            ...(body.ownerDocument.defaultView.CSS.highlights.get("reader-annotation-yellow") ??
              []),
          ].map((range) => [
            range.toString(),
            range.startContainer.parentElement.matches("p:nth-of-type(3)"),
          ]),
        );
    await expect.poll(painted).toEqual([[quote, false]]);
    const readNote = () =>
      page.evaluate(
        async () => (await (await fetch("/__reader-audit/annotations/essay")).json())[0],
      );
    const saved = await readNote();
    expect(saved.document.revision).toBe(original.digest);
    expect(saved.target.html.css).toMatch(/p:nth-of-type\(2\)$/);

    const introduction = "<p>Editor's introduction</p>";
    async function reopen(paragraphs) {
      const previous = file;
      file = await upload(paragraphs, { fileId: previous.id, ifRevision: previous.digest });
      expect(file.id).toBe(original.id);
      expect(file.digest).not.toBe(previous.digest);
      await page.reload();
      await expect(frame.locator("p").nth(1)).toBeAttached();
    }
    await reopen(introduction + passage);
    await expect.poll(painted).toEqual([[quote, true]]);
    const notes = page.getByRole("complementary", { name: "Source workspace" });
    if (!(await notes.isVisible()))
      await page.getByRole("button", { name: "Toggle Notes panel" }).click();
    const show = notes.getByRole("button", { name: "Show in document", exact: true });
    await frame
      .locator("body")
      .evaluate((body) => body.ownerDocument.defaultView.scrollTo({ top: 0, behavior: "instant" }));
    await expect(selected).not.toBeInViewport();
    await show.click();
    await expect(selected).toBeInViewport();
    expect(await readNote()).toEqual(saved);

    // One duplicate now occupies the original selector itself.
    await reopen(passage + introduction + passage);
    await expect(selected).toHaveCount(2);
    await show.click();
    await expect(page.locator(".annotation-compose-error")).toContainText(
      "Could not locate this passage",
    );
    expect(await painted()).toEqual([]);
    expect(await readNote()).toEqual(saved);
  } finally {
    sdk.close();
    await server.close();
  }
});
