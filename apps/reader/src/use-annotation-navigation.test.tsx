// @vitest-environment happy-dom
import { sourceId, type Annotation, type Source } from "@mdbase-reader/core";
import { createEventEmitter } from "@mdbase-reader/reading-surface";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PreviewGateway } from "./preview.js";
import { createRoot } from "./testing/i18n.js";
import { useAnnotationNavigation } from "./use-annotation-navigation.js";
import { useReadingResume } from "./use-reading-resume.js";

import type { ReaderLocator, ReadingSurface } from "@mdbase-reader/reading-surface";

const page = (pageIndex: number): ReaderLocator => ({ kind: "pdf", pageIndex });
let root: ReturnType<typeof createRoot>;
let saved: Source;
let hook: ReturnType<typeof useAnnotationNavigation>;

/** A PDF that, like the real one, cannot move until its pages are laid out. */
function openPdf(): { surface: ReadingSurface; layout(): void } {
  let current = page(0);
  let layout: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    layout = resolve;
  });
  const surface = {
    kind: "pdf",
    capabilities: {},
    locations: createEventEmitter<ReaderLocator>(),
    document: { document: saved.documents[0]!, mediaType: "application/pdf", url: "blob:pdf" },
    currentLocation: () => current,
    goTo: async (locator: ReaderLocator) => {
      await ready;
      current = locator;
      return true;
    },
  } as unknown as ReadingSurface;
  return { surface, layout };
}
const highlight = (pageIndex: number): Annotation =>
  ({
    id: "a1",
    sourceId: saved.id,
    document: saved.documents[0],
    target: { pdf: { pageIndex } },
  }) as unknown as Annotation;
const save = (): Promise<void> => Promise.resolve();

function Harness(props: { source: Source | null; surface: ReadingSurface | null }): null {
  const navigation = useAnnotationNavigation(saved.id, props.surface);
  useReadingResume({ source: props.source, surface: props.surface, save });
  // eslint-disable-next-line react-hooks/globals -- hands the hook's result to the test
  hook = navigation;
  return null;
}
async function render(source: Source | null, surface: ReadingSurface | null): Promise<void> {
  await act(async () => {
    root.render(<Harness source={source} surface={surface} />);
    await Promise.resolve();
  });
}
async function settle(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const book = (await new PreviewGateway().source(sourceId("src_anthology")))!;
  saved = {
    ...book,
    reading: {
      status: "reading",
      documentFile: book.documents[0]!.file,
      position: page(3),
    },
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await Promise.resolve();
  });
  vi.unstubAllGlobals();
});

it.each(["before", "after"])(
  "opens a closed document at the annotation when its source loads %s the document",
  async (order) => {
    const { surface, layout } = openPdf();
    await render(order === "before" ? saved : null, null);
    act(() => hook.open(highlight(0)));
    await render(order === "before" ? saved : null, surface);
    await render(saved, surface);
    await settle(layout);
    expect(surface.currentLocation()).toEqual(page(0));

    // The way back is to where the reader was, not the first page of a file just opened.
    await settle(() => hook.returnToReading!());
    expect(surface.currentLocation()).toEqual(page(3));
  },
);

it("goes from an in-flight resume, and from an open document, to the annotation", async () => {
  const { surface, layout } = openPdf();
  await render(saved, surface);
  act(() => hook.open(highlight(5)));
  await settle(layout);
  expect(surface.currentLocation()).toEqual(page(5));
  await settle(() => hook.returnToReading!());
  expect(surface.currentLocation()).toEqual(page(3));
  await settle(() => hook.open(highlight(1)));
  expect(surface.currentLocation()).toEqual(page(1));
});

it("still resumes reading when the annotation has no passage to show", async () => {
  const { surface, layout } = openPdf();
  await render(saved, null);
  act(() => hook.open({ ...highlight(0), target: { quote: { exact: "No coordinates" } } }));
  await render(saved, surface);
  await settle(layout);
  expect(hook.error).toContain("no supported link");
  expect(surface.currentLocation()).toEqual(page(3));
});
