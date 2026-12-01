import { describe, expect, it } from "vitest";

import { sdkConnectionState } from "./sdk-connection-state.js";

import type { Mdbase } from "@mdbase-reader/connect/native";

type Snapshot = ReturnType<Mdbase["getSnapshot"]>;
describe("SDK connection state", () => {
  it.each([
    [{ state: "attention" }, "attention"],
    [{ state: "saved_on_device", connection: "local" }, "saved_on_device"],
    [{ state: "saved_on_device", connection: "offline" }, "offline"],
    [{ state: "reconnecting", connection: "reconnecting" }, "reconnecting"],
    [{ state: "saving", pendingFor: "long", connection: "offline" }, "sync_delayed"],
    [
      { state: "saved", writes: { rejected: [{ problem: { code: "outcome_unknown" } }] } },
      "outcome_unknown",
    ],
    [{ state: "saving" }, "syncing"],
    [{ state: "catching_up" }, "syncing"],
    [{ state: "saved" }, "connected"],
  ] as const)("presents SDK sync %j as %s", (sync, expected) => {
    const snapshot = { sync: { attention: [], ...sync } } as unknown as Snapshot;
    expect(sdkConnectionState(snapshot, "connected")).toBe(expected);
  });
  it("uses the workspace state until the SDK has a snapshot", () => {
    expect(sdkConnectionState(null, "connected")).toBe("connected");
    expect(sdkConnectionState(null, "offline")).toBe("offline");
  });
});
