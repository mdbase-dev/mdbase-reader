import { describe, expect, it } from "vitest";

import {
  matchTextQuote,
  resolveSearchQuote,
  textQuoteAt,
  textQuoteMatcher,
} from "./text-quote-match.js";

function matched(text: string, quote: Parameters<typeof matchTextQuote>[1]): string | null {
  const match = matchTextQuote(text, quote);
  return match ? text.slice(match.start, match.end) : null;
}

describe("matchTextQuote", () => {
  it("ignores whitespace, soft hyphens and zero-width characters", () => {
    expect(matched("Alpha beta\n\t gamma delta.", { exact: "beta gamma" })).toBe("beta\n\t gamma");
    // Block boundaries join text with or without whitespace, depending on the copy.
    expect(matched("ends here.Second paragraph", { exact: "here.\n  Second" })).toBe("here.Second");
    expect(matched("hyphen\u00adated word\u200b", { exact: "hyphenated word" })).toBe(
      "hyphen\u00adated word",
    );
  });

  it("uses context to choose between repeats and reports a tie as ambiguous", () => {
    const text = "first quote here; second quote there";
    expect(matchTextQuote(text, { exact: "quote" })?.ambiguous).toBe(true);
    const match = matchTextQuote(text, { exact: "quote", prefix: "second ", suffix: " there" });
    expect(match).toMatchObject({ start: 25, ambiguous: false });
    expect(
      matchTextQuote("see the model here. see the model here.", {
        exact: "the model",
        prefix: "see ",
        suffix: " here",
      })?.ambiguous,
    ).toBe(true);
  });

  it("accepts context that only partly agrees with this copy", () => {
    const text =
      "In the first study the model failed. After retraining, the model improved sharply.";
    const match = matchTextQuote(text, {
      exact: "the model",
      prefix: "Figure 2: accuracy by epoch. After retraining, ",
      suffix: " improved sharply in every trial.",
    });
    expect(match?.ambiguous).toBe(false);
    expect(text.slice(match?.end ?? 0)).toBe(" improved sharply.");
  });

  it("finds a passage when the copies differ inside it", () => {
    // The reading copy dropped a button label and a hidden span the live page still has.
    const live =
      "A third paragraph with an inline Show definition glossary toggle, and lots more text. " +
      "Fourth paragraph that is visually hidden text HIDDEN continues here, with commas.";
    const button = matchTextQuote(live, {
      exact: "A third paragraph with an inline  glossary toggle, and lots more text.",
    });
    expect(button).toMatchObject({ approximate: true, ambiguous: false });
    expect(live.slice(button?.start, button?.end)).toBe(
      "A third paragraph with an inline Show definition glossary toggle, and lots more text.",
    );
    expect(matched(live, { exact: "visually hidden text continues here" })).toBe(
      "visually hidden text HIDDEN continues here",
    );
  });

  it("does not approximate short or unrelated quotations", () => {
    expect(matchTextQuote("an ordinary sentence", { exact: "ordinary sentinel" })).toBeNull();
    expect(
      matchTextQuote("The committee approved the budget on Tuesday afternoon.", {
        exact: "The committee rejected every proposal from the minority.",
      }),
    ).toBeNull();
    expect(matchTextQuote("text", { exact: " \n" })).toBeNull();
  });

  it.each([
    ["Show definition 📖 ", ""],
    ["", "Show definition 📖 "],
    ["café\u00ad", "cafe\u0301"],
  ])("approximates edits between shared Unicode endpoints (%s → %s)", (saved, original) => {
    const head = "東京 📖 — Observations include «";
    const tail = "» in the café study.";
    const text = `First. ${head}${saved}${tail} Next.`;
    const quote = { exact: `${head}${original}${tail}`, prefix: "First. ", suffix: " Next." };
    const start = "First. ".length;
    const end = text.indexOf(" Next.");
    expect(matchTextQuote(text, quote)).toEqual({
      start,
      end,
      approximate: true,
      ambiguous: false,
    });
    expect(textQuoteMatcher(text, "range")(quote)).toMatchObject({ start, end });
  });

  it("enforces the one-sided edit limit, including at the boundary", () => {
    const opening = "0123456789abcdefghijklmnopqr"; // 28 UTF-16 units
    const quote = { exact: `${opening}XXXX` }; // floor(32 / 8) = 4 allowed edits
    expect(matchTextQuote(`${opening}YYYY`, quote)).toMatchObject({
      start: 0,
      end: 32,
      approximate: true,
    });
    expect(matchTextQuote(`0123456789abcdefghijklmnopqZYYYY`, quote)).toBeNull();
    expect(matchTextQuote(`${opening}YYY`, quote)).toBeNull();
  });

  it("prefers the approximate occurrence with fewer edits even when context favors another", () => {
    const head = "Observations begin with the ";
    const tail = " area of the café courtyard.";
    const better = head + "orange" + tail;
    const text = `First: ${head}closed${tail} Second: ${better}`;
    const quote = { exact: head + "oranges" + tail, prefix: "First: " };
    expect(matchTextQuote(text, quote)).toEqual({
      start: text.indexOf(better),
      end: text.length,
      approximate: true,
      ambiguous: false,
    });
  });

  it("keeps the length estimate for very long candidate comparisons", () => {
    const head = "The archived transcript begins here.";
    const tail = "It ends with a signed conclusion.";
    const passage = head + "x".repeat(2100) + tail;
    const quote = { exact: head + "y".repeat(2101) + tail };
    expect(matchTextQuote(passage, quote)).toEqual({
      start: 0,
      end: passage.length,
      approximate: true,
      ambiguous: false,
    });
  });

  it("recomputes the approximation for each quote and document revision", () => {
    const quote = { exact: "A distinctive beginning café 📖 a definite ending." };
    const first = "A distinctive beginning hidden label café 📖 a definite ending.";
    const second = "A distinctive beginning café 📖 a different label definite ending.";
    const firstMatch = textQuoteMatcher(first);
    const secondMatch = textQuoteMatcher(second);
    expect(firstMatch(quote)).toMatchObject({ start: 0, end: first.length, approximate: true });
    expect(firstMatch({ exact: "" })).toBeNull();
    expect(secondMatch(quote)).toMatchObject({ start: 0, end: second.length, approximate: true });
    expect(firstMatch(quote)).toMatchObject({ end: first.length });
    expect(textQuoteMatcher("")(quote)).toBeNull();
  });

  it("keeps surrogate pairs intact", () => {
    expect(matched("Read 📖 patiently.", { exact: "📖 patiently" })).toBe("📖 patiently");
  });

  it.each([
    ["a  📖\u00ad b  📖 b", { exact: "📖 b" }],
    ["aaaaa", { exact: "aa", prefix: "a", suffix: "a" }],
    ["first quote and second quote", { exact: "quote", prefix: "second " }],
    ["first quote and second quote", { exact: "quote", prefix: "the second " }],
    ["a distinctive inside phrase follows", { exact: "distinctive phrase follows" }],
    ["missing", { exact: " " }],
    ["missing", { exact: "absent" }],
  ] as const)("paints the same range as the scored matcher in %s", (text, quote) => {
    const match = matchTextQuote(text, quote);
    const range = textQuoteMatcher(text, "range")(quote);
    if (match) {
      expect(range).toMatchObject({ start: match.start, end: match.end });
    } else {
      expect(range).toBeNull();
    }
  });

  it("keeps the original UTF-16 range when repeated placements start using the index", () => {
    const text = "some text ".repeat(5000) + "left 📖\u00ad story right; another 📖 story";
    const place = textQuoteMatcher(text, "range");
    const quote = { exact: "📖 story", prefix: "left ", suffix: " right" };
    const start = text.indexOf("📖");
    for (let count = 0; count < 20; count++) {
      expect(place(quote)).toEqual({ start, end: start + "📖\u00ad story".length });
    }
    expect(place({ exact: "missing" })).toBeNull();
  });

  it("locates many quotations in one prepared text", () => {
    const match = textQuoteMatcher("one two three");
    expect([match({ exact: "one" })?.start, match({ exact: "three" })?.start]).toEqual([0, 8]);
  });
});

describe("textQuoteAt", () => {
  it("records the passage with up to 64 characters of context on each side", () => {
    expect(textQuoteAt("before quotation after", 7, 16)).toEqual({
      exact: "quotation",
      prefix: "before ",
      suffix: " after",
    });
    expect(textQuoteAt("x".repeat(100) + "quote", 100, 105).prefix).toHaveLength(64);
    expect(textQuoteAt("quote", 0, 5)).toEqual({ exact: "quote" });
  });
});

describe("resolveSearchQuote", () => {
  it("refuses ambiguous and approximate matches, but resolves context-proven repeats", () => {
    expect(
      resolveSearchQuote("repeated phrase repeated phrase", { exact: "repeated phrase" }),
    ).toBeNull();
    expect(
      resolveSearchQuote("This changed distinctive passage", {
        exact: "This original distinctive passage",
      }),
    ).toBeNull();
    expect(
      resolveSearchQuote("First repeated phrase. Second repeated phrase.", {
        exact: "repeated phrase",
        prefix: "Second ",
        suffix: ".",
      })?.start,
    ).toBe(30);
  });
});
