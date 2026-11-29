import { t } from "@lingui/core/macro";

import { formatPropertyValue, isPropertyKey, propertyValue } from "./library-columns.js";

import type { SourceSummary } from "@mdbase-reader/core";

/** A filter on any frontmatter field, e.g. `course is "Philosophy of attention"`. */
export interface FieldCondition {
  /** Dotted frontmatter path, e.g. `course` or `reading.status`. */
  readonly key: string;
  readonly operator: ConditionOperator;
  readonly value: string;
}

export const conditionOperators = [
  "is",
  "is-not",
  "contains",
  "less-than",
  "at-most",
  "greater-than",
  "at-least",
  "empty",
  "not-empty",
] as const;
export type ConditionOperator = (typeof conditionOperators)[number];

// Lazy getters keep the existing select API responsive to language activation.
export const operatorLabels: Record<ConditionOperator, string> = {
  get is() {
    return t({ message: "is", context: "Field filter comparison operator" });
  },
  get "is-not"() {
    return t({ message: "is not", context: "Field filter comparison operator" });
  },
  get contains() {
    return t({ message: "contains", context: "Field filter comparison operator" });
  },
  get "less-than"() {
    return t({ message: "is less than", context: "Field filter comparison operator" });
  },
  get "at-most"() {
    return t({ message: "is at most", context: "Field filter comparison operator" });
  },
  get "greater-than"() {
    return t({ message: "is greater than", context: "Field filter comparison operator" });
  },
  get "at-least"() {
    return t({ message: "is at least", context: "Field filter comparison operator" });
  },
  get empty() {
    return t({ message: "is empty", context: "Field filter comparison operator" });
  },
  get "not-empty"() {
    return t({ message: "is not empty", context: "Field filter comparison operator" });
  },
};

export function operatorNeedsValue(operator: ConditionOperator): boolean {
  return operator !== "empty" && operator !== "not-empty";
}

/** Whether a condition is complete enough to apply; half-written ones are ignored. */
export function isActiveCondition(condition: FieldCondition): boolean {
  return (
    isPropertyKey(condition.key) &&
    (!operatorNeedsValue(condition.operator) || condition.value.trim() !== "")
  );
}

export function parseConditions(value: unknown): readonly FieldCondition[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) {
      return [];
    }
    const { key, operator, value: text } = entry as Record<string, unknown>;
    return typeof key === "string" &&
      isPropertyKey(key) &&
      (conditionOperators as readonly unknown[]).includes(operator)
      ? [
          {
            key,
            operator: operator as ConditionOperator,
            value: typeof text === "string" ? text : "",
          },
        ]
      : [];
  });
}

/** Evaluates a condition against a source, matching both raw values and their readable form. */
export function matchesCondition(
  source: SourceSummary,
  condition: FieldCondition,
  selected?: Readonly<Record<string, unknown>>,
): boolean {
  return prepareFieldCondition(condition)(source, selected);
}

type FieldConditionMatcher = (
  source: SourceSummary,
  selected?: Readonly<Record<string, unknown>>,
) => boolean;

/** Prepare the condition once, then read the current field values for each row. */
export function prepareFieldCondition(condition: FieldCondition): FieldConditionMatcher {
  if (!isActiveCondition(condition)) {
    return () => true;
  }
  const { key, operator, value } = condition;
  const matchesItem = prepareItemMatcher(operator, value.trim());
  const matchesListItem =
    operator === "is" || operator === "is-not" || operator === "contains"
      ? rememberListTextMatches(matchesItem)
      : matchesItem;
  const negate = operator === "empty" || operator === "is-not";
  return (source, selected) => {
    const raw = propertyValue(source, key, selected);
    const found = Array.isArray(raw) ? raw.some(matchesListItem) : matchesItem(raw);
    return found !== negate;
  };
}

function prepareItemMatcher(
  operator: ConditionOperator,
  value: string,
): (item: unknown) => boolean {
  if (!operatorNeedsValue(operator)) {
    return (item) => item !== undefined && item !== null && item !== "";
  }
  switch (operator) {
    case "is":
    case "is-not":
    case "contains": {
      const wanted = value.toLocaleLowerCase();
      const matches =
        operator === "contains"
          ? (text: string): boolean => text.includes(wanted)
          : (text: string): boolean => text === wanted;
      return (item) => {
        if (typeof item === "string") {
          // String formatting only changes wiki links, which can also match by alias or target.
          return (
            matches(item.toLocaleLowerCase()) ||
            (item.includes("[[") && matches(conditionValue(item).toLocaleLowerCase()))
          );
        }
        return matches(conditionValue(item).toLocaleLowerCase());
      };
    }
    default:
      return prepareComparison(operator, value);
  }
}

/** Repeated list entries such as tags share results within one projection. */
function rememberListTextMatches(
  matchesItem: (item: unknown) => boolean,
): (item: unknown) => boolean {
  let latestText: string | undefined;
  let latestMatch = false;
  let previousText: string | undefined;
  let previousMatch = false;
  return (item) => {
    if (typeof item !== "string") {
      return matchesItem(item);
    }
    // Two recent entries cover a repeating pair without indexing distinct list values.
    if (item === latestText) {
      return latestMatch;
    }
    if (item === previousText) {
      return previousMatch;
    }
    previousText = latestText;
    previousMatch = latestMatch;
    latestText = item;
    latestMatch = matchesItem(item);
    return latestMatch;
  };
}

function prepareComparison(operator: ConditionOperator, value: string): (item: unknown) => boolean {
  const number = Number(value);
  // As in a saved view's CEL: numbers compare with numbers, text with text. A number stored as
  // text ("11") does not compare with 10, because mdbase's CEL cannot convert it.
  const target = Number.isFinite(number) ? number : value;
  return (item) => {
    if (typeof item !== typeof target || (typeof item !== "number" && typeof item !== "string")) {
      return false;
    }
    switch (operator) {
      case "less-than":
        return item < target;
      case "at-most":
        return item <= target;
      case "greater-than":
        return item > target;
      default:
        return item >= target;
    }
  };
}

/** Saved condition operands are data, not translated display labels. Preserve the
 * legacy English boolean operands so switching language never changes a filter.
 */
function conditionValue(value: unknown): string {
  return typeof value === "boolean" ? (value ? "Yes" : "No") : formatPropertyValue(value);
}

/** Whether a field holds lists in this collection, which decides how a saved view tests it. */
export type FieldShape = "list" | "scalar";

export function fieldShape(sources: readonly SourceSummary[], key: string): FieldShape {
  return sources.slice(0, 2000).some((source) => Array.isArray(propertyValue(source, key)))
    ? "list"
    : "scalar";
}

/**
 * The same condition as a CEL clause for a saved view's `where`. mdbase's CEL has no type
 * introspection, so the caller says whether the field holds lists (any item may match). A
 * wikilink matches by its alias as well as its exact value. Missing values never match a
 * comparison but do satisfy "is not". `base` reads the field from another record, such as
 * `source.asFile()` for an annotation's source; without it the field is the candidate's own.
 */
export function conditionToCel(
  condition: FieldCondition,
  shape: FieldShape,
  base?: string,
): string | null {
  if (!isActiveCondition(condition)) {
    return null;
  }
  const field = celPath(condition.key, base);
  const wanted = condition.value.trim();
  const number = Number(wanted);
  const numeric = wanted !== "" && Number.isFinite(number);
  const test = (predicate: (value: string) => string): string =>
    shape === "list"
      ? `(${field} != null && ${field}.exists(entry, ${predicate("entry")}))`
      : predicate(field);
  // Text is compared case-insensitively by lowering both sides with the CEL
  // profile's lower(), and numbers as numbers or numeric text.
  const escaped = escapeRegex(wanted.toLowerCase());
  // A missing or non-text value never matches text, rather than raising an error.
  const matches = (value: string, pattern: string): string =>
    `(type(${value}) == string && ${value}.lower().matches(${JSON.stringify(pattern)}))`;
  const equals = (value: string): string =>
    numeric
      ? `(${value} == ${String(number)} || ${value} == ${JSON.stringify(wanted)})`
      : // The value itself, or a wikilink whose alias or last path segment is the value.
        matches(
          value,
          `^(${escaped}|\\[\\[[^\\]|]*\\|${escaped}\\]\\]|\\[\\[([^\\]|]*/)?${escaped}\\]\\])$`,
        );
  const compare = (operator: string): string =>
    test(
      (value) =>
        `(${value} != null && ${value} ${operator} ${numeric ? String(number) : JSON.stringify(wanted)})`,
    );
  switch (condition.operator) {
    case "empty":
      return shape === "list"
        ? `(${field} == null || ${field}.size() == 0)`
        : `(${field} == null || ${field} == "")`;
    case "not-empty":
      return shape === "list"
        ? `(${field} != null && ${field}.size() > 0)`
        : `(${field} != null && ${field} != "")`;
    case "is":
      return test(equals);
    case "is-not":
      return `(${field} == null || !${test(equals)})`;
    case "contains":
      return test((value) => matches(value, escaped));
    case "less-than":
      return compare("<");
    case "at-most":
      return compare("<=");
    case "greater-than":
      return compare(">");
    default:
      return compare(">=");
  }
}

/**
 * A dotted frontmatter path in CEL; segments that are not identifiers use index syntax.
 * Nested segments use optional selection, so a missing value is null rather than an
 * evaluation error that would drop the record from the results.
 */
function celPath(key: string, base?: string): string {
  const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/u;
  const [first = "", ...rest] = key.split(".");
  // A missing top-level candidate field is already null.
  if (base === undefined && rest.length === 0 && identifier.test(first)) {
    return first;
  }
  let path = base ?? (identifier.test(first) ? first : "record");
  const selected = base === undefined && identifier.test(first) ? rest : [first, ...rest];
  for (const segment of selected) {
    path = identifier.test(segment)
      ? `${path}.?${segment}`
      : `${path}[?${JSON.stringify(segment)}]`;
  }
  return `${path}.orValue(null)`;
}

function escapeRegex(value: string): string {
  return value.replace(/[\\.+*?()|[\]{}^$]/gu, "\\$&");
}

/** Distinct readable values of a field across the library, most common first, for suggestions. */
export function fieldValueSuggestions(
  sources: readonly SourceSummary[],
  key: string,
  limit = 24,
): readonly string[] {
  if (!isPropertyKey(key)) {
    return [];
  }
  const counts = new Map<string, number>();
  for (const source of sources.slice(0, 2000)) {
    const raw = propertyValue(source, key);
    for (const item of Array.isArray(raw) ? (raw as readonly unknown[]) : [raw]) {
      const text = conditionValue(item);
      if (text && text.length <= 80) {
        counts.set(text, (counts.get(text) ?? 0) + 1);
      }
    }
  }
  return [...counts]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([text]) => text);
}
