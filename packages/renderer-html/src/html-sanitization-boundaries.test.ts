// @vitest-environment jsdom
import { expect, it } from "vitest";

import { prepareHtmlDocument } from "./html-document.js";

it.each([
  { depth: 16, scheme: "javascript", separator: ":" },
  { depth: 64, scheme: "JaVaScRiPt", separator: "&#58;" },
  { depth: 128, scheme: "data", separator: ":" },
])(
  "sanitizes deep markup while preserving inert reader content (depth $depth)",
  ({ depth, scheme, separator }) => {
    const source = `<main dir="rtl">${"<section>".repeat(depth)}
    <p id="passage">שלום 📖</p>
    <script>/* fixture */</script><iframe title="fixture"></iframe>
    <a id="unsafe" href=" ${scheme}${separator}fixture">Link text</a>
    <a id="local" href="#passage">Local reference</a>
    <img alt="Unsafe image" src="data:text/plain,fixture">
    <svg aria-label="Diagram"><circle r="4" onload="void(0)"/></svg>
    ${"</section>".repeat(depth)}</main>`;

    const doc = new DOMParser().parseFromString(prepareHtmlDocument(source), "text/html");
    expect(doc.querySelectorAll("main section")).toHaveLength(depth);
    expect(doc.querySelector("main")?.getAttribute("dir")).toBe("rtl");
    expect(doc.getElementById("passage")?.textContent).toBe("שלום 📖");
    expect(doc.querySelector("script, iframe, [onload]")).toBeNull();
    expect(doc.getElementById("unsafe")?.outerHTML).toBe('<a id="unsafe">Link text</a>');
    expect(doc.getElementById("local")?.getAttribute("href")).toBe("#passage");
    expect(doc.querySelector('img[alt="Unsafe image"]')?.hasAttribute("src")).toBe(false);
    expect(doc.querySelector("svg circle")?.getAttribute("r")).toBe("4");
  },
);
