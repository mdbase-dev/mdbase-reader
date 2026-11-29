import type { SourceId, SourceSummary } from "@mdbase-reader/core";

/** Resolved identities only. A visited set bounds external cycles; no link-text parsing. */
export function sourceAnnotationFamily(
  source: SourceSummary,
  sources: readonly SourceSummary[],
): readonly SourceSummary[] {
  const parentId = source.partOf;
  // The last matching parent wins, as in the full ID index.
  const immediateParent = parentId ? sources.findLast((item) => item.id === parentId) : undefined;
  const byId = immediateParent?.partOf ? new Map<SourceId, SourceSummary>() : undefined;
  // A parent with one child can keep the summary directly.
  const children = new Map<SourceId, SourceSummary | SourceSummary[]>();
  for (const item of sources) {
    byId?.set(item.id, item);
    if (item.partOf) {
      const siblings = children.get(item.partOf);
      if (Array.isArray(siblings)) {
        siblings.push(item);
      } else {
        children.set(item.partOf, siblings ? [siblings, item] : item);
      }
    }
  }
  const result: SourceSummary[] = [];
  const visited = new Set<SourceId>();
  const queue = [annotationFamilyRoot(source, immediateParent, byId)];
  for (const item of queue) {
    if (visited.has(item.id)) {
      continue;
    }
    visited.add(item.id);
    result.push(item);
    const descendants = children.get(item.id);
    if (Array.isArray(descendants)) {
      queue.push(...descendants);
    } else if (descendants) {
      queue.push(descendants);
    }
  }
  return result;
}

function annotationFamilyRoot(
  source: SourceSummary,
  immediateParent: SourceSummary | undefined,
  byId: ReadonlyMap<SourceId, SourceSummary> | undefined,
): SourceSummary {
  let root = source;
  const ancestors = new Set<SourceId>([source.id]);
  while (root.partOf && !ancestors.has(root.partOf)) {
    // Only deeper ancestry needs random lookups through the full library.
    const parent: SourceSummary | undefined =
      root === source ? immediateParent : byId?.get(root.partOf);
    if (!parent) {
      break;
    }
    ancestors.add(parent.id);
    root = parent;
  }
  return root;
}
