import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import { transformSync } from "@babel/core";
import linguiMacro from "@lingui/babel-plugin-lingui-macro";
import { i18n } from "@lingui/core";
import { createI18nRuntime } from "@mdbase-dev/i18n";

const [baseRef, headRef] = process.argv.slice(2);
assert(baseRef && headRef, "Pass baseline and candidate git refs (or --profile as candidate)");
const root = fileURLToPath(new URL("../", import.meta.url));
const reverse = process.env.BENCH_ORDER === "candidate-first";
const pairs = Number(process.env.BENCH_PAIRS ?? 96);
const warmups = 96;
assert(Number.isSafeInteger(pairs) && pairs >= 2);
const scratch = mkdtempSync(join(tmpdir(), "reader-library-parts-"));

async function loadParts(ref, label) {
  const sha = execFileSync("git", ["rev-parse", "--verify", ref + "^{commit}"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  const dir = join(scratch, label);
  for (const [name, sourcePath] of [
    ["library-source-parts", "apps/reader/src/library-source-parts.ts"],
    ["node_modules/@mdbase-reader/core/index", "packages/core/src/domain/source-parts.ts"],
  ]) {
    const source = execFileSync("git", ["show", sha + ":" + sourcePath], {
      cwd: root,
      encoding: "utf8",
    });
    const path = join(dir, name + ".js");
    mkdirSync(dirname(path), { recursive: true });
    const stripped = stripTypeScriptTypes(source);
    const js =
      name === "library-source-parts"
        ? transformSync(stripped, { babelrc: false, configFile: false, plugins: [linguiMacro] })
            .code
        : stripped;
    writeFileSync(path, js);
  }
  writeFileSync(
    join(dir, "node_modules/@mdbase-reader/core/package.json"),
    '{"type":"module","exports":"./index.js"}',
  );
  const { librarySourceParts } = await import(
    pathToFileURL(join(dir, "library-source-parts.js")).href
  );
  return { sha, librarySourceParts };
}

function fixture(size, scenario) {
  const titles = ["Élan", "Cafe\u0301", "Café", "東京", "Résumé", "Mañana"];
  const library = Array.from({ length: size }, (_, row) => {
    const id = (row * 7919) % size;
    const block = id % 10;
    let parent;
    if (scenario === "sparse" && id % 100 === 1) parent = id - 1;
    if (scenario === "pairs" && id % 2 !== 0) parent = id - 1;
    if (
      scenario !== "standalone" &&
      scenario !== "sparse" &&
      scenario !== "pairs" &&
      block > 0 &&
      block < 8
    ) {
      parent = block > 3 ? id - 4 : id - block;
    }
    if (scenario === "filtered partial" && block === 8) parent = size + id;
    return {
      id: "source-" + id,
      title: titles[id % titles.length] + " " + id,
      creators: [],
      tags: ["Study"],
      ...(parent === undefined
        ? {}
        : {
            partOf: "source-" + parent,
            relations: [{ relation: "part-of", target: "[[sources/" + parent + "]]" }],
          }),
      documents: [
        {
          file: "[[files/Étude.pdf]]",
          revision: "sha256:" + "a".repeat(64),
          mediaType: "application/pdf",
          role: "primary",
          range: { kind: "pages", start: id % 80, end: (id % 80) + 2 },
        },
      ],
    };
  }).sort((a, b) => a.title.localeCompare(b.title));

  const matches =
    scenario === "filtered partial"
      ? library.filter(({ id }) => Number(id.slice(7)) % 10 !== 0)
      : library;
  const collapsed = new Set(
    scenario === "collapsed"
      ? library.filter(({ id }) => id.endsWith("0")).map(({ id }) => id)
      : [],
  );
  return [matches, library, collapsed, scenario === "flat search", scenario !== "filtered partial"];
}

function snapshotOutput(result, matches) {
  return {
    sources: result.sources.map((source) => ({
      source,
      id: source.id,
      range: { ...source.documents[0].range },
    })),
    // Hidden and missing rows are observable through rowFor as well.
    rows: [...matches.map(({ id }) => id), "not-in-library"].map((id) => {
      const row = result.rowFor(id);
      return { id, row: row && { ...row } };
    }),
  };
}

function verifyOutput(result, expected) {
  assert.equal(result.sources.length, expected.sources.length);
  for (let index = 0; index < expected.sources.length; index++) {
    const item = expected.sources[index];
    const source = result.sources[index];
    const { kind, start, end } = source.documents[0].range;
    assert.equal(source, item.source);
    assert.equal(source.id, item.id);
    assert.equal(kind, item.range.kind);
    assert.equal(start, item.range.start);
    assert.equal(end, item.range.end);
  }
  for (const { id, row } of expected.rows) {
    const actual = result.rowFor(id);
    if (
      (actual === undefined) !== (row === undefined) ||
      actual?.depth !== row?.depth ||
      actual?.context !== row?.context ||
      actual?.diagnostic !== row?.diagnostic ||
      actual?.expandable !== row?.expandable ||
      actual?.expanded !== row?.expanded
    ) {
      assert.deepEqual(actual, row, `row ${id}`);
    }
  }
}

function sample(impl, inputs) {
  const start = performance.now();
  const result = impl.librarySourceParts(...inputs);
  // Include the row metadata a virtualized table would read for its first window.
  let visibleDepth = 0;
  const count = Math.min(32, result.sources.length);
  for (let index = 0; index < count; index++) {
    visibleDepth += result.rowFor(result.sources[index].id)?.depth ?? 0;
  }
  return { elapsed: performance.now() - start, result, visibleDepth };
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
  writeFileSync(join(scratch, "package.json"), '{"type":"module"}');
  mkdirSync(join(scratch, "node_modules/@lingui"), { recursive: true });
  symlinkSync(
    join(root, "node_modules/@lingui/core"),
    join(scratch, "node_modules/@lingui/core"),
    "dir",
  );
  const main = await loadParts(baseRef, "baseline");
  const candidate = headRef === "--profile" ? null : await loadParts(headRef, "candidate");
  const cataloguePath = ":packages/i18n/locales/en/messages.json";
  const catalogue = (sha) =>
    execFileSync("git", ["show", sha + cataloguePath], { cwd: root, encoding: "utf8" });
  const english = catalogue(main.sha);
  if (candidate) assert.equal(catalogue(candidate.sha), english);
  createI18nRuntime({ i18n, english: JSON.parse(english) });
  const measurements = [];

  for (const size of [100, 1000, 10000]) {
    for (const scenario of [
      "standalone",
      "sparse",
      "pairs",
      "nested",
      "collapsed",
      "flat search",
      "filtered partial",
    ]) {
      const inputs = fixture(size, scenario);
      const expected = sample(main, inputs);
      const expectedOutput = snapshotOutput(expected.result, inputs[0]);
      const times = { baseline: [], candidate: [] };
      for (let round = -warmups; round < pairs; round++) {
        const candidateFirst = (round % 2 !== 0) !== reverse;
        const order = candidate
          ? candidateFirst
            ? ["candidate", "baseline"]
            : ["baseline", "candidate"]
          : ["baseline"];
        for (const label of order) {
          const { elapsed, result, visibleDepth } = sample(
            label === "baseline" ? main : candidate,
            inputs,
          );
          verifyOutput(result, expectedOutput);
          assert.equal(visibleDepth, expected.visibleDepth);
          if (round >= 0) times[label].push(elapsed);
        }
      }
      measurements.push({
        size,
        scenario,
        count: expected.result.sources.length,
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
