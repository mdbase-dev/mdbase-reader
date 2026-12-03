import { CollectionGate, useAutoStart } from "@mdbase-dev/ui/collections";
import { FeedbackButton } from "@mdbase-dev/ui/feedback";
import { BrowserStorage } from "@mdbase-reader/platform";
import { useCallback, useEffect, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { preloadModule } from "react-dom";

import { createJournals } from "./create-journals.js";
import { lazyFeature } from "./lazy-feature.js";
import { readerCollectionApp, ReaderMdbaseContext } from "./reader-collections.js";
import { ReaderBoot } from "./ReaderBoot.js";

import "@mdbase-dev/ui/collections.css";
import "./reader-collections.css";

import type {
  Mdbase,
  MdbaseApplicationConnection,
  NativeReaderCollection,
} from "@mdbase-reader/connect/native";

const NativeScopeView = lazyFeature(
  async () => ({ default: (await import("./NativeScopeView.js")).NativeScopeView }),
  "the reading workspace",
  ({ connection }) => <ReaderBoot collectionName={connection.displayName} />,
);

export type ReaderSdk = Mdbase;

/** Where record creates are kept in this browser until the collection confirms them. */
const createJournalsHere = createJournals(new BrowserStorage());

function useClearCreatesOnSignOut(sdk: ReaderSdk): void {
  useEffect(() => createJournalsHere.clearOnSignOut(sdk), [sdk]);
}

export interface ReaderNativeScope {
  readonly mdbase: Mdbase;
  readonly connection: MdbaseApplicationConnection;
  readonly collection: NativeReaderCollection;
}

export interface SdkReaderRootProps {
  readonly sdk: ReaderSdk;
  /** Inside an existing page (the import flow): the shared screens render as a panel. */
  readonly embedded?: boolean;
  /** Real native domain UI only; defaults to the reading workspace over the native collection. */
  readonly renderNative?: (scope: ReaderNativeScope) => ReactNode;
}

/**
 * Reader over the SDK's mdbase entry. The shared collection gate starts it and
 * owns sign-in, choosing, approval, setup and problems; Reader opens its
 * workspace only for the connection the gate hands over in phase `ready`, and
 * never closes the entry. This is the entry for every build environment
 * (see docs/new-sdk.md).
 */
export function SdkReaderRoot({
  sdk,
  embedded = false,
  renderNative,
}: SdkReaderRootProps): JSX.Element {
  useClearCreatesOnSignOut(sdk);
  useAutoStart(sdk);
  const subscribe = useCallback((listener: () => void) => sdk.subscribe(listener), [sdk]);
  const snapshot = useSyncExternalStore(subscribe, () => sdk.getSnapshot());
  useEffect(() => {
    if (snapshot.phase.kind !== "opening") {
      return;
    }
    for (const hint of document.querySelectorAll<HTMLMetaElement>(
      'meta[name="reader-workspace-module"]',
    )) {
      preloadModule(hint.content);
    }
  }, [snapshot.phase.kind]);
  if (snapshot.phase.kind === "starting" || snapshot.phase.kind === "opening") {
    return (
      <ReaderMdbaseContext value={sdk}>
        <ReaderBoot />
      </ReaderMdbaseContext>
    );
  }
  return (
    <ReaderMdbaseContext value={sdk}>
      <CollectionGate
        mdbase={sdk}
        app={readerCollectionApp}
        layout={embedded ? "panel" : "page"}
        extraActions={embedded ? undefined : <FeedbackButton />}
      >
        {(connection) => (
          <NativeScopeView
            key={`${connection.id}:${connection.generation}`}
            mdbase={sdk}
            connection={connection}
            journals={createJournalsHere}
            renderNative={renderNative}
          />
        )}
      </CollectionGate>
    </ReaderMdbaseContext>
  );
}
