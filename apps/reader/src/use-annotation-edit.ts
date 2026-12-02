import { t as translate } from "@lingui/core/macro";
import { signalMdbaseMark } from "@mdbase-dev/ui/mark-activity";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { confirmAnnotationDiscard } from "./annotation-draft-actions.js";
import { requestConfirmation } from "./confirmation.js";
import { isEditStored } from "./record-edit-status.js";
import { useAnnotationDeletion } from "./use-annotation-deletion.js";
import { useAnnotationSession } from "./use-annotation-session.js";

import type {
  AnnotationEditSession,
  AnnotationEditSnapshot,
  PersistAnnotation,
} from "./annotation-edit-session.js";
import type { Annotation, AnnotationDeletionPlan } from "@mdbase-reader/core";

export interface AnnotationEditProps {
  readonly annotation: Annotation;
  readonly onCancel: () => void;
  readonly onSave: PersistAnnotation;
  readonly onPlanDelete: (annotation: Annotation) => Promise<AnnotationDeletionPlan>;
  readonly onDelete: (annotation: Annotation, plan: AnnotationDeletionPlan) => Promise<void>;
}
interface AnnotationEditController {
  readonly body: string;
  readonly session: AnnotationEditSession;
  readonly conflict: Annotation | null;
  readonly status: AnnotationEditSnapshot["status"];
  readonly needsReview: boolean;
  readonly locked: boolean;
  readonly problem: string | null;
  readonly canSave: boolean;
  readonly setBody: (body: string) => void;
  readonly save: () => void;
  readonly cancel: () => void;
  readonly discard: () => void;
  readonly resolve: (choice: "local" | "remote") => void;
  readonly editingElsewhere: boolean;
  readonly claimEditor: () => void;
  readonly deletePlan: AnnotationDeletionPlan | null;
  readonly setDeletePlan: () => void;
  readonly deleteStatus: "idle" | "checking" | "deleting";
  readonly requestDelete: () => void;
  readonly confirmDelete: () => void;
}
export function useAnnotationEdit(props: AnnotationEditProps): AnnotationEditController {
  const { annotation, onCancel } = props;
  const session = useAnnotationSession(annotation);
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const ready = snapshot.status !== "loading";
  const editorOwner = useMemo(() => ({ session }), [session]);
  useEffect(() => {
    session.claimEditor(editorOwner, true);
    return () => session.releaseEditor(editorOwner);
  }, [session, editorOwner]);
  const [text, setText] = useState(() => ({
    version: snapshot.textVersion,
    body: session.getText(),
  }));
  const body = text.version === snapshot.textVersion ? text.body : session.getText();
  const editingElsewhere = !session.ownsEditor(editorOwner);
  const locked = snapshot.locked;
  const deletion = useAnnotationDeletion(session, props, !locked && !editingElsewhere && ready);
  const cancel = async (): Promise<void> => {
    if (locked) {
      return;
    }
    if (
      !isEditStored(session.getSnapshot().status) &&
      !(await requestConfirmation({
        title: translate({ message: "Close with unsaved changes?" }),
        message: translate({
          message:
            "Saving may continue in this window, but reloading Reader before it finishes will lose these changes.",
        }),
        confirmLabel: translate({ message: "Close anyway" }),
        cancelLabel: translate({ message: "Keep editing" }),
      }))
    ) {
      return;
    }
    onCancel();
  };
  const save = (): void => {
    if (locked || !session.ownsEditor(editorOwner) || !ready) {
      return;
    }
    // Saving an already-saved annotation writes nothing, so the mark stays still.
    const wrote = !isEditStored(session.getSnapshot().status);
    void session.save().then(() => {
      const after = session.getSnapshot();
      if (wrote && after.status === "saved") {
        signalMdbaseMark("saved");
      } else if (wrote && (after.status === "error" || after.conflict)) {
        signalMdbaseMark("error");
      }
      if (isEditStored(after.status) && deletion.isMounted()) {
        onCancel();
      }
    });
  };
  const discard = async (): Promise<void> => {
    if (
      !locked &&
      snapshot.status !== "saving" &&
      session.ownsEditor(editorOwner) &&
      (await confirmAnnotationDiscard(
        translate({
          message:
            "Discard this annotation’s unsaved changes? The collection version will be kept.",
        }),
      )) &&
      session.ownsEditor(editorOwner) &&
      session.getSnapshot().status !== "saving" &&
      !session.getSnapshot().locked
    ) {
      if (await session.discard()) {
        onCancel();
      }
    }
  };
  const resolve = async (choice: "local" | "remote"): Promise<void> => {
    if (locked || !session.ownsEditor(editorOwner)) {
      return;
    }
    if (!(await session.resolve(choice))) {
      return;
    }
    if (choice === "local") {
      save();
    } else {
      onCancel();
    }
  };
  return {
    ...deletion,
    body,
    session,
    conflict: snapshot.conflict,
    status: snapshot.status,
    needsReview: !!snapshot.needsReview,
    locked,
    problem: deletion.problem ?? snapshot.problem,
    canSave:
      ready && !locked && !editingElsewhere && !snapshot.conflict && snapshot.status !== "saving",
    setBody: (value) => {
      if (locked || !session.ownsEditor(editorOwner)) {
        return;
      }
      session.edit(value);
      setText({ version: snapshot.textVersion, body: session.getText() });
    },
    save,
    cancel: () => void cancel(),
    editingElsewhere,
    claimEditor: () => {
      session.claimEditor(editorOwner, true);
    },
    discard: () => void discard(),
    resolve: (choice) => void resolve(choice),
  };
}
