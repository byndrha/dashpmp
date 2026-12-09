# Kesimpulan Pengiriman — Desain

Tanggal: 2026-12-09 · Status: disetujui user lewat percakapan (aturan, ambang, sumber data)

## Tujuan

Panel di Validasi Rute yang menyimpulkan satu pengiriman (Jadwal): ketepatan waktu, perilaku driver, proses pengiriman, kendaraan, kelengkapan pencatatan, dan sudut pandang penjualan (mitra sekitar rute yang belum pesan, calon mitra baru).

## Keputusan

- **Aturan sendiri, bukan AI.** Deterministik, terukur, tanpa biaya per pengiriman.
- **Tingkat per temuan:** `baik` ✓ · `perhatian` ⚠ · `masalah` ✕ · `info` · `tidak_dinilai`.
- **Status akhir:** ada `masalah` → Bermasalah; ada `perhatian` → Perlu Perhatian; selain itu Baik. Selama armada belum tiba: ditandai **sementara**.
- **Pihak penanggung jawab per temuan:** Driver / Muat / Satpam / Data mitra / Info.
- **Data tidak lengkap tidak dinilai** (mis. sinyal GPS hilang → "data tidak lengkap", bukan pelanggaran).
- **Ambang disimpan sebagai pengaturan per perusahaan** (bisa diubah tanpa ubah kode); nilai bawaan = tabel di bawah.
- **Batas ngebut 70 km/j** di semua tempat (kotak kecepatan peta ikut 70, sebelumnya 80).
- **Tanpa kelonggaran istirahat, langsung berlaku penuh.** Berhenti dianggap dijelaskan hanya bila tumpang-tindih dengan catatan Istirahat (`DashboardPengirimanIstirahat`), Isi BBM (`DashboardPengirimanBBM`), atau SOS/Kendala (`DashboardPengirimanKendala`). Catatan: tombol ini nyaris tak pernah dipakai saat ini — sudah disampaikan ke user, user tetap memilih berlaku penuh.
- **Bagian penjualan terlihat oleh semua yang bisa membuka Validasi Rute.**
- **Calon mitra baru hanya dari Overture Places** (bukan Google, bukan tandai driver). Tiap calon diberi tautan "Buka di Google Maps" (tautan saja).

## Aturan & ambang bawaan

Format ambang tiga tingkat: `≤ baikMaks` → baik, `≤ perhatianMaks` → perhatian, selebihnya masalah.

| Kode | Aturan | Ambang bawaan | Pihak |
|---|---|---|---|
| A1 `berangkat_telat` | Berangkat − jam jadwal (menit) | 15 / 45 | Muat bila selesai muat > jam jadwal, selain itu Driver |
| A2 `tunggu_berangkat` | Berangkat − selesai muat | 15 / 30 | Driver |
| A3 `lama_muat` | Selesai muat − mulai muat | 45 / 90 | Muat |
| A4 `tiba_telat` | Tiba − estimasi kembali (JamAktualBerangkat + DurasiMenit) | 30 / 60 | Driver |
| B5 `ngebut` | Segmen kecepatan ≥ 70 km/j | ada → perhatian; tertinggi ≥ 90 atau total ≥ 10 mnt → masalah | Driver |
| B6 `berhenti_tanpa_catatan` | Total menit berhenti (jenis `di_jalur`/`menyimpang`, ≥ 5 mnt) yang tidak tertutup Istirahat/BBM/SOS | 15 / 45 (total < 15 = baik) | Driver |
| B7 `keluar_jalur` | Segmen keluar jalur yang bukan menuju drop | tambahan < 5 km & ≤ 15 mnt → perhatian; selebihnya masalah | Driver |
| B8 `urutan_beda` | Urutan kunjungan aktual ≠ rencana | info | Driver |
| C9 `tidak_didatangi` | Tujuan tidak pernah didekati | masalah; perhatian bila ada catatan Terkendala (alasan ditampilkan) | Driver |
| C10 `hanya_melintas` | Lewat tanpa singgah | perhatian | Driver |
| C11 `drop_meleset` | Singgah di dekat, bukan di pin | perhatian | Data mitra |
| C12 `bongkar_lama` | Singgah di mitra ≥ 30 mnt | info | Info |
| C13 `retur` | Retur ÷ muatan (%) | 10 / 25 | Info |
| D14 `health_check` | Health Check sebelum berangkat | lolos = baik; ambil-alih kode = perhatian; tidak ada/tidak lolos = masalah | Driver |
| D15 `tekanan_ban` | Kekurangan terbesar dari `psiAman` (%) | 10 / 20 | Driver |
| D16 `bbm_datang` | Bar BBM saat Cek Datang | ≤ 1 bar → info "perlu isi" | Info |
| D17 `selisih_km` | \|ΔOdometer − jarak GPS\| ÷ jarak GPS (%) | > 15 → perhatian | Satpam |
| D18 `muatan_lebih` | Muatan > kapasitas | perhatian | Muat |
| E19 `tiba_tanpa_inspeksi` | Tiba lewat tombol Tiba / otomatis | perhatian | Satpam |
| E20 `sinyal_hilang` | Jeda GPS ≥ 10 mnt | tidak_dinilai ("data tidak lengkap") | — |
| E21 `pin_di_pabrik` | Pin mitra di area pabrik | perhatian | Data mitra |

## Penjualan

- **F1 Mitra sekitar belum pesan.** Mitra berpin dalam **1.000 m** dari jalur aktual (jalur rencana bila belum ada jejak), kecuali: mitra di pengiriman ini, mitra yang pada tanggal operasional yang sama punya SO / Jadwal lain / Takeaway, dan Mitra Cadangan. Kelompok dari riwayat SO 180 hari:
  - `telat_pesan`: hari sejak pesan terakhir > **1,5 ×** median interval (butuh ≥ 3 pesanan) — prioritas tinggi;
  - `tidur`: tidak pesan > **30 hari** — prioritas tinggi;
  - `belum_pernah`: tanpa SO sama sekali — sedang;
  - `belum_jadwal`: selebihnya — rendah.
  Ditampilkan: nama, marketing, tanggal pesanan terakhir, rata-rata kantong/pesanan, jarak & jam armada lewat terdekat. Ditambah baris sisa kapasitas bila muatan < kapasitas.
- **F2 Calon mitra (Overture).** Tempat dalam **1.000 m** dari jalur, `confidence ≥ 0,5`, kategori dalam daftar kategori relevan, dan tidak dalam **75 m** dari pin mitra mana pun. Urut: jarak ke jalur lalu confidence. Tautan "Buka di Google Maps" = `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>`.
- Overture diimpor bulanan ke Postgres untuk kotak wilayah kerja; sumber `s3://overturemaps-us-west-2/release/<rilis>/theme=places/type=place/*`, kategori = `taxonomy.primary`.

## Tampilan

Panel "Kesimpulan Pengiriman" di Validasi Rute (bukan Draft): kepala berisi status + "sementara" bila belum tiba; daftar temuan utama (masalah lalu perhatian); rincian per bahasan bisa dibuka-tutup; bagian Penjualan. Ikut dalam gambar Bagikan. Mitra F1 dan calon F2 tampil sebagai penanda di peta. Tombol pengaturan ambang untuk akun dengan izin ubah Pengiriman.
