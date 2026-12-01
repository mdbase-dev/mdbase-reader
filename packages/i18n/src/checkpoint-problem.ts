import { t } from "@lingui/core/macro";

/** Explain why saving stopped and include the failure reported by the checkpoint store. */
export function checkpointProblemMessage(
  problem: { readonly message: string } | null | undefined,
): string | null {
  if (!problem) {
    return null;
  }
  const detail = problem.message;
  return t`Saving is paused because Reader could not keep a local copy. Keep this editor open and retry. ${detail}`;
}
