import { t as translate } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useFeedback } from "@mdbase-dev/ui/feedback";
import { documentKey } from "@mdbase-reader/core";
import { Suspense, useCallback, useEffect, useMemo, useState, type JSX } from "react";

import { isEpub, isHtml, isPdf } from "./document-media.js";
import {
  EpubViewerSurface,
  HtmlViewerSurface,
  PdfViewerSurface,
  preloadDocumentRenderer,
} from "./document-renderers.js";
import { DocumentMessage, RendererStage, type RendererState } from "./DocumentRendererStage.js";

import type {
  DocumentDescriptor,
  DocumentHandle,
  DocumentRepository,
  SourceSummary,
} from "@mdbase-reader/core";
import type { ReadingSurface, SurfaceDocument } from "@mdbase-reader/reading-surface";

export interface ConnectedDocumentProps {
  readonly repository: DocumentRepository;
  readonly source: SourceSummary;
  readonly onSurfaceChange: (surface: ReadingSurface | null) => void;
}

type OpenDocumentState =
  | { readonly status: "opening" }
  | { readonly status: "open"; readonly handle: DocumentHandle }
  | { readonly status: "error"; readonly message: string };

export function ConnectedDocument({
  repository,
  source,
  onSurfaceChange,
}: ConnectedDocumentProps): JSX.Element {
  const { t } = useLingui();
  const descriptor = source.documents[0];
  if (!descriptor) {
    return (
      <DocumentMessage label={t({ message: "This source has no readable representation." })} />
    );
  }
  return (
    <OpenConnectedDocument
      key={`${documentKey(descriptor)}:${descriptor.revision}`}
      descriptor={descriptor}
      repository={repository}
      source={source}
      onSurfaceChange={onSurfaceChange}
    />
  );
}

function OpenConnectedDocument({
  descriptor,
  repository,
  source,
  onSurfaceChange,
}: ConnectedDocumentProps & { readonly descriptor: DocumentDescriptor }): JSX.Element {
  const { t } = useLingui();
  const { reportError } = useFeedback();
  const [state, setState] = useState<OpenDocumentState>({ status: "opening" });
  const [attempt, setAttempt] = useState(0);
  const stableDescriptor = useMemo(
    (): DocumentDescriptor => ({
      file: descriptor.file,
      ...(descriptor.fileId ? { fileId: descriptor.fileId } : {}),
      mediaType: descriptor.mediaType,
      revision: descriptor.revision,
      role: descriptor.role,
      ...(descriptor.title ? { title: descriptor.title } : {}),
    }),
    [
      descriptor.file,
      descriptor.fileId,
      descriptor.mediaType,
      descriptor.revision,
      descriptor.role,
      descriptor.title,
    ],
  );

  useEffect(() => {
    let active = true;
    let opened: DocumentHandle | null = null;
    const controller = new AbortController();
    preloadDocumentRenderer(stableDescriptor.mediaType, stableDescriptor.file);
    void repository
      .open(source.collectionId, stableDescriptor, { signal: controller.signal })
      .then((handle) => {
        opened = handle;
        if (active) {
          setState({ status: "open", handle });
        } else {
          void handle.close();
        }
      })
      .catch((reason: unknown) => {
        if (active && !controller.signal.aborted) {
          reportError({ code: "source_open_failed" });
          setState({ status: "error", message: message(reason) });
        }
      });
    return () => {
      active = false;
      controller.abort();
      if (opened) {
        void opened.close();
      }
    };
  }, [attempt, repository, source.collectionId, stableDescriptor, reportError]);

  useEffect(() => () => onSurfaceChange(null), [onSurfaceChange]);
  const handle = state.status === "open" ? state.handle : null;
  // The renderer reloads whenever this identity changes, so it must change only with the file.
  // Keep the source's file ID: annotations, positions and ranges are keyed by it. A file
  // found by path under a new Connect ID has the recorded bytes, so it is the same document.
  const currentDescriptor = useMemo(
    (): DocumentDescriptor =>
      handle ? { ...stableDescriptor, revision: handle.revision } : stableDescriptor,
    [handle, stableDescriptor],
  );

  if (state.status === "opening") {
    return <DocumentMessage label={t`Opening ${source.title}…`} />;
  }
  if (state.status === "error") {
    return (
      <DocumentMessage
        label={state.message}
        tone="error"
        action={{
          label: t({ message: "Try this tab again" }),
          run: () => {
            setState({ status: "opening" });
            setAttempt((value) => value + 1);
          },
        }}
      />
    );
  }
  return (
    <div className="connected-document-frame">
      {state.handle.revision !== stableDescriptor.revision ? (
        <p className="document-change-notice" role="status">
          <Trans>This file has changed. Some saved annotation positions may need checking.</Trans>
        </p>
      ) : null}
      <div className="connected-document-content">
        <OpenedDocumentRenderer
          descriptor={currentDescriptor}
          handle={state.handle}
          onSurfaceChange={onSurfaceChange}
        />
      </div>
    </div>
  );
}

function OpenedDocumentRenderer({
  descriptor,
  handle,
  onSurfaceChange,
}: {
  readonly descriptor: DocumentDescriptor;
  readonly handle: DocumentHandle;
  readonly onSurfaceChange: ConnectedDocumentProps["onSurfaceChange"];
}): JSX.Element {
  const { t } = useLingui();
  const document = useMemo<SurfaceDocument>(
    () => ({ document: descriptor, mediaType: handle.mediaType, url: handle.url }),
    [descriptor, handle],
  );
  if (isPdf(document.mediaType, descriptor.file)) {
    return <PdfStage document={document} onSurfaceChange={onSurfaceChange} />;
  }
  if (isEpub(document.mediaType, descriptor.file)) {
    return <EpubStage document={document} onSurfaceChange={onSurfaceChange} />;
  }
  if (isHtml(document.mediaType, descriptor.file)) {
    return <HtmlStage document={document} onSurfaceChange={onSurfaceChange} />;
  }
  return <DocumentMessage label={t`No renderer is registered for ${document.mediaType}.`} />;
}

function PdfStage({
  document,
  onSurfaceChange,
}: {
  readonly document: SurfaceDocument;
  readonly onSurfaceChange: ConnectedDocumentProps["onSurfaceChange"];
}): JSX.Element {
  const { t } = useLingui();
  const [state, setState] = useState<RendererState>({ status: "opening" });
  const [attempt, setAttempt] = useState(0);
  const ready = useCallback(() => setState({ status: "ready" }), []);
  const failed = useCallback((message: string) => setState({ status: "error", message }), []);
  return (
    <RendererStage
      state={state}
      openingLabel={translate({ message: "Preparing PDF pages…" })}
      errorName="EmbedPDF"
      onRetry={() => {
        setState({ status: "opening" });
        setAttempt((value) => value + 1);
      }}
    >
      <Suspense fallback={<DocumentMessage label={t({ message: "Loading the PDF renderer…" })} />}>
        <PdfViewerSurface
          key={attempt}
          className="pdf-viewer"
          document={document}
          onDocumentError={failed}
          onPasswordRequired={ready}
          onDocumentReady={ready}
          onSurfaceReady={onSurfaceChange}
        />
      </Suspense>
    </RendererStage>
  );
}

function EpubStage({
  document,
  onSurfaceChange,
}: {
  readonly document: SurfaceDocument;
  readonly onSurfaceChange: ConnectedDocumentProps["onSurfaceChange"];
}): JSX.Element {
  const { t } = useLingui();
  const [state, setState] = useState<RendererState>({ status: "opening" });
  const [attempt, setAttempt] = useState(0);
  const ready = useCallback(() => setState({ status: "ready" }), []);
  const failed = useCallback((message: string) => setState({ status: "error", message }), []);
  return (
    <RendererStage
      state={state}
      openingLabel={translate({
        message: "Preparing publication…",
        context: "ConnectedDocument status or action",
      })}
      errorName="Readium"
      onRetry={() => {
        setState({ status: "opening" });
        setAttempt((value) => value + 1);
      }}
    >
      <Suspense fallback={<DocumentMessage label={t({ message: "Loading the EPUB renderer…" })} />}>
        <EpubViewerSurface
          key={attempt}
          className="epub-viewer"
          document={document}
          onDocumentError={failed}
          onDocumentReady={ready}
          onSurfaceReady={onSurfaceChange}
        />
      </Suspense>
    </RendererStage>
  );
}

function HtmlStage({
  document,
  onSurfaceChange,
}: {
  readonly document: SurfaceDocument;
  readonly onSurfaceChange: ConnectedDocumentProps["onSurfaceChange"];
}): JSX.Element {
  const { t } = useLingui();
  const [state, setState] = useState<RendererState>({ status: "opening" });
  const [attempt, setAttempt] = useState(0);
  const ready = useCallback(() => setState({ status: "ready" }), []);
  const failed = useCallback((message: string) => setState({ status: "error", message }), []);
  return (
    <RendererStage
      state={state}
      openingLabel={translate({ message: "Preparing saved page…" })}
      errorName="HTML reader"
      onRetry={() => {
        setState({ status: "opening" });
        setAttempt((value) => value + 1);
      }}
    >
      <Suspense fallback={<DocumentMessage label={t({ message: "Loading the HTML renderer…" })} />}>
        <HtmlViewerSurface
          key={attempt}
          className="html-viewer"
          document={document}
          onDocumentError={failed}
          onDocumentReady={ready}
          onSurfaceReady={onSurfaceChange}
        />
      </Suspense>
    </RendererStage>
  );
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
