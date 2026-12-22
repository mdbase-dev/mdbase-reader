import { expect, it } from "vitest";

import { rectInView } from "./viewport-rect.js";

const bounds = { left: 200, top: 100, right: 800, bottom: 700 };

it("keeps a rectangle that shows at all, and drops one scrolled out of view", () => {
  const at = (y: number, height = 40): ReturnType<typeof rectInView> =>
    rectInView({ x: 300, y, width: 200, height }, bounds);
  expect(at(300)).toEqual({ x: 300, y: 300, width: 200, height: 40 });
  expect(at(80)).not.toBeNull();
  // Taller than the view, with both ends outside it.
  expect(at(-500, 2000)).not.toBeNull();
  expect(at(60)).toBeNull();
  expect(at(700)).toBeNull();
});
