import { domPart, refFor, type DomSelectors, type PostRef } from "./dom.js";
import { postAddress } from "./identity.js";
import { domAdapter } from "./registry.js";
import { unrollThread } from "./thread.js";

import type { PostPart } from "@mdbase-reader/core";

/** All X layout assumptions live here. No undocumented or third-party endpoints. */
export const xSelectors: DomSelectors = {
  post: 'article[data-testid="tweet"], article:has([data-post-avatar])',
  content: '[data-testid="tweetText"]',
  permalink: 'a[href*="/status/"]:has(time)',
  author: '[data-testid="User-Name"] a[href]:first-child',
  name: '[data-testid="User-Name"] a:first-child',
  quote: '[role="link"][tabindex="0"]:has([data-testid="tweetText"])',
  media: '[data-testid="tweetPhoto"] img, video',
};

// The newer layout uses tooltip links for timestamps. The first status link can
// belong to a quoted post, whose article has no timestamp link of its own.
const frame = '[data-slot="embedded-tweet-frame"]';
const modern: DomSelectors = {
  post: xSelectors.post,
  permalink: 'a[data-base-ui-tooltip-trigger][href*="/status/"]',
  author: 'a[href] > div[dir="auto"]:not([lang])',
  name: 'a[href] > div[dir="auto"]:not([lang])',
  content: `div[lang][dir="auto"]:not(${frame} *)`,
  quote: frame,
  media: 'img[src^="https://pbs.twimg.com/media/"], video',
};

const embedded: DomSelectors = {
  ...modern,
  permalink: 'a[aria-hidden="true"][href*="/status/"]',
  author: 'span[dir="ltr"]',
  name: 'div[dir="auto"]:not([lang])',
  content: 'div[lang][dir="auto"]',
};

function selectorsFor(element: Element): DomSelectors {
  return element.matches('[data-testid="tweet"]') ? xSelectors : modern;
}

function xPart(element: Element, ref: PostRef): PostPart {
  if (selectorsFor(element) === xSelectors) {
    return domPart(element, ref, xSelectors);
  }
  const part = domPart(element, ref, modern, 1);
  const quote = element.querySelector(frame);
  const quotedRef = quote && refFor(quote, "x", embedded);
  if (!quote || !quotedRef) {
    return part;
  }
  const quoted = domPart(quote, quotedRef, embedded, 1);
  const handle = quoted.author.handle.replace(/^@/u, "");
  return { ...part, quoted: { ...quoted, author: { ...quoted.author, id: `/${handle}`, handle } } };
}

export const xAdapter = domAdapter(
  "x",
  (value) => {
    try {
      return /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/u.test(new URL(value).hostname);
    } catch {
      return false;
    }
  },
  () => false,
  xSelectors,
  (ref, document) => {
    const parts = xAdapter.entries(document).map((entry) => xPart(entry.element, entry.ref));
    const pagePost = postAddress(document.URL);
    const linked = pagePost?.platform === "x" ? conversationThread(parts, pagePost.id) : parts;
    const selected = linked.find((part) => part.id === ref.id);
    if (!selected) {
      throw new Error("X posts must be saved from a loaded post in the Reader extension.");
    }
    // X never shows every reply, so its threads are always marked partial.
    return Promise.resolve(unrollThread(selected, linked, true));
  },
  undefined,
  (element) => refFor(element, "x", selectorsFor(element)),
);

/**
 * X's markup has no reply edges. On a conversation page, the author's own thread is the run
 * of their posts directly around the focal post: earlier parts above it, later parts below,
 * before anyone else's reply. Feeds never get these edges, so unrelated posts never join.
 */
export function conversationThread(parts: readonly PostPart[], focalId: string): PostPart[] {
  const focal = parts.findIndex((part) => part.id === focalId);
  const author = parts[focal]?.author.id;
  if (author === undefined) {
    return [...parts];
  }
  let first = focal;
  while (parts[first - 1]?.author.id === author) {
    first -= 1;
  }
  let last = focal;
  while (parts[last + 1]?.author.id === author) {
    last += 1;
  }
  return parts.map((part, index) => {
    const previous = parts[index - 1];
    return previous && index > first && index <= last && !part.inReplyTo
      ? { ...part, inReplyTo: previous.id }
      : part;
  });
}
