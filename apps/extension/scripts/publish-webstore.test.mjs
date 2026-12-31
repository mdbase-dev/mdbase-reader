import assert from "node:assert/strict";
import { test } from "vitest";
import {
  googleError,
  inspectWebstore,
  publishWebstore,
  validateRelease,
  validateStatus,
} from "./publish-webstore.mjs";

const itemId = "kimdfjefhbfgfecconmaiaaindjccidp";
const publisherId = "01a9bdcf-e8d0-46ba-956d-2ef4dde4dc43";
const manifest = { name: "mdbase Reader", manifest_version: 3, version: "0.3.0" };
const options = {
  itemId,
  publisherId,
  token: "dummy-test-token",
  version: "0.3.0",
  archive: Buffer.from("test"),
};
const status = {
  itemId,
  publishedItemRevisionStatus: { distributionChannels: [{ crxVersion: "0.2.0" }] },
};

function mock(responses) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, opts) => {
      calls.push({ url, ...opts });
      assert.ok(responses.length, "unexpected request");
      const next = responses.shift();
      return { ok: true, json: async () => next };
    },
  };
}

test("status inspection is exactly one GET with no upload or publish", async () => {
  const mocked = mock([status]);
  assert.deepEqual(await inspectWebstore({ ...options, ...mocked }), status);
  assert.equal(mocked.calls.length, 1);
  assert.ok(mocked.calls[0].url.endsWith(":fetchStatus"));
  assert.equal(mocked.calls[0].method, undefined);
});

test("only matching stable production tags can publish", () => {
  assert.equal(validateRelease("extension-v0.3.0", manifest), "0.3.0");
  for (const tag of [
    "extension-v0.3.0-beta.1",
    "extension-v0.2.0",
    "zotero-exporter-v0.3.0",
    "main",
    undefined,
  ]) {
    assert.throws(() => validateRelease(tag, manifest));
  }
  assert.throws(() =>
    validateRelease("extension-v0.3.0", { ...manifest, name: "mdbase Reader (LAB)" }),
  );
});

test("preserves pending submissions and rejects policy issues, old versions and wrong item", () => {
  assert.doesNotThrow(() => validateStatus(status, itemId, "0.3.0"));
  for (const state of ["PENDING_REVIEW", "STAGED", "REJECTED", "CANCELLED", "UNKNOWN"])
    assert.throws(() =>
      validateStatus({ ...status, submittedItemRevisionStatus: { state } }, itemId, "0.3.0"),
    );
  for (const extra of [
    { warned: true },
    { takenDown: true },
    { lastAsyncUploadState: "IN_PROGRESS" },
    { lastAsyncUploadState: "FAILED" },
    { itemId: "other" },
  ])
    assert.throws(() => validateStatus({ ...status, ...extra }, itemId, "0.3.0"));
  for (const version of ["0.2.0", "0.1.9"])
    assert.throws(() => validateStatus(status, itemId, version));
  assert.doesNotThrow(() => validateStatus(status, itemId, "0.10.0"));
  assert.doesNotThrow(() => validateStatus(status, itemId, "0.2.0.1"));
  assert.throws(() =>
    validateStatus(
      {
        ...status,
        publishedItemRevisionStatus: { distributionChannels: [{ crxVersion: "0.2.0.1" }] },
      },
      itemId,
      "0.2.0",
    ),
  );
});

test("raced guards prevent the next store mutation with no retry", async () => {
  for (const boundary of ["beforeUpload", "beforeSubmit"]) {
    const mocked = mock([status, { itemId, crxVersion: "0.3.0", uploadState: "SUCCEEDED" }]);
    await assert.rejects(
      publishWebstore({
        ...options,
        ...mocked,
        [boundary]: async () => {
          throw new Error("exact-main-ci-required");
        },
      }),
      /exact-main-ci-required/,
    );
    assert.equal(mocked.calls.length, boundary === "beforeUpload" ? 1 : 2);
    assert.ok(!mocked.calls.some((call) => call.url.endsWith(":publish")));
  }
});

test("uploads then submits for ordinary review with warnings blocking publication", async () => {
  const m = mock([
    status,
    { itemId, crxVersion: "0.3.0", uploadState: "SUCCEEDED" },
    { itemId, state: "PENDING_REVIEW" },
  ]);
  assert.equal(await publishWebstore({ ...options, ...m }), "PENDING_REVIEW");
  assert.equal(m.calls.length, 3);
  assert.ok(m.calls[1].url.startsWith("https://chromewebstore.googleapis.com/upload/v2/"));
  assert.equal(m.calls[1].body, options.archive);
  assert.deepEqual(JSON.parse(m.calls[2].body), {
    publishType: "DEFAULT_PUBLISH",
    blockOnWarnings: true,
  });
});

test("pending review causes no upload or cancellation", async () => {
  const m = mock([{ itemId, submittedItemRevisionStatus: { state: "PENDING_REVIEW" } }]);
  await assert.rejects(publishWebstore({ ...options, ...m }), /pending review/u);
  assert.equal(m.calls.length, 1);
});

test("polls async uploads before publishing", async () => {
  const m = mock([
    status,
    { itemId, uploadState: "IN_PROGRESS", crxVersion: "0.3.0" },
    { lastAsyncUploadState: "IN_PROGRESS" },
    { lastAsyncUploadState: "SUCCEEDED" },
    { itemId, state: "PENDING_REVIEW" },
  ]);
  let waits = 0;
  assert.equal(
    await publishWebstore({
      ...options,
      ...m,
      sleep: async () => {
        waits++;
      },
    }),
    "PENDING_REVIEW",
  );
  assert.equal(waits, 2);
});

test("slow upload cannot submit an unknown or mismatching version", async () => {
  for (const crxVersion of [undefined, "0.2.9"]) {
    const mocked = mock([
      status,
      { itemId, uploadState: "IN_PROGRESS", crxVersion },
      {
        lastAsyncUploadState: "SUCCEEDED",
        publishedItemRevisionStatus: { distributionChannels: [{ crxVersion: "0.3.0" }] },
      },
    ]);
    await assert.rejects(
      publishWebstore({ ...options, ...mocked, sleep: async () => {} }),
      /crxVersion is unknown|version does not match/u,
    );
    assert.equal(mocked.calls.length, 3);
    assert.ok(!mocked.calls.some((call) => call.url.endsWith(":publish")));
  }
});

test("failed upload never publishes", async () => {
  const m = mock([status, { itemId, uploadState: "FAILED" }]);
  await assert.rejects(publishWebstore({ ...options, ...m }), /Upload did not complete/u);
  assert.equal(m.calls.length, 2);
});

test("a refused submission names the step and Google's reason, without credentials", async () => {
  const m = mock([status, { itemId, uploadState: "SUCCEEDED", crxVersion: "0.3.0" }]);
  const fetchImpl = async (url, opts) => {
    if (url.endsWith(":publish")) {
      return {
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            status: "FAILED_PRECONDITION",
            message: `Permission justification missing.\nToken ${options.token} Bearer ya29.abc-def`,
            details: [
              {
                echoed: options.token,
                warnings: [{ message: "Host permission justification required" }],
              },
            ],
          },
        }),
      };
    }
    return m.fetchImpl(url, opts);
  };
  await assert.rejects(publishWebstore({ ...options, fetchImpl }), (error) => {
    assert.equal(error.httpStatus, 400);
    assert.equal(error.googleStatus, "FAILED_PRECONDITION");
    assert.match(
      error.message,
      /^Web Store submission failed \(HTTP 400: FAILED_PRECONDITION: Permission justification missing\. Token \[redacted\] \[redacted\]: details=/u,
    );
    assert.match(error.message, /Host permission justification required/u);
    assert.ok(!error.message.includes(options.token) && !error.message.includes("ya29"));
    return true;
  });
});

test("nested Google warning details survive redaction and remain bounded", async () => {
  const response = {
    json: async () => ({
      error: {
        status: "FAILED_PRECONDITION",
        details: [
          { token: "hidden", warning: `required ${options.token}`, reason: "x".repeat(20000) },
        ],
      },
    }),
  };
  const message = await googleError(response, options.token);
  assert.ok(message.includes("required [redacted]"));
  assert.ok(!message.includes("hidden") && !message.includes(options.token));
  assert.ok(message.length < 12100 && message.endsWith("[truncated]"));
});

test("non-JSON HTTP error bodies are reported without exposing the access token", async () => {
  const message = await googleError(
    { text: async () => `upstream failure ${options.token}` },
    options.token,
  );
  assert.equal(message, ": upstream failure [redacted]");
});

test("HTTP failures are redacted and never retried", async () => {
  let count = 0;
  await assert.rejects(
    publishWebstore({
      ...options,
      fetchImpl: async () => {
        count++;
        return { ok: false, status: 403, json: async () => ({ secret: options.token }) };
      },
    }),
    (error) => error.message.includes("403") && !error.message.includes(options.token),
  );
  assert.equal(count, 1);
});
