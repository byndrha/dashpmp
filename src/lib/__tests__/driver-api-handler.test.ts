import { test } from "node:test";
import assert from "node:assert/strict";
import { ambilBearer, tokenBerlakuDiSini } from "../driver-api/handler";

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

const driverPmp = { tokenId: "t1", akunId: 7, salesmanId: "DRV-001", nama: "Budi", accountScope: "pmpsby", holdingKode: "pmp" };

test("token holding di luar deployment ini ditolak", () => {
  assert.equal(tokenBerlakuDiSini(driverPmp, ["pmp"]), true);
  assert.equal(tokenBerlakuDiSini({ ...driverPmp, holdingKode: "demo" }, ["pmp"]), false);
  assert.equal(tokenBerlakuDiSini(driverPmp, ["demo"]), false);
});
