# Kunjungan v2: Lainnya + Sub-jenis, Mitra Baru, Pengganti Pengajuan

> Desain ini memperluas fitur Kunjungan Terstruktur (v1, 2026-12-28) agar
> menjadi **satu pintu masuk** bagi seluruh aktivitas marketing di lapangan:
> penagihan, pemesanan, pembinaan, eskalasi, dan **pengajuan mitra baru** —
> menggantikan halaman Pengajuan Mitra yang terpisah.

## Latar Belakang & Motivasi

### Masalah saat ini

1. **"Maintenance" terlalu asing** — istilah Inggris yang tidak dipahami
   tim lapangan. Sebenarnya mencakup dua kegiatan berbeda:
   - **Pembinaan**: kunjungan rutin menyapa mitra, cek kondisi penjualan,
     dorong peningkatan pesanan.
   - **Eskalasi**: ada masalah serius — keluhan, mitra mau berhenti, perlu
     tindak lanjut atasan.

2. **Pengajuan Mitra Baru terpisah** — marketing harus keluar dari flow
   kunjungan, buka halaman `/pemasaran-app/pengajuan/baru`, isi form
   lengkap terpisah. Padahal NOO (New Outlet Opening) juga merupakan
   kunjungan: datang ke lokasi, ambil foto, catat GPS.

3. **Dua flow, satu tujuan** — kunjungan existing mitra dan pengajuan
   mitra baru keduanya melakukan hal serupa (GPS, foto, catat hasil)
   tapi lewat jalur yang berbeda.

### Solusi

Menyatukan semuanya ke dalam satu form Tambah Kunjungan:

- Ganti chip `MAINTENANCE` → `LAINNYA`, yang membuka sub-pilihan
  `PEMBINAAN` dan/atau `ESKALASI`.
- Tambahkan mode **Mitra Baru** di selector mitra — marketing bisa
  kunjungi lokasi calon mitra baru langsung dari flow kunjungan.
- Hapus halaman Pengajuan Mitra yang terpisah.

## Tujuan

- Marketing hanya perlu satu tombol untuk semua jenis kunjungan.
- Pengajuan mitra baru tercatat sebagai kunjungan lengkap (GPS, foto,
  timestamp) dan menunggu persetujuan admin.
- Existing flow tetap berfungsi persis sama (backward compatible).
- Chip jenis kontekstual: Penagihan dan Pemesanan tidak muncul untuk
  mitra baru (belum jadi mitra, belum bisa transaksi).

## Non-tujuan

- Tidak mengubah flow persetujuan pengajuan di dashboard admin — tetap
  lewat panel Pemasaran yang sudah ada.
- Tidak memindahkan tabel `DashboardMitraPengajuan` — pengajuan mitra baru
  tetap ditulis ke sana.
- Tidak menambah flow pemesanan untuk mitra baru — SO baru dibuat setelah
  pengajuan disetujui dan mitra terdaftar.
- Tidak mengubah flow `approvePengajuan` yang sudah ada — otomatis buat
  mitra + SO + kompetitor tetap sama.

## Anti-tujuan

- Marketing tidak boleh bisa membuat SO untuk calon mitra yang belum
  disetujui.
- Tidak boleh ada dua jalur pengajuan (kalau yang baru sudah live,
  yang lama harus dihapus).

---

## Desain Teknis

### 1. Perubahan Konstanta & Tipe

**File: `src/lib/kunjungan-terstruktur.ts`**

```
// Sebelumnya:
JENIS_KUNJUNGAN = ["PENAGIHAN", "PEMESANAN", "MAINTENANCE"]

// Sesudahnya:
JENIS_KUNJUNGAN = ["PENAGIHAN", "PEMESANAN", "LAINNYA"]

// Baru:
SUB_JENIS_LAINNYA = ["PEMBINAAN", "ESKALASI"]
type SubJenisLainnya = "PEMBINAAN" | "ESKALASI"
```

- `HasilKunjunganInput` mendapat field baru:
  `subJenisLainnya?: SubJenisLainnya[]`
- `periksaHasilKunjungan()` memvalidasi: kalau `LAINNYA` dipilih,
  `subJenisLainnya` wajib berisi minimal satu.
- `buildRingkasanKunjungan()` menampilkan sub-jenis, bukan "Lainnya":
  - Hanya Pembinaan → `"Pembinaan"`
  - Hanya Eskalasi → `"Eskalasi"`
  - Keduanya → `"Pembinaan, Eskalasi"`

### 2. Perubahan Kolom DB

**Tabel: `DashboardMarketingVisitLog`**

Kolom `JenisKunjungan` sudah `varchar(64)` — cukup menyimpan
`"PENAGIHAN,LAINNYA"`. Tidak perlu kolom baru.

Tambah kolom baru:
```sql
ALTER TABLE DashboardMarketingVisitLog
  ADD SubJenisLainnya varchar(32) NULL;
-- Menyimpan: "PEMBINAAN", "ESKALASI", atau "PEMBINAAN,ESKALASI"
```

**Tabel: `DashboardMitraPengajuan`**

Tambah kolom untuk menghubungkan pengajuan ke kunjungan:
```sql
ALTER TABLE DashboardMitraPengajuan
  ADD VisitLogID int NULL;
-- Referensi balik ke DashboardMarketingVisitLog.LogID
-- yang menciptakan pengajuan ini.
```

### 3. Perubahan Form Tambah Kunjungan

**File: `src/components/pemasaran-app/tambah-kunjungan-sheet.tsx`**

#### 3a. Selector Mitra: Mode Mitra Baru

Selector mitra saat ini (`MitraSelector` / list dropdown) mendapat
tombol tambahan **"+ Mitra Baru"** di bawah daftar.

Kalau dipilih, form berubah:
- Tampilkan field **Nama Mitra** (input teks, wajib).
- GPS tetap diambil otomatis (flow existing).
- Foto tetap wajib.
- Chip jenis hanya menampilkan **Lainnya** (Penagihan dan Pemesanan
  disembunyikan).
- Tombol konfirmasi berubah label: **"Kirim Pengajuan"** (bukan
  "Konfirmasi Kunjungan").

#### 3b. Chip Lainnya + Sub-jenis

Ketika chip `Lainnya` dipilih, muncul sub-section:

```
┌─────────────────────────────────────┐
│ Lainnya                             │
│ ┌──────────┐  ┌──────────┐         │
│ │Pembinaan  │  │Eskalasi  │         │
│ └──────────┘  └──────────┘         │
│                                     │
│ Catatan (opsional)                  │
│ ┌─────────────────────────────────┐ │
│ │                                 │ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

Sub-chip multi-select: bisa pilih Pembinaan saja, Eskalasi saja,
atau keduanya.

#### 3c. Validasi `canConfirm`

Untuk mitra existing (flow saat ini): tidak berubah.

Untuk mitra baru:
- Nama mitra wajib diisi.
- GPS + foto wajib (sama seperti existing).
- Minimal satu sub-jenis Lainnya wajib dipilih.
- Penagihan/Pemesanan tidak bisa dipilih → validasinya tidak
  dievaluasi.

### 4. Perubahan Server Action

**File: `src/app/mkesindo/pemasaran-app/actions.ts`**

#### 4a. `confirmKunjunganAction` — Mode Mitra Baru

Tambah parameter opsional di `ConfirmKunjunganInput`:

```ts
// Kalau diisi, ini pengajuan mitra baru:
mitraBaru?: {
  nama: string;
  noHP?: string;
}
```

Alur kalau `mitraBaru` terisi:
1. Simpan kunjungan ke `DashboardMarketingVisitLog` **tanpa
   BusinessPartnerID** — pakai placeholder `"PENGAJUAN"` atau
   kolom baru nullable.
2. Buat row di `DashboardMitraPengajuan` (tabel existing) dengan
   data dari kunjungan: NamaCalon, lat/lng, foto, marketing user.
3. Set `VisitLogID` ke LogID kunjungan yang baru dibuat.
4. Tidak membuat SO.
5. Return sukses: "Pengajuan mitra baru berhasil dikirim."

**Masalah**: `DashboardMarketingVisitLog` punya constraint
`UNIQUE (BusinessPartnerID, LogDate)` dan `BusinessPartnerID NOT NULL`
tersirat dari penggunaannya. Perlu dipertimbangkan:

**Pendekatan yang dipilih**: Buat kolom `BusinessPartnerID` nullable
(atau gunakan value khusus). Karena `BusinessPartnerID` juga dipakai
di unique constraint bersama `LogDate`, mitra baru yang belum punya
BusinessPartnerID perlu penanganan:

→ **Gunakan BusinessPartnerID placeholder `"_PENGAJUAN"`** dan simpan
  PengajuanID di kolom baru `PengajuanRef int NULL`. Ini menghindari
  perubahan constraint dan kolom NOT NULL existing.

**UPDATE**: Pendekatan lebih bersih — tulis ke `DashboardMitraPengajuan`
saja (sudah punya lat/lng, nama, marketing user), dan **jangan** tulis
ke `DashboardMarketingVisitLog` untuk mitra baru. Alasannya:
- VisitLog terikat ke BusinessPartnerID yang valid.
- Pengajuan sudah punya tabel sendiri yang cocok.
- Riwayat pengajuan sudah bisa dilihat di tab Pengajuan.
- Foto bisa disimpan di path terpisah (kolom baru di DashboardMitraPengajuan).

**Keputusan akhir**: Pengajuan mitra baru **TIDAK** membuat row di
`DashboardMarketingVisitLog`. Hanya membuat row di
`DashboardMitraPengajuan` dengan data GPS, foto, dan jenis kunjungan
sebagai konteks. Kolom baru di `DashboardMitraPengajuan`:

```sql
ALTER TABLE DashboardMitraPengajuan
  ADD FotoDepanPath varchar(512) NULL,
      FotoPenagihanPath varchar(512) NULL,
      SubJenisLainnya varchar(32) NULL,
      CatatanKunjungan nvarchar(500) NULL;
```

### 5. Perubahan Riwayat Kunjungan

**File: `src/components/pemasaran-app/riwayat-kunjungan-dialog.tsx`**

- Chip `MAINTENANCE` → tampilkan sebagai sub-jenisnya (Pembinaan /
  Eskalasi).
- Entri lama yang sudah tersimpan sebagai `MAINTENANCE` di
  `JenisKunjungan` tetap ditampilkan sebagai "Pembinaan" (backward
  compat label mapping).

### 6. Perubahan Riwayat Pengajuan

**File: `src/components/pemasaran-app/riwayat-pengajuan-sheet.tsx`**

- Pengajuan yang punya foto (kolom baru) menampilkan thumbnail.
- Badge Pembinaan/Eskalasi ditampilkan.

### 7. Penghapusan Halaman Pengajuan Terpisah

Setelah flow baru live:

- **Hapus**: `src/app/mkesindo/pemasaran-app/pengajuan/baru/page.tsx`
- **Hapus**: `src/components/pemasaran-app/pengajuan-form.tsx`
- **Redirect**: Link "Pengajuan Baru" di `pengajuan-sub-tab.tsx` →
  hilangkan tombol, ganti dengan notice "Gunakan Tambah Kunjungan →
  Mitra Baru".
- **Pertahankan**: `pengajuan-sub-tab.tsx` (daftar riwayat pengajuan
  tetap perlu ditampilkan), tapi tombol "Pengajuan Baru" dihapus.

### 8. Tab Pemasaran App

Urutan tab saat ini (di `pemasaran-tab.tsx` / `mitra-tab.tsx`):
- Mitra → Pengajuan → ...

Tab **Pengajuan** tetap ada (untuk melihat riwayat dan status
pengajuan), tapi tombol "Pengajuan Baru" dihapus dari sana.

---

## Alur Pengguna

### Alur A: Kunjungan Mitra Existing (tidak berubah)

1. Tekan FAB (+) → sheet terbuka
2. Pilih mitra dari daftar
3. GPS + foto → masuk radius
4. Pilih jenis: Penagihan / Pemesanan / Lainnya
5. Isi detail per jenis
6. Konfirmasi → kunjungan tersimpan (+ SO kalau Pemesanan)

### Alur B: Kunjungan Mitra Existing — Lainnya

1-3: Sama seperti Alur A
4. Pilih `Lainnya`
5. Sub-section muncul: pilih Pembinaan dan/atau Eskalasi
6. Isi catatan (opsional)
7. Konfirmasi → kunjungan tersimpan

### Alur C: Pengajuan Mitra Baru (menggantikan halaman terpisah)

1. Tekan FAB (+) → sheet terbuka
2. Tekan **"+ Mitra Baru"** di selector
3. Isi **Nama Mitra** (wajib)
4. GPS diambil otomatis → foto lokasi + foto hasil
5. Chip hanya menampilkan **Lainnya** (Penagihan/Pemesanan disembunyikan)
6. Pilih Pembinaan dan/atau Eskalasi
7. Isi catatan (opsional) — misal: "Toko baru, pemilik tertarik beli
   10 kantong/hari"
8. Tekan **"Kirim Pengajuan"**
9. Data masuk ke `DashboardMitraPengajuan` dengan GPS + foto
10. Admin menyetujui → mitra terdaftar → SO dibuat otomatis (flow existing)

### Perbaikan Lokasi Mitra

Untuk mitra existing: kunjungan tetap memperbaiki lokasi mitra
(flow "Perbarui titik ke posisi saya" yang sudah ada). Ini tidak
berubah.

Untuk mitra baru: GPS yang diambil saat kunjungan langsung jadi
koordinat pengajuan (lat/lng di `DashboardMitraPengajuan`).

---

## Pendekatan Implementasi

### Pendekatan yang dipilih: Modifikasi Incremental

Alasan:
- Form kunjungan sudah ada dan berfungsi — extend, bukan rebuild.
- Tabel `DashboardMitraPengajuan` sudah matang dengan flow approval
  yang sudah jalan — reuse sepenuhnya.
- Perubahan chip Maintenance → Lainnya bersifat rename + extend, bukan
  redesign.

### Pendekatan alternatif yang dipertimbangkan

1. **Tabel baru untuk pengajuan-via-kunjungan** — ditolak karena
   duplikasi dengan `DashboardMitraPengajuan` yang sudah punya semua
   field yang dibutuhkan.
2. **Tulis ke VisitLog juga untuk mitra baru** — ditolak karena
   VisitLog terikat ke BusinessPartnerID valid (constraint + indexing).

---

## Data yang Dipakai Pengajuan dari Kunjungan

Mapping field kunjungan → field pengajuan:

| Kunjungan | DashboardMitraPengajuan |
|-----------|------------------------|
| Input: Nama Mitra | NamaCalon |
| Input: No HP (opsional) | NoHP |
| GPS latitude | Latitude |
| GPS longitude | Longitude |
| Foto depan path | FotoDepanPath (**baru**) |
| Foto hasil path | FotoPenagihanPath (**baru**) |
| Sub-jenis Lainnya | SubJenisLainnya (**baru**) |
| Catatan | CatatanKunjungan (**baru**) |
| Session: marketing user ID | MarketingUserID |
| — | QtyKantong = NULL (belum bisa pesan) |
| — | WaktuPermintaanSampai = NULL |
| — | PriceLevel = NULL |
| — | Wilayah = NULL (bisa geocode dari GPS nanti) |
| — | Kecamatan = NULL |
| — | Alamat = NULL (bisa geocode) |
| — | Status = 'Menunggu' |

Field yang sebelumnya wajib di form pengajuan lama (Wilayah, Alamat,
waktu permintaan, qty, price level, kompetitor) menjadi **tidak wajib**
di flow kunjungan — marketing di lapangan fokus pada GPS + foto + nama,
detail bisnis bisa dilengkapi admin saat review.

---

## Migrasi & Backward Compatibility

### Kolom baru (semua nullable, tidak breaking):

```sql
-- DashboardMarketingVisitLog
ALTER TABLE DashboardMarketingVisitLog
  ADD SubJenisLainnya varchar(32) NULL;

-- DashboardMitraPengajuan
ALTER TABLE DashboardMitraPengajuan
  ADD FotoDepanPath varchar(512) NULL,
      FotoPenagihanPath varchar(512) NULL,
      SubJenisLainnya varchar(32) NULL,
      CatatanKunjungan nvarchar(500) NULL;
```

### Data lama

- `JenisKunjungan` yang mengandung `"MAINTENANCE"` → kode display
  memetakan ke "Pembinaan" (default backward-compat).
- `SubJenisLainnya` NULL pada entri lama → ditampilkan sebagai
  "Pembinaan" (asumsi default).
- Pengajuan lama tanpa foto tetap tampil normal.

### Urutan deploy

1. Jalankan migrasi DB (kolom baru, nullable).
2. Deploy kode baru.
3. Halaman pengajuan lama tetap bisa diakses sementara (redirect
   belum dipasang di deploy pertama — hapus di deploy berikutnya
   setelah konfirmasi flow baru berjalan).

---

## Risiko & Mitigasi

| Risiko | Mitigasi |
|--------|----------|
| Marketing bingung "Mitra Baru" vs mitra existing | Label jelas, flow berbeda: selector menampilkan daftar mitra DAN tombol "Mitra Baru" |
| Pengajuan tanpa detail bisnis (qty, harga) | Admin sudah terbiasa melengkapi — form approval sudah punya field edit |
| Upload foto gagal di lapangan (jaringan jelek) | Sudah ditangani di flow existing — retry + cache lokal |
| Entri MAINTENANCE lama | Backward-compat mapping di display layer |

---

## Keputusan Desain

| # | Keputusan | Alasan |
|---|-----------|--------|
| 1 | Mitra baru TIDAK masuk VisitLog | VisitLog terikat BusinessPartnerID valid; pengajuan punya tabel sendiri |
| 2 | Chip Lainnya → sub-chip, bukan langsung 4 chip | Mengurangi clutter di mobile; detail baru muncul kalau relevan |
| 3 | Penagihan/Pemesanan disembunyikan untuk mitra baru | Belum jadi mitra, belum bisa transaksi |
| 4 | Field lama pengajuan (qty, harga, dll) tidak wajib | Marketing di lapangan fokus GPS+foto+nama; admin lengkapi |
| 5 | Halaman pengajuan lama dihapus bertahap | Safety: pastikan flow baru jalan dulu |
| 6 | "MAINTENANCE" lama → display "Pembinaan" | Default yang paling umum; tidak perlu migrasi data |
