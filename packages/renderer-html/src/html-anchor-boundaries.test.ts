// @vitest-environment jsdom
import { matchTextQuote } from "@mdbase-reader/core";
import { expect, it } from "vitest";

import { htmlSelectionDraft, HtmlTargetLocator } from "./html-range.js";

import type { TextSelectionDraft } from "@mdbase-reader/reading-surface";

const href = "https://example.test/article";

it.each([
  { seed: 19, left: "Café", right: "📚", whitespace: "\n\t" },
  { seed: 43, left: "שלום", right: "עולם", whitespace: "\u00a0" },
  { seed: 71, left: "مَرْحَبًا", right: "بالعالم", whitespace: "   " },
])(
  "reanchors a multi-node quote after synchronous edits (seed $seed)",
  ({ seed, left, right, whitespace }) => {
    const exact = `${left} ${right}`;
    document.body.innerHTML = `<main><p>${exact}</p><p id="original">Context ${String(seed)}: <b>${left}</b><i> ${right}</i> end.</p></main>`;
    const original = document.getElementById("original")!;
    const range = document.createRange();
    range.setStart(original.querySelector("b")!.firstChild!, 0);
    range.setEnd(original.querySelector("i")!.firstChild!, right.length + 1);
    const selection = htmlSelectionDraft({ document, range, href, progression: 0 });
    expect(selection?.target.quote.exact).toBe(exact);

    const locator = new HtmlTargetLocator(document);
    try {
      expect(locator.locate(selection!.target)?.toString()).toBe(exact);
      original.removeAttribute("id");
      original.id = "edited";
      original.innerHTML = `Context ${String(seed)}: <em>${left}</em>${whitespace}<strong>${right}</strong> end. Added sentence.`;
      const relocated = locator.locate(selection!.target);
      expect(relocated?.toString()).toBe(left + whitespace + right);
      expect(relocated?.startContainer).toBe(original.querySelector("em")!.firstChild);
      expect(relocated?.startOffset).toBe(0);
      expect(relocated?.endContainer).toBe(original.querySelector("strong")!.firstChild);
      expect(relocated?.endOffset).toBe(right.length);

      const contextFree = { quote: { exact } };
      expect(matchTextQuote(document.body.textContent, contextFree.quote)?.ambiguous).toBe(true);
      expect(locator.locate(contextFree)?.startContainer).toBe(
        document.querySelector("p")!.firstChild,
      );
    } finally {
      locator.destroy();
    }
  },
);

it("handles whitespace-only, collapsed and whole-body selections at node boundaries", () => {
  document.body.innerHTML = "<b>東京</b><i>   </i><em>📚</em>";
  const range = document.createRange();
  range.selectNodeContents(document.querySelector("i")!);
  const draft = (): TextSelectionDraft | null =>
    htmlSelectionDraft({ document, range, href, progression: 1 });
  expect(draft()).toBeNull();
  range.selectNodeContents(document.body);
  expect(draft()?.target.quote).toEqual({ exact: "東京   📚" });
  range.collapse(false);
  expect(draft()).toBeNull();
});
