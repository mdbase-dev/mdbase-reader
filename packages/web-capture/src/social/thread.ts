import type { PostPart, SocialPost } from "@mdbase-reader/core";

/** Follow only explicit reply edges by the same author; chronology alone is not a thread. */
export function unrollThread(
  selected: PostPart,
  available: readonly PostPart[],
  partial: boolean,
): SocialPost {
  const byId = new Map<string, PostPart>();
  for (const part of available) {
    byId.set(part.id, part);
  }
  byId.set(selected.id, selected);
  let root = selected;
  const seen = new Set([root.id]);
  while (root.inReplyTo) {
    const parent = byId.get(root.inReplyTo);
    if (parent?.author.id !== selected.author.id || seen.has(parent.id)) {
      break;
    }
    root = parent;
    seen.add(root.id);
  }
  const replies = new Map<string, PostPart[]>();
  for (const item of byId.values()) {
    if (item.inReplyTo == null || item.author.id !== selected.author.id) {
      continue;
    }
    const siblings = replies.get(item.inReplyTo);
    if (siblings) {
      siblings.push(item);
    } else {
      replies.set(item.inReplyTo, [item]);
    }
  }
  const parts: PostPart[] = [];
  const visited = new Set<string>();
  const visit = (part: PostPart): void => {
    if (visited.has(part.id)) {
      return;
    }
    visited.add(part.id);
    parts.push(part);
    replies
      .get(part.id)
      ?.sort(
        (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
      )
      .forEach(visit);
  };
  visit(root);
  return { ...root, threadRoot: root.id, parts, threadPartial: partial };
}
