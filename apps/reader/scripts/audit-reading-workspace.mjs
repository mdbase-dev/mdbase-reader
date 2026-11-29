import { searchSources } from "./audit-source-search.mjs";
import { expect } from "@playwright/test";

const shellKey = "mdbase-reader:shell:v1:test-reader-audit";

/** The default reading workspace: the Sources sidebar stays until the reader closes it, type
 * settings reach the page, reading mode and panel shortcuts work from inside the document, and
 * highlights get markers. */
export async function auditReadingWorkspace(page, { screenshot }) {
  const completed = [];
  await page.evaluate((key) => localStorage.removeItem(key), shellKey);
  await page.reload();
  const navigator = page.getByRole("complementary", { name: "Sources sidebar" });
  await expect(navigator).toBeVisible();

  await searchSources(page, "Research 0001");
  await page.getByRole("option", { name: /^\[test\] Research 0001/u }).click();
  await expect(page.locator(".mdbase-command-palette")).toBeHidden();
  const frame = page.frameLocator("iframe.html-viewer:visible");
  await expect(frame.locator("#p0")).toBeVisible({ timeout: 30000 });
  // Nothing hides the sidebar for the reader: it goes and comes back only when asked to.
  await expect(navigator).toBeVisible();
  const sourcesButton = page.getByRole("button", { name: "Toggle Sources sidebar" });
  await sourcesButton.click();
  await expect(navigator).toBeHidden();
  await page.getByRole("tab", { name: "All sources" }).click();
  await expect(navigator).toBeHidden();
  await page.getByRole("tab", { name: "[test] Research 0001", exact: true }).click();
  await sourcesButton.click();
  await expect(navigator).toBeVisible();
  completed.push("Sources sidebar stays while reading and only the reader opens or closes it");

  const size = () =>
    frame
      .locator("body")
      .evaluate((body) => body.ownerDocument.defaultView.getComputedStyle(body).fontSize);
  const before = await size();
  await page.locator(".header-display-trigger").click();
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Narrow", exact: true }).click();
  await expect.poll(size).not.toBe(before);
  await page.keyboard.press("Escape");
  completed.push("Text size and line length apply to the open saved page");

  await frame.locator("#p2").click();
  await page.keyboard.press("Control+.");
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-chrome-hidden", "", {
    timeout: 5000,
  });
  await screenshot("reading-mode");
  await frame.locator("#p2").press("Escape");
  await expect(page.getByRole("button", { name: "Maximize document" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await frame.locator("#p2").press("Control+Shift+Backslash");
  await expect(page.getByRole("complementary", { name: "Source workspace" })).toBeVisible();
  completed.push("Reading mode and panel shortcuts work with focus inside the document");

  await frame.locator("#p3").evaluate((element) => {
    const doc = element.ownerDocument;
    const range = doc.createRange();
    range.setStart(element.firstChild, 0);
    range.setEnd(element.firstChild, 40);
    const selection = doc.defaultView.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    doc.dispatchEvent(new doc.defaultView.PointerEvent("pointerup", { bubbles: true }));
  });
  const composer = page.getByRole("toolbar", { name: "Selected text" });
  await composer.getByRole("button", { name: /^Highlight Yellow\b/ }).click();
  await expect(composer).toHaveCount(0);
  const marker = frame.locator("[data-mdbase-reader='margin'] > span");
  await expect(marker).toHaveCount(1);
  await marker.click();
  await expect(page.locator(".annotation-card.is-selected")).toBeVisible();
  await expect(page.locator(".annotation-card.is-selected")).not.toContainText(/anchor/iu);
  await screenshot("margin-marker");
  completed.push("A new highlight gets a margin marker that selects its card");

  await frame.locator("#p2").click();
  await page.keyboard.press("Control+.");
  const shell = page.locator(".reader-shell");
  await expect(shell).toHaveAttribute("data-chrome-hidden", "", { timeout: 5000 });
  // With a mouse the top edge brings the header back, so a click in the page leaves it away.
  await frame.locator("#p8").click();
  await page.waitForTimeout(300);
  await expect(shell).toHaveAttribute("data-chrome-hidden", "");
  await frame.locator("#p3").click({ position: { x: 30, y: 8 } });
  await page
    .getByRole("toolbar", { name: "Highlight" })
    .getByRole("button", { name: "Comment on highlight" })
    .click();
  // The comment's panel is beside the document, and nothing else has come back with it.
  const notesPanel = page.getByRole("complementary", { name: "Source workspace" });
  const restore = page.getByRole("button", { name: "Restore document panes" });
  await expect(notesPanel).toBeVisible();
  await expect(navigator).toBeHidden();
  await expect(restore).toHaveAttribute("aria-pressed", "true");
  await screenshot("maximized-comment");
  // These fixtures have no comment editor to close; choosing the highlight ends the edit too.
  await frame.locator("#p3").click({ position: { x: 30, y: 8 } });
  await expect(notesPanel).toBeHidden();
  await expect(restore).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  // Asking for a side panel outright is asking for the panes back.
  await frame.locator("#p8").press("Control+Shift+Backslash");
  await expect(notesPanel).toBeVisible();
  await expect(navigator).toBeVisible();
  await expect(page.getByRole("button", { name: "Maximize document" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  completed.push("A maximized document stays maximized while it is highlighted and commented on");

  await page.getByRole("tab", { name: "All sources" }).click();
  await expect(page.getByRole("columnheader", { name: "Annotations" })).toBeVisible();
  completed.push("The library counts annotations per source");
  return completed;
}
