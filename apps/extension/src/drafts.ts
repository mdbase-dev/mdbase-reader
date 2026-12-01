import { normalizedSourceUrl, type QuoteSelector } from "@mdbase-reader/core";

import { highlightColors, type CaptureDraft, type HighlightColor } from "./save-capture.js";

import type {
  JsonObject,
  RecordCheckpointEntry,
  RecordCheckpointStore,
  RecordRecoveryRef,
} from "@mdbase-reader/connect";

/**
 * Unsaved text survives closing the panel, reloading the extension page or switching
 * tabs, for the rest of the browser session. `chrome.storage.session` stays in memory
 * and is never written to disk.
 */
export interface StoredDraft {
  readonly draft: CaptureDraft;
  readonly selection: QuoteSelector | null;
  readonly selectionPostId?: string;
}

export const emptyDraft: CaptureDraft = {
  title: "",
  tags: "",
  note: "",
  comment: "",
  highlight: false,
  color: "yellow",
  highlightTags: "",
};

function draftKey(tabId: number, url: string): string {
  let page = url;
  try {
    page = normalizedSourceUrl(url);
  } catch {
    // Keep the raw URL; a draft is only ever restored on the exact same page.
  }
  return `draft:${String(tabId)}:${page}`;
}

export async function loadDraft(tabId: number, url: string): Promise<StoredDraft | null> {
  try {
    const key = draftKey(tabId, url);
    const { [key]: value } = await chrome.storage.session.get(key);
    return isStoredDraft(value) ? { ...value, draft: { ...emptyDraft, ...value.draft } } : null;
  } catch {
    return null;
  }
}

export function saveDraft(tabId: number, url: string, value: StoredDraft): Promise<void> {
  const key = draftKey(tabId, url);
  const empty =
    !value.draft.note.trim() &&
    !value.draft.comment.trim() &&
    !value.draft.tags.trim() &&
    !value.draft.titleEdited &&
    !value.selection;
  const write = empty
    ? chrome.storage.session.remove(key)
    : chrome.storage.session.set({ [key]: value });
  return write.catch(() => undefined);
}

function isStoredDraft(value: unknown): value is StoredDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    "draft" in value &&
    typeof value.draft === "object" &&
    value.draft !== null
  );
}

const colorKey = "highlight-color";

/** The colour of the reader's last highlight, used for the next one on any page. */
export async function preferredColor(): Promise<HighlightColor> {
  try {
    const { [colorKey]: value } = await chrome.storage.local.get(colorKey);
    return highlightColors.find((color) => color === value) ?? emptyDraft.color;
  } catch {
    return emptyDraft.color;
  }
}

export function rememberColor(color: HighlightColor): void {
  void chrome.storage.local.set({ [colorKey]: color }).catch(() => undefined);
}

/**
 * A saved source's literature note typed in the panel and not yet acknowledged by the
 * collection, with the text it was based on so a later restore can tell whether the
 * collection's copy moved on meanwhile. `patch` holds an edited title or tags, against the
 * values in `baseFrontmatter`. `requestId` names a write whose outcome is unknown.
 */
export interface NoteDraft {
  readonly body: string;
  readonly baseBody: string;
  readonly patch?: JsonObject;
  readonly baseFrontmatter?: JsonObject;
  readonly requestId?: string;
  readonly recovery?: RecordRecoveryRef;
}

function noteDraftKey(collectionId: string, sourceId: string): string {
  return `note:${collectionId}:${sourceId}`;
}

export async function loadNoteDraft(
  collectionId: string,
  sourceId: string,
): Promise<NoteDraft | null> {
  const key = noteDraftKey(collectionId, sourceId);
  const { [key]: value } = await chrome.storage.session.get(key);
  return isNoteDraft(value) ? value : null;
}

/** Remove the previous-format copy only after the SDK has retained the same draft. */
export async function clearNoteDraftIfCurrent(
  collectionId: string,
  sourceId: string,
  expected: NoteDraft,
): Promise<void> {
  if (JSON.stringify(await loadNoteDraft(collectionId, sourceId)) === JSON.stringify(expected)) {
    await chrome.storage.session.remove(noteDraftKey(collectionId, sourceId));
  }
}

function isNoteDraft(value: unknown): value is NoteDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    "body" in value &&
    typeof value.body === "string" &&
    "baseBody" in value &&
    typeof value.baseBody === "string"
  );
}

/** Session-only payloads, shared between extension panels. The lock covers the
 * storage read and write together so an older panel cannot clear a newer edit. */
export const sessionCheckpoints: RecordCheckpointStore = {
  async read(key) {
    const name = "record-checkpoint:" + key;
    return (
      ((await chrome.storage.session.get(name))[name] as RecordCheckpointEntry | undefined) ?? null
    );
  },
  async replace(key, expected, next) {
    const name = "record-checkpoint:" + key;
    await navigator.locks.request(name, async () => {
      const current = await this.read(key);
      if ((current?.revision ?? null) !== expected) {
        throw new Error("The stored note changed in another panel.");
      }
      if (next) {
        await chrome.storage.session.set({ [name]: next });
      } else {
        await chrome.storage.session.remove(name);
      }
    });
  },
};
