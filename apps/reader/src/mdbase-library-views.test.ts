import { describe, expect, it } from "vitest";

import {
  isReaderSourcesView,
  applyLibraryViewConfiguration,
  buildLibraryView,
  defaultLibraryViewConfiguration,
  libraryViewConfiguration,
  type LibraryViewConfiguration,
} from "./mdbase-library-views.js";

import type { SourceSummary } from "@mdbase-reader/core";

describe("mdbase library views", () => {
  it("describes Reader configuration as an ordinary canonical mdbase view", () => {
    const frontmatter = buildLibraryView({
      name: "Reading queue",
      configuration: {
        ...defaultLibraryViewConfiguration,
        sortField: "published",
        sortDirection: "desc",
        filter: {
          query: "attention",
          status: "reading",
          format: "pdf",
          tag: "study",
          conditions: [],
        },
      },
    });
    expect(frontmatter).toMatchObject({
      type: "view",
      id: "reader.library.reading-queue",
      version: 1,
      query: { types: ["reader-source"] },
      views: [
        {
          id: "reading-queue",
          name: "Reading queue",
          where:
            'record.?reading.?status.orValue("inbox") == "reading" && record.?documents.orValue([]).exists(document, document.?media_type.orValue("").contains("pdf")) && record.?tags.orValue([]).contains("study")',
          presentation: {
            type: "table",
            options: { readerViewVersion: 1 },
          },
        },
      ],
    });
  });

  it("keeps metadata-only sources in inbox/note views when optional fields are absent", () => {
    const configuration = {
      ...defaultLibraryViewConfiguration,
      filter: {
        ...defaultLibraryViewConfiguration.filter,
        status: "inbox" as const,
        format: "note" as const,
      },
    };
    expect(buildLibraryView({ name: "Inbox notes", configuration })).toMatchObject({
      views: [
        {
          where:
            'record.?reading.?status.orValue("inbox") == "inbox" && record.?documents.orValue([]).size() == 0',
        },
      ],
    });
    const withoutReading: SourceSummary = {
      collectionId: "collection" as SourceSummary["collectionId"],
      id: "note" as SourceSummary["id"],
      path: "sources/note.md",
      title: "Note",
      creators: [],
      tags: [],
      documents: [],
    };
    expect(applyLibraryViewConfiguration([withoutReading], configuration)).toEqual([
      withoutReading,
    ]);
  });

  it("keeps title ties stable in both directions when filtering mixed-case tags", () => {
    const rows = [
      source("b", "Same", "reading", ["Study"]),
      source("c", "Last", "reading", ["study"]),
      source("a", "Same", "reading", ["STUDY"]),
    ];
    const base = defaultLibraryViewConfiguration;
    const filter = { ...base.filter, query: "author", tag: "study" };
    for (const sortDirection of ["asc", "desc"] as const) {
      const configuration = { ...base, sortDirection };
      const expected = sortDirection === "asc" ? ["c", "b", "a"] : ["b", "a", "c"];
      const cold = applyLibraryViewConfiguration(rows, { ...configuration, filter });
      expect(cold.map((row) => row.id)).toEqual(expected);
      const ordered = applyLibraryViewConfiguration(rows, configuration);
      expect(applyLibraryViewConfiguration(rows, configuration)).toBe(ordered);
      const warmed = applyLibraryViewConfiguration(rows, { ...configuration, filter });
      expect(warmed.map((row) => row.id)).toEqual(expected);
    }
    expect(rows.map((row) => row.id)).toEqual(["b", "c", "a"]);
  });

  it("round-trips Reader presentation options", () => {
    const configuration = libraryViewConfiguration({
      type: "table",
      options: {
        columns: ["title", "creator", "tags"],
        sortField: "creator",
        sortDirection: "asc",
        filter: {
          query: "dostoevsky",
          status: "reading",
          format: "pdf",
          tag: "attention",
          conditions: [],
        },
      },
    });
    expect(configuration).toEqual({
      columns: ["title", "creator", "tags"],
      columnWidths: {},
      sortField: "creator",
      sortDirection: "asc",
      filter: {
        query: "dostoevsky",
        status: "reading",
        format: "pdf",
        tag: "attention",
        conditions: [],
      },
    });
  });

  it("filters and sorts normalized Reader sources for immediate view editing", () => {
    const visible = applyLibraryViewConfiguration(
      [
        source("two", "Zebra", "queued", ["design"]),
        source("one", "Attention", "reading", ["study"]),
      ],
      {
        ...defaultLibraryViewConfiguration,
        filter: {
          query: "attention",
          status: "reading",
          format: "pdf",
          tag: "study",
          conditions: [],
        },
      },
    );
    expect(visible.map(({ title }) => title)).toEqual(["Attention"]);
  });

  it("applies edited conditions and replacement rows after warming the title order", () => {
    const base = defaultLibraryViewConfiguration;
    const rows = [
      { ...source("old", "Same", "reading", []), properties: { course: ["Café"] } },
      { ...source("new", "Same", "reading", []), properties: { course: ["東京"] } },
    ];
    const filter = (value: string): LibraryViewConfiguration => ({
      ...base,
      filter: {
        ...base.filter,
        conditions: [{ key: "course", operator: "is" as const, value }],
      },
    });
    expect(applyLibraryViewConfiguration([], filter("CAFÉ"))).toEqual([]);
    expect(applyLibraryViewConfiguration(rows, base)).toEqual(rows);
    expect(applyLibraryViewConfiguration(rows, filter("CAFÉ"))).toEqual([rows[0]]);
    expect(applyLibraryViewConfiguration(rows, filter(" 東京 "))).toEqual([rows[1]]);
    const updated = rows.map((row) => ({ ...row, properties: { course: ["東京"] } }));
    expect(applyLibraryViewConfiguration(updated, filter(" 東京 "))).toEqual(updated);
  });

  it("keeps stable ordering and AND semantics in a 10,000-row projection", () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      ...source(String(i), i % 2 ? "Étude 1" : "Étude 0", "reading", []),
      properties: { review: { score: i % 10 }, labels: [i % 3 ? "Café" : "Other"] },
    }));
    const base = defaultLibraryViewConfiguration;
    const expected = rows
      .filter((_, i) => i % 10 >= 6 && i % 3 !== 0)
      .sort((a, b) => b.title.localeCompare(a.title));
    const configuration = {
      ...base,
      sortDirection: "desc" as const,
      filter: {
        ...base.filter,
        conditions: [
          { key: "review.score", operator: "at-least" as const, value: "6" },
          { key: "labels", operator: "contains" as const, value: " CAFÉ " },
          { key: "draft", operator: "is" as const, value: " " },
        ],
      },
    };
    expect(applyLibraryViewConfiguration(rows, configuration)).toEqual(expected);
  });
});

function source(
  id: string,
  title: string,
  readingStatus: NonNullable<SourceSummary["readingStatus"]>,
  tags: readonly string[],
): SourceSummary {
  return {
    collectionId: "collection" as SourceSummary["collectionId"],
    id: id as SourceSummary["id"],
    path: `sources/${id}.md`,
    title,
    creators: ["Author"],
    tags,
    readingStatus,
    documents: [
      {
        fileId: `file-${id}` as NonNullable<SourceSummary["documents"][number]["fileId"]>,
        file: `[[files/${id}.pdf]]`,
        revision: `sha256:${"a".repeat(64)}` as SourceSummary["documents"][number]["revision"],
        mediaType: "application/pdf",
        role: "primary",
      },
    ],
  };
}

describe("Reader-marked views", () => {
  it("lists only Reader's own views of sources", () => {
    const marked = (kind?: string): unknown => ({
      options: { readerViewVersion: 1, ...(kind ? { readerViewKind: kind } : {}) },
    });
    expect(isReaderSourcesView(marked())).toBe(true);
    expect(isReaderSourcesView(marked("sources"))).toBe(true);
    // Annotation views an earlier build saved, and views other apps own, are left alone.
    expect(isReaderSourcesView(marked("annotations"))).toBe(false);
    expect(isReaderSourcesView(marked("source-annotations"))).toBe(false);
    expect(isReaderSourcesView({ options: {} })).toBe(false);
    expect(isReaderSourcesView(undefined)).toBe(false);
  });
});
