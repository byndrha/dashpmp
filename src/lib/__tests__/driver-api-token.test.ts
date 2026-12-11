import { test } from "node:test";
import assert from "node:assert/strict";
import { buatTokenAcak, hashToken } from "../driver-api/token";

test("token acak berbeda tiap kali dan hash-nya tetap", () => {
  const a = buatTokenAcak();
  const b = buatTokenAcak();
  assert.notEqual(a, b);
  assert.equal(a.length, 43);
  assert.equal(hashToken(a), hashToken(a));
  assert.match(hashToken(a), /^[0-9a-f]{64}$/);
});
