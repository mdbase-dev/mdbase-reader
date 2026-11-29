import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const [baseline, candidate] = process.argv.slice(2);
assert(baseline && candidate, "Pass the baseline and candidate git refs");
const reverse = process.env.BENCH_ORDER === "candidate-first";
const pairs = Number(process.env.BENCH_PAIRS ?? 32);
assert(Number.isSafeInteger(pairs) && pairs >= 2);
const scratch = mkdtempSync(join(tmpdir(), "reader-annotation-order-"));

async function loadIndex(ref, label) {
  const sha = execFileSync("git", ["rev-parse", "--verify", ref + "^{commit}"], {
    encoding: "utf8",
  }).trim();
  const dir = join(scratch, label);
  mkdirSync(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      type: "module",
      name: "@mdbase-reader/core",
      exports: "./core.js",
    }),
  );
  const domain = "packages/core/src/domain/";
  for (const [name, path] of [
    ["document", domain + "document.ts"],
    ["record-names", domain + "record-names.ts"],
    ["highlight-color", domain + "highlight-color.ts"],
    ["annotation-list-order", "apps/reader/src/annotation-list-order.ts"],
  ]) {
    const source = execFileSync("git", ["show", sha + ":" + path], { encoding: "utf8" });
    writeFileSync(join(dir, name + ".js"), stripTypeScriptTypes(source));
  }
  writeFileSync(
    join(dir, "core.js"),
    'export { documentKey } from "./document.js"; export { highlightColorKey } from "./highlight-color.js";',
  );
  // Only comment filtering imports the Lingui-backed body parser. Fail if indexing ever uses it.
  writeFileSync(
    join(dir, "annotation-body-content.js"),
    'export function annotationBodyContent() { throw Error("Unexpected comment filtering"); }',
  );
  const { indexAnnotations } = await import(
    pathToFileURL(join(dir, "annotation-list-order.js")).href
  );
  return { sha, indexAnnotations };
}

function fixture(size, collection) {
  const owners = new Map();
  const annotations = Array.from({ length: size }, (_, row) => {
    // A permutation at all three sizes, so the input is deterministic and out of page order.
    const i = (row * 7919) % size;
    const owner = collection ? Math.floor(i / 25) : 0;
    const sourceId = "source-" + owner;
    if (!owners.has(sourceId)) {
      owners.set(sourceId, { id: sourceId, title: "Étude " + (owner % 17), creators: ["李"] });
    }
    const file = "files/reader/Étude 東京 " + owner + (i % 9 === 0 ? "/appendix.pdf" : "/book.pdf");
    const document = {
      file: i % 11 === 0 ? "[[./" + file.normalize("NFD") + "|source]]" : "[[" + file + "]]",
      revision: "sha256:" + (i % 19 === 0 ? "a" : "b").repeat(64),
    };
    const pageIndex = Math.floor(i / 4) % 80;
    const y = i % 97;
    return {
      id: "annotation-" + i,
      sourceId,
      source: "[[" + sourceId + "]]",
      createdAt: "2026-01-01T00:00:00Z",
      document: i % 23 === 0 ? undefined : document,
      target:
        i % 23 === 0
          ? undefined
          : {
              pdf: {
                pageIndex,
                coordinateSpace: { profile: "pdf", origin: "top_left", box: "crop" },
                quadPoints: [[0, y, 20, y, 0, y + 10, 20, y + 10]],
              },
            },
      annotationType: "highlight",
      body: "> Café",
      tags: [],
    };
  });
  return { annotations, sources: collection ? owners : undefined };
}

function sample(impl, { annotations, sources }) {
  const start = performance.now();
  const entries = impl.indexAnnotations(annotations, "document", sources);
  return { elapsed: performance.now() - start, entries };
}

function summary(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

try {
  const main = await loadIndex(baseline, "baseline");
  const head = await loadIndex(candidate, "candidate");
  const measurements = [];
  const warmups = 6;
  for (const size of [100, 1000, 10000]) {
    for (const collection of [false, true]) {
      const data = fixture(size, collection);
      const expected = structuredClone(sample(main, data).entries);
      assert.equal(new Set(expected.map((entry) => entry.annotation.id)).size, size);
      const times = { baseline: [], candidate: [] };
      for (let round = -warmups; round < pairs; round++) {
        const candidateFirst = (round % 2 !== 0) !== reverse;
        for (const label of candidateFirst
          ? ["candidate", "baseline"]
          : ["baseline", "candidate"]) {
          const { entries, elapsed } = sample(label === "baseline" ? main : head, data);
          assert.equal(entries.length, size);
          // Verify the ordered IDs, owners, revisions and full anchor ranges outside the timer.
          assert.deepEqual(entries, expected);
          if (round >= 0) times[label].push(elapsed);
        }
      }
      measurements.push({
        size,
        scope: collection ? "collection" : "source",
        baseline: summary(times.baseline),
        candidate: summary(times.candidate),
        samples: times,
      });
    }
  }
  console.log(
    JSON.stringify(
      {
        baseline: main.sha,
        candidate: head.sha,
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
