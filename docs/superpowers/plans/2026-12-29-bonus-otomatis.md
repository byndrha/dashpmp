# Bonus Otomatis SO — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hitung bonus kantong es otomatis berdasarkan aturan per mitra saat SO dibuat, baik dari Marketing maupun OO.

**Architecture:** Tabel `DashboardBonusAturan` per tenant menyimpan aturan bonus (3 skema: Reguler, Berjenjang, Complimentary). Pure function `hitungBonus` menghitung bonus dari qty + aturan tanpa side effect. Integrasi ke form Marketing (read-only) dan OO (overridable). UI admin CRUD aturan bonus. Script DDL + migrasi data dari Excel.

**Tech Stack:** TypeScript, Next.js (server actions), MSSQL per tenant, node:test, React (Radix UI/shadcn)

**Spec:** `docs/superpowers/specs/2026-12-29-bonus-otomatis-design.md`

## Global Constraints

- Commit messages dalam Bahasa Indonesia
- Repo GitHub PUBLIK — data mitra jangan di-commit
- Pure function `hitungBonus` tanpa import `@/...` agar testable langsung
- Bonus = kantong gratis (Amount=0) di baris SalesOrderDetail terpisah (ItemID "0110"/"0112"), infrastruktur `createSalesOrderManual` sudah benar — jangan ubah
- Tabel MSSQL `DashboardBonusAturan` per tenant (pola `Dashboard*` yang sudah ada)
- `node:test` + `node:assert/strict` untuk unit test (pola project ini)
- Skema valid: `"REGULER"` | `"BERJENJANG"`; Kategori valid: `"AGEN"` | `"COMPLIMENTARY"`

## Review Focus

1. **qty=0 dengan bonus>0**: Marketing tidak boleh mengirim bonusQty tanpa qty pesanan (guard di `buatPesananMarketingAction`); OO boleh (pure-bonus order sudah didukung `createSalesOrderManual`) — test di Task 1 step 1
2. **TierJSON malformed/kosong**: `hitungBonus` harus return 0 jika TierJSON tidak valid, bukan throw — test di Task 1 step 1
3. **Mitra tanpa aturan bonus**: hitungBonus(qty, null) → 0, UI menampilkan "Tidak ada aturan bonus" — test di Task 1 step 1, UI di Task 3/4
4. **Server-side validation mismatch**: Marketing form mengirim bonusQty yang dihitung client; server harus hitung ulang dan tolak jika tidak cocok — test di Task 3
5. **Complimentary tanpa plat truk (TakeAway)**: TakeAway tidak punya armada → bonus Complimentary = 0 — test di Task 1 step 1

---

### Task 1: Pure function `hitungBonus` + unit tests

**Files:**
- Create: `src/lib/bonus-otomatis.ts`
- Test: `src/lib/__tests__/bonus-otomatis.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `type SkemaBonus = "REGULER" | "BERJENJANG"`
  - `type KategoriBonus = "AGEN" | "COMPLIMENTARY"`
  - `interface TierBerjenjang { batasBawah: number; bonus: number; perKelipatan?: boolean }`
  - `interface AturanBonus { kunci: string; kategori: KategoriBonus; skema: SkemaBonus; minKelipatan: number | null; bonusPerKel: number | null; tpiters: TierBerjenjang[] | null; label: string | null }`
  - `function hitungBonus(qty: number, aturan: AturanBonus | null): number`
  - `function parseTierJSON(json: string | null): TierBerjenjang[]`

- [ ] **Step 1: Write failing tests in `src/lib/__tests__/bonus-otomatis.test.ts`**

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { hitungBonus, parseTierJSON, type AturanBonus } from "../bonus-otomatis";

// Helper
const reguler = (minKelipatan: number, bonusPerKel: number): AturanBonus => ({
  kunci: "BP001", kategori: "AGEN", skema: "REGULER",
  minKelipatan, bonusPerKel, tpiters: null, label: "Test",
});

const berjenjang = (tpiters: AturanBonus["tpiters"]): AturanBonus => ({
  kunci: "BP002", kategori: "AGEN", skema: "BERJENJANG",
  minKelipatan: null, bonusPerKel: null, tpiters, label: "Test",
});

// --- Reguler ---
test("reguler: 180 qty, kelipatan 180, bonus 5 → 5", () => {
  assert.equal(hitungBonus(180, reguler(180, 5)), 5);
});
test("reguler: 360 qty → 10", () => {
  assert.equal(hitungBonus(360, reguler(180, 5)), 10);
});
test("reguler: 179 qty → 0", () => {
  assert.equal(hitungBonus(179, reguler(180, 5)), 0);
});
test("reguler: 200 qty, kelipatan 100, bonus 3 → 6", () => {
  assert.equal(hitungBonus(200, reguler(100, 3)), 6);
});

// --- Berjenjang (data Excel: eko/erwin) ---
test("berjenjang: 49 qty → 0", () => {
  assert.equal(hitungBonus(49, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 0);
});
test("berjenjang: 55 qty → 2", () => {
  assert.equal(hitungBonus(55, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 2);
});
test("berjenjang: 85 qty → 3", () => {
  assert.equal(hitungBonus(85, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 3);
});
test("berjenjang: 100 qty → 5", () => {
  assert.equal(hitungBonus(100, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 5);
});
test("berjenjang: 155 qty → 7 (1×5 + sisa 55≥50 → +2)", () => {
  assert.equal(hitungBonus(155, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 7);
});
test("berjenjang: 280 qty → 13 (2×5 + sisa 80≥80 → +3)", () => {
  assert.equal(hitungBonus(280, berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ])), 13);
});

// --- Edge cases (Review Focus) ---
test("aturan null → 0", () => {
  assert.equal(hitungBonus(100, null), 0);
});
test("qty 0 → 0", () => {
  assert.equal(hitungBonus(0, reguler(180, 5)), 0);
});
test("qty negatif → 0", () => {
  assert.equal(hitungBonus(-10, reguler(180, 5)), 0);
});
test("berjenjang: TierJSON null → 0", () => {
  assert.equal(hitungBonus(100, berjenjang(null)), 0);
});
test("berjenjang: TierJSON empty array → 0", () => {
  assert.equal(hitungBonus(100, berjenjang([])), 0);
});

// --- parseTierJSON ---
test("parseTierJSON: valid JSON", () => {
  const result = parseTierJSON('[{"batasBawah":50,"bonus":2}]');
  assert.deepEqual(result, [{ batasBawah: 50, bonus: 2 }]);
});
test("parseTierJSON: null → []", () => {
  assert.deepEqual(parseTierJSON(null), []);
});
test("parseTierJSON: malformed → []", () => {
  assert.deepEqual(parseTierJSON("{bad"), []);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test src/lib/__tests__/bonus-otomatis.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `hitungBonus` and `parseTierJSON` in `src/lib/bonus-otomatis.ts`**

No `@/` imports. Export the types and two functions. Reguler: `Math.floor(qty / minKelipatan) * bonusPerKel`. Berjenjang: sort tiers descending by `batasBawah`, find the one with `perKelipatan: true` → `Math.floor(qty / batasBawah) * bonus`, remainder matched against lower tiers (first where `remainder >= batasBawah`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test src/lib/__tests__/bonus-otomatis.test.ts`
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/bonus-otomatis.ts src/lib/__tests__/bonus-otomatis.test.ts
git commit -m "feat(bonus): pure function hitungBonus + unit tests

Tiga skema: Reguler (kelipatan), Berjenjang (tier), Complimentary
(sama Reguler tapi key plat truk). Edge cases: null, qty≤0, tier kosong."
```

---

### Task 2: DDL script + query layer + migrasi data

**Files:**
- Create: `scripts/create-bonus-aturan-table.ts`
- Create: `src/lib/queries/bonus-aturan.ts`

**Interfaces:**
- Consumes: `AturanBonus`, `parseTierJSON` from `src/lib/bonus-otomatis.ts`
- Produces:
  - `getAturanBonusByBpId(bpId: string): Promise<AturanBonus | null>` — lookup kategori AGEN
  - `getAturanBonusByKunci(kunci: string): Promise<AturanBonus | null>` — lookup by arbitrary key
  - `getAllAturanBonus(): Promise<AturanBonus[]>` — for admin UI
  - `upsertAturanBonus(input: UpsertBonusAturanInput): Promise<void>`
  - `deleteAturanBonus(kunci: string): Promise<void>`

- [ ] **Step 1: Create DDL script `scripts/create-bonus-aturan-table.ts`**

Follow pattern of `scripts/create-mitra-cadangan-table.ts`: `dotenv/config`, `getPool()`, `IF NOT EXISTS CREATE TABLE DashboardBonusAturan` with columns: `Id INT IDENTITY(1,1) PRIMARY KEY`, `Kunci VARCHAR(64) NOT NULL`, `Kategori VARCHAR(16) NOT NULL`, `Skema VARCHAR(16) NOT NULL`, `MinKelipatan INT NULL`, `BonusPerKel INT NULL`, `TierJSON NVARCHAR(MAX) NULL`, `Label NVARCHAR(128) NULL`, `CONSTRAINT UQ_BonusAturan_Kunci UNIQUE (Kunci)`.

After CREATE TABLE, seed data from Excel master (16 agen + 10 plat Complimentary) using MERGE/INSERT...NOT EXISTS. Data values from spec:

Agen Reguler (Kategori='AGEN', Skema='REGULER'):
- agus: MinKelipatan=180, BonusPerKel=5
- alfan: 180, 5
- anam: 100, 3
- angga: 180, 5
- bagus: 180, 5
- budi: 180, 5
- danang: 180, 5
- doni: 180, 5
- ipul: 180, 5
- muji: 180, 5
- nanang: 100, 3
- riki: 100, 3
- sarno: 180, 5
- wahyu: 180, 5

Agen Berjenjang (Kategori='AGEN', Skema='BERJENJANG'):
- eko: TierJSON='[{"batasBawah":50,"bonus":2},{"batasBawah":80,"bonus":3},{"batasBawah":100,"bonus":5,"perKelipatan":true}]'
- erwin: same TierJSON

Complimentary (Kategori='COMPLIMENTARY', Skema='REGULER'):
- AE 8736 SI: MinKelipatan=120, BonusPerKel=3
- AE 8773 SI: 120, 3
- AE 8882 SI: 120, 3
- AE 9093 YI: 120, 3
- AE 9227 SI: 120, 3
- AE 9308 SI: 120, 3
- AE 9359 SI: 120, 3
- AE 9524 SI: 150, 5
- AE 9545 SI: 120, 3
- AG 8186 SI: 120, 3

Kunci for AGEN: BusinessPartnerID (lookup by name from BusinessPartner table using `SELECT BusinessPartnerID FROM BusinessPartner WHERE Name LIKE '%<name>%'`). Kunci for COMPLIMENTARY: plat truk string.

- [ ] **Step 2: Implement query layer `src/lib/queries/bonus-aturan.ts`**

Import `getPool` from `@/lib/db`, `parseTierJSON` from `@/lib/bonus-otomatis`. Map DB row to `AturanBonus` type. Functions as listed in Produces.

- [ ] **Step 3: Run DDL script on MKEsindo and DemoEsKristal**

Run: `npx tsx scripts/create-bonus-aturan-table.ts`
Switch tenant, run again.

- [ ] **Step 4: Commit**

```bash
git add scripts/create-bonus-aturan-table.ts src/lib/queries/bonus-aturan.ts
git commit -m "feat(bonus): tabel DashboardBonusAturan + query layer + seed data

Script DDL + seed 16 agen + 10 plat Complimentary dari Excel.
Query: getAturanBonusByBpId, getAllAturanBonus, upsert, delete."
```

---

### Task 3: Integrasi Marketing form — bonus otomatis

**Files:**
- Modify: `src/components/pemasaran-app/buat-pesanan-sheet.tsx`
- Modify: `src/app/mkesindo/pemasaran-app/actions.ts`

**Interfaces:**
- Consumes:
  - `hitungBonus(qty, aturan)` from `src/lib/bonus-otomatis.ts`
  - `getAturanBonusByBpId(bpId)` from `src/lib/queries/bonus-aturan.ts`
  - `buatPesananMarketingAction` signature (to add `bonusQty`)
  - `terbitkanSoMarketing` (to pass bonusQty instead of hardcoded 0)
- Produces: updated Marketing form with auto-calculated bonus display, server-side validation

- [ ] **Step 1: Add server action `getAturanBonusMitraAction` in `src/app/mkesindo/pemasaran-app/actions.ts`**

```typescript
export async function getAturanBonusMitraAction(
  businessPartnerId: string
): Promise<ActionResult<AturanBonus | null>>
```

Calls `getAturanBonusByBpId`. Requires marketing session (`requireMarketing()`).

- [ ] **Step 2: Update `buatPesananMarketingAction` input to accept `bonusQty: number`**

Add `bonusQty` to input type. Server-side: fetch aturan via `getAturanBonusByBpId`, compute `hitungBonus(input.qtyKantong, aturan)`, compare with `input.bonusQty` — if mismatch, throw `AppError("Bonus tidak sesuai perhitungan — muat ulang halaman.")`. Guard: `input.qtyKantong === 0 && input.bonusQty > 0` → throw (marketing cannot create pure-bonus orders).

- [ ] **Step 3: Update `terbitkanSoMarketing` to accept and pass `bonusQty`**

Add parameter, pass to `createSalesOrderManual` (replacing hardcoded `0`). Same change in the `confirmKunjunganAction` path that calls `terbitkanSoMarketing` — if kunjungan has pesanan, compute bonus there too.

- [ ] **Step 4: Update `buat-pesanan-sheet.tsx` — fetch aturan + display bonus**

Add state for aturan (fetched alongside harga when mitra changes, using `getAturanBonusMitraAction`). Compute `hitungBonus(qtyAngka, aturan)` client-side. Display below qty input: "Bonus: N kantong" or "Tidak ada aturan bonus". Remove the "Bonus hanya bisa diatur oleh OO" notice. Send `bonusQty` in `buatPesananMarketingAction` call.

- [ ] **Step 5: Verify — open Marketing form in browser, check bonus appears**

Start dev server, navigate to pemasaran-app, open Buat Pesanan for a mitra with aturan. Enter qty, verify bonus line updates live.

- [ ] **Step 6: Commit**

```bash
git add src/components/pemasaran-app/buat-pesanan-sheet.tsx src/app/mkesindo/pemasaran-app/actions.ts
git commit -m "feat(bonus): bonus otomatis di form Marketing

Hitung client-side, validasi server-side, tampil di bawah qty.
Marketing tidak bisa override — bonus otomatis atau 0."
```

---

### Task 4: Integrasi OO form — bonus otomatis dengan override

**Files:**
- Modify: `src/components/dashboard/pemesanan-form-dialog.tsx`
- Modify: `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`

**Interfaces:**
- Consumes:
  - `hitungBonus(qty, aturan)` from `src/lib/bonus-otomatis.ts`
  - `getAturanBonusByBpId(bpId)` from `src/lib/queries/bonus-aturan.ts`
  - `AturanBonus` type
- Produces: OO form with auto-filled bonus + manual override

- [ ] **Step 1: Add `getAturanBonusMitraOoAction` in `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`**

```typescript
export async function getAturanBonusMitraOoAction(
  businessPartnerId: string
): Promise<ActionResult<AturanBonus | null>>
```

Same as Marketing version but requires OO session.

- [ ] **Step 2: Update `pemesanan-form-dialog.tsx` — auto-fill bonus**

When mitra selected, fetch aturan. When qty changes, compute `saranBonus = hitungBonus(qtyNumber, aturan)`. Auto-fill bonus input with `saranBonus` (keep editable). Show label: "Bonus otomatis: N" or "Tidak ada aturan bonus". If user overrides, show: "Diubah dari saran N → M".

- [ ] **Step 3: Verify in browser**

Navigate to Pemesanan page, open Buat Pemesanan, select mitra with aturan. Enter qty, verify bonus auto-fills. Change bonus manually, verify "Diubah" label appears.

- [ ] **Step 4: Commit**

```bash
git add src/components/dashboard/pemesanan-form-dialog.tsx src/app/mkesindo/(dashboard)/pemesanan/actions.ts
git commit -m "feat(bonus): bonus otomatis di form OO (overridable)

Default dari hitungBonus, bisa diubah manual.
Label 'Diubah dari saran N → M' saat di-override."
```

---

### Task 5: UI Admin aturan bonus

**Files:**
- Create: `src/components/dashboard/bonus-aturan-panel.tsx`
- Modify: halaman Pemesanan yang menampung panel ini (kemungkinan `src/app/mkesindo/(dashboard)/pemesanan/page.tsx` atau layout terdekat)
- Modify: `src/app/mkesindo/(dashboard)/pemesanan/actions.ts` (tambah actions CRUD)

**Interfaces:**
- Consumes:
  - `getAllAturanBonus()`, `upsertAturanBonus()`, `deleteAturanBonus()` from `src/lib/queries/bonus-aturan.ts`
  - `AturanBonus`, `TierBerjenjang` types from `src/lib/bonus-otomatis.ts`
- Produces: Admin panel UI (tabel + dialog tambah/edit)

- [ ] **Step 1: Add server actions for CRUD in `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`**

```typescript
export async function getAllAturanBonusAction(): Promise<ActionResult<AturanBonus[]>>
export async function upsertAturanBonusAction(input: UpsertBonusAturanInput): Promise<ActionResult<void>>
export async function deleteAturanBonusAction(kunci: string): Promise<ActionResult<void>>
```

All require appropriate session/role check.

- [ ] **Step 2: Create `bonus-aturan-panel.tsx`**

Client component. Table of aturan: Label, Kategori, Skema, parameter (MinKelipatan×BonusPerKel or tier summary), actions (Edit/Hapus). Dialog for tambah/edit: input Mitra (BusinessPartner select for AGEN, free text for COMPLIMENTARY plat), Skema radio, parameter fields, tier editor for Berjenjang (add/remove rows). Use `confirmasi()` before delete.

- [ ] **Step 3: Mount panel in Pemesanan page**

Add a collapsible section or tab "Aturan Bonus" to the Pemesanan page, visible only to roles with admin/OO access.

- [ ] **Step 4: Verify — open Pemesanan page, test CRUD aturan**

Add a new aturan, edit it, delete it. Check persistence in DB.

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard/bonus-aturan-panel.tsx src/app/mkesindo/(dashboard)/pemesanan/actions.ts
git commit -m "feat(bonus): UI admin aturan bonus di halaman Pemesanan

Tabel daftar + dialog tambah/edit/hapus. Skema Reguler &
Berjenjang, Kategori Agen & Complimentary."
```
