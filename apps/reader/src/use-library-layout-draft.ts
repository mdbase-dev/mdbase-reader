import { useMemo } from "react";

import { libraryViewConfiguration } from "./mdbase-library-views.js";
import { useLayoutDraft } from "./use-layout-draft.js";

import type { LibraryViewConfiguration, MdbaseLibraryView } from "./mdbase-library-views.js";

/** The parts of a view the reader arranges by hand: remembered on this device until saved. */
export type LibraryLayout = Pick<
  LibraryViewConfiguration,
  "columns" | "columnWidths" | "sortField" | "sortDirection"
>;

const prefix = "mdbase-reader:library-layout:v1:";

/** Format 2: the built-in view no longer starts with a Published column. */
const draftFormat = 2;
const formerDefaultColumns = ["title", "published", "annotations", "opened", "status"];

export function layoutOf(configuration: LibraryViewConfiguration): LibraryLayout {
  const { columns, columnWidths, sortField, sortDirection } = configuration;
  return { columns, columnWidths, sortField, sortDirection };
}

export function sameLayout(left: LibraryLayout, right: LibraryLayout): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Keeps column, width and sort changes for a view across reloads on this device.
 * Saving the view writes them to its mdbase file; the built-in view keeps them here.
 */
export function useLibraryLayoutDraft(
  collectionKey: string,
  view: MdbaseLibraryView,
): readonly [LibraryLayout, (layout: LibraryLayout) => void] {
  const saved = useMemo(() => layoutOf(view.configuration), [view.configuration]);
  return useLayoutDraft(
    `${prefix}${collectionKey}:${view.key}`,
    view.revision,
    saved,
    (stored, format) => {
      const layout = stored as Partial<LibraryLayout>;
      // Validate through the same parser the view file uses.
      const parsed = layoutOf(
        libraryViewConfiguration({
          options: { ...layout, filter: view.configuration.filter },
        }),
      );
      // A draft that only sorted or resized the built-in view kept the columns it started with;
      // it follows the view to its new ones. Columns the reader arranged are left as they are.
      return format === undefined &&
        view.path === null &&
        JSON.stringify(parsed.columns) === JSON.stringify(formerDefaultColumns)
        ? { ...parsed, columns: saved.columns }
        : parsed;
    },
    draftFormat,
  );
}
