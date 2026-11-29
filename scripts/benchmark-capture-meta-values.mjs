import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { performance } from "node:perf_hooks";

const [baseRef, headRef] = process.argv.slice(2);
assert(baseRef && headRef, "Pass baseline and candidate git refs (or --profile as candidate)");
const profile = headRef === "--profile";
const reverse = process.env.BENCH_ORDER === "candidate-first";
const pairs = 64;
const warmups = 64;

async function load(ref, label) {
  const sha = execFileSync("git", ["rev-parse", "--verify", ref + "^{commit}"], {
    encoding: "utf8",
  }).trim();
  const source = execFileSync("git", ["show", sha + ":packages/web-capture/src/meta-tags.ts"], {
    encoding: "utf8",
  });
  const js = Buffer.from(stripTypeScriptTypes(source)).toString("base64");
  const { all } = await import(`data:text/javascript;base64,${js}#${label}`);
  return { sha, run: all };
}

const authors = ["citation_author"];
const endPages = ["citation_lastpage", "prism.endingpage"];

function fixture(size, shape) {
  return Array.from({ length: size }, (_, row) => {
    const id = (row * 7919) % size;
    const meta = new Map();
    const page = String(1 + (id % 200));
    if (shape !== "absent") {
      meta.set("citation_author", ["García " + id]);
    }
    if (shape === "repeated") {
      meta.get("citation_author").push("東京", "Cafe\u0301", "García " + id);
    }
    if (shape === "page aliases") {
      if (id % 3 !== 0) meta.set("citation_lastpage", [page]);
      if (id % 3 !== 1) meta.set("prism.endingpage", [page, page + "b"]);
    }
    return { meta, keys: shape === "page aliases" ? endPages : authors };
  });
}

function measure(impl, inputs, expected) {
  const start = performance.now();
  const results = inputs.map(({ meta, keys }) => impl.run(meta, ...keys));
  const elapsed = performance.now() - start;
  assert.equal(results.length, expected.length);
  for (let row = 0; row < results.length; row++) {
    const values = results[row];
    assert.equal(values.length, expected[row].length);
    for (let index = 0; index < values.length; index++) {
      assert.equal(values[index], expected[row][index]);
    }
  }
  return elapsed;
}

function summary(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

const base = await load(baseRef, "base");
const head = profile ? undefined : await load(headRef, "head");
console.log(JSON.stringify({ base: base.sha, head: head?.sha, reverse, pairs, warmups }));
let regressed = false;
for (const size of [100, 1000, 10000]) {
  for (const shape of ["absent", "single", "repeated", "page aliases"]) {
    const input = fixture(size, shape);
    const expected = input.map(({ meta, keys }) => base.run(meta, ...keys));
    const times = new Map();
    for (const impl of head ? [base, head] : [base]) times.set(impl, []);
    for (let pair = -warmups; pair < pairs; pair++) {
      const order = [...times.keys()];
      if ((Math.abs(pair) % 2 === 1) !== reverse) order.reverse();
      for (const impl of order) {
        const ms = measure(impl, input, expected);
        if (pair >= 0) times.get(impl).push(ms);
      }
    }
    const baseline = summary(times.get(base));
    const candidate = head && summary(times.get(head));
    console.log(
      JSON.stringify({
        size,
        shape,
        values: expected.reduce((n, row) => n + row.length, 0),
        baseline,
        candidate,
      }),
    );
    if (candidate && (candidate.median > baseline.median || candidate.p95 > baseline.p95)) {
      regressed = true;
    }
  }
}
if (regressed) process.exitCode = 1;
