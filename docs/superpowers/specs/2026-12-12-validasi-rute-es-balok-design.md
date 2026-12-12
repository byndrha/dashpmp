# Validasi Rute Es Balok — Desain

Tanggal: 2026-12-12 · PT: PMPutra, PMPersada, PMPakis (Es Balok) · Halaman: `/<pt>/delivery`, tab Papan Pengiriman

## Maksud

Admin/officer Es Balok perlu memeriksa **dan** membetulkan satu rit (DO) dari satu layar, setara Validasi Rute Es Kristal: melihat rencana vs kenyataan di jalan, menilai pengiriman, lalu membetulkan isi rit dan angka pesanan tanpa bolak-balik ke ERP desktop. Saat ini dialog detail rit Es Balok (`detail-rit-es-balok.tsx`) hanya baca-saja dan ringkas.

## Sasaran

1. Dialog **Validasi Rute Es Balok** dibuka dari kartu rit di Papan (menggantikan `DetailRitEsBalok`), termasuk kartu lanjutan.
2. Pemeriksaan: peta penuh + panel melayang; rute rencana OSRM (pabrik → tujuan urut → pabrik) vs jejak GPS aktual; tiba/bongkar per tujuan; kejanggalan (analisis jejak); log pergerakan; ringkasan jarak/durasi/muatan/kapasitas; truk live saat rit berjalan.
3. Laci kanan **Kesimpulan Pengiriman** dan **Penjualan** (peluang mitra sekitar rute yang belum pesan + calon mitra Overture), versi Es Balok.
4. **Bagikan**: gambar (seluruhnya / data rute tanpa peta) dan teks detail rute; juga "Bagikan Semua Rute" di header Papan.
5. **Optimalkan rute** dengan gembok kunci posisi; urutan & kunci tersimpan.
6. **Catatan** singkat per rit.
7. **Tulis ke ERP** (lihat Aturan Tulis): ubah sopir/kernet/catatan rit; keluarkan pesanan dari rit; pindahkan pesanan ke rit lain; tambahkan pesanan belum terjadwal ke rit; **samakan qty pesanan dengan realisasi + alasan**.
8. **Salinan angka pesanan asli** disimpan dashboard sebelum berubah, supaya riwayat pesanan vs realisasi tidak hilang; beda realisasi tanpa alasan ditandai sebagai kejanggalan.

## Bukan sasaran

- Membuat/menghapus rit (DO), mengubah uang jalan atau kas/bank — tetap dari ERP desktop (berdampak jurnal kas via `vPMPPenjadwalan`).
- Mengubah `NoDokumen` atau penomoran DO.
- Alur Es Kristal yang tidak ada di Es Balok: Draft, Mulai/Selesai Muat, Berangkat, Health Check, Cek Satpam, SI, bukti pengiriman driver app, Efektifitas/Utilisasi Armada (bergantung tabel aktivitas armada MKEsindo), estimasi BBM (kendaraan ERP Es Balok tidak menyimpan konsumsi BBM).

## Anti-sasaran (gagal walau "jalan")

- **Menyentuh kode Es Kristal.** Tidak satu file Es Kristal pun diubah (termasuk `route-validation-dialog.tsx`, `route-map.tsx`, `kesimpulan-pengiriman.tsx`, `penjualan-pengiriman.tsx`, `catatan-jadwal.tsx`, `kesimpulan-data`, actions/queries MKEsindo). Modul netral (`lib/analisis-jejak`, `lib/kesimpulan/*`, `lib/optimasi-rute`, `lib/share-image`, `lib/osrm`, `map-controls`) hanya **dipakai**, tidak diubah.
- Menulis data ERP yang membuat desktop gagal/menyimpang: ID bentrok tanpa pemulihan, baris setengah jadi, mengubah pesanan yang sudah terealisasi.
- Perubahan ERP tanpa jejak siapa/kapan/apa.

## Fakta ERP (hasil pemeriksaan DB PMPutra, 2026-12-12)

- `PMP_Penjadwalan` (rit/DO): `PenjadwalanID` varchar PK, `NoDokumen` (`PMP/DO/000182/2026-12/GE/HO`), `Tanggal`, `DaftarKendaraanID`, `SopirID`, `KernetID`, `Catatan` varchar(128), `UangJalanID`, `KasBankID`, `IsDeleted`, `ModifiedDate`. Tanpa trigger, tanpa FK masuk.
- `PMP_PenjadwalanDetail`: `PenjadwalanDetailID` varchar PK, `PenjadwalanID`, `PemesananID`, `IsDeleted`, `ModifiedDate`, `Timestamp` (rowversion).
- `PMP_Pemesanan`: `BalokKecil/BesarPesanan`, `JumlahPesanan`, `…Harga`, `…Realisasi`, `…Retur`, `…Total`, `AlasanBedaRealisasi` varchar(16) (selalu `"0"` di 4.915 baris 90 hari terakhir; tidak ada tabel master alasan — daftar kode ada di aplikasi desktop), `Status`, `IsVoid`, `IsDeleted`. Hanya 2 dari 1.607 pesanan 30 hari terakhir yang realisasinya beda dari pesanan.
- `PMP_Realisasi` (`RecordID` PK, `RealisasiID`, `PemesananID`) dan `PMP_Penyelesaian` (`PenyelesaianID`, `PemesananID`): **setiap** pesanan sudah punya baris realisasi (1.056/1.056 dalam 20 hari, termasuk yang belum dijadwalkan) → **tidak bisa** dipakai sebagai tanda "Selesai Muat". Kunci memakai tanda manual dashboard (lihat Tahap rit).
- Rumus pesanan (terverifikasi pada data): `JumlahPesanan = BalokKecilPesanan + BalokBesarPesanan`; `BalokKecilTotal = BalokKecilPesanan × BalokKecilHarga`, `BalokBesarTotal = BalokBesarPesanan × BalokBesarHarga`, `JumlahTotal = BalokKecilTotal + BalokBesarTotal`. Nilai tagihan mengikuti **pesanan**, bukan realisasi (contoh: pesanan 0/0, realisasi 0/120 → `JumlahTotal` 0). `Pembayaran` = uang muka.
- Ketiga PT: DB terpisah (`FINAC_ES_PO`, `FINAC_ES_TB`, `FINAC_ES_PAKIS`, server sama), skema identik, semua ID berawalan `01`.
- `PMP_PenjadwalanDetail` tidak punya kolom urutan → urutan tujuan murni milik dashboard; cetakan DO desktop tidak terpengaruh.
- Akses Es Balok saat ini per PT (`requirePmputra/Pmpersada/Pmpakis`), tanpa izin per tindakan.
- Jurnal kas rit dibentuk dari `PMP_PenjadwalanUangJalanDetail` + kas/bank (`vPMPPenjadwalan`) — tidak tersentuh oleh perubahan detail/sopir/qty.
- **Penomoran ID**: format `01` + bilangan naik tanpa padding (`01436241`). ID detail dibagikan desktop **saat menyimpan** (3.259 baris detail 60 hari: urutan ID = urutan waktu simpan, 0 terbalik). Semua tabel ber-PK → ID kembar ditolak database, tidak menimpa diam-diam. `spAutoNumber` tidak dipakai untuk ID baris.

## Pendekatan

| | Pendekatan | Untung | Rugi |
|---|---|---|---|
| **A (dipilih)** | Dialog baru khusus Es Balok yang merakit modul netral | Es Kristal tak tersentuh; alur Es Balok (kunci realisasi, samakan qty) dirancang sesuai kenyataan | Tata letak (panel melayang, laci, header) ditulis ulang untuk Es Balok |
| B | Salin dialog Es Kristal lalu pangkas | Tampilan cepat identik | ±2.800 baris yang separuhnya tak relevan; utang perawatan terbesar |
| C | Generikkan dialog Es Kristal untuk kedua jenis es | Satu kode | Refaktor besar fitur harian Es Kristal; risiko regresi tinggi |

User memilih **A**, dengan syarat tegas: kode Es Kristal tidak terpengaruh. Karena itu potongan tata letak **tidak** diangkat dari Es Kristal; komponen Es Balok berdiri sendiri (boleh meniru tampilannya).

## Rancangan

### Tahap rit (pengganti Draft/Selesai Muat)

Keputusan user: **officer menandai Selesai Muat secara manual** (tombol di Validasi Rute), seperti Es Kristal.

- **Terbuka** (belum ditandai): semua aksi tulis boleh.
- **Selesai Muat** (ditandai, disimpan di `DashboardPengirimanSelesaiMuatBalok`: siapa/kapan): isi rit terkunci — pesanan tidak bisa dikeluarkan/dipindah/ditambah, dan pesanan rit ini tidak bisa jadi sumber/tujuan pemindahan. Masih boleh: catatan, sopir/kernet, **samakan qty** (justru dilakukan setelahnya).
- *Pilihan pembangun (keputusan saya):* tanda bisa dibatalkan ("Batalkan Selesai Muat") selama rit belum terdeteksi keluar pabrik oleh GPS; pembatalan tercatat di audit.
- Status perjalanan (Selesai/Berangkat/Belum berangkat/…) tetap dari GPS seperti Papan sekarang.

### Dialog

- Peta latar penuh + panel kiri melayang (kaca buram) di layar lebar; bertumpuk di layar sempit/tangkapan.
- Header: status, "Rit n · DO nomor", label Lanjutan bila ada, plat, sopir · kernet (bisa diubah saat boleh), NoDokumen, catatan, tombol Bagikan, tombol laci Kesimpulan/Penjualan.
- Panel kiri: ringkasan (muatan/kapasitas, keluar/kembali, lama di jalan, jarak rencana vs aktual), daftar tujuan bernomor (geser untuk urutan bila Terbuka; gembok di nomor; chip #urutan lama setelah optimasi; qty kecil/besar; tiba/bongkar; kejanggalan; status realisasi; beda pesanan vs realisasi + alasan), tombol Optimalkan rute, tambah pesanan, log pergerakan.
- Peta: komponen peta **baru** milik Es Balok (dibangun dari `map-controls`/`peta-tile`, bukan `RouteMap` Es Kristal): rute rencana, jejak aktual, berhenti, segmen keluar jalur, pin pabrik/mitra bernomor (tanpa pin → disebut di daftar), truk live, fokus dari log, penanda penjualan.
- Laci kanan: Kesimpulan atau Penjualan (komponen Es Balok baru).

### Data (server, per PT lewat actions.ts masing-masing dengan guard PT)

- Rit + pesanan + realisasi + sopir/kernet daftar pilihan dari ERP.
- Jejak GPS: `jejakDiperluas` yang sudah ada (lintas tengah malam).
- Rute rencana: OSRM `getMultiPointRoute` dari pabrik (titik kumpul) melalui pin tujuan sesuai urutan tersimpan (atau urutan bawaan).
- Analisis: `analisisJejak` (murni) di klien, seperti Es Kristal.
- Kesimpulan: `nilaiKesimpulan` dari `lib/kesimpulan/aturan` dengan masukan Es Balok; aturan yang butuh inspeksi/Health Check/driver app = *tidak dinilai*. Ambang per PT di tabel dashboard Es Balok (bawaan = `lib/kesimpulan/ambang`), bisa diatur oleh yang berizin.
- Penjualan: fungsi murni `lib/kesimpulan/penjualan` + data agen Es Balok sekitar rute yang belum pesan (riwayat `PMP_Pemesanan`) + Overture.

### Aturan tulis ERP

Semua tulis: satu transaksi, cek ulang keadaan di dalam transaksi (rit tidak terhapus, pesanan belum terealisasi bila disyaratkan, `Timestamp`/`ModifiedDate` belum berubah sejak dialog dimuat → bila berubah, tolak dengan "data sudah diubah di ERP, muat ulang"), set `ModifiedDate = GETDATE()`, dan catat ke audit dashboard.

1. **Ubah sopir/kernet/catatan rit** → `UPDATE PMP_Penjadwalan` (SopirID/KernetID dari `PMP_Sopir`, Catatan ≤ 128).
2. **Keluarkan pesanan** → `UPDATE PMP_PenjadwalanDetail SET IsDeleted = 1`. Syarat: rit belum Selesai Muat.
3. **Pindah pesanan ke rit lain (tanggal rit sama)** → `UPDATE … SET PenjadwalanID = @tujuan` pada baris detail yang ada (tanpa ID baru). Syarat: rit asal & tujuan belum Selesai Muat; rit tujuan tidak terhapus.
4. **Tambah pesanan belum terjadwal** → hidupkan kembali baris detail terhapus milik pesanan itu bila ada; bila tidak, `INSERT` dengan ID baru (di bawah). Syarat: rit belum Selesai Muat; pesanan bertanggal sama dengan rit, tidak void/terhapus, belum ada di rit aktif mana pun.
5. **Samakan qty pesanan = realisasi + alasan** → `UPDATE PMP_Pemesanan SET BalokKecilPesanan = BalokKecilRealisasi, BalokBesarPesanan = BalokBesarRealisasi, JumlahPesanan = kecil + besar, BalokKecilTotal = kecil × BalokKecilHarga, BalokBesarTotal = besar × BalokBesarHarga, JumlahTotal = jumlah keduanya, AlasanBedaRealisasi = @kodeAlasan`. Karena nilai tagihan (dan piutang) ikut berubah, dialog konfirmasi menampilkan nilai lama → baru dan pembayaran yang sudah ada (keputusan user: **boleh, dengan peringatan**). Alasan wajib; kode alasan ditulis ke kolom ERP (keputusan user) **dan** teks/kategori ke tabel dashboard; salinan angka asli disimpan sebelum menulis.

*Keputusan saya:* setelah memindah/menambah/mengeluarkan pesanan, dialog menampilkan peringatan "periksa uang jalan rit ini di ERP desktop" — uang jalan & jurnal kas sengaja tidak diubah dashboard.

**Izin:** semua yang punya akses PT boleh memakai fitur tulis (keputusan user); setiap tulis tercatat di audit.

**Kode alasan ERP:** daftar kode `AlasanBedaRealisasi` (kode → arti) ada di aplikasi desktop, bukan DB. User akan mengirim daftarnya; sampai daftar itu ada, pilihan alasan memakai daftar sementara dashboard dan kolom ERP tidak diisi (tetap `"0"`). Begitu daftar diterima, dropdown memakai kode desktop.

**ID baru (hanya aksi 4):** di dalam transaksi `SERIALIZABLE`, `SELECT MAX(CAST(SUBSTRING(PenjadwalanDetailID, 3, 20) AS BIGINT)) … WITH (UPDLOCK, HOLDLOCK)` atas baris berawalan `01`, lalu `INSERT` `'01' + (max + 1)`. Bila gagal karena PK (2627), ulangi (maks. 3×). Skema sama dengan desktop (MAX+1 saat simpan), sehingga tidak menggeser penghitung desktop; bentrok paling buruk = salah satu simpanan gagal dan diulang, tidak ada data tertimpa.

### Tabel dashboard baru (di DB "utama" tiap PT, skrip idempoten per PT, pola `create-balok-target-schema.ts`)

- `DashboardPengirimanUrutanBalok` — urutan tujuan + kunci gembok + urutan sebelum optimasi, per PenjadwalanID × PemesananID.
- `DashboardPengirimanCatatanBalok` — catatan singkat per PenjadwalanID.
- `DashboardPengirimanSelesaiMuatBalok` — tanda Selesai Muat per PenjadwalanID (siapa, kapan, dibatalkan oleh/kapan).
- `DashboardPemesananSalinanBalok` — salinan angka pesanan asli per PemesananID (diambil saat pertama kali terlihat di Papan/Validasi Rute selama belum terealisasi, dan tepat sebelum "samakan qty").
- `DashboardPemesananAlasanBedaBalok` — alasan beda realisasi per PemesananID (kategori + teks, siapa/kapan).
- `DashboardErpAuditBalok` — jejak setiap tulis ERP (aksi, tabel, kunci, nilai sebelum/sesudah JSON, pengguna, waktu).
- `DashboardKesimpulanAmbangBalok` — ambang Kesimpulan per PT.

## Keterbatasan yang diterima

- Salinan pesanan asli hanya ada bila pesanan sempat terlihat dashboard sebelum diubah officer di desktop.
- Tanpa pin mitra (saat ini 0), tiba/bongkar, rute rencana per tujuan, dan sebagian Kesimpulan tidak bisa dinilai; fitur tetap tampil dengan keterangan.

## Diserahkan ke pembangun

Struktur file/komponen, bentuk server action, tata letak rinci yang meniru Es Kristal, gaya penanda peta, cara memuat ulang setelah tulis.
