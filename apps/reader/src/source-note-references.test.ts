import { annotationId, collectionId, dateTime, sourceId } from "@mdbase-reader/core";
import { readerI18n } from "@mdbase-reader/i18n";
import { describe, expect, it } from "vitest";

import {
  sourceNoteCitationCandidates,
  sourceNoteWikiCandidates,
} from "./source-note-references.js";

const collection = collectionId("reading");
const source = {
  collectionId: collection,
  id: sourceId("dostoevsky"),
  path: "sources/crime.md",
  title: "Crime and Punishment",
  creators: ["Fyodor Dostoevsky"],
  tags: [],
  documents: [],
  citation: {
    id: "dostoevsky1914",
    type: "book",
    title: "Crime and Punishment",
    author: [{ family: "Dostoevsky", given: "Fyodor" }],
    issued: { "date-parts": [[1914]] },
  },
} as const;

describe("source note references", () => {
  it("preserves source order, repeated paths, literal suffixes, and current source details", () => {
    expect(sourceNoteWikiCandidates([], [])).toEqual([]);
    const rows = Array.from({ length: 10000 }, (_, i) => ({
      ...source,
      id: sourceId(String(i)),
      path: i % 2 ? "東京/📚.MD" : "Cafe\u0301.md",
      title: "章 " + String(i),
      creators: [] as string[],
      publication: "",
    }));
    const before = sourceNoteWikiCandidates(rows, []);
    expect(before).toEqual(
      rows.map((row, i) => ({
        label: row.title,
        path: i % 2 ? row.path : "Cafe\u0301",
        detail: "",
        kind: "Source",
      })),
    );
    const changed = { ...source, title: "新版", creators: ["Éva", "陳"] };
    expect(sourceNoteWikiCandidates([changed], [])[0]).toMatchObject({
      label: "新版",
      detail: "Éva, 陳",
    });
  });

  it("uses the active catalogue on each projection", async () => {
    const rows = [{ ...source, creators: [] }];
    try {
      expect(sourceNoteWikiCandidates(rows, [])[0]).toMatchObject({
        kind: "Source",
        detail: "Library source",
      });
      await readerI18n.selectLocale("de");
      expect(sourceNoteWikiCandidates(rows, [])[0]).toMatchObject({
        kind: "Quelle",
        detail: "Bibliotheksquelle",
      });
    } finally {
      await readerI18n.selectLocale("en");
    }
  });

  it("offers source links, annotations, and citations", () => {
    const annotations = [
      {
        collectionId: collection,
        id: annotationId("attention"),
        sourceId: source.id,
        source: "[[dostoevsky]]",
        annotationType: "note",
        tags: [],
        body: "Attention",
        createdAt: dateTime("2026-08-13T00:00:00.000Z"),
      },
    ] as const;

    expect(
      sourceNoteWikiCandidates(
        [source, { ...source, path: "annotations/attention.md" }],
        annotations,
      ).map(({ path }) => path),
    ).toEqual(["annotations/attention", "sources/crime"]);
    expect(sourceNoteCitationCandidates([source])).toEqual([
      {
        id: "dostoevsky1914",
        label: "Crime and Punishment",
        detail: "Fyodor Dostoevsky",
        display: "Dostoevsky 1914",
      },
    ]);
  });
});
