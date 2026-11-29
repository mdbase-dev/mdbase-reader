// @vitest-environment happy-dom
import { createEventEmitter, type ReadingSurface } from "@mdbase-reader/reading-surface";
import { act, useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createRoot } from "./testing/i18n.js";
import {
  chromeHiddenAttribute,
  pdfHeightProperty,
  useReadingChrome,
} from "./use-reading-chrome.js";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const motions = createEventEmitter<"forward" | "backward">();
const cleared = createEventEmitter<null>();
const surface = {
  capabilities: { motion: { motions }, textSelection: { cleared } },
} as unknown as ReadingSurface;
/** The height the PDF's box has: all of the window without the chrome, less with it. */
let stageHeight = 0;

function Harness(props: {
  readonly focusMode: boolean;
  readonly hover: boolean;
}): React.JSX.Element {
  const shell = useRef<HTMLDivElement>(null);
  useReadingChrome({ shell, ...props, autoHide: false, surface, onChange: relayout });
  return (
    <div ref={shell} className="reader-shell">
      <div className="document-renderer-stage">
        <div className="pdf-viewer" />
      </div>
    </div>
  );
}
const relayout = vi.fn();
const shell = (): HTMLElement => {
  const element = host.querySelector<HTMLElement>(".reader-shell");
  if (!element) {
    throw new Error("No shell");
  }
  return element;
};
const hidden = (): boolean => shell().hasAttribute(chromeHiddenAttribute);
const kept = (): string => shell().style.getPropertyValue(pdfHeightProperty);
const render = (focusMode: boolean, hover = true): void => {
  act(() => root.render(<Harness focusMode={focusMode} hover={hover} />));
  Object.defineProperty(host.querySelector(".document-renderer-stage"), "clientHeight", {
    configurable: true,
    get: () => stageHeight,
  });
};
const scroll = (motion: "forward" | "backward"): void => {
  act(() => motions.emit(motion));
  stageHeight = hidden() ? 1000 : 914;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  stageHeight = 914;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("keeps a PDF at the height it has without the chrome while the chrome comes and goes", () => {
  render(true);
  expect(kept()).toBe("");
  scroll("forward");
  expect(hidden()).toBe(true);

  // Scrolling back brings the chrome over a PDF that stays as tall as it was.
  scroll("backward");
  expect(hidden()).toBe(false);
  expect(kept()).toBe("1000px");

  // The height is kept, not measured again while the box is on its way back.
  scroll("forward");
  stageHeight = 960;
  scroll("backward");
  expect(kept()).toBe("1000px");

  // Another window size has another height.
  act(() => void globalThis.dispatchEvent(new Event("resize")));
  expect(kept()).toBe("");
  scroll("forward");
  scroll("backward");
  expect(kept()).toBe("1000px");

  // Out of the mode the chrome is back to stay, and the PDF takes the height it is given.
  render(false);
  expect(hidden()).toBe(false);
  expect(kept()).toBe("");
});

it("leaves the chrome away when a mouse clicks in the page, and brings it back to a tap", () => {
  render(true);
  scroll("forward");
  act(() => cleared.emit(null));
  expect(hidden()).toBe(true);

  render(true, false);
  scroll("forward");
  act(() => cleared.emit(null));
  expect(hidden()).toBe(false);
});
