import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const [baseRef, headRef] = process.argv.slice(2);
assert(
  baseRef && headRef,
  "Pass a baseline and candidate git ref (or --profile as the second argument)",
);
const profile = headRef === "--profile";
const reverse = process.env.BENCH_ORDER === "candidate-first";
const pairs = Number(process.env.BENCH_PAIRS ?? 64);
const warmups = 64;
assert(Number.isSafeInteger(pairs) && pairs >= 2);
const scratch = mkdtempSync(join(tmpdir(), "reader-library-conditions-"));

async function loadView(ref, label) {
  const sha = execFileSync("git", ["rev-parse", "--verify", ref + "^{commit}"], {
    encoding: "utf8",
  }).trim();
  const dir = join(scratch, label);
  const lingui = join(dir, "node_modules/@lingui/core");
  const core = join(dir, "node_modules/@mdbase-reader/core");
  for (const folder of [lingui, core]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(lingui, "package.json"),
    '{"type":"module","exports":{".":"./index.js","./macro":"./macro.js"}}',
  );
  writeFileSync(join(lingui, "index.js"), 'export const i18n = { locale: "en" };');
  // The benchmark only runs view projection. Rendering a translated label would be a harness bug.
  writeFileSync(
    join(lingui, "macro.js"),
    'export const msg = (value) => value; export function t() { throw Error("Unexpected translation"); }',
  );
  writeFileSync(join(core, "package.json"), '{"type":"module","exports":"./source.js"}');
  for (const [folder, prefix, names] of [
    [dir, "apps/reader/src/", ["mdbase-library-views", "library-columns", "library-conditions"]],
    [core, "packages/core/src/domain/", ["source", "errors"]],
  ]) {
    for (const name of names) {
      const source = execFileSync("git", ["show", sha + ":" + prefix + name + ".ts"], {
        encoding: "utf8",
      });
      writeFileSync(
        join(folder, name + ".js"),
        stripTypeScriptTypes(source, { mode: "transform" }),
      );
    }
  }
  const { applyLibraryViewConfiguration, defaultLibraryViewConfiguration } = await import(
    pathToFileURL(join(dir, "mdbase-library-views.js")).href
  );
  return { sha, applyLibraryViewConfiguration, defaultLibraryViewConfiguration };
}

function fixture(size) {
  const titles = ["Élan", "Cafe\u0301", "Café", "東京", "Reading journal", "Résumé", "Mañana"];
  const authors = ["Lee", "García", "İpek", "Ng", "山田"];
  return Array.from({ length: size }, (_, row) => {
    // The multiplier produces a permutation at all three scales.
    const id = (row * 7919) % size;
    return {
      id: "source-" + id,
      collectionId: "reader-benchmark",
      path: "sources/" + id + ".md",
      title: titles[id % titles.length] + " " + (id % 53),
      creators: id % 13 ? [authors[id % authors.length]] : [],
      tags: id % 3 ? ["Study"] : ["Reading", "Design"],
      readingStatus: id % 4 ? "reading" : "finished",
      documents:
        id % 9 === 0
          ? [
              {
                file: "[[files/" + (id + 1) + ".pdf]]",
                revision: "sha256:" + "a".repeat(64),
                mediaType: "application/pdf",
                role: "primary",
                range: { kind: "pages", start: id % 50, end: (id % 50) + 2 },
              },
            ]
          : [],
      ...(id % 9 === 0
        ? {
            partOf: "source-" + (id + 1),
            relations: [{ relation: "part-of", target: "[[sources/" + (id + 1) + "]]" }],
          }
        : {}),
      properties: {
        course:
          id % 11 === 0
            ? undefined
            : id % 5
              ? ["Mécanique", "[[courses/ESTÚDIO|Estúdio]]"]
              : "[[courses/Other]]",
        review: id % 7 === 0 ? null : { score: id % 3 ? id % 101 : String(id % 101) },
        excerpt: id % 5 ? "Café " + id : "",
        labels: ["Shelf " + id, id % 5 ? "Café " + id : ""],
      },
    };
  });
}

const condition = (key, operator, value = "") => ({ key, operator, value });
const textList = { conditions: [condition("course", "contains", "  TÚD  ")] };
const filters = {
  "cold text list": textList,
  "warm text list": textList,
  "warm distinct text": { conditions: [condition("excerpt", "contains", "CAFÉ")] },
  "warm distinct list": { conditions: [condition("labels", "contains", "CAFÉ")] },
  "dotted numeric": { conditions: [condition("review.score", "at-least", " 50 ")] },
  compound: {
    conditions: [
      condition("excerpt", "not-empty"),
      condition("course", "is-not", " Other "),
      condition("review.score", "less-than", "21"),
    ],
  },
  "no matches": { conditions: [condition("excerpt", "is", "不存在")] },
};

function sample(impl, sources, sortDirection, filter) {
  const defaults = impl.defaultLibraryViewConfiguration;
  const configuration = { ...defaults, sortDirection, filter: { ...defaults.filter, ...filter } };
  const start = performance.now();
  const rows = impl.applyLibraryViewConfiguration(sources, configuration);
  return { elapsed: performance.now() - start, rows };
}

function summary(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

try {
  const main = await loadView(baseRef, "baseline");
  const candidate = profile ? null : await loadView(headRef, "candidate");
  const measurements = [];
  const cases = profile
    ? {
        "cold title sort": {},
        "metadata search": { query: "café" },
        tag: { tag: "study" },
        ...filters,
      }
    : filters;

  for (const size of [100, 1000, 10000]) {
    for (const [name, filter] of Object.entries(cases)) {
      const sources = fixture(size);
      const originalSources = structuredClone(sources);
      const times = { baseline: [], candidate: [] };
      const sortDirection = name === "dotted numeric" ? "desc" : "asc";
      if (name.startsWith("warm ")) {
        sample(main, sources, sortDirection, {});
        if (candidate) {
          sample(candidate, sources, sortDirection, {});
        }
      }
      const expected = [...sample(main, sources, sortDirection, filter).rows];
      const ranges = expected.map(({ documents }) => {
        const range = documents[0]?.range;
        return range ? { ...range } : undefined;
      });
      assert.equal(new Set(expected.map(({ id }) => id)).size, expected.length);
      for (let round = -warmups; round < pairs; round++) {
        const candidateFirst = (round % 2 !== 0) !== reverse;
        const variants = candidate
          ? candidateFirst
            ? ["candidate", "baseline"]
            : ["baseline", "candidate"]
          : ["baseline"];
        const input = name === "cold title sort" ? [...sources] : sources;
        for (const variant of variants) {
          const impl = variant === "baseline" ? main : candidate;
          const { elapsed, rows } = sample(impl, input, sortDirection, filter);
          assert.equal(rows.length, expected.length);
          assert(
            expected.every((row, index) => {
              if (rows[index] !== row) {
                return false;
              }
              const range = row.documents[0]?.range;
              const expectedRange = ranges[index];
              return (
                range?.kind === expectedRange?.kind &&
                range?.start === expectedRange?.start &&
                range?.end === expectedRange?.end
              );
            }),
            "Projected rows or ranges differ",
          );
          if (round >= 0) {
            times[variant].push(elapsed);
          }
        }
      }
      assert.deepEqual(sources, originalSources, "Projection changed its source rows or ranges");
      measurements.push({
        size,
        scenario: name,
        count: expected.length,
        baseline: summary(times.baseline),
        ...(candidate ? { candidate: summary(times.candidate) } : {}),
        samples: times,
      });
    }
  }
  console.log(
    JSON.stringify(
      {
        baseline: main.sha,
        candidate: candidate?.sha,
        node: process.version,
        locale: new Intl.Collator().resolvedOptions().locale,
        pairs,
        warmups,
        order: reverse ? "candidate-first" : "baseline-first",
        measurements,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
