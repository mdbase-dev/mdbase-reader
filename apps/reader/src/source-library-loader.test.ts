import { mdbaseError } from "@mdbase-reader/connect/testing";
import { collectionId, sourceId } from "@mdbase-reader/core";
import { describe, expect, it, vi } from "vitest";

import { loadSourceLibrary } from "./source-library-loader.js";

import type { ReaderLibrarySnapshot } from "./workspace-model.js";
import type { Page, SourceRepository, SourceSummary } from "@mdbase-reader/core";

const first: SourceSummary = {
  collectionId: collectionId("reading"),
  id: sourceId("src_01"),
  path: "sources/one.md",
  title: "First",
  creators: [],
  tags: [],
  documents: [],
};

describe("loadSourceLibrary", () => {
  it("shows the first row immediately without publishing every one-row page", async () => {
    const sources = Array.from({ length: 1000 }, (_, i) => ({
      ...first,
      id: sourceId(String(i)),
    }));
    const progress = vi.fn<(snapshot: ReaderLibrarySnapshot) => void>();
    async function* pages(): AsyncGenerator<Page<SourceSummary>> {
      for (const source of sources) {
        yield await Promise.resolve({ items: [source] });
      }
    }
    const complete = await loadSourceLibrary({
      repository: { listPages: pages } as unknown as SourceRepository,
      collectionId: first.collectionId,
      collectionName: "Reading",
      options: {},
      onProgress: progress,
    });
    expect(progress.mock.calls[0]?.[0].sources).toEqual(sources.slice(0, 1));
    expect(progress.mock.calls.reduce((sum, [page]) => sum + page.sources.length, 0)).toBeLessThan(
      5000,
    );
    expect(complete.sources).toEqual(sources);
  });
  it("bounds cumulative snapshot copies when old authorities keep small pages", async () => {
    const sources = Array.from({ length: 10_000 }, (_, i) => ({
      ...first,
      id: sourceId(`src_${String(i)}`),
    }));
    const progress = vi.fn<(snapshot: ReaderLibrarySnapshot) => void>();
    async function* pages(): AsyncGenerator<Page<SourceSummary>> {
      for (let offset = 0; offset < sources.length; offset += 100) {
        yield await Promise.resolve({
          items: sources.slice(offset, offset + 100),
          totalCount: sources.length,
        });
      }
    }
    const complete = await loadSourceLibrary({
      repository: { listPages: pages } as unknown as SourceRepository,
      collectionId: first.collectionId,
      collectionName: "Reading",
      options: {},
      onProgress: progress,
    });
    expect(progress.mock.calls[0]?.[0].sources).toHaveLength(100);
    expect(progress.mock.calls.length).toBeLessThan(25);
    const copied = progress.mock.calls.reduce(
      (sum, [snapshot]) => sum + snapshot.sources.length,
      0,
    );
    expect(copied).toBeLessThan(65_000);
    expect(complete.sources).toEqual(sources);
    expect(complete.sourceIndex).toEqual({ loaded: 10_000, total: 10_000, complete: true });
  });
  it("publishes the first source page before the remaining index is complete", async () => {
    const second = { ...first, id: sourceId("src_101"), title: "Second" };
    const progress = vi.fn();
    const repository = {
      list: vi.fn(() => Promise.reject(new Error("offset fallback should not run"))),
      listPages: vi.fn(() => pages()),
    } as unknown as SourceRepository;

    async function* pages(): AsyncGenerator<Page<SourceSummary>> {
      yield await Promise.resolve({ items: [first], nextCursor: "opaque", totalCount: 101 });
      yield await Promise.resolve({ items: [second], totalCount: 101 });
    }

    const complete = await loadSourceLibrary({
      repository,
      collectionId: first.collectionId,
      collectionName: "Reading",
      options: {},
      onProgress: progress,
    });

    expect(progress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        sources: [first],
        sourceIndex: { loaded: 1, total: 101, complete: false },
      }),
    );
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sources: [first, second],
        sourceIndex: { loaded: 2, total: 101, complete: false },
      }),
    );
    expect(complete.sourceIndex).toEqual({ loaded: 2, total: 2, complete: true });
    expect(repository.list).not.toHaveBeenCalled();
    expect(repository.listPages).toHaveBeenCalledWith(
      { collectionId: first.collectionId, limit: 100 },
      {},
    );
  });
});

describe("source library cursor recovery", () => {
  const stale = mdbaseError("invalid_request", "View changed", "cursor_stale");

  it("replaces the partial index when sync changes the view between pages", async () => {
    const replacement = { ...first, id: sourceId("new"), title: "Replacement" };
    const progress = vi.fn<(snapshot: ReaderLibrarySnapshot) => void>();
    let attempts = 0;
    async function* pages(): AsyncGenerator<Page<SourceSummary>> {
      if (++attempts === 1) {
        yield await Promise.resolve({ items: [first], totalCount: 2, nextCursor: "old" });
        throw stale;
      }
      yield await Promise.resolve({ items: [replacement], totalCount: 1 });
    }
    const complete = await loadSourceLibrary({
      repository: { listPages: pages } as unknown as SourceRepository,
      collectionId: first.collectionId,
      collectionName: "Reading",
      options: {},
      onProgress: progress,
    });
    expect(attempts).toBe(2);
    expect(progress.mock.calls.map(([page]) => page.sources)).toEqual([[first], [replacement]]);
    expect(complete.sources).toEqual([replacement]);
    expect(complete.sourceIndex).toEqual({ loaded: 1, total: 1, complete: true });
  });

  it.each([
    { error: stale, attempts: 3, cancel: false },
    { error: stale, attempts: 1, cancel: true },
    {
      error: mdbaseError("invalid_request", "Bad query", "invalid_query"),
      attempts: 1,
      cancel: false,
    },
  ])(
    "stops after $attempts attempt(s) for $error.reason, cancel=$cancel",
    async ({ error, attempts, cancel }) => {
      const controller = new AbortController();
      const listPages = vi.fn(async function* (): AsyncGenerator<Page<SourceSummary>> {
        yield await Promise.resolve({ items: [first], nextCursor: "old" });
        if (cancel) {
          controller.abort();
        }
        throw error;
      });
      await expect(
        loadSourceLibrary({
          repository: { listPages } as unknown as SourceRepository,
          collectionId: first.collectionId,
          collectionName: "Reading",
          options: { signal: controller.signal },
        }),
      ).rejects.toBe(error);
      expect(listPages).toHaveBeenCalledTimes(attempts);
    },
  );
});
