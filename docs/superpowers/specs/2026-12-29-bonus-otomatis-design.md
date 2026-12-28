# Bonus Otomatis SO — Design Doc

**Tanggal:** 2026-12-29
**Konteks:** Kroscek Master Operating Book v2.30 §02.04, Excel "Kalkulator Bonus & Muatan Simpel"

## Intent & Why

Saat ini bonus kantong es di SO diisi manual oleh OO (Operation Officer), dan SO dari Aplikasi Marketing selalu `bonusQty: 0`. Padahal pabrik sudah punya aturan bonus per mitra yang dituangkan di spreadsheet Excel — setiap mitra punya parameter kelipatan dan jumlah bonus sendiri. Tujuan fitur ini: **menghitung bonus otomatis berdasarkan qty pesanan dan aturan per mitra**, sehingga bonus langsung terisi saat SO dibuat (baik dari Marketing maupun OO), dan aturan bisa dikelola admin lewat UI tanpa spreadsheet.

## Goals

- Bonus otomatis dihitung dan ditampilkan saat user mengisi qty pesanan
- Marketing: bonus otomatis langsung masuk SO, tidak bisa diubah
- OO: bonus otomatis jadi default, bisa di-override manual
- Admin bisa mengelola aturan bonus per mitra lewat UI dashboard (CRUD)
- Aturan mendukung 3 skema: Reguler, Berjenjang, dan Complimentary (per plat truk)
- Fungsi hitung bonus murni dan teruji, tanpa side effect

## Non-Goals

- ATP (Available to Promise) / validasi stok — fitur terpisah sesudah ini
- Status HOLD/RESCHEDULE — fitur terpisah sesudah ini
- Migrasi data dari Excel ke tabel — dilakukan sekali lewat script, bukan fitur UI
- Perubahan ke flow Pengajuan Mitra atau Kunjungan

## Anti-Goals

- Bonus BUKAN diskon harga — bonus adalah kantong gratis tambahan (Amount=0), disimpan di baris SalesOrderDetail terpisah (ItemID "0110"/"0112")
- Jangan ubah cara `createSalesOrderManual` menyimpan bonus — infrastruktur sudah benar

## Constraints

- Tabel aturan bonus di MSSQL per tenant (MKEsindo, DemoEsKristal)
- Aturan bonus per mitra menggunakan `BusinessPartnerID` sebagai key
- Complimentary menggunakan plat truk sebagai key (lookup ke `DashboardMitraCadangan` atau identifikasi lewat `kategori` di tabel aturan)
- Skema Berjenjang: tier disimpan sebagai JSON di kolom tabel (bukan tabel terpisah), karena saat ini hanya 3 tier dan jarang berubah
- Fungsi hitung bonus harus murni (pure function), tanpa import `@/...`, agar bisa diuji langsung
- Harga info (kolom `Info Harga` di Excel) tidak masuk rumus — hanya tampilan, sudah ditangani `PriceLevel` di ERP

## Approaches

### A. Tabel MSSQL + pure function + UI admin (DIPILIH)
Satu tabel `DashboardBonusAturan` per tenant menyimpan aturan per mitra. Pure function TypeScript menghitung bonus dari (qty, aturan). UI admin di halaman Pemesanan dashboard untuk CRUD aturan. Migrasi awal dari Excel lewat script.

**Pro:** Konsisten dengan pola dashpmp (tabel Dashboard* per tenant), aturan bisa diubah admin kapan saja, testable.
**Kontra:** Perlu migrasi data Excel → tabel.

### B. Hardcode aturan di kode
Aturan bonus langsung di TypeScript sebagai konstanta.

**Pro:** Sederhana, cepat.
**Kontra:** Setiap perubahan aturan perlu deploy ulang. Tidak scalable. Bertentangan dengan prinsip spreadsheet yang bisa "Ubah Kapan Saja".

### C. Baca langsung dari Excel yang diunggah
Upload Excel, parse, hitung.

**Pro:** Tidak perlu migrasi.
**Kontra:** Fragile, format Excel bisa berubah, tidak ada validasi, tidak bisa diedit per field.

**Dipilih: A** — tabel + pure function + UI admin.

## Design

### 1. Tabel `DashboardBonusAturan`

```sql
CREATE TABLE DashboardBonusAturan (
  Id            INT IDENTITY(1,1) PRIMARY KEY,
  -- Untuk Agen: BusinessPartnerID. Untuk Complimentary: plat truk (string).
  Kunci         VARCHAR(64)   NOT NULL,
  Kategori      VARCHAR(16)   NOT NULL,  -- 'AGEN' | 'COMPLIMENTARY'
  Skema         VARCHAR(16)   NOT NULL,  -- 'REGULER' | 'BERJENJANG'
  -- Skema REGULER: kelipatan minimum dan bonus per kelipatan
  MinKelipatan  INT           NULL,      -- e.g. 180
  BonusPerKel   INT           NULL,      -- e.g. 5
  -- Skema BERJENJANG: array tier sebagai JSON
  -- Format: [{"batasBawah":50,"bonus":2},{"batasBawah":80,"bonus":3},{"batasBawah":100,"bonus":5,"perKelipatan":true}]
  TierJSON      NVARCHAR(MAX) NULL,
  -- Info: nama mitra/plat untuk tampilan (denormalisasi kecil, agar UI admin
  -- tidak perlu join ke BusinessPartner setiap kali)
  Label         NVARCHAR(128) NULL,
  CONSTRAINT UQ_BonusAturan_Kunci UNIQUE (Kunci)
);
```

**Kolom `Kunci`:**
- Untuk kategori AGEN: `BusinessPartnerID` (e.g. `"00001234"`)
- Untuk kategori COMPLIMENTARY: plat truk persis seperti di Excel (e.g. `"AE 8736 SI"`)

**Kolom `Skema`:**
- `REGULER`: bonus = `INT(qty / MinKelipatan) * BonusPerKel`
- `BERJENJANG`: bonus dihitung dari `TierJSON`, tier tertinggi yang `perKelipatan: true` dihitung per kelipatan, sisanya ikut tier di bawahnya

### 2. Pure function `hitungBonus`

File: `src/lib/bonus-otomatis.ts` — tanpa import `@/...`

```typescript
type Skema = "REGULER" | "BERJENJANG";
type Kategori = "AGEN" | "COMPLIMENTARY";

interface AturanBonus {
  kunci: string;
  kategori: Kategori;
  skema: Skema;
  minKelipatan: number | null;
  bonusPerKel: number | null;
  tpiters: TierBerjenjang[] | null;
}

interface TierBerjenjang {
  batasBawah: number;
  bonus: number;
  perKelipatan?: boolean;  // true = tier ini dihitung per kelipatan (e.g. per 100)
}

function hitungBonus(qty: number, aturan: AturanBonus | null): number
```

**Logika:**
- `aturan == null` atau `qty <= 0` → 0
- Skema REGULER: `Math.floor(qty / minKelipatan) * bonusPerKel`
- Skema BERJENJANG:
  - Tier diurutkan descending `batasBawah`
  - Tier tertinggi dengan `perKelipatan: true` (e.g. batasBawah=100, bonus=5): `Math.floor(qty / batasBawah) * bonus`, sisa = `qty % batasBawah`
  - Sisa dicocokkan ke tier berikutnya (descending): tier pertama yang `sisa >= batasBawah` → bonusnya ditambahkan
  - Contoh: qty=155, tier=[{100,5,perKelipatan},{80,3},{50,2}] → `Math.floor(155/100)*5` = 5, sisa=55 → 55≥50 → +2 = **7**

### 3. Query layer: `src/lib/queries/bonus-aturan.ts`

- `getAturanBonusByKunci(kunci: string): Promise<AturanBonus | null>`
- `getAturanBonusByBusinessPartnerId(bpId: string): Promise<AturanBonus | null>` — wrapper yang lookup kategori AGEN
- `getAllAturanBonus(): Promise<AturanBonus[]>` — untuk UI admin
- `upsertAturanBonus(input): Promise<void>` — create/update
- `deleteAturanBonus(kunci: string): Promise<void>`

### 4. Integrasi UI — Aplikasi Marketing (`buat-pesanan-sheet.tsx`)

Saat qty diisi:
1. Fetch aturan bonus untuk mitra ini (cached per mitra, sama seperti harga)
2. Hitung `hitungBonus(qty, aturan)` di client
3. Tampilkan: "Bonus: 5 kantong (kelipatan 180)" di bawah input qty
4. Saat kirim: `buatPesananMarketingAction` menerima `bonusQty` yang sudah dihitung — marketing tidak bisa mengubahnya

**Perubahan `buatPesananMarketingAction`:**
- Terima `bonusQty` dari client (sudah dihitung)
- Validasi server-side: hitung ulang `hitungBonus` di server, bandingkan — tolak jika tidak cocok (guard terhadap manipulasi)
- Teruskan ke `createSalesOrderManual` yang sudah mendukung `bonusQty`

### 5. Integrasi UI — Pemesanan OO (`pemesanan-form-dialog.tsx`)

Saat mitra & qty dipilih:
1. Hitung bonus otomatis, tampilkan sebagai default di input bonus
2. Input bonus tetap editable — OO bisa override
3. Label: "Bonus otomatis: 5" (atau "Tidak ada aturan bonus" jika mitra belum diatur)
4. Jika OO mengubah bonus, tampilkan: "Diubah dari saran 5 → 3"

### 6. UI Admin aturan bonus

Lokasi: halaman Pemesanan dashboard, tab/section baru "Aturan Bonus" (hanya peran yang berhak).

- Tabel daftar aturan: Nama mitra/plat, Kategori, Skema, Parameter, Aksi (Edit/Hapus)
- Dialog tambah/edit: pilih mitra (dari BusinessPartner) atau ketik plat, pilih skema, isi parameter
- Skema Berjenjang: editor tier sederhana (tambah/hapus baris tier)

### 7. Script migrasi data Excel → tabel

Script `scripts/migrasi-bonus-aturan.ts`:
- Baca data master dari Excel (atau hardcode dari data yang sudah dibaca)
- Insert ke `DashboardBonusAturan` per tenant
- Idempotent (MERGE/upsert)

### 8. Script DDL tabel

Script `scripts/create-bonus-aturan-table.ts`:
- Buat tabel `DashboardBonusAturan` jika belum ada
- Argument `--tenant` seperti script migrasi lainnya

## What's Left to the Builder

- Styling detail UI admin (konsisten dengan halaman Pemesanan yang sudah ada)
- Error handling network di client (pola sonner toast yang sudah dipakai)
- Urutan tampilan tabel admin (alfabet nama, atau kategori dulu)
- Apakah UI admin muncul sebagai tab terpisah atau section di halaman Pemesanan yang ada — builder pilih yang konsisten dengan layout sekitarnya
