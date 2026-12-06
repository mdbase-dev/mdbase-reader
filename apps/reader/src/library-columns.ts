import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";

import type { SourceSummary } from "@mdbase-reader/core";

/** Columns Reader knows how to present. */
export const builtinLibraryColumns = [
  "title",
  "creator",
  "published",
  "annotations",
  "opened",
  "status",
  "format",
  "tags",
] as const;
export type BuiltinLibraryColumn = (typeof builtinLibraryColumns)[number];

/** Any frontmatter field, named by its dotted path, e.g. `property:course` or `property:csl.volume`. */
export type PropertyLibraryColumn = `property:${string}`;
export type LibraryColumn = BuiltinLibraryColumn | PropertyLibraryColumn;

const propertyPrefix = "property:";
const propertyKeyPattern = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/u;

export function propertyColumn(key: string): PropertyLibraryColumn {
  return `${propertyPrefix}${key}`;
}

export function propertyKey(column: string): string | null {
  return column.startsWith(propertyPrefix) ? column.slice(propertyPrefix.length) : null;
}

// Built-in columns that each show one frontmatter field, so they edit like property columns.
const builtinFieldKeys: Partial<Record<BuiltinLibraryColumn, string>> = {
  title: "title",
  creator: "authors",
  published: "published",
};

/** The frontmatter field a column shows, when it shows exactly one. */
export function columnFieldKey(column: LibraryColumn): string | null {
  return propertyKey(column) ?? builtinFieldKeys[column as BuiltinLibraryColumn] ?? null;
}

export function isPropertyKey(key: string): boolean {
  return propertyKeyPattern.test(key);
}

export function isLibraryColumn(value: unknown): value is LibraryColumn {
  if (typeof value !== "string") {
    return false;
  }
  const key = propertyKey(value);
  return key === null
    ? (builtinLibraryColumns as readonly string[]).includes(value)
    : isPropertyKey(key);
}

const builtinLabels: Record<BuiltinLibraryColumn, MessageDescriptor> = {
  title: msg({ message: "Title", context: "Library table column" }),
  creator: msg({ message: "Creator", context: "Library table column" }),
  published: msg({ message: "Published", context: "Library table column" }),
  status: msg({ message: "Status", context: "Library table column" }),
  format: msg({ message: "Format", context: "Library table column" }),
  tags: msg({ message: "Tags", context: "Library table column" }),
  annotations: msg({ message: "Annotations", context: "Library table column" }),
  opened: msg({ message: "Last opened", context: "Library table column" }),
};

/** Labels written into saved mdbase view files: stable English, never the interface language. */
const storedBuiltinLabels: Record<BuiltinLibraryColumn, string> = {
  title: "Title",
  creator: "Creator",
  published: "Published",
  status: "Status",
  format: "Format",
  tags: "Tags",
  annotations: "Annotations",
  opened: "Last opened",
};

export function columnStoredLabel(column: LibraryColumn): string {
  return propertyKey(column) === null
    ? storedBuiltinLabels[column as BuiltinLibraryColumn]
    : columnLabel(column);
}

/** "reading.started_at" → "Started at"; a view's own label wins when it has one. */
export function columnLabel(
  column: LibraryColumn,
  properties: readonly { readonly key: string; readonly label?: string }[] = [],
): string {
  const key = propertyKey(column);
  if (key === null) {
    return i18n._(builtinLabels[column as BuiltinLibraryColumn]);
  }
  const declared = properties.find((property) => property.key === key)?.label;
  if (declared) {
    return declared;
  }
  const last = key.split(".").at(-1) ?? key;
  const words = last.replace(/[_-]+/gu, " ").trim();
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
}

// The title's width is its least: it takes the table's spare room until the reader resizes it.
const defaultWidths: Record<BuiltinLibraryColumn, number> = {
  title: 320,
  creator: 190,
  published: 104,
  annotations: 112,
  opened: 124,
  status: 148,
  format: 88,
  tags: 190,
};

export const minimumColumnWidth = 64;
export const maximumColumnWidth = 900;

export function defaultColumnWidth(column: LibraryColumn): number {
  return propertyKey(column) === null ? defaultWidths[column as BuiltinLibraryColumn] : 160;
}

/**
 * The least a column is drawn at while it takes the table's spare width. With the default
 * columns the table then fits the narrowest pane that still shows a table rather than the
 * two-line list (720px, reader-shell.css), so no pane width in between scrolls sideways.
 */
export const minimumFillWidth = 240;

/** Room the columns do not account for: the row's padding and the trailing actions cell. */
const tableChromeWidth = 60;

/**
 * The grid template for the header and every row, and the least width the table needs. The
 * column at `fillIndex` takes the spare room; with none, the trailing cell does.
 */
export function libraryGridLayout(
  sizes: readonly number[],
  fillIndex: number,
): { readonly template: string; readonly minWidth: number } {
  const widths = sizes.map((size, index) =>
    index === fillIndex ? Math.min(size, minimumFillWidth) : size,
  );
  const columns = widths.map((width, index) =>
    index === fillIndex ? `minmax(${String(width)}px, 1fr)` : `${String(width)}px`,
  );
  return {
    template: `${columns.join(" ")} ${fillIndex < 0 ? "minmax(44px, 1fr)" : "44px"}`,
    minWidth: widths.reduce((total, width) => total + width, 0) + tableChromeWidth,
  };
}

/** Reads a dotted path from a source's frontmatter, preferring values a saved view selected. */
export function propertyValue(
  source: SourceSummary,
  key: string,
  selected?: Readonly<Record<string, unknown>>,
): unknown {
  if (selected && key in selected) {
    return selected[key];
  }
  if (!key.includes(".")) {
    return source.properties?.[key];
  }
  let current: unknown = source.properties;
  for (const part of key.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Readonly<Record<string, unknown>>)[part];
  }
  return current;
}

/** A short, readable rendering of an arbitrary frontmatter value. */
export function formatPropertyValue(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map(formatPropertyValue).filter(Boolean).join(", ");
  }
  if (typeof value === "boolean") {
    return value
      ? t({ message: "Yes", context: "library columns" })
      : t({ message: "No", context: "library columns" });
  }
  if (typeof value === "number") {
    return value.toLocaleString(i18n.locale);
  }
  if (typeof value === "string") {
    // Wikilinks read as their alias or target, not their brackets.
    const link = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u.exec(value.trim());
    if (link) {
      return (link[2] ?? link[1]?.split("/").at(-1) ?? value).trim();
    }
    return value;
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return typeof value === "bigint" ? value.toString() : "";
}

/** A comparable key: numbers stay numeric, everything else compares as text. */
export function propertySortValue(value: unknown): string | number {
  if (typeof value === "number") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map(propertySortValue)
      .filter((item) => item !== "")
      .join(", ")
      .toLocaleLowerCase();
  }
  // Sorting uses stable values, never translated boolean display labels.
  return typeof value === "boolean"
    ? String(value)
    : formatPropertyValue(value).toLocaleLowerCase();
}

// Contract fields Reader already presents, or that are structural rather than descriptive.
const hiddenPropertyKeys = new Set([
  "id",
  "title",
  "type",
  "authors",
  "tags",
  "documents",
  "csl",
  "reading",
  "published",
]);

/**
 * Fields worth offering as columns: those a view declares, then the top-level fields present in
 * the library, most common first.
 */
export function discoverPropertyKeys(
  sources: readonly SourceSummary[],
  declared: readonly { readonly key: string }[] = [],
  sampleSize = 500,
): readonly string[] {
  const counts = new Map<string, number>();
  for (const source of sources.slice(0, sampleSize)) {
    for (const [key, value] of Object.entries(source.properties ?? {})) {
      if (!hiddenPropertyKeys.has(key) && isPropertyKey(key) && value !== null && value !== "") {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  const discovered = [...counts]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([key]) => key);
  const keys = [...declared.map(({ key }) => key).filter(isPropertyKey), ...discovered];
  return [...new Set(keys)];
}
