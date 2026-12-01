import type { RecordEditStatus } from "./record-edit-status.js";
import type { Annotation } from "@mdbase-reader/core";

export interface AnnotationEditSnapshot {
  readonly status: "loading" | RecordEditStatus;
  readonly problem: string | null;
  readonly conflict: Annotation | null;
  readonly needsReview?: boolean;
  readonly locked: boolean;
  readonly editing: boolean;
  readonly textVersion: number;
}
export type PersistAnnotation = (base: Annotation, body: string) => Promise<Annotation>;
