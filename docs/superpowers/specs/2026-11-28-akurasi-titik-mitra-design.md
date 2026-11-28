# Akurasi Titik Mitra — Desain

Tanggal: 2026-11-28 · Modul: MKEsindo (Es Kristal) — Aplikasi Driver, Aplikasi Marketing, Mitra

## Maksud & alasan

User tidak yakin titik (pin) lokasi mitra di sistem akurat. Akibatnya:

- di Aplikasi Driver, tombol geser **Tiba** hanya muncul dalam radius 100 m
  dari pin, sehingga driver tidak bisa menurunkan pesanan bila pin salah;
- di Aplikasi Marketing, kunjungan ditolak bila marketing > 100 m dari pin,
  dan pin baru dipasang dengan menggeser peta secara manual (rawan meleset);
- analisis jejak GPS Validasi Rute sudah menemukan banyak "titik drop
  diragukan" (mis. GM 14, 25 Nov 2026: 5 mitra singgah 325–933 m dari pin).

Tujuannya: titik mitra makin lama makin akurat dari kegiatan lapangan
sehari-hari (drop driver, kunjungan marketing), dengan jejak perubahan yang
jelas (posisi lama/baru, siapa, kapan).

## Tujuan

1. **Driver — drop di luar 100 m.** Bila driver > 100 m dari pin stop, slide Tiba diganti
   slide geser **"Drop di lokasi ini"** → popup konfirmasi: "Titik mitra di sistem
   berjarak N m dari posisi Anda. Apakah posisi Anda sekarang lokasi mitra yang
   benar?" [Ya, perbarui titik mitra] [Batal]. Ya → pin **langsung diganti** ke
   posisi GPS driver, dicatat di log, lalu alur drop berlanjut seperti biasa
   (sama dengan geser Tiba). Tidak ada pilihan drop tanpa memindahkan titik
   (keputusan user).
2. **Marketing — titik dari GPS, bukan geser manual.** Memasang/membetulkan
   titik memakai posisi GPS marketing di depan toko; peta hanya pratinjau.
3. **Marketing — kunjungan di luar 100 m bisa membetulkan titik.** Popup yang
   sama dengan driver; Ya → titik diganti + log, lalu kunjungan berlanjut
   (foto tampak depan yang sudah wajib menjadi bukti).
4. **Log Riwayat Titik** untuk SEMUA jalur yang mengubah titik mitra: posisi
   lama, posisi baru, jarak perpindahan, sumber, akun, waktu, dan pengiriman/
   kunjungan terkait. Tampil sebagai "Riwayat Titik" di detail mitra
   (dashboard) dan di detail mitra Aplikasi Marketing.
5. **Status titik per mitra** + daftar **"Perlu dicek"** di Aplikasi Marketing.

## Bukan tujuan

- Es Balok (DashboardAgenLocation) — hanya Es Kristal/MKEsindo.
- Persetujuan/usulan titik sebelum berlaku (user memilih langsung ganti).
- Mengubah radius 100 m untuk drop di dalam radius / kunjungan normal.
- Mengubah otomatis titik dari analisis jejak GPS Validasi Rute (hanya dari
  aksi manusia di lapangan).

## Anti-tujuan

- Titik berubah tanpa jejak siapa/kapan/dari mana.
- Titik dipindah memakai GPS yang tidak akurat (akurasi buruk).
- Driver tertahan tidak bisa menyelesaikan drop karena pin salah.

## Keputusan user

- Titik **langsung diganti** (bukan usulan), dengan log posisi, siapa, kapan.
- Driver **tidak** punya pilihan drop di luar radius tanpa memindahkan titik.
- Setuju ketiga perbaikan kunjungan (titik dari GPS, betulkan titik saat
  kunjungan di luar radius, status titik + daftar Perlu dicek).
- Pendekatan A: log & status dikelola aplikasi (bukan trigger database).

## Pendekatan yang dipertimbangkan

- **A — log & status di aplikasi (DIPILIH).** Satu fungsi bersama untuk semua
  penulisan titik yang menyimpan titik + menulis log; status dihitung saat
  dibaca. Sumber & akun tercatat jelas, bisa diuji; risiko: kode baru yang
  menulis titik tanpa lewat fungsi ini lolos dari log (dicegah lewat review).
- **B — trigger database.** Menangkap semua perubahan, tapi tidak tahu siapa/
  dari aplikasi mana (syarat inti user) tanpa trik konteks koneksi, dan
  menambah logika tersembunyi di DB bersama ERP. Ditolak.

## Rancangan

### Fakta kode saat ini

- Pin utama: `DashboardMitraLocation` (`setMitraLocation` di
  `src/lib/queries/mitra-location.ts`, MERGE). Lokasi pengiriman tambahan:
  `DashboardMitraLokasiPengiriman` (Latitude/Longitude; create/update/
  Jadikan Utama di `src/lib/queries/mitra-lokasi-pengiriman.ts`). Mitra
  Cadangan menghapus/memulihkan pin (`src/lib/queries/mitra-cadangan.ts`).
- Stop jadwal memilih lokasi lewat `JadwalDetail.LokasiPengirimanID` (NULL =
  utama); koordinat stop dibekukan ke `JadwalDetail.KirimLatitude/
  KirimLongitude` saat DO dibuat (`KirimDibekukanAt`).
- Driver: `ARRIVAL_RADIUS_KM = 0.1` di
  `src/components/driver-app/steps/pengiriman-step.tsx`;
  `recordStopArrivalAction` → `recordStopArrival` mencatat JamTiba.
- Marketing: `KUNJUNGAN_RADIUS_METERS = 100` di
  `src/app/mkesindo/pemasaran-app/actions.ts` (`confirmKunjunganAction`,
  validasi server ke pin terdekat via `pinTerdekat(getSemuaPinMitra(...))`);
  pin manual di `tambah-kunjungan-sheet.tsx` (`setMitraLocationAction`).

### Data

Tabel baru `DashboardMitraTitikLog` (MSSQL, skrip idempoten
`scripts/create-mitra-titik-log-table.ts`, per tenant):

- `TitikLogID` INT IDENTITY PK
- `BusinessPartnerID` VARCHAR(16)
- `LokasiPengirimanID` INT NULL (NULL = titik utama)
- `LatLama`, `LngLama` DECIMAL(10,7) NULL (NULL = sebelumnya belum ada titik)
- `LatBaru`, `LngBaru` DECIMAL(10,7) NULL (NULL = titik dihapus, mis. Cadangan)
- `JarakM` INT NULL
- `Sumber` VARCHAR(20): `DRIVER_DROP` | `KUNJUNGAN` | `MARKETING_PIN` |
  `MITRA_FORM` | `LOKASI_PENGIRIMAN` | `JADIKAN_UTAMA` | `CADANGAN` |
  `PENGAJUAN`
- `AkurasiM` INT NULL (akurasi GPS saat diambil, bila dari GPS)
- `JadwalDetailID` INT NULL, `VisitLogRef` NULL (referensi kunjungan bila ada)
- `OlehAkunID` VARCHAR(16), `Pada` DATETIME DEFAULT GETDATE()

### Fungsi bersama

`ubahTitikMitra({ businessPartnerId, lokasiPengirimanId, lat, lng, sumber,
akunId, akurasiM?, jadwalDetailId?, ... }, exec?)` — membaca titik lama, menulis
titik baru (utama via logika `setMitraLocation` / tambahan via UPDATE
`DashboardMitraLokasiPengiriman`), dan INSERT log dalam satu transaksi.
Semua penulis titik di atas diarahkan ke fungsi ini (atau, untuk penulisan
yang sudah dalam transaksi pemanggil, memanggil fungsi log yang sama dengan
`exec` pemanggil).

### Driver — drop di luar radius

- Di luar 100 m dari pin stop (atau stop tanpa titik): **slide geser "Drop di
  lokasi ini"** MENGGANTIKAN slide geser Tiba di tempat yang sama (keputusan
  user: geser, bukan tombol ketuk, agar tidak terpicu tak sengaja). Begitu
  driver masuk radius ≤ 100 m, kembali slide Tiba biasa (titik tidak diubah).
  Popup konfirmasi muncul setelah digeser. Aktif hanya bila akurasi GPS ≤ **50 m** (usulan
  disetujui user sebagai bagian paket); bila belum, tampil "Menunggu sinyal
  GPS akurat (±N m)".
- Popup konfirmasi (teks di atas) → aksi server baru, mis.
  `dropDiLokasiIniAction(jadwalDetailId, lat, lng, akurasiM)`:
  validasi stop milik driver & jadwal berjalan, akurasi ≤ 50 m, jarak > 100 m
  (kalau ≤ 100 m pakai alur biasa), lalu `ubahTitikMitra(...,
  sumber "DRIVER_DROP")` untuk lokasi yang dipakai stop
  (LokasiPengirimanID stop, NULL = utama), lalu `recordStopArrival`.
- Snapshot `JadwalDetail.KirimLatitude/KirimLongitude` stop itu juga
  diperbarui ke titik baru (catatan pengiriman mencerminkan lokasi drop
  sebenarnya).

### Marketing — kunjungan

- Pasang titik (mitra belum punya titik): tombol "Pakai posisi saya" memakai
  GPS (akurasi ≤ 50 m), peta hanya pratinjau; tidak ada geser manual.
  Sumber log `MARKETING_PIN`.
- Kunjungan di luar 100 m: popup yang sama; Ya → `ubahTitikMitra` (sumber
  `KUNJUNGAN`, pin TERDEKAT yang dipakai validasi saat ini) lalu kunjungan
  berlanjut. Validasi server `confirmKunjunganAction` menerima kunjungan
  setelah titik diperbarui (jarak ke titik baru ≤ 100 m).

### Status titik & "Perlu dicek"

Dihitung saat dibaca per mitra (titik utama):
- **Belum ada titik** — tanpa pin.
- **Baru dipindah** — ada log perubahan dalam 14 hari terakhir dan belum ada
  verifikasi (kunjungan/drop dalam radius) SETELAH perubahan itu.
- **Terverifikasi** — dalam **60 hari** terakhir ada kunjungan atau drop
  (Tiba normal) dalam radius 100 m dari titik saat ini.
- **Belum terverifikasi** — selain itu.

Aplikasi Marketing: chip status di daftar/detail mitra + daftar "Perlu dicek"
(Baru dipindah, Belum ada titik, Belum terverifikasi; urut prioritas itu)
untuk mitra milik marketing yang login. Dashboard: chip status + "Riwayat
Titik" di detail mitra.

## Keputusan kecil (diambil perancang, boleh dikoreksi)

- **Stop tanpa titik sama sekali:** saat ini tombol Tiba tidak pernah muncul
  (jarak tidak bisa dihitung). Slide "Drop di lokasi ini" juga dipakai di
  sini, popupnya: "Mitra belum punya titik. Simpan posisi Anda sebagai titik
  mitra?" — sumber log tetap `DRIVER_DROP` dengan posisi lama kosong.
- **Jendela "Baru dipindah" 14 hari**, "Terverifikasi" 60 hari, akurasi GPS
  ≤ 50 m — konstanta di satu modul, mudah diubah.
- **Status memakai titik utama saja**; lokasi pengiriman tambahan tetap punya
  Riwayat Titik sendiri tapi tidak dinilai statusnya.
- **GPS ditolak/tidak tersedia:** slide nonaktif dengan pesan jelas; tidak ada
  jalan pintas tanpa GPS.

## Diserahkan ke builder

- Tata letak tombol/popup/chip persis, ikon, teks pendukung.
- Bentuk referensi kunjungan di log (kolom ID yang sesuai tabel kunjungan).
- Apakah status dihitung lewat satu query agregat atau helper per mitra,
  selama daftar mitra tetap cepat.
