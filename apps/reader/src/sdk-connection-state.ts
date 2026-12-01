import { t } from "@lingui/core/macro";
import {
  connectionNotice,
  connectionNoticeLabels,
  type ConnectionNotice,
} from "@mdbase-dev/ui/connection-notice";
import { useCallback, useSyncExternalStore } from "react";

import type { Mdbase } from "@mdbase-reader/connect/native";

export type ReaderConnectionState = ConnectionNotice | "connected" | "syncing" | null;

export function connectionLabel(state: NonNullable<ReaderConnectionState>): string {
  if (state === "connected") {
    return t`Connected`;
  }
  if (state === "syncing") {
    return t`Syncing…`;
  }
  return connectionNoticeLabels[state];
}

const noop = (): void => undefined;

type SdkSnapshot = ReturnType<Mdbase["getSnapshot"]>;

export function sdkSyncIncidents(
  snapshot: SdkSnapshot | null,
): NonNullable<SdkSnapshot["sync"]>["incidents"] {
  return snapshot?.sync?.incidents ?? [];
}

/** The device has no network or the sync service did not answer. A busy or
 * rate-limited service is not offline. */
export function sdkOffline(snapshot: SdkSnapshot | null): boolean {
  return snapshot?.sync?.connection === "offline" || snapshot?.sync?.state === "offline";
}

/** The header's connection state from the SDK: never "connected" while it is
 * offline or keeping changes on this device until it can sync them. */
export function sdkConnectionState(
  snapshot: ReturnType<Mdbase["getSnapshot"]> | null,
  fallback: ReaderConnectionState,
): ReaderConnectionState {
  const notice = connectionNotice(snapshot?.sync ?? null);
  if (notice) {
    return notice;
  }
  switch (snapshot?.sync?.state) {
    case "saving":
    case "catching_up":
      return "syncing";
    case "saved":
      return "connected";
    default:
      return fallback;
  }
}

export function useSdkSnapshot(mdbase: Mdbase | null): SdkSnapshot | null {
  const subscribe = useCallback(
    (listener: () => void) => mdbase?.subscribe(listener) ?? noop,
    [mdbase],
  );
  return useSyncExternalStore(
    subscribe,
    () => mdbase?.getSnapshot() ?? null,
    () => null,
  );
}

export function useSdkConnectionState(
  mdbase: Mdbase | null,
  fallback: ReaderConnectionState,
): ReaderConnectionState {
  return sdkConnectionState(useSdkSnapshot(mdbase), fallback);
}
