import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { panelWorkspaceActions } from "./panel-workspace-actions.js";
import { ReaderPanelWorkspace } from "./panel-workspace.js";
import {
  activeTab,
  focusedPane,
  sourceIdsInWorkspace,
  workspaceTabSourceId,
} from "./source-workspace-layout.js";

import type { SourceWorkspaceActions } from "./source-workspace-controller.js";
import type {
  SourceWorkspaceLayout,
  SourceWorkspacePane,
  WorkspaceTab,
} from "./source-workspace-layout.js";
import type { SourceId } from "@mdbase-reader/core";

export interface SourceWorkspaceOptions {
  readonly selectedSourceId: SourceId | null;
  readonly sourceIds: readonly SourceId[];
  readonly collectionKey: string;
  readonly sourceIndexComplete?: boolean;
  readonly selectSource: (sourceId: SourceId | null) => void;
  readonly confirmDiscard?: (tab: WorkspaceTab) => boolean | Promise<boolean>;
}
export interface SourceWorkspaceController extends SourceWorkspaceActions {
  readonly dock: ReaderPanelWorkspace;
  readonly layout: SourceWorkspaceLayout;
  readonly activePane: SourceWorkspacePane;
  readonly activeTab: WorkspaceTab | null;
  readonly activeSourceId: SourceId | null;
  readonly openSourceIds: readonly SourceId[];
}
export function useSourceWorkspace(options: SourceWorkspaceOptions): SourceWorkspaceController {
  const [dock] = useState(
    () =>
      new ReaderPanelWorkspace(
        options.collectionKey,
        browserStorage(),
        new Set(options.sourceIds),
        options.sourceIndexComplete ?? true,
        browserStorage("window"),
      ),
  );
  const { confirmDiscard, selectSource } = options;
  useEffect(() => {
    dock.setCloseGuard(confirmDiscard ?? (() => false));
  }, [dock, confirmDiscard]);
  const layout = useSyncExternalStore(dock.subscribe, dock.getSnapshot, dock.getSnapshot);
  const pane = focusedPane(layout);
  const tab = activeTab(pane);
  const sourceId = workspaceTabSourceId(tab);
  useEffect(() => {
    if (sourceId) {
      selectSource(sourceId);
    }
  }, [sourceId, selectSource]);
  const actions = useMemo(() => panelWorkspaceActions(dock), [dock]);
  const openSourceIds = useMemo(() => sourceIdsInWorkspace(layout), [layout]);
  return {
    dock,
    layout,
    activePane: pane,
    activeTab: tab,
    activeSourceId: sourceId,
    openSourceIds,
    ...actions,
  };
}
/** What every window of this browser shares, or what only this one keeps. */
function browserStorage(scope: "shared" | "window" = "shared"): Storage | null {
  try {
    return scope === "shared" ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
}
