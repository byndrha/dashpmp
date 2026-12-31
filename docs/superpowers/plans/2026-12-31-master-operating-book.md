# Master Operating Book Rev 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halaman `/mkesindo/operasional` dengan 5 panel audit harian (UE, Stok, KPI Orang, Daily Report, KPI Pengiriman) yang mengonsumsi data produksi dan pengiriman existing.

**Architecture:** Server Components membaca data via query functions baru + existing, disajikan sebagai 5 collapsible panel dalam satu halaman. Satu tabel MSSQL baru (`DashboardAuditStokShift`) untuk input stok aktual, sisanya read-only dari data existing.

**Tech Stack:** Next.js (App Router), React Server Components, server actions, MSSQL via `@/lib/db`, Tailwind CSS, Lucide icons.

**Spec:** `docs/superpowers/specs/2026-12-31-master-operating-book-design.md`

## Global Constraints

- Konversi ekivalen: 5KG kantong × 0.5 = ekivalen 10KG.
- Tanggal usaha mengikuti 14:00 WIB rollover (`getBusinessDateWithRollover`).
- Shift window "work": Shift 1 (07:00–14:59), Shift 2 (15:00–22:59), Shift 3 (23:00–06:59).
- Semua query MSSQL via `getPool()` dari `@/lib/db`.
- Soft-delete: `WHERE IsDeleted = 0` pada semua query.
- Sidebar menu: "Audit Operasional" di kelompok "Operasional", di bawah "Laporan".
- Commit messages dalam Bahasa Indonesia.
- Repo publik: jangan commit data mitra.
- MKEsindo scope saja.

## Review Focus

1. **WBP/LWBP boundary:** JamPanen "17:00" harus masuk WBP, "16:59" harus LWBP. Satu batch bisa tepat di boundary — test bahwa `>=` "17:00" dan `<= "22:00"` (string comparison) benar karena JamPanen adalah VARCHAR(5) "HH:mm".
2. **Stok formula race condition:** Saat Op Officer buka form audit, pallet bisa berubah sebelum submit. StokFormula harus di-snapshot saat INSERT, bukan saat render halaman.
3. **Mesin mati tetap masuk benchmark:** Query benchmark tidak boleh filter `Status = 'Aktif'` — semua mesin `IsDeleted = 0` masuk.
4. **ExpeditionID Take Away:** '014' dan '015' harus exact match, bukan LIKE atau partial — test dengan ExpeditionID '0140' (tidak boleh match).
5. **Bulan tanpa shift data:** Daily Report untuk hari tanpa data harus tampil baris kosong (dash), bukan skip — tabel selalu 1–31 (atau 28/29/30 sesuai bulan).

---

### Task 1: Query Functions — Modul A (UE/WBP/LWBP) + Benchmark

**Files:**
- Create: `src/lib/queries/operasional-ue.ts`
- Test: `src/lib/__tests__/operasional-ue.test.ts`

**Interfaces:**
- Consumes: `getMesinList()` dari `produksi-mesin.ts` (returns `MesinRow[]` with `kapasitasProduksiPerHari`), `getPool()` dari `@/lib/db`
- Produces:
  - `getBenchmarkProduksi(): Promise<{ mesinList: { mesinId: number; nama: string; kapasitas: number }[]; totalBenchmark: number }>`
  - `getUEHarian(tanggalUsaha: string): Promise<{ perMesin: { mesinId: number; nama: string; kapasitas: number; produksiWBP: number; produksiLWBP: number; total: number; ue: number }[]; totalWBP: number; totalLWBP: number; totalProduksi: number; benchmark: number; ueKeseluruhan: number }>`

- [ ] **Step 1: Write failing test for `getBenchmarkProduksi`**

```typescript
// src/lib/__tests__/operasional-ue.test.ts
import { hitungWBPLWBP } from "../queries/operasional-ue";

describe("hitungWBPLWBP", () => {
  test("17:00 masuk WBP", () => {
    expect(hitungWBPLWBP("17:00")).toBe("WBP");
  });
  test("16:59 masuk LWBP", () => {
    expect(hitungWBPLWBP("16:59")).toBe("LWBP");
  });
  test("22:00 masuk WBP", () => {
    expect(hitungWBPLWBP("22:00")).toBe("WBP");
  });
  test("22:01 masuk LWBP", () => {
    expect(hitungWBPLWBP("22:01")).toBe("LWBP");
  });
  test("07:00 masuk LWBP", () => {
    expect(hitungWBPLWBP("07:00")).toBe("LWBP");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/__tests__/operasional-ue.test.ts --no-coverage`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `operasional-ue.ts`**

Export pure function `hitungWBPLWBP(jamPanen: string): "WBP" | "LWBP"` — WBP = "17:00" to "22:00" inclusive (string compare `>=` and `<=` works because HH:mm format is lexicographically correct).

Export `getBenchmarkProduksi()`: call `getMesinList()`, sum `kapasitasProduksiPerHari` across ALL machines (no status filter — dead machines count).

Export `getUEHarian(tanggalUsaha: string)`: query `DashboardProduksiBatch` grouped by MesinID for the given TanggalLabel, join `DashboardProduksiPalletPosisi` for Varian. For each batch row, classify JamPanen as WBP/LWBP. Convert 5KG qty × 0.5. Return per-mesin breakdown + totals + UE percentage.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/__tests__/operasional-ue.test.ts --no-coverage`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/queries/operasional-ue.ts src/lib/__tests__/operasional-ue.test.ts
git commit -m "feat(operasional): query UE harian + benchmark dinamis + WBP/LWBP"
```

---

### Task 2: Tabel `DashboardAuditStokShift` + Query Stok Formula + Server Action Input

**Files:**
- Create: `src/lib/queries/operasional-audit-stok.ts`
- Create: `src/app/mkesindo/(dashboard)/operasional/actions.ts`
- Test: `src/lib/__tests__/operasional-audit-stok.test.ts`

**Interfaces:**
- Consumes: `getPool()`, `getNaiveWibNow()` dari `@/lib/business-date`
- Produces:
  - `hitungStokFormulaPerVarian(): Promise<{ stok10KG: number; stok5KG: number }>` — live sum dari pallet batches, terpisah per varian
  - `getAuditStokHarian(tanggalUsaha: string): Promise<AuditStokShiftRow[]>` — 3 baris (shift 1/2/3), termasuk formula + aktual + selisih
  - `simpanAuditStokAktual(input: { tanggalUsaha: string; shift: ShiftNumber; stokAktual10KG: number; stokAktual5KG: number; catatan?: string }, akunId: number): Promise<void>` — server action di `actions.ts`

- [ ] **Step 1: Write DDL script comment documenting the table**

```sql
-- DashboardAuditStokShift: audit stok per shift, terpisah 10KG dan 5KG
CREATE TABLE DashboardAuditStokShift (
  AuditStokShiftID INT IDENTITY(1,1) PRIMARY KEY,
  TanggalUsaha DATE NOT NULL,
  Shift TINYINT NOT NULL,
  StokFormula10KG DECIMAL(18,2) NOT NULL,
  StokAktual10KG DECIMAL(18,2) NULL,
  StokFormula5KG DECIMAL(18,2) NOT NULL,
  StokAktual5KG DECIMAL(18,2) NULL,
  AkunID INT NULL,
  CatatanAudit NVARCHAR(500) NULL,
  CreatedDate DATETIME NOT NULL DEFAULT GETDATE(),
  ModifiedDate DATETIME NULL,
  IsDeleted BIT NOT NULL DEFAULT 0,
  CONSTRAINT UQ_AuditStokShift UNIQUE (TanggalUsaha, Shift)
);
```

Include this DDL as a comment at the top of `operasional-audit-stok.ts`. Table must be created manually on the server before testing.

- [ ] **Step 2: Write failing test for `hitungStokFormulaPerVarian`**

```typescript
// Minimal: test that the function signature exists and returns the right shape
import type { StokFormulaPerVarian } from "../queries/operasional-audit-stok";

test("StokFormulaPerVarian has stok10KG and stok5KG", () => {
  const shape: StokFormulaPerVarian = { stok10KG: 0, stok5KG: 0 };
  expect(shape).toHaveProperty("stok10KG");
  expect(shape).toHaveProperty("stok5KG");
});
```

- [ ] **Step 3: Implement `operasional-audit-stok.ts`**

`hitungStokFormulaPerVarian()`: query `DashboardProduksiBatch b JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID WHERE b.IsDeleted = 0 AND b.SisaQty10KG > 0`, grouped by `p.Varian`. Return `{ stok10KG, stok5KG }` — 5KG stays in 5KG units (not converted).

`getAuditStokHarian(tanggalUsaha)`: SELECT from `DashboardAuditStokShift` for all 3 shifts. For shifts without a row, return null aktual values. Compute selisih client-side.

`simpanAuditStokAktual`: UPSERT into `DashboardAuditStokShift`. On INSERT, snapshot `StokFormula10KG` and `StokFormula5KG` by calling `hitungStokFormulaPerVarian()` at that moment (not from page render). On UPDATE (row exists, aktual was null), update aktual + catatan + ModifiedDate.

- [ ] **Step 4: Implement server action in `actions.ts`**

Wrap `simpanAuditStokAktual` with auth check (`getServerSession`), call `revalidatePath`.

- [ ] **Step 5: Run test**

Run: `npx jest src/lib/__tests__/operasional-audit-stok.test.ts --no-coverage`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/lib/queries/operasional-audit-stok.ts src/app/mkesindo/(dashboard)/operasional/actions.ts src/lib/__tests__/operasional-audit-stok.test.ts
git commit -m "feat(operasional): tabel audit stok shift + query formula per varian + action input"
```

---

### Task 3: Query Functions — Modul C (KPI Orang) + Modul D (Daily Report)

**Files:**
- Create: `src/lib/queries/operasional-kpi-orang.ts`
- Create: `src/lib/queries/operasional-daily-report.ts`

**Interfaces:**
- Consumes: `getQtyRecapForShift` dari `aktivitas-produksi.ts`, `getAuditStokHarian` dari Task 2, `getLaporanShiftDetail` dari `laporan-shift-detail.ts`, `getBenchmarkProduksi` dari Task 1
- Produces:
  - `getKPIOrangHarian(tanggalUsaha: string): Promise<KPIShiftCard[]>` — maks 3 kartu (per shift: tim, staf, produksi, kerusakan, denda, selisih, aiSummary)
  - `getKPIOrangBulanan(bulan: string): Promise<KPIOrangBulananRow[]>` — akumulasi per orang selama bulan, diurutkan UE terendah
  - `getDailyReport(bulan: string): Promise<DailyReportRow[]>` — 1 baris per tanggal (28–31 baris), kolom: produksi, UE, stokAwal, stokAkhir, selisih, pengiriman, kerusakan

- [ ] **Step 1: Implement `operasional-kpi-orang.ts`**

`getKPIOrangHarian`: for each shift 1/2/3 on tanggalUsaha, fetch `LaporanShiftDetail` data (tim, staf, produksi, kerusakan, denda). Join with `getAuditStokHarian` for selisih. Generate `aiSummary` string using rule-based template:
- UE shift > 100% → "Produksi melebihi target"
- UE shift < 70% → "Produksi di bawah standar"
- Selisih stok > 2% of formula → "Selisih stok perlu investigasi"
- Total kerusakan > 50 → "Kerusakan tinggi: [breakdown]"

`getKPIOrangBulanan`: iterate all business dates in the month, aggregate per `stafOperasionalAkunId`. Use a single batch query for efficiency (not 31 × getLaporanShiftDetail calls). Query `DashboardAktivitasProduksiShift` directly for the month range, grouped by `AkunID` (the staf who was on shift). Join audit stok for selisih sum.

- [ ] **Step 2: Implement `operasional-daily-report.ts`**

`getDailyReport`: for the given month (YYYY-MM), query production totals per TanggalLabel, join benchmark for UE, join stok snapshots for awal/akhir, join audit for selisih, count DO for pengiriman total. Return array of 28–31 rows (one per calendar day of the month). Days without data get null values (UI shows dash).

- [ ] **Step 3: Commit**

```bash
git add src/lib/queries/operasional-kpi-orang.ts src/lib/queries/operasional-daily-report.ts
git commit -m "feat(operasional): query KPI orang harian+bulanan + daily report bulanan"
```

---

### Task 4: Query Functions — Modul E (KPI Pengiriman)

**Files:**
- Create: `src/lib/queries/operasional-pengiriman.ts`

**Interfaces:**
- Consumes: `getPool()`, `DashboardArmada` table, ERP `DeliveryOrder` + `DeliveryOrderDetail` + `ExpeditionDetail` tables
- Produces:
  - `getKPIPengirimanHarian(tanggalUsaha: string): Promise<{ perArmada: ArmadaKPIRow[]; takeAwayTotal: number; distribusiTotal: number; takeAwayPersen: number; distribusiPersen: number; sinyalKeputusan: string }>`
  - `getKPIPengirimanBulanan(bulan: string): Promise<{ perArmada: ArmadaBulananRow[]; ringkasan: RingkasanBulanan }>`

- [ ] **Step 1: Implement `operasional-pengiriman.ts`**

**Load Factor harian per armada:**
Query `DeliveryOrder` for TransDate matching tanggalUsaha (use 14:00 WIB rollover convention — `TransDate` is naive WIB), join `DeliveryOrderDetail` for qty, join `ExpeditionDetail` → `DashboardArmada` for `KapasitasMaks`. Group by armada.

**Take Away vs Distribusi:**
Classify by `ExpeditionID`: '014' or '015' = Take Away, else Distribusi. Sum `DeliveryOrderDetail.Qty` per category.

**UE Armada Bulanan:**
Count distinct `TransDate` per armada for the month, divide by calendar days in month.

**Decision support string:**
Average load factor < 80% → "Kapasitas armada masih longgar — pertimbangkan tambah mesin produksi"
Average load factor > 90% → "Armada mendekati penuh — pertimbangkan tambah armada"
Otherwise → "Utilisasi armada seimbang"

- [ ] **Step 2: Commit**

```bash
git add src/lib/queries/operasional-pengiriman.ts
git commit -m "feat(operasional): query KPI pengiriman + load factor + take away vs distribusi"
```

---

### Task 5: Halaman + 5 Panel UI

**Files:**
- Create: `src/app/mkesindo/(dashboard)/operasional/page.tsx`
- Create: `src/components/operasional/panel-ue.tsx`
- Create: `src/components/operasional/panel-audit-stok.tsx`
- Create: `src/components/operasional/panel-kpi-orang.tsx`
- Create: `src/components/operasional/panel-daily-report.tsx`
- Create: `src/components/operasional/panel-kpi-pengiriman.tsx`
- Modify: `src/components/dashboard/sidebar-nav.tsx` (add menu item)

**Interfaces:**
- Consumes: semua query functions dari Task 1–4, server action dari Task 2

- [ ] **Step 1: Add sidebar menu entry**

Di `URUTAN_MODUL` array di `sidebar-nav.tsx`, tambahkan `["Audit Operasional", "Operasional"]` setelah `["Laporan", "Operasional"]`.

- [ ] **Step 2: Create page.tsx**

Server Component. Date selector di header (default: hari ini WIB via `getReportShift("work")`). Panggil semua query functions dengan tanggal dari searchParams. Render 5 panel components. Gunakan pola existing: `KELAS_HALAMAN` untuk data-awal-halaman (lihat dashboard shell redesign memory).

- [ ] **Step 3: Implement `panel-ue.tsx`**

Client component (untuk expand/collapse). Props: data dari `getUEHarian`. Tabel per mesin + baris total. Conditional color: UE < 70% = merah, 70-90% = kuning, > 90% = hijau.

- [ ] **Step 4: Implement `panel-audit-stok.tsx`**

Client component. Props: data dari `getAuditStokHarian` + server action ref. 3 baris tabel (shift 1/2/3). Tombol "Input Stok Aktual" membuka dialog form dengan fields: Stok Aktual 10KG, Stok Aktual 5KG, Catatan. Submit calls server action. Selisih coloring: negatif = merah, 0 = hijau, positif = kuning.

- [ ] **Step 5: Implement `panel-kpi-orang.tsx`**

Client component. Toggle harian/bulanan. Mode harian: kartu per shift. Mode bulanan: tabel per orang. AI Summary sebagai teks kecil di bawah metrik.

- [ ] **Step 6: Implement `panel-daily-report.tsx`**

Client component. Bulan selector. Tabel 28–31 baris. Baris rangkuman di bawah. Conditional formatting pada kolom UE.

- [ ] **Step 7: Implement `panel-kpi-pengiriman.tsx`**

Client component. Tabel per armada + panel ringkasan Take Away vs Distribusi. Indikator keputusan sebagai banner berwarna di atas tabel.

- [ ] **Step 8: Test di browser**

Start dev server, navigate ke `/mkesindo/operasional`. Verifikasi:
- Semua 5 panel render tanpa error
- Date selector mengubah data
- Expand/collapse bekerja
- Input stok aktual dialog opens dan submits
- Angka UE, stok formula, pengiriman masuk akal vs data yang ada

- [ ] **Step 9: Commit**

```bash
git add src/app/mkesindo/(dashboard)/operasional/ src/components/operasional/ src/components/dashboard/sidebar-nav.tsx
git commit -m "feat(operasional): halaman Master Operating Book + 5 panel audit harian"
```
