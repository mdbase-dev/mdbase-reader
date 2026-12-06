import { t, t as translate } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { useMemo } from "react";

import { publicationDateLabel } from "./library-publication-date.js";
import {
  readingLocationLabel,
  readingPassage,
  readingProgressValue,
  readingStatusOf,
} from "./reading-progress.js";
import { sourceCreatorsText, sourcesById } from "./source-creators.js";

import type { SourceId, SourceSummary } from "@mdbase-reader/core";
import type { JSX } from "react";

const continueLimit = 3;

/**
 * Sources worth resuming, most recently opened first. A source only glanced at (queued, with
 * no saved position) has nothing to continue, so it waits in the library instead.
 */
export function continueReadingSources(
  sources: readonly SourceSummary[],
  limit = continueLimit,
): readonly SourceSummary[] {
  return sources
    .filter(
      (source) =>
        source.documents.length > 0 &&
        !["finished", "archived", "abandoned"].includes(readingStatusOf(source)) &&
        hasReadingPosition(source),
    )
    .sort((left, right) =>
      (right.reading?.lastOpenedAt ?? "").localeCompare(left.reading?.lastOpenedAt ?? ""),
    )
    .slice(0, limit);
}

function hasReadingPosition(source: SourceSummary): boolean {
  const progress = readingProgressValue(source);
  if (progress !== null) {
    return progress > 0;
  }
  const position = source.reading?.position;
  return position?.kind === "pdf" && position.pageIndex > 0;
}

export function continueReadingSource(sources: readonly SourceSummary[]): SourceSummary | null {
  return continueReadingSources(sources, 1)[0] ?? null;
}

/**
 * Up to three sources to pick up again. The table below already lists them, so each entry adds
 * only where the reader stopped: the place in words, and a rule that fills with the progress.
 */
export function ContinueReading({
  sources,
  onOpen,
}: {
  readonly sources: readonly SourceSummary[];
  readonly onOpen: (id: SourceId) => void;
}): JSX.Element | null {
  const resumable = useMemo(() => continueReadingSources(sources), [sources]);
  const library = useMemo(
    () => (resumable.length > 0 ? sourcesById(sources) : null),
    [resumable, sources],
  );
  if (!library) {
    return null;
  }
  return (
    <section className="continue-reading" aria-labelledby="continue-reading-heading">
      <h2 id="continue-reading-heading">
        <Trans>Continue reading</Trans>
      </h2>
      <ul className="continue-reading-list">
        {resumable.map((source) => (
          <li key={source.id}>
            <ContinueReadingCard
              source={source}
              creators={sourceCreatorsText(source, library)}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ContinueReadingCard({
  source,
  creators,
  onOpen,
}: {
  readonly source: SourceSummary;
  readonly creators: string;
  readonly onOpen: (id: SourceId) => void;
}): JSX.Element {
  useLocale();
  const progress = readingProgressValue(source);
  const location = readingLocationLabel(source);
  const passage = readingPassage(source);
  const byline = [creators, publicationDateLabel(source.published)].filter(Boolean).join(" · ");
  return (
    <button
      className="continue-reading-card"
      type="button"
      title={source.title}
      onClick={() => onOpen(source.id)}
    >
      <span className="continue-reading-title">
        <span className="sr-only">{t`Continue reading ${source.title}`}</span>
        <span aria-hidden="true">{source.title}</span>
      </span>
      <span className="continue-reading-meta">
        {byline ? <span className="continue-reading-byline">{byline}</span> : null}
        <span className="continue-reading-progress">
          {location || translate({ message: "Just started" })}
        </span>
      </span>
      {passage ? <q className="continue-reading-passage">{passage}</q> : null}
      {/* Every entry ends on the same rule; a PDF page alone says nothing of how far that is. */}
      <span className="continue-reading-bar" aria-hidden="true">
        {progress !== null && progress > 0 ? <i style={{ width: `${String(progress)}%` }} /> : null}
      </span>
    </button>
  );
}
