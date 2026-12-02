import type { RecordCheckpointEntry, RecordCheckpointStore } from "@mdbase-reader/connect";

export function memoryCheckpoints(): RecordCheckpointStore & {
  entries: Map<string, RecordCheckpointEntry>;
} {
  const entries = new Map<string, RecordCheckpointEntry>();
  return {
    entries,
    read: (key) => Promise.resolve(entries.get(key) ?? null),
    replace: (key, expected, next) => {
      if ((entries.get(key)?.revision ?? null) !== expected) {
        return Promise.reject(new Error("Stale draft"));
      }
      if (next) {
        entries.set(key, next);
      } else {
        entries.delete(key);
      }
      return Promise.resolve();
    },
  };
}
