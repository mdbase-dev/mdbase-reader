import { useEffect, useState, useSyncExternalStore } from "react";

import type { ReaderWorkspaceGateway } from "./workspace-model.js";
import type { SourceId } from "@mdbase-reader/core";

const noSubscription = (): (() => void) => () => undefined;
const zeroRevision = (): number => 0;

/** A failed count is asked for again: sooner at first, then every half minute. */
const retryDelays = [2_000, 8_000, 30_000] as const;

/**
 * Refresh only after membership changes, not source navigation or annotation loading. A request
 * that fails is retried, so one dropped response does not leave the counts unknown for good.
 */
export function useAnnotationCounts(
  gateway: ReaderWorkspaceGateway,
  enabled = true,
): ReadonlyMap<SourceId, number> | null {
  const revision = useSyncExternalStore(
    gateway.subscribeAnnotationCounts ?? noSubscription,
    gateway.annotationCountsRevision ?? zeroRevision,
    zeroRevision,
  );
  const [result, setResult] = useState<{
    gateway: ReaderWorkspaceGateway;
    revision: number;
    counts: ReadonlyMap<SourceId, number>;
  } | null>(null);
  const counts = result?.gateway === gateway && result.revision === revision ? result.counts : null;
  const [failures, setFailures] = useState(0);
  useEffect(() => {
    if (!enabled || !gateway.annotationCounts || counts !== null) {
      return undefined;
    }
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    void gateway
      .annotationCounts({ signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) {
          setResult({ gateway, revision, counts: next });
          setFailures(0);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          retry = setTimeout(
            () => setFailures((count) => count + 1),
            retryDelays[Math.min(failures, retryDelays.length - 1)],
          );
        }
      });
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [counts, enabled, failures, gateway, revision]);
  return counts;
}
