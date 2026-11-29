// @vitest-environment happy-dom
import { normalizedSourceUrl, sameSourceUrl } from "@mdbase-reader/core";
import { expect, it } from "vitest";

import { xAdapter } from "./x.js";

it.each([17, 43, 97])("retains one visible card per post identity (seed %i)", (seed) => {
  const ids = Array.from({ length: 12 }, (_, index) => String(seed * 100 + index));
  const card = (id: string, host: string, label: string): string =>
    `<article data-testid="tweet"><a href="https://${host}/fixture/status/${id}?ref=feed#photo"><time></time></a><div data-testid="tweetText">${label}</div></article>`;
  // Only repeat cards already seen, so the expected first-occurrence order stays fixed.
  let state = seed;
  const html = ids
    .map((id, index) => {
      state = (state * 48271) % 2147483647;
      const earlierId = ids[state % (index + 1)]!;
      return [
        card(id, "twitter.com", `First ${id}`),
        card(String(seed * 100 + 50), "x.com", "Shared post"),
        card(earlierId, "mobile.x.com", `Duplicate ${earlierId}`),
        card("not-an-id", "x.com", "Malformed post"),
      ].join("");
    })
    .join("");
  const doc = new DOMParser().parseFromString(html, "text/html");
  const items = xAdapter.items(doc);
  const expected = [ids[0]!, String(seed * 100 + 50), ...ids.slice(1)];

  expect(items.map(({ id }) => id)).toEqual(expected);
  expect(items.filter(({ id }) => ids.includes(id)).map(({ snippet }) => snippet)).toEqual(
    ids.map((id) => `First ${id}`),
  );
  for (const { id, url } of items) {
    const identity = normalizedSourceUrl(url);
    expect(identity).toBe(`https://x.com/i/status/${id}`);
    expect(
      sameSourceUrl(`https://mobile.twitter.com/i/web/status/${id}/photo/1?s=20`, identity),
    ).toBe(true);
    expect(sameSourceUrl("10.1234/example", identity)).toBe(false);
  }
});

it.each([7, 29, 101])(
  "keeps meaningful query state across source URL aliases (seed %i)",
  (page) => {
    const identity = `https://example.test/%E6%9D%B1%E4%BA%AC?page=${String(page)}&tag=a&tag=b`;
    const alias = `HTTP://WWW.Example.test:80/東京/amp/?tag=a&UTM_Source=feed&page=${String(page)}&tag=b#note`;
    expect(normalizedSourceUrl(alias)).toBe(identity);
    expect(normalizedSourceUrl(identity)).toBe(identity);
    expect(
      sameSourceUrl(alias.replace(`page=${String(page)}&`, `page=${String(page + 1)}&`), identity),
    ).toBe(false);
    expect(sameSourceUrl(alias.replace("tag=a", "tag=c"), identity)).toBe(false);
  },
);
