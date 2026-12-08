import { Trans } from "@lingui/react/macro";
import { useCallback, useState, type JSX } from "react";

import { nativeShellPlatform } from "./native-shell.js";

/** Where this browser remembers the prompt: the visits so far, or "done" once answered. */
export const androidTestPromptKey = "mdbase-reader:android-test-prompt";
/** The visit that first shows the prompt, so it reaches people who come back to Reader. */
export const androidTestPromptVisit = 3;

type PromptStorage = Pick<Storage, "getItem" | "setItem">;

function storage(): PromptStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** Reader on the web in an Android browser, not inside the Android app. */
export function androidWebBrowser(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  platform = nativeShellPlatform(),
): boolean {
  return platform === null && /\bAndroid\b/u.test(userAgent);
}

/**
 * Counts this visit and says whether to offer the Android test: from the third
 * visit until it is answered. Without storage it is never shown, since it
 * could not stay dismissed.
 */
export function recordAndroidTestVisit(store: PromptStorage | null): boolean {
  if (!store) {
    return false;
  }
  try {
    const saved = store.getItem(androidTestPromptKey);
    if (saved === "done") {
      return false;
    }
    const visits = (Number.parseInt(saved ?? "0", 10) || 0) + 1;
    store.setItem(androidTestPromptKey, String(visits));
    return visits >= androidTestPromptVisit;
  } catch {
    return false;
  }
}

/** Stops offering the Android test in this browser. */
export function finishAndroidTestPrompt(store: PromptStorage | null): void {
  try {
    store?.setItem(androidTestPromptKey, "done");
  } catch {
    // Nothing remembers it; the prompt is still hidden for this visit.
  }
}

let visitOffer: boolean | null = null;

/**
 * Whether to offer the Android test on this visit, and how to answer it. The
 * visit is counted once per page load.
 */
export function useAndroidTestPrompt(): {
  readonly offered: boolean;
  readonly finish: () => void;
} {
  const [offered, setOffered] = useState(() => {
    visitOffer ??= androidWebBrowser() && recordAndroidTestVisit(storage());
    return visitOffer;
  });
  const finish = useCallback(() => {
    visitOffer = false;
    finishAndroidTestPrompt(storage());
    setOffered(false);
  }, []);
  return { offered, finish };
}

/** A one-line invitation to the Android app's closed test, above the header. */
export function AndroidTestPrompt({
  onJoin,
  onDismiss,
}: {
  readonly onJoin: () => void;
  readonly onDismiss: () => void;
}): JSX.Element {
  return (
    <div className="deployment-update android-test-prompt" role="status">
      <span>
        <Trans>Reader for Android is in testing on Google Play.</Trans>
      </span>
      <button type="button" onClick={onJoin}>
        <Trans>Join the test</Trans>
      </button>
      <button type="button" className="android-test-prompt-dismiss" onClick={onDismiss}>
        <Trans context="android test prompt">Not now</Trans>
      </button>
    </div>
  );
}
