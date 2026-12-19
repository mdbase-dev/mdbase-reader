import { t as translate } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { connectionNoticeLabels } from "@mdbase-dev/ui/connection-notice";
import { ReaderButton } from "@mdbase-reader/ui";
import { useState } from "react";

import {
  annotationBodyFields,
  annotationBodyWithFields,
  type AnnotationBodyFields,
} from "./annotation-body-fields.js";
import { annotationEditorKeys } from "./annotation-draft-actions.js";
import { AnnotationTextArea } from "./AnnotationTextArea.js";
import { useAnnotationEdit, type AnnotationEditProps } from "./use-annotation-edit.js";
import { SLOW_SAVE_MS, useSustained } from "./use-sustained.js";

import type { AnnotationDeletionPlan } from "@mdbase-reader/core";
import type { JSX } from "react";

export function AnnotationBodyEditor(props: AnnotationEditProps): JSX.Element {
  const { t } = useLingui();
  const edit = useAnnotationEdit(props);
  const { locked, status, conflict, deletePlan, deleteStatus } = edit;
  const busy = locked || status === "saving";
  const failed = status === "error" && !conflict;
  if (edit.editingElsewhere) {
    return (
      <div
        className="annotation-body-editor"
        role="group"
        aria-label={t({ message: "Edit annotation", context: "AnnotationEditor interface" })}
      >
        <p>
          <Trans>Being edited in another pane.</Trans>
        </p>
        <div className="annotation-editor-actions">
          <span />
          <button type="button" onClick={edit.cancel}>
            <Trans context="AnnotationEditor interface">Close</Trans>
          </button>
          <button type="button" disabled={locked} onClick={edit.claimEditor}>
            <Trans>Edit here</Trans>
          </button>
        </div>
      </div>
    );
  }
  return (
    // Delegate explicit save/close shortcuts from interactive children.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className="annotation-body-editor"
      role="group"
      aria-label={t({ message: "Edit annotation", context: "AnnotationEditor interface" })}
      onKeyDown={(event) => annotationEditorKeys(event, edit.cancel, edit.save)}
    >
      {status !== "loading" ? (
        <AnnotationFieldsEditor
          body={edit.body}
          selectedText={props.annotation.target?.quote?.exact}
          readOnly={locked || edit.needsReview}
          onChange={edit.setBody}
        />
      ) : (
        <p role="status">
          <Trans>Loading…</Trans>
        </p>
      )}
      {conflict ? (
        <section className="annotation-edit-conflict" role="alert">
          <p>
            <Trans>This annotation changed elsewhere. Your version is kept until you choose.</Trans>
          </p>
          <details>
            <summary>
              <Trans>Compare collection version</Trans>
            </summary>
            <pre>{conflict.body}</pre>
          </details>
          <button type="button" disabled={busy} onClick={() => edit.resolve("local")}>
            <Trans>Keep mine</Trans>
          </button>
          <button type="button" disabled={busy} onClick={() => edit.resolve("remote")}>
            <Trans>Use theirs</Trans>
          </button>
        </section>
      ) : null}
      {edit.problem ? <p role="alert">{edit.problem}</p> : null}
      {deletePlan ? (
        <AnnotationDeleteConfirmation
          plan={deletePlan}
          deleting={deleteStatus === "deleting"}
          onCancel={edit.setDeletePlan}
          onConfirm={edit.confirmDelete}
        />
      ) : (
        <AnnotationEditorActions edit={edit} failed={failed} />
      )}
    </div>
  );
}

function AnnotationEditorActions({
  edit,
  failed,
}: {
  readonly edit: ReturnType<typeof useAnnotationEdit>;
  readonly failed: boolean;
}): JSX.Element {
  const { t } = useLingui();
  const { locked, status, deleteStatus } = edit;
  const busy = locked || status === "saving";
  // Autosaves usually finish at once; until one runs long, it still reads as unsaved.
  const slowSave = useSustained(status === "saving", SLOW_SAVE_MS);
  const shown = status === "saving" && !slowSave ? "unsaved" : status;
  return (
    <div className="annotation-editor-actions">
      <button
        className="is-danger"
        type="button"
        disabled={locked || status === "loading"}
        onClick={edit.requestDelete}
      >
        {deleteStatus === "checking"
          ? t({ message: "Checking…", context: "AnnotationEditor interface" })
          : translate({ message: "Delete annotation" })}
      </button>
      <AnnotationSaveState status={failed ? "failed" : shown} />
      {status === "unsaved" || status === "error" ? (
        <button type="button" className="annotation-discard" disabled={busy} onClick={edit.discard}>
          <Trans>Discard changes</Trans>
        </button>
      ) : null}
      <ReaderButton disabled={!edit.canSave} onClick={edit.save}>
        {slowSave
          ? t({ message: "Saving…", context: "AnnotationEditor interface" })
          : failed || status === "outcome_unknown"
            ? t({ message: "Retry save", context: "AnnotationEditor interface" })
            : t({ message: "Done", context: "AnnotationEditor interface" })}
      </ReaderButton>
    </div>
  );
}

/**
 * The quotation and comment as separate plain-text fields. Field values are kept locally so
 * typing (trailing newlines included) is never reshaped; each change rebuilds the body.
 */
function AnnotationFieldsEditor({
  body,
  selectedText,
  readOnly,
  onChange,
}: {
  readonly body: string;
  readonly selectedText: string | undefined;
  readonly readOnly: boolean;
  readonly onChange: (body: string) => void;
}): JSX.Element {
  const { t } = useLingui();
  const [state, setState] = useState(() => ({
    body,
    fields: annotationBodyFields(body, selectedText),
  }));
  // A discarded draft, a chosen conflict version or another pane's edit replaces the body.
  const fields: AnnotationBodyFields =
    state.body === body ? state.fields : annotationBodyFields(body, selectedText);
  const change = (next: Pick<AnnotationBodyFields, "quote" | "comment">): void => {
    const nextBody = fields.structured
      ? annotationBodyWithFields(body, next, selectedText)
      : next.comment;
    setState({ body: nextBody, fields: { ...fields, ...next } });
    onChange(nextBody);
  };
  if (!fields.structured) {
    return (
      <AnnotationTextArea
        value={fields.comment}
        readOnly={readOnly}
        label={t({ message: "Annotation Markdown", context: "AnnotationEditor interface" })}
        onChange={(comment) => change({ quote: null, comment })}
      />
    );
  }
  const quote = fields.quote;
  return (
    <>
      {quote !== null ? (
        <div className="annotation-quote-field">
          <AnnotationTextArea
            className="is-quote"
            value={quote}
            readOnly={readOnly}
            label={t({ message: "Quoted passage", context: "AnnotationEditor interface" })}
            rows={1}
            focusOnMount={false}
            autoSize
            onChange={(value) => change({ quote: value, comment: fields.comment })}
          />
          {selectedText !== undefined && quote !== selectedText ? (
            <small>
              <Trans>Edited from the document text.</Trans>{" "}
              <button
                type="button"
                disabled={readOnly}
                onClick={() => change({ quote: selectedText, comment: fields.comment })}
              >
                <Trans>Restore</Trans>
              </button>
            </small>
          ) : null}
        </div>
      ) : null}
      <AnnotationTextArea
        value={fields.comment}
        readOnly={readOnly}
        placeholder={t({ message: "Add a comment…" })}
        rows={3}
        autoSize
        onChange={(comment) => change({ quote, comment })}
      />
    </>
  );
}

export function AnnotationSaveState({ status }: { readonly status: string }): JSX.Element {
  const { t } = useLingui();
  const saveStateLabels: Readonly<Record<string, string>> = {
    outcome_unknown: connectionNoticeLabels.outcome_unknown,
    saved_on_device: connectionNoticeLabels.saved_on_device,
    failed: t`Not saved`,
    saved: t({ message: "Saved", context: "Reader save status" }),
    saving: t`Saving…`,
    unsaved: t({ message: "Unsaved", context: "Reader save status" }),
  };
  return (
    <small className={`annotation-save-state is-${status}`} role="status">
      {saveStateLabels[status] ?? ""}
    </small>
  );
}

/** The plan names embedding notes by path; a note is known to the reader by its file name. */
function noteTitle(path: string): string {
  return (path.split("/").at(-1) ?? path).replace(/\.md$/iu, "");
}

export function AnnotationDeleteConfirmation({
  plan,
  deleting,
  onCancel,
  onConfirm,
}: {
  readonly plan: AnnotationDeletionPlan;
  readonly deleting: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): JSX.Element {
  const { t } = useLingui();
  return (
    <section className="annotation-delete-confirmation" aria-labelledby="annotation-delete-title">
      <strong id="annotation-delete-title">
        <Trans>Delete this annotation?</Trans>
      </strong>
      {plan.brokenLinkPaths.length > 0 ? (
        <>
          <p>
            <Trans>These notes embed this annotation and will show it as missing:</Trans>
          </p>
          <ul>
            {plan.brokenLinkPaths.map((path) => (
              <li key={path} title={path}>
                {noteTitle(path)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div>
        <button type="button" disabled={deleting} onClick={onCancel}>
          <Trans context="Reader action">Cancel</Trans>
        </button>
        <button className="is-danger" type="button" disabled={deleting} onClick={onConfirm}>
          {deleting
            ? t({ message: "Deleting…", context: "AnnotationEditor interface" })
            : translate({ message: "Delete annotation" })}
        </button>
      </div>
    </section>
  );
}
