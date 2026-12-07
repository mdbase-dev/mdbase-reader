// Data-only intake. Authenticate original SDKs before any candidate dependency executes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  authenticateMember,
  authenticateProduction,
  stagingArchive,
  publicBytes,
  archiveBytes,
} from "./authentication.mjs";
import {
  pinSigner,
  protocolPackage,
  unifiedMembers,
  unifiedRelease,
  unifiedSigner,
} from "./sdk-signer.mjs";
import { parseSdkVersion } from "./sdk-version.mjs";
// The shared UI pin is an exact npm version, beta (0.1.0-beta.N) or plain (0.1.0 on).
export const exactUiVersion = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;
const hash = (bytes, algorithm = "sha256") =>
  createHash(algorithm)
    .update(bytes)
    .digest(algorithm === "sha512" ? "base64" : "hex");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
export const digestNames = ["READER_TRUST_ASSET_SHA256"];
export function protectedHashes(env = process.env) {
  assert.match(
    env.READER_TRUST_ASSET_SHA256 ?? "",
    /^[a-f0-9]{64}$/,
    "protected READER_TRUST_ASSET_SHA256 required",
  );
  return { READER_TRUST_ASSET_SHA256: env.READER_TRUST_ASSET_SHA256 };
}
export function originalMembers(bytes) {
  if (typeof bytes === "string") bytes = readFileSync(bytes);
  return JSON.parse(
    execFileSync(
      "python3",
      ["-B", fileURLToPath(new URL("./archive-members.py", import.meta.url))],
      { input: bytes, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    ),
  );
}
function member(bytes, path) {
  assert(
    originalMembers(bytes).some((m) => m.path === path),
    "missing SDK original",
  );
  return execFileSync("tar", ["-xOzf", "-", `package/${path}`], {
    input: bytes,
    maxBuffer: 128 * 1024 * 1024,
  });
}
async function regular(root, path) {
  assert(
    path.split("/").every((p) => /^[\w.@~-]+$/.test(p) && p !== "." && p !== ".."),
    "unsafe original path",
  );
  const full = join(root, path);
  assert((await lstat(full)).isFile() && (await realpath(full)) === full, "nonregular original");
  return readFile(full);
}
// The SDK's offline-shell build writes mdbase-shell-register.js from a template
// literal. Derive the exact expected bytes from that authenticated generator as
// data (never executed) for Reader's root base. SDK 0.2.9 (Connect b5a8ee62) moved
// the template into offlineShellRegistration(worker, scope); earlier SDKs wrote it
// inline. Exactly one known generator must be present, with no other interpolation.
const shellRegistrationGenerators = [
  {
    source: /^function offlineShellRegistration\(worker, scope\) \{\n {4}return `([^`]*)`;\n\}$/gm,
    values: [
      ["${JSON.stringify(worker)}", '"/mdbase-shell-sw.js"'],
      ["${JSON.stringify(scope)}", '"/"'],
    ],
  },
  {
    source: /^ *await writeFile\(join\(directory, registrationFile\), `([^`]*)`\);$/gm,
    values: [
      ["${JSON.stringify(base + workerFile)}", '"/mdbase-shell-sw.js"'],
      ["${JSON.stringify(base)}", '"/"'],
    ],
  },
];
export function offlineShellRegistration(build) {
  const text = Buffer.from(build).toString("utf8");
  const found = shellRegistrationGenerators.flatMap(({ source, values }) =>
    [...text.matchAll(source)].map(([, template]) => ({ template, values })),
  );
  assert.equal(
    found.length,
    1,
    "exactly one known SDK offline-shell registration generator required",
  );
  let { template, values } = found[0];
  for (const [expression, value] of values) {
    assert(template.includes(expression), "SDK offline-shell registration interpolation missing");
    template = template.split(expression).join(value);
  }
  template = template.replaceAll("\\n", "\n");
  assert(
    !template.includes("${") && !template.includes("\\"),
    "unknown SDK offline-shell registration interpolation or escape",
  );
  return template;
}
export async function installedMembers(root, ignored = new Set()) {
  const rows = [];
  async function walk(dir, prefix = "") {
    for (const name of await readdir(dir)) {
      const path = join(dir, name),
        rel = prefix + name,
        stat = await lstat(path);
      if (ignored.has(rel)) continue; // Installer-only namespace, only if archive owns no member there.
      assert(!stat.isSymbolicLink(), "installed original symlink");
      if (stat.isDirectory()) await walk(path, rel + "/");
      else {
        assert(
          stat.isFile() && stat.size <= 128 * 1024 * 1024 && rows.length < 10000,
          "installed original bound",
        );
        const bytes = await readFile(path);
        rows.push({ path: rel, bytes: bytes.length, sha256: hash(bytes) });
      }
    }
  }
  await walk(root);
  return rows.sort((a, b) => (a.path < b.path ? -1 : 1));
}
export async function productionPin(root) {
  const pkg = await json(join(root, "apps/reader/package.json")),
    spec = pkg.dependencies["@mdbase-dev/sdk"];
  assert.ok(parseSdkVersion(spec), "exact npm SDK required");
  const directory = "packages/connect/vendor",
    pins = [];
  for (const name of await readdir(join(root, directory)))
    if (/^sdk-production-[\w.-]+\.json$/.test(name)) {
      const pin = await json(join(root, directory, name));
      if (pin.version === spec && pin.environment === "production") pins.push(pin);
    }
  assert.equal(pins.length, 1, "unique production SDK pin required");
  const pin = pins[0],
    bytes = await regular(root, directory + "/" + pin.artifact);
  assert.equal(pin.schema, "mdbase-reader/sdk-original/1");
  assert.equal(pin.sha256, hash(bytes), "committed SDK archive mismatch");
  assert.equal(pin.bytes, bytes.length);
  assert.equal(pin.sri, "sha512-" + hash(bytes, "sha512"));
  // The receipt names its signer: legacy originals or the unified publisher's exact version tag.
  const signer = pinSigner(pin);
  assert(signer, "production publication identity");
  return { pin, bytes, spec, signer };
}
const registryTarball = (name, version) =>
  `https://registry.npmjs.org/${name}/-/${name.split("/")[1]}-${version}.tgz`;
const lockBlock = (lock, key) => lock.split(`\n  ${key}:\n`)[1]?.split(/\n {2}[^ ]/)[0];
/** The frozen registry integrity of an exact npm package entry in the pnpm lock. */
export function lockedIntegrity(lock, name, version) {
  const integrity = /resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}/.exec(
    lockBlock(lock, `'${name}@${version}'`) ?? "",
  )?.[1];
  assert(integrity, `frozen ${name}@${version} integrity required`);
  return integrity;
}
// A unified SDK takes its protocol from npm at its own version and bundles
// none; it carries the release record of the candidate it was promoted from.
export function assertUnifiedSdk(manifest, pin) {
  assert.equal(
    manifest.dependencies?.[protocolPackage],
    pin.version,
    "unified SDK must depend on the protocol at its own version",
  );
  assert(
    !manifest.bundleDependencies?.length &&
      !manifest.bundledDependencies?.length &&
      !pin.bundledDependencies?.length,
    "unified SDK must bundle nothing",
  );
  assert(unifiedRelease(manifest, pin.version, pin.sourceCommit), "unified SDK release record");
}
// Every workspace (and the root) that installs a unified member from npm pins
// it at the SDK's release version, frozen at that version in the lock.
async function unifiedMemberPins(root, lock, pin) {
  const integrities = { [protocolPackage]: lockedIntegrity(lock, protocolPackage, pin.version) };
  const spaces = [{ path: ".", pkg: await json(join(root, "package.json")) }];
  for (const space of await workspaces(root)) spaces.push(space);
  for (const name of unifiedMembers.filter((name) => name !== protocolPackage)) {
    let pinned = false;
    for (const { path, pkg } of spaces)
      for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
        const spec = pkg[section]?.[name];
        if (spec === undefined || /^(workspace|link):/.test(spec)) continue;
        assert.equal(
          spec,
          pin.version,
          `${path}: ${name} must be pinned at the SDK release version`,
        );
        const importer = lockBlock(lock, path);
        assert(
          importer?.includes(`'${name}':\n        specifier: ${spec}\n        version: ${spec}`),
          `${path}: frozen ${name} importer`,
        );
        pinned = true;
      }
    assert(pinned, `${name} must be pinned at the SDK release version`);
    integrities[name] = lockedIntegrity(lock, name, pin.version);
  }
  return integrities;
}
async function workspaces(root) {
  const result = [];
  for (const base of ["apps", "packages"])
    for (const name of await readdir(join(root, base))) {
      const path = base + "/" + name;
      try {
        result.push({ path, pkg: await json(join(root, path, "package.json")) });
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  return result;
}
/**
 * Offline SDK intake: the committed receipt and original, the frozen lock and
 * every installed production SDK's name, version, environment and trust. For a
 * unified release, every consumed member (protocol, UI, i18n) is pinned and
 * locked at the SDK's version, and the installed protocol is that release.
 */
export async function sdkIntake(root) {
  const { pin, bytes, spec, signer } = await productionPin(root);
  const lock = (await readFile(join(root, "pnpm-lock.yaml"))).toString();
  assert.equal(lockedIntegrity(lock, "@mdbase-dev/sdk", spec), pin.sri, "frozen SDK integrity");
  const archiveManifest = JSON.parse(member(bytes, "package.json"));
  assert.equal(archiveManifest.name, "@mdbase-dev/sdk", "SDK archive package identity");
  assert.equal(archiveManifest.version, pin.version, "SDK archive package identity");
  const trustModule = member(bytes, "dist/application/packaged-trust.js");
  assert.equal(hash(trustModule), pin.packagedTrustModuleSha256, "SDK packaged trust module");
  const release = JSON.parse(/^const metadata = (\{.*\});$/m.exec(trustModule.toString())?.[1]);
  assert.equal(release.environment, "production", "SDK packaged environment");
  assert.equal(release.cpOrigin, pin.trust.cpOrigin, "SDK packaged trust");
  assert.equal(release.logOrigin, pin.trust.logOrigin, "SDK packaged trust");
  assert.equal(release.assetSha256, pin.trust.sha256, "SDK packaged trust");
  const members = signer === unifiedSigner ? await unifiedMemberPins(root, lock, pin) : {};
  if (signer === unifiedSigner) assertUnifiedSdk(archiveManifest, pin);
  const importers = [];
  for (const { path, pkg } of await workspaces(root)) {
    if (!pkg.dependencies?.["@mdbase-dev/sdk"]) continue;
    assert.equal(pkg.dependencies["@mdbase-dev/sdk"], spec, "SDK peer pin mismatch");
    assert(
      lockBlock(lock, path)?.includes(
        `'@mdbase-dev/sdk':\n        specifier: ${spec}\n        version: ${spec}`,
      ),
      "frozen SDK peer importer",
    );
    const installed = await realpath(join(root, path, "node_modules/@mdbase-dev/sdk"));
    const manifest = await json(join(installed, "package.json"));
    assert.equal(manifest.name, "@mdbase-dev/sdk", `${path}: installed SDK name`);
    assert.equal(manifest.version, pin.version, `${path}: installed SDK version`);
    assert(
      trustModule.equals(await readFile(join(installed, "dist/application/packaged-trust.js"))),
      `${path}: installed SDK environment/trust differs from the original`,
    );
    if (signer === unifiedSigner) {
      const protocol = await json(join(installed, "../connect-protocol/package.json"));
      assert.equal(protocol.name, protocolPackage, `${path}: installed protocol`);
      assert.equal(protocol.version, pin.version, `${path}: installed protocol version`);
    }
    importers.push(path);
  }
  assert(importers.length, "no workspace installs the production SDK");
  return { pin, signer, members, importers };
}
export async function compareInstalled(root, archives, { fetchImpl = fetch } = {}) {
  const spaces = await workspaces(root);
  for (const archive of Object.values(archives)) {
    const bytes = archive.path.startsWith("https:")
      ? await archiveBytes(archive.path, fetchImpl)
      : await regular(root, archive.path);
    assert.equal(hash(bytes), archive.sha256, "comparison archive changed");
    const members = originalMembers(bytes),
      owns = (path) => members.some((m) => m.path === path || m.path.startsWith(path + "/"));
    const ignored = !owns("node_modules")
      ? new Set(["node_modules"])
      : !owns("node_modules/.bin")
        ? new Set(["node_modules/.bin"])
        : new Set();
    for (const { path, pkg } of spaces)
      if (pkg.dependencies?.[archive.via ?? archive.name]) {
        // A dependency of an installed original resolves beside it (pnpm's virtual store).
        const owner =
          archive.via && (await realpath(join(root, path, "node_modules", archive.via)));
        const installed = await realpath(
          owner
            ? join(owner, relative(archive.via, archive.name))
            : join(root, path, "node_modules", archive.name),
        );
        assert(!relative(root, installed).startsWith(".."), "installed originals outside checkout");
        assert.deepEqual(
          await installedMembers(installed, ignored),
          members,
          "ALL installed originals differ: " + path + "/" + archive.name,
        );
      }
  }
}
export async function loadOriginals({
  target,
  repoRoot,
  hashes,
  installed = false,
  fetchImpl = fetch,
  authenticate = authenticateProduction,
  stage = stagingArchive,
  authenticateNpmMember = authenticateMember,
}) {
  assert(["production", "staging"].includes(target));
  protectedHashes(hashes);
  const { pin, bytes: production, spec, signer } = await productionPin(repoRoot);
  const unified = signer === unifiedSigner;
  const lockBytes = await readFile(join(repoRoot, "pnpm-lock.yaml")),
    lock = lockBytes.toString();
  // A unified release's members come from npm at the SDK's version, signed by the same tag run and source.
  const members = {};
  if (unified) {
    assertUnifiedSdk(JSON.parse(member(production, "package.json")), pin);
    for (const [name, integrity] of Object.entries(await unifiedMemberPins(repoRoot, lock, pin)))
      members[name] = await authenticateNpmMember(name, pin, integrity, { fetchImpl });
  }
  const auth = await authenticate(pin, production, { fetchImpl });
  const archives = {};
  const productionPath = "packages/connect/vendor/" + pin.artifact;
  const sdkEntry = lock.split(`\n  '@mdbase-dev/sdk@${spec}':\n`)[1]?.split(/\n {2}[^ ]/)[0];
  assert(sdkEntry?.includes(`resolution: {integrity: ${pin.sri}}`), "frozen SDK integrity");
  const sdkImporters = [];
  for (const { path, pkg } of await workspaces(repoRoot))
    if (pkg.dependencies?.["@mdbase-dev/sdk"]) {
      assert.equal(pkg.dependencies["@mdbase-dev/sdk"], spec, "SDK peer pin mismatch");
      assert(
        lock
          .split(`\n  ${path}:\n`)[1]
          ?.split(/\n {2}[^ ]/)[0]
          ?.includes(`'@mdbase-dev/sdk':\n        specifier: ${spec}\n        version: ${spec}`),
        "frozen SDK peer importer",
      );
      sdkImporters.push(path);
    }
  let bytes = production,
    authentication = auth,
    sdkPath = productionPath;
  if (target === "staging") {
    const verified = await stage(pin, { fetchImpl });
    bytes = verified.bytes;
    authentication = verified.authentication;
    sdkPath = verified.path;
    assert.equal(authentication.source, pin.sourceCommit, "staging producer mismatch");
    assert.match(
      sdkPath,
      /^https:\/\/github.com\/mdbase-dev\/mdbase-connect\/releases\/download\/sdk-v[\w.-]+\/sdk-staging.tgz$/,
    );
  }
  archives.sdk = {
    name: "@mdbase-dev/sdk",
    path: sdkPath,
    bytes: bytes.length,
    sha256: hash(bytes),
    sri: "sha512-" + hash(bytes, "sha512"),
  };
  const pkg = await json(join(repoRoot, "apps/reader/package.json")),
    version = pkg.dependencies["@mdbase-dev/ui"];
  assert.match(version, exactUiVersion);
  const uiEntry = lock.split(`\n  '@mdbase-dev/ui@${version}':\n`)[1]?.split(/\n {2}[^ ]/)[0];
  const integrity = /resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}/.exec(
    uiEntry ?? "",
  )?.[1];
  assert(integrity, "frozen UI integrity required");
  if (unified) {
    assert.equal(version, pin.version, "UI must be pinned at the SDK release version");
    assert.equal(integrity, members["@mdbase-dev/ui"].integrity, "UI frozen integrity");
  }
  const uiPath = `https://registry.npmjs.org/@mdbase-dev/ui/-/ui-${version}.tgz`,
    ui = await publicBytes(uiPath, fetchImpl);
  assert.equal("sha512-" + hash(ui, "sha512"), integrity, "UI frozen archive integrity");
  archives.ui = { name: "@mdbase-dev/ui", path: uiPath, sha256: hash(ui) };
  if (unified) {
    // The registry bytes the lock and provenance already bound. The protocol
    // installs as the SDK's own dependency, so it is compared there.
    for (const [key, name, via] of [
      ["protocol", protocolPackage, "@mdbase-dev/sdk"],
      ["i18n", "@mdbase-dev/i18n", undefined],
    ]) {
      const path = registryTarball(name, pin.version),
        bytes = await publicBytes(path, fetchImpl);
      assert.equal("sha512-" + hash(bytes, "sha512"), members[name].integrity, `${name} archive`);
      archives[key] = { name, path, sha256: hash(bytes), ...(via ? { via } : {}) };
    }
  }
  const publication = (await json(join(repoRoot, "config/sdk-publication.json"))).sdkPublication;
  const trust = publication.environments[target],
    provenance = JSON.parse(member(bytes, "dist/native/provenance.json"));
  const manifest = JSON.parse(member(bytes, "package.json"));
  assert.equal(manifest.name, trust.package);
  assert.equal(manifest.version, pin.version);
  // Every unified environment takes the protocol release from npm and bundles nothing.
  if (unified) assertUnifiedSdk(manifest, pin);
  assert.equal(provenance.schema, "mdbase-sdk/npm-publication/1");
  assert.equal(provenance.commit, pin.sourceCommit);
  assert.equal(provenance.environment, target);
  assert.deepEqual(provenance.trust, trust);
  const module = member(bytes, "dist/application/packaged-trust.js");
  const literal = /^const metadata = (\{.*\});$/m.exec(module.toString());
  assert(literal, "packaged trust literal");
  const release = JSON.parse(literal[1]);
  assert.equal(release.environment, target);
  assert.equal(release.cpOrigin, trust.cpOrigin);
  assert.equal(release.logOrigin, trust.logOrigin);
  assert.deepEqual(release.source, {
    repository: "mdbase-dev/mdbase-connect",
    commit: trust.sourceCommit,
    version: trust.sourceVersion,
  });
  for (const digest of [
    release.assetSha256,
    trust.sha256,
    hash(await regular(repoRoot, `config/next-trust/${target}.json`)),
  ])
    assert.equal(digest, hashes.READER_TRUST_ASSET_SHA256, "protected trust hash mismatch");
  const assetPins = JSON.parse(member(bytes, "dist/application/asset-pins.json")),
    nativeAssets = {};
  assert.deepEqual(assetPins.runtime, provenance.runtime);
  for (const [name, pin] of [
    ["runtime.wasm", assetPins.runtime],
    ["sqlite3.wasm", assetPins.sqlite],
    ["sqlite3.js", assetPins.sqlite.initializer],
  ]) {
    const original = member(bytes, "dist/native/" + name);
    assert.equal(pin.sha256, hash(original));
    assert.equal(pin.bytes, original.length);
    nativeAssets[name] = { sha256: hash(original), bytes: original.length };
  }
  const runtime = member(bytes, "dist/offline-shell-worker.js")
    .toString()
    .replace(/\n\/\/# sourceMappingURL=.*$/m, "");
  const registration = offlineShellRegistration(member(bytes, "dist/offline-shell-build.js"));
  const offlineShell = {
    runtime: { bytes: Buffer.byteLength(runtime), sha256: hash(runtime) },
    registration: { bytes: Buffer.byteLength(registration), sha256: hash(registration) },
  };
  if (installed) await compareInstalled(repoRoot, archives, { fetchImpl });
  return {
    environment: target,
    release,
    nativeAssets,
    offlineShell,
    archives,
    authentication,
    ...(unified ? { members: Object.values(members) } : {}),
    lockSha256: hash(lockBytes),
    protectedHashes: hashes,
    production: { path: productionPath, sri: pin.sri, version: spec },
    sdkImporters,
    trust,
    appOrigin:
      target === "production"
        ? "https://reader.mdbase.dev"
        : "https://staging.mdbase-reader.pages.dev",
  };
}
