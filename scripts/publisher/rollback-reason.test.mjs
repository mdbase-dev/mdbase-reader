import test from "node:test";
import assert from "node:assert/strict";
import { recoveryFailureReason } from "./rollback.mjs";

test("a recovery refusal names its fixed reason", () => {
  assert.equal(
    recoveryFailureReason(Error("Reader recovery refusal: alias changed during snapshot")),
    "alias changed during snapshot",
  );
});

test("other recovery failures name only their error class", () => {
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  assert.equal(recoveryFailureReason(timeout), "TimeoutError");
  assert.equal(
    recoveryFailureReason(new TypeError("fetch failed https://x.test/?a=b")),
    "TypeError",
  );
  assert.equal(recoveryFailureReason("not an error"), "unknown");
});
