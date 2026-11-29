import { sourceId, filterSources } from "@mdbase-reader/core";
import { describe, expect, it } from "vitest";

import { prepareFieldCondition } from "./library-conditions.js";
import { sortLibrarySources } from "./library-view-state.js";
import { seededIndex } from "./state-machine.test-fixtures.js";

import type { SourceSummary } from "@mdbase-reader/core";

const sources = [
  source("z", "Zebra", "Adams", 2022),
  source("a", "Alpha", "Zola", 2024),
  source("m", "Middle", "Baker", 2020),
];

describe("library view sorting", () => {
  it("sorts by title, creator, and publication year", () => {
    expect(sortLibrarySources(sources, "title", []).map(({ id }) => id)).toEqual(["a", "m", "z"]);
    expect(sortLibrarySources(sources, "creator", []).map(({ id }) => id)).toEqual(["z", "m", "a"]);
    expect(sortLibrarySources(sources, "published", []).map(({ id }) => id)).toEqual([
      "a",
      "z",
      "m",
    ]);
  });

  it("puts recently opened sources first", () => {
    expect(
      sortLibrarySources(sources, "recent", [sourceId("m"), sourceId("a")]).map(({ id }) => id),
    ).toEqual(["m", "a", "z"]);
  });
});

function source(id: string, title: string, creator: string, published: number): SourceSummary {
  return {
    collectionId: "collection" as SourceSummary["collectionId"],
    id: sourceId(id),
    path: `${id}.md`,
    title,
    creators: [creator],
    tags: [],
    published,
    documents: [],
  };
}

it.each([398, 9021])("keeps search, conditions and opposing sorts consistent (seed %i)", (seed) => {
  const draw = seededIndex(seed);
  const emptyFields = (): { course?: string; score?: number } => ({});
  const library = Array.from({ length: 16 }, (_, i) => ({
    ...source(String(i), "Café " + String(i).padStart(2, "0"), String(99 - i), 2024),
    properties: emptyFields(),
  }));
  const course = prepareFieldCondition({ key: "course", operator: "is", value: "東京" });
  const score = prepareFieldCondition({ key: "score", operator: "at-least", value: "2" });
  for (let step = 0; step < 64; step++) {
    const index = draw(library.length);
    const row = library[index]!;
    const properties = draw(4) === 0 ? {} : { course: draw(3) ? "東京" : "京都", score: draw(5) };
    library[index] = {
      ...row,
      properties,
      title: (draw(3) ? "Café " : "Thé ") + row.id.padStart(2, "0"),
    };
    const expected = library.filter(
      (r) =>
        r.title.startsWith("Café") &&
        r.properties.course === "東京" &&
        Number(r.properties.score) >= 2,
    );
    const matches = filterSources(library, "CAFÉ").filter((r) => course(r) && score(r));
    for (const sort of ["title", "creator"] as const) {
      const ordered = expected
        .map((r) => Number(r.id))
        .sort((a, b) => (sort === "title" ? a - b : b - a));
      expect(
        sortLibrarySources(matches, sort, []).map((r) => Number(r.id)),
        "step " + String(step),
      ).toEqual(ordered);
    }
  }
});
