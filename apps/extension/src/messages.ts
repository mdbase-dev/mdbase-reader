/** What the reader asked for: the toolbar/shortcut, or a selection context-menu item. */
export type CaptureIntent = "capture" | "highlight" | "note";

export interface SelectionMessage {
  readonly type: "mdbase-reader/selection";
}
/** Sent to an already open panel when the reader invokes the extension on its tab again. */
export interface InvokeMessage {
  readonly type: "mdbase-reader/invoke";
  readonly tabId: number;
  readonly intent: CaptureIntent;
}
export interface PostsChangedMessage {
  readonly type: "mdbase-reader/posts-changed";
}
export type ExtensionMessage = SelectionMessage | InvokeMessage | PostsChangedMessage;

/** The intent a newly opened panel should act on; consumed once. */
export function intentKey(tabId: number): string {
  return `intent:${String(tabId)}`;
}

export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }
  if (value.type === "mdbase-reader/selection" || value.type === "mdbase-reader/posts-changed") {
    return true;
  }
  return (
    value.type === "mdbase-reader/invoke" &&
    "tabId" in value &&
    typeof value.tabId === "number" &&
    Number.isSafeInteger(value.tabId) &&
    value.tabId >= 0 &&
    "intent" in value &&
    (value.intent === "capture" || value.intent === "highlight" || value.intent === "note")
  );
}
