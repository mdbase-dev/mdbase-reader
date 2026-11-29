import { useMemo } from "react";

import { columnLabel, defaultColumnWidth } from "./library-columns.js";
import { useTableColumns, type ColumnsTable } from "./use-table-columns.js";

import type { LibraryLayout } from "./use-library-layout-draft.js";

export { clampWidth } from "./use-table-columns.js";

/** The library table's columns, sized by TanStack Table and remembered in the view's layout. */
export function useLibraryColumns({
  layout,
  onLayoutChange,
  properties,
}: {
  readonly layout: LibraryLayout;
  readonly onLayoutChange: (layout: LibraryLayout) => void;
  readonly properties: readonly { readonly key: string; readonly label?: string }[];
}): ColumnsTable {
  const columns = useMemo(
    () =>
      layout.columns.map((column) => ({
        id: column,
        header: columnLabel(column, properties),
        size: defaultColumnWidth(column),
      })),
    [layout.columns, properties],
  );
  return useTableColumns({
    columns,
    columnWidths: layout.columnWidths,
    onWidthsChange: (columnWidths) => onLayoutChange({ ...layout, columnWidths }),
  });
}
