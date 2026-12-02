import {
  nativeReaderCollection,
  type Mdbase,
  type MdbaseApplicationConnection,
  type NativeReaderCollection,
} from "@mdbase-reader/connect/native";
import { useEffect, useState, type ReactNode } from "react";

import { lazyFeature } from "./lazy-feature.js";
import { ReaderBoot } from "./ReaderBoot.js";

import type { CreateJournals } from "./create-journals.js";
import type { SdkReaderRootProps } from "./SdkReaderRoot.js";

const ReaderWorkspace = lazyFeature(
  async () => ({ default: (await import("./ReaderWorkspace.js")).ReaderWorkspace }),
  "the reading workspace",
  ({ opened }) => <ReaderBoot collectionName={opened.collectionName} />,
);

export function NativeScopeView({
  mdbase,
  connection,
  renderNative,
  journals,
}: {
  readonly journals: CreateJournals;
  readonly mdbase: Mdbase;
  readonly connection: MdbaseApplicationConnection;
  readonly renderNative: SdkReaderRootProps["renderNative"];
}): ReactNode {
  // The parent keys by SDK collection ID and generation. A later snapshot may hand
  // back a new facade for the same scope; it must not retire these adapters.
  const [original] = useState(connection);
  const [collection, setCollection] = useState<NativeReaderCollection | null>(null);
  useEffect(() => {
    // The native gate does not need gateways/renderers while choosing or authorizing.
    // Once ready, overlap workspace code with construction of its collection adapter.
    if (!renderNative) {
      ReaderWorkspace.preload();
    }
  }, [renderNative]);
  useEffect(() => {
    const opened = nativeReaderCollection(original, {
      creates: journals.journalFor(original.scope.account),
    });
    let active = true;
    queueMicrotask(() => {
      if (active) {
        setCollection(opened);
      }
    });
    return () => {
      active = false;
      opened.dispose();
    };
  }, [journals, original]);
  if (!collection) {
    return <ReaderBoot collectionName={original.displayName} />;
  }
  return renderNative ? (
    renderNative({ mdbase, connection: original, collection })
  ) : (
    <ReaderWorkspace opened={collection} />
  );
}
