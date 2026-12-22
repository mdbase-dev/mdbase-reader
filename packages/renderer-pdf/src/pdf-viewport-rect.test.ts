// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import {
  createPdfViewportLocator,
  pageRectsToViewport,
  unionViewportRect,
} from "./pdf-viewport-rect.js";

import type { Rect } from "@embedpdf/models";

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  origin: { x, y },
  size: { width, height },
});

describe("PDF viewport rectangles", () => {
  it("surrounds every line of a selection, not just the one released on", () => {
    expect(
      unionViewportRect([
        { x: 120, y: 200, width: 300, height: 14 },
        { x: 100, y: 216, width: 340, height: 14 },
        { x: 100, y: 232, width: 80, height: 14 },
      ]),
    ).toEqual({ x: 100, y: 200, width: 340, height: 46 });
    expect(unionViewportRect([])).toBeNull();
  });

  it("places page rectangles at the current zoom and offsets them by the scroller", () => {
    // Page 1 starts 1000px down the scroller, and the viewer is zoomed to 2×.
    const place = (pageIndex: number, value: Rect): Rect =>
      rect(
        10 + value.origin.x * 2,
        pageIndex * 1000 + value.origin.y * 2,
        value.size.width * 2,
        value.size.height * 2,
      );
    expect(
      pageRectsToViewport(
        [
          { pageIndex: 0, rect: rect(50, 450, 100, 10) },
          { pageIndex: 1, rect: rect(50, 5, 60, 10) },
        ],
        place,
        { left: 40, top: -800 },
      ),
    ).toEqual({ x: 150, y: 100, width: 200, height: 130 });
  });

  it("skips pages the viewer has not laid out", () => {
    expect(
      pageRectsToViewport([{ pageIndex: 3, rect: rect(0, 0, 10, 10) }], () => null, {
        left: 0,
        top: 0,
      }),
    ).toBeNull();
  });

  it("can leave out a selection that has scrolled away from the viewport", () => {
    const viewport = document.createElement("div");
    viewport.style.overflowY = "auto";
    const pages = document.createElement("div");
    pages.style.cssText =
      "position: relative; margin-left: auto; margin-right: auto; width: 600px; height: 9000px;";
    viewport.append(pages);
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).append(viewport);
    document.body.append(host);
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 600, 500));
    const scroller = vi.spyOn(pages, "getBoundingClientRect");
    scroller.mockReturnValue(new DOMRect(0, -200, 600, 9000));
    const locate = createPdfViewportLocator(
      () => host as never,
      (_pageIndex, value) => value,
    );
    const rects = [{ pageIndex: 0, rect: rect(50, 450, 100, 10) }];
    expect(locate(rects, true)).toEqual({ x: 50, y: 250, width: 100, height: 10 });
    scroller.mockReturnValue(new DOMRect(0, -900, 600, 9000));
    expect(locate(rects, true)).toBeNull();
    expect(locate(rects)).toEqual({ x: 50, y: -450, width: 100, height: 10 });
    host.remove();
  });
});
