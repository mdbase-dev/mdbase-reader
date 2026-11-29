import {
  annotationId,
  matchTextQuote,
  textQuoteAt,
  collectionId,
  dateTime,
  sourceId,
  type Annotation,
  type SourceSummary,
} from "@mdbase-reader/core";
import { expect, it } from "vitest";

import {
  annotationFromOtherSource,
  annotationGroupHeadings,
  unlocatedGroupLabel,
} from "./annotation-groups.js";
import { annotationMatchesColor } from "./annotation-list-order.js";
import { seededIndex } from "./state-machine.test-fixtures.js";
const book = sourceId("book");
const chapter = sourceId("chapter");
const base: Annotation = {
  id: annotationId("a"),
  collectionId: collectionId("c"),
  sourceId: book,
  source: "[[book]]",
  annotationType: "highlight",
  body: "> Passage",
  tags: [],
  createdAt: dateTime("2026-01-01T00:00:00Z"),
};
function onPage(id: string, pageIndex: number, owner = book): Annotation {
  return {
    ...base,
    id: annotationId(id),
    sourceId: owner,
    source: `[[${owner}]]`,
    target: {
      pdf: {
        pageIndex,
        coordinateSpace: { profile: "test", origin: "top_left", box: "crop" },
        quadPoints: [[0, 0, 10, 0, 0, 10, 10, 10]],
      },
    },
  };
}
const comment: Annotation = { ...base, id: annotationId("comment"), annotationType: "note" };
const sources = [{ id: chapter, title: "Chapter 2", documents: [] }] as unknown as SourceSummary[];

it("names a source only when it differs from the open one", () => {
  expect(annotationFromOtherSource(onPage("a", 0), book)).toBe(false);
  expect(annotationFromOtherSource(onPage("a", 0, chapter), book)).toBe(true);
  // Without a known open source there is nothing to compare against.
  expect(annotationFromOtherSource(onPage("a", 0, chapter), undefined)).toBe(false);
});

it("heads each run of cards on one page once", () => {
  const headings = annotationGroupHeadings(
    [onPage("a", 0), onPage("b", 0), onPage("c", 2)],
    book,
    sources,
  );
  expect(headings.map((heading) => heading?.label ?? null)).toEqual(["p. 1", null, "p. 3"]);
  expect(headings.every((heading) => !heading?.source)).toBe(true);
});

it("names another source in its run's heading and starts a new group when the source changes", () => {
  const headings = annotationGroupHeadings(
    [onPage("a", 4), onPage("b", 4, chapter), onPage("c", 4, chapter)],
    book,
    sources,
  );
  expect(headings[0]).toEqual({ label: "p. 5", source: null });
  expect(headings[1]).toMatchObject({ label: "p. 5", source: { title: "Chapter 2" } });
  expect(headings[2]).toBeNull();
});

it("gives cards without a passage their own heading once others have headings", () => {
  const headings = annotationGroupHeadings([onPage("a", 0), comment], book);
  expect(headings[1]?.label).toBe(unlocatedGroupLabel());
});

it("adds no headings when nothing has a usable location", () => {
  const page = {
    ...base,
    target: { html: { css: "p" }, quote: { exact: "A passage" } },
  };
  expect(annotationGroupHeadings([page, { ...comment }], book)).toEqual([null, null]);
});

it("notes a run of cards outside their chapter's pages once, on its first heading", () => {
  const document = {
    fileId: "file",
    file: "[[files/book.pdf]]",
    revision: "rev",
  } as unknown as NonNullable<Annotation["document"]>;
  const owners = [
    {
      id: chapter,
      title: "Chapter 2",
      documents: [{ ...document, range: { kind: "pages", start: 10, end: 19 } }],
    },
  ] as unknown as SourceSummary[];
  const inChapter = (id: string, pageIndex: number): Annotation => ({
    ...onPage(id, pageIndex, chapter),
    document,
  });
  const headings = annotationGroupHeadings(
    [inChapter("a", 12), inChapter("b", 21), inChapter("c", 21), inChapter("d", 22)],
    chapter,
    owners,
  );
  expect(headings.map((heading) => heading?.label ?? null)).toEqual([
    "p. 13",
    "p. 22",
    null,
    "p. 23",
  ]);
  expect(headings.map((heading) => heading?.outsideChapter ?? false)).toEqual([
    false,
    true,
    false,
    false,
  ]);
});

it("looks up owners once per library and retains the first title for a duplicate id", () => {
  let reads = 0;
  const owners = Array.from({ length: 100 }, (_, index) => ({
    ...sources[0]!,
    get id() {
      reads++;
      return sourceId(String(index));
    },
    title: String(index),
  }));
  const last = sourceId("99");
  const headings = annotationGroupHeadings(
    Array.from({ length: 100 }, (_, index) => onPage(String(index), index, last)),
    undefined,
    [...owners, { ...sources[0]!, id: last, title: "Duplicate" }],
    true,
  );
  expect(headings.every((heading) => heading?.source?.summary === owners.at(-1))).toBe(true);
  expect(reads).toBeLessThanOrEqual(2 * owners.length);
});

it.each([398, 1771])("regroups recoloured and edited passages after reload (seed %i)", (seed) => {
  const draw = seededIndex(seed);
  const model = Array.from({ length: 8 }, (_, i) => ({
    page: i % 2,
    part: false,
    pink: false,
    note: false,
  }));
  let cards = model.map((m, i) => onPage(String(i), m.page));
  for (let step = 0; step < 48; step++) {
    const i = draw(cards.length);
    const state = { page: draw(3), part: !!draw(2), pink: !!draw(2), note: !!draw(3) };
    model[i] = state;
    Object.assign(cards[i]!, onPage(String(i), state.page, state.part ? chapter : book), {
      annotationType: state.note ? "note" : "highlight",
      color: state.pink ? "pink" : "yellow",
      body: "Comment " + String(step),
    });
    if (step % 5 === 0) {
      cards = structuredClone(cards);
    }
    for (const color of ["", "pink", "yellow"] as const) {
      const visible = cards.filter((card) => annotationMatchesColor(card, color));
      const indices = model.flatMap((m, index) =>
        !color || (!m.note && color === (m.pink ? "pink" : "yellow")) ? [index] : [],
      );
      expect(visible.map((card) => Number(card.id))).toEqual(indices);
      const headings = annotationGroupHeadings(visible, book, sources);
      expect(headings.map((h) => h && [h.label, h.source?.title])).toEqual(
        indices.map((index, pos) => {
          const m = model[index]!;
          const prev = pos ? model[indices[pos - 1]!] : undefined;
          return prev?.page === m.page && prev.part === m.part
            ? null
            : ["p. " + String(m.page + 1), m.part ? "Chapter 2" : undefined];
        }),
      );
    }
  }
});

it.each([211, 398])(
  "keeps a repeated quote attached to its original passage across edits (seed %i)",
  (seed) => {
    const draw = seededIndex(seed);
    const passage = "café 東京";
    const original =
      "Earlier occurrence: " + passage + ". Selected occurrence: " + passage + " ends here.";
    const start = original.lastIndexOf(passage);
    let quote = textQuoteAt(original, start, start + passage.length);
    let prefix = "";
    let suffix = "";
    for (let step = 0; step < 24; step++) {
      if (draw(2)) {
        prefix += "Introduction " + String(step) + ". ";
      } else {
        suffix += " Afterword " + passage + ".";
      }
      if (step % 4 === 0) {
        quote = structuredClone(quote);
      }
      expect(matchTextQuote(prefix + original + suffix, quote)).toMatchObject({
        start: prefix.length + start,
        end: prefix.length + start + passage.length,
        ambiguous: false,
      });
    }
  },
);
