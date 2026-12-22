import { annotationId, collectionId, dateTime, fileRevision, sourceId } from "@mdbase-reader/core";
import { expect, it, vi } from "vitest";

import { annotationEditorKeys } from "./annotation-draft-actions.js";
import {
  browseAnnotations,
  countAnnotationColors,
  indexAnnotations,
  searchAnnotationIndex,
} from "./annotation-list-order.js";
import { navigateToAnnotation } from "./annotation-navigation.js";

import type { Annotation } from "@mdbase-reader/core";
import type { ReadingSurface } from "@mdbase-reader/reading-surface";
const base: Annotation = {
  id: annotationId("a"),
  collectionId: collectionId("c"),
  sourceId: sourceId("s"),
  source: "[[s]]",
  annotationType: "highlight",
  body: "> Quoted passage",
  tags: [],
  createdAt: dateTime("2026-01-01T00:00:00Z"),
};
function pdf(id: string, pageIndex: number, y: number): Annotation {
  return {
    ...base,
    id: annotationId(id),
    target: {
      pdf: {
        pageIndex,
        coordinateSpace: { profile: "test", origin: "top_left", box: "crop" },
        quadPoints: [[0, y, 20, y, 0, y + 10, 20, y + 10]],
      },
    },
  };
}
it("orders PDF passages by page and vertical position, not creation sequence", () => {
  const values = [pdf("late", 10, 0), pdf("low", 2, 40), pdf("high", 2, 10)];
  expect(browseAnnotations(values, "", "all", "document").map(({ id }) => id)).toEqual([
    "high",
    "low",
    "late",
  ]);
});
it("orders by canonical file and revision before comparing passage positions", () => {
  const first = fileRevision("sha256:aaaaaa");
  const second = fileRevision("sha256:bbbbbb");
  const file = "[[files/Étude Straße 📖.pdf]]";
  const sameFile = "[Chapter](<files/E\u0301tude STRASSE 📖.pdf#page=2>)";
  const early = { ...pdf("early", 1, 10), document: { file: sameFile, revision: first } };
  const late = { ...pdf("late", 10, 0), document: { file, revision: first } };
  const revised = { ...pdf("revised", 0, 0), document: { file, revision: second } };
  const other = {
    ...pdf("other", 0, 0),
    document: { file: "[[files/Z.pdf]]", revision: first },
  };
  const input = Object.freeze([other, revised, late, early]);
  const ordered = (values: readonly Annotation[]): Annotation[] =>
    indexAnnotations(values, "document").map(({ annotation }) => annotation);
  expect(ordered(input)).toEqual([early, late, revised, other]);

  const moved = { ...early, document: other.document };
  expect(ordered([other, revised, late, moved])).toEqual([late, revised, other, moved]);
  expect(ordered([])).toEqual([]);
});

it("preserves stable ties and all positions in a large single-document index", () => {
  const document = { file: "[[files/巻.pdf]]", revision: fileRevision("sha256:aaaaaa") };
  const values = Array.from({ length: 10_000 }, (_, y) => ({ ...pdf(String(y), 2, y), document }));
  const tied = { ...values[0]!, body: "Second record at the same position" };
  const input = Object.freeze([...values].reverse().concat(tied));
  const ordered = indexAnnotations(input, "document");
  expect(ordered).toHaveLength(values.length + 1);
  expect(ordered[0]?.annotation).toBe(values[0]);
  expect(ordered[1]?.annotation).toBe(tied);
  expect(ordered.slice(2).every(({ annotation }, i) => annotation === values[i + 1])).toBe(true);
});

it("orders HTML offsets in the same text basis and puts unlocated annotations last", () => {
  const position = (start: number): NonNullable<Annotation["target"]> => ({
    textPosition: {
      basis: { profile: "test", hash: "text" },
      unit: "unicode_code_point",
      start,
      end: start + 10,
    },
  });
  const values = [
    base,
    { ...base, id: annotationId("later"), target: position(100) },
    { ...base, id: annotationId("earlier"), target: position(2) },
  ];
  expect(browseAnnotations(values, "", "all", "document").map(({ id }) => id)).toEqual([
    "earlier",
    "later",
    "a",
  ]);
});
it("filters authored comments rather than quotation-only annotations", () => {
  const comment = {
    ...base,
    id: annotationId("comment"),
    body: "> Passage\n\nA useful observation.",
  };
  expect(browseAnnotations([base, comment], "USEFUL", "comments", "document")).toEqual([comment]);
  expect(browseAnnotations([base], "", "comments", "document")).toEqual([]);
  expect(browseAnnotations([base, comment], "missing", "all", "newest")).toEqual([]);
});
it("reflects in-place comment edits and index changes in search and palette counts", () => {
  const screenshot = { ...base, id: annotationId("screenshot"), body: "![[files/figure.png]]" };
  const comment = {
    ...base,
    id: annotationId("comment"),
    body: "> Passage\n\n![[files/figure.png]]\n\nA useful observation.",
  };
  const index = indexAnnotations([base, screenshot, comment], "document");

  expect(searchAnnotationIndex(index, "", "comments")).toEqual([comment]);
  expect(searchAnnotationIndex(index, "  USEFUL  ", "comments")).toEqual([comment]);
  expect(searchAnnotationIndex(index, "Passage", "comments")).toEqual([comment]);
  expect(searchAnnotationIndex(index, "missing", "comments")).toEqual([]);

  expect(countAnnotationColors(index, "comments").get("yellow")).toBe(1);
  comment.body = "> Passage";
  expect(searchAnnotationIndex(index, "", "comments")).toEqual([]);
  expect(countAnnotationColors(index, "comments").get("yellow")).toBe(0);

  const added = { ...base, body: "A new observation." };
  index.push(...indexAnnotations([added], "document"));
  expect(searchAnnotationIndex(index, "new observation", "comments")).toEqual([added]);
  expect(countAnnotationColors(index, "comments").get("yellow")).toBe(1);

  added.body = "A revised observation.";
  expect(searchAnnotationIndex(index, "new observation", "comments")).toEqual([]);
  expect(searchAnnotationIndex(index, "revised", "comments")).toEqual([added]);
});
it("uses numeric EPUB CFI ordering rather than lexical page ordering", () => {
  const later = {
    ...base,
    id: annotationId("later"),
    target: { epub: { cfi: "epubcfi(/6/10[chapter]!/4/2:0)" } },
  };
  const earlier = {
    ...base,
    id: annotationId("earlier"),
    target: { epub: { cfi: "epubcfi(/6/2[chapter]!/4/2:0)" } },
  };
  expect(browseAnnotations([later, earlier], "", "all", "document")).toEqual([earlier, later]);
});
it("delegates save and dismiss keys without stealing a handled completion-menu Escape", () => {
  const dismiss = vi.fn(),
    save = vi.fn();
  const event = {
    key: "Escape",
    ctrlKey: false,
    metaKey: false,
    defaultPrevented: true,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
  annotationEditorKeys(event, dismiss, save);
  expect(dismiss).not.toHaveBeenCalled();
  annotationEditorKeys({ ...event, defaultPrevented: false }, dismiss, save);
  expect(dismiss).toHaveBeenCalledOnce();
  annotationEditorKeys(
    { ...event, key: "s", metaKey: true, defaultPrevented: false },
    dismiss,
    save,
  );
  expect(save).toHaveBeenCalledOnce();
  annotationEditorKeys({ ...event, key: "Enter", defaultPrevented: false }, dismiss, save);
  expect(save).toHaveBeenCalledOnce();
  annotationEditorKeys(
    { ...event, key: "Enter", ctrlKey: true, defaultPrevented: false },
    dismiss,
    save,
  );
  expect(save).toHaveBeenCalledTimes(2);
});

it("distinguishes unsupported anchors from failed passage navigation", async () => {
  const goTo = vi.fn();
  const surface = { goTo, capabilities: {} } as unknown as ReadingSurface;
  await expect(
    navigateToAnnotation({ ...base, target: { quote: { exact: "Preserved quotation" } } }, surface),
  ).rejects.toThrow("no supported link to a passage");
  expect(goTo).not.toHaveBeenCalled();
});

it("goes to an extension highlight, saved by its quotation alone, in the web copy", async () => {
  const document = { file: "[[essay.readable.html]]", revision: fileRevision("sha256:aaaaaa") };
  const highlight = { ...base, document, target: { quote: { exact: "Saved from the page" } } };
  const goToAnnotation = vi.fn().mockResolvedValue(true);
  const surface = {
    kind: "html",
    document: { document },
    capabilities: { annotationNavigation: { goToAnnotation } },
  } as unknown as ReadingSurface;
  await expect(navigateToAnnotation(highlight, surface)).resolves.toBeUndefined();
  expect(goToAnnotation).toHaveBeenCalledWith(highlight);
  const pdfQuote = { ...highlight, document: { ...document, file: "[[essay.pdf]]" } };
  await expect(
    navigateToAnnotation(pdfQuote, {
      ...surface,
      kind: "pdf",
      document: { document: pdfQuote.document },
    } as unknown as ReadingSurface),
  ).rejects.toThrow("no supported link to a passage");
});

it("reports missing passages and rejects failed navigation instead of silently succeeding", async () => {
  const goTo = vi.fn().mockResolvedValue(false);
  const surface = { goTo, capabilities: {} } as unknown as ReadingSurface;
  await expect(navigateToAnnotation(pdf("pdf", 1, 0), surface)).rejects.toThrow("Could not locate");
  goTo.mockRejectedValue(new Error("Renderer failed"));
  await expect(navigateToAnnotation(pdf("pdf", 1, 0), surface)).rejects.toThrow("Renderer failed");
  goTo.mockResolvedValue(true);
  await expect(navigateToAnnotation(pdf("pdf", 1, 0), surface)).resolves.toBeUndefined();
});

it("checks a revised HTML quotation before following its stored reading position", async () => {
  const file = "[[essay.html]]";
  const document = { file, revision: fileRevision("sha256:aaaaaa") };
  const position = { kind: "html" as const, href: file, progression: 0.5 };
  const annotation = {
    ...base,
    document,
    target: { html: { css: "p" }, quote: { exact: "Passage" }, position },
  };
  const goTo = vi.fn().mockResolvedValue(true);
  const goToAnnotation = vi.fn().mockResolvedValue(false);
  const surface = {
    kind: "html",
    document: { document: { file, revision: fileRevision("sha256:bbbbbb") } },
    goTo,
    capabilities: { annotationNavigation: { goToAnnotation } },
  } as unknown as ReadingSurface;
  await expect(navigateToAnnotation(annotation, surface)).rejects.toThrow("Could not locate");
  expect(goToAnnotation).toHaveBeenCalledWith(annotation);
  expect(goTo).not.toHaveBeenCalled();
});
