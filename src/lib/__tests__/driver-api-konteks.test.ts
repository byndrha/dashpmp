import { test } from "node:test";
import assert from "node:assert/strict";
import { eskristalUntukScope, jalankanSebagaiDriver, scopeDriverAktif } from "../driver-api/konteks";

test("scope tenant tambahan dipakai di dalam konteks driver", async () => {
  process.env.TENANT_TAMBAHAN = "demo:demokristal";
  assert.equal(eskristalUntukScope("demokristal"), "demokristal");
  assert.equal(eskristalUntukScope("pmputra"), "mkesindo");
  const dalam = await jalankanSebagaiDriver("demokristal", async () => scopeDriverAktif());
  assert.equal(dalam, "demokristal");
  assert.equal(scopeDriverAktif(), null);
});
