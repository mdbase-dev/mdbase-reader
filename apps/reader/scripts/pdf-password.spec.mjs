import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { installLocalPdfium } from "./audit-local-pdfium.mjs";

test("a protected PDF stays open for password entry and renders after retry", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  const server = await createServer({
    root: resolve(import.meta.dirname, ".."),
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const source = {
      collectionId: "audit",
      id: "locked",
      path: "sources/locked.md",
      title: "Locked PDF",
      creators: [],
      tags: [],
      body: "",
      frontmatter: {},
      recordRevision: "rev-1",
      documents: [
        {
          fileId: "pdf",
          file: "[[file.pdf]]",
          revision: "sha256:abcdef",
          role: "primary",
          mediaType: "application/pdf",
        },
      ],
    };
    await installLocalPdfium(context);
    await page.route(origin + "/__reader-audit/**", (route) => {
      const endpoint = new URL(route.request().url()).pathname;
      if (endpoint.endsWith("/library")) return route.fulfill({ json: [source] });
      if (endpoint.endsWith("/source/locked")) return route.fulfill({ json: source });
      if (endpoint.endsWith("/document/pdf"))
        return route.fulfill({
          path: resolve(import.meta.dirname, "fixtures/password-protected.pdf"),
          contentType: "application/pdf",
        });
      return route.fulfill({ json: [] });
    });
    await page.goto(origin + "/test-fixtures/audit-reader.html");
    await page.getByRole("row", { name: /Locked PDF/ }).press("Enter");
    const viewer = page.locator(".pdf-viewer:visible");
    const password = viewer.locator('input[type="password"]');
    await expect(password).toBeVisible({ timeout: 20_000 });
    await password.fill("incorrect");
    await password.press("Enter");
    await expect(viewer.getByText(/Incorrect password\. Please check/i)).toBeVisible();
    await password.fill("reader-fixture");
    await password.press("Enter");
    await expect(page.getByLabel("PDF page text")).toContainText("Patient attention", {
      timeout: 10_000,
    });
    await expect(password).toHaveCount(0);
  } finally {
    await server.close();
  }
});
