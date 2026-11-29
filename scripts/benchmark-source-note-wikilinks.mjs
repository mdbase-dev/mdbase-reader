import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import { transformSync } from "@babel/core";
import linguiMacro from "@lingui/babel-plugin-lingui-macro";
import { i18n } from "@lingui/core";
import { createI18nRuntime } from "@mdbase-dev/i18n";

const [baseRef, headRef] = process.argv.slice(2);
assert(baseRef && headRef, "Pass the baseline and candidate refs (or --profile as candidate)");
const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "reader-wikilinks-"));
const pairs = 64;
const warmups = 40;
const reverse = process.env.BENCH_ORDER === "candidate-first";

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

async function load(ref, name) {
  const sha = git("rev-parse", "--verify", ref + "^{commit}").trim();
  const dir = join(scratch, name);
  const core = join(dir, "node_modules/@mdbase-reader/core");
  mkdirSync(core, { recursive: true });
  writeFileSync(join(core, "package.json"), '{"type":"module","exports":"./annotation-body.js"}');
  writeFileSync(
    join(core, "annotation-body.js"),
    stripTypeScriptTypes(git("show", sha + ":packages/core/src/domain/annotation-body.ts")),
  );
  for (const module of [
    "source-note-references",
    "annotation-wiki-candidates",
    "annotation-body-content",
    "annotation-kind",
    "passage-labels",
    "document-media",
  ]) {
    const source = git("show", sha + ":apps/reader/src/" + module + ".ts");
    const js = transformSync(stripTypeScriptTypes(source), {
      babelrc: false,
      configFile: false,
      plugins: [linguiMacro],
    }).code;
    writeFileSync(join(dir, module + ".js"), js);
  }
  const { sourceNoteWikiCandidates } = await import(
    pathToFileURL(join(dir, "source-note-references.js")).href
  );
  return { sha, run: sourceNoteWikiCandidates };
}

function fixture(size, scenario) {
  const sources = Array.from({ length: size }, (_, row) => {
    const id = (row * 7919) % size;
    const title = ["Élan", "Cafe\u0301", "東京", "📚"][id % 4] + " " + id;
    return {
      id: "source-" + id,
      title,
      path: "sources/" + title + ".md",
      creators: id % 3 === 0 || scenario === "creators" ? ["李", "Ana García"] : [],
      publication: id % 3 === 1 ? "Études" : undefined,
    };
  });
  const annotations =
    scenario === "overlapping"
      ? Array.from({ length: 16 }, (_, id) => ({
          id: String(id),
          path: id % 2 ? sources[id].path : "annotations/" + id + ".md",
          annotationType: "highlight",
          body: "> café 📚\n\nNote " + id,
          target: { pdf: { pageIndex: id } },
        }))
      : [];
  return [sources, annotations];
}

function summary(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return {
    median: (sorted[pairs / 2 - 1] + sorted[pairs / 2]) / 2,
    p95: sorted[Math.ceil(0.95 * pairs) - 1],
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
  const base = await load(baseRef, "base");
  const head = headRef === "--profile" ? null : await load(headRef, "head");
  const catalogue = ":packages/i18n/locales/en/messages.json";
  const english = git("show", base.sha + catalogue);
  if (head) assert.equal(git("show", head.sha + catalogue), english);
  createI18nRuntime({ i18n, english: JSON.parse(english) });
  console.log(
    JSON.stringify({
      base: base.sha,
      head: head?.sha,
      reverse,
      pairs,
      warmups,
      node: process.version,
    }),
  );
  for (const size of [100, 1000, 10000]) {
    for (const scenario of ["creators", "mixed details", "overlapping"]) {
      const inputs = fixture(size, scenario);
      const expected = base.run(...inputs);
      const order = head ? [base, head] : [base];
      const times = new Map(order.map((impl) => [impl, []]));
      for (let pair = -warmups; pair < pairs; pair++) {
        const headFirst = (pair % 2 !== 0) !== reverse;
        for (const impl of headFirst ? order.toReversed() : order) {
          const batch = Math.max(1, Math.floor(1000 / size));
          let elapsed = 0;
          for (let call = 0; call < batch; call++) {
            const start = performance.now();
            const result = impl.run(...inputs);
            elapsed += performance.now() - start;
            assert.deepEqual(result, expected);
          }
          if (pair >= 0) times.get(impl).push(elapsed / batch);
        }
      }
      const baseline = summary(times.get(base));
      const candidate = head && summary(times.get(head));
      console.log(JSON.stringify({ size, scenario, count: expected.length, baseline, candidate }));
      if (candidate && (candidate.median > baseline.median || candidate.p95 > baseline.p95))
        process.exitCode = 1;
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
