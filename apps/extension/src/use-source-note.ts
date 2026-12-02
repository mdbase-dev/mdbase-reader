import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useRef, useState } from "react";

import { problemMessage } from "./capture-model.js";
import { SourceNoteSession } from "./source-note-session.js";

import type { ReaderConnectedCollection, Mdbase } from "@mdbase-reader/connect";
import type { Source, SourceSummary } from "@mdbase-reader/core";

export interface SourceNoteController {
  readonly status: "idle" | "loading" | "ready" | "failed";
  readonly session: SourceNoteSession | null;
  readonly problem: string | null;
  /** Reads the saved source once, when its note is first shown. */
  readonly load: () => void;
}

type Loaded =
  | { readonly key: string; readonly status: "loading" }
  | { readonly key: string; readonly status: "ready"; readonly session: SourceNoteSession }
  | { readonly key: string; readonly status: "failed"; readonly problem: string };

/**
 * The saved source's title, tags and literature note, editable in the panel. One note
 * session per source for the panel's lifetime, so returning to a page resumes its text.
 */
export function useSourceNote(
  mdbase: Mdbase | null,
  collection: () => ReaderConnectedCollection | null,
  source: SourceSummary | null,
  onSaved: (source: Source) => void,
): SourceNoteController {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const sessions = useRef(new Map<string, Promise<SourceNoteSession>>());
  const sourceId = source?.id ?? null;
  const key = source
    ? JSON.stringify([
        mdbase?.getSnapshot().signIn?.accountId,
        source.collectionId,
        source.replicaId ?? source.id,
      ])
    : null;
  const current = loaded?.key === key ? loaded : null;
  const session = current?.status === "ready" ? current.session : null;
  // A session kept for an earlier page goes on saving; only the shown source is published.
  const shown = useRef({ key, onSaved });
  useEffect(() => {
    shown.current = { key, onSaved };
  }, [key, onSaved]);

  const load = useCallback(() => {
    const connected = collection();
    if (!sourceId || !key || !connected || !mdbase) {
      return;
    }
    let opening = sessions.current.get(key);
    if (!opening) {
      opening = connected.sources.get(connected.collectionId, sourceId).then(async (full) => {
        if (!full) {
          throw new Error(t`This source is no longer in the collection.`);
        }
        const created = new SourceNoteSession(mdbase, full, undefined, (saved) => {
          if (shown.current.key === key) {
            shown.current.onSaved(saved);
          }
        });
        await created.start();
        return created;
      });
      sessions.current.set(key, opening);
    }
    setLoaded({ key, status: "loading" });
    void opening.then(
      (opened) => {
        if (shown.current.key === key) {
          setLoaded({ key, status: "ready", session: opened });
        }
      },
      (reason: unknown) => {
        sessions.current.delete(key);
        if (shown.current.key === key) {
          setLoaded({ key, status: "failed", problem: problemMessage(reason) });
        }
      },
    );
  }, [mdbase, collection, sourceId, key]);

  useEffect(() => {
    if (!session) {
      return;
    }
    // Returning to the panel may follow edits made in Reader meanwhile.
    const onVisible = (): void => {
      if (document.visibilityState === "visible") {
        session.refresh();
      }
    };
    const onFocus = (): void => session.refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [session]);

  return {
    status: current?.status ?? "idle",
    session,
    problem: current?.status === "failed" ? current.problem : null,
    load,
  };
}
