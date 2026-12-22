import { useEffect, useRef } from "react";

import { hasPassageAnchor } from "./annotation-anchor.js";

import type { AnnotationComposerController } from "./use-annotation-composer.js";
import type { AsyncResource } from "./use-reader-workspace.js";
import type { Annotation, SourceId } from "@mdbase-reader/core";

/**
 * Shows the annotation a library search matched once its source is open. The search knows only
 * the annotation's record, so this waits for the source's annotations to load. A comment on the
 * whole source has no passage to go to, so only its card is selected.
 */
export function useSearchMatchReveal(
  composer: Pick<
    AnnotationComposerController,
    "sourceId" | "canOpenAnnotation" | "open" | "select"
  >,
  activeSourceId: SourceId | null,
  annotations: AsyncResource<readonly Annotation[]>,
): (sourceId: SourceId, annotationPath: string | undefined) => void {
  const pending = useRef<{
    readonly sourceId: SourceId;
    readonly path: string;
    /** The source has been the active one since the match was opened. */
    arrived: boolean;
  } | null>(null);
  useEffect(() => {
    const match = pending.current;
    if (!match) {
      return;
    }
    if (match.sourceId !== activeSourceId) {
      // The reader left the source before it was ready, so opening it again is a fresh start.
      if (match.arrived) {
        pending.current = null;
      }
      return;
    }
    match.arrived = true;
    if (composer.sourceId !== match.sourceId || annotations.status !== "ready") {
      return;
    }
    const annotation = annotations.value.find(({ path }) => path === match.path);
    if (annotation && !hasPassageAnchor(annotation)) {
      composer.select(annotation);
    } else if (annotation) {
      if (!composer.canOpenAnnotation) {
        return;
      }
      composer.open(annotation);
    }
    pending.current = null;
  }, [activeSourceId, annotations, composer]);
  return (sourceId, path) => {
    pending.current = path ? { sourceId, path, arrived: false } : null;
  };
}
