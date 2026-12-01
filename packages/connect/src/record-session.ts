import { MdbaseError } from "@mdbase-dev/sdk";

import type { Mdbase, RecordCheckpointOptions, RecordLease } from "@mdbase-dev/sdk";

export type {
  Mdbase,
  RecordLease,
  RecordCheckpointEntry,
  RecordCheckpointOptions,
  RecordCheckpointStore,
  RecordSession,
  RecordSessionSnapshot,
  RecordSessionState,
  RecordRecoveryRef,
} from "@mdbase-dev/sdk";

/** Borrow a native editor from whichever application implementation owns this collection. */
export async function openReaderRecord(
  mdbase: Mdbase,
  collectionId: string,
  record: { id: string; path?: string; replicaId?: string },
  checkpoint: Omit<RecordCheckpointOptions, "scope"> = {},
): Promise<RecordLease> {
  const connection = mdbase.connection(collectionId);
  if (!connection?.isCurrent()) {
    throw new MdbaseError({
      code: "unavailable",
      recovery: "retry",
      message: "This collection is no longer open in mdbase Reader.",
    });
  }
  let id = record.replicaId;
  if (!id) {
    if (!record.path) {
      throw new Error("Reader requires a path to open this record.");
    }
    const native = await connection.records.get(
      { path: record.path },
      { include: { effective: true } },
    );
    if ((native.effective ?? native.frontmatter)["id"] !== record.id) {
      throw new Error("The opened record has changed.");
    }
    id = native.id;
  }
  const account = mdbase.getSnapshot().signIn?.accountId ?? null;
  const lease = await connection.records.records.open(id, {
    autosave: { idleMs: 1000 },
    checkpoint: { ...checkpoint, scope: JSON.stringify(["reader", account]) },
  });
  if (!connection.isCurrent()) {
    lease.release();
    throw new MdbaseError({
      code: "cancelled",
      recovery: "none",
      message: "This collection is no longer open in mdbase Reader.",
    });
  }
  return lease;
}
