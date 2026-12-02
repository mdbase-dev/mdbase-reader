import { t as translate } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ConnectLayout } from "@mdbase-dev/ui/screens";
import { sourceId } from "@mdbase-reader/core";
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";

import { requestConfirmation } from "./confirmation.js";
import {
  connectionProblemDetail,
  describeConnectionProblem,
  libraryLoadFallback,
} from "./connection-recovery.js";
import {
  useDocumentSurfaceTiming,
  useReaderAnnotationComposer as useComposer,
  useReaderReadingResume,
  useReaderShortcuts,
  useThemePreference,
} from "./reader-app-hooks.js";
import { ReaderBoot } from "./ReaderBoot.js";
import { ReaderWorkspaceView, type ReaderWorkspaceViewModel } from "./ReaderWorkspaceView.js";
import { updateSurface } from "./RenderedSourceDocument.js";
import { SessionReadingLocations } from "./session-reading-locations.js";
import { sourcePartCreationEnabled } from "./source-parts-features.js";
import { SourceDeepLink } from "./SourceDeepLink.js";
import { SourceLibraryContext } from "./SourceLibraryContext.js";
import { SourcePartCreation } from "./SourcePartCreation.js";
import { useBibliographyExport } from "./use-bibliography-export.js";
import { useDeploymentUpdate } from "./use-deployment-update.js";
import { useDocumentAttachment } from "./use-document-attachment.js";
import { useDocumentDecorations } from "./use-document-decorations.js";
import { useMdbaseLibraryViews } from "./use-mdbase-library-views.js";
import { useReaderWorkspace, type ReaderWorkspaceController } from "./use-reader-workspace.js";
import { useSourceAddition } from "./use-source-addition.js";
import { useSourceExport } from "./use-source-export.js";
import { useSourceRemoval } from "./use-source-removal.js";
import { useSourceStatus } from "./use-source-status.js";
import { useSourceWorkspace } from "./use-source-workspace.js";

import type { SourceDocumentRenderer } from "./RenderedSourceDocument.js";
import type { ReaderLibrarySnapshot, ReaderWorkspaceGateway } from "./workspace-model.js";
import type { SourceId, SourceSummary } from "@mdbase-reader/core";
import type { PickedFile } from "@mdbase-reader/platform";
import type { ReadingSurface } from "@mdbase-reader/reading-surface";

export interface ReaderAppProps {
  readonly gateway: ReaderWorkspaceGateway;
  /** The linked source record path (Writer) or frontmatter ID (Reader). */
  readonly initialSource?: string | null;
  /** An annotation of the initial source to reveal (its record path or id). */
  readonly initialAnnotation?: string | null;
  readonly renderDocument?: SourceDocumentRenderer;
  readonly pickSourceFile?: () => Promise<PickedFile | null>;
  readonly saveFile?: (name: string, blob: Blob) => Promise<void>;
}

export function ReaderApp({
  gateway,
  initialSource = null,
  initialAnnotation = null,
  renderDocument,
  pickSourceFile,
  saveFile,
}: ReaderAppProps): JSX.Element {
  // A record path resolves to its ID as the library streams in. ID links can start loading now.
  const workspace = useReaderWorkspace(
    gateway,
    initialSource && !initialSource.toLowerCase().endsWith(".md") ? sourceId(initialSource) : null,
  );
  if (workspace.library.status === "error") {
    // The load failure is usually Connect's own wording; it waits behind Details.
    const { message } = workspace.library;
    return (
      <ConnectLayout
        app="reader"
        title={translate({ message: "Reader couldn’t load this collection" })}
        error={describeConnectionProblem(message, libraryLoadFallback())}
        detail={connectionProblemDetail(message, libraryLoadFallback())}
      >
        <button type="button" className="mdbase-button" onClick={workspace.retryLibrary}>
          <Trans context="Reader interface">Try again</Trans>
        </button>
      </ConnectLayout>
    );
  }
  if (workspace.library.status !== "ready") {
    return <ReaderBoot />;
  }
  return (
    <OpenedReaderApp
      gateway={gateway}
      initialSource={initialSource}
      initialAnnotation={initialAnnotation}
      workspace={workspace}
      library={workspace.library.value}
      {...(renderDocument ? { renderDocument } : {})}
      {...(pickSourceFile ? { pickSourceFile } : {})}
      {...(saveFile ? { saveFile } : {})}
    />
  );
}

// Workspace composition preserves the existing focused sessions and controller ownership.
function OpenedReaderApp({
  gateway,
  initialSource = null,
  initialAnnotation = null,
  workspace,
  library,
  renderDocument,
  pickSourceFile,
  saveFile,
}: ReaderAppProps & {
  readonly workspace: ReaderWorkspaceController;
  readonly library: ReaderWorkspaceViewModel["library"];
}): JSX.Element {
  const [commandsOpen, setCommandsOpen] = useState<boolean | "shortcuts">(false);
  const [theme, changeTheme] = useThemePreference();
  const [surfaces, setSurfaces] = useState<ReadonlyMap<string, ReadingSurface>>(new Map());
  const [sessionLocations] = useState(() => new SessionReadingLocations());
  useEffect(() => () => sessionLocations.clear(), [sessionLocations]);
  const deploymentUpdateAvailable = useDeploymentUpdate();
  const sourceWorkspace = useRestoredSourceWorkspace(workspace, library);
  // The workspace keeps whether the document is maximized: its arrangement can end that.
  const { dock } = sourceWorkspace;
  const focusMode = dock.focusMode;
  const setFocusMode = useCallback(
    (value: boolean | ((current: boolean) => boolean)): void =>
      dock.setSinglePane(typeof value === "function" ? value(dock.focusMode) : value),
    [dock],
  );
  const openSources = useMemo(
    () => openSourcesOf(library.sources, sourceWorkspace.openSourceIds),
    [library.sources, sourceWorkspace.openSourceIds],
  );
  const libraryViews = useMdbaseLibraryViews(
    gateway,
    library.sourceIndex?.complete !== false ||
      (!initialSource && !sourceWorkspace.activeSourceId) ||
      workspace.sourceRecord.status === "ready",
  );
  const surface =
    sourceWorkspace.activeTab?.kind === "source" && sourceWorkspace.activeTab.view === "document"
      ? (surfaces.get(sourceWorkspace.activeTab.id) ?? null)
      : null;
  useDocumentSurfaceTiming(sourceWorkspace.activeTab?.id ?? null, surface);
  const onSurfaceChange = useCallback(
    (sessionId: string, next: ReadingSurface | null): void => {
      sessionLocations.attach(sessionId, next);
      setSurfaces((current) => updateSurface(current, sessionId, next));
    },
    [sessionLocations],
  );
  const composer = useComposer(workspace, sourceWorkspace.activeSourceId, surface, gateway);
  const readingResume = useReaderReadingResume(workspace, surface, sourceWorkspace.activeSourceId);
  const decorationProblem = useDocumentDecorations(
    surface,
    workspace.annotations,
    composer.activeAnnotationId,
  );
  const sourceAddition = useSourceAddition(
    workspace,
    pickSourceFile,
    (sourceId) => {
      sourceWorkspace.open(sourceId);
    },
    sourcePartCreationEnabled ? gateway : undefined,
  );
  const documentAttachment = useDocumentAttachment(workspace, pickSourceFile);
  const bibliographyExport = useBibliographyExport(library.sources, saveFile);
  const sourceExport = useSourceExport({
    gateway,
    source: workspace.sourceRecord,
    annotations: workspace.annotations,
    citationSources: library.sources,
    saveFile,
  });
  const sourceRemoval = useSourceRemoval(workspace, sourceWorkspace.close);
  const sourceStatus = useSourceStatus(gateway, workspace.reconcileSource);

  useReaderShortcuts({
    focusMode,
    setFocusMode,
    openCommands: () => setCommandsOpen(true),
    openShortcuts: () => setCommandsOpen("shortcuts"),
    focusSearch: () => setCommandsOpen(true),
    switchTab: sourceWorkspace.switchRelative,
    focusNextPane: sourceWorkspace.focusNextPane,
    reopenTab: sourceWorkspace.reopenClosed,
    navigate: sourceWorkspace.navigate,
    toggleSidebar: () => sourceWorkspace.dock.toggleSidebar("left"),
    toggleNotes: () => sourceWorkspace.dock.toggleSidebar("right"),
    addSource: sourceAddition.open,
  });

  const model = {
    library,
    gateway,
    libraryViews,
    source: workspace.selectedSource,
    openSources,
    workspace,
    sourceWorkspace,
    composer,
    readingResume,
    decorationProblem,
    sourceAddition,
    documentAttachment,
    bibliographyExport,
    sourceExport,
    sourceRemoval,
    sourceStatus,
    renderDocument,
    onSurfaceChange,
    surfaces,
    deploymentUpdateAvailable,
    theme,
    changeTheme,
    focusMode,
    setFocusMode,
    commandsOpen,
    setCommandsOpen,
    pickSourceFile,
  } satisfies ReaderWorkspaceViewModel;
  return (
    <SourceLibraryContext value={library.sources}>
      <SourcePartCreation
        enabled={sourcePartCreationEnabled}
        gateway={gateway}
        onCreated={(source) => {
          workspace.reconcileSource(source);
          workspace.retryLibrary();
        }}
      >
        <SourceDeepLink
          sourceRef={initialSource}
          annotation={initialAnnotation}
          library={library}
          open={sourceWorkspace.open}
          activeSourceId={sourceWorkspace.activeSourceId}
          annotations={workspace.annotations}
          openAnnotation={composer.open}
        />
        <ReaderWorkspaceView model={model} />
      </SourcePartCreation>
    </SourceLibraryContext>
  );
}

/** The open tabs' sources, in tab order, leaving out any no longer in the library. */
function openSourcesOf(
  sources: readonly SourceSummary[],
  openIds: readonly SourceId[],
): SourceSummary[] {
  return openIds.flatMap((sourceId) => sources.filter(({ id }) => id === sourceId));
}

function useRestoredSourceWorkspace(
  workspace: ReaderWorkspaceController,
  library: ReaderLibrarySnapshot,
): ReturnType<typeof useSourceWorkspace> {
  const sourceIds = useMemo(() => library.sources.map(({ id }) => id), [library.sources]);
  return useSourceWorkspace({
    selectedSourceId: workspace.selectedSource?.id ?? null,
    sourceIds,
    collectionKey: library.sources[0]?.collectionId ?? library.collectionName,
    sourceIndexComplete: library.sourceIndex?.complete !== false,
    selectSource: workspace.selectSource,
    confirmDiscard: confirmCloseDirtyTab,
  });
}

function confirmCloseDirtyTab(): Promise<boolean> {
  return requestConfirmation({
    title: translate({ message: "Close this tab?" }),
    message: translate({
      message:
        "This tab has unsaved changes. Keep it open until saving finishes to avoid losing work.",
    }),
    confirmLabel: translate({ message: "Close anyway" }),
    cancelLabel: translate({ message: "Keep open" }),
    danger: true,
  });
}
