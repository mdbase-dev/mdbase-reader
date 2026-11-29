import { t } from "@lingui/core/macro";
import { readingStatuses, type ReadingStatus, type SourceSummary } from "@mdbase-reader/core";

import {
  columnLabel,
  columnStoredLabel,
  isLibraryColumn,
  isPropertyKey,
  maximumColumnWidth,
  minimumColumnWidth,
  propertyKey,
  propertySortValue,
  propertyValue,
  type LibraryColumn,
  type PropertyLibraryColumn,
} from "./library-columns.js";
import {
  conditionToCel,
  parseConditions,
  prepareFieldCondition,
  type FieldCondition,
  type FieldShape,
} from "./library-conditions.js";

import type { JsonObject } from "@mdbase-reader/connect";

export { columnLabel };
export type { LibraryColumn };

export type LibrarySortField =
  "title" | "creator" | "published" | "status" | "saved" | "opened" | PropertyLibraryColumn;
export type LibrarySortDirection = "asc" | "desc";

export interface LibraryViewFilter {
  readonly query: string;
  readonly status: "all" | ReadingStatus;
  readonly format: "all" | "pdf" | "epub" | "web" | "note";
  readonly tag: string;
  /** Conditions on any frontmatter field, all of which must hold. */
  readonly conditions: readonly FieldCondition[];
}

export interface LibraryViewConfiguration {
  readonly columns: readonly LibraryColumn[];
  /** Pixel widths by column, for columns the reader has resized. */
  readonly columnWidths: Readonly<Record<string, number>>;
  readonly sortField: LibrarySortField;
  readonly sortDirection: LibrarySortDirection;
  readonly filter: LibraryViewFilter;
}

export interface MdbaseLibraryView {
  readonly key: string;
  readonly path: string | null;
  readonly revision: string | null;
  readonly viewId: string;
  readonly name: string;
  readonly writable: boolean;
  readonly owned: boolean;
  readonly properties: readonly { readonly key: string; readonly label?: string }[];
  readonly configuration: LibraryViewConfiguration;
}

export interface ExecutedLibraryView {
  readonly sources: readonly SourceSummary[];
  readonly valuesByPath: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  readonly totalCount: number;
}

export interface LibraryViewSaveRequest {
  readonly name: string;
  readonly configuration: LibraryViewConfiguration;
  /** Whether each condition's field holds lists, which decides its CEL; default scalar. */
  readonly fieldShapes?: Readonly<Record<string, FieldShape>>;
  readonly existing?: MdbaseLibraryView;
}

export const defaultLibraryViewConfiguration: LibraryViewConfiguration = {
  columns: ["title", "published", "annotations", "opened", "status"],
  columnWidths: {},
  sortField: "title",
  sortDirection: "asc",
  filter: { query: "", status: "all", format: "all", tag: "", conditions: [] },
};

export const defaultLibraryView: MdbaseLibraryView = {
  key: "all-sources",
  path: null,
  revision: null,
  viewId: "all-sources",
  get name(): string {
    return t`All sources`;
  },
  writable: false,
  owned: false,
  properties: [],
  configuration: defaultLibraryViewConfiguration,
};

export function libraryViewKey(path: string, viewId: string): string {
  return `${path}::${viewId}`;
}

export function parseLibraryViewKey(
  key: string,
): { readonly path: string; readonly viewId: string } | null {
  const separator = key.lastIndexOf("::");
  return separator > 0 ? { path: key.slice(0, separator), viewId: key.slice(separator + 2) } : null;
}

/**
 * Whether a view is one of Reader's own views of sources. Views are shared across apps, so
 * only presentations Reader marked count. Earlier versions also saved views of annotations
 * under the same mark; those name another kind and are left alone.
 */
export function isReaderSourcesView(presentation: unknown): boolean {
  const options = objectValue(objectValue(presentation)["options"]);
  const kind = options["readerViewKind"];
  return (
    options["readerViewVersion"] === 1 && kind !== "annotations" && kind !== "source-annotations"
  );
}

export function libraryViewConfiguration(presentation: unknown): LibraryViewConfiguration {
  const options = objectValue(objectValue(presentation)["options"]);
  const columns = Array.isArray(options["columns"])
    ? options["columns"].filter(isLibraryColumn)
    : defaultLibraryViewConfiguration.columns;
  const sortField = isSortField(options["sortField"])
    ? options["sortField"]
    : defaultLibraryViewConfiguration.sortField;
  const sortDirection = options["sortDirection"] === "asc" ? "asc" : "desc";
  return {
    columns: columns.length > 0 ? columns : defaultLibraryViewConfiguration.columns,
    columnWidths: parseColumnWidths(options["columnWidths"]),
    sortField,
    sortDirection,
    filter: parseLibraryViewFilter(options["filter"]),
  };
}

export function parseLibraryViewFilter(value: unknown): LibraryViewFilter {
  const filter = objectValue(value);
  return {
    query: typeof filter["query"] === "string" ? filter["query"] : "",
    status: isStatus(filter["status"]) ? filter["status"] : "all",
    format: isFormat(filter["format"]) ? filter["format"] : "all",
    tag: typeof filter["tag"] === "string" ? filter["tag"] : "",
    conditions: parseConditions(filter["conditions"]),
  };
}

export function buildLibraryView(request: LibraryViewSaveRequest): JsonObject {
  const identifier = viewIdentifier(request.name);
  const configuration = request.configuration;
  const where = durableWhere(configuration.filter, request.fieldShapes ?? {});
  return {
    type: "view",
    id: `reader.library.${identifier}`,
    version: 1,
    name: request.name.trim(),
    description: "A saved mdbase Reader library view.",
    query: { types: ["reader-source"] },
    properties: Object.fromEntries(
      storedColumns(configuration.columns).map((column) => [
        columnSelection(column),
        { label: columnStoredLabel(column) },
      ]),
    ),
    views: [
      {
        id: identifier,
        name: request.name.trim(),
        ...(where ? { where } : {}),
        select: storedColumns(configuration.columns).map(columnSelection),
        order_by: [orderBy(configuration.sortField, configuration.sortDirection)],
        presentation: {
          type: "table",
          mappings: {
            title: "title",
            creator: "authors",
            published: "published",
            status: "reading.status",
            tags: "tags",
          },
          options: {
            readerViewVersion: 1,
            columns: [...configuration.columns],
            columnWidths: { ...configuration.columnWidths },
            sortField: configuration.sortField,
            sortDirection: configuration.sortDirection,
            // Search is retained as presentation state because canonical view
            // queries are deliberately case-sensitive and Reader search spans
            // normalized source, note, annotation, and document indexes.
            filter: {
              ...configuration.filter,
              conditions: configuration.filter.conditions.map((condition) => ({ ...condition })),
            },
          },
        },
      },
    ],
  };
}

// A warmed title order can serve subsequent filters over the same immutable snapshot.
const titleOrders = new WeakMap<
  readonly SourceSummary[],
  Partial<Record<LibrarySortDirection, readonly SourceSummary[]>>
>();

export function applyLibraryViewConfiguration(
  sources: readonly SourceSummary[],
  configuration: LibraryViewConfiguration,
  contextSources: readonly SourceSummary[] = sources,
): readonly SourceSummary[] {
  let parentTitles: Map<SourceSummary["id"], string> | undefined;
  function parentTitle(id: SourceSummary["id"]): string | undefined {
    parentTitles ??= new Map(contextSources.map((source) => [source.id, source.title]));
    return parentTitles.get(id);
  }
  const query = configuration.filter.query.trim().toLocaleLowerCase();
  const tag = configuration.filter.tag.trim().toLocaleLowerCase();
  const { sortField, sortDirection, filter } = configuration;
  const direction = sortDirection === "asc" ? 1 : -1;
  // Empty filters are the common library-open path. Sorting owns its input.
  const unfiltered = hasNoFilters(filter, query, tag);
  // Metadata queries often discard most rows. Walk their original snapshot order.
  let orders = sortField === "title" && !query ? titleOrders.get(sources) : undefined;
  const ordered = orders?.[sortDirection];
  if (unfiltered && ordered) {
    return ordered;
  }
  const conditions = filter.conditions.map(prepareFieldCondition);
  const matchingTags = new Map<string, boolean>();
  function matchesTag(candidate: string): boolean {
    const known = matchingTags.get(candidate);
    if (known !== undefined) {
      return known;
    }
    const matches = candidate.toLocaleLowerCase() === tag;
    matchingTags.set(candidate, matches);
    return matches;
  }
  const filtered = unfiltered
    ? [...sources]
    : (ordered ?? sources).filter((source) => {
        if (
          configuration.filter.status !== "all" &&
          (source.readingStatus ?? "inbox") !== configuration.filter.status
        ) {
          return false;
        }
        if (
          configuration.filter.format !== "all" &&
          sourceFormat(source) !== configuration.filter.format
        ) {
          return false;
        }
        if (tag && !source.tags.some(matchesTag)) {
          return false;
        }
        if (!conditions.every((matches) => matches(source))) {
          return false;
        }
        return !query || metadataSearchText(source, parentTitle).includes(query);
      });
  if (sortField === "title") {
    if (!ordered) {
      filtered.sort((a, b) => direction * a.title.localeCompare(b.title));
    }
    if (unfiltered) {
      if (!orders) {
        orders = {};
        titleOrders.set(sources, orders);
      }
      orders[sortDirection] = filtered;
    }
    return filtered;
  }
  const key = propertyKey(sortField);
  if (key !== null) {
    // Dotted paths and formatted property values are independent of the comparison pair.
    return filtered
      .map((source) => ({ source, value: propertySortValue(propertyValue(source, key)) }))
      .sort((left, right) => direction * compareSortValues(left.value, right.value))
      .map(({ source }) => source);
  }
  return filtered.sort(
    (left, right) =>
      direction * compareSortValues(sortValue(left, sortField), sortValue(right, sortField)),
  );
}

function hasNoFilters(filter: LibraryViewFilter, query: string, tag: string): boolean {
  return (
    !query &&
    !tag &&
    filter.status === "all" &&
    filter.format === "all" &&
    filter.conditions.length === 0
  );
}

// Summaries are replaced when edited. Chapter text also depends on the current parent, so
// its search text is derived from the current library snapshot.
const searchTextBySource = new WeakMap<SourceSummary, string>();

function metadataSearchText(
  source: SourceSummary,
  parentTitle: (id: SourceSummary["id"]) => string | undefined,
): string {
  const cached = searchTextBySource.get(source);
  if (cached !== undefined) {
    return cached;
  }
  const text = [
    source.title,
    ...source.creators,
    ...source.tags,
    source.partOf ? parentTitle(source.partOf) : undefined,
  ]
    .join(" ")
    .toLocaleLowerCase();
  if (!source.partOf) {
    searchTextBySource.set(source, text);
  }
  return text;
}

/** A source's format; `note` means no file is attached, `file` an unrecognised one. */
export function sourceFormat(
  source: SourceSummary,
): Exclude<LibraryViewFilter["format"], "all"> | "file" {
  const media = source.documents[0]?.mediaType ?? "";
  if (media.includes("pdf")) {
    return "pdf";
  }
  if (media.includes("epub")) {
    return "epub";
  }
  if (media.includes("html")) {
    return "web";
  }
  return source.documents.length > 0 ? "file" : "note";
}

function durableWhere(
  filter: LibraryViewFilter,
  shapes: Readonly<Record<string, FieldShape>>,
): string | null {
  const terms: string[] = [];
  if (filter.status !== "all") {
    terms.push(`record.?reading.?status.orValue("inbox") == ${JSON.stringify(filter.status)}`);
  }
  if (filter.format !== "all") {
    const mediaToken = filter.format === "web" ? "html" : filter.format;
    terms.push(
      filter.format === "note"
        ? "record.?documents.orValue([]).size() == 0"
        : `record.?documents.orValue([]).exists(document, document.?media_type.orValue("").contains(${JSON.stringify(mediaToken)}))`,
    );
  }
  if (filter.tag.trim()) {
    terms.push(`record.?tags.orValue([]).contains(${JSON.stringify(filter.tag.trim())})`);
  }
  for (const condition of filter.conditions) {
    const clause = conditionToCel(condition, shapes[condition.key] ?? "scalar");
    if (clause) {
      terms.push(clause);
    }
  }
  return terms.length > 0 ? terms.join(" && ") : null;
}

function orderBy(
  field: LibrarySortField,
  direction: LibrarySortDirection,
): { field: string; direction: LibrarySortDirection } {
  const key = propertyKey(field);
  if (key !== null) {
    return { field: key, direction };
  }
  const fields: Record<Exclude<LibrarySortField, PropertyLibraryColumn>, string> = {
    title: "title",
    creator: "authors",
    published: "published",
    status: "reading.status",
    saved: "saved_at",
    opened: "reading.last_opened_at",
  };
  return { field: fields[field as Exclude<LibrarySortField, PropertyLibraryColumn>], direction };
}

/** Annotation counts are derived from annotation records, not stored on the source. */
function storedColumns(columns: readonly LibraryColumn[]): readonly LibraryColumn[] {
  return columns.filter((column) => column !== "annotations");
}

function columnSelection(column: LibraryColumn): string {
  switch (column) {
    case "creator":
      return "authors";
    case "status":
      return "reading.status";
    case "format":
      return "kind";
    case "opened":
      return "reading.last_opened_at";
    default:
      return propertyKey(column) ?? column;
  }
}

function sortValue(source: SourceSummary, field: LibrarySortField): string | number {
  switch (field) {
    case "creator":
      return source.creators[0] ?? "";
    case "published":
      return Number(source.published ?? 0);
    case "status":
      return source.readingStatus ?? "inbox";
    case "saved":
      return source.id;
    case "opened":
      return source.reading?.lastOpenedAt ?? "";
    default:
      return "";
  }
}

function compareSortValues(a: string | number, b: string | number): number {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b));
}

function viewIdentifier(name: string): string {
  const value = name
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 72);
  return /^[a-z]/u.test(value) ? value : `view-${value || "library"}`;
}

function objectValue(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function isSortField(value: unknown): value is LibrarySortField {
  const key = propertyKey(String(value));
  return key !== null
    ? isPropertyKey(key)
    : ["title", "creator", "published", "status", "saved", "opened"].includes(String(value));
}

function parseColumnWidths(value: unknown): Readonly<Record<string, number>> {
  return Object.fromEntries(
    Object.entries(objectValue(value)).flatMap(([column, width]) =>
      isLibraryColumn(column) && typeof width === "number" && Number.isFinite(width)
        ? [[column, Math.round(Math.min(maximumColumnWidth, Math.max(minimumColumnWidth, width)))]]
        : [],
    ),
  );
}

function isStatus(value: unknown): value is LibraryViewFilter["status"] {
  return value === "all" || (readingStatuses as readonly unknown[]).includes(value);
}

function isFormat(value: unknown): value is LibraryViewFilter["format"] {
  return ["all", "pdf", "epub", "web", "note"].includes(String(value));
}
