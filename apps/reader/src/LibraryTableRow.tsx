import { t, t as translate } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { isEditableSourceField } from "@mdbase-reader/core";
import { memo, useEffect, useRef } from "react";

import { MoreIcon } from "./icons.js";
import { columnFieldKey, type LibraryColumn } from "./library-columns.js";
import { StatusPicker, TableValue } from "./LibraryCells.js";
import { LibraryFieldCellEditor } from "./LibraryFieldCell.js";
import { LibraryPartDisclosure } from "./LibraryPartDisclosure.js";
import { columnClass } from "./LibraryTableHeader.js";
import { hasModifier, itemClick, type LongPress } from "./use-long-press.js";

import type { LibraryTableProps } from "./LibraryTable.js";
import type { SourceSummary } from "@mdbase-reader/core";
import type { JSX, MouseEvent } from "react";

/** Longer than a double-click, so a click meant to open never starts an edit. */
const EDIT_CLICK_DELAY_MS = 500;

// Column editing and the part disclosure share one virtual row without wrapping grid cells.
export const LibraryTableRow = memo(function LibraryTableRow({
  source,
  index,
  top,
  height,
  gridTemplateColumns,
  tabbable,
  layout,
  selection,
  annotationCounts,
  valuesByPath,
  onSelect,
  press,
  onLongPress,
  onMenu,
  onOpen,
  onChangeStatus,
  onEditField,
  editing,
  onEditCell,
  onEditDone,
  partRowFor,
  nestedParts = false,
  onTogglePart,
}: LibraryTableProps & {
  readonly source: SourceSummary;
  readonly index: number;
  readonly top: number;
  /** The slot the table gives each row, so the row's box and its spacing cannot disagree. */
  readonly height: number;
  readonly gridTemplateColumns: string;
  readonly tabbable: boolean;
  readonly onSelect: (index: number, event: MouseEvent<HTMLElement>) => void;
  readonly press: LongPress;
  readonly onLongPress: (index: number) => void;
  /** Opens this source's actions at a point, as a right-click does. */
  readonly onMenu: (index: number, x: number, y: number) => void;
  readonly editing: LibraryColumn | null;
  readonly onEditCell: (source: SourceSummary, column: LibraryColumn) => void;
  readonly onEditDone: (index: number) => void;
}): JSX.Element {
  useLocale();
  const part = partRowFor?.(source.id);
  const context = part?.diagnostic ?? part?.context;
  const annotations = annotationCounts?.get(source.id);
  const selected = selection.ids.has(source.id);
  const pressHandlers = press.bind(() => onLongPress(index));
  const editable = (column: LibraryColumn): boolean =>
    onEditField !== undefined && isEditableColumn(column);
  const onlySelected = selected && selection.ids.size === 1;
  const pendingEdit = usePendingEdit(onlySelected);
  return (
    // Rows take keyboard input through the grid's roving focus; see handleGridKey.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      className={`library-table-row${selected ? " is-selected" : ""}`}
      role="row"
      aria-rowindex={index + 2}
      aria-level={part ? part.depth + 1 : undefined}
      aria-expanded={part?.expandable ? part.expanded : undefined}
      aria-selected={selected}
      data-row-index={index}
      tabIndex={tabbable ? 0 : -1}
      style={{ gridTemplateColumns, height, transform: `translateY(${String(top)}px)` }}
      {...pressHandlers}
      onContextMenu={(event) => {
        pressHandlers.onContextMenu(event);
        // A touch long-press selects instead; everything else gets this source's actions.
        if (!event.defaultPrevented) {
          event.preventDefault();
          onMenu(index, event.clientX, event.clientY);
        }
      }}
      onClick={(event) => {
        pendingEdit.cancel();
        const action = itemClick(press, event, selection.touch === true);
        if (action === "open") {
          onOpen(source.id);
        } else if (action === "select") {
          onSelect(index, event);
        }
      }}
      onDoubleClick={() => {
        pendingEdit.cancel();
        // A tap has already opened the source; while selecting by touch, a second tap toggles.
        if (!selection.touch && !press.touched()) {
          onOpen(source.id);
        }
      }}
    >
      {layout.columns.map((column: LibraryColumn, columnIndex) => (
        // Keyboard users edit with F2 on the focused row (handled by the grid).
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events
        <span
          key={column}
          role="gridcell"
          tabIndex={-1}
          aria-colindex={columnIndex + 1}
          className={`is-${columnClass(column)}${editable(column) ? " is-editable" : ""}`}
          // Titles step in for a disclosure only where some book in the view has parts.
          style={
            column === "title" && part && nestedParts
              ? { paddingInlineStart: 12 + part.depth * 20 }
              : undefined
          }
          title={editable(column) ? t({ message: "Click to edit · F2" }) : undefined}
          onClick={(event) => {
            // Like a spreadsheet: the first click selects the row, a click on its field edits it.
            // A finger's tap opens the source instead; renaming is in the row's menu.
            // The edit waits out the double-click window, so a double-click still opens.
            if (
              editable(column) &&
              onlySelected &&
              event.detail === 1 &&
              !event.shiftKey &&
              !hasModifier(event) &&
              !press.touched()
            ) {
              event.stopPropagation();
              pendingEdit.start(() => onEditCell(source, column));
            } else if (event.detail > 1) {
              pendingEdit.cancel();
            }
          }}
        >
          {column === "title" ? (
            <LibraryPartDisclosure
              source={source}
              row={nestedParts ? part : undefined}
              onToggle={() => onTogglePart?.(source.id)}
            />
          ) : null}
          {editing === column && onEditField ? (
            <LibraryFieldCellEditor
              source={source}
              fieldKey={columnFieldKey(column) ?? column}
              onSave={(text) => onEditField(source, columnFieldKey(column) ?? column, text)}
              onDone={() => onEditDone(index)}
            />
          ) : column === "title" ? (
            <a
              className="library-source-link"
              href={`#source=${encodeURIComponent(source.id)}`}
              tabIndex={-1}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                pendingEdit.cancel();
                if (itemClick(press, event, selection.touch === true) === "ignore") {
                  return;
                }
                if (selection.touch === true || hasModifier(event)) {
                  onSelect(index, event);
                } else {
                  onOpen(source.id);
                }
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <TableValue
                source={source}
                column={column}
                annotations={annotations}
                context={context}
              />
            </a>
          ) : column === "status" && onChangeStatus ? (
            <StatusPicker source={source} onChange={onChangeStatus} />
          ) : (
            <TableValue
              source={source}
              column={column}
              annotations={annotations}
              selected={valuesByPath.get(source.path)}
              context={context}
            />
          )}
        </span>
      ))}
      <span role="gridcell" aria-colindex={layout.columns.length + 1} className="is-actions">
        {/* Shown on hover, focus and selection; the grid's Shift+F10 and the context menu
            open the same menu, so the button stays out of the tab order like other cells. */}
        <button
          type="button"
          className="icon-button library-row-more"
          tabIndex={-1}
          aria-label={translate`More actions for ${source.title}`}
          title={translate({ message: "More actions" })}
          aria-haspopup="menu"
          onClick={(event) => {
            event.stopPropagation();
            const box = event.currentTarget.getBoundingClientRect();
            onMenu(index, box.left, box.bottom);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <MoreIcon />
        </button>
      </span>
    </div>
  );
});

/**
 * Starts a click's edit once the double-click window has passed, and drops it when the click
 * turns out to be part of a double-click or the row stops being the only one selected.
 */
function usePendingEdit(onlySelected: boolean): {
  readonly start: (edit: () => void) => void;
  readonly cancel: () => void;
} {
  const timer = useRef<number | undefined>(undefined);
  const cancel = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (!onlySelected) {
      cancel();
    }
  }, [onlySelected]);
  return {
    cancel,
    start: (edit) => {
      cancel();
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        edit();
      }, EDIT_CLICK_DELAY_MS);
    },
  };
}

/** Frontmatter fields can be edited in place; Reader's own columns have their own controls. */
export function isEditableColumn(column: LibraryColumn): boolean {
  const key = columnFieldKey(column);
  return key !== null && isEditableSourceField(key);
}
