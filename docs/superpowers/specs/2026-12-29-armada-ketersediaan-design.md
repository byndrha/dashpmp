# Ketersediaan Armada — Sorting & Ringkasan

## Intent

OO sering bingung memilih armada saat membuat pesanan karena dropdown armada
urut abjad — tidak terlihat mana yang masih tersedia dan mana yang sudah
penuh. Fitur ini menyelesaikan dua masalah:

1. **Sorting dropdown armada**: armada diurutkan berdasarkan ketersediaan,
   bukan nama — yang tersedia dan berkapasitas muncul duluan.
2. **Panel ringkasan armada**: ikhtisar cepat semua armada di halaman
   Pemesanan, tanpa harus buka form atau pindah ke tampilan Kendaraan.

## Goals

- OO langsung tahu armada mana yang tersedia saat membuat/mengubah pesanan.
- OO bisa melihat gambaran keseluruhan armada hari ini di halaman Pemesanan
  tanpa membuka form.
- Tidak mengubah logika kapasitas yang sudah ada (warn-only di Pemesanan).

## Non-Goals

- Tidak mengubah tampilan Kendaraan (papan-kendaraan.tsx) — itu sudah
  berfungsi sebagai papan operasional lengkap.
- Tidak menambah fitur baru di Papan Pengiriman.
- Tidak mengubah aturan kapasitas (tetap warn-only di form Pemesanan).

## Anti-Goals

- Panel ringkasan BUKAN duplikasi tampilan Kendaraan — hanya ikhtisar
  status+kapasitas, tanpa detail pesanan/seret-lepas.

---

## Desain

### A. Sorting Dropdown Armada (`armada-pilihan.tsx`)

Urutan saat ini: `armadaList` diterima apa adanya dari server (urut nama).

Urutan baru (client-side sort di komponen `ArmadaPilihan`):
1. **Tersedia & berkapasitas** — `operasional.kind === "diam" | "tiba"` DAN
   `!melebihi` DAN `!bentrokTerbit` DAN `Status === "Baik"`.
   Dalam grup ini, urutkan sisa kapasitas terbesar duluan.
2. **Tersedia tapi penuh** — tersedia tapi `melebihi === true`.
3. **Sedang dipakai** — `proses_muat | menunggu_keberangkatan |
   dalam_pengiriman | perjalanan_kembali`.
4. **Maintenance** — `Status !== "Baik"` (Rusak/Perbaikan/Tertahan).

Dalam setiap grup, armada diurutkan berdasarkan nama (abjad).

Sort dilakukan setelah data `ketersediaan` dimuat. Saat memuat, tampilkan
urutan asli (supaya dropdown tetap bisa dipakai selagi menunggu).

Tambahkan label pemisah grup (teks kecil abu-abu di atas item pertama tiap
grup): "Tersedia", "Kapasitas penuh", "Sedang dipakai", "Tidak beroperasi".

### B. Panel Ringkasan Armada (`armada-ringkasan-panel.tsx`)

Panel kolaps (sama seperti `BonusAturanPanel`) di halaman Pemesanan, di
antara filter dan daftar pesanan. Judul: **"Ketersediaan Armada"**.

Konten: grid kartu kecil (1 per armada, 2-3 kolom), menampilkan:
- **Foto** armada (kecil, 40×40px) atau ikon truk
- **Nama** + plat nomor (chip hitam)
- **Status operasional** (chip warna: Tersedia hijau, Dalam pengiriman
  biru, Proses muat kuning, Maintenance merah)
- **Bar kapasitas** — terisi/total kantong, bar horizontal warna
  (hijau < 70%, kuning 70-90%, merah > 90%)
- **Driver** saat ini (jika ada batch aktif)

Data: panggil `getArmadaKetersediaanAction` client-side saat panel dibuka.
Tanggal = hari operasional ini (todayISO). Jam = sekarang (WIB).
Refresh otomatis setiap 60 detik selama panel terbuka.

Urutan kartu: sama seperti sorting dropdown (tersedia duluan, maintenance
terakhir). Armada `Status !== "Baik"` ditampilkan redup (opacity-50).

Kartu bisa diklik → isi dropdown armada di form Buat Pemesanan (buka form
dengan armada terpilih). Ini opsional / nice-to-have.

### C. Server Action

Action baru: `getRingkasanArmadaAction()` di `pemesanan/actions.ts`.
Memanggil `getArmadaKetersediaan()` untuk semua armada dengan
`candidateStart = sekarang` dan `candidateQty = 0` (hanya mau tahu terisi
berapa, bukan cek fit pesanan tertentu). Return:
`Array<ArmadaKetersediaan & { armada: ArmadaRow }>`.

Atau bisa reuse `getArmadaKetersediaanAction` yang sudah ada (cuma perlu
panggil dengan qty=0).

---

## Constraints

- Commit messages dalam Bahasa Indonesia.
- Tidak menambah tabel DB baru — semua data sudah ada.
- `armada-pilihan.tsx` dipakai di 2 tempat: `pemesanan-form-dialog.tsx`
  (Buat) dan `ubah-pemesanan-dialog.tsx` (Ubah) — keduanya harus ikut
  ter-sort.
- Panel ringkasan hanya muncul di halaman Pemesanan Es Kristal (MKEsindo).
- Fitur ini murni client-side sort + UI baru — tidak mengubah query
  `getArmadaKetersediaan` yang sudah ada.
