# Kesimpulan Pengiriman Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Panel "Kesimpulan Pengiriman" di Validasi Rute yang menilai satu Jadwal dengan aturan terukur (waktu, perilaku, pengiriman, kendaraan, kelengkapan) plus sudut pandang penjualan (mitra sekitar rute belum pesan, calon mitra Overture).

**Architecture:** Penilaian = fungsi murni di `src/lib/kesimpulan/` yang dijalankan di klien dari data yang sudah dimuat dialog (jadwal, analisis jejak, cek kendaraan, health check) ditambah satu route handler `GET /api/mkesindo/kesimpulan-pengiriman` yang mengirim catatan driver (istirahat/BBM/SOS/terkendala), ambang tersimpan, kandidat mitra sekitar, dan kandidat Overture dalam kotak wilayah rute. Ambang & tempat Overture disimpan di Postgres (`getPgPool`), diimpor bulanan lewat skrip Python + DuckDB.

**Tech Stack:** Next.js 16 route handler (`auth()` + `canAccessAllPT || canView(perms,"delivery")`), mssql `getPool`, Postgres `getPgPool`, React + base-ui, MapLibre (route-map.tsx), `node --test` + tsx, Python 3 + `duckdb` (impor saja).

**Spec:** `docs/superpowers/specs/2026-12-09-kesimpulan-pengiriman-design.md`

## Global Constraints

- Semua ambang bawaan & aturan persis seperti tabel di spec; ambang dibaca dari pengaturan per perusahaan (fallback ke bawaan per kunci).
- Batas ngebut 70 km/j: `BATAS_NGEBUT_KMJ` (src/lib/analisis-jejak.ts) tetap 70; kotak kecepatan peta (route-map.tsx, kini kuning `> 80`) diubah memakai `BATAS_NGEBUT_KMJ` (`≥ 70`).
- Berhenti tanpa catatan dinilai penuh sejak hari pertama — tidak ada masa sosialisasi atau kelonggaran istirahat.
- Kode perusahaan untuk Postgres didapat dengan cara yang sama seperti `src/lib/queries/jejak-armada.ts` (per sesi/tenant), bukan hard-code `"mkesindo"`.
- Waktu DB `GETDATE()` = UTC-naif; tampilkan WIB (`formatTime`). Tanggal operasional mengikuti `businessDate` dialog.
- Hanya Es Kristal (/mkesindo). Teks UI, komentar, commit: Bahasa Indonesia. Jangan komentar `//` di antara atribut JSX (pakai `{/* */}` di atas elemen).
- Lint lama di route-validation-dialog.tsx (2 error ref-saat-render sekitar baris 590/596) jangan disentuh.
- Verifikasi browser: hanya membaca; jangan menyimpan data operasional. Mengubah ambang hanya di Demo (`dev-demo`).
- Skrip DDL per tenant wajib dijalankan sebelum deploy (MKEsindo + Demo); catat di ringkasan akhir.

## Review Focus

- **Pengiriman belum berangkat / belum tiba:** tidak ada temuan palsu (mis. "tiba telat" dari estimasi kosong); status `sementara: true`. Tes di Task 2.
- **Jejak GPS tidak ada (armada tanpa GPS):** aturan B/C menjadi `tidak_dinilai` satu baris, bukan "semua tujuan tidak didatangi". Tes di Task 3.
- **Berhenti yang sebagian tertutup istirahat:** hanya menit di luar catatan yang dihitung (berhenti 40 mnt, istirahat 25 mnt → 15 mnt). Tes di Task 3.
- **Mitra dengan < 3 pesanan atau pesanan di hari yang sama:** tidak jatuh ke `telat_pesan`; mitra yang sudah pesan/terkirim hari itu tidak muncul. Tes di Task 4.
- **Pengaturan tersimpan sebagian / nilai rusak (negatif, baikMaks > perhatianMaks):** kunci rusak jatuh ke bawaan, tidak membuat semua temuan "baik". Tes di Task 1.

---

### Task 1: Ambang & penyimpanan pengaturan

**Files:**
- Create: `src/lib/kesimpulan/ambang.ts`, `src/lib/queries/kesimpulan-pengaturan.ts`, `scripts/create-kesimpulan-tables.ts`
- Test: `src/lib/__tests__/kesimpulan-ambang.test.ts`

**Interfaces:**
- Produces:
  - `interface AmbangTiga { baikMaks: number; perhatianMaks: number }`
  - `interface AmbangKesimpulan { berangkatTelatMnt: AmbangTiga; tungguBerangkatMnt: AmbangTiga; lamaMuatMnt: AmbangTiga; tibaTelatMnt: AmbangTiga; ngebutKmj: number; ngebutMasalahKmj: number; ngebutMasalahMnt: number; berhentiTanpaCatatanMnt: AmbangTiga; berhentiMinMnt: number; keluarJalurKm: number; keluarJalurMnt: number; bongkarLamaMnt: number; returPersen: AmbangTiga; banKurangPersen: AmbangTiga; bbmDatangBar: number; selisihKmPersen: number; koridorM: number; mitraTelatFaktor: number; mitraTidurHari: number; mitraMinPesanan: number; calonConfidenceMin: number; calonJarakMitraM: number }`
  - `AMBANG_BAWAAN: AmbangKesimpulan` — nilai spec: 15/45, 15/30, 45/90, 30/60, 70, 90, 10, 15/45, 5, 5, 15, 30, 10/25, 10/20, 1, 15, 1000, 1.5, 30, 3, 0.5, 75.
  - `gabungAmbang(simpan: unknown): AmbangKesimpulan` — tiap kunci dipakai hanya bila angka finit ≥ 0 (AmbangTiga: keduanya valid dan `baikMaks ≤ perhatianMaks`); selain itu bawaan.
  - `tingkatTiga(nilai: number, a: AmbangTiga): "baik" | "perhatian" | "masalah"`
  - Postgres `kesimpulan_pengaturan (perusahaan_kode TEXT PRIMARY KEY, ambang JSONB NOT NULL DEFAULT '{}', diubah_oleh TEXT, diubah_pada TIMESTAMPTZ NOT NULL DEFAULT now())`
  - `getAmbangKesimpulan(kode: string): Promise<AmbangKesimpulan>`, `simpanAmbangKesimpulan(kode: string, ambang: AmbangKesimpulan, oleh: string): Promise<void>` (upsert)

- [ ] **Step 1: Tes gagal** — `gabungAmbang(null)` = `AMBANG_BAWAAN`; `gabungAmbang({ ngebutKmj: 80 }).ngebutKmj === 80` dan kunci lain bawaan; `{ ngebutKmj: -1 }` → 70; `{ berangkatTelatMnt: { baikMaks: 50, perhatianMaks: 20 } }` → `{15,45}`; `{ berangkatTelatMnt: { baikMaks: 10 } }` → `{15,45}`; `tingkatTiga(15,{15,45})="baik"`, `(16)="perhatian"`, `(45)="perhatian"`, `(46)="masalah"`.
- [ ] **Step 2:** `node --import tsx --test src/lib/__tests__/kesimpulan-ambang.test.ts` → FAIL (modul tidak ada).
- [ ] **Step 3:** Implementasi `ambang.ts`; query Postgres mengikuti pola `src/lib/queries/listrik.ts`; skrip DDL `CREATE TABLE IF NOT EXISTS` (pola `scripts/create-listrik-tables.ts`) — tabel `tempat_overture` dibuat di Task 5, bukan di sini.
- [ ] **Step 4:** Tes → PASS; `npx tsc --noEmit -p .` bersih (abaikan `.next/`).
- [ ] **Step 5:** Commit `feat(kesimpulan): ambang penilaian pengiriman dan tabel pengaturannya`.

### Task 2: Aturan waktu, kendaraan, kelengkapan + status akhir

**Files:**
- Create: `src/lib/kesimpulan/aturan.ts`, `src/lib/kesimpulan/tipe.ts`
- Test: `src/lib/__tests__/kesimpulan-aturan.test.ts`

**Interfaces:**
- Consumes: Task 1 `AmbangKesimpulan`, `tingkatTiga`; `VehicleCheckRow`, `psiAman`, `JumlahBan`, `FUEL_BAR_MAX` (src/lib/vehicle-check-types.ts).
- Produces (`tipe.ts`):
  - `type Tingkat = "baik" | "perhatian" | "masalah" | "info" | "tidak_dinilai"`
  - `type Pihak = "driver" | "muat" | "satpam" | "data_mitra" | "info"`
  - `type Bahasan = "waktu" | "perilaku" | "pengiriman" | "kendaraan" | "kelengkapan"`
  - `type KodeAturan = "berangkat_telat" | "tunggu_berangkat" | "lama_muat" | "tiba_telat" | "ngebut" | "berhenti_tanpa_catatan" | "keluar_jalur" | "urutan_beda" | "tidak_didatangi" | "hanya_melintas" | "drop_meleset" | "bongkar_lama" | "retur" | "health_check" | "tekanan_ban" | "bbm_datang" | "selisih_km" | "muatan_lebih" | "tiba_tanpa_inspeksi" | "sinyal_hilang" | "pin_di_pabrik" | "tanpa_jejak"`
  - `interface Temuan { kode: KodeAturan; bahasan: Bahasan; tingkat: Tingkat; pihak: Pihak; judul: string; rincian?: string; fokus?: { lat: number; lng: number } }`
  - `interface CatatanDriver { istirahat: { mulai: string; selesai: string | null; keterangan: string }[]; bbm: { mulai: string; selesai: string | null }[]; sos: { waktu: string; jenis: string }[]; terkendala: { jadwalDetailId: number; alasan: string }[] }` (bbm.mulai = WaktuMasukSpbu ?? WaktuIsi, selesai = WaktuIsi)
  - `interface MasukanKesimpulan { sekarang: string; jadwal: { jamJadwal: string; mulaiMuat: string | null; selesaiMuat: string | null; berangkat: string | null; estimasiKembali: string | null; tiba: { jam: string; sumber: "INSPEKSI" | "MANUAL" | "OTOMATIS" } | null; muatan: number; kapasitas: number | null; retur: number }; cekBerangkat: VehicleCheckRow | null; cekDatang: VehicleCheckRow | null; healthCheck: { lolos: boolean; ambilAlih: boolean } | null; jumlahBan: JumlahBan; jejak: { analisis: AnalisisJejak; titik: [number, number][]; waktu: (number | null)[]; kecepatan: (number | null)[]; final: boolean } | null; tujuan: { id: number; nomor: number; nama: string }[]; catatan: CatatanDriver }`
  - `interface Kesimpulan { status: "baik" | "perlu_perhatian" | "bermasalah"; sementara: boolean; temuan: Temuan[] }`
  - `aturan.ts`: `nilaiWaktu(m, a): Temuan[]`, `nilaiKendaraan(m, a): Temuan[]`, `nilaiKelengkapan(m, a): Temuan[]`, `statusAkhir(temuan: Temuan[]): Kesimpulan["status"]`, `nilaiKesimpulan(m: MasukanKesimpulan, a: AmbangKesimpulan): Kesimpulan` (merangkai semua `nilai*`, termasuk `nilaiPerilaku`/`nilaiPengiriman` dari Task 3 — di Task ini ekspor stub yang mengembalikan `[]`).
  - `sementara = jadwal.tiba == null`. Urutan `temuan`: masalah, perhatian, info, tidak_dinilai, baik.

- [ ] **Step 1: Tes gagal** (helper `jam(hh:mm)` ISO pada 2026-12-09 UTC):
  - jadwal 05.00, selesai muat 04.50, berangkat 05.24 → `berangkat_telat` perhatian, pihak driver; selesai muat 05.19 → pihak muat.
  - selesai muat 05.19, berangkat 05.24 → `tunggu_berangkat` baik; berangkat 05.55 → masalah.
  - mulai 04.05 selesai 05.19 (74 mnt) → `lama_muat` perhatian.
  - estimasi 09.21, tiba 09.34 (INSPEKSI) → `tiba_telat` baik; tiba null → tidak ada temuan `tiba_telat`, `sementara=true`.
  - healthCheck null → masalah; `{lolos:false, ambilAlih:true}` → perhatian; lolos → baik.
  - jumlahBan 6, ban belakang `BKI_LUAR` 60 psi (psiAman belakang) → `tekanan_ban` sesuai % kurang; semua sama psiAman → baik.
  - cekDatang fuelBar 1 → `bbm_datang` info; 3 → tidak ada.
  - muatan 400, kapasitas 380 → `muatan_lebih` perhatian.
  - tiba sumber MANUAL → `tiba_tanpa_inspeksi` perhatian; INSPEKSI → tidak ada.
  - `selisih_km`: odometer berangkat 1000, datang 1100, jejak titik sepanjang ±80 km → perhatian (25%); tanpa jejak → tidak ada.
  - `statusAkhir`: [masalah, baik] → bermasalah; [perhatian, info] → perlu_perhatian; [info, tidak_dinilai, baik] → baik.
- [ ] **Step 2:** jalankan tes → FAIL.
- [ ] **Step 3:** Implementasi. Jarak jejak = jumlah `jarakM` antar titik berurutan (src/lib/klasifikasi-berhenti.ts). Judul ringkas dengan angka, mis. "Berangkat terlambat 24 menit dari jadwal 05.00".
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5:** Commit `feat(kesimpulan): aturan waktu, kendaraan, dan kelengkapan pengiriman`.

### Task 3: Aturan perilaku & proses pengiriman

**Files:**
- Modify: `src/lib/kesimpulan/aturan.ts` (ganti stub `nilaiPerilaku`, `nilaiPengiriman`)
- Test: `src/lib/__tests__/kesimpulan-aturan.test.ts`

**Interfaces:**
- Consumes: Task 2 tipe; `AnalisisJejak`, `MasalahTujuan`, `CatatanPerjalanan` (src/lib/analisis-jejak.ts).
- Produces: `nilaiPerilaku(m, a): Temuan[]`, `nilaiPengiriman(m, a): Temuan[]`, `menitTakTertutup(b: { mulai: string; selesai: string }, catatan: CatatanDriver): number`.

- [ ] **Step 1: Tes gagal** (bangun `AnalisisJejak` tangan atau dari fixture `analisis-jejak.test.ts`):
  - `jejak = null` → satu temuan `tanpa_jejak` tidak_dinilai (bahasan perilaku) dan TIDAK ada `tidak_didatangi`.
  - ngebut dihitung langsung dari `kecepatan`/`waktu` dengan `a.ngebutKmj`: puncak 85 selama 3 mnt → perhatian; puncak 92 → masalah; total ≥ 70 km/j selama 11 mnt (puncak 80) → masalah; tidak ada → baik.
  - berhenti `di_jalur` 40 mnt, istirahat 20 mnt di dalamnya → `menitTakTertutup` = 20 → `berhenti_tanpa_catatan` perhatian; istirahat 25 mnt → 15 → baik (≤ baikMaks); tanpa catatan → 40 → perhatian; dua berhenti 30 mnt → 60 → masalah; berhenti jenis `pabrik`/`bongkar` tidak dihitung; berhenti 4 mnt (< `berhentiMinMnt`) tidak dihitung; istirahat `selesai=null` menutup sampai `sekarang`.
  - keluar_jalur `menujuDrop` tak kosong → diabaikan; `tempuhM` 3000, 10 mnt → perhatian; `tempuhM` 6000 → masalah.
  - urutan kunjungan beda → `urutan_beda` info.
  - masalah tujuan: `tidak_didatangi` → masalah; sama + terkendala `{alasan:"Lokasi tutup"}` → perhatian dengan rincian alasan; `hanya_melintas` → perhatian; `drop_meleset` → perhatian pihak data_mitra; `bongkar_lama` → info; `pin_di_pabrik` → perhatian data_mitra.
  - `retur` 40 dari 359 (11%) → perhatian.
  - catatan `sinyal_hilang` → `sinyal_hilang` tidak_dinilai "data tidak lengkap".
- [ ] **Step 2:** tes → FAIL.
- [ ] **Step 3:** Implementasi. Urutan kunjungan & masalah per tujuan diambil dari `AnalisisJejak` (lihat field `kunjungan`/`masalah` di analisis-jejak.ts). `fokus` diisi lat/lng temuan bila ada (dipakai untuk "lihat di peta").
- [ ] **Step 4:** Tes → PASS (seluruh suite `node --import tsx --test src/lib/__tests__/*.test.ts`).
- [ ] **Step 5:** Commit `feat(kesimpulan): aturan perilaku driver dan proses pengiriman`.

### Task 4: Penjualan (mitra sekitar & calon Overture) — modul murni

**Files:**
- Create: `src/lib/kesimpulan/penjualan.ts`, `src/lib/kesimpulan/kategori-overture.json`
- Test: `src/lib/__tests__/kesimpulan-penjualan.test.ts`

**Interfaces:**
- Consumes: `jarakM`, `jarakKeGarisM` (src/lib/klasifikasi-berhenti.ts); Task 1 ambang.
- Produces:
  - `kategori-overture.json`: array string `taxonomy.primary` relevan — `restaurant, indonesian_restaurant, diner, coffee_shop, cafe, grocery_store, convenience_store, chicken_restaurant, bakery, fast_food_restaurant, food_stand, food_court, juice_bar, tea_room, seafood_restaurant, fish_market, market, supermarket, catering, noodles_restaurant, street_food, bar, beverage_store` (dipakai juga oleh skrip impor Task 5).
  - `interface MitraKandidat { bpId: string; nama: string; marketing: string | null; lat: number; lng: number; tanggalPesanan: string[] /* YYYY-MM-DD, desc, 180 hari */; rataKantong: number | null }`
  - `type KelompokMitra = "telat_pesan" | "tidur" | "belum_pernah" | "belum_jadwal"`
  - `kelompokMitra(tanggalPesanan: string[], tanggal: string, a: AmbangKesimpulan): { kelompok: KelompokMitra; intervalHari: number | null; hariSejakPesan: number | null }` — interval = median selisih hari antar ≤ 8 pesanan terakhir, hanya bila jumlah ≥ `mitraMinPesanan`.
  - `jarakKeJalur(t: {lat:number;lng:number}, jalur: {lat:number;lng:number}[], waktu?: (number|null)[]): { m: number; waktu: number | null }` — jarak minimum ke segmen + waktu titik terdekat.
  - `interface MitraSekitar extends MitraKandidat { kelompok: KelompokMitra; intervalHari: number | null; hariSejakPesan: number | null; jarakM: number; lewatPada: number | null }`
  - `pilihMitraSekitar(kandidat: MitraKandidat[], jalur, waktu, tanggal: string, a): MitraSekitar[]` — saring ≤ `koridorM`; urut prioritas telat_pesan, tidur, belum_pernah, belum_jadwal lalu jarak.
  - `interface TempatOverture { id: string; nama: string; kategori: string; confidence: number; lat: number; lng: number; alamat: string | null }`
  - `pilihCalonMitra(tempat: TempatOverture[], pinMitra: {lat:number;lng:number}[], jalur, a): (TempatOverture & { jarakM: number })[]` — ≤ `koridorM`, confidence ≥ min, kategori dalam json, > `calonJarakMitraM` dari semua pin; urut jarak lalu confidence desc.
  - `tautanGoogleMaps(lat: number, lng: number): string` = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`.

- [ ] **Step 1: Tes gagal** (tanggal "2026-12-09"):
  - pesanan tiap 3 hari, terakhir 2026-12-01 (8 hari) → telat_pesan, interval 3; terakhir 2026-12-07 → belum_jadwal.
  - 2 pesanan saja, terakhir 10 hari lalu → belum_jadwal (bukan telat_pesan); terakhir 40 hari lalu → tidur.
  - tanpa pesanan → belum_pernah.
  - mitra 900 m dari garis jalur masuk, 1.100 m tidak; urutan hasil mengikuti prioritas.
  - Overture: confidence 0,4 dibuang; kategori `school` dibuang; tempat 50 m dari pin mitra dibuang; 200 m dari pin tetap.
  - `tautanGoogleMaps(-7.86, 111.46)` sama persis dengan format di atas.
- [ ] **Step 2:** tes → FAIL.
- [ ] **Step 3:** Implementasi (impor JSON dengan `import kategori from "./kategori-overture.json"`).
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5:** Commit `feat(kesimpulan): pemilihan mitra sekitar rute dan calon mitra Overture`.

### Task 5: Tabel & impor Overture Places

**Files:**
- Modify: `scripts/create-kesimpulan-tables.ts` (tambah tabel)
- Create: `scripts/impor-overture.py`

**Interfaces:**
- Produces: Postgres `tempat_overture (id TEXT PRIMARY KEY, nama TEXT NOT NULL, kategori TEXT NOT NULL, confidence REAL NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, alamat TEXT, rilis TEXT NOT NULL, diimpor_pada TIMESTAMPTZ NOT NULL DEFAULT now())` + indeks `(lat, lng)`. Data global (bukan per perusahaan).
- CLI: `python -I scripts/impor-overture.py --rilis 2026-11-18.0 --bbox 110.9,-8.4,112.2,-7.4 [--tulis]` — tanpa `--tulis` hanya mencetak jumlah per kategori; dengan `--tulis` upsert (`ON CONFLICT (id) DO UPDATE`) dan hapus baris kotak itu yang `rilis` lain. Kotak bawaan = wilayah kerja Ponorogo–Madiun–Trenggalek–Pacitan–Ngawi (`110.9,-8.4,112.2,-7.4`).

- [ ] **Step 1:** Tambah DDL; jalankan `npx tsx scripts/create-kesimpulan-tables.ts` (MKEsindo) → tabel ada (`\d tempat_overture` / query information_schema).
- [ ] **Step 2:** Tulis skrip: baca kredensial `DIRECTORY_DB_*` dari `.env` (parser sederhana), DuckDB `httpfs` + `postgres` extension, `SET s3_region='us-west-2'`, filter `bbox`, `taxonomy.primary IN (kategori-overture.json)`, `confidence ≥ 0.3` (filter halus; ambang tampil tetap di aplikasi), alamat = `addresses[1].freeform`.
- [ ] **Step 3:** Pratinjau: `python -I scripts/impor-overture.py --rilis 2026-11-18.0` → mencetak total > 0 dan rincian kategori.
- [ ] **Step 4:** `--tulis` → `SELECT count(*) FROM tempat_overture` sama dengan total pratinjau.
- [ ] **Step 5:** Commit `feat(kesimpulan): tabel dan skrip impor Overture Places` (tanpa data).

### Task 6: Data server + route handler

**Files:**
- Create: `src/lib/queries/kesimpulan-pengiriman.ts`, `src/app/api/mkesindo/kesimpulan-pengiriman/route.ts`

**Interfaces:**
- Consumes: Task 1 `getAmbangKesimpulan`; Task 2 `CatatanDriver`; Task 4 `MitraKandidat`, `TempatOverture`.
- Produces:
  - `getDataKesimpulan(jadwalId: number, kode: string): Promise<DataKesimpulan | null>` dengan `interface DataKesimpulan { ambang: AmbangKesimpulan; catatan: CatatanDriver; mitra: MitraKandidat[]; pinMitra: { lat: number; lng: number }[]; overture: TempatOverture[]; tanggal: string /* tanggal operasional YYYY-MM-DD */ }`
  - Kotak wilayah = min/max lat-lng pin tujuan jadwal + pabrik, dilebarkan `koridorM` (+ 2 km cadangan untuk jalur aktual yang melenceng).
  - `mitra`: mitra berpin di kotak, **kecuali** mitra di jadwal ini, mitra yang pada `tanggal` punya SO (`IsDeleted=0`) atau ada di Jadwal lain/Takeaway, dan `DashboardMitraCadangan`; `tanggalPesanan` = tanggal SO 180 hari (desc); `rataKantong` = rata-rata qty per SO; `marketing` = nama dari `bp.SalesmanID`.
  - `pinMitra` = semua pin mitra di kotak (termasuk yang dikecualikan) — untuk menyaring Overture.
  - Route: `GET ?jadwalId=` → 401 tanpa sesi, 403 tanpa izin delivery (pola `src/app/api/mkesindo/pengiriman-tiba/route.ts`), 404 bila jadwal tidak ada; `PUT` body `AmbangKesimpulan` → `simpanAmbangKesimpulan` hanya untuk izin ubah Pengiriman (`canEdit(perms,"delivery")` atau setara yang dipakai papan), lalu kembalikan ambang hasil `gabungAmbang`.

- [ ] **Step 1:** Implementasi query (tiga query MSSQL paralel + dua query Postgres).
- [ ] **Step 2:** Uji manual di dev: `curl`/browser `GET /api/mkesindo/kesimpulan-pengiriman?jadwalId=15199` (Truk 73, 9 Des) dengan sesi → JSON berisi `catatan` (array kosong), `mitra` > 0, `overture` > 0 (setelah Task 5), `ambang` = bawaan.
- [ ] **Step 3:** `npx tsc --noEmit -p .` + `npx eslint` berkas baru bersih.
- [ ] **Step 4:** Commit `feat(kesimpulan): data server dan route handler kesimpulan pengiriman`.

### Task 7: Panel Kesimpulan di Validasi Rute + peta + pengaturan

**Files:**
- Create: `src/components/dashboard/kesimpulan-pengiriman.tsx`
- Modify: `src/components/dashboard/route-validation-dialog.tsx`, `src/components/dashboard/route-map.tsx`

**Interfaces:**
- Consumes: Task 2/3 `nilaiKesimpulan`, Task 4 `pilihMitraSekitar`, `pilihCalonMitra`, `tautanGoogleMaps`, Task 6 route.
- Produces:
  - `KesimpulanPengiriman({ masukan: Omit<MasukanKesimpulan,"catatan"> | null, jalur: {lat:number;lng:number}[], waktuJalur: (number|null)[], jadwalId: number, kapasitas: number | null, muatan: number, bolehAtur: boolean, ringkas: boolean, onFokus(f: {lat:number;lng:number}): void, onPenanda(p: PenandaPenjualan[]): void })`
  - `interface PenandaPenjualan { jenis: "mitra" | "calon"; id: string; nama: string; lat: number; lng: number; kelompok?: KelompokMitra }`
  - route-map.tsx: prop baru `penandaPenjualan?: PenandaPenjualan[]` — titik mitra (warna sesuai kelompok, prioritas tinggi menonjol) dan calon (ikon toko, abu-abu); klik → popup nama + tautan Google Maps untuk calon.

- [ ] **Step 1:** Komponen: fetch route Task 6 sekali per `jadwalId` (state biasa, bukan useTransition); kepala = lencana status (Baik hijau / Perlu Perhatian kuning / Bermasalah merah) + "sementara" bila belum tiba; daftar temuan masalah lalu perhatian (ikon ✓/⚠/✕, pihak sebagai chip kecil, klik temuan ber-`fokus` → `onFokus`); rincian per bahasan dalam `<details>`; bagian **Penjualan**: "Mitra sekitar belum pesan" (kelompok sebagai chip, marketing, pesanan terakhir, "dilewati 300 m · 07.12"), baris sisa kapasitas bila `kapasitas - muatan > 0`, "Calon mitra (Overture)" dengan tautan "Buka di Google Maps". Tombol pengaturan (ikon gir) bila `bolehAtur` → dialog form ambang (angka per kunci, tombol "Kembalikan bawaan", simpan via `PUT`).
- [ ] **Step 2:** Pasang di dialog (bukan Draft) setelah blok Bukti/inspeksi; `masukan` dirakit dari state dialog yang sudah ada (jadwal, `analisis`, `jejakData`, `vehicleChecks`, `healthCheck`, `tibaTanpaCek`/tiba inspeksi, `totalRetur`, `jumlahBanArmada`); estimasi kembali = `JamAktualBerangkat + DurasiMenit`. Ikut dalam capture Bagikan (`ringkas` saat `capturing`, tanpa tombol gir & tautan).
- [ ] **Step 3:** route-map.tsx: `KotakKecepatan` pakai `BATAS_NGEBUT_KMJ` (≥ 70) menggantikan `> 80`; render `penandaPenjualan`.
- [ ] **Step 4:** Verifikasi browser (dev, MKEsindo, hanya baca): buka Truk 73 jadwal 05.00 tanggal 9 Des → panel tampil dengan status, temuan berangkat telat, health check, tekanan ban; bagian Penjualan berisi mitra & calon; penanda muncul di peta; tidak ada error konsol. Ubah ambang hanya di `dev-demo`.
- [ ] **Step 5:** `npx tsc --noEmit -p .`, eslint berkas yang diubah (hanya 2 error lama di dialog), seluruh suite tes lulus.
- [ ] **Step 6:** Commit `feat(validasi-rute): panel Kesimpulan Pengiriman dengan penilaian dan peluang penjualan`.

---

**Setelah semua task:** jalankan `scripts/create-kesimpulan-tables.ts` untuk Demo (`DEPLOYMENT_HOLDING_KODE=demo ESKRISTAL_PERUSAHAAN_KODE=demokristal`) — tabel Postgres sama untuk semua tenant, cukup sekali per server Postgres; impor Overture cukup sekali (global). Perbarui memori `kesimpulan-pengiriman.md`.
