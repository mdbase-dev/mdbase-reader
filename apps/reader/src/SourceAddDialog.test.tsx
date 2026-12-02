import { collectionId, DomainError, sourceId, type SourceSummary } from "@mdbase-reader/core";
import { describe, expect, it } from "vitest";

import { sourceAdditionProblem } from "./errors.js";
import { SourceAddDialog } from "./SourceAddDialog.js";
import { renderToStaticMarkup } from "./testing/i18n.js";

import type { SourceAdditionController } from "./use-source-addition.js";

type Lookup = SourceAdditionController["lookup"];

const idle: Lookup = {
  canCancel: false,
  cancel: () => undefined,
  progress: null,
  extensionHint: null,
  offer: null,
  notice: null,
  chapterOffer: null,
  bookOffer: null,
  saveCitationOnly: () => Promise.resolve(),
  openNoticed: () => undefined,
  confirmChapter: () => Promise.resolve(),
  findChapterBook: () => Promise.resolve(),
  saveChapterBook: () => Promise.resolve(),
};

function render(lookup: Partial<Lookup>, error: SourceAdditionController["error"] = null): string {
  return renderToStaticMarkup(
    <SourceAddDialog
      open
      busy={false}
      error={error}
      canChooseFile
      onClose={() => undefined}
      onChooseFile={() => undefined}
      onCapture={() => undefined}
      onEdit={() => undefined}
      onDropFile={() => undefined}
      lookup={{ ...idle, ...lookup }}
    />,
  );
}

const book: SourceSummary = {
  collectionId: collectionId("c"),
  id: sourceId("book"),
  path: "sources/deep-learning-2nd.md",
  title: "Deep Learning",
  creators: [],
  tags: [],
  documents: [],
  published: "2016-11-18",
  citation: { id: "dl", type: "book", ISBN: "9780262035613" },
};

describe("source addition follow-ups", () => {
  it("distinguishes an invalid capture archive from a write awaiting confirmation", () => {
    const rejected = new DomainError(
      "invalid-source-import",
      "A web archive must contain HTML bytes.",
    );
    const invalid = render({}, sourceAdditionProblem(rejected, "Could not add source", true));
    expect(invalid).toContain("<p>A web archive must contain HTML bytes.</p>");
    expect(invalid).not.toContain("pending changes");
    const pending = render(
      {},
      sourceAdditionProblem(new Error("Missing upload receipt"), "Could not add source", true),
    );
    expect(pending).toContain("pending changes menu in the header");
    expect(pending).toContain("<p>Missing upload receipt</p></details>");
  });

  it("offers browser capture alongside the existing link and file choices", () => {
    const html = render({});
    expect(html).toContain("Save from your browser");
    expect(html).toContain("optional Chrome extension");
    expect(html.indexOf("reader-extension-discovery")).toBeGreaterThan(
      html.indexOf("source-file-choice"),
    );
  });

  it("shows extension-required guidance as the main message rather than hidden details", () => {
    const message = "Save X posts from their live page using the mdbase Reader extension.";
    const html = render({ extensionHint: message });
    expect(html).toContain(`role="alert"><p>${message}</p>`);
    expect(html).not.toContain("Couldn’t confirm this source was added");
    expect(html).not.toContain("<details>");
  });

  it("states outcomes plainly and keeps the underlying error in its details", () => {
    const notice = render({
      notice: {
        message: "The source was saved without its citation. You can add one in its Citation tab.",
        detail: "Citekey taken.",
        sourceId: sourceId("s"),
      },
    });
    expect(notice).not.toContain("Added.");
    expect(notice).toMatch(/<details><summary>Details<\/summary><p>Citekey taken.<\/p>/u);
    const offer = render({ offer: { title: "A page", reason: "HTTP 403 from origin" } });
    expect(offer).toContain(
      "Reader couldn’t open that page, but it found the citation for “A page”",
    );
    expect(offer).toMatch(/<summary>Details<\/summary><p>HTTP 403 from origin<\/p>/u);
  });

  it("reviews a chapter DOI by its fields and names books without their record paths", () => {
    const html = render({
      chapterOffer: {
        key: "k",
        books: [book],
        candidate: {
          citation: {
            id: "ch",
            type: "chapter",
            title: "Optimisation",
            author: [{ given: "Ian", family: "Goodfellow" }, { literal: "A Lab" }],
            "container-title": "Deep Learning",
            issued: { "date-parts": [[2016, 11]] },
            page: "271-325",
            DOI: "10.1000/ch8",
          },
          provenance: { kind: "registry", name: "doi.org", retrievedAt: "2026-01-01T00:00:00Z" },
          warnings: [],
        },
      } as unknown as Lookup["chapterOffer"],
    });
    for (const text of [
      "Ian Goodfellow, A Lab",
      "Deep Learning",
      "2016",
      "271-325",
      "10.1000/ch8",
    ]) {
      expect(html).toContain(`<dd>${text}</dd>`);
    }
    expect(html).toContain("<summary>Full citation (CSL-JSON)</summary>");
    expect(html).toContain("Deep Learning · ISBN 9780262035613 · 2016</option>");
    expect(html).not.toContain(book.path);
  });
});
