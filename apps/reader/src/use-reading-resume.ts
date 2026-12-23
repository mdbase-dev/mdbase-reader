import { t as translate } from "@lingui/core/macro";
import { documentKey, sameDocument } from "@mdbase-reader/core";
import { useEffect, useRef, useState } from "react";

import { readerErrorMessage } from "./errors.js";
import {
  hasExplicitReadingNavigation,
  restoreReadingLocation,
  withholdReadingLocation,
} from "./reading-navigation-priority.js";
import { restoredSessionLocation } from "./session-reading-locations.js";
import {
  positionWithinReadingRange,
  resolveSourceReadingRange,
  sourceReadingContextKey,
  surfaceReadingContextKey,
} from "./source-reading-range.js";

import type { DocumentTarget, ReadingPosition, Source, SourceId } from "@mdbase-reader/core";
import type {
  ReaderLocator,
  ReadingRangeResolution,
  ReadingSurface,
} from "@mdbase-reader/reading-surface";

export interface ReadingResumeState {
  readonly status: "idle" | "saving" | "saved" | "error";
  readonly message?: string;
}

export function useReadingResume(input: {
  readonly source: Source | null;
  readonly surface: ReadingSurface | null;
  readonly save: (
    sourceId: SourceId,
    document: DocumentTarget,
    position: ReadingPosition,
    progress?: number | null,
  ) => Promise<void>;
}): ReadingResumeState {
  const [state, setState] = useState<ReadingResumeState>({ status: "idle" });
  const resumed = useRef(new WeakMap<ReadingSurface, ResumeMark>());
  const sourceRef = useRef(input.source);
  const saveRef = useRef(input.save);
  const queue = useRef(Promise.resolve());
  const { source, surface } = input;
  const contextKey = source ? sourceReadingContextKey(source) : "";
  const sourceId =
    source &&
    surface &&
    (!surfaceReadingContextKey(surface) || surfaceReadingContextKey(surface) === contextKey) &&
    source.documents.some(
      (document) =>
        sameDocument(document, surface.document.document) &&
        document.revision === surface.document.document.revision,
    )
      ? source.id
      : undefined;

  useEffect(() => {
    saveRef.current = input.save;
    sourceRef.current = input.source;
  }, [input.save, input.source]);

  useEffect(() => {
    const current = sourceRef.current;
    if (!current || !surface || !sourceId) {
      return;
    }
    const currentResumptions = resumed.current;
    const lifecycle = { active: true };
    const isActive = (): boolean => lifecycle.active;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: ReaderLocator | null = null;
    let measureProgress: ((locator: ReaderLocator) => number | null) | undefined;
    const saveForSource = saveRef.current;
    const persist = (
      locator: ReaderLocator,
      value: number | null | undefined,
      report = true,
    ): void => {
      if (report) {
        setState({ status: "saving" });
      }
      rememberWrite(writesKey(contextKey, surface), locator);
      queue.current = queue.current
        .then(() => saveForSource(sourceId, surface.document.document, locator, value))
        .then(() => {
          if (report && lifecycle.active) {
            setState({ status: "saved" });
          }
        })
        .catch((reason: unknown) => {
          if (report && lifecycle.active) {
            setState({
              status: "error",
              message: readerErrorMessage(
                reason,
                translate({ message: "Reader could not save your reading position." }),
              ),
            });
          }
        });
    };
    const flush = (report = true): void => {
      if (latest) {
        const locator = latest;
        latest = null;
        persist(locator, measureProgress?.(locator), report);
      }
    };
    void (async () => {
      const range = await resolveSourceReadingRange(current, surface);
      if (!isActive() || (range && !range.valid)) {
        return;
      }
      await resumeSourcePosition(current, surface, range, contextKey, currentResumptions);
      if (!isActive()) {
        return;
      }
      setState({ status: "idle" });
      measureProgress = range?.valid
        ? (locator) => range.measure(locator)?.progress ?? null
        : undefined;
      const update = (locator: ReaderLocator): void => {
        latest = locator;
        clearTimeout(timer);
        timer = setTimeout(flush, 1_200);
      };
      unsubscribe = surface.locations.subscribe(update);
      const initial = surface.currentLocation();
      if (initial) {
        update(initial);
      }
    })().catch((reason: unknown) => {
      if (lifecycle.active) {
        setState({
          status: "error",
          message: readerErrorMessage(
            reason,
            translate({ message: "Could not restore the saved reading position." }),
          ),
        });
      }
    });
    return () => {
      lifecycle.active = false;
      // Keep the resumption mark: the source record briefly unloads after each position save, and
      // resuming from our own write would pull a reader browsing outside a chapter to its start.
      unsubscribe?.();
      clearTimeout(timer);
      flush(false);
    };
  }, [contextKey, sourceId, surface]);

  return state;
}

/**
 * What a surface last resumed for a source context, and the saved position it saw then. A reload
 * that shows that position, or one this app wrote, is local state; any other saved position was
 * written elsewhere (another tab or device) and is restored.
 */
interface ResumeMark {
  readonly key: string;
  readonly seen: string | undefined;
}

/**
 * Positions this app has written, per source context and file, across all its surfaces: a second
 * pane on the same source ("Open beside") must not count the first pane's reading as foreign.
 */
const appWrites = new Map<string, string[]>();
const rememberedWrites = 20;

function writesKey(contextKey: string, surface: ReadingSurface): string {
  return `${contextKey}\u0000${documentKey(surface.document.document)}`;
}

function rememberWrite(key: string, locator: ReaderLocator): void {
  const written = appWrites.get(key) ?? [];
  written.push(locatorKey(locator));
  if (written.length > rememberedWrites) {
    written.shift();
  }
  appWrites.set(key, written);
}

function writtenByThisApp(key: string, storedKey: string): boolean {
  return appWrites.get(key)?.includes(storedKey) ?? false;
}

/** Compares locators by value, whatever order a store returns their fields in. */
function locatorKey(locator: ReaderLocator): string {
  return JSON.stringify(locator, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );
}

/** Where to resume, or null when this surface should stay where it is. */
function resumeLocation(
  stored: ReaderLocator | undefined,
  storedKey: string | undefined,
  surface: ReadingSurface,
  mark: ResumeMark | undefined,
  key: string,
): { readonly saved: ReaderLocator | undefined } | null {
  if (mark?.key === key) {
    // Only a position saved elsewhere (not by any pane here) while it was inactive is newer.
    return !storedKey ||
      storedKey === mark.seen ||
      writtenByThisApp(writesKey(key, surface), storedKey)
      ? null
      : { saved: stored };
  }
  return { saved: restoredSessionLocation(surface) ?? stored };
}

async function resumeSourcePosition(
  source: Source,
  surface: ReadingSurface,
  range: ReadingRangeResolution | null,
  key: string,
  resumed: WeakMap<ReadingSurface, ResumeMark>,
): Promise<void> {
  const stored = savedSourcePosition(source, surface);
  const storedKey = stored ? locatorKey(stored) : undefined;
  const mark = resumed.get(surface);
  const target = resumeLocation(stored, storedKey, surface, mark, key);
  if (!target) {
    return;
  }
  const { saved } = target;
  const within = saved && (!range || positionWithinReadingRange(range, saved));
  const start = within ? saved : range?.valid ? range.start : undefined;
  if (mark?.key !== key && hasExplicitReadingNavigation(surface)) {
    withholdReadingLocation(surface, start);
    return;
  }
  resumed.set(surface, { key, seen: storedKey });
  if (start && !(await restoreReadingLocation(surface, start))) {
    throw new Error(translate({ message: "The saved reading position could not be opened." }));
  }
}

function savedSourcePosition(source: Source, surface: ReadingSurface): ReaderLocator | undefined {
  const reading = source.reading;
  // Older notes record only the file ID; it names one of the source's own documents.
  const file =
    reading?.documentFile ??
    source.documents.find(
      ({ fileId }) => fileId !== undefined && fileId === reading?.documentFileId,
    )?.file;
  return file !== undefined &&
    sameDocument({ file }, surface.document.document) &&
    reading?.position?.kind === surface.kind
    ? reading.position
    : undefined;
}
