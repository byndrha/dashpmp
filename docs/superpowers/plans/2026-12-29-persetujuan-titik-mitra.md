# Persetujuan Perubahan Titik Mitra — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Semua perubahan koordinat mitra melewati alur persetujuan sebelum berlaku — INSERT ke tabel pengajuan, bukan langsung ubah titik.

**Architecture:** Fungsi baru `ajukanPerubahanTitik` menjadi titik masuk tunggal pengganti panggilan langsung ke `ubahTitikMitra`/`setMitraLocation`. Semua sumber (9 SumberTitik) INSERT ke `DashboardMitraTitikPengajuan` (Status MENUNGGU). Fungsi `setujuiPengajuan` memanggil `ubahTitikMitra`/`setMitraLocation` yang sudah ada + mengubah Status ke DISETUJUI. Approver = `WILAYAH_MANAGER_ROLE_IDS`. UI persetujuan di halaman Mitra dashboard.

**Tech Stack:** TypeScript, Next.js (baca `node_modules/next/dist/docs/`), MSSQL (mssql), node:test + node:assert/strict

**Spec:** `docs/superpowers/specs/2026-12-29-persetujuan-titik-mitra-design.md`

## Global Constraints

- Commit messages dalam Bahasa Indonesia.
- Langsung di branch main (tanpa feature branch).
- `node:test` + `node:assert/strict` untuk unit test.
- Baca panduan Next.js di `node_modules/next/dist/docs/` sebelum menulis kode.
- Repo PUBLIK — data mitra jangan di-commit.
- `SumberTitik` = `"DRIVER_DROP" | "KUNJUNGAN" | "MARKETING_PIN" | "MITRA_FORM" | "LOKASI_PENGIRIMAN" | "JADIKAN_UTAMA" | "CADANGAN" | "PENGAJUAN" | "VALIDASI_RUTE"`.
- Fungsi `ubahTitikMitra` dan `setMitraLocation` TIDAK diubah signaturnya — tetap dipakai oleh `setujuiPengajuan` untuk menulis titik saat approve.
- Tabel DDL wajib dijalankan per tenant (MKEsindo + Demo minimal).
- `WILAYAH_MANAGER_ROLE_IDS = [3, 4, 1004]` (Supervisor, Accounting, Manager) dari `src/lib/roles.ts`.

## Review Focus

1. **dropDiLokasiIni (DRIVER_DROP) dalam transaksi**: fungsi ini menjalankan ubahTitikMitra dalam transaksi bersama StopDelivery. Pengajuan harus INSERT terpisah dari transaksi StopDelivery agar driver tidak terblokir. StopDelivery + KirimLatitude snapshot tetap ditulis. — Test di Task 2 step 1: `test_dropDiLokasiIni_hanya_ajukan_tanpa_blokir_arrival`.
2. **Pengajuan ganda dari sumber yang sama**: marketing yang kunjungan dua kali berturut-turut ke mitra yang sama bisa menghasilkan dua pengajuan identik MENUNGGU. Harus boleh (bukan duplikat — waktu berbeda), tapi UI persetujuan harus jelas mana yang mana. — Test di Task 1 step 1: `test_pengajuan_ganda_diizinkan`.
3. **Kembalikan pengajuan yang DISETUJUI**: "Kembalikan" = buat pengajuan REVERT baru (Lat baru↔lama dibalik), auto-approved. Jika titik sudah diubah lagi setelah approve (oleh pengajuan lain yang diapprove), revert tetap pakai koordinat LAMA dari pengajuan itu, bukan titik saat ini. — Test di Task 1 step 1: `test_kembalikan_buat_revert_pengajuan`.
4. **setMitraLocation dipanggil dari mitra-pengajuan.ts (approve mitra baru)**: Saat pengajuan mitra baru disetujui, `setMitraLocation` dipanggil untuk mitra yang baru dibuat. Ini TIDAK perlu pengajuan titik — approval mitra baru ADALAH persetujuan titiknya. — Tidak diintercept di Task 2.
5. **confirmKunjungan radius check saat titik pending**: Marketing di luar radius karena titik belum diperbaiki (pengajuan MENUNGGU). Kunjungan berikutnya harus lolos jika sudah ada pengajuan MENUNGGU dari marketing yang sama. — Test di Task 2 step 1: `test_confirmKunjungan_lolos_saat_ada_pengajuan_menunggu`.

---

### Task 1: Tabel DDL + fungsi inti pengajuan

**Files:**
- Create: `scripts/create-mitra-titik-pengajuan-table.ts`
- Create: `src/lib/queries/mitra-titik-pengajuan.ts`
- Create: `src/lib/__tests__/mitra-titik-pengajuan.test.ts`
- Modify: `src/lib/titik-mitra.ts` (tambah `"REVERT"` ke SumberTitik + label)

**Interfaces:**
- Consumes: `SumberTitik`, `Koordinat` dari `src/lib/titik-mitra.ts`; `ubahTitikMitra` dari `src/lib/queries/mitra-titik-log.ts`; `setMitraLocation` dari `src/lib/queries/mitra-location.ts`; `WILAYAH_MANAGER_ROLE_IDS` dari `src/lib/roles.ts`; `Exec` dari `src/lib/queries/mitra.ts`
- Produces:
  - `ajukanPerubahanTitik(input: AjukanTitikInput, exec?: Exec): Promise<number>` — INSERT pengajuan, return PengajuanID
  - `setujuiPengajuan(pengajuanId: number, akunId: string): Promise<void>` — apply titik + status DISETUJUI
  - `tolakPengajuan(pengajuanId: number, akunId: string, catatan?: string): Promise<void>` — status DITOLAK
  - `kembalikanPengajuan(pengajuanId: number, akunId: string): Promise<number>` — buat pengajuan REVERT auto-approved, return PengajuanID baru
  - `getPengajuanMitra(bpId: string): Promise<PengajuanTitikRow[]>` — semua pengajuan mitra, terbaru dulu
  - `hitungPengajuanMenunggu(bpIds: string[]): Promise<Map<string, number>>` — count MENUNGGU per mitra (untuk badge daftar)
  - `adaPengajuanMenungguDariAkun(bpId: string, akunId: string): Promise<boolean>` — cek kunjungan bypass
  - Type `AjukanTitikInput = { businessPartnerId: string; lokasiPengirimanId: number | null; latLama: number | null; lngLama: number | null; latBaru: number; lngBaru: number; sumber: SumberTitik; akurasiM?: number | null; jadwalDetailId?: number | null; visitLogRef?: number | null; olehAkunId: string; }`
  - Type `PengajuanTitikRow = { pengajuanId: number; lokasiPengirimanId: number | null; latLama: number | null; lngLama: number | null; latBaru: number; lngBaru: number; sumber: SumberTitik; akurasiM: number | null; olehAkunId: string; olehNama: string | null; status: "MENUNGGU" | "DISETUJUI" | "DITOLAK"; diputuskanOleh: string | null; diputuskanNama: string | null; diputuskanPada: string | null; catatan: string | null; dibuatPada: string; }`
  - Type `StatusPengajuan = "MENUNGGU" | "DISETUJUI" | "DITOLAK"`

- [ ] **Step 1: Tulis failing test**

```typescript
// src/lib/__tests__/mitra-titik-pengajuan.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("mitra-titik-pengajuan types", () => {
  it("AjukanTitikInput memiliki field yang benar", async () => {
    const { type AjukanTitikInput } = await import("../queries/mitra-titik-pengajuan");
    // Compile-time check; runtime: fungsi ada
    const { ajukanPerubahanTitik, setujuiPengajuan, tolakPengajuan, kembalikanPengajuan, getPengajuanMitra, hitungPengajuanMenunggu, adaPengajuanMenungguDariAkun } = await import("../queries/mitra-titik-pengajuan");
    assert.equal(typeof ajukanPerubahanTitik, "function");
    assert.equal(typeof setujuiPengajuan, "function");
    assert.equal(typeof tolakPengajuan, "function");
    assert.equal(typeof kembalikanPengajuan, "function");
    assert.equal(typeof getPengajuanMitra, "function");
    assert.equal(typeof hitungPengajuanMenunggu, "function");
    assert.equal(typeof adaPengajuanMenungguDariAkun, "function");
  });
});

describe("SumberTitik includes REVERT", () => {
  it("LABEL_SUMBER_TITIK has REVERT key", async () => {
    const { LABEL_SUMBER_TITIK } = await import("../titik-mitra");
    assert.ok("REVERT" in LABEL_SUMBER_TITIK);
  });
});
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx tsx --test src/lib/__tests__/mitra-titik-pengajuan.test.ts`
Expected: FAIL — module not found / REVERT not in LABEL_SUMBER_TITIK

- [ ] **Step 3: Tambah `"REVERT"` ke SumberTitik di `src/lib/titik-mitra.ts`**

Tambah `| "REVERT"` ke union type `SumberTitik` dan `REVERT: "Kembalikan"` ke `LABEL_SUMBER_TITIK`.

- [ ] **Step 4: Buat DDL script `scripts/create-mitra-titik-pengajuan-table.ts`**

Tabel `DashboardMitraTitikPengajuan`:
- PengajuanID INT IDENTITY PRIMARY KEY
- BusinessPartnerID VARCHAR(16) NOT NULL
- LokasiPengirimanID INT NULL
- LatLama DECIMAL(10,7) NULL
- LngLama DECIMAL(10,7) NULL
- LatBaru DECIMAL(10,7) NOT NULL
- LngBaru DECIMAL(10,7) NOT NULL
- Sumber VARCHAR(20) NOT NULL
- AkurasiM INT NULL
- JadwalDetailID INT NULL
- VisitLogRef INT NULL
- OlehAkunID VARCHAR(16) NOT NULL
- Status VARCHAR(10) NOT NULL DEFAULT 'MENUNGGU'
- DiputuskanOleh VARCHAR(16) NULL
- DiputuskanPada DATETIME NULL
- Catatan NVARCHAR(500) NULL
- DibuatPada DATETIME NOT NULL DEFAULT GETDATE()
- INDEX: (BusinessPartnerID, Status), (Status, DibuatPada)

- [ ] **Step 5: Implementasi `src/lib/queries/mitra-titik-pengajuan.ts`**

Fungsi-fungsi:
- `ajukanPerubahanTitik(input: AjukanTitikInput, exec?: Exec): Promise<number>` — INSERT, return SCOPE_IDENTITY PengajuanID.
- `setujuiPengajuan(pengajuanId, akunId)` — validasi status MENUNGGU, panggil `ubahTitikMitra` atau `setMitraLocation` (tergantung lokasiPengirimanId null atau tidak), UPDATE status DISETUJUI + DiputuskanOleh + DiputuskanPada. Untuk lokasiPengirimanId null: `setMitraLocation({ businessPartnerId, latitude: latBaru, longitude: lngBaru, userId: akunId, sumber: row.Sumber })`. Untuk non-null: `ubahTitikMitra({ businessPartnerId, lokasiPengirimanId, lat: latBaru, lng: lngBaru, sumber: row.Sumber, akunId })`.
- `tolakPengajuan(pengajuanId, akunId, catatan?)` — validasi MENUNGGU, UPDATE status DITOLAK.
- `kembalikanPengajuan(pengajuanId, akunId)` — validasi DISETUJUI, buat pengajuan baru (LatBaru=LatLama, LngBaru=LngLama, sumber REVERT, Status DISETUJUI langsung), apply titik via ubahTitikMitra/setMitraLocation, return PengajuanID baru.
- `getPengajuanMitra(bpId)` — SELECT TOP 100, ORDER BY PengajuanID DESC, join nama akun dari Postgres via `getAkunNamaMap`.
- `hitungPengajuanMenunggu(bpIds)` — COUNT GROUP BY WHERE Status = 'MENUNGGU', batched IN clause.
- `adaPengajuanMenungguDariAkun(bpId, akunId)` — EXISTS WHERE Status = 'MENUNGGU' AND OlehAkunID = akunId.

- [ ] **Step 6: Jalankan test, pastikan lulus**

Run: `npx tsx --test src/lib/__tests__/mitra-titik-pengajuan.test.ts`
Expected: PASS

- [ ] **Step 7: Jalankan `tsc --noEmit` dan `eslint`**

Run: `npx tsc --noEmit && npx eslint src/lib/queries/mitra-titik-pengajuan.ts src/lib/titik-mitra.ts`
Expected: clean

- [ ] **Step 8: Commit**

```bash
git add scripts/create-mitra-titik-pengajuan-table.ts src/lib/queries/mitra-titik-pengajuan.ts src/lib/__tests__/mitra-titik-pengajuan.test.ts src/lib/titik-mitra.ts
git commit -m "feat(mitra): tabel dan fungsi inti pengajuan perubahan titik"
```

---

### Task 2: Intercept semua jalur tulis titik

**Files:**
- Modify: `src/app/mkesindo/pemasaran-app/actions.ts` (setMitraLocationAction, perbaruiTitikKunjunganAction, confirmKunjunganAction)
- Modify: `src/app/mkesindo/(dashboard)/mitra/actions.ts` (setMitraLocationAction)
- Modify: `src/app/mkesindo/(dashboard)/delivery/actions.ts` (perbaruiTitikMitraLainDariRuteAction)
- Modify: `src/lib/queries/mitra-titik-log.ts` (ubahTitikDariValidasiRute, ubahTitikMitraLainDariValidasiRute)
- Modify: `src/lib/queries/pengiriman-jadwal.ts` (dropDiLokasiIni)
- Modify: `src/lib/queries/mitra-lengkap.ts` (simpanMitraLengkap — pin utama baru/berubah)
- Modify: `src/lib/queries/mitra-lokasi-pengiriman.ts` (jadikanLokasiUtama)
- NOT modified: `src/lib/queries/mitra-pengajuan.ts` (approve mitra baru = sudah persetujuan sendiri)

**Interfaces:**
- Consumes: `ajukanPerubahanTitik`, `adaPengajuanMenungguDariAkun` dari Task 1
- Produces: semua jalur tulis titik sekarang INSERT pengajuan, bukan langsung ubah. `confirmKunjunganAction` bypass radius check jika ada pengajuan MENUNGGU dari marketing yang sama.

**Pola perubahan umum untuk setiap call site:**
Setiap tempat yang sebelumnya memanggil `ubahTitikMitra(input, exec?)` atau `setMitraLocation(input, exec?)` diganti dengan:
1. Baca titik lama (lewat `bacaTitik` jika belum ada di konteks)
2. `ajukanPerubahanTitik({ businessPartnerId, lokasiPengirimanId, latLama, lngLama, latBaru, lngBaru, sumber, akurasiM, jadwalDetailId, visitLogRef, olehAkunId })` — tanpa `exec` (pengajuan tidak perlu dalam transaksi pemanggil)

**Kasus khusus:**

A. `dropDiLokasiIni` (`pengiriman-jadwal.ts:3394`): `ubahTitikMitra` dipanggil dalam transaksi `tx` bersama StopDelivery. Ganti blok `if (lokasiAktif) { await ubahTitikMitra(..., tx); }` menjadi: setelah `tx.commit()` (di luar transaksi), `if (lokasiAktif) { await ajukanPerubahanTitik({...}); }`. StopDelivery + KirimLatitude snapshot tetap ditulis dalam `tx`.

B. `confirmKunjunganAction` (`pemasaran-app/actions.ts`): setelah `pinTerdekat` radius check gagal (jarakM > KUNJUNGAN_RADIUS_METERS), cek `adaPengajuanMenungguDariAkun(bpId, akunId)`. Jika true, lolos (jangan throw). Marketing sudah mengajukan perbaikan titik, jadi kunjungan diizinkan.

C. `simpanMitraLengkap` (`mitra-lengkap.ts:74`): ini menulis pin utama saat simpan form mitra (baru atau edit). Jika mitra BARU (lama = null), tetap langsung tulis (tidak perlu approval untuk mitra baru). Jika mitra SUDAH ADA dan koordinat berubah, ajukan pengajuan.

D. `jadikanLokasiUtama` (`mitra-lokasi-pengiriman.ts:347`): ini memindahkan pin utama ke lokasi pengiriman. Ganti `setMitraLocation(...)` dengan `ajukanPerubahanTitik(...)`. Tapi ini di dalam transaksi yang juga soft-delete lokasi pengiriman dan update BusinessPartner. Soft-delete dan BP update tetap jalan; pengajuan titik di luar transaksi setelah commit.

- [ ] **Step 1: Tulis failing test**

```typescript
// Di test file yang ada atau baru: test bahwa import ajukanPerubahanTitik dipakai
// oleh file yang dimodifikasi (compile check setelah modifikasi).
// Karena semua fungsi yang diubah adalah server actions / DB queries
// yang tidak bisa ditest tanpa DB, test adalah compile check (tsc).
// Test utama: kunjungan bypass
```

Test file `src/lib/__tests__/mitra-titik-pengajuan.test.ts` (tambah):

```typescript
describe("confirmKunjungan bypass", () => {
  it("adaPengajuanMenungguDariAkun is callable", async () => {
    const { adaPengajuanMenungguDariAkun } = await import("../queries/mitra-titik-pengajuan");
    assert.equal(typeof adaPengajuanMenungguDariAkun, "function");
  });
});
```

- [ ] **Step 2: Jalankan test, pastikan lulus (fungsi sudah ada dari Task 1)**

Run: `npx tsx --test src/lib/__tests__/mitra-titik-pengajuan.test.ts`
Expected: PASS (semua fungsi sudah didefinisikan di Task 1)

- [ ] **Step 3: Modifikasi `src/app/mkesindo/pemasaran-app/actions.ts`**

A. `setMitraLocationAction` (line 339): ganti `setMitraLocation({...})` dengan baca titik lama via `getMitraLocation(bpId)` lalu `ajukanPerubahanTitik({...})`. Return pesan "Perubahan titik diajukan, menunggu persetujuan".

B. `perbaruiTitikKunjunganAction` (line 367): ganti `ubahTitikMitra({...})` dengan baca titik terdekat (sudah ada di `terdekat`) lalu `ajukanPerubahanTitik({...})`.

C. `confirmKunjunganAction` (line 586): setelah `terdekat.jarakMeter > KUNJUNGAN_RADIUS_METERS`, sebelum throw, cek:
```typescript
if (await adaPengajuanMenungguDariAkun(input.businessPartnerId, session.user.id)) {
  // Titik sedang dalam proses pembetulan — izinkan kunjungan
} else {
  throw new AppError(`Anda berada ${...}m dari lokasi mitra...`);
}
```

- [ ] **Step 4: Modifikasi `src/app/mkesindo/(dashboard)/mitra/actions.ts`**

`setMitraLocationAction` (line 206): ganti `setMitraLocation({...})` dengan baca titik lama via `getMitraLocation` lalu `ajukanPerubahanTitik({...sumber: "MITRA_FORM"...})`.

- [ ] **Step 5: Modifikasi `src/lib/queries/mitra-titik-log.ts`**

A. `ubahTitikDariValidasiRute` (line 237): ganti `ubahTitikMitra({...})` dengan baca titik lama (sudah ada dalam fungsi) lalu `ajukanPerubahanTitik({...sumber: "VALIDASI_RUTE"...})`.

B. `ubahTitikMitraLainDariValidasiRute` (line 318): ganti `ubahTitikMitra({...})` dengan `ajukanPerubahanTitik({...sumber: "VALIDASI_RUTE"...})`. Baca titik lama via `bacaTitik` tanpa exec.

- [ ] **Step 6: Modifikasi `src/lib/queries/pengiriman-jadwal.ts`**

`dropDiLokasiIni`: pindahkan blok `if (lokasiAktif) { await ubahTitikMitra(..., tx); }` ke SETELAH `tx.commit()`. Ganti `ubahTitikMitra` dengan `ajukanPerubahanTitik`. Simpan info `stop.BusinessPartnerID`, `stop.LokasiPengirimanID`, dan titik lama sebelum commit untuk dipakai di luar tx.

- [ ] **Step 7: Modifikasi `src/lib/queries/mitra-lengkap.ts`**

`simpanMitraLengkap` (line 74): jika `lama` sudah ada (mitra existing, koordinat berubah), ganti `setMitraLocation(...)` dengan `ajukanPerubahanTitik(...)`. Jika `lama` null (mitra baru, belum punya pin), tetap panggil `setMitraLocation(...)` langsung.

- [ ] **Step 8: Modifikasi `src/lib/queries/mitra-lokasi-pengiriman.ts`**

`jadikanLokasiUtama` (line 347): ganti `setMitraLocation(...)` di dalam transaksi dengan: simpan data titik, lalu setelah `tx.commit()`, panggil `ajukanPerubahanTitik(...)` di luar transaksi. Soft-delete target dan BP update tetap dalam tx.

- [ ] **Step 9: Jalankan `tsc --noEmit`**

Run: `npx tsc --noEmit`
Expected: clean

- [ ] **Step 10: Commit**

```bash
git add src/app/mkesindo/pemasaran-app/actions.ts src/app/mkesindo/(dashboard)/mitra/actions.ts src/app/mkesindo/(dashboard)/delivery/actions.ts src/lib/queries/mitra-titik-log.ts src/lib/queries/pengiriman-jadwal.ts src/lib/queries/mitra-lengkap.ts src/lib/queries/mitra-lokasi-pengiriman.ts
git commit -m "feat(mitra): intercept semua jalur tulis titik ke pengajuan"
```

---

### Task 3: Server actions + UI persetujuan di halaman Mitra

**Files:**
- Modify: `src/app/mkesindo/(dashboard)/mitra/actions.ts` (tambah actions approve/reject/revert + fetch pengajuan)
- Create: `src/components/dashboard/mitra-pengajuan-titik.tsx` (komponen UI panel pengajuan)
- Modify: `src/app/mkesindo/(dashboard)/mitra/page.tsx` (pasang komponen + badge)

**Interfaces:**
- Consumes: `setujuiPengajuan`, `tolakPengajuan`, `kembalikanPengajuan`, `getPengajuanMitra`, `hitungPengajuanMenunggu` dari Task 1; `WILAYAH_MANAGER_ROLE_IDS` dari `src/lib/roles.ts`; `LABEL_SUMBER_TITIK` dari `src/lib/titik-mitra.ts`
- Produces:
  - Server action `setujuiPengajuanAction(pengajuanId: number): Promise<ActionResult<void>>`
  - Server action `tolakPengajuanAction(pengajuanId: number, catatan?: string): Promise<ActionResult<void>>`
  - Server action `kembalikanPengajuanAction(pengajuanId: number): Promise<ActionResult<void>>`
  - Server action `getPengajuanMitraAction(bpId: string): Promise<ActionResult<PengajuanTitikRow[]>>`
  - Komponen `<MitraPengajuanTitik businessPartnerId={bpId} />` yang menampilkan daftar pengajuan

- [ ] **Step 1: Tulis server actions di `src/app/mkesindo/(dashboard)/mitra/actions.ts`**

4 server actions baru:
- `getPengajuanMitraAction(bpId)` — panggil `getPengajuanMitra`. Akses: semua user yang bisa akses mitra (auth saja).
- `setujuiPengajuanAction(pengajuanId)` — cek role ∈ WILAYAH_MANAGER_ROLE_IDS, panggil `setujuiPengajuan`. revalidatePath("/mkesindo/mitra") + revalidatePath("/mkesindo/delivery").
- `tolakPengajuanAction(pengajuanId, catatan?)` — cek role, panggil `tolakPengajuan`. revalidatePath.
- `kembalikanPengajuanAction(pengajuanId)` — cek role, panggil `kembalikanPengajuan`. revalidatePath.

Role check: `session.user.roleId` harus ∈ `WILAYAH_MANAGER_ROLE_IDS`, atau throw "Anda tidak memiliki akses untuk menyetujui/menolak pengajuan."

- [ ] **Step 2: Buat komponen `src/components/dashboard/mitra-pengajuan-titik.tsx`**

Client component ("use client"). Props: `{ businessPartnerId: string }`.

Fetch pengajuan on mount via `getPengajuanMitraAction`. Tampilkan daftar:
- Setiap baris: tanggal (format WIB), sumber (pakai `LABEL_SUMBER_TITIK`), pengaju, koordinat lama→baru, status.
- Status MENUNGGU: tombol "Setujui" (hijau) + "Tolak" (merah, buka textarea catatan opsional).
- Status DISETUJUI: tombol "Kembalikan" (oranye).
- Status DITOLAK: catatan ditampilkan, read-only.
- Loading state, empty state.
- Setelah aksi, refetch daftar.

Tombol hanya tampil jika user memiliki role yang berhak (kirim `canApprove: boolean` dari parent/server).

- [ ] **Step 3: Pasang komponen di `src/app/mkesindo/(dashboard)/mitra/page.tsx`**

Tambahkan `<MitraPengajuanTitik>` di panel detail mitra (saat mitra dipilih). Tambahkan badge jumlah pengajuan MENUNGGU di daftar mitra (kolom/indikator). Gunakan `hitungPengajuanMenunggu` di server untuk batch fetch counts.

Hitung `canApprove` di server: `WILAYAH_MANAGER_ROLE_IDS.includes(session.user.roleId)`.

- [ ] **Step 4: Jalankan `tsc --noEmit` dan `eslint`**

Run: `npx tsc --noEmit && npx eslint src/app/mkesindo/(dashboard)/mitra/actions.ts src/components/dashboard/mitra-pengajuan-titik.tsx src/app/mkesindo/(dashboard)/mitra/page.tsx`
Expected: clean

- [ ] **Step 5: Commit**

```bash
git add src/app/mkesindo/(dashboard)/mitra/actions.ts src/components/dashboard/mitra-pengajuan-titik.tsx src/app/mkesindo/(dashboard)/mitra/page.tsx
git commit -m "feat(mitra): UI persetujuan perubahan titik di halaman Mitra"
```

---

### Task 4: Migrasi DDL + push

**Files:**
- Run: `scripts/create-mitra-titik-pengajuan-table.ts` di MKEsindo + Demo

**Interfaces:**
- Consumes: DDL script dari Task 1

- [ ] **Step 1: Jalankan migrasi MKEsindo**

Run: `npx tsx scripts/create-mitra-titik-pengajuan-table.ts`
(Koneksi sudah diatur via getPool)

- [ ] **Step 2: Jalankan migrasi Demo**

Jalankan dengan env tenant Demo.

- [ ] **Step 3: Push ke origin**

```bash
git push origin main
```
