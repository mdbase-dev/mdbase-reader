import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

// Run from the repo root with Node 22.22:
// taskset -c <cpu> node scripts/benchmark-text-quote-match.mjs <main SHA> <candidate SHA>
const [baseRef, candidateRef] = process.argv.slice(2);
const pairs = Number(process.env.BENCH_PAIRS ?? 32);
const reverse = process.env.BENCH_ORDER === "candidate-first";
assert(baseRef && candidateRef, "Supply the baseline and candidate git refs");
assert(Number.isSafeInteger(pairs) && pairs > 1, "BENCH_PAIRS must be an integer above 1");

const domain = "packages/core/src/domain";
const scratch = mkdtempSync(join(tmpdir(), "reader-quote-bench-"));

async function matcherAt(ref, label) {
  const sha = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    encoding: "utf8",
  }).trim();
  const dir = join(scratch, label);
  mkdirSync(dir);
  for (const name of ["text-quote-match", "indexed-substring-search"]) {
    const source = execFileSync("git", ["show", `${sha}:${domain}/${name}.ts`], {
      encoding: "utf8",
    });
    writeFileSync(join(dir, `${name}.js`), stripTypeScriptTypes(source));
  }
  const { textQuoteMatcher } = await import(pathToFileURL(join(dir, "text-quote-match.js")).href);
  return { sha, textQuoteMatcher };
}

// Each document has 150 paragraphs and 100 highlights. Vary topics and edits across
// passages that contain accented text, CJK characters, and emoji.
function makeDocuments(size, mixed) {
  const documents = [];
  const prefix = "Methods and observations. ";
  const suffix = " Next section.";
  for (let base = 0; base < size; base += 100) {
    const paragraphs = [];
    const quotes = [];
    let offset = 0;
    for (let row = 0; row < 150; row++) {
      const id = base + row;
      const topic = ["attention", "memory", "creativity"][id % 3];
      const head = `Entry [${id}] begins with a discussion of ${topic}.`;
      const body =
        " The authors recorded café notes 📖 and paired observations in 東京 over three weeks. ";
      const tail = `They report conclusions for cohort №${id}, including careful follow-up.`;
      const passage = head + body + tail;
      if (row < 100) {
        const scenario = row % (mixed ? 20 : 4);
        const originalBodies = [
          body.replace("paired observations", "Open methods and paired observations"),
          body.replace("café notes 📖 and ", ""),
          " A previously published account discussed sampling assumptions and group assignments in several experiments. ",
        ];
        const removedContent = scenario === 3;
        const changed = scenario < 4;
        const exact = removedContent
          ? head + "🧪".repeat(80)
          : head + (originalBodies[scenario] ?? body) + tail;
        const start = offset + prefix.length;
        quotes.push({
          id,
          quote: { exact, prefix, suffix },
          expected: removedContent ? null : { start, end: start + passage.length, changed },
        });
      }
      const paragraph = prefix + passage + suffix;
      paragraphs.push(paragraph);
      offset += paragraph.length + 1;
    }
    documents.push({ text: paragraphs.join("\n"), quotes });
  }
  return documents;
}

function sample(implementation, documents, mode) {
  const start = performance.now();
  const results = documents.flatMap(({ text, quotes }) => {
    const match = implementation.textQuoteMatcher(text, mode);
    return quotes.map(({ id, quote }) => [id, match(quote)]);
  });
  return { elapsed: performance.now() - start, results };
}

function verify(results, expected, mode) {
  const counts = { exact: 0, approximate: 0, missed: 0 };
  assert.equal(results.length, expected.length);
  for (const [index, [id, match]] of results.entries()) {
    const fixture = expected[index];
    assert.equal(id, fixture.id);
    if (!fixture.expected) {
      assert.equal(match, null, `removed passage ${id}`);
      counts.missed++;
      continue;
    }
    assert.equal(match?.start, fixture.expected.start, `start of passage ${id}`);
    assert.equal(match?.end, fixture.expected.end, `end of passage ${id}`);
    assert.equal(Boolean(match?.approximate), fixture.expected.changed, `placement mode of ${id}`);
    if (mode !== "range" || fixture.expected.changed) {
      assert.equal(match.ambiguous, false, `ambiguity of passage ${id}`);
    }
    counts[fixture.expected.changed ? "approximate" : "exact"]++;
  }
  return counts;
}

function summarize(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

try {
  writeFileSync(join(scratch, "package.json"), '{"type":"module"}');
  const baseline = await matcherAt(baseRef, "baseline");
  const candidate = await matcherAt(candidateRef, "candidate");
  const warmups = 6;
  const measurements = [];
  for (const size of [100, 1_000, 10_000]) {
    for (const [workload, mode] of [
      ["mixed placement", "range"],
      ["changed quote matching", undefined],
    ]) {
      const documents = makeDocuments(size, mode === "range");
      const expected = documents.flatMap(({ quotes }) => quotes);
      const baselineSamples = [];
      const candidateSamples = [];
      let counts;
      for (let round = -warmups; round < pairs; round++) {
        const candidateFirst = (round % 2 !== 0) !== reverse;
        const first = sample(candidateFirst ? candidate : baseline, documents, mode);
        const second = sample(candidateFirst ? baseline : candidate, documents, mode);
        assert.deepEqual(first.results, second.results, `${size} ${workload} pair ${round}`);
        counts = verify(first.results, expected, mode);
        if (round >= 0) {
          baselineSamples.push((candidateFirst ? second : first).elapsed);
          candidateSamples.push((candidateFirst ? first : second).elapsed);
        }
      }
      measurements.push({
        size,
        workload,
        counts,
        baseline: summarize(baselineSamples),
        candidate: summarize(candidateSamples),
        baselineSamples,
        candidateSamples,
      });
    }
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        baseline: baseline.sha,
        candidate: candidate.sha,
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
