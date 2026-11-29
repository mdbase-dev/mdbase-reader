import type { SourceId, SourceSummary } from "@mdbase-reader/core";

/** Resolved identities only. A visited set bounds external cycles; no link-text parsing. */
export function sourceAnnotationFamily(
  source: SourceSummary,
  sources: readonly SourceSummary[],
): readonly SourceSummary[] {
  const byId = source.partOf ? new Map<SourceId, SourceSummary>() : undefined;
  const children = new Map<SourceId, SourceSummary[]>();
  for (const item of sources) {
    byId?.set(item.id, item);
    if (item.partOf) {
      const siblings = children.get(item.partOf) ?? [];
      siblings.push(item);
      children.set(item.partOf, siblings);
    }
  }
  let root = source;
  const ancestors = new Set<SourceId>([source.id]);
  while (root.partOf && !ancestors.has(root.partOf)) {
    const parent = byId?.get(root.partOf);
    if (!parent) {
      break;
    }
    ancestors.add(parent.id);
    root = parent;
  }
  const result: SourceSummary[] = [];
  const visited = new Set<SourceId>();
  const queue = [root];
  for (const item of queue) {
    if (visited.has(item.id)) {
      continue;
    }
    visited.add(item.id);
    result.push(item);
    for (const child of children.get(item.id) ?? []) {
      queue.push(child);
    }
  }
  return result;
}
