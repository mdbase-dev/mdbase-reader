import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { auditPdf } from "./reader-audit-documents.mjs";

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });

test("an expanded annotation conflict fits in the default PDF Notes panel", async ({ page }) => {
  test.setTimeout(90_000);
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/__annotation-conflict/fixture.pdf") {
        return route.fulfill({ body: auditPdf(1), contentType: "application/pdf" });
      }
      return route.continue();
    });
    await page.goto(origin + "/test-fixtures/annotation-conflict-layout.html");
    await page.getByRole("row", { name: /Annotation fixture PDF/u }).press("Enter");
    await expect(page.getByLabel("PDF page text")).toContainText("Patient attention", {
      timeout: 30_000,
    });
    const notes = page.getByRole("complementary", { name: "Source workspace" });
    if (!(await notes.isVisible())) {
      await page.getByRole("button", { name: "Toggle Notes panel" }).click();
    }
    const list = notes.locator(".annotation-list");
    const editor = list.getByRole("group", { name: "Edit annotation" });
    const field = editor.getByRole("textbox");
    const openEditor = () => list.getByRole("button", { name: "Edit", exact: true }).click();
    const compare = editor.getByText("Compare collection version", { exact: true });
    const horizontalOverflow = () => list.evaluate((node) => node.scrollWidth - node.clientWidth);

    await test.step("an ordinary edit saves and fits without a conflict", async () => {
      await openEditor();
      await expect(field).toHaveValue("Original annotation");
      await field.fill("Ordinary annotation edit");
      await expect(editor.getByText("Saved", { exact: true })).toBeVisible();
      await expect(compare).toHaveCount(0);
      expect(await horizontalOverflow()).toBe(0);
      await editor.getByRole("button", { name: "Done", exact: true }).click();
      await expect(list.getByText("Ordinary annotation edit", { exact: true })).toBeVisible();
    });

    await openEditor();
    await expect(field).toHaveValue("Ordinary annotation edit");
    const collectionBody = [
      "A competing annotation edit with a line of prose long enough to wrap in the Notes panel.",
      "",
      "    Indented  annotation text",
      `https://example.invalid/${"unbroken".repeat(14)}`,
    ].join("\n");
    await field.fill("My local annotation edit");
    await page.evaluate((body) => globalThis.editAnnotationElsewhere(body), collectionBody);
    await expect(compare).toBeVisible();
    await expect(field).toHaveValue("My local annotation edit");
    await compare.click();

    const comparison = editor.locator("details[open] pre");
    await expect(comparison).toBeVisible();
    expect(await comparison.textContent()).toBe(collectionBody);
    expect(await horizontalOverflow()).toBe(0);
    const help = editor.getByText(
      "This annotation changed elsewhere. Your version is kept until you choose.",
      { exact: true },
    );
    const panel = await list.boundingBox();
    for (const item of [
      help,
      comparison,
      editor.getByRole("button", { name: "Keep mine", exact: true }),
      editor.getByRole("button", { name: "Use theirs", exact: true }),
      editor.getByRole("button", { name: "Discard changes", exact: true }),
    ]) {
      await expect(item).toBeVisible();
      const bounds = await item.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(panel.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(panel.x + panel.width);
    }
    // Inspect rendered text, since a correctly sized <pre> can still clip its longest line.
    expect(
      await comparison.evaluate((node) => ({
        whitespace: globalThis.getComputedStyle(node).whiteSpace,
        overflow: node.scrollWidth - node.clientWidth,
      })),
    ).toEqual({ whitespace: "pre-wrap", overflow: 0 });
  } finally {
    await server.close();
  }
});
