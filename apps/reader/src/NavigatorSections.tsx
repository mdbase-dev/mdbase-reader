import { t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { FileIcon, PlusIcon } from "./icons.js";
import { sourceCreatorsText } from "./source-creators.js";

import type { SourceId, SourceSummary } from "@mdbase-reader/core";
import type { JSX } from "react";

const recentLimit = 8;

export function NavigatorShortList({
  label,
  sources,
  library,
  selectedSourceId,
  onPreviewSource,
  onOpenSource,
  onOpenBeside,
}: {
  readonly label: string;
  readonly sources: readonly SourceSummary[];
  /** Every loaded source, so a chapter can be shown with its book's creators. */
  readonly library: ReadonlyMap<SourceId, SourceSummary>;
  readonly selectedSourceId: SourceId | null;
  readonly onPreviewSource: (id: SourceId) => void;
  readonly onOpenSource: (id: SourceId) => void;
  readonly onOpenBeside: (id: SourceId) => void;
}): JSX.Element {
  const { t } = useLingui();
  return (
    <section className="navigator-source-section is-short">
      <header>
        <span>{label}</span>
      </header>
      <ul className="navigator-short-list" aria-label={label}>
        {sources.map((source) => (
          <li key={source.id}>
            <button
              type="button"
              aria-current={source.id === selectedSourceId ? "true" : undefined}
              title={t({ message: "Double-click to keep open · Ctrl+Enter opens beside" })}
              onClick={() => onPreviewSource(source.id)}
              onDoubleClick={() => onOpenSource(source.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  onOpenBeside(source.id);
                }
              }}
            >
              <span
                className={`navigator-format is-${sourceFormat(source)}`}
                title={sourceFormat(source)}
              >
                <FileIcon />
              </span>
              <span>
                <strong>{source.title}</strong>
                <small>{sourceDetail(source, library)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Most recently opened first; sources marked as reading fill in when history is sparse. */
export function recentSources(
  sources: readonly SourceSummary[],
  open: readonly SourceSummary[],
): readonly SourceSummary[] {
  const openIds = new Set(open.map(({ id }) => id));
  const opened: SourceSummary[] = [];
  const reading: SourceSummary[] = [];
  for (const source of sources) {
    if (openIds.has(source.id)) {
      continue;
    }
    if (source.reading?.lastOpenedAt) {
      opened.push(source);
    } else if (
      reading.length < recentLimit &&
      (source.reading?.status ?? source.readingStatus) === "reading"
    ) {
      reading.push(source);
    }
  }
  opened.sort((left, right) =>
    (right.reading?.lastOpenedAt ?? "").localeCompare(left.reading?.lastOpenedAt ?? ""),
  );
  return opened
    .slice(0, recentLimit)
    .concat(reading.slice(0, Math.max(0, recentLimit - opened.length)));
}

function sourceDetail(
  source: SourceSummary,
  library: ReadonlyMap<SourceId, SourceSummary>,
): string {
  const creators = sourceCreatorsText(
    source,
    library,
    translate({ message: "Unknown creator", context: "NavigatorSections status or action" }),
  );
  const progress = source.reading?.progress;
  return progress !== undefined && progress > 0 && progress < 1
    ? [creators, `${String(Math.round(progress * 100))}%`].filter(Boolean).join(" · ")
    : creators;
}

export function sourceFormat(source: SourceSummary): string {
  const media = source.documents[0]?.mediaType ?? "";
  if (media.includes("pdf")) {
    return "PDF";
  }
  if (media.includes("epub")) {
    return "EPUB";
  }
  if (media.includes("html")) {
    return "WEB";
  }
  return source.documents[0] ? "FILE" : "—";
}

/** Adding a source; browsing the whole library is the "All sources" view above. */
export function NavigatorFooter({
  addingSource,
  onAddSource,
}: {
  readonly addingSource: boolean;
  readonly onAddSource: () => void;
}): JSX.Element {
  const { t } = useLingui();
  return (
    <footer className="navigator-footer">
      <button
        className="navigator-add-source"
        type="button"
        disabled={addingSource}
        aria-label={
          addingSource
            ? t({ message: "Adding…", context: "NavigatorSections interface" })
            : translate({ message: "Add source…" })
        }
        onClick={onAddSource}
      >
        <PlusIcon />
        <span>
          {addingSource
            ? t({ message: "Adding…", context: "NavigatorSections interface" })
            : translate({ message: "Add source…" })}
        </span>
      </button>
    </footer>
  );
}
