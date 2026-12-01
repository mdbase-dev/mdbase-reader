import type { RecordSessionSnapshot } from "@mdbase-reader/connect";

export type RecordEditStatus =
  "saved" | "saved_on_device" | "saving" | "unsaved" | "outcome_unknown" | "error";

export function isEditStored(status: RecordEditStatus | "loading"): boolean {
  return status === "saved" || status === "saved_on_device";
}

/** Reader's editor notice groups the SDK's native states without owning settlement. */
export function recordEditStatus({ state, problem }: RecordSessionSnapshot): RecordEditStatus {
  if (problem?.code === "outcome_unknown") {
    return "outcome_unknown";
  }
  switch (state) {
    case "saved":
    case "saved_on_device":
    case "saving":
      return state;
    case "unsaved":
    case "conflict":
      return "unsaved";
    default:
      return "error";
  }
}
