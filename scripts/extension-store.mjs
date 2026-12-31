import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  inspectWebstore,
  publishWebstore,
  validateRelease,
} from "../apps/extension/scripts/publish-webstore.mjs";
import { sourcePlan } from "./publisher/publisher.mjs";
import { compareInstalled } from "./publisher/originals.mjs";
import { compatible } from "./publisher/compatibility.mjs";

import {
  repository,
  chromeFailure,
  workflow,
  hash,
  need,
  json,
  gh,
  githubContent,
  versionParts,
  nextVersion,
  reviewBlock,
  context,
  qualify,
  save,
  defer,
  previousSubmission,
  buildBinding,
  custodyArtifact,
  finish,
  fail,
} from "./extension-store-policy.mjs";
export {
  artifactBinding,
  buildBinding,
  compareVersions,
  context,
  nextVersion,
  qualify,
  reviewBlock,
  versionParts,
} from "./extension-store-policy.mjs";
const storeOptions = () => ({
  publisherId: process.env.CWS_PUBLISHER_ID,
  itemId: process.env.CWS_ITEM_ID,
  token: process.env.CWS_ACCESS_TOKEN,
});
async function prepare() {
  const blocked = await qualify(process.env.SOURCE_SHA);
  if (blocked) return defer(blocked);
  const status = await inspectWebstore(storeOptions());
  const queue = reviewBlock(status, process.env.CWS_ITEM_ID);
  if (queue) return save({ outcome: queue });
  const versions = (status.publishedItemRevisionStatus?.distributionChannels ?? []).map(
    (channel) => channel.crxVersion,
  );
  need(versions.length > 0, "existing-store-listing-required");
  const previous = await previousSubmission(process.env.SOURCE_SHA, versions);
  if (previous) return save({ outcome: "already-live", version: previous });
  const tags = gh(`repos/${repository}/git/matching-refs/tags/extension-v`, { pages: true })
    .flat()
    .map((tag) => tag.ref.match(/^refs\/tags\/extension-v(\d+\.\d+\.\d+(?:\.\d+)?)$/)?.[1])
    .filter(Boolean);
  const pkg = gh(
    `repos/${repository}/contents/apps/extension/package.json?ref=${process.env.SOURCE_SHA}`,
  );
  const version = nextVersion(githubContent(pkg).version, [...versions, ...tags]);
  await save({ outcome: "building", version });
  await appendFile(process.env.GITHUB_OUTPUT, `ready=true\nversion=${version}\n`);
}
async function build(output) {
  await mkdir(output, { recursive: true });
  const plan = await sourcePlan();
  await writeFile(join(output, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
}
async function packageBuild(output) {
  const plan = await json(join(output, "plan.json"));
  await compareInstalled(process.cwd(), plan.sdkTrust.archives);
  const packagePath = "apps/extension/package.json";
  const pkg = await json(packagePath);
  versionParts(process.env.EXTENSION_VERSION);
  pkg.version = process.env.EXTENSION_VERSION;
  await writeFile(packagePath, JSON.stringify(pkg, null, 2) + "\n");
  const env = {
    ...process.env,
    MDBASE_ENV: "production",
    GITHUB_TOKEN: "",
    GH_TOKEN: "",
    APP_EVIDENCE_GH_TOKEN: "",
    READER_RELEASE_TOKEN: "",
  };
  execFileSync("pnpm", ["rebuild", "--pending"], { env, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@mdbase-reader/extension", "package"], {
    env,
    stdio: "inherit",
  });
  const archive = join(output, "package.zip");
  await cp(`apps/extension/release/mdbase-reader-${pkg.version}.zip`, archive);
  const bytes = await readFile(archive);
  validateRelease(
    `extension-v${pkg.version}`,
    JSON.parse(execFileSync("unzip", ["-p", archive, "manifest.json"], { encoding: "utf8" })),
  );
  await writeFile(
    join(output, "extension-build.json"),
    JSON.stringify(buildBinding(plan, pkg.version, bytes), null, 2) + "\n",
  );
  await writeFile(join(output, "SHA256SUMS"), `${hash(bytes)}  package.zip\n`);
}
async function publish(output) {
  const blocked = await qualify(process.env.SOURCE_SHA);
  if (blocked) return defer(blocked);
  const plan = await sourcePlan();
  await mkdir(output, { recursive: true });
  await custodyArtifact(output, ["plan.json", "extension-build.json", "SHA256SUMS", "package.zip"]);
  assert.deepEqual(await json(join(output, "plan.json")), plan);
  const archive = await readFile(join(output, "package.zip"));
  const version = process.env.EXTENSION_VERSION;
  assert.deepEqual(
    await json(join(output, "extension-build.json")),
    buildBinding(plan, version, archive),
  );
  need(
    (await readFile(join(output, "SHA256SUMS"), "utf8")) === `${hash(archive)}  package.zip\n`,
    "package-digest-required",
  );
  validateRelease(
    `extension-v${version}`,
    JSON.parse(
      execFileSync("unzip", ["-p", join(output, "package.zip"), "manifest.json"], {
        encoding: "utf8",
      }),
    ),
  );
  await save({ version, sha256: hash(archive), outcome: "qualifying" });
  if (
    !(await compatible(plan.sdkTrust.authentication.source, {
      token: process.env.APP_EVIDENCE_GH_TOKEN,
    }))
  )
    return save({ outcome: "production-contract-wait" });
  const guard = async () => {
    const refusal = await qualify(process.env.SOURCE_SHA);
    need(!refusal, refusal);
    need(
      await compatible(plan.sdkTrust.authentication.source, {
        token: process.env.APP_EVIDENCE_GH_TOKEN,
      }),
      "production-contract-wait",
    );
  };
  return submitTarget({
    version,
    archive,
    itemId: process.env.CWS_ITEM_ID,
    services: {
      status: () => inspectWebstore(storeOptions()),
      guard,
      save,
      reserve: () =>
        gh(`repos/${repository}/git/refs`, {
          method: "POST",
          body: { ref: `refs/tags/extension-v${version}`, sha: plan.sha },
        }),
      release: async () => {
        const directory = join(output, "release");
        const name = `mdbase-reader-${version}.zip`;
        await mkdir(directory);
        await cp(join(output, "package.zip"), join(directory, name));
        await writeFile(join(directory, "SHA256SUMS"), `${hash(archive)}  ${name}\n`);
        await writeFile(
          join(directory, "notes.md"),
          `Built from \`${plan.sha}\` by [run ${process.env.GITHUB_RUN_ID}](https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}) for production.\n\nSHA256: \`${hash(archive)}\`\n`,
        );
        execFileSync(
          "gh",
          [
            "release",
            "create",
            `extension-v${version}`,
            "--repo",
            repository,
            "--verify-tag",
            "--title",
            `Browser extension ${version}`,
            "--notes-file",
            join(directory, "notes.md"),
            "--",
            join(directory, name),
            join(directory, "SHA256SUMS"),
          ],
          {
            env: { ...process.env, GH_TOKEN: process.env.READER_RELEASE_TOKEN },
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
      },
      upload: (callbacks) => publishWebstore({ ...storeOptions(), version, archive, ...callbacks }),
    },
  });
}
// fetchStatus does not identify a draft. A missing submission is never
// evidence that an earlier upload did not happen.
export function storeStatus(status, itemId) {
  need(status?.itemId === itemId, "store-item-binding-required");
  const revision = (value) => {
    if (value == null) return null;
    need(typeof value === "object" && !Array.isArray(value), "store-state-unknown");
    const channels = value.distributionChannels ?? [];
    need(Array.isArray(channels) && channels.length <= 100, "store-state-unknown");
    const versions = channels.map(({ crxVersion }) => {
      versionParts(crxVersion);
      return crxVersion;
    });
    const states = [
      "PENDING_REVIEW",
      "STAGED",
      "REJECTED",
      "CANCELLED",
      "PUBLISHED",
      "PUBLISHED_TO_TESTERS",
    ];
    return { state: states.includes(value.state) ? value.state : "UNKNOWN", versions };
  };
  const upload = status.lastAsyncUploadState;
  for (const flag of [status.warned, status.takenDown])
    need(flag === undefined || typeof flag === "boolean", "store-state-unknown");
  return {
    published: revision(status.publishedItemRevisionStatus),
    submitted: revision(status.submittedItemRevisionStatus),
    last_async_upload:
      upload === undefined
        ? null
        : ["IN_PROGRESS", "SUCCEEDED", "FAILED"].includes(upload)
          ? upload
          : "UNKNOWN",
    warned: status.warned === true,
    taken_down: status.takenDown === true,
    draft_version: "unobservable",
  };
}

export async function submitTarget({ itemId, version, services }) {
  const state = await services.status();
  const queue = reviewBlock(state, itemId);
  if (queue) return services.save({ outcome: queue });
  await services.guard();
  await services.save({ outcome: "reserving" });
  await services.reserve();
  await services.release();
  await services.save({ outcome: "uploading" });
  let started = false;
  let result;
  try {
    result = await services.upload({
      beforeUpload: async () => {
        await services.guard();
        await services.save({ write_started: true });
        started = true;
      },
      beforeSubmit: async () => {
        // publishWebstore has checked the returned item and exact crxVersion.
        await services.save({ uploaded_version: version });
        await services.guard();
      },
    });
  } catch (error) {
    if (started) {
      let snapshot;
      try {
        snapshot = storeStatus(await services.status(), itemId);
      } catch {
        snapshot = "unavailable";
      }
      await services.save({ store_status: snapshot });
    }
    throw error;
  }
  await services.save({ outcome: "submitted", state: result });
}
async function main() {
  context();
  const [command, output] = process.argv.slice(2);
  if (command === "build-plan") return build(output);
  if (command === "package") return packageBuild(output);
  if (command === "prepare") return prepare();
  if (command === "publish") return publish(output);
  if (command === "finish") return finish();
  throw new Error("unknown-extension-store-command");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "status") {
    try {
      context(process.env, { workflow, target: "status-only" });
      const options = storeOptions();
      const snapshot = storeStatus(await inspectWebstore(options), options.itemId);
      console.log(JSON.stringify(snapshot));
    } catch (error) {
      console.error("Store status unavailable.", JSON.stringify(chromeFailure(error)));
      process.exitCode = 1;
    }
  } else {
    try {
      await main();
    } catch (error) {
      await fail(error);
    }
  }
}
