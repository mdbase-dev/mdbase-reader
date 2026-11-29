import { collectionId, type Annotation } from "@mdbase-reader/core";
import { describe, expect, it, vi, type Mock } from "vitest";

import { ConnectAnnotationRepository } from "./annotation-repository.js";
import { mockSdk, testRecord, testQuery } from "./records.fixtures.js";

import type {
  MdbaseClient,
  Query,
  QueryResult,
  RecordReadOptions,
  RecordView,
} from "@mdbase-dev/sdk";

const legacyAuthorityFeatures = {
  supportsAuthorityFeature: vi.fn(() =>
    Promise.resolve({ ok: true as const, value: false, diagnostics: [] }),
  ),
};

const collection = collectionId("reading");
function document(index: number): RecordView {
  const fields = {
    id: `ann_${String(index)}`,
    source: "src_1",
    annotation_type: "note",
    created_at: "2026-08-09T00:00:00Z",
  };
  return testRecord({
    path: `annotations/${String(index)}.md`,
    revision: "rev-1",
    types: ["reader-annotation"],
    frontmatter: fields,
    effective: fields,

    body: `Note ${String(index)}`,
  });
}
function ok<T>(value: T): T {
  return value;
}
function page(documents: RecordView[]): QueryResult {
  return ok(testQuery({ records: documents, complete: true }));
}

type Pages = (input: Query, options?: RecordReadOptions) => AsyncGenerator<QueryResult>;

/** Serves `documents` as the replica does: whole records, at most `limit` to a page. */
function repository(documents: RecordView[]): {
  read: Mock<MdbaseClient["get"]>;
  pages: Mock<Pages>;
  repo: ConnectAnnotationRepository;
} {
  const read = vi.fn<MdbaseClient["get"]>((ref) =>
    Promise.resolve(
      ok(documents.find((entry) => entry.path === (typeof ref === "string" ? ref : ref.path))!),
    ),
  );
  const pages = vi.fn<Pages>(async function* (input) {
    const size = input.limit ?? 500;
    for (let offset = 0; offset < documents.length || offset === 0; offset += size) {
      yield await Promise.resolve(page(documents.slice(offset, offset + size)));
    }
  });
  return {
    read,
    pages,
    repo: new ConnectAnnotationRepository(
      mockSdk({
        ...legacyAuthorityFeatures,
        get: read,
        pages,
      }),
    ),
  };
}

describe("progressive scoped annotation loading", () => {
  it("queries only selected records, even if an adapter returns extra rows", async () => {
    const documents = [document(1), document(2), document(3)];
    const { repo, pages } = repository(documents);
    const result = await repo.listAll(collection, { paths: new Set([documents[1]!.path]) });
    expect(result.map((annotation) => annotation.id)).toEqual(["ann_2"]);
    expect(pages.mock.calls[0]?.[0].where).toBe('file.path == "annotations/2.md"');
  });

  it("does no work for an empty selection", async () => {
    const { repo, read, pages } = repository([document(1)]);
    await expect(repo.listAll(collection, { paths: new Set() })).resolves.toEqual([]);
    expect(pages).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("takes whole annotations from the listing pages and reads no record by itself", async () => {
    const documents = Array.from({ length: 450 }, (_, index) => document(index));
    const { repo, read, pages } = repository(documents);
    const result = await repo.listAll(collection);
    expect(result.map(({ id, body, recordRevision }) => [id, body, recordRevision])).toEqual(
      documents.map((_, index) => [`ann_${String(index)}`, `Note ${String(index)}`, "rev-1"]),
    );
    expect(pages).toHaveBeenCalledOnce();
    expect(pages.mock.calls[0]?.[0]).toEqual({ types: ["reader-annotation"], limit: 200 });
    expect(pages.mock.calls[0]?.[1]?.include).toEqual({ effective: true, body: true });
    expect(read).not.toHaveBeenCalled();
  });

  it("publishes each page before the next is requested", async () => {
    const documents = Array.from({ length: 18 }, (_, index) => document(index));
    const { repo, pages } = repository(documents);
    const snapshots: (readonly Annotation[])[] = [];
    pages.mockImplementation(async function* () {
      yield await Promise.resolve(page(documents.slice(0, 17)));
      expect(snapshots.map((snapshot) => snapshot.length)).toEqual([17]);
      yield await Promise.resolve(page(documents.slice(17)));
    });
    const result = await repo.listAll(collection, {
      onProgress: (snapshot) => snapshots.push(snapshot),
    });
    expect(snapshots.map((snapshot) => snapshot.length)).toEqual([17, 18]);
    expect(result).toHaveLength(18);
  });

  it("lists again for another saved view and on retry", async () => {
    const documents = [document(1), document(2)];
    const { repo, pages } = repository(documents);
    await repo.listAll(collection, { paths: new Set([documents[0]!.path]) });
    await repo.listAll(collection);
    expect(pages).toHaveBeenCalledTimes(2);
    await repo.listAll(collection, { refresh: true });
    expect(pages).toHaveBeenCalledTimes(3);
  });

  it("stops between pages when cancelled", async () => {
    const documents = Array.from({ length: 500 }, (_, index) => document(index));
    const { repo } = repository(documents);
    const controller = new AbortController();
    const lengths: number[] = [];
    await expect(
      repo.listAll(collection, {
        signal: controller.signal,
        onProgress: (snapshot) => {
          lengths.push(snapshot.length);
          controller.abort();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(lengths).toEqual([200]);
  });

  it("bounds cumulative snapshot copying as large overviews grow and publishes the last page", async () => {
    const documents = Array.from({ length: 10_050 }, (_, index) => document(index));
    const { repo } = repository(documents);
    const snapshots: (readonly Annotation[])[] = [];
    const result = await repo.listAll(collection, {
      onProgress: (snapshot) => snapshots.push(snapshot),
    });
    expect(snapshots[0]).toHaveLength(200);
    expect(snapshots.at(-1)).toEqual(result);
    expect(result).toHaveLength(10_050);
    // A snapshot for each of the 51 pages would copy over 250,000 annotations.
    expect(snapshots.length).toBeLessThan(25);
    expect(snapshots.reduce((total, snapshot) => total + snapshot.length, 0)).toBeLessThan(60_000);
  });

  it("bounds scoped query size", async () => {
    const documents = Array.from({ length: 205 }, (_, index) => document(index));
    const { repo, pages } = repository(documents);
    await repo.listAll(collection, { paths: new Set(documents.map((entry) => entry.path)) });
    const discovery = pages.mock.calls;
    expect(discovery).toHaveLength(3);
    expect(discovery.map(([input]) => input.where?.split(" || ").length)).toEqual([100, 100, 5]);
  });
});
