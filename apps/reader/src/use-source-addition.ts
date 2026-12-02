import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useRef, useState } from "react";

import { markPwaInstallEligible } from "./pwa-install.js";
import { useReaderMdbase } from "./reader-collections.js";
import { sdkOffline, useSdkSnapshot } from "./sdk-connection-state.js";
import { useSourceImport, type SourceImportFlow } from "./use-source-import.js";
import { useWebCapture, type WebCaptureFlow } from "./use-web-capture.js";

import type { ReaderWorkspaceController } from "./use-reader-workspace.js";
import type { ReaderWorkspaceGateway } from "./workspace-model.js";
import type { SourceId } from "@mdbase-reader/core";
import type { PickedFile } from "@mdbase-reader/platform";

export interface SourceAdditionController {
  readonly dialogOpen: boolean;
  readonly adding: boolean;
  readonly error: WebCaptureFlow["error"];
  readonly fileImport: SourceImportFlow;
  readonly open: () => void;
  readonly close: () => void;
  readonly chooseFile: () => void;
  /** Adds a file dropped onto Reader, after checking it is a readable format. */
  readonly addFile: (file: File) => Promise<void>;
  readonly capture: WebCaptureFlow["capture"];
  readonly clearError: () => void;
  /** Adding by link or identifier: live progress, a citation-only offer, or a notice. */
  readonly lookup: Pick<
    WebCaptureFlow,
    | "canCancel"
    | "cancel"
    | "progress"
    | "extensionHint"
    | "offer"
    | "notice"
    | "saveCitationOnly"
    | "openNoticed"
    | "chapterOffer"
    | "confirmChapter"
    | "findChapterBook"
    | "bookOffer"
    | "saveChapterBook"
  >;
}

export function useSourceAddition(
  workspace: ReaderWorkspaceController,
  pickSourceFile: (() => Promise<PickedFile | null>) | undefined,
  onImported: (sourceId: SourceId) => void,
  gateway?: ReaderWorkspaceGateway,
): SourceAdditionController {
  const [dialogOpen, setDialogOpen] = useState(false);
  const finish = useCallback(
    (sourceId: SourceId): void => {
      setDialogOpen(false);
      markPwaInstallEligible();
      onImported(sourceId);
    },
    [onImported],
  );
  const fileImport = useSourceImport(workspace, pickSourceFile, finish);
  const webCapture = useWebCapture(workspace, finish, gateway);
  const [dropError, setDropError] = useState<string | null>(null);
  const clearFileError = fileImport.clearError;
  const clearWebError = webCapture.clearError;
  const snapshot = useSdkSnapshot(useReaderMdbase());
  const library = workspace.library;
  // A write warning can take precedence over the offline notice. Import retries
  // follow transport recovery even when that warning is still visible.
  const connection = snapshot?.sync
    ? sdkOffline(snapshot) || snapshot.sync.connection === "reconnecting"
      ? "offline"
      : "connected"
    : library.status === "ready"
      ? library.value.connectionState
      : null;
  const previousConnection = useRef(connection);
  useEffect(() => {
    if (
      previousConnection.current === "offline" &&
      connection !== null &&
      connection !== "offline"
    ) {
      clearFileError();
      clearWebError();
      setDropError(null);
    }
    previousConnection.current = connection;
  }, [connection, clearFileError, clearWebError]);
  const close = useCallback((): void => setDialogOpen(false), []);
  const acceptFile = fileImport.accept;
  const addFile = useCallback(
    async (file: File): Promise<void> => {
      const mediaType = droppedMediaType(file);
      if (!mediaType) {
        setDropError(t`${file.name} isn’t a PDF, EPUB or saved web page.`);
        setDialogOpen(true);
        return;
      }
      setDropError(null);
      const bytes = await file.arrayBuffer();
      setDialogOpen(false);
      acceptFile({ name: file.name, mediaType, size: file.size, bytes });
    },
    [acceptFile],
  );
  return {
    dialogOpen,
    adding: fileImport.importing || webCapture.status === "capturing",
    error: dropError ? { message: dropError, writeUnconfirmed: false } : webCapture.error,
    fileImport,
    open: () => {
      fileImport.clearError();
      webCapture.clearError();
      setDropError(null);
      setDialogOpen(true);
    },
    close,
    chooseFile: () => {
      setDialogOpen(false);
      void fileImport.choose();
    },
    addFile,
    capture: webCapture.capture,
    clearError: () => {
      setDropError(null);
      webCapture.clearError();
    },
    lookup: {
      canCancel: webCapture.canCancel,
      cancel: webCapture.cancel,
      progress: webCapture.progress,
      extensionHint: webCapture.extensionHint,
      offer: webCapture.offer,
      notice: webCapture.notice,
      saveCitationOnly: webCapture.saveCitationOnly,
      openNoticed: webCapture.openNoticed,
      chapterOffer: webCapture.chapterOffer,
      confirmChapter: webCapture.confirmChapter,
      findChapterBook: webCapture.findChapterBook,
      bookOffer: webCapture.bookOffer,
      saveChapterBook: webCapture.saveChapterBook,
    },
  };
}

const droppedTypes: readonly (readonly [RegExp, string])[] = [
  [/\.pdf$/iu, "application/pdf"],
  [/\.epub$/iu, "application/epub+zip"],
  [/\.x?html?$/iu, "text/html"],
];

export function droppedMediaType(file: {
  readonly name: string;
  readonly type: string;
}): string | null {
  if (["application/pdf", "application/epub+zip", "text/html"].includes(file.type)) {
    return file.type;
  }
  return droppedTypes.find(([pattern]) => pattern.test(file.name))?.[1] ?? null;
}
