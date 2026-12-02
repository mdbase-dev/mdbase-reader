import { t } from "@lingui/core/macro";
import { ConnectRepositoryError } from "@mdbase-reader/connect";
import { describeError, isMdbaseError } from "@mdbase-reader/connect/native";
import { DomainError } from "@mdbase-reader/core";

/** Whether a failed addition may already have reached the collection. */
export interface SourceAdditionProblem {
  readonly message: string;
  readonly writeUnconfirmed: boolean;
}

export function sourceAdditionProblem(
  reason: unknown,
  fallback: string,
  writeStarted: boolean,
): SourceAdditionProblem {
  const rejectedBeforeWrite =
    reason instanceof DomainError &&
    (reason.code === "invalid-source-import" ||
      reason.code === "unsupported-source-file" ||
      reason.code === "duplicate-source-import");
  return {
    message: readerErrorMessage(reason, fallback),
    writeUnconfirmed: writeStarted && !rejectedBeforeWrite,
  };
}

export function readerErrorMessage(reason: unknown, fallback: string): string {
  const code = isMdbaseError(reason)
    ? reason.reason
    : reason instanceof ConnectRepositoryError
      ? reason.code
      : undefined;
  if (code === "query_incomplete") {
    return t`This list may be incomplete. Reader could not verify all results. Try again after the collection finishes syncing.`;
  }
  if (code === "query_budget_exceeded") {
    return t`This annotation query is too large. Try again. If it still fails, contact support.`;
  }
  const message = isMdbaseError(reason)
    ? describeError(reason)?.message
    : reason instanceof Error
      ? reason.message
      : typeof reason === "string"
        ? reason
        : undefined;
  if (!message?.trim() || /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/u.test(message.trim())) {
    return fallback;
  }
  return message;
}
