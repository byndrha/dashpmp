# Pemesanan: SO dari Marketing, Peringatan Ganda, Papan per Kendaraan — Desain

Tanggal: 2026-11-30 · Modul: MKEsindo (Es Kristal) — Aplikasi Marketing, Pemesanan

## Maksud & alasan

1. Marketing di lapangan perlu bisa langsung membuat pesanan (SO) untuk mitranya,
   tanpa menunggu persetujuan siapa pun.
2. Karena SO bisa dibuat dari dua pihak (marketing & Operation Officer/OO), dan
   perubahan qty pesanan mitra sering diwujudkan sebagai SO baru, pesanan ganda
   untuk mitra & tanggal yang sama perlu terlihat dan mudah dibereskan.
3. Operation Officer saat ini mengubah penempatan pesanan satu per satu lewat
   dialog. Perlu satu papan per kendaraan per pengiriman tempat pesanan dipindah,
   qty diubah, urutan drop diatur, dan pesanan "Belum Dijadwalkan" dimasukkan ke
   kendaraan — langsung di papan.

## Tujuan

### A. SO dari Aplikasi Marketing
- Form "Buat Pesanan" di Aplikasi Marketing: **mitra milik marketing yang login**,
  varian kantong (10 KG / 5 KG), qty, tanggal & jam kirim yang diminta.
- SO **langsung terbit** (tanpa persetujuan) lewat pembuat SO yang sudah ada
  (`createSalesOrderManual`), **tanpa** membuat draf pengiriman → muncul di kolom
  **"Belum Dijadwalkan"** di Pemesanan.
- **Bonus tidak bisa diisi marketing** (hanya OO lewat Buat/Ubah Pemesanan).
- Sumber SO dicatat (marketing/OO + akun) untuk ditampilkan di peringatan ganda.

### B. Peringatan pemesanan ganda
- **Ganda** = ≥ 2 SO aktif (belum dihapus) untuk **mitra yang sama** dengan
  **tanggal kirim (tanggal operasional, rollover 14.00 WIB) yang sama**.
- Kartu SO yang ganda diberi chip **"⚠ Ganda"** di Papan Pemesanan, Daftar, dan
  Papan per Kendaraan. Klik → popup perbandingan (no. SO, qty, jam, pembuat &
  waktu dibuat, status/tahap) dengan tindakan:
  - **Gabungkan ke SO X** — qty SO lain dijumlahkan ke SO X lalu SO lain dihapus.
    Bila salah satu SO sudah dijadwalkan atau sudah punya DO, tujuan penggabungan
    **harus** SO yang sudah berjalan itu; SO yang belum berjalan yang dihapus.
    SO yang sudah punya DO tidak bisa dihapus/digabung ke SO lain.
  - **Hapus SO Y** — memakai alur hapus pemesanan yang ada.
  - **Bukan ganda — abaikan** — tanda disembunyikan untuk kelompok SO itu
    (disimpan), muncul lagi bila ada SO baru yang ikut menjadi ganda.

### C. Papan per kendaraan (tampilan baru di Pemesanan)
Tampilan ketiga di Pemesanan (selain Papan & Daftar): baris per kendaraan, di
dalamnya pengiriman (Jadwal) per jam untuk tanggal operasional terpilih, dengan
kartu pesanan berurutan + baris **"Belum Dijadwalkan"** di bawah.

```
GM 14 · AE 8614 SH
 ├ 06.00 Draf · 175/175 ▓▓▓▓▓▓▓▓ penuh
 │   ⠿1 Abah Tyo [52]   ⠿2 Es Kristal Buna [4]   ⠿3 Anik Elviana [5] …
 ├ 10.00 Draf · 120/175
 └ + Pengiriman baru
Belum Dijadwalkan: [Mitra A 20] [Mitra B 15] …
```

- **Pindah pesanan** antar pengiriman/kendaraan: seret kartu.
- **Masukkan "Belum Dijadwalkan"**: seret dari baris bawah ke pengiriman.
- **Ubah qty**: ketik langsung di kartu → tersimpan ke SO.
- **Urutan drop**: geser kartu di dalam satu pengiriman (urutan yang sama dengan
  Validasi Rute).
- **Kapasitas penuh**: bila tujuan tidak muat, muncul pilihan: pengiriman lain
  kendaraan itu yang masih muat; kendaraan lain di jam yang sama yang masih
  muat; atau **"Kirim di pengiriman berikutnya"** (buat pengiriman baru kendaraan
  itu di jam yang dipilih). Pesanan baru dipindah setelah dipilih — tidak ada yang
  diam-diam melebihi kapasitas.
- **+ Pengiriman baru** per kendaraan (jam dipilih).
- Hanya pengiriman **Draf** yang bisa diubah; yang sudah Selesai Muat/Terbit
  tampil terkunci.
- Chip "⚠ Ganda" juga tampil di kartu.

## Bukan tujuan

- Es Balok (Pemesanan Es Balok baca-saja tetap).
- Marketing memilih kendaraan/driver, atau mengisi bonus.
- Persetujuan SO marketing.
- Mengubah Papan Pengiriman (modul Pengiriman) — papan baru ada di Pemesanan.
- Penggabungan otomatis tanpa tindakan manusia.

## Anti-tujuan

- Pesanan pindah ke pengiriman yang melebihi kapasitas tanpa keputusan pengguna.
- Mengubah pengiriman yang sudah Terbit (DO sudah ada).
- Marketing membuat SO untuk mitra milik marketing lain.

## Keputusan user

- SO marketing masuk **Belum Dijadwalkan**; OO yang menempatkan ke kendaraan.
- Bonus tidak bisa diisi marketing (usulan tidak dikoreksi).
- Peringatan ganda **dengan tindakan** (Gabungkan / Hapus / Bukan ganda).
- Papan per kendaraan: pindah antar kendaraan, ubah qty, kapasitas penuh →
  pengiriman lain waktu, urutan drop, masukkan Belum Dijadwalkan.
- Perubahan papan **disimpan langsung per aksi** (pendekatan A).

## Pendekatan yang dipertimbangkan

- **A — simpan langsung per aksi (DIPILIH).** Setiap seret/ketik memanggil fungsi
  server yang sudah ada & teruji (`addSalesOrdersToJadwal`,
  `removeSalesOrderFromJadwal`, `updateJadwalUrutan`, `createJadwalDraft`,
  `updateSalesOrderDetailQty`, `reschedulePemesanan`), jadi aturan kapasitas,
  bentrok & penggabungan jadwal ikut berlaku. Sama dengan seret-lepas Papan
  Pengiriman; tidak ada perubahan hilang; aman untuk pemakaian bersama.
- **B — mode edit + Simpan.** Bisa coba-coba & batal, tapi validasi baru di akhir,
  penyimpanan sebagian/transaksi besar, dan rawan bentrok dengan pengguna lain
  serta SO marketing yang masuk kapan saja. Ditolak.

## Rancangan

### Data
- `DashboardSalesOrderSumber` (MSSQL, skrip idempoten per tenant):
  `SalesOrderID` VARCHAR(16) PK, `Sumber` VARCHAR(12) (`MARKETING` | `OO`),
  `AkunID` VARCHAR(16), `CreatedAt` DATETIME DEFAULT GETDATE(). Diisi oleh
  pembuatan SO dari Aplikasi Marketing dan dari Buat Pemesanan (TakeAway &
  Pengajuan: `OO`/kosong — builder). SO lama tanpa baris = "tidak diketahui".
- `DashboardPemesananBukanGanda`: `KunciGanda` VARCHAR(64) PK (BusinessPartnerID
  + tanggal operasional), `SalesOrderIDs` VARCHAR(400) (daftar SO saat diabaikan),
  `OlehAkunID`, `Pada`. Tanda disembunyikan bila himpunan SO aktif kelompok itu
  ⊆ daftar yang diabaikan.

### Deteksi ganda
Dihitung saat membaca daftar pemesanan (kelompok mitra + tanggal operasional
DueDate/tanggal kirim, SO aktif ≥ 2, dikurangi yang diabaikan) — fungsi murni yang
diuji untuk pengelompokan & aturan "abaikan".

### Gabungkan (server, satu transaksi)
Validasi: semua SO sekelompok; tujuan boleh siapa saja bila tidak ada yang
berjalan; bila ada yang sudah dijadwalkan/punya DO → tujuan wajib SO itu; SO yang
dihapus tidak boleh punya DO. Qty per varian dijumlahkan ke SO tujuan
(`updateSalesOrderDetailQty`), lalu SO lain dihapus dengan alur `deletePemesanan`
(mengeluarkan dari draf pengiriman bila ada). Kapasitas pengiriman tujuan
diperiksa (peringatan, mengikuti aturan warn-only Ubah Pemesanan).

### Papan per kendaraan
- Tampilan "Kendaraan" di toggle Papan/Daftar Pemesanan; filter tanggal
  operasional sama dengan papan lain.
- Seret-lepas memakai @dnd-kit (sudah dipakai di Validasi Rute).
- Pemindahan = keluarkan dari pengiriman asal + tambahkan ke tujuan (atau buat
  draf baru) dalam satu aksi server baru yang membungkus fungsi yang ada;
  kapasitas di papan ini **diblokir** dengan dialog pilihan (bukan warn-only).
- Ubah qty langsung → `updateSalesOrderDetailQty` (hanya SO di pengiriman Draf
  atau Belum Dijadwalkan; kapasitas diperiksa, lewat → dialog pilihan yang sama).

## Keputusan kecil (diambil perancang, boleh dikoreksi)

- **Marketing melihat pesanannya sendiri:** daftar "Pesanan saya" (status: Belum
  Dijadwalkan / Dijadwalkan / Dikirim / Terfaktur) dan bisa **membatalkan selama
  masih Belum Dijadwalkan**; setelah dijadwalkan, perubahan lewat OO.
- **Harga** mengikuti PriceLevel mitra (perilaku `createSalesOrderManual`), tidak
  bisa diubah marketing.
- **Penanda SO baru dari marketing:** kartu Belum Dijadwalkan dari marketing
  diberi chip "Marketing" agar OO mudah melihat yang perlu dijadwalkan.
- **Keluarkan dari pengiriman:** kartu bisa diseret kembali ke baris Belum
  Dijadwalkan (draf pengiriman yang jadi kosong mengikuti perilaku
  `removeSalesOrderFromJadwal` yang ada).
- **Pengiriman tujuan Terbit** tidak menjadi tujuan seret (ditolak di klien &
  server).

## Diserahkan ke builder

- Tata letak persis kartu/baris, ikon, warna, animasi seret.
- Penamaan aksi server & berkas, mengikuti pola `runAction`/`requireModuleAccess`.
- Lokasi menu "Buat Pesanan" di Aplikasi Marketing (tab Mitra/detail mitra atau
  tombol di tab Pemasaran).
