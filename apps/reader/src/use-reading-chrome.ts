import { useEffect, type RefObject } from "react";

import type { ReadingSurface } from "@mdbase-reader/reading-surface";

const settleMs = 1400;
/** The band at the top of the window where a pointer brings reading mode's chrome back. */
const revealBandPx = 64;
const chromeSelector = ".reader-header, .mp-header";
/** Set on the shell while its chrome is hidden; styles key off it. */
export const chromeHiddenAttribute = "data-chrome-hidden";
/**
 * The height a PDF keeps while the chrome comes and goes, set on the shell. Its viewer fits
 * pages to its own height, so following the header in and out would zoom the pages each time.
 */
export const pdfHeightProperty = "--reader-pdf-height";

/**
 * Hides and shows Reader's header, tabs and phone bars so they make way for the text:
 *
 * - In reading mode they hide once the reader settles, and return while the pointer is at the
 *   top edge or focus moves into them.
 * - While a phone shows a document they hide as the reader reads on.
 *
 * Either way, scrolling back, reaching the start, or tapping the page brings them back. A mouse
 * in reading mode has the top edge for that, so its clicks stay with the text: selecting, and
 * choosing a highlight, do not move the page. A PDF keeps the height it has without the chrome
 * while this goes on: the chrome moves it down, and never re-fits its pages. This happens mid-scroll, so it sets an attribute on the shell rather than React state: re-rendering
 * the whole workspace for it cost more than the change itself.
 */
export function useReadingChrome(input: {
  readonly shell: RefObject<HTMLElement | null>;
  readonly focusMode: boolean;
  readonly autoHide: boolean;
  /** A pointer that hovers is in use, and can reach the top edge. */
  readonly hover: boolean;
  readonly surface: ReadingSurface | null;
  /** Lays the workspace out at once when the chrome changes; see `setChromeHidden`. */
  readonly onChange: () => void;
}): void {
  const { shell, focusMode, autoHide, hover, surface, onChange } = input;
  useEffect(() => {
    const setHidden = (hidden: boolean): void => setChromeHidden(shell, hidden, onChange, true);
    const restore = (): void => setChromeHidden(shell, false, onChange, false);
    // A new document or mode starts with its chrome showing.
    restore();
    if (!(focusMode || autoHide) || !surface) {
      return undefined;
    }
    const motion = surface.capabilities.motion?.motions.subscribe((value) =>
      setHidden(value === "forward"),
    );
    const tapped =
      autoHide || !hover
        ? surface.capabilities.textSelection?.cleared?.subscribe(() => setHidden(false))
        : undefined;
    // A window of another size has another height to keep.
    const resized = (): void => {
      shell.current?.style.removeProperty(pdfHeightProperty);
    };
    globalThis.addEventListener("resize", resized);
    return () => {
      motion?.();
      tapped?.();
      globalThis.removeEventListener("resize", resized);
      restore();
    };
  }, [autoHide, focusMode, hover, onChange, shell, surface]);
  useEffect(() => {
    if (!focusMode) {
      return undefined;
    }
    const setHidden = (hidden: boolean): void => setChromeHidden(shell, hidden, onChange, true);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const hideSoon = (): void => {
      timer ??= setTimeout(() => {
        timer = null;
        if (!chromeHasFocus()) {
          setHidden(true);
        }
      }, settleMs);
    };
    // Moves over a document's frame never reach this window, so revealing also starts the
    // countdown; moves over the chrome keep restarting it.
    const reveal = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      setHidden(false);
      hideSoon();
    };
    const onPointerMove = (event: PointerEvent): void => {
      const overChrome =
        event.target instanceof Element && event.target.closest(chromeSelector) !== null;
      if (event.clientY <= revealBandPx || overChrome) {
        reveal();
      } else {
        hideSoon();
      }
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof Element && event.target.closest(chromeSelector)) {
        reveal();
      }
    };
    hideSoon();
    globalThis.addEventListener("pointermove", onPointerMove);
    globalThis.addEventListener("focusin", onFocusIn);
    return () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      globalThis.removeEventListener("pointermove", onPointerMove);
      globalThis.removeEventListener("focusin", onFocusIn);
      setChromeHidden(shell, false, onChange, false);
    };
  }, [focusMode, onChange, shell]);
}

/**
 * Motion is reported with every scroll, so only a real change touches the page. A change resizes
 * the workspace, which the dock otherwise notices a frame or more later: meanwhile the document
 * has moved but not grown, leaving a band of background, then jumps again. `onChange` lays it out
 * in the same frame instead.
 *
 * `passing` chrome is back for now, in a mode that hides it again. Chrome that is back to stay
 * (the mode ended, or another document opened) lets a PDF take the height it is given.
 */
function setChromeHidden(
  shell: RefObject<HTMLElement | null>,
  hidden: boolean,
  onChange: () => void,
  passing: boolean,
): void {
  const element = shell.current;
  if (!element) {
    return;
  }
  if (!hidden && !passing) {
    element.style.removeProperty(pdfHeightProperty);
  }
  if (element.hasAttribute(chromeHiddenAttribute) === hidden) {
    return;
  }
  if (!hidden && passing) {
    keepPdfHeight(element);
  }
  element.toggleAttribute(chromeHiddenAttribute, hidden);
  onChange();
}

/**
 * Called while the chrome is still hidden: the PDF on screen has the whole height now, and
 * keeps it from here. A height already kept stays, since the box may be mid-transition.
 */
function keepPdfHeight(shell: HTMLElement): void {
  if (shell.style.getPropertyValue(pdfHeightProperty)) {
    return;
  }
  for (const viewer of shell.querySelectorAll<HTMLElement>(".pdf-viewer")) {
    const stage = viewer.closest<HTMLElement>(".document-renderer-stage");
    if (stage && stage.clientHeight > 0 && isOnScreen(viewer)) {
      shell.style.setProperty(pdfHeightProperty, `${String(stage.clientHeight)}px`);
      return;
    }
  }
}

/** Tabs behind the one in front keep a box, but are not shown. */
function isOnScreen(element: HTMLElement): boolean {
  return !("checkVisibility" in element) || element.checkVisibility({ visibilityProperty: true });
}

function chromeHasFocus(): boolean {
  return Boolean(document.activeElement?.closest(chromeSelector));
}
