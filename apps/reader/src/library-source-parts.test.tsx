// @vitest-environment happy-dom
import { sourceId, sourcePartMaxDepth } from "@mdbase-reader/core";
import { act, type JSX } from "react";
import { describe, expect, it, vi } from "vitest";

import { libraryPartKey, librarySourceParts } from "./library-source-parts.js";
import { LibraryPartDisclosure } from "./LibraryPartDisclosure.js";
import { applyLibraryViewConfiguration, defaultLibraryView } from "./mdbase-library-views.js";
import { partSource } from "./source-parts.fixtures.js";
import { createRoot } from "./testing/i18n.js";

const book = partSource("Book");
const chapter = partSource("Chapter", "Book");
const section = partSource("Section", "Chapter");
const all = [chapter, book, section];

describe("library source parts", () => {
  it("keeps an empty match list even when the library has relationships", () => {
    const matches = [] as const;
    const collapsed = new Set([book.id]);
    const result = librarySourceParts(matches, all, collapsed, true, false);
    expect(result.sources).toBe(matches);
    expect(result.rowFor(book.id)).toEqual({ depth: 0, expanded: false, expandable: false });
  });

  it("reuses sorted standalone matches and keeps their treegrid metadata", () => {
    const other = partSource("Other");
    const matches = [other, book];
    const result = librarySourceParts(matches, all, new Set([book.id]), false, false);
    expect(result.sources).toBe(matches);
    expect(result.nested).toBe(false);
    expect(result.rowFor(other.id)).toEqual({ depth: 0, expanded: true, expandable: false });
    expect(result.rowFor(book.id)).toEqual({ depth: 0, expanded: false, expandable: false });
  });
  it("nests independently sorted parts, supports collapse, and keeps filtered-out parents' children at root", () => {
    const nested = librarySourceParts(all, all, new Set(), false, true);
    expect(nested.sources.map(({ id }) => id)).toEqual([book.id, chapter.id, section.id]);
    expect(nested.rowFor(section.id)?.depth).toBe(2);
    // Only a view that shows parts under a book keeps room for their disclosures.
    expect(nested.nested).toBe(true);
    expect(librarySourceParts(all, all, new Set(), true, true).nested).toBe(false);
    expect(librarySourceParts(all, all, new Set([book.id]), false, true).sources).toEqual([book]);
    const orphanedByFilter = librarySourceParts([chapter], all, new Set([book.id]), false, true);
    expect(orphanedByFilter.sources).toEqual([chapter]);
    expect(orphanedByFilter.rowFor(chapter.id)).toMatchObject({ depth: 0, context: "in Book" });
  });
  it("shows books and chapters as independent search hits, including book context", () => {
    const config = defaultLibraryView.configuration;
    const hits = applyLibraryViewConfiguration(all, {
      ...config,
      filter: { ...config.filter, query: "Book" },
    });
    expect(hits.map(({ id }) => id).sort((a, b) => a.localeCompare(b))).toEqual(
      [book.id, chapter.id].sort((a, b) => a.localeCompare(b)),
    );
    const flat = librarySourceParts(hits, all, new Set([book.id]), true, true);
    expect(flat.sources).toHaveLength(2);
    expect(flat.sources).toEqual(hits);
    expect(flat.rowFor(book.id)).toEqual({ depth: 0, expanded: false, expandable: false });
    expect(flat.rowFor(chapter.id)).toEqual({
      depth: 0,
      context: "in Book",
      expanded: true,
      expandable: false,
    });
  });

  it("uses fresh parent summaries when the library or match snapshot changes", () => {
    const japaneseBook = { ...book, title: "東京 — Café" };
    const renamed = { ...book, title: "Cafe\u0301 — 京都" };
    const matches = [chapter];
    const previous = librarySourceParts(matches, [japaneseBook], new Set(), true, true);
    const current = librarySourceParts(matches, [renamed], new Set(), true, true);
    expect(previous.rowFor(chapter.id)?.context).toBe("in 東京 — Café");
    expect(current.rowFor(chapter.id)?.context).toBe("in Cafe\u0301 — 京都");
    const nested = librarySourceParts([chapter, renamed], [japaneseBook], new Set(), false, true);
    expect(nested.sources).toEqual([renamed, chapter]);
    expect(nested.rowFor(chapter.id)).toMatchObject({ depth: 1, context: "in Cafe\u0301 — 京都" });

    const moved = { ...chapter, partOf: sourceId("missing") };
    const afterMove = librarySourceParts([renamed, moved], [japaneseBook], new Set(), false, true);
    expect(afterMove.rowFor(renamed.id)?.expandable).toBe(false);
    expect(afterMove.rowFor(moved.id)).toMatchObject({
      depth: 0,
      diagnostic: "Missing parent — repair the part-of link",
    });
    expect(afterMove.rowFor(sourceId("outside"))).toBeUndefined();
  });

  it("rechecks a standalone array after replacing a match in place", () => {
    const before = [partSource(chapter.id), book];
    const collapsed = new Set([book.id]);
    expect(librarySourceParts(before, before, collapsed, false, true).sources).toBe(before);
    expect(librarySourceParts(before, before, collapsed, true, true).sources).toBe(before);
    before[0] = chapter;
    const result = librarySourceParts(before, before, collapsed, false, true);
    expect(result.sources).toEqual([book]);
    expect(result.rowFor(book.id)?.expandable).toBe(true);
  });

  it("never hides cycles, unresolved relations, missing parents or partial coverage", () => {
    const a = partSource("a", "b");
    const b = partSource("b", "a");
    const missing = partSource("orphan", "missing");
    const ambiguous = {
      ...chapter,
      relations: [
        { relation: "part-of", target: "[[a]]" },
        { relation: "part-of", target: "[[b]]" },
      ],
    };
    const sources = [a, b, missing, ambiguous];
    const rows = librarySourceParts(sources, sources, new Set([a.id, b.id]), false, true);
    expect(rows.sources).toHaveLength(4);
    expect(rows.rowFor(a.id)?.diagnostic).toContain("cycle");
    expect(rows.rowFor(missing.id)?.diagnostic).toContain("Missing parent");
    expect(rows.rowFor(ambiguous.id)?.diagnostic).toContain("[[b]]");
    expect(
      librarySourceParts([missing], [missing], new Set(), false, false).rowFor(missing.id)
        ?.diagnostic,
    ).toContain("partial");
  });
  it("keeps self-links and over-deep chains visible, and counts duplicate links as one parent", () => {
    const relation = { relation: "part-of", target: "[[Book]]" };
    const duplicateLinks = {
      ...chapter,
      relations: [relation, { relation: "related", target: "[[Other]]" }, relation],
    };
    const unresolved = { ...partSource("未解決"), relations: [relation] };
    const self = partSource("self", "self");
    const chain = Array.from({ length: sourcePartMaxDepth + 1 }, (_, index) =>
      partSource(`depth-${String(index)}`, index === 0 ? book.id : `depth-${String(index - 1)}`),
    );
    const sources = [duplicateLinks, unresolved, self, book, ...chain];
    const { rowFor } = librarySourceParts(sources, sources, new Set(), false, true);
    expect(rowFor(chapter.id)).toMatchObject({ depth: 1, context: "in Book" });
    expect(rowFor(chapter.id)?.diagnostic).toBeUndefined();
    expect(rowFor(unresolved.id)?.diagnostic).toMatch(/unresolved.*\[\[Book\]\]/iu);
    expect(rowFor(self.id)?.diagnostic).toContain("self-reference");
    expect(rowFor(sourceId(`depth-${String(sourcePartMaxDepth - 1)}`))?.depth).toBe(
      sourcePartMaxDepth,
    );
    expect(rowFor(sourceId(`depth-${String(sourcePartMaxDepth)}`))).toMatchObject({
      depth: 0,
      diagnostic: "Parent relation: depth-exceeded",
    });
  });

  it("preserves order and ranges in a 10,000-source library when collapsing a branch", () => {
    const range = { kind: "pages", start: 5, end: 8 } as const;
    const rangedChapter = {
      ...chapter,
      documents: chapter.documents.map((document) => ({ ...document, range })),
    };
    const standalone = Array.from({ length: 9_997 }, (_, index) =>
      partSource(`独立-${String(index)}`),
    );
    const matches = [section, ...standalone, rangedChapter, book];
    const visible = librarySourceParts(matches, matches, new Set(), false, true);
    expect(visible.sources.map(({ id }) => id)).toEqual(
      [...standalone, book, rangedChapter, section].map(({ id }) => id),
    );
    expect(visible.sources.at(-2)?.documents[0]?.range).toEqual(range);
    const collapsed = librarySourceParts(matches, matches, new Set([book.id]), false, true);
    expect(collapsed.sources.map(({ id }) => id)).toEqual(
      [...standalone, book].map(({ id }) => id),
    );
    expect(collapsed.rowFor(book.id)).toEqual({ depth: 0, expanded: false, expandable: true });
    expect(collapsed.rowFor(chapter.id)).toEqual({
      depth: 0,
      context: "in Book",
      expanded: false,
      expandable: false,
    });
  });

  it("implements treegrid left/right travel while disclosures retain native Tab, Space and Enter semantics", () => {
    const rowFor = librarySourceParts(all, all, new Set(), false, true).rowFor;
    expect(libraryPartKey("ArrowLeft", book, rowFor(book.id))).toBe("collapse");
    expect(libraryPartKey("ArrowRight", book, rowFor(book.id))).toBe("child");
    expect(libraryPartKey("ArrowLeft", section, rowFor(section.id))).toBe("parent");
    expect(
      libraryPartKey("ArrowRight", book, { depth: 0, expandable: true, expanded: false }),
    ).toBe("expand");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const toggle = vi.fn();
    function Harness(): JSX.Element {
      return <LibraryPartDisclosure source={book} row={rowFor(book.id)} onToggle={toggle} />;
    }
    act(() => root.render(<Harness />));
    const button = host.querySelector("button");
    expect(button?.getAttribute("aria-expanded")).toBe("true");
    button?.focus();
    expect(document.activeElement).toBe(button);
    act(() => button?.click());
    expect(toggle).toHaveBeenCalledOnce();
    act(() => root.unmount());
    host.remove();
  });
});
