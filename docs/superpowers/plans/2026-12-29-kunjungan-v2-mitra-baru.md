# Kunjungan v2: Lainnya + Sub-jenis, Mitra Baru Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Perluas Kunjungan Terstruktur agar chip MAINTENANCE→LAINNYA (sub-jenis Pembinaan/Eskalasi), dan tambahkan mode Mitra Baru di selector sehingga pengajuan mitra baru lewat flow kunjungan — menggantikan halaman pengajuan terpisah.

**Architecture:** Modifikasi incremental pada modul kunjungan-terstruktur (pure logic), query layer marketing-visit-log, server action confirmKunjunganAction, dan UI tambah-kunjungan-sheet. Pengajuan mitra baru ditulis ke tabel DashboardMitraPengajuan yang sudah ada (reuse flow approval admin). Kolom DB baru semuanya nullable → backward compatible.

**Tech Stack:** TypeScript, Next.js (lihat AGENTS.md — baca docs di node_modules/next/dist/docs/ bila perlu), MSSQL (mssql), Postgres (pg), node:test

**Spec:** `docs/superpowers/specs/2026-12-29-kunjungan-v2-mitra-baru-design.md`

## Global Constraints

- Commit messages dalam Bahasa Indonesia (subject + body).
- Repo GitHub PUBLIK — data mitra jangan di-commit.
- Kolom baru DB semuanya nullable (backward compat).
- `JENIS_KUNJUNGAN` lama `"MAINTENANCE"` → `"LAINNYA"` di kode; data lama yang menyimpan string `"MAINTENANCE"` di kolom `JenisKunjungan` ditampilkan sebagai "Pembinaan" (backward compat label mapping).
- `saveMarketingVisitLog` (jalur teks manual lama) TIDAK BOLEH diubah — hanya `saveVerifiedKunjungan` yang menyentuh kolom terstruktur.
- `buildRingkasanKunjungan` harus tetap backward compatible (panel Piutang Tertinggi membaca teks HasilKunjungan).
- PemesananSalesOrderID COALESCE pattern dipertahankan.
- Mitra baru TIDAK masuk DashboardMarketingVisitLog — hanya DashboardMitraPengajuan.
- Chip Penagihan dan Pemesanan TIDAK ditampilkan untuk mode mitra baru.
- `periksaHasilKunjungan` dan `periksaPesanan` harus tetap pure (tanpa akses DB).
- Tests menggunakan `node:test` dan `node:assert/strict`, bukan jest/vitest.
- Next.js di proyek ini punya breaking changes — baca guide di `node_modules/next/dist/docs/` bila perlu.

## Review Focus

1. **Data lama `MAINTENANCE`**: Kunjungan existing yang menyimpan `"MAINTENANCE"` di kolom `JenisKunjungan` harus tetap bisa dibaca dan ditampilkan (sebagai "Pembinaan") — **Task 1** memiliki tes `periksaHasilKunjungan` yang menerima `"LAINNYA"` dan menolak `"MAINTENANCE"` di input baru; **Task 4** memiliki label mapping di UI.
2. **Sub-jenis kosong saat LAINNYA dipilih**: `periksaHasilKunjungan` harus menolak `LAINNYA` tanpa sub-jenis — **Task 1** tes: `subJenisLainnya` kosong → AppError.
3. **Pengajuan mitra baru tanpa BusinessPartnerID**: Server action harus menulis ke `DashboardMitraPengajuan` (bukan VisitLog) — **Task 3** memiliki jalur khusus `mitraBaru`.
4. **Chip Penagihan/Pemesanan bocor ke mode mitra baru**: UI harus menyembunyikan — **Task 5** memiliki logika kontekstual berdasarkan `modeMitraBaru`.
5. **Upload foto mitra baru**: Foto harus bisa diupload meski belum ada BusinessPartnerID — slot upload marketing-kunjungan sudah ada, path disimpan di kolom baru DashboardMitraPengajuan — **Task 3**.

---

### Task 1: Konstanta, Tipe, Validasi, dan Ringkasan

**Files:**
- Modify: `src/lib/kunjungan-terstruktur.ts`
- Modify: `src/lib/__tests__/kunjungan-terstruktur.test.ts`
- Modify: `src/lib/__tests__/kunjungan-terstruktur-alur.test.ts`

**Interfaces:**
- Produces:
  - `JENIS_KUNJUNGAN = ["PENAGIHAN", "PEMESANAN", "LAINNYA"] as const`
  - `SUB_JENIS_LAINNYA = ["PEMBINAAN", "ESKALASI"] as const`
  - `type SubJenisLainnya = (typeof SUB_JENIS_LAINNYA)[number]`
  - `HasilKunjunganInput.subJenisLainnya?: string[]` (baru)
  - `HasilKunjunganBersih.subJenisLainnya?: SubJenisLainnya[]` (baru)
  - `periksaHasilKunjungan(input)` — validasi LAINNYA+subJenis
  - `buildRingkasanKunjungan(hasil)` — "Pembinaan", "Eskalasi", atau "Pembinaan, Eskalasi" (bukan "Lainnya")

- [ ] **Step 1: Update konstanta dan tipe di `kunjungan-terstruktur.ts`**

Ganti `"MAINTENANCE"` → `"LAINNYA"` di array `JENIS_KUNJUNGAN`. Tambah:
```ts
export const SUB_JENIS_LAINNYA = ["PEMBINAAN", "ESKALASI"] as const;
export type SubJenisLainnya = (typeof SUB_JENIS_LAINNYA)[number];
```
Tambah `subJenisLainnya?: string[]` ke `HasilKunjunganInput` dan `subJenisLainnya?: SubJenisLainnya[]` ke `HasilKunjunganBersih`.

- [ ] **Step 2: Update `periksaHasilKunjungan` di `kunjungan-terstruktur.ts`**

Ganti blok yang tidak menyentuh `MAINTENANCE` → tambah validasi: kalau `LAINNYA` dipilih, `subJenisLainnya` wajib array non-kosong, setiap elemen harus ada di `SUB_JENIS_LAINNYA`. Simpan sub-jenis yang valid ke `hasil.subJenisLainnya`.

- [ ] **Step 3: Update `buildRingkasanKunjungan` di `kunjungan-terstruktur.ts`**

Ganti baris `if (hasil.jenisKunjungan.includes("MAINTENANCE")) bagian.push("Maintenance")` → cek `"LAINNYA"`, tampilkan sub-jenis: map `PEMBINAAN` → "Pembinaan", `ESKALASI` → "Eskalasi", join dengan ", ". Kalau `subJenisLainnya` kosong/undefined (data lama), fallback ke `"Pembinaan"`.

- [ ] **Step 4: Update tes existing di `kunjungan-terstruktur.test.ts`**

Semua referensi `"MAINTENANCE"` di test → ganti ke `"LAINNYA"` di input, dan expected output dari `"Maintenance"` → `"Pembinaan"` (atau sesuai sub-jenis). Update tes `ringkasan: semua jenis` — input `jenisKunjungan: ["PENAGIHAN", "PEMESANAN", "LAINNYA"]` + `subJenisLainnya: ["PEMBINAAN"]`, expected output `"... | Pembinaan"`.

- [ ] **Step 5: Tambah tes baru di `kunjungan-terstruktur.test.ts`**

```ts
test("lainnya tanpa sub-jenis ditolak", () => {
  assert.throws(
    () => periksaHasilKunjungan({ jenisKunjungan: ["LAINNYA"] }),
    /sub-jenis/i
  );
});

test("lainnya dengan sub-jenis tidak valid ditolak", () => {
  assert.throws(
    () => periksaHasilKunjungan({ jenisKunjungan: ["LAINNYA"], subJenisLainnya: ["NGACO"] }),
    /tidak valid/i
  );
});

test("ringkasan: lainnya eskalasi saja", () => {
  assert.equal(
    buildRingkasanKunjungan({
      jenisKunjungan: ["LAINNYA"],
      subJenisLainnya: ["ESKALASI"],
    }),
    "Eskalasi"
  );
});

test("ringkasan: lainnya pembinaan dan eskalasi", () => {
  assert.equal(
    buildRingkasanKunjungan({
      jenisKunjungan: ["LAINNYA"],
      subJenisLainnya: ["PEMBINAAN", "ESKALASI"],
    }),
    "Pembinaan, Eskalasi"
  );
});

test("ringkasan: lainnya tanpa sub-jenis (data lama) → Pembinaan", () => {
  assert.equal(
    buildRingkasanKunjungan({ jenisKunjungan: ["LAINNYA"] }),
    "Pembinaan"
  );
});
```

- [ ] **Step 6: Jalankan tes**

Run: `npx tsx --test src/lib/__tests__/kunjungan-terstruktur.test.ts src/lib/__tests__/kunjungan-terstruktur-alur.test.ts`
Expected: Semua PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/kunjungan-terstruktur.ts src/lib/__tests__/kunjungan-terstruktur.test.ts src/lib/__tests__/kunjungan-terstruktur-alur.test.ts
git commit -m "refactor(kunjungan): MAINTENANCE → LAINNYA + sub-jenis Pembinaan/Eskalasi"
```

---

### Task 2: Migrasi DB + Query Layer

**Files:**
- Create: `scripts/alter-kunjungan-v2-lainnya-mitra-baru.ts`
- Modify: `src/lib/queries/marketing-visit-log.ts`
- Modify: `src/lib/queries/mitra-pengajuan.ts`
- Modify: `db/eskristal/schema.sql`

**Interfaces:**
- Consumes: `SubJenisLainnya` dari Task 1
- Produces:
  - `saveVerifiedKunjungan` menerima `subJenisLainnya?: string` (baru)
  - `MarketingVisitLogEntry.SubJenisLainnya: string | null` (baru)
  - `createPengajuanDariKunjungan(input: PengajuanDariKunjunganInput, marketingUserId: string): Promise<number>` (baru, return PengajuanID)
  - `PengajuanDariKunjunganInput` type (baru)

- [ ] **Step 1: Buat skrip migrasi `scripts/alter-kunjungan-v2-lainnya-mitra-baru.ts`**

Idempoten per kolom (pola yang sama dengan `alter-marketing-visit-log-kunjungan-terstruktur.ts`). Satu tenant per run, terima arg `--tenant`.

Kolom yang ditambahkan:
```sql
-- DashboardMarketingVisitLog
SubJenisLainnya varchar(32) NULL

-- DashboardMitraPengajuan
FotoDepanPath varchar(512) NULL
FotoPenagihanPath varchar(512) NULL
SubJenisLainnya varchar(32) NULL
CatatanKunjungan nvarchar(500) NULL
```

- [ ] **Step 2: Update `MarketingVisitLogEntry` di `marketing-visit-log.ts`**

Tambah `SubJenisLainnya: string | null` ke interface. Update semua query SELECT yang mengembalikan tipe ini untuk menyertakan kolom `SubJenisLainnya`.

- [ ] **Step 3: Update `saveVerifiedKunjungan` di `marketing-visit-log.ts`**

Tambah parameter `subJenisLainnya?: string | null`. Tambah `@subJenisLainnya` ke `.input()`, ke MERGE UPDATE SET, dan ke INSERT columns/values.

- [ ] **Step 4: Tambah `createPengajuanDariKunjungan` di `mitra-pengajuan.ts`**

```ts
export interface PengajuanDariKunjunganInput {
  namaCalon: string;
  noHP?: string | null;
  latitude: number;
  longitude: number;
  fotoDepanPath?: string | null;
  fotoPenagihanPath?: string | null;
  subJenisLainnya?: string | null;
  catatanKunjungan?: string | null;
}

export async function createPengajuanDariKunjungan(
  input: PengajuanDariKunjunganInput,
  marketingUserId: string
): Promise<number>
```

INSERT ke `DashboardMitraPengajuan` dengan `Status = 'Menunggu'`, `QtyKantong = NULL`, `WaktuPermintaanSampai = NULL`, `PriceLevel = NULL`, `Wilayah = NULL`, `Kecamatan = NULL`, `Alamat = NULL`, `Kapasitas = NULL`, `Kompetitor = NULL`. Return `PengajuanID` via `OUTPUT inserted.PengajuanID`.

- [ ] **Step 5: Update `PengajuanRow` di `mitra-pengajuan.ts`**

Tambah 4 field baru nullable ke interface: `FotoDepanPath`, `FotoPenagihanPath`, `SubJenisLainnya`, `CatatanKunjungan`. Update query `getPengajuanList` SELECT untuk menyertakan kolom baru.

- [ ] **Step 6: Update `db/eskristal/schema.sql`**

Tambah kolom baru ke tabel `DashboardMarketingVisitLog` dan `DashboardMitraPengajuan` — hand-edit sama seperti migrasi sebelumnya.

- [ ] **Step 7: Verifikasi TypeScript**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 8: Commit**

```bash
git add scripts/alter-kunjungan-v2-lainnya-mitra-baru.ts src/lib/queries/marketing-visit-log.ts src/lib/queries/mitra-pengajuan.ts db/eskristal/schema.sql
git commit -m "feat(kunjungan-v2): migrasi DB SubJenisLainnya + foto pengajuan + query layer"
```

---

### Task 3: Server Action — Mitra Baru + SubJenis

**Files:**
- Modify: `src/app/mkesindo/pemasaran-app/actions.ts`

**Interfaces:**
- Consumes:
  - `createPengajuanDariKunjungan(input, userId)` dari Task 2
  - `saveVerifiedKunjungan` dengan `subJenisLainnya` dari Task 2
  - `periksaHasilKunjungan` dengan `subJenisLainnya` dari Task 1
- Produces:
  - `ConfirmKunjunganInput.mitraBaru?: { nama: string; noHP?: string }` (baru, opsional)
  - `ConfirmKunjunganInput.subJenisLainnya?: string[]` (baru, sudah dari HasilKunjunganInput)
  - `confirmKunjunganAction` mendukung mode mitra baru

- [ ] **Step 1: Extend `ConfirmKunjunganInput`**

Tambah field opsional:
```ts
mitraBaru?: {
  nama: string;
  noHP?: string;
};
```

- [ ] **Step 2: Update `confirmKunjunganAction` — jalur mitra baru**

Kalau `input.mitraBaru` terisi:
1. Skip roster ownership check (tidak ada BusinessPartnerID untuk dicek).
2. Skip distance validation (tidak ada pin mitra existing).
3. Validasi `input.mitraBaru.nama` tidak kosong (AppError kalau kosong).
4. Panggil `periksaHasilKunjungan(input)` — hanya LAINNYA yang valid karena UI tidak menampilkan chip lain, tapi validasi tetap generik.
5. TIDAK panggil `simpanKunjunganDanPesanan` — tidak ada VisitLog/SO.
6. Panggil `createPengajuanDariKunjungan({ namaCalon: input.mitraBaru.nama, noHP: input.mitraBaru.noHP, latitude: input.latitude, longitude: input.longitude, fotoDepanPath: input.fotoTampakDepanPath, fotoPenagihanPath: input.fotoPenagihanPath, subJenisLainnya: hasil.subJenisLainnya?.join(","), catatanKunjungan: hasil.catatan }, session.user.id)`.
7. Return sukses.

- [ ] **Step 3: Update jalur mitra existing — teruskan subJenisLainnya**

Di `simpanKunjungan` callback, teruskan `subJenisLainnya: hasil.subJenisLainnya?.join(",")` ke `saveVerifiedKunjungan`.

- [ ] **Step 4: Verifikasi TypeScript**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add src/app/mkesindo/pemasaran-app/actions.ts
git commit -m "feat(kunjungan-v2): confirmKunjunganAction mendukung mitra baru + subJenisLainnya"
```

---

### Task 4: UI — Chip Lainnya + Sub-jenis + Mode Mitra Baru

**Files:**
- Modify: `src/components/pemasaran-app/tambah-kunjungan-sheet.tsx`

**Interfaces:**
- Consumes:
  - `JENIS_KUNJUNGAN`, `SUB_JENIS_LAINNYA`, `SubJenisLainnya` dari Task 1
  - `ConfirmKunjunganInput.mitraBaru` dari Task 3
  - `createPengajuanDariKunjungan` (via action) dari Task 2/3

- [ ] **Step 1: Update label mapping**

Ganti:
```ts
const LABEL_JENIS: Record<JenisKunjungan, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  MAINTENANCE: "Maintenance",
};
```
→
```ts
const LABEL_JENIS: Record<JenisKunjungan, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  LAINNYA: "Lainnya",
};
const LABEL_SUB_JENIS: Record<SubJenisLainnya, string> = {
  PEMBINAAN: "Pembinaan",
  ESKALASI: "Eskalasi",
};
```

Import `SUB_JENIS_LAINNYA` dan `SubJenisLainnya` dari `kunjungan-terstruktur`.

- [ ] **Step 2: Tambah state mode mitra baru**

```ts
const [modeMitraBaru, setModeMitraBaru] = useState(false);
const [namaMitraBaru, setNamaMitraBaru] = useState("");
const [noHPMitraBaru, setNoHPMitraBaru] = useState("");
```

- [ ] **Step 3: Tambah state sub-jenis**

```ts
const [subJenisLainnya, setSubJenisLainnya] = useState<Set<SubJenisLainnya>>(new Set());
```

Fungsi toggle:
```ts
function toggleSubJenis(sj: SubJenisLainnya) {
  setSubJenisLainnya(prev => { const next = new Set(prev); next.has(sj) ? next.delete(sj) : next.add(sj); return next; });
}
```

Reset `subJenisLainnya` saat `LAINNYA` di-uncheck di `toggleJenis`.

- [ ] **Step 4: Tambah tombol "Mitra Baru" di selector**

Setelah daftar mitra di MitraSelector area, tambahkan tombol:
```tsx
<Button type="button" variant="outline" onClick={() => { setModeMitraBaru(true); setSelectedMitra(null); }} className="w-full gap-1.5">
  <Plus className="size-3.5" /> Mitra Baru
</Button>
```

Kalau `modeMitraBaru`, tampilkan input nama + no HP, bukan MitraSelector. Tambah tombol "Kembali ke daftar mitra" untuk membatalkan.

- [ ] **Step 5: Sembunyikan Penagihan/Pemesanan di mode mitra baru**

Filter chip jenis: `modeMitraBaru ? JENIS_KUNJUNGAN.filter(j => j === "LAINNYA") : JENIS_KUNJUNGAN`. Saat `modeMitraBaru` diaktifkan, reset `jenisKunjungan` ke `new Set(["LAINNYA"])`.

- [ ] **Step 6: Tambah sub-section Lainnya**

Setelah chip jenis, kalau `jenisKunjungan.has("LAINNYA")`:
```tsx
<div className="flex flex-col gap-3 rounded-md border border-border p-3">
  <p className="text-sm font-medium">Lainnya</p>
  <div className="grid grid-cols-2 gap-2">
    {SUB_JENIS_LAINNYA.map(sj => (
      <Button key={sj} type="button" variant={subJenisLainnya.has(sj) ? "default" : "outline"}
        onClick={() => toggleSubJenis(sj)} aria-pressed={subJenisLainnya.has(sj)}>
        {LABEL_SUB_JENIS[sj]}
      </Button>
    ))}
  </div>
</div>
```

- [ ] **Step 7: Update `canConfirm`**

Tambah kondisi: kalau `jenisKunjungan.has("LAINNYA")` → `subJenisLainnya.size > 0` wajib. Kalau `modeMitraBaru` → `namaMitraBaru.trim()` wajib. Kalau `modeMitraBaru` → skip validasi mitra terpilih.

- [ ] **Step 8: Update `handleConfirm`**

Kalau `modeMitraBaru`:
- `input.mitraBaru = { nama: namaMitraBaru.trim(), noHP: noHPMitraBaru.trim() || undefined }`.
- `input.businessPartnerId = ""` (server akan ignore).
Selalu: `input.subJenisLainnya = [...subJenisLainnya]` (kalau `LAINNYA` dipilih).

- [ ] **Step 9: Update label tombol konfirmasi**

`modeMitraBaru ? "Kirim Pengajuan" : "Konfirmasi Kunjungan"`.

- [ ] **Step 10: GPS flow untuk mitra baru**

Mitra baru skip jarak ke pin (tidak ada pin). Setelah GPS diambil dan akurat, langsung masuk ke foto + jenis kunjungan. Variabel `withinRadius` untuk mitra baru selalu `true` kalau GPS akurat.

- [ ] **Step 11: Verifikasi TypeScript**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 12: Commit**

```bash
git add src/components/pemasaran-app/tambah-kunjungan-sheet.tsx
git commit -m "feat(kunjungan-v2): UI chip Lainnya + sub-jenis Pembinaan/Eskalasi + mode Mitra Baru"
```

---

### Task 5: Riwayat Kunjungan + Riwayat Pengajuan + Hapus Tombol Lama

**Files:**
- Modify: `src/components/pemasaran-app/riwayat-kunjungan-dialog.tsx`
- Modify: `src/components/pemasaran-app/pengajuan-sub-tab.tsx`
- Modify: `src/app/mkesindo/pemasaran-app/actions.ts` (export `VisitLogHistoryEntry` dengan `SubJenisLainnya`)
- Delete: `src/app/mkesindo/pemasaran-app/pengajuan/baru/page.tsx`
- Delete: `src/components/pemasaran-app/pengajuan-form.tsx`

**Interfaces:**
- Consumes:
  - `MarketingVisitLogEntry.SubJenisLainnya` dari Task 2
  - `PengajuanRow.FotoDepanPath`, `.FotoPenagihanPath`, `.SubJenisLainnya`, `.CatatanKunjungan` dari Task 2

- [ ] **Step 1: Update `LABEL_JENIS` di `riwayat-kunjungan-dialog.tsx`**

```ts
const LABEL_JENIS: Record<string, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  LAINNYA: "Lainnya",
  MAINTENANCE: "Pembinaan", // backward compat
};
const LABEL_SUB_JENIS: Record<string, string> = {
  PEMBINAAN: "Pembinaan",
  ESKALASI: "Eskalasi",
};
```

- [ ] **Step 2: Update `RincianKunjungan` untuk sub-jenis**

Kalau jenis mengandung `"LAINNYA"` atau `"MAINTENANCE"`: tampilkan chip sub-jenis dari `e.SubJenisLainnya` (split koma). Kalau `SubJenisLainnya` null (data lama atau MAINTENANCE), tampilkan satu chip "Pembinaan". Chip `"LAINNYA"` sendiri tidak ditampilkan — langsung sub-jenisnya.

- [ ] **Step 3: Update `VisitLogHistoryEntry` type**

Di actions.ts, pastikan `VisitLogHistoryEntry` menyertakan `SubJenisLainnya: string | null` (dari `MarketingVisitLogEntry`). Pastikan query `getVisitLogHistoryForMitra` SELECT menyertakan `SubJenisLainnya`.

- [ ] **Step 4: Update `pengajuan-sub-tab.tsx`**

Hapus tombol "Pengajuan Baru" (`<Button render={<Link ...>}>`). Ganti dengan notice:
```tsx
<p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
  Untuk mengajukan mitra baru, gunakan tombol Tambah Kunjungan (+) lalu pilih "Mitra Baru".
</p>
```

Tambah tampilan foto (FotoDepanPath/FotoPenagihanPath) dan catatan (CatatanKunjungan) di card pengajuan kalau ada.

- [ ] **Step 5: Hapus halaman dan form pengajuan lama**

Hapus `src/app/mkesindo/pemasaran-app/pengajuan/baru/page.tsx` dan `src/components/pemasaran-app/pengajuan-form.tsx`.

- [ ] **Step 6: Verifikasi TypeScript**

Run: `npx tsc --noEmit`
Expected: No errors (tidak ada import yang rusak setelah file dihapus).

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(kunjungan-v2): riwayat tampilkan sub-jenis + hapus form pengajuan terpisah"
```
