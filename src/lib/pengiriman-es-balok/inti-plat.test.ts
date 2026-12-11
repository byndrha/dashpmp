import { test } from "node:test";
import assert from "node:assert/strict";
import { intiPlat } from "../papan-pengiriman-es-balok-handlers";

test("intiPlat", () => {
  assert.equal(intiPlat("AE 9791 US (sblmnya 9802)"), "AE9791US");
  assert.equal(intiPlat("ae9791us"), "AE9791US");
  assert.equal(intiPlat("S 9283 UH (perbaikan)"), "S9283UH");
  assert.equal(intiPlat("Ambil Sendiri"), "AMBILSENDIRI");
});
