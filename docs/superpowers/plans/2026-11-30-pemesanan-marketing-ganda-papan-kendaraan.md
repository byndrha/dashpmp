# Pemesanan: SO Marketing, Peringatan Ganda, Papan per Kendaraan — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marketing bisa membuat SO langsung (masuk Belum Dijadwalkan), pesanan ganda ditandai dan bisa dibereskan, dan OO punya papan per kendaraan per pengiriman untuk memindah/mengubah qty/mengurutkan pesanan langsung.

**Architecture:** Logika murni (pengelompokan ganda, pilihan saat kapasitas penuh) di `src/lib/`. Tabel samping MSSQL untuk sumber SO & "bukan ganda". Semua perubahan papan disimpan langsung per aksi dengan membungkus fungsi yang sudah ada (`createSalesOrderManual`, `addSalesOrdersToJadwal`, `removeSalesOrderFromJadwal`, `updateJadwalUrutan`, `createJadwalDraft`, `updateSalesOrderDetailQty`, `deletePemesanan`).

**Tech Stack:** Next.js 16 (server actions `runAction`/`AppError`), mssql, React, @dnd-kit (sudah dipakai di Validasi Rute), `node --test` + tsx.

**Spec:** `docs/superpowers/specs/2026-11-30-pemesanan-marketing-ganda-papan-kendaraan-design.md`

## Global Constraints

- SO marketing: mitra milik marketing yang login; varian 10 KG / 5 KG, qty, tanggal & jam kirim; **tanpa bonus**; langsung terbit; **tanpa** draf pengiriman → "Belum Dijadwalkan". Harga mengikuti PriceLevel mitra.
- Ganda = ≥ 2 SO aktif, mitra sama, tanggal operasional kirim sama (rollover **14.00 WIB**).
- Tindakan ganda: Gabungkan (tujuan wajib SO yang sudah berjalan bila ada; SO ber-DO tidak dihapus/digabung ke lain), Hapus, Bukan ganda (muncul lagi bila ada SO baru ikut ganda).
- Papan per kendaraan: simpan langsung per aksi; hanya pengiriman **Draf** yang bisa diubah; kapasitas di papan ini **diblokir** dengan dialog pilihan (pengiriman lain kendaraan sama yang muat / kendaraan lain di jam sama yang muat / "Kirim di pengiriman berikutnya" = draf baru di jam dipilih).
- Marketing bisa membatalkan SO miliknya hanya selama Belum Dijadwalkan.
- Hanya Es Kristal/MKEsindo. Teks/komentar Bahasa Indonesia; commit Bahasa Indonesia; tidak ada `//` di antara atribut JSX.
- Verifikasi browser tanpa menyimpan/menghapus data.

## Review Focus

- **SO lintas rollover 14.00** (kirim 13.30 vs 15.00 hari kalender sama → tanggal operasional berbeda) tidak dianggap ganda. Uji di Task 1.
- **"Bukan ganda" lalu muncul SO ketiga** → tanda muncul lagi. Uji di Task 1.
- **Gabungkan saat dua SO sama-sama sudah dijadwalkan/ber-DO** → ditolak dengan pesan jelas (bukan diam). Uji aturan murni di Task 1, dipakai server Task 4.
- **Pindah pesanan ke pengiriman yang tepat penuh (sisa = qty)** muat; sisa < qty → pilihan. Uji `pilihanSaatPenuh` di Task 1.
- **Seret ke pengiriman Terbit** ditolak di klien & server. Task 6.

---

### Task 1: Logika murni ganda & kapasitas

**Files:**
- Create: `src/lib/pemesanan-ganda.ts`, `src/lib/kapasitas-pengiriman.ts`
- Test: `src/lib/__tests__/pemesanan-ganda.test.ts`, `src/lib/__tests__/kapasitas-pengiriman.test.ts`

**Interfaces:**
- Produces (`pemesanan-ganda.ts`):
  - `interface SoUntukGanda { salesOrderId: string; businessPartnerId: string; tanggalOperasional: string /* YYYY-MM-DD */; berjalan: boolean /* sudah dijadwalkan */; punyaDO: boolean }`
  - `kunciGanda(bpId: string, tanggalOperasional: string): string` → `${bpId}|${tanggal}`
  - `kelompokGanda(sos: SoUntukGanda[], diabaikan: Map<string, string[]>): Map<string /*kunci*/, string[] /*salesOrderIds*/>` — hanya kelompok ≥ 2 SO; kelompok disembunyikan bila semua SO-nya ada di daftar yang diabaikan untuk kunci itu.
  - `rencanaGabung(kelompok: SoUntukGanda[], tujuanId: string): { ok: true; dihapus: string[] } | { ok: false; alasan: string }` — tolak bila tujuan bukan anggota; bila ada SO `berjalan`/`punyaDO`, tujuan wajib salah satunya dan hanya boleh ada **satu** SO berjalan/ber-DO di kelompok (lebih dari satu → tolak: "Lebih dari satu pesanan sudah berjalan — bereskan lewat Ubah Pemesanan"); SO ber-DO tidak pernah masuk `dihapus`.
- Produces (`kapasitas-pengiriman.ts`):
  - `interface PengirimanRingkas { jadwalId: number; armadaId: number; armadaNama: string; jam: string /*ISO*/; kapasitas: number | null; terisi: number; draf: boolean }`
  - `muat(p: PengirimanRingkas, qty: number): boolean` — kapasitas null = selalu muat; `terisi + qty <= kapasitas`.
  - `pilihanSaatPenuh(tujuan: PengirimanRingkas, semua: PengirimanRingkas[], qty: number): { kendaraanSama: PengirimanRingkas[]; jamSama: PengirimanRingkas[] }` — hanya draf yang `muat`; `kendaraanSama` = armada sama, selain tujuan, urut jam; `jamSama` = armada lain dengan jam sama persis.
- [ ] **Step 1:** Tes gagal: ganda (2 SO mitra sama tanggal sama → 1 kelompok; tanggal berbeda → tidak; 1 SO → tidak; diabaikan [A,B] lalu ada C → muncul lagi berisi A,B,C; diabaikan [A,B] tanpa SO baru → tidak muncul); `rencanaGabung` (tujuan bebas bila tak ada yang berjalan; tujuan bukan yang berjalan → gagal; dua berjalan → gagal; SO ber-DO tidak dihapus); kapasitas (`muat` pas sama dengan sisa → true; kurang → false; null → true; `pilihanSaatPenuh` hanya draf yang muat, kendaraan sama urut jam, jam sama dari armada lain).
- [ ] **Step 2:** `node --import tsx --test src/lib/__tests__/pemesanan-ganda.test.ts src/lib/__tests__/kapasitas-pengiriman.test.ts` → FAIL.
- [ ] **Step 3:** Implementasi (import relatif saja).
- [ ] **Step 4:** Tes → PASS; seluruh suite lulus.
- [ ] **Step 5:** Commit `feat(pemesanan): logika ganda & pilihan kapasitas penuh`.

### Task 2: Tabel samping & pencatatan sumber SO

**Files:**
- Create: `scripts/create-pemesanan-sumber-ganda-tables.ts`, `src/lib/queries/pemesanan-sumber.ts`
- Modify: `src/lib/queries/pemesanan.ts` (`createPemesanan` mencatat sumber `OO`), `scripts/saas-dump-eskristal-schema.ts` (daftar tabel)

**Interfaces:**
- Produces:
  - Tabel `DashboardSalesOrderSumber` & `DashboardPemesananBukanGanda` sesuai spec "Data"; skrip idempoten, jalankan SEKALI di MKEsindo (DDL saja).
  - `catatSumberSo(exec: Exec, salesOrderId: string, sumber: "MARKETING" | "OO", akunId: string): Promise<void>`
  - `getSumberSo(ids: string[]): Promise<Map<string, { sumber: "MARKETING" | "OO"; akunId: string; akunNama: string | null; createdAt: string }>>` (nama akun via helper yang dipakai Task 2 titik-mitra: `getAkunNamaMap`, null bila gagal)
  - `getBukanGanda(kunci: string[]): Promise<Map<string, string[]>>`, `simpanBukanGanda(kunci: string, salesOrderIds: string[], akunId: string): Promise<void>` (MERGE)
- [ ] **Step 1:** Skrip tabel + jalankan `npx tsx scripts/create-pemesanan-sumber-ganda-tables.ts` dua kali tanpa galat.
- [ ] **Step 2:** Modul query + `createPemesanan` mencatat `OO` dengan akun pemanggil (tambahkan parameter `akunId` ke `createPemesanan` dan teruskan dari `createPemesananAction` via sesi).
- [ ] **Step 3:** tsc + eslint (berkas diubah) + suite. Commit `feat(pemesanan): tabel sumber SO & bukan-ganda`.

### Task 3: Aplikasi Marketing — Buat Pesanan & Pesanan saya

**Files:**
- Create: `src/components/pemasaran-app/buat-pesanan-sheet.tsx`, `src/components/pemasaran-app/pesanan-saya.tsx`
- Modify: `src/app/mkesindo/pemasaran-app/actions.ts`, `src/components/pemasaran-app/mitra-detail.tsx` (tombol "Buat Pesanan"), `src/components/pemasaran-app/pemasaran-tab.tsx` (daftar "Pesanan saya")

**Interfaces:**
- Consumes: Task 2 (`catatSumberSo`), `createSalesOrderManual` (sales-order.ts; `bonusQty: 0`, tanpa salesmanId), `deletePemesanan` (pemesanan.ts), `getSalesOrderList` (status).
- Produces:
  - `buatPesananMarketingAction(input: { businessPartnerId: string; variant: KantongVariant; qtyKantong: number; tanggalKirim: string /*YYYY-MM-DD*/; jamKirim: string /*HH:mm*/ }): Promise<ActionResult<{ salesOrderId: string }>>` — `requireMarketing`, kepemilikan mitra (`pastikanBolehLihatMitra` atau `ownMitra` — mitra milik marketing), qty bulat > 0, waktu kirim tidak di masa lalu (toleransi hari ini), lalu `createSalesOrderManual` + `catatSumberSo(..., "MARKETING", akun)` dalam satu transaksi bila praktis (kalau tidak, catat sumber segera setelahnya dan laporkan).
  - `getPesananSayaAction(): Promise<ActionResult<PesananSayaRow[]>>` — SO dengan sumber MARKETING milik akun, 30 hari terakhir, dengan tahap (Belum Dijadwalkan / Dijadwalkan / Dikirim / Terfaktur).
  - `batalkanPesananSayaAction(salesOrderId: string)` — hanya milik akun & masih Belum Dijadwalkan → `deletePemesanan`.
- [ ] **Step 1:** Aksi server + validasi.
- [ ] **Step 2:** Sheet "Buat Pesanan" (mitra terpilih dari detail mitra; varian, qty, tanggal & jam; tanpa bonus; harga info dari PriceLevel bila tersedia) dan daftar "Pesanan saya" dengan tombol Batalkan (dialog konfirmasi) untuk yang Belum Dijadwalkan.
- [ ] **Step 3:** tsc + eslint + suite. Commit `feat(pemasaran-app): buat pesanan langsung & pesanan saya`.

### Task 4: Peringatan ganda di Papan & Daftar Pemesanan

**Files:**
- Create: `src/components/dashboard/pemesanan-ganda-popup.tsx`
- Modify: `src/lib/queries/pemesanan.ts` (`getSalesOrderList` menambah `GandaKunci: string | null`, `Sumber`, `BusinessPartnerID`, tanggal operasional bila belum ada), `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`, `src/components/dashboard/pemesanan-papan.tsx`, `src/components/dashboard/pemesanan-list.tsx` (chip + chip "Marketing" untuk sumber MARKETING di Belum Dijadwalkan)

**Interfaces:**
- Consumes: Task 1 (`kelompokGanda`, `rencanaGabung`, `kunciGanda`), Task 2 (`getSumberSo`, `getBukanGanda`, `simpanBukanGanda`), `updateSalesOrderDetailQty`, `deletePemesanan`.
- Produces:
  - `gabungkanPesananAction(input: { kunci: string; tujuanSalesOrderId: string }): Promise<ActionResult<void>>` — muat ulang kelompok dari DB, `rencanaGabung`, jumlahkan qty per varian (10 KG & 5 KG terpisah; bonus ikut dijumlahkan) ke tujuan, hapus SO lain via `deletePemesanan`; satu transaksi bila praktis.
  - `hapusPesananGandaAction(salesOrderId: string)` → `deletePemesanan` (tolak bila ber-DO).
  - `abaikanGandaAction(kunci: string)` → `simpanBukanGanda(kunci, idsAktifSaatIni, akun)`.
  - `PemesananGandaPopup({ kunci, baris: SalesOrderListRow[], onSelesai })` — tabel perbandingan (no. SO, qty, jam, pembuat & waktu dibuat, tahap) + tiga tindakan sesuai spec.
- [ ] **Step 1:** Query + aksi (tanggal operasional dengan helper rollover 14.00 yang sudah ada di `business-date.ts`).
- [ ] **Step 2:** Chip "⚠ Ganda" di kartu Papan & baris Daftar → popup.
- [ ] **Step 3:** tsc + eslint + suite. Verifikasi query read-only ke DB live (jumlah kelompok ganda wajar). Commit `feat(pemesanan): peringatan & tindakan pesanan ganda`.

### Task 5: Papan per kendaraan — data & tampilan

**Files:**
- Create: `src/lib/queries/papan-kendaraan.ts`, `src/components/dashboard/pemesanan-papan-kendaraan.tsx`
- Modify: `src/components/dashboard/pemesanan-tampilan.tsx` (opsi ketiga "Kendaraan"), `src/app/mkesindo/(dashboard)/pemesanan/page.tsx` (muat data saat tampilan Kendaraan)

**Interfaces:**
- Consumes: `getPengirimanBoard(businessDate)` (armada + jadwal kartu), `getJadwalDetail`/kueri stop per jadwal (urutan, qty per SO), Task 4 (info ganda per SO), Task 1 (`PengirimanRingkas`).
- Produces:
  - `getPapanKendaraan(businessDate: string): Promise<PapanKendaraan>` dengan `PapanKendaraan { kendaraan: { armadaId; nama; plat; kapasitas: number|null; pengiriman: (PengirimanRingkas & { status: "Draft" | "Terbit"; pesanan: KartuPesanan[] })[] }[]; belumDijadwalkan: KartuPesanan[] }`, `KartuPesanan { salesOrderId; jadwalDetailId: number | null; mitra: string; qty10: number; qty5: number; bonus: number; urutan: number | null; sumber: "MARKETING" | "OO" | null; gandaKunci: string | null }` — kueri batch (tanpa N+1 per jadwal).
  - Komponen tampilan baca-saja: baris per kendaraan, pengiriman berurutan jam dengan bar kapasitas "terisi/kapasitas", kartu pesanan berurutan, baris Belum Dijadwalkan, chip Ganda & Marketing; pengiriman Terbit ditandai terkunci.
- [ ] **Step 1:** Kueri + tes murni bila ada transformasi (mis. pengurutan) dipisah ke fungsi murni.
- [ ] **Step 2:** Tampilan + toggle. tsc + eslint + suite. Commit `feat(pemesanan): tampilan papan per kendaraan`.

### Task 6: Papan per kendaraan — edit langsung

**Files:**
- Modify: `src/components/dashboard/pemesanan-papan-kendaraan.tsx`, `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`, `src/lib/queries/papan-kendaraan.ts`

**Interfaces:**
- Consumes: Task 1 (`muat`, `pilihanSaatPenuh`), Task 5 (`getPapanKendaraan`, tipe), `addSalesOrdersToJadwal`, `removeSalesOrderFromJadwal`, `updateJadwalUrutan`, `createJadwalDraft`, `updateSalesOrderDetailQty`.
- Produces (aksi server, `requireModuleAccess("pemesanan")` atau kunci modul yang dipakai halaman ini):
  - `pindahkanPesananAction(input: { salesOrderId: string; tujuan: { jadwalId: number } | { armadaId: number; jam: string /*ISO*/ } | "belum" }): Promise<ActionResult<{ hasil: "dipindah" } | { hasil: "penuh"; pilihan: { kendaraanSama: PengirimanRingkas[]; jamSama: PengirimanRingkas[] } }>>` — tujuan harus Draf (Terbit → AppError); asal Draf atau Belum Dijadwalkan; cek kapasitas server dengan `muat` → bila tidak muat kembalikan `penuh` + pilihan tanpa mengubah apa pun; bila muat: keluarkan dari asal lalu masukkan ke tujuan (`addSalesOrdersToJadwal` / `createJadwalDraft`), satu transaksi bila fungsi yang ada mengizinkan (kalau tidak, urutan masuk-dulu-lalu-keluar yang aman dan laporkan).
  - `ubahQtyPesananAction(input: { salesOrderId: string; variant: KantongVariant; qty: number })` — hanya SO Belum Dijadwalkan / di pengiriman Draf; cek kapasitas pengiriman → `penuh` + pilihan seperti di atas.
  - `aturUrutanDropAction(jadwalId: number, urutanJadwalDetailIds: number[])` → `updateJadwalUrutan` (Draf saja).
  - `buatPengirimanBaruAction(armadaId: number, jam: string)` → draf kosong tidak diizinkan oleh `createJadwalDraft`? — bila tidak bisa kosong, "+ Pengiriman baru" hanya membuka target jam untuk seretan berikutnya (draf dibuat saat pesanan pertama dimasukkan). Putuskan dari kode dan laporkan.
- [ ] **Step 1:** Aksi server + validasi (Terbit ditolak di server).
- [ ] **Step 2:** Seret-lepas @dnd-kit: antar pengiriman, dari/ke Belum Dijadwalkan, urutan di dalam pengiriman; qty dapat diketik di kartu (simpan saat blur/Enter); dialog kapasitas penuh menampilkan `kendaraanSama`, `jamSama`, dan "Kirim di pengiriman berikutnya" (pilih jam → tujuan `{armadaId, jam}`); kartu kembali ke posisi asal bila ditolak; muat ulang data setelah tiap aksi.
- [ ] **Step 3:** tsc + eslint + suite. Commit `feat(pemesanan): edit langsung di papan per kendaraan`.
