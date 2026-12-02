import { t } from "@lingui/core/macro";
import { sameDocument } from "@mdbase-reader/core";
import { useEffect, useState } from "react";

import { needsHtmlQuotation } from "./annotation-document-compatibility.js";
import { readerErrorMessage } from "./errors.js";

import type { AsyncResource } from "./use-reader-workspace.js";
import type { Annotation, AnnotationId } from "@mdbase-reader/core";
import type { ReadingSurface } from "@mdbase-reader/reading-surface";

interface DecorationProblem {
  readonly surface: ReadingSurface;
  readonly message: string;
}

export function useDocumentDecorations(
  surface: ReadingSurface | null,
  annotations: AsyncResource<readonly Annotation[]>,
  activeAnnotationId: AnnotationId | null = null,
): string | null {
  const [problem, setProblem] = useState<DecorationProblem | null>(null);
  useEffect(() => {
    const capability = surface?.capabilities.decorations;
    if (!surface || !capability || annotations.status !== "ready") {
      return;
    }
    let active = true;
    const compatible = annotations.value.filter(
      (annotation) =>
        sameDocument(annotation.document, surface.document.document) &&
        (annotation.document?.revision === surface.document.document.revision ||
          needsHtmlQuotation(annotation, surface)),
    );
    const activeAnnotation = compatible.find(({ id }) => id === activeAnnotationId) ?? null;
    void capability
      .setAnnotations(compatible)
      .then(() => (active ? capability.setActiveAnnotation(activeAnnotation) : undefined))
      .then(() => {
        if (active) {
          setProblem((current) => (current?.surface === surface ? null : current));
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setProblem({
            surface,
            message: readerErrorMessage(
              reason,
              t({ message: "Reader could not display saved highlights." }),
            ),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [activeAnnotationId, annotations, surface]);
  return problem?.surface === surface ? problem.message : null;
}
