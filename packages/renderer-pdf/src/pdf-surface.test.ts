import { annotationId, fileId, fileRevision } from "@mdbase-reader/core";
import { describe, expect, it, vi } from "vitest";

import { EmbedPdfSurface } from "./pdf-surface.js";

import type { EmbedPdfRuntime } from "./embedpdf-runtime.js";
import type { AreaSelectionDraft, TextSelectionDraft } from "@mdbase-reader/reading-surface";

function runtimeFixture(): {
  readonly runtime: EmbedPdfRuntime;
  readonly cancelAreaSelection: ReturnType<typeof vi.fn>;
  readonly goToPage: ReturnType<typeof vi.fn>;
  readonly setAnnotations: ReturnType<typeof vi.fn>;
  readonly setActiveAnnotation: ReturnType<typeof vi.fn>;
  emitArea(selection: AreaSelectionDraft): void;
  emitText(selection: TextSelectionDraft): void;
  emitPage(pageIndex: number): void;
  emitActivation(id: ReturnType<typeof annotationId>): void;
} {
  let areaListener: ((selection: AreaSelectionDraft) => void) | undefined;
  let pageListener: ((pageIndex: number) => void) | undefined;
  let textListener: ((selection: TextSelectionDraft) => void) | undefined;
  let activationListener: ((id: ReturnType<typeof annotationId>) => void) | undefined;
  const goToPage = vi.fn();
  const cancelAreaSelection = vi.fn();
  const setAnnotations = vi.fn();
  const setActiveAnnotation = vi.fn();
  return {
    runtime: {
      currentPageIndex: () => 2,
      pageCount: () => Promise.resolve(20),
      goToPage,
      beginAreaSelection: vi.fn(),
      cancelAreaSelection,
      clearTextSelection: vi.fn(),
      setAnnotations,
      setActiveAnnotation,
      onAreaSelected: (listener) => {
        areaListener = listener;
        return () => {
          areaListener = undefined;
        };
      },
      onPageChanged: (listener) => {
        pageListener = listener;
        return () => {
          pageListener = undefined;
        };
      },
      onTextSelected: (listener) => {
        textListener = listener;
        return () => {
          textListener = undefined;
        };
      },
      onAnnotationActivated: (listener) => {
        activationListener = listener;
        return () => {
          activationListener = undefined;
        };
      },
      destroy: vi.fn(),
    },
    cancelAreaSelection,
    goToPage,
    setAnnotations,
    setActiveAnnotation,
    emitArea: (selection) => areaListener?.(selection),
    emitText: (selection) => textListener?.(selection),
    emitPage: (pageIndex) => pageListener?.(pageIndex),
    emitActivation: (id) => activationListener?.(id),
  };
}

const document = {
  document: {
    fileId: fileId("file-1"),
    file: "[[files/example.pdf]]",
    revision: fileRevision("sha256:a8ca22"),
  },
  mediaType: "application/pdf",
  url: "https://files.example/document.pdf",
} as const;

it("verifies annotation containment against real page count, not approximate location", async () => {
  const fixture = runtimeFixture();
  const surface = new EmbedPdfSurface(document, {
    ...fixture.runtime,
    pageCount: () => Promise.resolve(20),
  });
  const contains = surface.capabilities.annotationRange!.contains;
  await expect(
    contains({ kind: "pages", start: 2, end: 9 }, { position: { kind: "pdf", pageIndex: 2 } }),
  ).resolves.toBe(true);
  await expect(
    contains({ kind: "pages", start: 2, end: 9 }, { position: { kind: "pdf", pageIndex: 10 } }),
  ).resolves.toBe(false);
  await expect(
    contains({ kind: "pages", start: 2, end: 22 }, { position: { kind: "pdf", pageIndex: 3 } }),
  ).resolves.toBeNull();
  await expect(
    contains(
      { kind: "pages", start: 2, end: 9 },
      { quote: { exact: "cross-page selection without exact geometry" } },
    ),
  ).resolves.toBeNull();
  await surface.destroy();
});

describe("PDF source-part ranges", () => {
  it("validates inclusive absolute chapter pages and measures only the chapter", async () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const range = await surface.resolveReadingRange({ kind: "pages", start: 10, end: 19 });
    expect(range.valid).toBe(true);
    if (!range.valid) {
      throw new Error(range.message);
    }
    expect(range.start).toEqual({ kind: "pdf", pageIndex: 10 });
    expect(range.measure({ kind: "pdf", pageIndex: 9 })).toMatchObject({
      position: "before",
      progress: 0,
    });
    expect(range.measure({ kind: "pdf", pageIndex: 15 })).toMatchObject({
      position: "inside",
      progress: 0.5,
    });
    expect(range.measure({ kind: "pdf", pageIndex: 19 })).toMatchObject({
      atEnd: true,
      progress: 0.9,
    });
    expect(range.measure({ kind: "pdf", pageIndex: 20 })).toBeNull();
    expect(fixture.goToPage).not.toHaveBeenCalled();
    await expect(
      surface.resolveReadingRange({ kind: "pages", start: 0, end: 20 }),
    ).resolves.toMatchObject({ valid: false });
    await expect(
      surface.resolveReadingRange({ kind: "pages", start: 3, end: 2 }),
    ).resolves.toMatchObject({ valid: false });
    const single = await surface.resolveReadingRange({ kind: "pages", start: 0, end: 0 });
    if (!single.valid) {
      throw new Error(single.message);
    }
    expect(single.measure({ kind: "pdf", pageIndex: 0 })).toMatchObject({
      progress: 0,
      atEnd: true,
    });
    expect(single.measure({ kind: "pdf", pageIndex: 1 })).toMatchObject({
      position: "after",
      progress: 1,
    });
  });
});

describe("EmbedPdfSurface", () => {
  it("publishes activated saved annotations", () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const activated = vi.fn();
    surface.capabilities.annotationActivation?.activations.subscribe(activated);

    const id = annotationId("ann-pdf");
    fixture.emitActivation(id);

    expect(activated).toHaveBeenCalledWith(id);
  });

  it("translates zero-based Reader locations to the EmbedPDF runtime", async () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const locations = vi.fn();
    surface.locations.subscribe(locations);

    expect(surface.currentLocation()).toEqual({ kind: "pdf", pageIndex: 2 });
    await expect(surface.goTo({ kind: "pdf", pageIndex: 7 })).resolves.toBe(true);
    expect(fixture.goToPage).toHaveBeenCalledWith(7);
    fixture.emitPage(8);
    expect(surface.currentLocation()).toEqual({ kind: "pdf", pageIndex: 8 });
    expect(locations).toHaveBeenCalledWith({ kind: "pdf", pageIndex: 8 });
  });

  it("forwards durable capture data without persisting renderer state", () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const listener = vi.fn();
    surface.capabilities.areaSelection?.selections.subscribe(listener);
    const selection: AreaSelectionDraft = {
      pageIndex: 4,
      rect: { x: 10, y: 20, width: 30, height: 40 },
      coordinateProfile: "embedpdf-capture-page-points-v1",
      image: new Blob(["png"]),
      imageType: "image/png",
      scale: 4,
      withAnnotations: false,
    };

    fixture.emitArea(selection);
    expect(fixture.cancelAreaSelection).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(selection);
  });

  it("publishes text selections with quote and PDF geometry", () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const listener = vi.fn();
    surface.capabilities.textSelection?.selections.subscribe(listener);
    const selection: TextSelectionDraft = {
      target: {
        quote: { exact: "Selected text" },
        pdf: {
          pageIndex: 4,
          coordinateSpace: {
            profile: "embedpdf-selection-page-points-v1",
            box: "crop",
            origin: "top_left",
          },
          quadPoints: [[10, 20, 40, 20, 10, 60, 40, 60]],
        },
      },
      locator: { kind: "pdf", pageIndex: 4 },
    };

    fixture.emitText(selection);
    expect(listener).toHaveBeenCalledWith(selection);
  });

  it("reports scrolling, and where the selection sits, for actions placed beside it", () => {
    const fixture = runtimeFixture();
    const scrolls = new Set<() => void>();
    const rect = { x: 10, y: 20, width: 30, height: 12 };
    const selectionRect = vi.fn().mockReturnValueOnce(rect).mockReturnValueOnce(null);
    const surface = new EmbedPdfSurface(document, {
      ...fixture.runtime,
      selectionRect,
      onScrolled: (listener) => {
        const report = (): void => listener({} as never);
        scrolls.add(report);
        return () => scrolls.delete(report);
      },
    });
    const selection = surface.capabilities.textSelection!;
    const moved = vi.fn();
    selection.moved!.subscribe(moved);
    scrolls.forEach((report) => report());
    expect(moved).toHaveBeenCalledOnce();
    expect(selection.selectionRect!()).toEqual(rect);
    expect(selection.selectionRect!()).toBeNull();
    void surface.destroy();
    expect(scrolls.size).toBe(0);
  });

  it("binds decorations by stable file identity rather than byte revision", async () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);
    const matching = {
      collectionId: "reading" as never,
      id: "ann-1" as never,
      sourceId: "source-1" as never,
      source: "[[source-1]]",
      document: document.document,
      annotationType: "highlight",
      tags: [],
      body: "",
      createdAt: "2026-08-09T00:00:00.000Z" as never,
    };
    const previousRevision = {
      ...matching,
      id: "ann-previous-revision" as never,
      document: {
        ...matching.document,
        revision: fileRevision(`sha256:${"b".repeat(64)}`),
      },
    };
    const otherFile = {
      ...matching,
      id: "ann-other-file" as never,
      document: { ...matching.document, file: "[[papers/other.pdf]]" },
    };
    await surface.capabilities.decorations?.setAnnotations([matching, previousRevision, otherFile]);
    expect(fixture.setAnnotations).toHaveBeenCalledWith([matching, previousRevision]);

    await surface.capabilities.decorations?.setActiveAnnotation(previousRevision);
    expect(fixture.setActiveAnnotation).toHaveBeenLastCalledWith(previousRevision);
    await surface.capabilities.decorations?.setActiveAnnotation(otherFile);
    expect(fixture.setActiveAnnotation).toHaveBeenLastCalledWith(null);
  });

  it("rejects incompatible locators and releases runtime subscriptions", async () => {
    const fixture = runtimeFixture();
    const surface = new EmbedPdfSurface(document, fixture.runtime);

    await expect(surface.goTo({ kind: "epub", locator: { href: "chapter.xhtml" } })).resolves.toBe(
      false,
    );
    await surface.destroy();
    fixture.emitPage(9);
    expect(surface.currentLocation()).toEqual({ kind: "pdf", pageIndex: 2 });
  });
});
