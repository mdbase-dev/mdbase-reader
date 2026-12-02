// @vitest-environment jsdom
import { matchTextQuote } from "@mdbase-reader/core";
import { expect, it } from "vitest";

import { htmlSelectionDraft, HtmlTargetLocator, locateHtmlTarget } from "./html-range.js";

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

it("restores a shifted positional highlight only while its passage is unique", () => {
  document.body.innerHTML = "<article><p>Opening</p><p>The chosen passage</p></article>";
  const paragraph = document.querySelectorAll("p")[1]!;
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const { target } = htmlSelectionDraft({ document, range, href, progression: 0 })!;
  const locator = new HtmlTargetLocator(document);
  try {
    expect(locator.locate(target)?.startContainer).toBe(paragraph.firstChild);
    const introduction = document.createElement("p");
    introduction.textContent = "Introduction";
    paragraph.before(introduction);
    expect(locator.locate(target)?.startContainer).toBe(paragraph.firstChild);
    expect(locateHtmlTarget(document, target)?.startContainer).toBe(paragraph.firstChild);

    paragraph.after(paragraph.cloneNode(true));
    expect(locator.locate(target)).toBeNull();
    expect(locateHtmlTarget(document, target)).toBeNull();
  } finally {
    locator.destroy();
  }
});

it.each(['[data-post-id="1"]', '[data-post-id="1"] > p:nth-of-type(1)'])(
  "keeps %s scoped to the selected post",
  (css) => {
    document.body.innerHTML =
      '<section data-post-id="1"><p>Introduction</p></section><section data-post-id="2"><p>The chosen passage</p></section>';
    const target = { html: { css }, quote: { exact: "The chosen passage" } };
    const locator = new HtmlTargetLocator(document);
    try {
      expect(locator.locate(target)).toBeNull();
      expect(locateHtmlTarget(document, target)).toBeNull();
    } finally {
      locator.destroy();
    }
  },
);

it("keeps duplicate, near-match and missing-post ranges unresolved on a revised file", () => {
  document.body.innerHTML =
    '<p id="first">The chosen passage</p><section data-post-id="kept"><p>The chosen passage</p></section>';
  const locator = new HtmlTargetLocator(document);
  const target = { quote: { exact: "The chosen passage" }, html: { css: "#first" } };
  try {
    expect(locator.locate(target)?.startContainer).toBe(
      document.querySelector("#first")?.firstChild,
    );
    expect(locator.locate(target, true)).toBeNull();
    const post = { ...target, html: { css: '[data-post-id="kept"]' } };
    expect(locator.locate(post, true)?.startContainer).toBe(
      document.querySelector("section p")?.firstChild,
    );
    document.querySelector("section")!.remove();
    expect(locator.locate(post, true)).toBeNull();
    document.querySelector("p")!.textContent = "The  chosen passage";
    expect(locator.locate(target, true)).toBeNull();
  } finally {
    locator.destroy();
  }
});
