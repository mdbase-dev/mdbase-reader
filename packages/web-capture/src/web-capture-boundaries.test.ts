// @vitest-environment happy-dom
import { htmlDocumentText } from "@mdbase-reader/renderer-html";
import { expect, it } from "vitest";

import { webCaptureImport, type WebCaptureImport } from "./web-capture.js";

const url = "https://example.test/article";
const parse = (html: string): Document => new DOMParser().parseFromString(html, "text/html");
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const capture = (html: string): Promise<WebCaptureImport> =>
  webCaptureImport({
    submittedUrl: url,
    canonicalUrl: url,
    retrievedAt: "2026-08-14T00:00:00.000Z",
    html,
  });

it.each([17, 31, 67, 127])(
  "preserves article text through malformed markup (depth %i)",
  async (depth) => {
    const passage = "مَرْحَبًا بالعالم — שלום — Café 📚";
    const html = `<!doctype html><html lang="ar"><head><title>Boundary article</title></head>
    <body><article><h1>Boundary article</h1>
    <p>This opening paragraph gives the extractor enough prose to recognize the article body.
    <p>${"<span>".repeat(depth)}${passage}${"</span>".repeat(depth)}
    <p>The closing paragraph remains readable even when the source omitted paragraph end tags.
    <script>/* inert fixture marker */</script><iframe title="discard"></iframe>
    <a href="javascript:void(0)">discard destination</a>
    <a href="data:text/plain,fixture">discard data destination</a>
    <svg xmlns="http://www.w3.org/2000/svg" onload="void(0)"><circle r="4"/></svg>
    </article></body></html>`;

    const result = await capture(html);
    const readable = parse(decode(result.bytes));
    expect(htmlDocumentText(readable)).toContain(passage);
    expect(htmlDocumentText(readable)).toContain("The closing paragraph remains readable");
    expect(readable.querySelector("script, iframe, [onload]")).toBeNull();
    expect(readable.querySelector('[href^="javascript:"], [href^="data:"]')).toBeNull();
    expect(decode(result.archive.bytes)).toBe(html);
  },
);

it.each([
  '{"@type":"Article",',
  '{"@graph":[null,42,{"@type":["Person",null]}]}',
  "[".repeat(40) + '{"@type":["Person",null],"name":null}' + "]".repeat(40),
])("recovers usable metadata after an invalid or unusable JSON-LD block (%#)", async (noise) => {
  const result = await capture(`<!doctype html><html><head><title>Readable title</title>
    <script type="application/ld+json">${noise}</script>
    <meta name="citation_title" content="Citation title">
    <meta name="citation_author" content="Jane Example">
    <meta name="citation_author" content="   ">
    </head><body><article><p>This article remains readable even when the publisher metadata is incomplete.</p></article></body></html>`);
  expect(result.title).toBe("Readable title");
  expect(result.metadata.authors).toEqual(["Jane Example"]);
  expect(htmlDocumentText(parse(decode(result.bytes)))).toContain("This article remains readable");
});
