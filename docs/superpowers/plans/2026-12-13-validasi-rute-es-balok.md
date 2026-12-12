# Validasi Rute Es Balok Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dialog Validasi Rute untuk rit Es Balok (PMPutra/PMPersada/PMPakis) — periksa rute rencana vs GPS, nilai pengiriman, dan betulkan rit/pesanan langsung ke ERP — tanpa menyentuh kode Es Kristal.

**Architecture:** Modul murni (`src/lib/validasi-rute-es-balok/*`) memegang aturan kunci, rumus, versi, dan penyusunan data; modul server (`src/lib/queries/validasi-rute-es-balok*.ts`) membaca/menulis ERP + tabel dashboard dalam transaksi; handler bersama dipanggil dari `actions.ts` tiap PT dengan guard PT-nya; komponen klien baru di `src/components/dashboard/validasi-rute-es-balok/` menggantikan `detail-rit-es-balok.tsx`.

**Tech Stack:** Next.js 16 (build khusus — baca `node_modules/next/dist/docs/` bila ragu), React 19, Tailwind v4, Base UI Dialog/Select, react-leaflet + `map-controls`/`peta-tile`, @dnd-kit, mssql (`getCompanyPool`), pg (`getPgPool`), OSRM, `node:test` + tsx.

**Spec:** `docs/superpowers/specs/2026-12-12-validasi-rute-es-balok-design.md`

## Global Constraints

- **Tidak satu file Es Kristal pun diubah**: `route-validation-dialog.tsx`, `route-map.tsx`, `kesimpulan-pengiriman.tsx`, `penjualan-pengiriman.tsx`, `catatan-jadwal.tsx`, `log-pergerakan.tsx`, `pengiriman-board.tsx`, `src/app/mkesindo/**`, `src/lib/queries/pengiriman-jadwal.ts`, `src/lib/queries/kesimpulan-pengiriman.ts`. Modul netral `lib/analisis-jejak`, `lib/klasifikasi-berhenti`, `lib/kesimpulan/*`, `lib/optimasi-rute`, `lib/share-image`, `lib/osrm`, `components/dashboard/map-controls*`, `peta-tile` hanya diimpor, tidak diubah. Cek di akhir: `git diff --stat main -- <daftar itu>` kosong.
- Komponen klien tidak boleh mengimpor `@/lib/queries/*` (menarik mssql/pg → build gagal "Can't resolve dns/net/tls"). Tipe dari sana hanya lewat `import type`.
- Tulis ERP hanya: `PMP_Penjadwalan` (SopirID, KernetID, Catatan, ModifiedDate), `PMP_PenjadwalanDetail` (IsDeleted, PenjadwalanID, INSERT), `PMP_Pemesanan` (kolom samakan qty + AlasanBedaRealisasi + ModifiedDate). Tidak pernah menyentuh uang jalan, kas/bank, NoDokumen, PMP_Realisasi, PMP_Penyelesaian.
- Setiap tulis ERP: satu transaksi, cek versi di dalam transaksi, `ModifiedDate = GETDATE()`, satu baris `DashboardErpAuditBalok`.
- ID detail baru: `'01' + CAST(MAX(CAST(SUBSTRING(PenjadwalanDetailID,3,20) AS BIGINT)) + 1 AS varchar)` di transaksi `SERIALIZABLE` dengan `WITH (UPDLOCK, HOLDLOCK)` atas baris `LEFT(PenjadwalanDetailID,2) = '01'`; ulangi bila error 2627, maks 3×.
- Samakan qty: `BalokKecilPesanan = BalokKecilRealisasi`, `BalokBesarPesanan = BalokBesarRealisasi`, `JumlahPesanan = kecil + besar`, `BalokKecilTotal = kecil × BalokKecilHarga`, `BalokBesarTotal = besar × BalokBesarHarga`, `JumlahTotal = kecilTotal + besarTotal`. NULL dihitung 0.
- Selesai Muat (tanda manual dashboard) mengunci isi rit (keluarkan/pindah/tambah). Catatan, sopir/kernet, samakan qty tetap boleh. Batal hanya selama rit belum terdeteksi keluar pabrik (GPS).
- Izin tulis: siapa pun yang lolos `requirePmputra/requirePmpersada/requirePmpakis` PT itu. ID pengguna audit = `session.user.id`, nama = `session.user.username`.
- Kode alasan ERP belum diketahui: `KODE_ERP_ALASAN` semua `null` → kolom `AlasanBedaRealisasi` tidak diubah sampai peta kode diisi.
- Tabel dashboard dibuat di DB "utama" tiap PT (`FINAC_ES_PO`, `FINAC_ES_TB`, `FINAC_ES_PAKIS`), cek `DB_NAME()` sebelum DDL, hanya `CREATE TABLE IF NOT EXISTS`.
- Teks UI, komentar, dan pesan commit dalam Bahasa Indonesia. Hindari padding berlebih.
- Tes: `node --import tsx --test src/lib/__tests__/*.test.ts` (semua harus lulus); `npx tsc --noEmit -p .` bersih; `npx eslint <file yang diubah>` tanpa error baru.

## Review Focus

1. Rit/pesanan diubah di ERP desktop saat dialog terbuka → simpan ditolak dengan "Data rit sudah berubah di ERP — muat ulang", tanpa menulis apa pun (Task 4, uji rollback).
2. Rit tanpa satu pun pin mitra (keadaan sekarang: 0 pin) → dialog tetap jalan: tanpa rute rencana, Optimalkan nonaktif dengan alasan, analisis & Kesimpulan menandai "tidak dinilai" (Task 2 `titikRencana`, Task 7).
3. ID detail bentrok (PK 2627) → coba ulang dengan ID berikutnya, maks 3×, lalu galat jelas (Task 2 `denganUlangBentrok`).
4. Pesanan yang sama aktif di dua rit (data ERP kotor) → Tambah ditolak; Pindah hanya memindah baris di rit asal (Task 4).
5. Samakan qty dengan harga/realisasi NULL atau 0 → total 0, tidak NaN; tidak ada perubahan bila sudah sama (Task 2 `hitungSamakanQty`).

---

### Task 1: Skema tabel dashboard (3 PT)

**Files:**
- Create: `scripts/create-validasi-rute-es-balok-schema.ts`

Pola persis `scripts/create-balok-target-schema.ts` (TARGETS sama, cek `DB_NAME()`, `IF OBJECT_ID(...,'U') IS NULL CREATE TABLE`), mencetak OK per tabel per PT.

Tabel (semua `CreatedAt datetime NOT NULL DEFAULT GETDATE()` kecuali disebut):
- `DashboardPengirimanUrutanBalok (PenjadwalanID varchar(16), PemesananID varchar(16), Urutan int NOT NULL, Terkunci bit NOT NULL DEFAULT 0, UrutanSebelum int NULL, UpdatedByUserID varchar(64) NULL, UpdatedAt datetime NOT NULL DEFAULT GETDATE(), PK (PenjadwalanID, PemesananID))`
- `DashboardPengirimanCatatanBalok (PenjadwalanID varchar(16) PK, Catatan nvarchar(500) NOT NULL, UpdatedByUserID varchar(64) NULL, UpdatedByNama nvarchar(100) NULL, UpdatedAt datetime NOT NULL DEFAULT GETDATE())`
- `DashboardPengirimanSelesaiMuatBalok (PenjadwalanID varchar(16) PK, DitandaiOlehID varchar(64) NOT NULL, DitandaiOlehNama nvarchar(100) NULL, DitandaiPada datetime NOT NULL DEFAULT GETDATE(), DibatalkanOlehID varchar(64) NULL, DibatalkanPada datetime NULL)` — baris dengan `DibatalkanPada` terisi = tidak aktif; tandai ulang = UPDATE baris itu (kosongkan pembatalan).
- `DashboardPemesananSalinanBalok (PemesananID varchar(16) PK, BalokKecilPesanan decimal(13,0) NULL, BalokBesarPesanan decimal(13,0) NULL, JumlahTotal decimal(23,4) NULL, Sumber varchar(16) NOT NULL, DiambilPada datetime NOT NULL DEFAULT GETDATE())` — `Sumber` ∈ `papan` | `samakan`.
- `DashboardPemesananAlasanBedaBalok (PemesananID varchar(16) PK, Kategori varchar(32) NOT NULL, Teks nvarchar(300) NULL, KodeErp varchar(16) NULL, OlehID varchar(64) NOT NULL, OlehNama nvarchar(100) NULL, Pada datetime NOT NULL DEFAULT GETDATE())`
- `DashboardErpAuditBalok (AuditID bigint IDENTITY PK, Aksi varchar(32) NOT NULL, Tabel varchar(64) NOT NULL, Kunci varchar(64) NOT NULL, Sebelum nvarchar(max) NULL, Sesudah nvarchar(max) NULL, OlehID varchar(64) NOT NULL, OlehNama nvarchar(100) NULL, Pada datetime NOT NULL DEFAULT GETDATE())` + index `(Kunci, Pada)`.
- `DashboardKesimpulanAmbangBalok (Id int PK DEFAULT 1 CHECK (Id = 1), AmbangJson nvarchar(max) NOT NULL, UpdatedByUserID varchar(64) NULL, UpdatedAt datetime NOT NULL DEFAULT GETDATE())`

- [ ] **Step 1:** Tulis skrip.
- [ ] **Step 2:** Jalankan `npx tsx scripts/create-validasi-rute-es-balok-schema.ts`. Expected: 7 baris `OK` × 3 PT, tanpa galat. Jalankan sekali lagi → tetap OK (idempoten).
- [ ] **Step 3:** Commit `feat(validasi-rute-es-balok): skema tabel dashboard per PT`.

---

### Task 2: Aturan murni + tes

**Files:**
- Create: `src/lib/validasi-rute-es-balok/aturan.ts`, `src/lib/validasi-rute-es-balok/alasan.ts`
- Test: `src/lib/__tests__/validasi-rute-es-balok.test.ts`

**Interfaces — Produces** (semua murni, aman di klien):
```ts
// aturan.ts
export type AksiIsi = "keluarkan" | "pindah" | "tambah";
export function bolehUbahIsi(selesaiMuat: boolean): boolean;            // !selesaiMuat
export function bolehBatalSelesaiMuat(sudahKeluarPabrik: boolean): boolean;
export interface QtyPesanan { kecilPesanan: number|null; besarPesanan: number|null; kecilRealisasi: number|null; besarRealisasi: number|null; kecilHarga: number|null; besarHarga: number|null; jumlahTotal: number|null }
export interface HasilSamakan { kecil: number; besar: number; jumlah: number; kecilTotal: number; besarTotal: number; jumlahTotal: number; totalLama: number; berubah: boolean }
export function hitungSamakanQty(q: QtyPesanan): HasilSamakan;
export function bedaRealisasi(q: QtyPesanan): boolean;                 // pesanan ≠ realisasi (null = 0)
export function idDetailBerikut(maks: bigint | number | null): string;  // '01' + (maks+1); null → '011'
export async function denganUlangBentrok<T>(coba: () => Promise<T>, maks?: number): Promise<T>; // ulang bila err.number === 2627, default 3
export interface BarisVersi { id: string; aktif: boolean; ritId: string | null; stempel: string }
export function versiRit(ritModified: string | null, detail: BarisVersi[]): string; // deterministik: urutkan detail by id, gabung "id:aktif:ritId:stempel"
export function versiPesanan(p: { modified: string | null } & QtyPesanan): string;
export interface UrutanSimpan { pemesananId: string; urutan: number; terkunci: boolean; urutanSebelum: number | null }
export function terapkanUrutan<T extends { id: string }>(pesanan: T[], simpan: UrutanSimpan[]): T[]; // yang tersimpan menurut urutan, sisanya di belakang menurut nama asal
export function titikRencana(pabrik: {lat:number;lng:number} | null, tujuan: ({lat:number;lng:number} | null)[]): {lat:number;lng:number}[]; // [] bila pabrik null atau tak ada pin; else pabrik, pin..., pabrik
export function perjalananRit<P>(perjalanan: P[], ritIds: string[], ritId: string): P | null; // rit ke-i ↔ perjalanan ke-i (sama dgn susunBlok)
// alasan.ts
export const KATEGORI_ALASAN: { kode: string; label: string; wajibTeks: boolean }[];
// kode tepat: mitra_minta_kurang "Mitra minta kurang", mitra_minta_tambah "Mitra minta tambah", stok_kurang "Stok pabrik kurang", rusak "Balok rusak/pecah", salah_input "Salah input pesanan", lainnya "Lainnya" (wajibTeks true)
export const KODE_ERP_ALASAN: Record<string, string | null>; // semua null untuk saat ini
```

- [ ] **Step 1: Tes gagal** — `validasi-rute-es-balok.test.ts`:
```ts
test("samakan qty menghitung total dari realisasi × harga", () => {
  const h = hitungSamakanQty({ kecilPesanan: 0, besarPesanan: 0, kecilRealisasi: 0, besarRealisasi: 120, kecilHarga: 7700, besarHarga: 15400, jumlahTotal: 0 });
  assert.deepEqual([h.kecil, h.besar, h.jumlah, h.kecilTotal, h.besarTotal, h.jumlahTotal, h.totalLama, h.berubah], [0, 120, 120, 0, 1848000, 1848000, 0, true]);
});
test("samakan qty dengan NULL = 0 dan tidak berubah bila sama", () => {
  const h = hitungSamakanQty({ kecilPesanan: 2, besarPesanan: null, kecilRealisasi: 2, besarRealisasi: null, kecilHarga: null, besarHarga: 10320, jumlahTotal: 0 });
  assert.equal(h.jumlahTotal, 0); assert.equal(h.berubah, false); assert.ok(!Number.isNaN(h.kecilTotal));
});
test("bedaRealisasi", () => { assert.equal(bedaRealisasi({ kecilPesanan: 110, besarPesanan: 20, kecilRealisasi: 110, besarRealisasi: 20, kecilHarga: 1, besarHarga: 1, jumlahTotal: 0 }), false); });
test("idDetailBerikut", () => { assert.equal(idDetailBerikut(436241), "01436242"); assert.equal(idDetailBerikut(null), "011"); });
test("denganUlangBentrok mengulang pada 2627 lalu menyerah", async () => {
  let n = 0;
  assert.equal(await denganUlangBentrok(async () => { if (++n < 3) throw Object.assign(new Error("dup"), { number: 2627 }); return "ok"; }), "ok");
  await assert.rejects(denganUlangBentrok(async () => { throw Object.assign(new Error("dup"), { number: 2627 }); }, 2));
  await assert.rejects(denganUlangBentrok(async () => { throw Object.assign(new Error("lain"), { number: 547 }); }), /lain/);
});
test("versiRit berubah bila detail berubah, stabil terhadap urutan masukan", () => {
  const a = [{ id: "012", aktif: true, ritId: "01a", stempel: "x" }, { id: "011", aktif: true, ritId: "01a", stempel: "y" }];
  assert.equal(versiRit("2026-12-12T10:00:00.000Z", a), versiRit("2026-12-12T10:00:00.000Z", [...a].reverse()));
  assert.notEqual(versiRit("2026-12-12T10:00:00.000Z", a), versiRit("2026-12-12T10:00:00.000Z", [{ ...a[0], aktif: false }, a[1]]));
});
test("terapkanUrutan: tersimpan dulu, sisanya di belakang", () => {
  const r = terapkanUrutan([{ id: "a" }, { id: "b" }, { id: "c" }], [{ pemesananId: "c", urutan: 1, terkunci: false, urutanSebelum: null }, { pemesananId: "a", urutan: 2, terkunci: true, urutanSebelum: 1 }]);
  assert.deepEqual(r.map((x) => x.id), ["c", "a", "b"]);
});
test("titikRencana kosong tanpa pin", () => {
  assert.deepEqual(titikRencana({ lat: 1, lng: 1 }, [null, null]), []);
  assert.equal(titikRencana({ lat: 1, lng: 1 }, [{ lat: 2, lng: 2 }, null]).length, 3);
  assert.deepEqual(titikRencana(null, [{ lat: 2, lng: 2 }]), []);
});
test("perjalananRit memasangkan menurut indeks", () => { assert.equal(perjalananRit(["p1", "p2"], ["r1", "r2", "r3"], "r2"), "p2"); assert.equal(perjalananRit(["p1"], ["r1", "r2"], "r2"), null); });
test("selesai muat mengunci isi; batal hanya sebelum keluar pabrik", () => { assert.equal(bolehUbahIsi(true), false); assert.equal(bolehBatalSelesaiMuat(true), false); });
```
- [ ] **Step 2:** Jalankan `node --import tsx --test src/lib/__tests__/validasi-rute-es-balok.test.ts` → FAIL (modul belum ada).
- [ ] **Step 3:** Implementasi kedua file.
- [ ] **Step 4:** Tes → PASS; seluruh suite tetap lulus.
- [ ] **Step 5:** Commit `feat(validasi-rute-es-balok): aturan murni (kunci, samakan qty, versi, ID)`.

---

### Task 3: Baca data Validasi Rute + salinan pesanan

**Files:**
- Create: `src/lib/queries/validasi-rute-es-balok.ts`
- Modify: `src/lib/papan-pengiriman-es-balok-handlers.ts` (ekspor `jejakDiperluas`, panggil `simpanSalinanPesanan` di `muatPapanEsBalok` secara best-effort — galat hanya `console.warn`)

**Interfaces — Consumes:** Task 2 (`versiRit`, `versiPesanan`, `terapkanUrutan`, `QtyPesanan`). **Produces:**
```ts
export interface PesananValidasi extends QtyPesanan {
  id: string; noDokumen: string; agenId: string | null; agen: string; wilayah: string | null; catatan: string | null;
  kecilRetur: number; besarRetur: number; pembayaran: number; alasanErp: string | null;
  setara: number; versi: string; urutan: UrutanSimpan | null;
  salinan: { kecil: number|null; besar: number|null; jumlahTotal: number|null; pada: string } | null;
  alasan: { kategori: string; teks: string | null; olehNama: string | null; pada: string } | null;
}
export interface RitValidasi {
  id: string; noDokumen: string; nomor: string; tanggal: string /* YYYY-MM-DD dari Tanggal */;
  kendaraanId: string; kendaraanNama: string; kapasitas: number | null;
  sopirId: string | null; sopir: string | null; kernetId: string | null; kernet: string | null; catatanErp: string | null;
  pesanan: PesananValidasi[];            // sudah diurutkan terapkanUrutan
  versi: string;                          // versiRit
  selesaiMuat: { olehNama: string | null; pada: string } | null;
  catatan: { teks: string; olehNama: string | null; pada: string } | null;
  urutanRit: string[];                    // PenjadwalanID rit kendaraan ini pada tanggal itu, urut NoDokumen (untuk perjalananRit)
  ritLainHariIni: { id: string; nomor: string; kendaraanNama: string; selesaiMuat: boolean }[]; // tujuan Pindah
}
export async function getRitValidasi(kode: KodeEsBalok, ritId: string): Promise<RitValidasi>; // AppError "Rit tidak ditemukan" bila terhapus
export async function getSopirEsBalok(kode: KodeEsBalok): Promise<{ id: string; nama: string }[]>;   // PMP_Sopir aktif, urut nama
export async function getPesananBelumTerjadwal(kode: KodeEsBalok, tanggal: string): Promise<PesananValidasi[]>; // tanggal sama, tidak void/terhapus, tanpa detail aktif
export async function simpanSalinanPesanan(kode: KodeEsBalok, pesananIds: string[]): Promise<void>; // INSERT … WHERE NOT EXISTS, Sumber 'papan'; hanya pesanan yang rit-nya belum Selesai Muat
```
Catatan: urutan bawaan = nama agen (sama Papan). Pesanan, setara, dan relasi agen memakai query yang sama dengan `getPapanBalok`/`getPesananBalokHari` (impor, jangan salin bila bisa). `versi` detail memakai `CONVERT(varchar(20), Timestamp, 1)` sebagai `stempel`.

- [ ] **Step 1:** Implementasi.
- [ ] **Step 2:** Skrip sementara `scripts/_cek-validasi-tmp.ts` memanggil `getRitValidasi("pmputra", <ID rit kemarin dari PMP_Penjadwalan>)` dan mencetak ringkasan; Expected: pesanan & versi terisi, tanpa galat. Hapus skrip setelahnya.
- [ ] **Step 3:** `npx tsc --noEmit -p .` bersih; commit `feat(validasi-rute-es-balok): baca data rit & salinan pesanan`.

---

### Task 4: Tulis ERP + dashboard, dengan audit

**Files:**
- Create: `src/lib/queries/validasi-rute-es-balok-tulis.ts`
- Create: `scripts/uji-tulis-validasi-rute-es-balok.ts` (uji di dalam transaksi yang di-ROLLBACK)

**Interfaces — Consumes:** Task 2, Task 3. **Produces** (semua menerima `oleh: { id: string; nama: string | null }` dan opsional `tx?: sql.Transaction` — bila diberikan, pakai transaksi itu dan jangan commit; bila tidak, buat sendiri):
```ts
export async function ubahKruRit(kode, ritId: string, versi: string, data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null }, oleh, tx?): Promise<void>;
export async function keluarkanPesanan(kode, ritId: string, versi: string, pemesananId: string, oleh, tx?): Promise<void>;
export async function pindahPesanan(kode, ritAsal: string, versiAsal: string, ritTujuan: string, pemesananId: string, oleh, tx?): Promise<void>;
export async function tambahPesanan(kode, ritId: string, versi: string, pemesananId: string, oleh, tx?): Promise<void>;
export async function samakanQtyPesanan(kode, pemesananId: string, versi: string, alasan: { kategori: string; teks: string | null }, oleh, tx?): Promise<void>;
export async function simpanUrutan(kode, ritId: string, urutan: UrutanSimpan[], oleh, tx?): Promise<void>;   // ganti semua baris rit (DELETE+INSERT)
export async function simpanCatatanRit(kode, ritId: string, teks: string, oleh, tx?): Promise<void>;          // teks kosong = hapus; maks 500
export async function tandaiSelesaiMuat(kode, ritId: string, oleh, tx?): Promise<void>;
export async function batalSelesaiMuat(kode, ritId: string, sudahKeluarPabrik: boolean, oleh, tx?): Promise<void>; // AppError bila sudahKeluarPabrik
export async function simpanAmbangBalok(kode, ambang: unknown, oleh, tx?): Promise<void>; // simpan JSON hasil gabungAmbang
```
Aturan per fungsi (galat = `AppError` berbahasa Indonesia):
- Versi dihitung ulang di dalam transaksi (baca dengan `UPDLOCK`); beda → `"Data rit sudah berubah di ERP — muat ulang"`.
- `keluarkanPesanan`/`pindahPesanan`/`tambahPesanan`: tolak bila rit (asal atau tujuan) Selesai Muat aktif → `"Rit sudah Selesai Muat"`; `pindahPesanan` hanya rit tujuan dengan tanggal (`CAST(Tanggal AS DATE)`) sama, tidak terhapus, berbeda dari asal; pindah hanya baris detail aktif di rit asal.
- `tambahPesanan`: pesanan tanggal sama, `IsVoid = 0 AND IsDeleted = 0`, tidak punya detail aktif di rit mana pun (`"Pesanan sudah ada di rit lain"`); hidupkan baris detail terhapus milik pesanan itu bila ada (`UPDATE … IsDeleted = 0, PenjadwalanID = @rit`), else INSERT dengan `idDetailBerikut` di transaksi SERIALIZABLE dalam `denganUlangBentrok`.
- `samakanQtyPesanan`: kategori harus ada di `KATEGORI_ALASAN`; `lainnya` wajib teks; salinan `Sumber='samakan'` disimpan bila belum ada; UPDATE kolom sesuai Global Constraints; `AlasanBedaRealisasi` hanya diubah bila `KODE_ERP_ALASAN[kategori]` tidak null; upsert `DashboardPemesananAlasanBedaBalok`.
- Audit: `Sebelum`/`Sesudah` = JSON baris yang diubah (kolom yang disentuh saja); `Aksi` ∈ `ubah_kru|keluarkan|pindah|tambah|samakan_qty|selesai_muat|batal_selesai_muat|urutan|catatan|ambang`.

- [ ] **Step 1:** Tulis `scripts/uji-tulis-validasi-rute-es-balok.ts`: buka transaksi pada PMPutra, pilih rit tanggal kemarin dengan ≥2 pesanan dan rit lain tanggal sama, lalu jalankan dan **assert** (melempar bila gagal), semua dalam `tx`, akhiri `tx.rollback()` apa pun hasilnya:
  1. `keluarkanPesanan` → detail `IsDeleted = 1`; audit bertambah 1.
  2. `tambahPesanan` pesanan yang sama → baris lama hidup lagi (tanpa INSERT baru).
  3. `pindahPesanan` → `PenjadwalanID` baris berubah ke rit tujuan.
  4. Versi basi (versi awal dipakai lagi setelah langkah 1) → menolak dengan pesan "sudah berubah".
  5. `tandaiSelesaiMuat` lalu `keluarkanPesanan` → menolak "Selesai Muat".
  6. `samakanQtyPesanan` → kolom total sesuai `hitungSamakanQty`; salinan & alasan tersimpan.
  7. Pesanan yang aktif di rit lain → `tambahPesanan` menolak "sudah ada di rit lain".
  8. INSERT jalur ID baru: pilih pesanan belum terjadwal (bila ada) → ID = `idDetailBerikut(max)`.
  Cetak `LULUS n/8` dan konfirmasi ROLLBACK (hitung ulang baris audit = sama dengan sebelum uji).
- [ ] **Step 2:** Jalankan → gagal (fungsi belum ada).
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Jalankan `npx tsx scripts/uji-tulis-validasi-rute-es-balok.ts` → `LULUS 8/8` (langkah 8 boleh "dilewati" bila tidak ada pesanan belum terjadwal) dan jumlah audit kembali seperti semula.
- [ ] **Step 5:** Commit `feat(validasi-rute-es-balok): tulis ERP terkunci versi + audit` (skrip uji ikut di-commit).

---

### Task 5: Handler + server action 3 PT (data, OSRM, optimasi, penjualan, kesimpulan)

**Files:**
- Create: `src/lib/validasi-rute-es-balok-handlers.ts` (bukan `"use server"`, pola `papan-pengiriman-es-balok-handlers.ts`)
- Modify: `src/app/{pmputra,pmpersada,pmpakis}/(dashboard)/delivery/actions.ts` (+ satu action per handler, masing-masing `runAction` + guard PT + `KODE`)

**Interfaces — Produces** (handler; action = nama sama + `Action`, tanpa parameter `kode`):
```ts
export interface DataValidasiEsBalok {
  rit: RitValidasi; sopirPilihan: { id: string; nama: string }[];
  pabrik: { lat: number; lng: number } | null; pin: Record<string, { lat: number; lng: number }>;
  jejak: TitikJejak[]; perjalanan: Perjalanan | null; sudahKeluarPabrik: boolean;
  rencana: { geometry: [number, number][]; jarakKm: number; durasiMenit: number; legs: RouteLeg[] } | null; // null bila titikRencana kosong / OSRM gagal
  posisi: VehiclePositionRow | null; ambang: AmbangKesimpulan;
}
export async function muatValidasiEsBalok(kode, ritId: string): Promise<DataValidasiEsBalok>;
export async function usulanUrutanEsBalok(kode, ritId: string, kunciIds: string[]): Promise<{ urutan: string[]; sekarang: { menit: number; km: number }; usulan: { menit: number; km: number } }>; // getMatriksPenuh + optimasiUrutan; tujuan tanpa pin tetap di akhir; <2 ber-pin → AppError
export interface DataPenjualanEsBalok { mitra: MitraKandidat[]; overture: TempatOverture[] }
export async function muatPenjualanEsBalok(kode, ritId: string, jalur: { lat: number; lng: number }[]): Promise<DataPenjualanEsBalok>;
export async function muatPesananBelumTerjadwalEsBalok(kode, ritId: string): Promise<PesananValidasi[]>;
// pembungkus tulis: tiap fungsi Task 4 dibungkus dengan oleh = sesi; batalSelesaiMuat menghitung sudahKeluarPabrik di server dari jejakDiperluas + deteksiPerjalanan + perjalananRit
```
- `perjalanan`: `deteksiPerjalanan(jejakDiperluas(...))` → `pisahPerjalananHari` hari rit → `perjalananRit(hariIni, rit.urutanRit, rit.id)`. Rit lanjutan tetap dimuat dari tanggal rit itu sendiri.
- Penjualan Es Balok: kandidat = agen ber-pin (`DashboardAgenLocation`) di sekitar kotak jalur (+ `koridorM`), dengan `tanggalPesanan` 180 hari dari `PMP_Pemesanan` dan `rataKantong` = rata balok setara; kecualikan agen pada rit ini; `bpId` = AgenID. Overture: query `tempat_overture` yang sama (bbox + `calonConfidenceMin`) lewat `getPgPool`. Pemilihan (pilihMitraSekitar/pilihCalonMitra) dilakukan di klien.
- Ambang: `gabungAmbang(AmbangJson)` dari `DashboardKesimpulanAmbangBalok`, bawaan `AMBANG_BAWAAN`.

- [ ] **Step 1:** Implementasi handler + 3 actions.ts.
- [ ] **Step 2:** `npx tsc --noEmit -p .` bersih; skrip sementara memanggil `muatValidasiEsBalok("pmputra", <rit kemarin>)` → mencetak `perjalanan` terisi untuk rit ber-GPS, `rencana` null (0 pin). Hapus skrip.
- [ ] **Step 3:** Commit `feat(validasi-rute-es-balok): handler & server action tiga PT`.

---

### Task 6: Peta Es Balok

**Files:**
- Create: `src/components/dashboard/validasi-rute-es-balok/peta.tsx` (dimuat `next/dynamic` `ssr:false`)

**Interfaces — Produces:**
```ts
export interface TujuanPeta { id: string; nomor: number; nama: string; lat: number; lng: number; tiba: boolean }
export function PetaValidasiEsBalok(props: {
  pabrik: { lat: number; lng: number } | null; tujuan: TujuanPeta[];
  rencana: [number, number][] | null /* [lng,lat] OSRM */; jejak: TitikJejak[];
  analisis: AnalisisJejak | null; posisiTruk: { lat: number; lng: number; heading: number | null } | null;
  fokus: { lat: number; lng: number; n: number } | null; penanda: PenandaPenjualanEsBalok[];
  ruangKiri: number; refit: number;
}): JSX.Element;
export interface PenandaPenjualanEsBalok { jenis: "mitra" | "calon"; id: string; nama: string; lat: number; lng: number; keterangan: string }
```
Bangun dari `PetaTile`, `MapZoomControl`, `MapStyleSwitcher`, `MapAttribution` (seperti `detail-rit-es-balok.tsx`): garis rencana (primary, putus-putus), jejak aktual (oranye), `analisis.berhentiPeta` (CircleMarker amber), `analisis.segmenKeluar` (merah), pin pabrik, pin tujuan bernomor (hijau bila tiba), truk saat ada posisi, penanda penjualan (ungu = mitra, biru = calon), sakelar legenda Rencana/Aktual, fitBounds ke semua titik dengan padding kiri `ruangKiri`, terbang ke `fokus` saat `n` berubah.

- [ ] **Step 1:** Implementasi. **Step 2:** tsc + eslint bersih. **Step 3:** Commit `feat(validasi-rute-es-balok): peta rencana vs aktual`.

---

### Task 7: Dialog — kerangka, header, ringkasan, daftar tujuan, log

**Files:**
- Create: `src/components/dashboard/validasi-rute-es-balok/dialog.tsx`, `daftar-tujuan.tsx`, `log-pergerakan.tsx`, `ringkasan.tsx`
- Create: `src/lib/validasi-rute-es-balok/susun.ts` + tambah tes di `src/lib/__tests__/validasi-rute-es-balok.test.ts`

**Interfaces — Consumes:** Task 5 `DataValidasiEsBalok`, Task 6. **Produces:**
```ts
// susun.ts (murni)
export function masukanAnalisis(d: { pesanan: { id: string; agen: string; agenId: string | null }[]; pin: Record<string,{lat:number;lng:number}>; jejak: TitikJejak[]; perjalanan: Perjalanan | null; pabrik: {lat:number;lng:number}|null; rencana: [number,number][] | null }): MasukanAnalisis | null;
// null bila tanpa perjalanan; TujuanRute.id = Number(pemesananId) (ID ERP selalu digit); hanya tujuan ber-pin; berhenti dari perjalanan.berhenti (menit dibulatkan); titik/waktu/kecepatan dari jejak dalam jendela keluar−5mnt … kembali+5mnt; final = kembali != null
export function teksBagikan(d: { rit: RitValidasi; perjalanan: Perjalanan | null; rencanaKm: number | null }): string;
// baris tepat: "Validasi Rute — {kendaraanNama} · Rit DO {nomor} · {tanggal dd MMM yyyy}", "Sopir: {sopir ?? '-'}{kernet ? ' · ' + kernet : ''}", "Muatan: {setara} / {kapasitas ?? '-'} balok setara", lalu per tujuan "{n}. {agen} — Kecil {k} · Besar {b}{wilayah ? ' (' + wilayah + ')' : ''}", lalu "Jarak rencana: {x} km" bila ada, "Keluar {hh.mm} · Kembali {hh.mm|-}" bila ada perjalanan
export interface DialogValidasiEsBalokProps { buka: boolean; onTutup: () => void; ritId: string; lanjutanDari?: string; actions: ActionsValidasiEsBalok; onBerubah: () => void /* minta Papan muat ulang */ }
export interface ActionsValidasiEsBalok { /* tipe semua action Task 5, bentuk ActionResult<T> */ }
export function DialogValidasiEsBalok(p: DialogValidasiEsBalokProps): JSX.Element;
```
Tata letak (meniru Validasi Rute Es Kristal, ditulis baru): layar ≥ `lg` → peta latar penuh + panel kiri melayang `bg-card/85 backdrop-blur` lebar ±440px; layar sempit/tangkapan → bertumpuk. Header: pill status (pakai `keadaanRit` dari timeline Papan), "Rit n · DO nomor", label Lanjutan, plat, sopir · kernet, NoDokumen, chip Selesai Muat (bila ada), tombol Bagikan, tombol laci Kesimpulan/Penjualan. Ringkasan: muatan/kapasitas (bilah), keluar, kembali, lama di jalan, jarak rencana vs aktual. Daftar tujuan: nomor, agen, Kecil · n / Besar · n, tiba (dari `analisis.kunjungan`) atau "pin lokasi belum dipasang", kejanggalan (`analisis.masalahPerTujuan`, klik → fokus peta), chip "Beda realisasi" bila `bedaRealisasi` dan belum ada alasan. Log: catatan perjalanan + berhenti (klik → fokus). Skeleton saat memuat, galat dengan tombol Coba lagi.

- [ ] **Step 1: Tes gagal** — tambah:
```ts
test("masukanAnalisis null tanpa perjalanan; hanya tujuan ber-pin", () => {
  assert.equal(masukanAnalisis({ pesanan: [], pin: {}, jejak: [], perjalanan: null, pabrik: null, rencana: null }), null);
  const m = masukanAnalisis({ pesanan: [{ id: "0101", agen: "A", agenId: "x" }, { id: "0102", agen: "B", agenId: "y" }], pin: { x: { lat: -7.8, lng: 111.4 } }, jejak: [{ lat: -7.8, lng: 111.4, t: 1000, spd: 0 }], perjalanan: { keluar: 0, kembali: 5000, keluarSebelumAwal: false, berhenti: [], jarakKm: 1 }, pabrik: { lat: -7.9, lng: 111.5 }, rencana: null })!;
  assert.deepEqual(m.tujuan.map((t) => t.id), [101]); assert.equal(m.final, true);
});
// fixture bersama di file tes: ritContoh(n = 2): RitValidasi — kendaraan "AE 9374 US", kapasitas 250, n pesanan Kecil 10 / Besar 5, tanpa selesaiMuat/catatan
test("teksBagikan memuat baris tujuan bernomor", () => {
  const t = teksBagikan({ rit: ritContoh(2), perjalanan: null, rencanaKm: null });
  assert.match(t, /^1\. /m); assert.match(t, /^2\. /m); assert.match(t, /^Muatan: /m);
});
```
- [ ] **Step 2:** Jalankan → FAIL. **Step 3:** Implementasi `susun.ts` + komponen. **Step 4:** Tes PASS, tsc + eslint bersih.
- [ ] **Step 5:** Commit `feat(validasi-rute-es-balok): kerangka dialog, ringkasan, daftar tujuan, log`.

---

### Task 8: Fitur tulis di dialog

**Files:**
- Create: `src/components/dashboard/validasi-rute-es-balok/aksi-isi.tsx` (keluarkan, pindah, tambah), `samakan-qty.tsx`, `selesai-muat.tsx`, `kru.tsx`, `catatan.tsx`, `urutan.tsx`
- Modify: `dialog.tsx`, `daftar-tujuan.tsx`

Perilaku:
- **Kru**: Select sopir & kernet (dari `sopirPilihan`, opsi "— Kosong —"), Input catatan ERP maks 128; simpan → `ubahKruRit`.
- **Keluarkan / Pindah** (menu per baris tujuan, hanya bila `bolehUbahIsi`): Pindah memilih dari `ritLainHariIni` yang belum Selesai Muat. Konfirmasi lewat `konfirmasi()` (`@/components/konfirmasi`).
- **Tambah pesanan**: tombol membuka daftar `muatPesananBelumTerjadwal…` (cari nama agen), pilih satu → `tambahPesanan`.
- Setelah keluarkan/pindah/tambah sukses: toast + peringatan menetap di panel "Periksa uang jalan rit ini di ERP desktop."
- **Selesai Muat**: tombol "Selesai Muat" (konfirmasi) / chip "Selesai Muat · {nama} {jam}" + tombol "Batalkan" (nonaktif dengan tooltip "Truk sudah keluar pabrik" bila `sudahKeluarPabrik`).
- **Samakan qty** (baris dengan `bedaRealisasi`): dialog menampilkan Pesanan vs Realisasi (Kecil/Besar), nilai tagihan lama → baru (`hitungSamakanQty`), pembayaran yang sudah ada (peringatan amber bila > 0), Select kategori `KATEGORI_ALASAN` + teks (wajib untuk "Lainnya"); simpan → `samakanQtyPesanan`.
- **Urutan**: geser (@dnd-kit sortable) hanya bila `bolehUbahIsi`; gembok muncul saat nomor di-hover; "Optimalkan rute" → `usulanUrutanEsBalok` (kirim id terkunci) lalu langsung diterapkan + chip "#n" urutan sebelum + toast "Hemat x mnt / y km"; nonaktif dengan tooltip "Butuh ≥ 2 tujuan berpin" bila kurang; setiap perubahan → `simpanUrutan`.
- **Catatan**: teks singkat opsional di header (maks 500), simpan saat blur/Enter → `simpanCatatanRit`.
- Setiap galat action → toast galat berisi pesan server; setelah sukses → muat ulang data dialog + `onBerubah()`.

- [ ] **Step 1:** Implementasi. **Step 2:** tsc + eslint bersih. **Step 3:** Commit `feat(validasi-rute-es-balok): kru, isi rit, selesai muat, samakan qty, urutan, catatan`.

---

### Task 9: Laci Kesimpulan & Penjualan

**Files:**
- Create: `src/components/dashboard/validasi-rute-es-balok/kesimpulan.tsx`, `penjualan.tsx`, `atur-ambang.tsx`
- Create: `src/lib/validasi-rute-es-balok/kesimpulan.ts` + tes di file tes yang sama

**Interfaces — Produces:**
```ts
// kesimpulan.ts (murni)
export function masukanKesimpulanEsBalok(d: { rit: RitValidasi; perjalanan: Perjalanan | null; analisis: AnalisisJejak | null; masukanAnalisis: MasukanAnalisis | null; rencana: { durasiMenit: number } | null; sekarang: string }): MasukanKesimpulan;
// jadwal.jamJadwal = keluar ?? tanggal 00.00 WIB; berangkat = keluar; selesaiMuat = selesaiMuat?.pada ?? null; mulaiMuat = null; estimasiKembali = keluar + rencana.durasiMenit; tiba = kembali ? { jam, sumber: "OTOMATIS" } : null; muatan = Σ setara; kapasitas; retur = Σ balokSetara(retur); cekBerangkat/cekDatang/healthCheck = null; adaDriver = false; jumlahBan = 6; jejak dari masukanAnalisis (adaRencana = rencana != null); tujuan ber-pin; catatan = CatatanDriver kosong
export function saringTemuanEsBalok(t: Temuan[]): Temuan[]; // buang bahasan "inspeksi" dan pihak "satpam" (tidak ada di Es Balok)
```
- Kesimpulan: `nilaiKesimpulan(masukan, ambang)` → `saringTemuanEsBalok`, tampil per bahasan (waktu/perilaku/pengiriman/kendaraan/kelengkapan) dengan tingkat & klik temuan → fokus peta; tombol "Atur ambang" membuka `atur-ambang.tsx` (form angka untuk tiap field numerik `AmbangKesimpulan` dan `AmbangTiga`, label Indonesia, tombol "Kembalikan bawaan") → `simpanAmbangBalok`.
- Penjualan: `muatPenjualanEsBalok(ritId, jalur)` lalu `pilihMitraSekitar` & `pilihCalonMitra` di klien; daftar dikelompokkan (telat pesan, tidur, belum pernah, calon), klik → fokus peta, tombol Google Maps (`tautanGoogleMaps`), dan kirim penanda ke peta.
- Laci kanan: meluncur dari kanan di atas peta, tertutup awalnya, satu laci aktif (Kesimpulan atau Penjualan).

- [ ] **Step 1: Tes gagal**:
```ts
test("saringTemuanEsBalok membuang inspeksi & satpam", () => {
  const t = [{ bahasan: "inspeksi", pihak: "satpam" }, { bahasan: "perilaku", pihak: "driver" }] as unknown as Temuan[];
  assert.equal(saringTemuanEsBalok(t).length, 1);
});
test("kesimpulan Es Balok tanpa perjalanan tidak melempar", () => {
  const k = nilaiKesimpulan(masukanKesimpulanEsBalok({ rit: ritContoh(2), perjalanan: null, analisis: null, masukanAnalisis: null, rencana: null, sekarang: "2026-12-12T10:00:00.000Z" }), AMBANG_BAWAAN);
  assert.ok(Array.isArray(k.temuan));
});
```
- [ ] **Step 2:** FAIL. **Step 3:** Implementasi. **Step 4:** PASS, tsc + eslint. **Step 5:** Commit `feat(validasi-rute-es-balok): laci Kesimpulan & Penjualan`.

---

### Task 10: Bagikan (satu rit & semua rute)

**Files:**
- Create: `src/components/dashboard/validasi-rute-es-balok/bagikan.tsx`
- Modify: `dialog.tsx`, `src/components/dashboard/papan-pengiriman-es-balok.tsx`

- Menu Bagikan di header dialog: **Seluruhnya** (gambar dialog dengan peta, laci & kontrol disembunyikan, bingkai ulang peta sebelum tangkap), **Data Rute** (gambar tanpa peta, lebar dibatasi), **Detail Rute** (teks `teksBagikan` → `shareTextBlock`). Gambar: `html-to-image` seperti Es Kristal (impor yang sama dari package), lalu `shareImageBlob(blob, "validasi-rute-{nomor}.png", "Validasi Rute")`. Tunggu ukuran stabil + tile siap sebelum tangkap (pelajaran regresi mode melayang).
- **Bagikan Semua Rute** di header Papan (menu sama): untuk tiap rit tanggal itu (urut kendaraan, lalu rit), muat data & tangkap bergiliran lewat satu dialog tersembunyi berukuran potret, gabung dengan `mergeImagesGrid`; mode teks menggabung `teksBagikan` dipisah baris kosong. Indikator "n / total" dan tombol batal.

- [ ] **Step 1:** Implementasi. **Step 2:** tsc + eslint. **Step 3:** Commit `feat(validasi-rute-es-balok): bagikan gambar & teks, semua rute`.

---

### Task 11: Sambungkan ke Papan, hapus dialog lama, verifikasi

**Files:**
- Modify: `src/components/dashboard/papan-pengiriman-es-balok.tsx`, `src/components/dashboard/pengiriman-es-balok-view.tsx`, `src/app/{pmputra,pmpersada,pmpakis}/(dashboard)/delivery/page.tsx`
- Delete: `src/components/dashboard/detail-rit-es-balok.tsx` (beserta prop/action `muatJejakKendaraan` bila tak terpakai lagi)

- Klik kartu rit (termasuk lanjutan → `lanjutanDari`) membuka `DialogValidasiEsBalok` (dynamic import). `onBerubah` → Papan memuat ulang data tanggalnya.
- Verifikasi di browser (`preview_start` "dev", buka `/pmputra/delivery`):
  1. Buka rit kemarin ber-GPS: peta jejak, ringkasan, daftar tujuan, log tampil; tidak ada galat konsol baru.
  2. Laci Kesimpulan & Penjualan terbuka; temuan inspeksi tidak muncul.
  3. Bagikan → Detail Rute menghasilkan teks; Data Rute menghasilkan gambar.
  4. **Jangan** menjalankan aksi tulis ERP pada data produksi dari browser; cukup pastikan tombol tampil/aktif sesuai Selesai Muat (uji tulis sudah di Task 4 dengan rollback). Aksi dashboard-saja (catatan, urutan) boleh dicoba lalu dikembalikan.
  5. `/pmpersada/delivery` dan `/pmpakis/delivery` merender (bila akun tak berakses → catat).
- Cek anti-sasaran: `git diff --stat main -- src/components/dashboard/route-validation-dialog.tsx src/components/dashboard/route-map.tsx src/components/dashboard/kesimpulan-pengiriman.tsx src/components/dashboard/penjualan-pengiriman.tsx src/components/dashboard/catatan-jadwal.tsx src/components/dashboard/log-pergerakan.tsx src/components/dashboard/pengiriman-board.tsx src/app/mkesindo src/lib/queries/pengiriman-jadwal.ts src/lib/queries/kesimpulan-pengiriman.ts src/lib/kesimpulan src/lib/analisis-jejak.ts src/lib/optimasi-rute.ts src/lib/share-image.ts src/lib/osrm.ts` diganti `git diff --stat 0093412 -- <daftar itu>` → harus kosong (0093412 = commit desain, sebelum implementasi).
- [ ] **Step 1:** Implementasi sambungan & hapus file lama. **Step 2:** Seluruh tes + tsc + eslint. **Step 3:** Verifikasi browser 1–5 dengan screenshot. **Step 4:** Commit `feat(validasi-rute-es-balok): sambungkan ke Papan Pengiriman`.
