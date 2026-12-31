import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
export const repository = "mdbase-dev/mdbase-reader";
export const ops = "mdbase-dev/mdbase-cloud-ops";
// Each store target has its own dispatch workflow and build artifact; the
// policy below takes one of these and defaults to the Chrome extension.
export const stores = {
  "extension-chrome": {
    target: "extension-chrome",
    workflow: "publish-reader-extension.yml",
    build: "reader-extension-build",
  },
  "google-play": {
    target: "google-play",
    workflow: "publish-reader-play.yml",
    build: "reader-play-build",
  },
};
const extension = stores["extension-chrome"];
export const workflow = extension.workflow;
export const target = extension.target;
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const need = (condition, reason) => {
  if (!condition) throw Object.assign(new Error(reason), { reason });
};
export const json = async (path) => JSON.parse(await readFile(path, "utf8"));
export function githubContent(file) {
  try {
    return JSON.parse(Buffer.from(file.content, "base64"));
  } catch (error) {
    throw Object.assign(error, { reason: error.reason ?? "release-evidence-unavailable" });
  }
}
const sleepSync = (milliseconds) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
const networkFailure =
  /timeout|timed out|connection (reset|refused|closed)|unexpected EOF|TLS handshake|dial tcp|no such host|temporary failure|network is unreachable|broken pipe|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i;
// Only transient read failures are retried: HTTP 5xx, 429, and network errors with no HTTP status.
export function transientGhFailure(error) {
  if (error.code === "ETIMEDOUT" || error.code === "ECONNRESET") return true;
  if (error.code === "ENOENT" || error.code === "ENOBUFS") return false;
  const stderr = String(error.stderr ?? "");
  const status = stderr.match(/\bHTTP (\d{3})\b/)?.[1];
  if (status) return Number(status) >= 500 || Number(status) === 429;
  return networkFailure.test(stderr);
}
export function gh(
  path,
  { method, body, pages = false, raw = false } = {},
  { exec = execFileSync, sleep = sleepSync, delays = [2000, 5000] } = {},
) {
  const args = ["api", ...(pages ? ["--paginate", "--slurp"] : []), path];
  if (method) args.push("--method", method, "--input", "-");
  const read = !method || method === "GET";
  const token =
    path.startsWith(`repos/${ops}/`) || path.startsWith("repos/mdbase-dev/mdbase-connect/")
      ? process.env.APP_EVIDENCE_GH_TOKEN
      : method
        ? process.env.READER_RELEASE_TOKEN
        : process.env.GITHUB_TOKEN;
  try {
    for (let attempt = 0; ; attempt++) {
      let bytes;
      try {
        bytes = exec("gh", args, {
          input: body ? JSON.stringify(body) : undefined,
          env: { ...process.env, GH_TOKEN: token },
          stdio: ["pipe", "pipe", "pipe"],
          maxBuffer: 100 * 1024 * 1024,
        });
      } catch (error) {
        if (!read || attempt >= delays.length || !transientGhFailure(error)) throw error;
        sleep(delays[attempt]);
        continue;
      }
      return raw ? bytes : JSON.parse(bytes);
    }
  } catch (error) {
    if (read) error.reason ??= "release-evidence-unavailable";
    throw error;
  }
}
export function versionParts(version) {
  need(/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2,3}$/.test(version ?? ""), "numeric-store-version-required");
  const parts = version.split(".").map(Number);
  need(
    parts.every((part) => part <= 65535) && parts.some(Boolean),
    "chrome-version-range-required",
  );
  return [...parts, ...Array(4 - parts.length).fill(0)];
}
export function compareVersions(left, right) {
  const previous = versionParts(right);
  return versionParts(left).reduce(
    (comparison, part, index) => comparison || part - previous[index],
    0,
  );
}
export function nextVersion(manifest, used) {
  versionParts(manifest);
  const highest = used.reduce(
    (highest, version) => (compareVersions(version, highest) > 0 ? version : highest),
    manifest,
  );
  if (!used.some((version) => compareVersions(version, manifest) >= 0)) return manifest;
  const parts = versionParts(highest);
  const index = parts[3] ? 3 : 2;
  need(parts[index] < 65535, "chrome-version-exhausted");
  parts[index] += 1;
  return parts.slice(0, parts[3] ? 4 : 3).join(".");
}
export function reviewBlock(status, itemId) {
  need(status.itemId === itemId, "store-item-binding-required");
  need(!status.warned && !status.takenDown, "store-policy-issue");
  const state = status.submittedItemRevisionStatus?.state;
  need(!["REJECTED", "CANCELLED"].includes(state), "store-rejected");
  if (["PENDING_REVIEW", "STAGED"].includes(state) || status.lastAsyncUploadState === "IN_PROGRESS")
    return "pending-review";
  need(!state || ["PUBLISHED", "PUBLISHED_TO_TESTERS"].includes(state), "store-state-unknown");
  need(status.lastAsyncUploadState !== "FAILED", "store-upload-failed");
  return null;
}
export function context(env = process.env, store = extension) {
  need(
    env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.GITHUB_RUN_ATTEMPT === "1" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_WORKFLOW_REF ===
        `${repository}/.github/workflows/${store.workflow}@refs/heads/main` &&
      env.STORE_TARGET === store.target &&
      (store.target === "status-only"
        ? env.SOURCE_SHA === "status-only"
        : /^[a-f0-9]{40}$/.test(env.SOURCE_SHA ?? "")),
    "protected-store-context-required",
  );
}
export function artifactJson(bytes, filename) {
  return JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        "import sys,io,zipfile; archive=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); entry=archive.getinfo(sys.argv[1]); assert entry.file_size<65536; sys.stdout.buffer.write(archive.read(entry))",
        filename,
      ],
      { input: bytes },
    ),
  );
}
export const STORE_LINE_ARTIFACT_READS = 6;
// The status run uses a hosted runner shared with the whole org. A burst of
// Connect CI can keep it queued for many minutes (ops #2790, #2791), so the
// wait is a waited-time budget with a slower poll while queued, not a fixed
// number of 2s polls. Each publish job's timeout leaves room for its reads.
export const STORE_LINE_WAIT_MS = 20 * 60 * 1000;
export async function storeLine(
  transport = gh,
  wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  store = extension,
) {
  const response = transport(`repos/${ops}/actions/workflows/tasknotes-store-line.yml/dispatches`, {
    method: "POST",
    body: {
      ref: "main",
      inputs: {
        app: "reader",
        store: store.target,
        operation: "status",
        reason: "app-outcome-unknown",
      },
      return_run_details: true,
    },
  });
  const runId = response.workflow_run_id;
  need(Number.isSafeInteger(runId) && runId > 0, "store-line-dispatch-unknown");
  let consecutiveReadFailures = 0;
  let waited = 0;
  const pause = async (ms) => {
    await wait(ms);
    waited += ms;
  };
  while (waited < STORE_LINE_WAIT_MS) {
    // A run returned by the dispatch can be briefly unreadable. Reading it is
    // safe to repeat, so only a persistent transport failure refuses.
    let run;
    try {
      run = transport(`repos/${ops}/actions/runs/${runId}`);
    } catch (error) {
      if (error.reason !== "release-evidence-unavailable" || ++consecutiveReadFailures >= 8)
        throw error;
      await pause(5000);
      continue;
    }
    consecutiveReadFailures = 0;
    need(
      run.id === runId &&
        run.path === ".github/workflows/tasknotes-store-line.yml" &&
        run.head_branch === "main" &&
        run.event === "workflow_dispatch" &&
        run.run_attempt === 1 &&
        run.repository?.full_name === ops,
      "store-line-run-binding-required",
    );
    if (run.status === "completed") {
      need(run.conclusion === "success", "store-line-read-failed");
      // A just-completed run's artifact listing can briefly lag its upload.
      // Listing is read-only, so only an empty listing is re-read, boundedly.
      let artifacts = [];
      for (let listing = 0; listing < STORE_LINE_ARTIFACT_READS; listing++) {
        if (listing > 0) await wait(5000);
        artifacts = transport(
          `repos/${ops}/actions/runs/${runId}/artifacts?per_page=100`,
        ).artifacts.filter(
          (artifact) => artifact.name === "tasknotes-store-line" && !artifact.expired,
        );
        if (artifacts.length > 0) break;
      }
      need(artifacts.length === 1, "store-line-artifact-required");
      return artifactJson(
        transport(`repos/${ops}/actions/artifacts/${artifacts[0].id}/zip`, { raw: true }),
        "store-line.json",
      );
    }
    await pause(run.status === "queued" ? 10000 : 2000);
  }
  need(false, "store-line-read-timeout");
}
export async function qualify(source, transport = gh, readState = storeLine, store = extension) {
  try {
    return await readQualification(source, transport, readState, store);
  } catch (error) {
    throw Object.assign(error, { reason: error.reason ?? "release-evidence-unavailable" });
  }
}
async function readQualification(source, transport, readState, store) {
  const file = transport(`repos/${ops}/contents/config/app-cd.json?ref=main`);
  const cfg = githubContent(file).reader;
  need(
    cfg.repository === repository &&
      (typeof cfg.store_workflow === "string"
        ? cfg.store_workflow
        : cfg.store_workflow?.[store.target]) === store.workflow &&
      cfg.store_targets.includes(store.target),
    "store-enrollment-required",
  );
  const clients = transport(`repos/${ops}/contents/config/client-apps.json?ref=main`);
  const checks = githubContent(clients).find((client) => client.repository === repository)
    ?.store_checks?.[store.target];
  need(Array.isArray(checks) && checks.length > 0, "store-check-policy-required");
  need(
    checks.some((check) => check.workflow === cfg.ci) &&
      new Set(checks.map((check) => check.workflow)).size === checks.length,
    "store-check-policy-required",
  );
  const state = await readState(transport, undefined, store);
  need(
    state.app === `reader-${store.target}` &&
      typeof state.stopped === "boolean" &&
      typeof state.app_stopped === "boolean",
    "store-line-binding-required",
  );
  if (state.stopped || state.app_stopped) return "app-line-stopped";
  const comparison = transport(`repos/${repository}/compare/${source}...main?per_page=1`);
  need(["identical", "ahead"].includes(comparison.status), "source-main-ancestry-required");
  for (const check of checks) {
    need(
      /^[A-Za-z0-9_-]+\.yml$/.test(check.workflow) &&
        (!check.jobs ||
          (Array.isArray(check.jobs) &&
            check.jobs.length > 0 &&
            check.jobs.every((name) => typeof name === "string" && name.length > 0) &&
            new Set(check.jobs).size === check.jobs.length)),
      "store-check-policy-required",
    );
    const runs = transport(
      `repos/${repository}/actions/workflows/${check.workflow}/runs?head_sha=${source}&branch=main&event=push&per_page=100`,
    )
      .workflow_runs.filter(
        (run) =>
          run.head_sha === source &&
          run.event === "push" &&
          run.head_branch === "main" &&
          run.path === `.github/workflows/${check.workflow}`,
      )
      .sort((left, right) => right.id - left.id || right.run_attempt - left.run_attempt);
    const run = runs[0];
    if (!run || run.status !== "completed" || run.conclusion !== "success")
      return "no-qualified-source";
    if (!check.jobs) continue;
    const jobs = transport(
      `repos/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
      { pages: true },
    ).flatMap((page) => page.jobs);
    if (
      !check.jobs.every(
        (name) =>
          jobs.filter((job) => job.name === name).length === 1 &&
          jobs.some(
            (job) =>
              job.name === name &&
              job.run_id === run.id &&
              job.run_attempt === run.run_attempt &&
              job.conclusion === "success" &&
              job.status === "completed",
          ),
      )
    )
      return "no-qualified-source";
  }
  return null;
}
const receiptPath = () => resolve(process.env.STORE_RECEIPT ?? "store-cd-result.json");
async function previousReceipt() {
  try {
    return await json(receiptPath());
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}
export async function save(value, store = extension) {
  await writeFile(
    receiptPath(),
    JSON.stringify(
      {
        schema: "reader/store-cd/1",
        target: store.target,
        source: process.env.SOURCE_SHA,
        run_id: Number(process.env.GITHUB_RUN_ID),
        write_started: false,
        ...(await previousReceipt()),
        ...value,
      },
      null,
      2,
    ) + "\n",
  );
}
export async function defer(reason, store = extension) {
  return save(
    {
      outcome: "stopped",
      reason: reason === "no-qualified-source" ? "exact-main-ci-required" : reason,
    },
    store,
  );
}
// The store version an earlier successful run of this target submitted from
// `source`, if it is one of `versions` (the versions the store holds now).
export async function previousSubmission(source, versions, store = extension) {
  try {
    return await readPreviousSubmission(source, versions, store);
  } catch (error) {
    throw Object.assign(error, { reason: error.reason ?? "release-evidence-unavailable" });
  }
}
async function readPreviousSubmission(source, versions, store) {
  const remaining = new Set(versions);
  const pages = gh(
    `repos/${repository}/actions/workflows/${store.workflow}/runs?branch=main&event=workflow_dispatch&per_page=100`,
    { pages: true },
  );
  for (const run of pages.flatMap((page) => page.workflow_runs)) {
    if (
      run.display_title === "Reader store: status-only" ||
      run.status !== "completed" ||
      (run.conclusion && run.conclusion !== "success") ||
      run.run_attempt !== 1 ||
      run.path !== `.github/workflows/${store.workflow}` ||
      run.event !== "workflow_dispatch" ||
      run.head_branch !== "main"
    )
      continue;
    const name = `reader-store-${store.target}-${run.id}`;
    const artifacts = gh(
      `repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100`,
    ).artifacts.filter((artifact) => artifact.name === name && !artifact.expired);
    if (artifacts.length !== 1) continue;
    const bytes = gh(`repos/${repository}/actions/artifacts/${artifacts[0].id}/zip`, { raw: true });
    const result = artifactJson(bytes, "store-cd-result.json");
    if (
      result.schema === "reader/store-cd/1" &&
      result.target === store.target &&
      result.run_id === run.id &&
      ["submitted", "already-live"].includes(result.outcome) &&
      remaining.has(result.version)
    ) {
      if (result.source === source) return result.version;
      // Store versions are unique and immutable: once a live version's
      // authoritative receipt binds a different source commit, older runs
      // cannot prove that same version came from this source.
      remaining.delete(result.version);
      if (remaining.size === 0) return null;
    }
  }
  return null;
}
export function buildBinding(plan, version, bytes, env = process.env, store = extension) {
  return {
    source: plan.sha,
    tree: plan.tree,
    version,
    sha256: hash(bytes),
    producer: plan.sdkTrust.authentication.source,
    run_id: Number(env.GITHUB_RUN_ID),
    workflow_sha: env.GITHUB_SHA,
    target: store.target,
  };
}
export function artifactBinding(metadata, run, env = process.env, store = extension) {
  need(
    metadata.id === Number(env.ARTIFACT_ID) &&
      !metadata.expired &&
      metadata.digest === `sha256:${env.ARTIFACT_DIGEST}` &&
      metadata.name === `${store.build}-${env.GITHUB_RUN_ID}` &&
      metadata.workflow_run?.id === Number(env.GITHUB_RUN_ID) &&
      metadata.workflow_run?.head_sha === env.GITHUB_SHA &&
      run.id === Number(env.GITHUB_RUN_ID) &&
      run.head_sha === env.GITHUB_SHA &&
      run.run_attempt === 1 &&
      run.path === `.github/workflows/${store.workflow}` &&
      run.event === "workflow_dispatch" &&
      run.head_branch === "main" &&
      run.repository?.full_name === repository,
    "immutable-store-artifact-required",
  );
}
// Downloads this run's build artifact after checking its custody and digest,
// and writes exactly `names` (nothing else may be in it) into `output`.
export async function custodyArtifact(output, names, env = process.env, store = extension) {
  const metadata = gh(`repos/${repository}/actions/artifacts/${env.ARTIFACT_ID}`);
  const run = gh(`repos/${repository}/actions/runs/${env.GITHUB_RUN_ID}`);
  artifactBinding(metadata, run, env, store);
  const bytes = gh(`repos/${repository}/actions/artifacts/${env.ARTIFACT_ID}/zip`, { raw: true });
  need(hash(bytes) === env.ARTIFACT_DIGEST, "immutable-artifact-digest-required");
  execFileSync(
    "python3",
    [
      "-c",
      "import sys,io,json,zipfile,pathlib; archive=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); names=json.loads(sys.argv[2]); assert sorted(archive.namelist())==sorted(names); assert all(archive.getinfo(name).file_size<100*1024*1024 for name in names); root=pathlib.Path(sys.argv[1]); [(root/name).write_bytes(archive.read(name)) for name in names]",
      output,
      JSON.stringify(names),
    ],
    { input: bytes, maxBuffer: 200 * 1024 * 1024 },
  );
}
// The outcome job: a failed or cancelled boundary job without its own stop
// receipt records a stop.
export async function finish(store = extension) {
  const results = [
    process.env.PREPARE_RESULT,
    process.env.BUILD_RESULT,
    process.env.PUBLISH_RESULT,
  ];
  if (!results.some((value) => ["failure", "cancelled"].includes(value))) return;
  let previous;
  try {
    previous = await json(receiptPath());
  } catch {
    previous = {};
  }
  if (previous.outcome !== "stopped")
    await save({ outcome: "stopped", reason: "app-publication-failed" }, store);
}
// Only canonical Google RPC codes can leave the publisher. Provider messages,
// details and unrecognised strings may contain private data.
const googleStatuses = new Set([
  "CANCELLED",
  "UNKNOWN",
  "INVALID_ARGUMENT",
  "DEADLINE_EXCEEDED",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED",
  "FAILED_PRECONDITION",
  "ABORTED",
  "OUT_OF_RANGE",
  "UNIMPLEMENTED",
  "INTERNAL",
  "UNAVAILABLE",
  "DATA_LOSS",
  "UNAUTHENTICATED",
]);
export function chromeFailure(error) {
  const result = {};
  if (Number.isInteger(error.httpStatus) && error.httpStatus >= 400 && error.httpStatus <= 599)
    result.http_status = error.httpStatus;
  if (googleStatuses.has(error.googleStatus)) result.google_status = error.googleStatus;
  return result;
}

// Records a thrown refusal. Waits that began no store write end the job
// successfully; anything else fails it.
export async function fail(error, store = extension) {
  let previous;
  try {
    previous = await json(receiptPath());
  } catch {
    previous = {};
  }
  let reason = error.reason ?? "app-publication-failed";
  if (reason === "no-qualified-source") reason = "exact-main-ci-required";
  const codes = store === extension ? chromeFailure(error) : {};
  const waiting =
    previous.write_started !== true &&
    ["app-line-stopped", "exact-main-ci-required", "production-contract-wait"].includes(reason);
  await save(
    {
      outcome: waiting && reason === "production-contract-wait" ? reason : "stopped",
      reason,
      ...codes,
    },
    store,
  );
  console.error(
    waiting ? reason : "Store target stopped; inspect its bounded outcome and store dashboard.",
  );
  if (codes.http_status) console.error(JSON.stringify(codes));
  if (!waiting) process.exitCode = 1;
}
