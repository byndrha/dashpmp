import { test } from "node:test";
import assert from "node:assert/strict";
import { ambilBearer } from "../driver-api/handler";

test("bearer diambil dari header Authorization", () => {
  assert.equal(ambilBearer("Bearer abc"), "abc");
  assert.equal(ambilBearer("bearer abc"), "abc");
});

test("header kosong, skema lain atau token kosong ditolak", () => {
  assert.equal(ambilBearer(null), null);
  assert.equal(ambilBearer(""), null);
  assert.equal(ambilBearer("Basic abc"), null);
  assert.equal(ambilBearer("Bearer "), null);
});
