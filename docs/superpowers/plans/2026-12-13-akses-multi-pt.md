# Akses Multi-PT (Pindah PT / Peran) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satu akun bisa memegang peran tambahan (PT + Peran) dan berpindah pasangan aktif tanpa login ulang.

**Architecture:** Tabel Postgres baru `akun_peran_tambahan`. Sesi JWT tetap memegang satu pasangan; `gantiPeranAction` memanggil `unstable_update`, jwt callback (trigger "update") memverifikasi ulang ke DB lalu menukar field sesi. Query daftar-orang-per-peran diperluas dengan EXISTS ke tabel baru.

**Tech Stack:** Next.js 16 (build khusus), next-auth 5 beta.31 (`unstable_update`), pg, React 19, Base UI, node:test via tsx.

**Spec:** docs/superpowers/specs/2026-12-13-akses-multi-pt-design.md

## Global Constraints
- Komentar dan teks UI Bahasa Indonesia; commit Bahasa Indonesia tanpa Co-Authored-By; stage file eksplisit, jangan pernah `docs/data-fixes/monitor/snapshot.json` atau `docs/ekspor/`.
- Jangan ubah: src/app/mkesindo/**, route-validation-dialog.tsx, route-map.tsx, kesimpulan-pengiriman.tsx, penjualan-pengiriman.tsx, catatan-jadwal.tsx, log-pergerakan.tsx, pengiriman-board.tsx, queries/pengiriman-jadwal.ts, queries/kesimpulan-pengiriman.ts.
- Postgres & ERP = PRODUKSI. Skrip DDL hanya CREATE TABLE IF NOT EXISTS; dijalankan controller setelah izin user.
- Tailwind: jangan ada komentar `//` di antara atribut JSX.
- Verifikasi: `npx tsc --noEmit` (abaikan baris `.next/`), `npx eslint <file>`, `node --import tsx --test src/lib/__tests__/*.test.ts src/lib/pengiriman-es-balok/*.test.ts`.
- Kode harus tetap jalan bila tabel belum ada? TIDAK — tabel dibuat sebelum deploy; tapi `listAkun`/`listAksesSaya` tidak boleh menjatuhkan login: query tambahan di jalur login (`daftarPeranSaya`) dibungkus try/catch → anggap tanpa tambahan.

## Review Focus
- Klien mengirim peranId yang tidak diberikan → perpindahan ditolak di jwt callback, sesi tidak berubah.
- Karyawan A Staff+Supir di PT yang sama → dua pasangan terpisah di pemilih; sebagai Supir, salesmanId sesi = salesman tambahan.
- Peran utama diganti ke peran yang ada di tambahan → baris tambahan dihapus, tidak muncul ganda.
- Daftar Marketing/Driver menyertakan pemegang tambahan tepat satu kali (tanpa duplikat).
- Akun satu pasangan → tidak ada pemilih, login seperti biasa.

---

### Task 1: Validasi murni + skrip tabel

**Files:** Create `src/lib/peran-tambahan.ts`, `src/lib/__tests__/peran-tambahan.test.ts`, `scripts/buat-tabel-akun-peran-tambahan.ts`

**Interfaces (Produces):**
- `export interface PeranTambahanInput { perusahaanId: number; peranId: number; salesmanId: string | null }`
- `export interface PeranRingkas { id: number; perusahaanId: number; isDriver: boolean; isSuperAdmin: boolean }`
- `export function validasiPeranTambahan(utama: { perusahaanId: number | null; peranId: number | null }, daftar: PeranTambahanInput[], peranList: PeranRingkas[], ptSatuHolding: Set<number>): string | null`

- [ ] Tes (gagal dulu, lalu lulus): utama tanpa PT + daftar tak kosong → galat; peranId = peran utama → galat; peranId duplikat → galat; peran bukan milik perusahaanId → galat; PT di luar ptSatuHolding → galat; peran driver tanpa salesmanId → galat; peran non-driver dengan salesmanId → galat; peran Super Administrator → galat (lihat spec, Direktur terbatas); daftar kosong → null; Staff+Supir di PT yang sama dengan PT utama (peran berbeda) → null.
- [ ] Skrip DDL (pola skrip lain di `scripts/`, `getPgPool`):
```sql
CREATE TABLE IF NOT EXISTS akun_peran_tambahan (
  akun_id integer NOT NULL REFERENCES akun(id) ON DELETE CASCADE,
  perusahaan_id integer NOT NULL REFERENCES perusahaan(id) ON DELETE CASCADE,
  peran_id integer NOT NULL REFERENCES peran(id) ON DELETE CASCADE,
  salesman_id text NULL,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (akun_id, peran_id)
);
```
- [ ] Commit.

### Task 2: Data + form admin

**Files:** Modify `src/lib/queries/akun.ts`, `src/app/grup/akun/actions.ts`, `src/components/dashboard/akun-list.tsx`, `src/app/grup/akun/page.tsx` (bila perlu props)

**Interfaces:**
- Consumes: `validasiPeranTambahan`, `PeranTambahanInput` (Task 1).
- Produces (akun.ts):
  - `AkunRow.peranTambahan: { perusahaanId: number; perusahaanNama: string; perusahaanKode: string; peranId: number; peranNama: string; salesmanId: string | null }[]` (satu query tambahan, digabung di aplikasi).
  - `setPeranTambahan(akunId: number, daftar: PeranTambahanInput[]): Promise<void>` — transaksi DELETE semua milik akun lalu INSERT.
  - `updateAkun` juga menghapus baris tambahan dengan `peran_id` = peran utama baru; bila PT utama baru null, hapus semua.
  - `listAllPeran.akun_count` + `(SELECT count(*) FROM akun_peran_tambahan t WHERE t.peran_id = r.id)`.
  - `ptSatuHolding(akunId: number | null, perusahaanUtamaId: number): Promise<Set<number>>` — id PT se-holding (holding akun = COALESCE(holding akun, holding PT utama, 'pmp')).
- Produces (actions.ts): `setAkunPeranTambahanAction(akunId: number, daftar: PeranTambahanInput[]): Promise<ActionResult<void>>` — guard sama dengan action akun lain, validasi, revalidatePath sama.

- [ ] EditDialog: bagian "Peran & PT tambahan" (sembunyi bila PT utama = Direktur): baris [PT] [Peran milik PT itu, tanpa Super Administrator, tanpa peran utama/yang sudah dipilih] [Driver bila peran driver] [hapus], tombol "+ Tambah peran". Catatan kecil: "Super Administrator tidak bisa jadi peran tambahan karena membuka semua PT." Disimpan via `Promise.all` di `handleUpdate`. Mengganti peran utama membuang baris tambahan berperan sama.
- [ ] `kelompokkanAkun`: akun juga masuk ke kelompok PT/peran tambahannya; baris itu diberi badge outline "tambahan". Baris utama menampilkan "+N peran lain" bila ada. Hitungan per PT menghitung baris; "x dari y akun" tetap akun unik. Kunci React baris tambahan `${a.id}-${peranId}`. Pencarian juga mencocokkan nama peran tambahan.
- [ ] tsc + eslint bersih. Commit.

### Task 3: Pindah PT / Peran di sesi

**Files:** Modify `src/lib/queries/akun.ts`, `src/lib/auth.ts`, `src/components/dashboard/sidebar-kaki.tsx`, `src/components/dashboard/user-menu.tsx`, `src/app/login/page.tsx`. Create `src/lib/ganti-peran-actions.ts` ("use server"), `src/components/dashboard/ganti-peran.tsx`.

**Interfaces (Produces):**
- akun.ts:
  - `interface PasanganPeran { perusahaanId: number; perusahaanKode: string; perusahaanNama: string; peranId: number; peranNama: string; utama: boolean }`
  - `listPasanganPeran(akunId: number): Promise<PasanganPeran[]>` — peran utama (bila akun aktif & ber-PT) + tambahan; utama dulu, lalu PT, lalu peran.
  - `findSesiPeran(akunId: number, peranId: number): Promise<{ perusahaanId: number; perusahaanKode: string; peranId: number; salesmanId: string | null; isSuperAdmin; isSatpam; isDriver; isProduksi; isOperasional; bolehGenerateKodeAmbilAlih: boolean } | null>` — null bila akun nonaktif atau peran bukan utama/tambahannya. salesmanId: dari akun bila peran utama, dari baris tambahan bila tambahan.
- ganti-peran-actions.ts:
  - `daftarPeranSayaAction(): Promise<{ aktifPeranId: number | null; daftar: PasanganPeran[] }>` (kosong bila tak login/tabel gagal).
  - `gantiPeranAction(peranId: number): Promise<ActionResult<void>>` — `findSesiPeran`, lalu `unstable_update({ user: { gantiPeranId: peranId } } as never)`.
- auth.ts: ekspor `unstable_update`. `jwt({ token, user, trigger, session })`: bila `trigger === "update"` dan `session?.user?.gantiPeranId` angka → `findSesiPeran(Number(token.id), id)`; valid → timpa `accountScope, perusahaanId, roleId, salesmanId, isSuperAdmin, isSatpam, isDriver, isProduksi, isOperasional, bolehGenerateKodeAmbilAlih, permissions` (permissions seperti authorize); tidak valid → token tetap. Lanjut ke cek holding/revocation yang ada. Panggilan `update()` lain tidak terpengaruh.
- ganti-peran.tsx `GantiPeran({ varian: "sidebar" | "menu" })`: ambil `daftarPeranSayaAction` saat mount; null bila ≤1. Sidebar: tombol "Nama PT · Peran" + ArrowLeftRight membuka DropdownMenu dikelompokkan per PT (centang yang aktif, label "utama"). Menu: item per pasangan di UserMenu. Pilih → `gantiPeranAction` → `window.location.assign("/")`.
- Login: setelah signIn sukses, `daftarPeranSayaAction`; >1 → tampilkan pilihan pasangan (kelompok per PT) menggantikan form; pilih → `gantiPeranAction` (lewati bila utama) → `callbackUrl`. ≤1 → alur lama.

- [ ] Implementasi, tsc + eslint + test bersih. Commit.

### Task 4: Daftar orang per peran + Driver native

**Files:** Modify `src/lib/queries/marketing-wilayah.ts`, `src/lib/queries/mitra-pengajuan.ts`, `src/lib/queries/akun-lokasi.ts`, `src/lib/queries/akun.ts` (`listPelakuFollowUp`), `src/lib/queries/driver-app-token.ts`, plus route masuk driver bila memvalidasi peran (`src/app/api/driver/v1/auth/masuk/route.ts` dan query yang dipakainya).

- [ ] Ganti filter `a.peran_id = $X` menjadi `(a.peran_id = $X OR EXISTS (SELECT 1 FROM akun_peran_tambahan t WHERE t.akun_id = a.id AND t.peran_id = $X))`; filter `p.is_driver` via join peran utama menjadi "punya peran driver utama atau tambahan" (tanpa duplikat baris). `listPelakuFollowUp`: tambahkan pemegang tambahan di PT itu dengan peran bernama di daftar, kelompok = nama peran tambahan, satu baris per akun.
- [ ] Driver token: `cariTokenAktif` dan login masuk menerima akun yang Driver-nya tambahan; pakai pasangan Driver pertama (utama dulu) untuk `salesmanId` dan `accountScope`.
- [ ] tsc + eslint + test bersih. Commit.

### Task 5: Verifikasi (controller)
- Jalankan skrip DDL (setelah izin). Cek /grup/akun, pemilih, perpindahan di browser memakai sesi user sendiri. Memberi peran tambahan ke akun nyata hanya dengan izin user.
