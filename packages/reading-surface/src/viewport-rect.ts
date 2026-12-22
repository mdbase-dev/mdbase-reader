import type { ViewportRect } from "./types.js";

/** `rect` while any of it shows inside `bounds`, or null once it has scrolled out of them. */
export function rectInView(
  rect: ViewportRect,
  bounds: Pick<DOMRect, "left" | "top" | "right" | "bottom">,
): ViewportRect | null {
  return rect.x < bounds.right &&
    rect.x + rect.width > bounds.left &&
    rect.y < bounds.bottom &&
    rect.y + rect.height > bounds.top
    ? rect
    : null;
}
