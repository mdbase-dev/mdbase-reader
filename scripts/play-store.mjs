// Google Play store target for the Reader Android app, dispatched by ops App CD
// through .github/workflows/publish-reader-play.yml. It follows the Chrome
// extension target (extension-store.mjs): prepare → unprivileged unsigned
// build → protected sign and upload → outcome, with the same receipt.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sourcePlan } from "./publisher/publisher.mjs";
import { compareInstalled } from "./publisher/originals.mjs";
import { compatible } from "./publisher/compatibility.mjs";
import {
  repository,
  stores,
  hash,
  need,
  json,
  gh,
  githubContent,
  context,
  qualify,
  storeLine,
  save as saveReceipt,
  defer as deferReceipt,
  previousSubmission,
  buildBinding,
  custodyArtifact,
  finish,
  fail,
} from "./extension-store-policy.mjs";

export const play = stores["google-play"];
const save = (value) => saveReceipt(value, play);
const files = ["plan.json", "play-build.json", "SHA256SUMS", "app-release.aab"];
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const UPLOAD = "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications";

// versionCode is the environment's base plus this workflow's run number, so
// every run has a new, higher code. versionName keeps the app's major.minor
// and uses the version code as its patch, so it is always newer too.
export function versionCode(base, runNumber) {
  need(/^\d+$/.test(base ?? "") && /^[1-9]\d*$/.test(runNumber ?? ""), "version-code-required");
  const code = Number(base) + Number(runNumber);
  need(Number.isSafeInteger(code) && code <= 2_100_000_000, "version-code-required");
  return code;
}
export function versionName(appVersion, code) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(appVersion ?? "");
  need(match, "numeric-store-version-required");
  return `${match[1]}.${match[2]}.${code}`;
}
export const releaseNotes = (version) => [
  { language: "en-GB", text: `mdbase Reader ${version}: fixes and improvements.` },
];

export function playClient({
  token = process.env.PLAY_ACCESS_TOKEN,
  packageName = process.env.PLAY_PACKAGE_NAME,
  fetchImpl = fetch,
} = {}) {
  need(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName ?? ""), "play-package-required");
  const edits = `${API}/${packageName}/edits`;
  async function request(url, { method = "GET", body, type } = {}) {
    const response = await fetchImpl(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(10 * 60_000),
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": type ?? "application/json" }),
      },
      body: body === undefined || type ? body : JSON.stringify(body),
    });
    // Play error bodies are not logged; only their reason codes are read.
    if (!response.ok) {
      let details = [];
      try {
        details = (await response.json())?.error?.details ?? [];
      } catch {
        // An unreadable error body is still a failure.
      }
      throw Object.assign(new Error(`Google Play API request failed (HTTP ${response.status})`), {
        inReview: details.some((detail) => detail?.reason === "CHANGES_ALREADY_IN_REVIEW"),
      });
    }
    const text = await response.text();
    return text ? JSON.parse(text) : undefined;
  }
  const editPath = (edit) => `${edits}/${encodeURIComponent(edit)}`;
  const client = {
    async insertEdit() {
      const edit = await request(edits, { method: "POST", body: {} });
      need(/^[A-Za-z0-9_-]+$/.test(edit?.id ?? ""), "play-edit-required");
      return edit.id;
    },
    deleteEdit: (edit) => request(editPath(edit), { method: "DELETE" }),
    // A disposable edit's view of one track: nothing is changed or committed.
    async readTrack(track) {
      const edit = await client.insertEdit();
      try {
        return await request(`${editPath(edit)}/tracks/${encodeURIComponent(track)}`);
      } finally {
        await client.deleteEdit(edit).catch(() => {});
      }
    },
    uploadBundle: (edit, bytes) =>
      request(
        `${UPLOAD}/${packageName}/edits/${encodeURIComponent(edit)}/bundles?uploadType=media`,
        {
          method: "POST",
          body: bytes,
          type: "application/octet-stream",
        },
      ),
    updateTrack: (edit, track, release) =>
      request(`${editPath(edit)}/tracks/${encodeURIComponent(track)}`, {
        method: "PUT",
        body: { track, releases: [release] },
      }),
    commit: (edit) =>
      request(`${editPath(edit)}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, {
        method: "POST",
        body: {},
      }),
  };
  return client;
}

// One edit: upload the signed bundle, make it the track's completed release,
// and commit. Changes already in review leave the edit uncommitted and record
// pending-review; Play allows one review at a time.
export async function submitPlay({ client, track, version, code, bundle, guard, save }) {
  await guard();
  await save({ outcome: "uploading" });
  const edit = await client.insertEdit();
  let committed = false;
  try {
    await save({ write_started: true });
    const uploaded = await client.uploadBundle(edit, bundle);
    need(Number(uploaded?.versionCode) === code, "store-version-binding-required");
    await client.updateTrack(edit, track, {
      name: version,
      versionCodes: [String(code)],
      status: "completed",
      releaseNotes: releaseNotes(version),
    });
    await guard();
    try {
      await client.commit(edit);
    } catch (error) {
      if (error.inReview) return await save({ outcome: "pending-review" });
      throw error;
    }
    committed = true;
  } finally {
    if (!committed) await client.deleteEdit(edit).catch(() => {});
  }
  await save({ outcome: "submitted" });
}

async function prepare() {
  const source = process.env.SOURCE_SHA;
  const blocked = await qualify(source, gh, storeLine, play);
  if (blocked) return deferReceipt(blocked, play);
  const track = await playClient().readTrack(process.env.PLAY_TRACK);
  const releases = (track?.releases ?? []).filter((release) => release?.name);
  if (releases.length > 0) {
    const previous = await previousSubmission(
      source,
      releases.map((release) => release.name),
      play,
    );
    if (previous) {
      const code = Number(releases.find((release) => release.name === previous).versionCodes?.[0]);
      return save({ outcome: "already-live", version: previous, version_code: code });
    }
  }
  const code = versionCode(
    process.env.READER_ANDROID_VERSION_CODE_BASE,
    process.env.GITHUB_RUN_NUMBER,
  );
  const pkg = gh(`repos/${repository}/contents/apps/capacitor/package.json?ref=${source}`);
  const version = versionName(githubContent(pkg).version, code);
  await save({ outcome: "building", version, version_code: code });
  await appendFile(
    process.env.GITHUB_OUTPUT,
    `ready=true\nversion=${version}\nversion_code=${code}\n`,
  );
}

// The version prepare chose, passed to the later jobs.
function planned(env = process.env) {
  const version = env.PLAY_VERSION;
  const code = Number(env.PLAY_VERSION_CODE);
  need(
    /^\d+\.\d+\.(\d+)$/.exec(version ?? "")?.[1] === String(code),
    "store-version-binding-required",
  );
  return { version, code };
}
async function buildPlan(output) {
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "plan.json"), JSON.stringify(await sourcePlan(), null, 2) + "\n");
}
export const playBinding = (plan, version, code, bytes, env = process.env) => ({
  ...buildBinding(plan, version, bytes, env, play),
  version_code: code,
});
// Runs in the unprivileged build job: no environment, secrets or Google
// token. With no keystore variables, Gradle leaves the release bundle unsigned.
async function packageBuild(output) {
  const plan = await json(join(output, "plan.json"));
  await compareInstalled(process.cwd(), plan.sdkTrust.archives);
  const { version, code } = planned();
  const env = {
    ...process.env,
    MDBASE_ENV: "production",
    GITHUB_TOKEN: "",
    GH_TOKEN: "",
    READER_ANDROID_VERSION_CODE: String(code),
    READER_ANDROID_VERSION_NAME: version,
  };
  const run = (command, args, cwd = ".") =>
    execFileSync(command, args, { cwd, env, stdio: "inherit" });
  run("pnpm", ["rebuild", "--pending"]);
  run("pnpm", ["--filter", "@mdbase-reader/app", "build:production"]);
  run("pnpm", ["web"], "apps/capacitor");
  run("pnpm", ["exec", "cap", "sync", "android"], "apps/capacitor");
  run("./gradlew", ["bundleRelease", "--console=plain"], "apps/capacitor/android");
  const bundle = join(output, "app-release.aab");
  await cp("apps/capacitor/android/app/build/outputs/bundle/release/app-release.aab", bundle);
  const bytes = await readFile(bundle);
  await writeFile(
    join(output, "play-build.json"),
    JSON.stringify(playBinding(plan, version, code, bytes), null, 2) + "\n",
  );
  await writeFile(join(output, "SHA256SUMS"), `${hash(bytes)}  app-release.aab\n`);
}

export const certificateFingerprints = (printed) =>
  [...printed.matchAll(/^\s*SHA256:\s*([0-9A-F]{2}(?::[0-9A-F]{2}){31})\s*$/gm)].map(
    (match) => match[1],
  );
// Signs the unsigned bundle with the upload key and checks that its only
// signer is the expected upload certificate. The keystore exists only for the
// jarsigner call; its password reaches jarsigner through the environment.
export function signBundle(unsigned, signed, env = process.env) {
  const directory = mkdtempSync(join(env.RUNNER_TEMP, "reader-upload-key-"));
  const umask = process.umask(0o077);
  try {
    const keystore = join(directory, "upload.p12");
    writeFileSync(keystore, Buffer.from(env.ANDROID_UPLOAD_KEYSTORE_BASE64 ?? "", "base64"), {
      mode: 0o600,
    });
    execFileSync(
      "jarsigner",
      [
        "-keystore",
        keystore,
        "-storetype",
        "PKCS12",
        "-storepass:env",
        "ANDROID_UPLOAD_KEYSTORE_PASSWORD",
        "-keypass:env",
        "ANDROID_UPLOAD_KEYSTORE_PASSWORD",
        "-signedjar",
        signed,
        unsigned,
        env.ANDROID_UPLOAD_KEY_ALIAS,
      ],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
    process.umask(umask);
  }
  const verified = execFileSync("jarsigner", ["-verify", signed], { encoding: "utf8" });
  need(/^jar verified\.$/m.test(verified), "upload-signature-required");
  const fingerprints = certificateFingerprints(
    execFileSync("keytool", ["-printcert", "-jarfile", signed], { encoding: "utf8" }),
  );
  need(
    fingerprints.length === 1 &&
      fingerprints[0] === (env.ANDROID_UPLOAD_CERT_SHA256 ?? "").trim().toUpperCase(),
    "upload-certificate-required",
  );
}

async function publish(output) {
  const source = process.env.SOURCE_SHA;
  const blocked = await qualify(source, gh, storeLine, play);
  if (blocked) return deferReceipt(blocked, play);
  const plan = await sourcePlan();
  await mkdir(output, { recursive: true });
  await custodyArtifact(output, files, process.env, play);
  assert.deepEqual(await json(join(output, "plan.json")), plan);
  const unsigned = join(output, "app-release.aab");
  const bytes = await readFile(unsigned);
  const { version, code } = planned();
  assert.deepEqual(
    await json(join(output, "play-build.json")),
    playBinding(plan, version, code, bytes),
  );
  need(
    (await readFile(join(output, "SHA256SUMS"), "utf8")) === `${hash(bytes)}  app-release.aab\n`,
    "package-digest-required",
  );
  await save({ version, version_code: code, sha256: hash(bytes), outcome: "qualifying" });
  const producer = plan.sdkTrust.authentication.source;
  const token = process.env.APP_EVIDENCE_GH_TOKEN;
  if (!(await compatible(producer, { token })))
    return save({ outcome: "production-contract-wait" });
  const signed = join(output, "app-release-signed.aab");
  signBundle(unsigned, signed);
  return submitPlay({
    client: playClient(),
    track: process.env.PLAY_TRACK,
    version,
    code,
    bundle: await readFile(signed),
    save,
    guard: async () => {
      const refusal = await qualify(source, gh, storeLine, play);
      need(!refusal, refusal);
      need(await compatible(producer, { token }), "production-contract-wait");
    },
  });
}

async function main() {
  context(process.env, play);
  const [command, output] = process.argv.slice(2);
  if (command === "build-plan") return buildPlan(output);
  if (command === "package") return packageBuild(output);
  if (command === "prepare") return prepare();
  if (command === "publish") return publish(output);
  if (command === "finish") return finish(play);
  throw new Error("unknown-play-store-command");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    await fail(error, play);
  }
}
