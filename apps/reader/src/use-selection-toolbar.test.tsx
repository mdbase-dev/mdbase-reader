// @vitest-environment happy-dom
import { createEventEmitter } from "@mdbase-reader/reading-surface";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createRoot } from "./testing/i18n.js";
import {
  useSelectionToolbar,
  type SelectionToolbarController,
  type TextComposerSelection,
} from "./use-selection-toolbar.js";

import type { Annotation } from "@mdbase-reader/core";
import type { ReaderLocator, ReadingSurface, ViewportRect } from "@mdbase-reader/reading-surface";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const at = (y: number): ViewportRect => ({ x: 10, y, width: 80, height: 16 });
const selection = {
  kind: "text",
  value: { target: { quote: { exact: "The marsh" } }, anchor: at(300) },
} as unknown as TextComposerSelection;
let phone = false;
let inView: ViewportRect | null;
let toolbar: SelectionToolbarController;
let root: ReturnType<typeof createRoot>;

function open(canLocate = true): {
  scroll(): void;
  changeLocation(): void;
  clear(): void;
} {
  const locations = createEventEmitter<ReaderLocator>();
  const moved = createEventEmitter<null>();
  const cleared = createEventEmitter<null>();
  const surface = {
    locations,
    capabilities: {
      textSelection: { moved, cleared, ...(canLocate ? { selectionRect: () => inView } : {}) },
    },
  } as unknown as ReadingSurface;
  function Harness(): null {
    toolbar = useSelectionToolbar(surface);
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => toolbar.showSelection(selection));
  expect(toolbar.state?.rect).toEqual(at(300));
  return {
    scroll: () => act(() => moved.emit(null)),
    changeLocation: () => act(() => locations.emit({} as ReaderLocator)),
    clear: () => act(() => cleared.emit(null)),
  };
}
const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  phone = false;
  inView = at(300);
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("steps aside while the document moves, then returns beside the selection", () => {
  const document = open();
  document.scroll();
  expect(toolbar.state).toBeNull();
  wait(100);
  document.changeLocation();
  wait(100);
  expect(toolbar.state).toBeNull();
  inView = at(240);
  wait(60);
  expect(toolbar.state).toEqual({ target: { kind: "selection", selection }, rect: at(240) });
});

it("stays away while the selection is out of view and returns with it", () => {
  const document = open();
  inView = null;
  document.scroll();
  wait(500);
  expect(toolbar.state).toBeNull();
  inView = at(120);
  document.scroll();
  wait(200);
  expect(toolbar.state?.rect).toEqual(at(120));
});

it("does not return once the selection has been cleared", () => {
  const document = open();
  document.scroll();
  document.clear();
  wait(500);
  expect(toolbar.state).toBeNull();
});

it("closes for good where the document cannot say where the selection is", () => {
  const document = open(false);
  document.changeLocation();
  wait(500);
  expect(toolbar.state).toBeNull();
});

it("closes a clicked highlight's actions when the document moves", () => {
  const document = open();
  act(() => toolbar.showAnnotation({ id: "a1" } as unknown as Annotation));
  document.scroll();
  wait(500);
  expect(toolbar.state).toBeNull();
});

it("keeps a phone's selection actions in its bottom bar while the page scrolls", () => {
  const document = open();
  phone = true;
  document.scroll();
  expect(toolbar.state?.target.kind).toBe("selection");
});
