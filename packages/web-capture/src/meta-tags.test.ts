import { expect, it } from "vitest";

import { all } from "./meta-tags.js";

it("reads metadata in requested key order and preserves repeated and Unicode values", () => {
  const meta = new Map([
    ["citation_author", ["Élodie", "", "東京", "Élodie"]],
    ["dc.creator", ["Cafe\u0301"]],
  ]);
  expect(all(meta, "absent", "dc.creator", "citation_author", "dc.creator")).toEqual([
    "Cafe\u0301",
    "Élodie",
    "",
    "東京",
    "Élodie",
    "Cafe\u0301",
  ]);
});

it("returns independent results and reads current page ranges after updates", () => {
  const ends = ["12"];
  const meta = new Map([["citation_lastpage", ends]]);
  const before = all(meta, "citation_lastpage");
  ends.push("29");
  meta.set("prism.endingpage", ["ix"]);
  const after = all(meta, "citation_lastpage", "prism.endingpage");
  after.pop();
  expect(before).toEqual(["12"]);
  expect(after).toEqual(["12", "29"]);
  expect(all(meta, "prism.endingpage")).toEqual(["ix"]);
  expect(all(meta, "citation_lastpage")).toEqual(ends);
  expect(after).not.toBe(ends);
});

it("handles empty requests, unknown keys and sparse value lists", () => {
  const sparse: string[] = [];
  sparse[3] = "iv";
  const meta = new Map([
    ["pages", sparse],
    ["empty", []],
  ]);
  expect(all(meta)).toEqual([]);
  expect(all(meta, "missing", "empty")).toEqual([]);
  expect(all(meta, "pages")).toEqual(["iv"]);
});

it("collects all values from a large set of keys", () => {
  const keys = Array.from({ length: 10000 }, (_, index) => String(index));
  const meta = new Map(keys.map((key) => [key, [key]] as const));
  expect(all(meta, ...keys)).toEqual(keys);
});
