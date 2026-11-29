import { collectionId } from "@mdbase-reader/core";
import { describe, expect, it, vi } from "vitest";

import { ConnectAnnotationRepository } from "./annotation-repository.js";
import { mockSdk, testRecord, testQuery } from "./records.fixtures.js";

import type { MdbaseClient, QueryResult, RecordView } from "@mdbase-dev/sdk";

function annotationDocument(path: string): RecordView {
  const id = path.replace(/^annotations\/(.*)\.md$/u, "$1");
  const frontmatter = {
    id,
    source: "src_01",
    annotation_type: "note",
    created_at: "2026-08-09T00:00:00.000Z",
  };
  return testRecord({
    path,
    revision: `rev-${id}`,
    types: ["reader-annotation"],
    frontmatter,
    effective: frontmatter,
    body: id,
  });
}

describe("Connect annotation listing", () => {
  it("lists every annotation from the query's own records, in its order, leaving out invalid ones", async () => {
    const paths = ["annotations/ann_1.md", "annotations/broken.md", "annotations/ann_2.md"];
    const pages = vi.fn(async function* (): AsyncGenerator<QueryResult> {
      yield await Promise.resolve(
        testQuery({
          records: paths.map((path) => {
            const document = annotationDocument(path);
            // An annotation without the fields its contract requires.
            return path.includes("broken")
              ? { ...document, frontmatter: { id: "broken" }, effective: { id: "broken" } }
              : document;
          }),
          totalCount: paths.length,
          hasMore: false,
          complete: true,
        }),
      );
    });
    const read = vi.fn<MdbaseClient["get"]>();
    const repository = new ConnectAnnotationRepository(mockSdk({ pages, get: read }));

    const annotations = await repository.listAll(collectionId("reading"));

    // A query that selects, projects or follows a link is refused in a large collection.
    const inputs = (pages.mock.calls as unknown as [Record<string, unknown>][]).map(
      ([input]) => input,
    );
    expect(inputs).toEqual([{ types: ["reader-annotation"], limit: 200 }]);
    expect(annotations.map(({ id, body, recordRevision }) => [id, body, recordRevision])).toEqual([
      ["ann_1", "ann_1", "rev-ann_1"],
      ["ann_2", "ann_2", "rev-ann_2"],
    ]);
    expect(read).not.toHaveBeenCalled();
  });
});
