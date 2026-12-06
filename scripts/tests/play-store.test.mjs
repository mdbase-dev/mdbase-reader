import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  certificateFingerprints,
  play,
  playBinding,
  playClient,
  signBundle,
  submitPlay,
  versionCode,
  versionName,
} from "../play-store.mjs";
import { artifactBinding, context, qualify } from "../extension-store-policy.mjs";

const source = "a".repeat(40);
const workflowSha = "b".repeat(40);
const env = {
  GITHUB_REPOSITORY: "mdbase-dev/mdbase-reader",
  GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_RUN_ID: "7",
  GITHUB_SHA: workflowSha,
  GITHUB_WORKFLOW_REF:
    "mdbase-dev/mdbase-reader/.github/workflows/publish-reader-play.yml@refs/heads/main",
  STORE_TARGET: "google-play",
  SOURCE_SHA: source,
  ARTIFACT_ID: "9",
  ARTIFACT_DIGEST: "c".repeat(64),
};

test("only the exact Play workflow on main, first attempt, for google-play", () => {
  context(env, play);
  for (const extra of [
    { GITHUB_REF: "refs/heads/other" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { STORE_TARGET: "extension-chrome" },
    { SOURCE_SHA: "main" },
    {
      GITHUB_WORKFLOW_REF:
        "mdbase-dev/mdbase-reader/.github/workflows/publish-reader-extension.yml@refs/heads/main",
    },
  ])
    assert.throws(() => context({ ...env, ...extra }, play));
  assert.throws(() => context(env));
});

test("version code is base plus run number; version name patches the app version with it", () => {
  assert.equal(versionCode("100", "1"), 101);
  assert.equal(versionCode("100", "57"), 157);
  for (const [base, run] of [
    ["", "1"],
    ["100", "0"],
    ["100", undefined],
    ["-1", "3"],
    ["100", "1.5"],
  ])
    assert.throws(() => versionCode(base, run));
  assert.equal(versionName("0.1.0", 101), "0.1.101");
  assert.equal(versionName("1.4.2", 157), "1.4.157");
  assert.match(versionName("0.1.0", 101), /^\d+\.\d+\.\d+(?:\.\d+)?$/);
  for (const value of ["0.1", "0.1.0-beta.1", "01.2.3", undefined])
    assert.throws(() => versionName(value, 101));
});

function policyFixture(reader, line = "reader-google-play", stopped = false) {
  return {
    lineState: async (_transport, _wait, store) => {
      assert.equal(store, play);
      return { app: line, stopped, app_stopped: false };
    },
    transport: (path) => {
      const content = (value) => ({
        content: Buffer.from(JSON.stringify(value)).toString("base64"),
      });
      if (path.includes("contents/config/app-cd.json")) return content({ reader });
      if (path.includes("contents/config/client-apps.json"))
        return content([
          {
            repository: env.GITHUB_REPOSITORY,
            store_checks: { "google-play": [{ workflow: "ci.yml" }] },
          },
        ]);
      if (path.includes("/compare/")) return { status: "ahead" };
      if (path.includes("/runs?"))
        return {
          workflow_runs: [
            {
              id: 12,
              run_attempt: 1,
              head_sha: source,
              head_branch: "main",
              event: "push",
              path: ".github/workflows/ci.yml",
              status: "completed",
              conclusion: "success",
            },
          ],
        };
      throw new Error(`Unexpected request ${path}`);
    },
  };
}

test("Play qualifies only when ops enrols it with its own workflow and line", async () => {
  const enrolled = {
    repository: env.GITHUB_REPOSITORY,
    ci: "ci.yml",
    store_workflow: {
      "extension-chrome": "publish-reader-extension.yml",
      "google-play": "publish-reader-play.yml",
    },
    store_targets: ["extension-chrome", "google-play"],
  };
  let fixture = policyFixture(enrolled);
  assert.equal(await qualify(source, fixture.transport, fixture.lineState, play), null);
  fixture = policyFixture(enrolled, "reader-google-play", true);
  assert.equal(
    await qualify(source, fixture.transport, fixture.lineState, play),
    "app-line-stopped",
  );
  for (const reader of [
    { ...enrolled, store_targets: ["extension-chrome"] },
    { ...enrolled, store_workflow: "publish-reader-extension.yml" },
    { ...enrolled, store_workflow: { "extension-chrome": "publish-reader-extension.yml" } },
  ]) {
    fixture = policyFixture(reader);
    await assert.rejects(
      qualify(source, fixture.transport, fixture.lineState, play),
      /store-enrollment-required/,
    );
  }
  fixture = policyFixture(enrolled, "reader-extension-chrome");
  await assert.rejects(
    qualify(source, fixture.transport, fixture.lineState, play),
    /store-line-binding-required/,
  );
  // The extension still passes enrolment when ops maps each target to its own
  // workflow; this fixture only has Play's checks, so it stops at those.
  await assert.rejects(qualify(source, fixture.transport), /store-check-policy-required/);
});

test("build artifact binds this run's Play build artifact and the version code", () => {
  const metadata = {
    id: 9,
    expired: false,
    digest: `sha256:${env.ARTIFACT_DIGEST}`,
    name: "reader-play-build-7",
    workflow_run: { id: 7, head_sha: workflowSha },
  };
  const run = {
    id: 7,
    run_attempt: 1,
    head_sha: workflowSha,
    path: ".github/workflows/publish-reader-play.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    repository: { full_name: env.GITHUB_REPOSITORY },
  };
  artifactBinding(metadata, run, env, play);
  assert.throws(() =>
    artifactBinding({ ...metadata, name: "reader-extension-build-7" }, run, env, play),
  );
  assert.throws(() =>
    artifactBinding(
      metadata,
      { ...run, path: ".github/workflows/publish-reader-extension.yml" },
      env,
      play,
    ),
  );
  const binding = playBinding(
    { sha: source, tree: workflowSha, sdkTrust: { authentication: { source } } },
    "0.1.101",
    101,
    Buffer.from("bundle"),
    env,
  );
  assert.equal(binding.target, "google-play");
  assert.equal(binding.version, "0.1.101");
  assert.equal(binding.version_code, 101);
});

function fakeFetch(responses = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const path = url.replace(/^https:\/\/androidpublisher\.googleapis\.com/, "");
    calls.push({ method: options.method, path, options });
    const reply = responses[`${options.method} ${path}`] ?? { status: 200, body: {} };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  };
  return { calls, fetchImpl };
}

test("Play client reads a track in a disposable edit and recognises changes in review", async () => {
  const base = "/androidpublisher/v3/applications/dev.mdbase.reader/edits";
  const { calls, fetchImpl } = fakeFetch({
    [`POST ${base}`]: { status: 200, body: { id: "e1" } },
    [`GET ${base}/e1/tracks/alpha`]: {
      status: 200,
      body: { track: "alpha", releases: [{ name: "0.1.101", versionCodes: ["101"] }] },
    },
    [`DELETE ${base}/e1`]: { status: 204 },
    [`POST ${base}/e1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`]: {
      status: 400,
      body: { error: { code: 400, details: [{ reason: "CHANGES_ALREADY_IN_REVIEW" }] } },
    },
  });
  const client = playClient({ token: "t", packageName: "dev.mdbase.reader", fetchImpl });
  const track = await client.readTrack("alpha");
  assert.equal(track.releases[0].name, "0.1.101");
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    [`POST ${base}`, `GET ${base}/e1/tracks/alpha`, `DELETE ${base}/e1`],
  );
  assert.equal(calls[0].options.headers.authorization, "Bearer t");
  await assert.rejects(client.commit("e1"), (error) => error.inReview === true);
  assert.throws(() => playClient({ token: "t", packageName: "../other" }));
});

function submission({ uploadedCode = 101, commitError, guardFailsAt } = {}) {
  const calls = [];
  const receipts = [];
  let guards = 0;
  const client = {
    insertEdit: async () => {
      calls.push("insert");
      return "e1";
    },
    uploadBundle: async () => {
      calls.push("upload");
      assert.ok(receipts.some((receipt) => receipt.write_started === true));
      return { versionCode: uploadedCode };
    },
    updateTrack: async (edit, track, release) => {
      calls.push(`track:${track}`);
      assert.deepEqual(release, {
        name: "0.1.101",
        versionCodes: ["101"],
        status: "completed",
        releaseNotes: [
          { language: "en-GB", text: "mdbase Reader 0.1.101: fixes and improvements." },
        ],
      });
    },
    commit: async () => {
      calls.push("commit");
      if (commitError) throw commitError;
    },
    deleteEdit: async () => {
      calls.push("delete");
    },
  };
  const run = () =>
    submitPlay({
      client,
      track: "alpha",
      version: "0.1.101",
      code: 101,
      bundle: Buffer.from("signed"),
      guard: async () => {
        calls.push("guard");
        if (++guards === guardFailsAt) throw new Error("exact-main-ci-required");
      },
      save: async (receipt) => {
        receipts.push(receipt);
        if (receipt.outcome) calls.push(receipt.outcome);
      },
    });
  return { calls, receipts, run };
}

test("one edit uploads, sets the completed release and commits after a final guard", async () => {
  const fixture = submission();
  await fixture.run();
  assert.deepEqual(fixture.calls, [
    "guard",
    "uploading",
    "insert",
    "upload",
    "track:alpha",
    "guard",
    "commit",
    "submitted",
  ]);
});

test("changes already in review record pending-review and discard the edit", async () => {
  const fixture = submission({ commitError: Object.assign(new Error("400"), { inReview: true }) });
  await fixture.run();
  assert.deepEqual(fixture.calls.slice(-3), ["commit", "pending-review", "delete"]);
  assert.ok(!fixture.calls.includes("submitted"));
});

test("other failures never commit or retry and discard the edit", async () => {
  for (const options of [
    { uploadedCode: 99 },
    { guardFailsAt: 2 },
    { commitError: new Error("Google Play API request failed (HTTP 500)") },
  ]) {
    const fixture = submission(options);
    await assert.rejects(fixture.run());
    assert.equal(
      fixture.calls.filter((call) => call === "commit").length,
      options.commitError ? 1 : 0,
    );
    assert.equal(fixture.calls.at(-1), "delete");
    assert.ok(!fixture.calls.includes("submitted"));
  }
  const early = submission({ guardFailsAt: 1 });
  await assert.rejects(early.run());
  assert.deepEqual(early.calls, ["guard"]);
});

const java = spawnSync("keytool", ["-help"]).status === 0;
test(
  "upload key signs the bundle and only the expected certificate is accepted",
  { skip: !java },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "reader-play-sign-"));
    try {
      const keystore = join(directory, "test.p12");
      execFileSync("keytool", [
        "-genkeypair",
        "-keystore",
        keystore,
        "-storetype",
        "PKCS12",
        "-storepass",
        "test-only-pass",
        "-alias",
        "upload",
        "-keyalg",
        "RSA",
        "-keysize",
        "2048",
        "-validity",
        "2",
        "-dname",
        "CN=test",
      ]);
      const listed = execFileSync(
        "keytool",
        ["-list", "-v", "-keystore", keystore, "-storepass", "test-only-pass", "-alias", "upload"],
        { encoding: "utf8" },
      );
      const [fingerprint] = certificateFingerprints(listed);
      assert.match(fingerprint, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
      const unsigned = join(directory, "app-release.aab");
      execFileSync("python3", [
        "-c",
        "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],'w'); z.writestr('base/manifest/AndroidManifest.xml','x'); z.close()",
        unsigned,
      ]);
      const temp = join(directory, "runner-temp");
      await mkdir(temp);
      const signingEnv = {
        ...process.env,
        RUNNER_TEMP: temp,
        ANDROID_UPLOAD_KEYSTORE_BASE64: (await readFile(keystore)).toString("base64"),
        ANDROID_UPLOAD_KEYSTORE_PASSWORD: "test-only-pass",
        ANDROID_UPLOAD_KEY_ALIAS: "upload",
        ANDROID_UPLOAD_CERT_SHA256: fingerprint.toLowerCase(),
      };
      signBundle(unsigned, join(directory, "signed.aab"), signingEnv);
      assert.deepEqual(readdirSync(temp), []);
      assert.ok(existsSync(join(directory, "signed.aab")));
      assert.throws(
        () =>
          signBundle(unsigned, join(directory, "other.aab"), {
            ...signingEnv,
            ANDROID_UPLOAD_CERT_SHA256: fingerprint.replace(/^../, "00"),
          }),
        /upload-certificate-required/,
      );
      assert.deepEqual(readdirSync(temp), []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("candidate build job holds no environment, secret, Google token or signing step", async () => {
  const yaml = await readFile(
    new URL("../../.github/workflows/publish-reader-play.yml", import.meta.url),
    "utf8",
  );
  const extension = await readFile(
    new URL("../../.github/workflows/publish-reader-extension.yml", import.meta.url),
    "utf8",
  );
  const job = (name, next) => yaml.split(`\n  ${name}:\n`)[1].split(`\n  ${next}:\n`)[0];
  const build = job("build", "publish");
  const publish = job("publish", "outcome");
  for (const forbidden of [
    "secrets.",
    "vars.",
    "environment:",
    "id-token",
    "PLAY_ACCESS_TOKEN",
    "ANDROID_UPLOAD",
    "google-github-actions",
  ])
    assert.ok(!build.includes(forbidden), forbidden);
  assert.ok(build.includes("--frozen-lockfile --ignore-scripts --ignore-pnpmfile"));
  for (const forbidden of ["pnpm", "gradlew", "candidate/scripts", "working-directory: candidate"])
    assert.ok(!publish.includes(forbidden), forbidden);
  assert.ok(publish.includes("environment: reader-play-production"));
  assert.ok(yaml.includes("options: [google-play]"));
  assert.ok(yaml.includes("group: reader-google-play"));
  assert.ok(yaml.includes("cancel-in-progress: false"));
  assert.ok(yaml.includes("reader-store-google-play-${{ github.run_id }}"));
  assert.ok(yaml.includes("access_token_scopes: https://www.googleapis.com/auth/androidpublisher"));
  const auth = (text) =>
    [...text.matchAll(/google-github-actions\/auth@([0-9a-f]{40})/g)].map((m) => m[1]);
  assert.deepEqual(new Set(auth(yaml)), new Set(auth(extension)));
});
