// @vitest-environment happy-dom
import { sourceId, type SourceSummary, type SourceTextSearchMatch } from "@mdbase-reader/core";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LibraryNoteMatches } from "./LibraryNoteMatches.js";
import { createRoot } from "./testing/i18n.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const id = sourceId("s1");
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function openMatch(match: Partial<SourceTextSearchMatch>): unknown[] {
  const onOpen = vi.fn();
  const found = { sourceId: id, ...match } as SourceTextSearchMatch;
  act(() =>
    root.render(
      <LibraryNoteMatches
        search={{ query: "marsh", matches: new Map([[id, found]]), problem: null }}
        sources={[{ id, title: "Estuary", creators: [] } as unknown as SourceSummary]}
        onOpen={onOpen}
      />,
    ),
  );
  act(() => host.querySelector<HTMLButtonElement>("li button")!.click());
  return onOpen.mock.lastCall as unknown[];
}

it("opens an annotation match at the annotation whose text it shows", () => {
  expect(
    openMatch({
      kinds: ["annotation"],
      passages: [{ kind: "annotation", path: "annotations/a.md", text: "The marsh" }],
    }),
  ).toEqual([id, "annotations", "annotations/a.md"]);
});

it("opens a note match at the source note, with no annotation to show", () => {
  expect(
    openMatch({
      kinds: ["source-note", "annotation"],
      passages: [{ kind: "source-note", path: "sources/estuary.md", text: "On the marsh" }],
    }),
  ).toEqual([id, "note", undefined]);
});
