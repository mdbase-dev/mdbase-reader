import { useCallback, useEffect, useState } from "react";

import { recentPointerRect } from "./use-selection-anchor.js";

import type { ComposerSelection } from "./annotation-composer-request.js";
import type { Annotation } from "@mdbase-reader/core";
import type { ReadingSurface, ViewportRect } from "@mdbase-reader/reading-surface";

export type TextComposerSelection = Extract<ComposerSelection, { readonly kind: "text" }>;

/** Quick actions for what the reader just selected, or for a highlight they clicked. */
export type SelectionToolbarTarget =
  | { readonly kind: "selection"; readonly selection: TextComposerSelection }
  | { readonly kind: "annotation"; readonly annotation: Annotation };

export interface SelectionToolbarState {
  readonly target: SelectionToolbarTarget;
  /** Where to place the toolbar; null docks it at the bottom of the document. */
  readonly rect: ViewportRect | null;
}

export interface SelectionToolbarController {
  readonly state: SelectionToolbarState | null;
  readonly showSelection: (selection: TextComposerSelection) => void;
  readonly showAnnotation: (annotation: Annotation) => void;
  readonly hide: () => void;
  /** Hides the toolbar only while it shows this annotation's actions. */
  readonly hideAnnotation: (id: Annotation["id"]) => void;
}

// Matches the workspace's phone layout, where selection actions sit in the bottom bar.
function phoneLayout(): boolean {
  return globalThis.matchMedia("(max-width: 680px)").matches;
}

/** How long the document must be still before the toolbar comes back beside its selection. */
const settleMs = 150;

/**
 * The toolbar follows the live selection: it goes when the selection is cleared, and when a click
 * in the document selects nothing. While the document moves its position would be stale, so it
 * steps aside, and returns beside a selection that is still in view once the document is still.
 * A clicked highlight's toolbar closes instead, as another click brings it back.
 * A phone is the exception: it scrolls while selection handles are dragged, and shows a
 * selection's actions in its bottom bar, where they have no position to go stale.
 */

export function useSelectionToolbar(surface: ReadingSurface | null): SelectionToolbarController {
  const [current, setCurrent] = useState<{
    readonly surface: ReadingSurface;
    readonly state: SelectionToolbarState;
    /** The document is moving, or has carried the selection out of view. */
    readonly aside?: boolean;
  } | null>(null);
  const hide = useCallback(() => setCurrent(null), []);
  const hideAnnotation = useCallback(
    (id: Annotation["id"]) =>
      setCurrent((value) =>
        value?.state.target.kind === "annotation" && value.state.target.annotation.id === id
          ? null
          : value,
      ),
    [],
  );
  useEffect(() => {
    if (!surface) {
      return undefined;
    }
    const selection = surface.capabilities.textSelection;
    let settling: ReturnType<typeof setTimeout> | undefined;
    const settle = (): void => {
      const rect = selection?.selectionRect?.();
      if (rect) {
        setCurrent((value) =>
          value?.aside ? { surface, state: { ...value.state, rect } } : value,
        );
      }
    };
    const move = (): void => {
      setCurrent((value) => {
        if (value?.state.target.kind !== "selection") {
          return null;
        }
        if (value.aside || phoneLayout()) {
          return value;
        }
        return selection?.selectionRect ? { ...value, aside: true } : null;
      });
      clearTimeout(settling);
      settling = setTimeout(settle, settleMs);
    };
    const stops = [
      selection?.cleared?.subscribe(hide),
      selection?.moved?.subscribe(move),
      surface.locations.subscribe(move),
    ];
    return () => {
      clearTimeout(settling);
      stops.forEach((stop) => stop?.());
    };
  }, [surface, hide]);
  return {
    state: current?.surface === surface && !current.aside ? current.state : null,
    showSelection: (selection) => {
      if (surface) {
        const rect = selection.value.anchor ?? recentPointerRect();
        setCurrent({ surface, state: { target: { kind: "selection", selection }, rect } });
      }
    },
    showAnnotation: (annotation) => {
      if (surface) {
        setCurrent({
          surface,
          state: {
            target: { kind: "annotation", annotation },
            rect:
              surface.capabilities.annotationActivation?.activationRect?.() ?? recentPointerRect(),
          },
        });
      }
    },
    hide,
    hideAnnotation,
  };
}
