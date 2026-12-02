// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";

import { ReaderHeader } from "./ReaderHeader.js";
import { useSdkConnectionState } from "./sdk-connection-state.js";
import { createRoot } from "./testing/i18n.js";

import type { Mdbase } from "@mdbase-reader/connect/native";
import type { JSX } from "react";

it("follows SDK connectivity changes without waiting for a record write", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let snapshot = { sync: { state: "saved", connection: "online", attention: [] } };
  let changed: () => void = () => undefined;
  const mdbase = {
    subscribe: (listener: () => undefined) => {
      changed = listener;
      return () => undefined;
    },
    getSnapshot: () => snapshot,
  } as unknown as Mdbase;
  function Status(): JSX.Element {
    return (
      <ReaderHeader
        collectionName="Reading"
        connectionState={useSdkConnectionState(mdbase, "connected")}
        theme="light"
        onChangeTheme={vi.fn()}
        onOpenCommands={vi.fn()}
        onToggleLibrary={vi.fn()}
        onToggleInspector={vi.fn()}
        libraryOpen
        inspectorOpen={false}
        inspectorAvailable
      />
    );
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<Status />));
    expect(host.querySelector(".connection-state")?.textContent).toBe("Connected");
    snapshot = { sync: { state: "saved_on_device", connection: "offline", attention: [] } };
    act(() => {
      changed();
    });
    expect(host.querySelector(".connection-state")?.textContent).toBe("Offline");
    snapshot = { sync: { state: "reconnecting", connection: "reconnecting", attention: [] } };
    act(changed);
    expect(host.querySelector(".connection-state")?.textContent).toBe("Reconnecting");
    snapshot = { sync: { state: "saved", connection: "online", attention: [] } };
    act(() => {
      changed();
    });
    expect(host.querySelector(".connection-state")?.textContent).toBe("Connected");
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
