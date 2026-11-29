import { sourceContract } from "@mdbase-reader/connect";
import { nativeReaderCollection } from "@mdbase-reader/connect/native";
import { memoryConnection } from "@mdbase-reader/connect/testing";
import { createReaderRuntimeServices, MemoryStorage } from "@mdbase-reader/platform";
import { afterEach, expect, it, vi } from "vitest";

import { ConnectWorkspaceGateway } from "./connect-workspace.js";
import { seededIndex } from "./state-machine.test-fixtures.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

async function libraryFixture(): Promise<{
  memory: Awaited<ReturnType<typeof memoryConnection>>;
  gateway: ConnectWorkspaceGateway;
}> {
  const memory = await memoryConnection({
    contracts: [
      {
        ...sourceContract,
        type: "reader-source",
        fields: { id: "id", title: "title", kind: "kind", saved_at: "saved_at" },
      },
    ],
  });
  const opened = nativeReaderCollection(memory.connection);
  cleanups.push(() => opened.dispose(), memory.close);
  const gateway = new ConnectWorkspaceGateway(
    opened.sources,
    opened.annotations,
    opened.annotationAssets,
    opened.sourceImports,
    opened.collectionId,
    opened.collectionName,
    createReaderRuntimeServices(new MemoryStorage()),
    opened.contentSearch,
    opened.files,
    opened.libraryViews,
    opened.bodyRecovery,
    opened.subscribeSourceChanges,
  );
  return { memory, gateway };
}

// A source added in another tab (or app, or device) reaches this tab's
// replica, but Reader kept its first library read forever.
it("rereads the library when a source arrives from outside this workspace", async () => {
  const { memory, gateway } = await libraryFixture();
  expect((await gateway.library()).sources).toEqual([]);
  const changed = new Promise<void>((resolve) => cleanups.push(gateway.subscribeLibrary(resolve)));
  // Let the change watch start before the other tab writes.
  await new Promise((resolve) => setTimeout(resolve, 20));

  memory.replica.seed({
    path: "sources/other-tab.md",
    types: ["reader-source"],
    frontmatter: {
      type: "reader-source",
      id: "other-tab",
      title: "Imported in another tab",
      kind: "web",
      saved_at: "2026-10-13T00:00:00Z",
    },
  });
  await changed;

  expect((await gateway.library()).sources.map(({ title }) => title)).toEqual([
    "Imported in another tab",
  ]);
});

it.each([398, 7621])(
  "reloads captures after a sync reset with an empty change list (seed %i)",
  async (seed) => {
    const draw = seededIndex(seed);
    const { memory, gateway } = await libraryFixture();
    const records = memory.connection.records;
    const watch = records.watchChanges.bind(records);
    // Hold incremental notifications so the reset is the only invalidation.
    const subscribed = vi
      .spyOn(records, "watchChanges")
      .mockImplementation(() => watch(() => undefined));
    cleanups.push(gateway.subscribeLibrary(() => undefined));
    const notify = subscribed.mock.calls[0]![0];
    const expected: string[] = [];
    for (let batch = 0; batch < 4; batch++) {
      const cached = await gateway.library();
      const count = 1 + draw(3);
      for (let i = 0; i < count; i++) {
        const id = "capture-" + String(expected.length);
        expected.push(id);
        memory.replica.seed({
          path: "sources/" + id + ".md",
          types: ["reader-source"],
          frontmatter: {
            type: "reader-source",
            id,
            title: id,
            kind: "web",
            saved_at: "2026-10-13T00:00:00Z",
          },
        });
      }
      expect(await gateway.library()).toBe(cached);
      notify({ changes: [], reset: true, cursor: String(batch) });
      expect(
        (await gateway.library()).sources.map((row) => row.id).sort((a, b) => a.localeCompare(b)),
      ).toEqual([...expected].sort((a, b) => a.localeCompare(b)));
    }
  },
);
