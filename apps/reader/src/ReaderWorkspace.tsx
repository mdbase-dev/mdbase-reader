import { createReaderRuntimeServices } from "@mdbase-reader/platform";
import { Suspense, useMemo, type JSX } from "react";

import { ConnectWorkspaceGateway } from "./connect-workspace.js";
import { ConnectedDocument } from "./ConnectedDocument.js";
import { readerPlatform } from "./reader-platform.js";
import { ReaderApp } from "./ReaderApp.js";
import { ReaderBoot } from "./ReaderBoot.js";
import { requestedAnnotation, requestedSourceId } from "./SourceDeepLink.js";

import type { ReaderConnectedCollection } from "@mdbase-reader/connect";

// Every platform keeps Reader's preferences in this page's own storage.
const runtimeServices = createReaderRuntimeServices(readerPlatform().storage);

/** The reading workspace over one opened collection, from Connect or the native SDK. */
export function ReaderWorkspace({
  opened,
}: {
  readonly opened: ReaderConnectedCollection;
}): JSX.Element {
  const gateway = useMemo(
    () =>
      new ConnectWorkspaceGateway(
        opened.sources,
        opened.annotations,
        opened.annotationAssets,
        opened.sourceImports,
        opened.collectionId,
        opened.collectionName,
        runtimeServices,
        opened.contentSearch,
        opened.files,
        opened.libraryViews,
        opened.bodyRecovery,
        opened.subscribeSourceChanges,
        opened.createFollowThrough,
        opened.settings,
      ),
    [opened],
  );
  return (
    <Suspense fallback={<ReaderBoot collectionName={opened.collectionName} />}>
      <ReaderApp
        key={opened.collectionId}
        gateway={gateway}
        initialSourceId={requestedSourceId(location.href, opened.collectionId)}
        initialAnnotation={requestedAnnotation(location.href, opened.collectionId)}
        saveFile={(name, blob) => readerPlatform().saveFile(name, blob)}
        pickSourceFile={() =>
          readerPlatform().pickFile([
            ".pdf",
            ".epub",
            ".html",
            ".htm",
            "application/pdf",
            "application/epub+zip",
            "text/html",
          ])
        }
        renderDocument={(source, onSurfaceChange) => (
          <ConnectedDocument
            repository={opened.documents}
            source={source}
            onSurfaceChange={onSurfaceChange}
          />
        )}
      />
    </Suspense>
  );
}
