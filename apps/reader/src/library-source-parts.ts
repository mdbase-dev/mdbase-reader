import { t as translate } from "@lingui/core/macro";
import { validateSourcePartChain, type SourceId, type SourceSummary } from "@mdbase-reader/core";

export function libraryPartKey(
  key: string,
  source: SourceSummary,
  row: LibraryPartRow | undefined,
): "expand" | "collapse" | "parent" | "child" | undefined {
  if (key === "ArrowRight" && row?.expandable) {
    return row.expanded ? "child" : "expand";
  }
  if (key === "ArrowLeft") {
    return row?.expandable && row.expanded ? "collapse" : source.partOf ? "parent" : undefined;
  }
  return undefined;
}

export interface LibraryPartRow {
  readonly depth: number;
  readonly context?: string;
  readonly diagnostic?: string;
  readonly expandable: boolean;
  readonly expanded: boolean;
}

const flatRoot = { depth: 0, expandable: false, expanded: true };
const collapsedRoot = { ...flatRoot, expanded: false };
const standaloneRow = (): LibraryPartRow => flatRoot;
// The table reuses immutable sorted snapshots across view and layout changes.
const standaloneMatches = new WeakSet<readonly SourceSummary[]>();

type MutableLibraryPartRow = { -readonly [Key in keyof LibraryPartRow]: LibraryPartRow[Key] };

/** Bounded graph traversal; filters determine membership, nesting only changes presentation. */
// Each independent external-data fault must remain visible; traversal stays depth-bounded.
// eslint-disable-next-line complexity
export function librarySourceParts(
  matches: readonly SourceSummary[],
  library: readonly SourceSummary[],
  collapsed: ReadonlySet<SourceId>,
  flat: boolean,
  complete: boolean,
): {
  readonly sources: readonly SourceSummary[];
  readonly rowFor: (id: SourceId) => LibraryPartRow | undefined;
} {
  // With no part-of edges among the matches, even a filtered list is already in tree order.
  if (
    standaloneMatches.has(matches) ||
    !matches.some(
      (source) =>
        source.partOf !== undefined ||
        source.relations?.some(({ relation }) => relation === "part-of"),
    )
  ) {
    standaloneMatches.add(matches);
    return {
      sources: matches,
      rowFor: collapsed.size
        ? (id) => (collapsed.has(id) ? collapsedRoot : flatRoot)
        : standaloneRow,
    };
  }
  const byId = new Map<SourceId, SourceSummary>();
  if (matches !== library) {
    for (const source of library) {
      byId.set(source.id, source);
    }
  }
  const included = new Set<SourceId>();
  for (const source of matches) {
    byId.set(source.id, source);
    if (!flat) {
      included.add(source.id);
    }
  }
  const children = new Map<SourceId, SourceSummary[]>();
  const roots: SourceSummary[] = [];
  const rows = new Map<SourceId, MutableLibraryPartRow>();
  const parentContexts = new Map<string, string>();
  for (const source of matches) {
    // The match snapshot wins over the library copy. Links to an indexed root end there.
    const parentId = byId.get(source.id)?.partOf;
    const indexedParent = parentId && byId.get(parentId);
    const chain =
      parentId && (!indexedParent || indexedParent.partOf)
        ? validateSourcePartChain(source.id, byId)
        : undefined;
    const declared = source.relations;
    const relations =
      declared?.length === 1 && declared[0]?.relation === "part-of"
        ? declared
        : declared?.filter(({ relation }) => relation === "part-of");
    const firstTarget = relations?.[0]?.target;
    const diagnostic = relations?.some(({ target }) => target !== firstTarget)
      ? translate`Multiple parents: ${relations.map(({ target }) => target).join("; ")}`
      : chain?.problem
        ? translate`Parent relation: ${chain.problem}`
        : chain?.missing
          ? complete
            ? translate({ message: "Missing parent — repair the part-of link" })
            : translate({ message: "Parent not indexed — coverage is partial" })
          : relations?.length && !source.partOf
            ? translate`Unresolved parent: ${relations.map(({ target }) => target).join("; ")}`
            : undefined;
    const parent =
      source.partOf === parentId ? indexedParent : source.partOf && byId.get(source.partOf);
    let context: string | undefined;
    if (parent) {
      context = parentContexts.get(parent.title);
      if (context === undefined) {
        context = translate`in ${parent.title}`;
        parentContexts.set(parent.title, context);
      }
    }
    const row: MutableLibraryPartRow = {
      depth: 0,
      expandable: false,
      expanded: flat && !collapsed.has(source.id),
    };
    if (context !== undefined) {
      row.context = context;
    }
    if (diagnostic) {
      row.diagnostic = diagnostic;
    }
    rows.set(source.id, row);
    if (flat) {
      continue;
    }
    if (!diagnostic && source.partOf && included.has(source.partOf)) {
      const siblings = children.get(source.partOf) ?? [];
      siblings.push(source);
      children.set(source.partOf, siblings);
    } else {
      roots.push(source);
    }
  }
  if (flat) {
    return { sources: matches, rowFor: (id) => rows.get(id) };
  }
  const sources: SourceSummary[] = [];
  const stack = roots.map((source) => ({ source, depth: 0 })).reverse();
  while (stack.length) {
    const item = stack.pop();
    if (!item) {
      break;
    }
    const { source, depth } = item;
    const parts = children.get(source.id);
    const expanded = !collapsed.has(source.id);
    const row = rows.get(source.id);
    if (row) {
      row.depth = depth;
      row.expandable = parts !== undefined;
      row.expanded = expanded;
    }
    sources.push(source);
    if (expanded && parts) {
      for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i];
        if (part) {
          stack.push({ source: part, depth: depth + 1 });
        }
      }
    }
  }
  return { sources, rowFor: (id) => rows.get(id) };
}
