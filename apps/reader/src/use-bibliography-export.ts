import { plural, t } from "@lingui/core/macro";
import { signalMdbaseMark } from "@mdbase-dev/ui/mark-activity";
import { buildCslBibliography } from "@mdbase-reader/core";
import { useCallback, useRef, useState } from "react";

import { readerErrorMessage } from "./errors.js";

import type { SourceSummary } from "@mdbase-reader/core";

export type BibliographyExportStatus = "idle" | "exporting" | "success" | "error";

export interface BibliographyExportController {
  readonly status: BibliographyExportStatus;
  readonly message: string | null;
  /** Exports the sources in scope: a library tab's selection or view, else the whole library. */
  readonly run: () => void;
  /** Exports only these sources. */
  readonly runFor: (sources: readonly SourceSummary[]) => void;
  /** The library tab in front says what `run` exports; null hands it back to the whole library. */
  readonly setScope: (sources: readonly SourceSummary[] | null) => void;
}

export function useBibliographyExport(
  sources: readonly SourceSummary[],
  saveFile: ((name: string, blob: Blob) => Promise<void>) | undefined,
): BibliographyExportController {
  const [state, setState] = useState<{
    readonly status: BibliographyExportStatus;
    readonly message: string | null;
  }>({ status: "idle", message: null });
  const fail = useCallback((message: string): void => {
    signalMdbaseMark("error");
    setState({ status: "error", message });
  }, []);
  const save = useCallback(
    (items: ReturnType<typeof buildCslBibliography>["items"]): void => {
      if (!saveFile) {
        fail(t({ message: "File export is unavailable in this build." }));
        return;
      }
      if (items.length === 0) {
        fail(t({ message: "No valid citations are ready to export." }));
        return;
      }
      setState({ status: "exporting", message: null });
      void import("./bibliography-download.js")
        .then(({ saveBibliography }) => saveBibliography(items, saveFile))
        .then(() => {
          signalMdbaseMark("saved");
          setState({
            status: "success",
            message: t({
              message: `Exported ${plural(items.length, { one: "# citation", other: "# citations" })}.`,
            }),
          });
        })
        .catch((reason: unknown) =>
          fail(
            readerErrorMessage(reason, t({ message: "Reader could not export the bibliography." })),
          ),
        );
    },
    [fail, saveFile],
  );
  const scope = useRef<readonly SourceSummary[] | null>(null);
  const runFor = useCallback(
    (selected: readonly SourceSummary[]): void => save(buildCslBibliography(selected).items),
    [save],
  );
  const run = useCallback((): void => runFor(scope.current ?? sources), [runFor, sources]);
  const setScope = useCallback((sources: readonly SourceSummary[] | null): void => {
    scope.current = sources;
  }, []);

  return {
    ...state,
    run,
    runFor,
    setScope,
  };
}
