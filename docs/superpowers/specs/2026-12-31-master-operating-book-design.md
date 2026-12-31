# Master Operating Book Rev 1 — Design Spec

## Intent

Halaman dashboard baru `/mkesindo/operasional` yang merangkum 5 modul audit harian produksi dan pengiriman, mengikuti template Rev 1.xlsx. Tujuan: standarisasi operasional harian, deteksi selisih stok & kelalaian, dan decision support kapasitas (tambah mesin vs tambah armada).

**Scope:** MKEsindo saja. Es Balok belum ada perhitungan UE.

## Goals

- Menyajikan UE (Utilization Effectivity) harian dengan breakdown WBP/LWBP per mesin, benchmark dinamis dari kapasitas mesin.
- Audit stok es per shift: formula otomatis dari pallet cold storage, validasi aktual oleh Operation Officer.
- KPI per Operator dan Kepala Produksi (turunan dari data shift).
- Daily Report 1–31 bulanan sebagai rekap agregat.
- KPI Pengiriman: load factor per armada, UE armada bulanan, perbandingan Take Away vs Distribusi.

## Non-Goals

- Es Balok UE (belum ada benchmark).
- Integrasi HRIS untuk jadwal shift (HR belum plotting).
- AI Summary berbasis LLM (mulai dengan rule-based template).

## Anti-Goals

- Mengganti atau menduplikasi Laporan Shift Detail yang sudah ada — modul ini **mengonsumsi** data yang sudah ada di sana, bukan mengumpulkan ulang.
- Membuat input manual untuk data yang sudah tersedia otomatis (produksi, pallet, pengiriman).

## Constraints

- Data produksi (batch, panen, mesin, pallet) sudah tercatat di tabel `DashboardProduksiBatch`, `DashboardProduksiMesin`, `DashboardProduksiPalletPosisi`.
- Shift window: 1 (07:00), 2 (15:00), 3 (23:00) — dari `report-shift.ts`.
- Snapshot stok es per shift sudah ada: `DashboardLaporanShiftStokEsSnapshot`.
- Data pengiriman (DO, armada, jadwal) sudah ada di tabel ERP + dashboard.
- Konversi ekivalen: 5KG kantong × 0.5 = ekivalen 10KG (sudah dipakai di kode).
- **14:00 WIB rollover** untuk tanggal usaha.

## Approaches

### Opsi A: Halaman tunggal dengan panel per modul (Dipilih)
Satu route `/mkesindo/operasional` dengan 5 panel/section yang bisa di-expand/collapse. Tanggal selector di atas. Data diambil dari query existing + 1 tabel baru untuk audit stok aktual.

**Pro:** Satu halaman = satu gambaran lengkap, sesuai spirit "Operating Book" harian.
**Kontra:** Halaman bisa berat kalau semua terbuka.

### Opsi B: Tab per modul
Route dengan 5 tab (UE, Stok, KPI Orang, Daily Report, Pengiriman). Masing-masing halaman sendiri.

**Ditolak:** Memaksa navigasi untuk melihat gambaran utuh. Rev 1.xlsx sendiri satu sheet.

### Opsi C: Dashboard cards ringkasan + drill-down
Halaman utama berisi KPI cards, klik untuk detail.

**Ditolak:** Terlalu abstrak, kehilangan granularitas yang diinginkan (per mesin, per shift, per armada).

## Design

### Navigasi
- Route: `/mkesindo/operasional`
- Menu sidebar: "Operasional" di bawah grup Produksi
- Tanggal selector di header (default: hari ini WIB)

### Modul A: UE / WBP / LWBP

**Benchmark dinamis:**
```
benchmark = Σ KapasitasProduksiPerHari dari DashboardProduksiMesin WHERE IsDeleted = 0
```
MKEsindo saat ini: 20 + 30 + 30 ton = 80 ton = 8.000 kantong 10KG.
Mesin mati total tetap masuk benchmark (tidak dikecualikan).

**Perhitungan UE:**
```
UE (%) = (total produksi kantong ekivalen hari itu / benchmark) × 100
```

**WBP vs LWBP:**
- WBP (Waktu Beban Puncak): 17:00–22:00
- LWBP (Luar WBP): 22:00–17:00
- Produksi per mesin dipisah berdasarkan `JamPanen` dari `DashboardProduksiBatch`
- Jam panen yang jatuh di 17:00–22:00 = WBP, sisanya = LWBP

**Tampilan:**
- Tabel per mesin: Nama Mesin | Kapasitas | Produksi WBP | Produksi LWBP | Total | UE Mesin (%)
- Baris total: Total | Benchmark | Total WBP | Total LWBP | Total | UE Keseluruhan (%)
- Angka ekivalen (5KG × 0.5 sudah dihitung)

**Sumber data:** query ke `DashboardProduksiBatch` + `DashboardProduksiMesin`, dikelompokkan per TanggalLabel = tanggal yang dipilih.

### Modul B: Audit Stok per Shift

**Alur:**
1. **Stok Formula** (otomatis): dihitung langsung dari pallet cold storage (`DashboardProduksiBatch` + `DashboardProduksiPalletPosisi`), **terpisah 10KG dan 5KG** (bukan snapshot ekivalen existing yang hanya 1 angka gabungan). Query baru menghitung `SUM(SisaQty10KG) WHERE Varian = '10kg'` dan `SUM(SisaQty10KG) WHERE Varian = '5kg'` pada momen pergantian shift.
2. **Stok Aktual** (input): Operation Officer menghitung fisik 10KG dan 5KG masing-masing saat pergantian shift, lalu input ke dashboard.
3. **Selisih** per varian = Stok Aktual − Stok Formula.

**Tabel baru: `DashboardAuditStokShift`**
| Kolom | Tipe | Keterangan |
|-------|------|------------|
| AuditStokShiftID | INT IDENTITY PK | |
| TanggalUsaha | DATE | Tanggal usaha |
| Shift | TINYINT | 1/2/3 |
| StokFormula10KG | DECIMAL(18,2) | Hitung dari pallet varian 10kg |
| StokAktual10KG | DECIMAL(18,2) NULL | Input Op Officer |
| StokFormula5KG | DECIMAL(18,2) | Hitung dari pallet varian 5kg, satuan kantong 5KG |
| StokAktual5KG | DECIMAL(18,2) NULL | Input Op Officer, satuan kantong 5KG |
| AkunID | INT NULL | Siapa yang input |
| CatatanAudit | NVARCHAR(500) NULL | Keterangan opsional |
| CreatedDate | DATETIME | |
| ModifiedDate | DATETIME NULL | |
| IsDeleted | BIT DEFAULT 0 | |

**Catatan penting:** Existing `DashboardLaporanShiftStokEsSnapshot.TotalSisaQty10KG` menyimpan 1 angka ekivalen gabungan — **tidak dipakai** untuk audit ini. Query stok formula harus langsung ke pallet batches, dipisah per varian.

**Akses:** Siapa saja yang punya peran di MKEsindo bisa input (tidak dibatasi per shift/operator karena HR belum plotting). "Tutup Shift" = cut-off otomatis dari jam kerja, bukan tombol eksplisit.

**Tampilan:**
- 3 baris (Shift 1, 2, 3) untuk tanggal yang dipilih
- Kolom: Shift | Stok Formula 10KG | Stok Aktual 10KG | Selisih 10KG | Stok Formula 5KG | Stok Aktual 5KG | Selisih 5KG | Petugas | Catatan
- Selisih merah jika negatif, hijau jika 0, kuning jika positif (lebih dari formula = mencurigakan juga)
- Tombol "Input Stok Aktual" per baris yang belum diisi

### Modul C: KPI per Operator & Kepala Produksi

**Sumber data:** Turunan dari data shift existing (`LaporanShiftDetail`).

**Dua mode tampilan:**
1. **Per Hari** (tanggal selector): maks 3 kartu (satu per shift), menampilkan tim + staf operasional yang bertugas shift itu beserta metrik shift tersebut.
2. **Per Bulan** (bulan selector, seperti Rev 1.xlsx): akumulasi kinerja per orang selama bulan yang dipilih — total produksi, total kerusakan, rata-rata UE shift mereka, total selisih stok shift mereka.

**Metrik per Operator/KP:**
- Total produksi kantong ekivalen selama shift mereka
- Jumlah kerusakan (pecah kemasan, es jatuh, ganti retur, sealer jebol) — sudah ada di `DashboardAktivitasProduksiShift`
- Denda total
- Stok selisih (dari Modul B) untuk shift mereka

**AI Summary (rule-based):**
Template sederhana berdasarkan threshold:
- UE shift > 100% → "Produksi melebihi target"
- UE shift < 70% → "Produksi di bawah standar"
- Selisih stok > 2% → "Selisih stok perlu investigasi"
- Kerusakan > N kantong → "Kerusakan tinggi: [detail]"

**Tampilan:**
- Mode Harian: Kartu per shift hari itu (tim, staf, metrik)
- Mode Bulanan: Tabel per orang, diurutkan dari UE terendah, kolom: Nama | Shift (jumlah) | Produksi Total | Kerusakan | Denda | Selisih Stok | AI Summary

### Modul D: Daily Report (1–31)

**Tabel bulanan** menampilkan 1 baris per tanggal (1–31), kolom:
- Tanggal | Produksi Total | UE (%) | Stok Awal | Stok Akhir | Selisih | Pengiriman Total | Kerusakan | Catatan

**Sumber data:** Agregasi dari data harian yang sudah ada (Modul A + B + data pengiriman).

**Tampilan:**
- Tabel 31 baris, bulan selector di atas
- Baris rangkuman di bawah: rata-rata UE, total produksi, total selisih
- Conditional formatting: UE < 70% merah, 70-90% kuning, > 90% hijau

### Modul E: KPI Pengiriman

**Load Factor per Armada:**
```
Load Factor (%) = (total kantong dimuat / kapasitas kendaraan) × 100
```
Kapasitas kendaraan dari `DashboardArmada.KapasitasMaks` (DECIMAL, sudah ada, dalam satuan kantong).

**UE Armada Bulanan:**
```
UE Armada (%) = (jumlah hari armada beroperasi / total hari kerja bulan) × 100
```
"Beroperasi" = ada DO untuk armada tersebut pada tanggal tersebut.

**Take Away vs Distribusi:**
- Distribusi = DO yang dikirim via armada internal
- Take Away = DO tanpa armada (diambil sendiri oleh mitra)
- Perbandingan: jumlah kantong + persentase kontribusi masing-masing

**Klasifikasi DO:** Semua DO (dashboard + ERP desktop) diklasifikasi berdasarkan `ExpeditionID` dari tabel ERP:
- `ExpeditionID` = '014' atau '015' → **Take Away** (Diambil Sendiri)
- Lainnya → **Distribusi** (armada internal)

Ini mencakup DO yang dibuat di desktop ERP (tidak dijadwalkan via dashboard). Pakai `ExpeditionID` sebagai discriminator tunggal.

**Decision support:**
- Jika rata-rata load factor armada < 100% → sinyal: "Tambah kapasitas produksi (mesin) sebelum armada"
- Jika rata-rata load factor armada ≈ 100% → sinyal: "Pertimbangkan tambah armada"

**Tampilan:**
- Tabel per armada: Nama | Kapasitas | Muatan | Load Factor (%) | Hari Operasi | UE Armada (%)
- Panel ringkasan: Total Take Away (kantong, %) vs Total Distribusi (kantong, %)
- Indikator keputusan (teks + warna)

## Builder's Notes

**Yang sudah ada dan bisa dipakai langsung:**
- `DashboardProduksiMesin` → kapasitas per mesin, daftar mesin aktif
- `DashboardProduksiBatch` → data produksi per panen (JamPanen, Qty, MesinID, Shift, TanggalLabel, Varian)
- `DashboardLaporanShiftStokEsSnapshot` → snapshot stok per shift (sudah auto via scanner)
- `LaporanShiftDetail` di `laporan-shift-detail.ts` → data shift lengkap (produksi, kerusakan, stok, pengiriman)
- `getQtyRecapForShift` di `aktivitas-produksi.ts` → rekap per mesin
- `getMesinList` di `produksi-mesin.ts` → daftar mesin + kapasitas
- `getReportShift` di `report-shift.ts` → shift berjalan + tanggal usaha
- Data armada + DO sudah di tabel ERP (DeliveryOrder, ExpeditionDetail, DashboardArmada)

**Yang perlu dibuat baru:**
- 1 tabel: `DashboardAuditStokShift`
- 1 route + page: `/mkesindo/operasional`
- Query functions untuk agregasi modul A, D, E
- Server action untuk input stok aktual (Modul B)
- Komponen panel per modul

**Yang diserahkan ke builder:**
- Layout exact dan spacing per panel
- Responsive breakpoint
- Animasi expand/collapse
- Exact threshold angka untuk AI Summary (mulai dari default: UE < 70% = rendah, kerusakan > 50 = tinggi, selisih > 2% = perlu cek)
