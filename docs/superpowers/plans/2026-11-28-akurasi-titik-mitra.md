# Akurasi Titik Mitra Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Titik mitra makin akurat dari kegiatan lapangan (drop driver di luar radius, kunjungan marketing), dengan log setiap perubahan titik dan status titik per mitra.

**Architecture:** Modul murni `src/lib/titik-mitra.ts` (konstanta, jarak, status). Semua penulis titik lewat helper log di `src/lib/queries/mitra-titik-log.ts` (tabel `DashboardMitraTitikLog`). Aplikasi Driver: slide "Drop di lokasi ini" menggantikan slide Tiba di luar radius. Aplikasi Marketing: titik dari GPS + popup betulkan titik saat kunjungan di luar radius. Status & Riwayat Titik di detail mitra.

**Tech Stack:** Next.js 16 (server actions `runAction`/`AppError`), mssql (`getPool`, transaksi `sql.Transaction`), React, Leaflet, `node --test` + tsx.

**Spec:** `docs/superpowers/specs/2026-11-28-akurasi-titik-mitra-design.md`

## Global Constraints

- Radius tiba/kunjungan normal tetap **100 m**; di luar itu (atau stop tanpa titik) slide **"Drop di lokasi ini"** MENGGANTIKAN slide Tiba di tempat yang sama.
- Titik **langsung diganti** (tanpa persetujuan); tidak ada pilihan drop tanpa memindahkan titik.
- Slide Drop/pembetulan titik hanya aktif bila akurasi GPS **≤ 50 m**; GPS ditolak/tak ada → nonaktif dengan pesan.
- Log mencatat: posisi lama, posisi baru, jarak, sumber, akun, waktu, pengiriman/kunjungan terkait. Sumber: `DRIVER_DROP` | `KUNJUNGAN` | `MARKETING_PIN` | `MITRA_FORM` | `LOKASI_PENGIRIMAN` | `JADIKAN_UTAMA` | `CADANGAN` | `PENGAJUAN`.
- Status (titik utama saja): Belum ada titik / Baru dipindah (log ≤ **14 hari** & belum diverifikasi sesudahnya) / Terverifikasi (kunjungan atau tiba dalam 100 m dari titik saat ini dalam **60 hari**) / Belum terverifikasi.
- Pengiriman yang memakai lokasi tambahan (`JadwalDetail.LokasiPengirimanID`) memperbarui pin lokasi tambahan itu, bukan pin utama.
- Hanya Es Kristal/MKEsindo (bukan Es Balok). Logika di aplikasi, bukan trigger DB.
- Teks UI & komentar Bahasa Indonesia; commit Bahasa Indonesia. Jangan `//` di antara atribut JSX.
- Verifikasi browser: JANGAN menyimpan/menghapus data.

## Review Focus

- **Stop tanpa titik:** slide Drop tetap muncul (posisi lama log = NULL), bukan pesan "Koordinat tujuan tidak tersedia" buntu. Uji `perluSlideDrop(null, ...)` di Task 1.
- **Akurasi GPS buruk (> 50 m) atau tidak diketahui:** slide nonaktif, server menolak. Uji `gpsCukupAkurat` (Task 1) + validasi server (Task 3/4).
- **Titik sama/berjarak 0 (simpan ulang form tanpa ubah pin):** tidak membuat baris log baru. Uji di Task 2 (`perluCatat`).
- **Stop dengan lokasi tambahan:** yang diubah pin `DashboardMitraLokasiPengiriman`, bukan `DashboardMitraLocation`. Task 3.
- **Verifikasi yang terjadi SEBELUM titik dipindah** tidak boleh membuat status "Terverifikasi". Uji `statusTitikMitra` di Task 1.

---

### Task 1: Modul murni titik mitra

**Files:**
- Create: `src/lib/titik-mitra.ts`
- Test: `src/lib/__tests__/titik-mitra.test.ts`

**Interfaces:**
- Produces:
  - `RADIUS_TIBA_M = 100`, `AKURASI_MAKS_M = 50`, `HARI_BARU_DIPINDAH = 14`, `HARI_TERVERIFIKASI = 60`
  - `type SumberTitik = "DRIVER_DROP" | "KUNJUNGAN" | "MARKETING_PIN" | "MITRA_FORM" | "LOKASI_PENGIRIMAN" | "JADIKAN_UTAMA" | "CADANGAN" | "PENGAJUAN"`
  - `LABEL_SUMBER_TITIK: Record<SumberTitik, string>` (mis. "Drop driver", "Kunjungan marketing", "Pin marketing", "Form mitra", "Lokasi pengiriman", "Jadikan utama", "Stok cadangan", "Pengajuan")
  - `jarakMeter(a: {lat:number;lng:number}, b: {lat:number;lng:number}): number` (haversine)
  - `gpsCukupAkurat(akurasiM: number | null | undefined): boolean` — true hanya bila angka finit ≤ 50
  - `perluSlideDrop(jarakKeTitikM: number | null): boolean` — true bila null (tanpa titik) atau > 100
  - `type StatusTitik = "belum_ada" | "baru_dipindah" | "terverifikasi" | "belum_terverifikasi"`
  - `statusTitikMitra(m: { titik: {lat:number;lng:number} | null; dipindahPada: string | null /* ISO log terakhir */; verifikasi: { pada: string; lat: number; lng: number }[] }, sekarang: Date): StatusTitik` — verifikasi dihitung hanya bila `pada` ≥ dipindahPada (bila ada), ≤ 60 hari, dan jarak ke titik saat ini ≤ 100 m.
  - `LABEL_STATUS_TITIK: Record<StatusTitik, string>`, `URUTAN_PERLU_DICEK: StatusTitik[] = ["baru_dipindah", "belum_ada", "belum_terverifikasi"]`

- [ ] **Step 1: Tes gagal** — `SEKARANG = new Date("2026-11-28T05:00:00Z")`, `T = {lat:-7.86,lng:111.46}`:
  - `jarakMeter` 0,001° lintang ≈ 111 m (±1).
  - `gpsCukupAkurat`: 50 → true, 50.1 → false, null/undefined/NaN → false.
  - `perluSlideDrop`: null → true, 100 → false, 100.5 → true.
  - status: titik null → `belum_ada`; dipindahPada 3 hari lalu tanpa verifikasi → `baru_dipindah`; dipindahPada 20 hari lalu tanpa verifikasi → `belum_terverifikasi`; verifikasi 10 hari lalu di T (jarak 0) tanpa dipindahPada → `terverifikasi`; verifikasi 61 hari lalu → `belum_terverifikasi`; verifikasi 5 hari lalu tapi dipindahPada 2 hari lalu (verifikasi SEBELUM pindah) → `baru_dipindah`; verifikasi 1 hari lalu 500 m dari T → bukan terverifikasi.
- [ ] **Step 2:** `node --import tsx --test src/lib/__tests__/titik-mitra.test.ts` → FAIL (modul tidak ada).
- [ ] **Step 3:** Implementasi (import relatif bila perlu helper lain).
- [ ] **Step 4:** Tes → PASS; seluruh suite `node --import tsx --test src/lib/__tests__/*.test.ts` lulus.
- [ ] **Step 5:** Commit `feat(titik-mitra): modul jarak, akurasi GPS & status titik`.

### Task 2: Tabel log + semua penulis titik tercatat

**Files:**
- Create: `scripts/create-mitra-titik-log-table.ts`, `src/lib/queries/mitra-titik-log.ts`
- Modify: `src/lib/queries/mitra-location.ts` (`setMitraLocation`), `src/lib/queries/mitra-lokasi-pengiriman.ts` (`simpanAlamatDanLokasiMitra` UPDATE/INSERT lokasi tambahan; `jadikanLokasiUtama` cabang DELETE pin), `src/lib/queries/mitra-cadangan.ts`, `src/lib/queries/mitra-pengajuan.ts:358`, `src/lib/queries/mitra-lengkap.ts:74`, `src/app/mkesindo/(dashboard)/mitra/actions.ts:214`, `src/app/mkesindo/pemasaran-app/actions.ts:277`; `scripts/saas-dump-eskristal-schema.ts` (daftar tabel)
- Test: `src/lib/__tests__/mitra-titik-log.test.ts` (bagian murni)

**Interfaces:**
- Consumes: Task 1 (`SumberTitik`, `jarakMeter`).
- Produces:
  - Tabel `DashboardMitraTitikLog` sesuai spec "Data" (+ indeks `(BusinessPartnerID, TitikLogID DESC)`); skrip idempoten, jalankan SEKALI di DB MKEsindo (hanya DDL).
  - `perluCatat(lama: {lat:number;lng:number}|null, baru: {lat:number;lng:number}|null): boolean` — false bila keduanya null atau jarak < 1 m (murni, diuji).
  - `catatPerubahanTitik(exec: Exec, e: { businessPartnerId: string; lokasiPengirimanId: number | null; lama: {lat:number;lng:number}|null; baru: {lat:number;lng:number}|null; sumber: SumberTitik; akunId: string; akurasiM?: number | null; jadwalDetailId?: number | null; visitLogId?: number | null }): Promise<void>` — tidak menulis bila `!perluCatat`.
  - `bacaTitik(exec, bpId, lokasiPengirimanId | null): Promise<{lat,lng}|null>` (dengan UPDLOCK bila dalam transaksi).
  - `ubahTitikMitra(e: { businessPartnerId; lokasiPengirimanId: number|null; lat; lng; sumber; akunId; akurasiM?; jadwalDetailId?; visitLogId? }, exec?: Exec): Promise<{ lama: {lat,lng}|null }>` — transaksi sendiri bila tanpa `exec`: baca lama → tulis (utama via `setMitraLocation`, tambahan via UPDATE Latitude/Longitude) → log.
  - `getRiwayatTitik(bpId: string, limit = 50): Promise<RiwayatTitikRow[]>` dengan `RiwayatTitikRow { titikLogId; lokasiPengirimanId; latLama; lngLama; latBaru; lngBaru; jarakM; sumber: SumberTitik; akurasiM; jadwalDetailId; olehAkunId; olehNama: string | null; pada: string }` (nama akun dari Postgres akun bila mudah; boleh null).
  - `setMitraLocation(input & { sumber: SumberTitik; akurasiM?: number | null }, exec?)` — sekarang mencatat log otomatis (baca lama dalam exec yang sama).
- [ ] **Step 1:** Tes `perluCatat` (null/null → false; null→titik → true; titik→null → true; geser 0,5 m → false; geser 50 m → true) → FAIL → implement → PASS.
- [ ] **Step 2:** Skrip tabel + jalankan `npx tsx scripts/create-mitra-titik-log-table.ts` (dua kali, tanpa galat).
- [ ] **Step 3:** Query modul + arahkan SEMUA penulis titik di daftar Files ke log dengan sumber yang sesuai (form mitra = `MITRA_FORM`, lokasi tambahan form = `LOKASI_PENGIRIMAN`, jadikan utama = `JADIKAN_UTAMA` termasuk cabang hapus pin, cadangan hapus/pulihkan = `CADANGAN`, pengajuan disetujui = `PENGAJUAN`, pemasaran `setMitraLocationAction` = `MARKETING_PIN`). Penulisan dalam transaksi pemanggil memakai `exec` pemanggil.
- [ ] **Step 4:** `grep -rn "DashboardMitraLocation\|DashboardMitraLokasiPengiriman" src/lib src/app` — setiap INSERT/UPDATE/MERGE/DELETE yang menyentuh Latitude/Longitude atau baris pin harus melewati log; catat hasil grep di laporan.
- [ ] **Step 5:** `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p .` bersih; tes lulus. Commit `feat(titik-mitra): log riwayat titik untuk semua penulis titik`.

### Task 3: Aplikasi Driver — slide "Drop di lokasi ini"

**Files:**
- Modify: `src/components/driver-app/steps/pengiriman-step.tsx` (watchPosition ±176; slide ±394), `src/app/mkesindo/driver-app/actions.ts` (`recordStopArrivalAction` ±83), `src/lib/queries/pengiriman-jadwal.ts` (`recordStopArrival` ±3107)
- Modify: tabel `DashboardPengirimanStopDelivery` + kolom `TibaLatitude DECIMAL(10,7) NULL`, `TibaLongitude DECIMAL(10,7) NULL`, `TibaAkurasiM INT NULL` (tambahkan ke skrip Task 2 atau skrip sendiri `scripts/create-tiba-gps-columns.ts`; idempoten, jalankan sekali)

**Interfaces:**
- Consumes: Task 1 (`perluSlideDrop`, `gpsCukupAkurat`, `jarakMeter`, `RADIUS_TIBA_M`), Task 2 (`ubahTitikMitra`).
- Produces:
  - `recordStopArrival(jadwalDetailId: number, gps?: { lat: number; lng: number; akurasiM: number | null }): Promise<number>` — menyimpan Tiba* bila diberikan (dipakai status "Terverifikasi").
  - `recordStopArrivalAction(jadwalDetailId: number, gps?: {...})` meneruskan posisi.
  - `dropDiLokasiIniAction(input: { jadwalDetailId: number; lat: number; lng: number; akurasiM: number }): Promise<ActionResult<number>>` — validasi: driver pemilik jadwal (pola sama dengan recordStopArrivalAction), stop belum tiba, `gpsCukupAkurat`, jarak ke titik lokasi stop > 100 m atau titik tidak ada (≤ 100 m → AppError "Gunakan geser Tiba"); lalu `ubahTitikMitra({ lokasiPengirimanId: stop.LokasiPengirimanID, sumber: "DRIVER_DROP", jadwalDetailId, akurasiM })`, perbarui `JadwalDetail.KirimLatitude/KirimLongitude` stop itu, lalu `recordStopArrival(jadwalDetailId, gps)`.
- [ ] **Step 1:** `position` state menyimpan `akurasiM` (`pos.coords.accuracy`) dari watchPosition.
- [ ] **Step 2:** Di posisi slide: `canShowArrivalSwipe` (≤ 100 m) → slide Tiba seperti sekarang + kirim gps; selain itu bila `perluSlideDrop` → `SwipeToConfirm` label "Geser: Drop di lokasi ini", nonaktif (dengan teks "Menunggu GPS akurat (±N m)") bila `!gpsCukupAkurat`; setelah digeser → Dialog konfirmasi: judul "Perbarui titik mitra?", isi "Titik mitra di sistem berjarak {N} m dari posisi Anda. Apakah posisi Anda sekarang lokasi mitra yang benar?" (stop tanpa titik: "Mitra belum punya titik. Simpan posisi Anda sebagai titik mitra?"), tombol "Ya, perbarui titik mitra" / "Batal" → `dropDiLokasiIniAction` → `onArrived()`.
- [ ] **Step 3:** tsc + eslint file yang diubah bersih (kecuali galat lama). Commit `feat(driver-app): drop di luar radius memperbarui titik mitra`.

### Task 4: Aplikasi Marketing — titik dari GPS & betulkan titik saat kunjungan

**Files:**
- Modify: `src/components/pemasaran-app/tambah-kunjungan-sheet.tsx` (pin-drop ±293–440, radius ±592), `src/app/mkesindo/pemasaran-app/actions.ts` (`setMitraLocationAction` ±269, `confirmKunjunganAction` ±302)

**Interfaces:**
- Consumes: Task 1, Task 2 (`ubahTitikMitra`, `setMitraLocation` dengan sumber).
- Produces:
  - `setMitraLocationAction(input: { businessPartnerId; latitude; longitude; alamat; akurasiM: number })` — tolak bila `!gpsCukupAkurat`; sumber `MARKETING_PIN`.
  - `perbaruiTitikKunjunganAction(input: { businessPartnerId: string; latitude: number; longitude: number; akurasiM: number }): Promise<ActionResult<void>>` — kepemilikan mitra (sama dengan confirmKunjunganAction), akurasi, lalu `ubahTitikMitra` untuk pin TERDEKAT (`pinTerdekat(getSemuaPinMitra)`; utama → lokasiPengirimanId null, tambahan → id-nya), sumber `KUNJUNGAN`.
- [ ] **Step 1:** Pasang titik: ganti geser-pin manual dengan tombol "Pakai posisi saya" (GPS `enableHighAccuracy`, tampilkan ±akurasi; nonaktif bila > 50 m); peta hanya pratinjau.
- [ ] **Step 2:** Di luar radius: ganti pesan buntu dengan tombol/slide "Perbarui titik ke posisi saya" → Dialog konfirmasi (teks sama dengan driver, kata "Anda") → `perbaruiTitikKunjunganAction` → kunjungan dapat lanjut (pin lokal diperbarui, `withinRadius` jadi true).
- [ ] **Step 3:** tsc + eslint bersih. Commit `feat(pemasaran-app): titik mitra dari GPS & pembetulan titik saat kunjungan`.

### Task 5: Status titik, daftar "Perlu dicek", Riwayat Titik

**Files:**
- Create: `src/lib/queries/status-titik-mitra.ts`, `src/components/riwayat-titik-mitra.tsx` (dipakai dashboard & aplikasi Marketing)
- Modify: `src/components/pemasaran-app/mitra-detail.tsx`, `src/components/pemasaran-app/mitra-tab.tsx` (chip status + bagian "Perlu dicek"), `src/components/dashboard/mitra-list.tsx` (chip status di daftar/form + Riwayat Titik di `MitraFormDialog`), aksi yang memuat data (`src/app/mkesindo/pemasaran-app/actions.ts`, `src/app/mkesindo/(dashboard)/mitra/actions.ts`)

**Interfaces:**
- Consumes: Task 1 (`statusTitikMitra`, label, urutan), Task 2 (`getRiwayatTitik`), Task 3 (StopDelivery `TibaLatitude/TibaLongitude`).
- Produces:
  - `getStatusTitikMitra(bpIds: string[]): Promise<Map<string, StatusTitik>>` — satu kueri agregat: titik utama (`DashboardMitraLocation`), log terakhir per mitra (titik utama, `LokasiPengirimanID IS NULL`), verifikasi = `DashboardMarketingVisitLog` (IsTerverifikasi=1, VerifiedAt, Latitude/Longitude) + `DashboardPengirimanStopDelivery` (JamTiba, TibaLatitude/TibaLongitude) untuk stop mitra itu dengan lokasi utama, dalam 60 hari; lalu `statusTitikMitra` per mitra.
  - `getRiwayatTitikAction(bpId)` di kedua sisi (akses: marketing hanya mitra miliknya; dashboard `requireModuleAccess("mitra")`).
  - `RiwayatTitikMitra({ businessPartnerId, muat: (id) => Promise<ActionResult<RiwayatTitikRow[]>> })` — daftar: waktu, sumber (label), oleh, jarak pindah, posisi lama→baru (tautan Google Maps), pengiriman terkait bila ada.
- [ ] **Step 1:** Kueri + aksi; status tampil sebagai chip (Terverifikasi hijau, Baru dipindah amber, Belum terverifikasi abu, Belum ada titik merah).
- [ ] **Step 2:** Aplikasi Marketing: bagian "Perlu dicek" di tab Mitra, urut `URUTAN_PERLU_DICEK` lalu nama.
- [ ] **Step 3:** tsc + eslint + seluruh tes. Verifikasi browser (tanpa menyimpan): chip & Riwayat Titik tampil di dashboard Mitra. Commit `feat(titik-mitra): status titik, daftar Perlu dicek, Riwayat Titik`.
