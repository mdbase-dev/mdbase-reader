// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { mdbaseError } from "@mdbase-reader/connect/testing";
import { expect, it, vi } from "vitest";

import { AnnotationEditSession } from "./annotation-edit-session.js";
import { AnnotationSaveState } from "./AnnotationEditor.js";
import { draftStorage, editorFixture } from "./editor.fixtures.js";
import { SourceDraftSession } from "./source-draft-session.js";
import { SourceNoteSaveStatus } from "./SourceNoteEditor.js";
import { renderToStaticMarkup } from "./testing/i18n.js";
import { trackAnnotationEdits } from "./unsaved-annotation-edits.js";
import { trackUnstoredSourceChanges } from "./unsaved-source-drafts.js";

it.each([
  ["offline", "Saved on this device"],
  ["unknown", "Can't confirm this change was saved yet. Keep your copy."],
  ["confirmed", "Saved"],
])("renders the %s write outcome in both record editors", async (outcome, label) => {
  const { app, source, annotation, close } = await editorFixture();
  const note = new SourceDraftSession(app.mdbase, source, draftStorage(), vi.fn());
  const comment = new AnnotationEditSession(app.mdbase, annotation);
  try {
    comment.start();
    await note.save();
    await vi.waitFor(() => expect(comment.getSnapshot().status).toBe("saved"));
    if (outcome === "offline") {
      app.replica().setOnline(false);
    }
    if (outcome === "unknown") {
      vi.spyOn(app.client(), "update").mockRejectedValue(
        mdbaseError("outcome_unknown", "Response lost"),
      );
    }
    note.edit("New source text");
    comment.edit("New annotation text");
    await note.save();
    await comment.save();
    const snapshot = note.getSnapshot();
    const rendered = renderToStaticMarkup(
      <>
        <SourceNoteSaveStatus
          status={snapshot.status}
          locallySaved={snapshot.locallySaved}
          conflict={Boolean(snapshot.conflict)}
        />
        <AnnotationSaveState status={comment.getSnapshot().status} />
      </>,
    );
    const host = document.createElement("div");
    host.innerHTML = rendered;
    expect(host.querySelector(".source-note-save-state")?.textContent).toBe(label);
    expect(host.querySelector(".annotation-save-state")?.textContent).toBe(label);
    expect(rendered.includes("Saved to your collection")).toBe(outcome === "confirmed");
  } finally {
    await close();
    trackUnstoredSourceChanges(note, false);
    trackAnnotationEdits(comment, annotation, false);
    vi.restoreAllMocks();
  }
});
