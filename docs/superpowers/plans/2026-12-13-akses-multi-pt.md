# Akses Multi-PT (Pindah PT) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satu akun bisa diberi akses ke PT lain (dengan peran per PT) dan berpindah PT aktif tanpa login ulang.

**Architecture:** Tabel Postgres baru `akun_perusahaan` menyimpan akses tambahan. Sesi JWT tetap memegang satu PT; server action `gantiPtAction` memanggil `unstable_update`, dan jwt callback (trigger "update") memverifikasi ulang keanggotaan ke DB lalu menukar field sesi. UI: bagian "Akses PT lain" di form akun, tanda "akses tambahan" di daftar, tombol Ganti PT di KakiSidebar/UserMenu, pilihan PT di halaman login.

**Tech Stack:** Next.js 16 (build khusus), next-auth 5 beta.31 (`unstable_update`), pg, React 19, Base UI, node:test via tsx.

**Spec:** docs/superpowers/specs/2026-12-13-akses-multi-pt-design.md

## Global Constraints
- Komentar dan teks UI dalam Bahasa Indonesia; commit dalam Bahasa Indonesia, tanpa Co-Authored-By; stage file eksplisit, jangan pernah `docs/data-fixes/monitor/snapshot.json` atau `docs/ekspor/`.
- Jangan ubah: src/app/mkesindo/**, route-validation-dialog.tsx, route-map.tsx, kesimpulan-pengiriman.tsx, penjualan-pengiriman.tsx, catatan-jadwal.tsx, log-pergerakan.tsx, pengiriman-board.tsx, queries/pengiriman-jadwal.ts, queries/kesimpulan-pengiriman.ts.
- Postgres & ERP = PRODUKSI. Skrip DDL hanya CREATE TABLE IF NOT EXISTS; dijalankan oleh controller setelah izin user, bukan oleh implementer.
- Tailwind: jangan ada komentar `//` di antara atribut JSX.
- Verifikasi: `npx tsc --noEmit` (abaikan baris `.next/`), `npx eslint <file>`, `node --import tsx --test src/lib/__tests__/*.test.ts src/lib/pengiriman-es-balok/*.test.ts`.

## Review Focus
- Klien mengirim perusahaanId yang tidak diberikan → perpindahan ditolak di jwt callback, sesi tidak berubah.
- Akses tambahan dicabut admin saat orang itu sedang aktif di PT tersebut → tombol tidak lagi menawarkan PT itu; sesi yang sudah aktif tetap sampai pindah/logout (diterima, sama seperti perubahan peran hari ini).
- PT utama akun diganti ke PT yang sudah ada di akses tambahan → baris tambahan dihapus, tidak ada duplikat di daftar.
- Peran dihapus → akses tambahan yang memakainya ikut hilang (CASCADE), hitungan akun peran menyertakannya sebelum dihapus.
- Akun 1 PT saja → tidak ada tombol Ganti PT, login langsung masuk seperti biasa.

---

### Task 1: Validasi murni + skrip tabel

**Files:**
- Create: `src/lib/akses-pt.ts`, `src/lib/__tests__/akses-pt.test.ts`, `scripts/buat-tabel-akun-perusahaan.ts`

**Interfaces:**
- Produces:
  - `export interface AksesPtInput { perusahaanId: number; peranId: number }`
  - `export interface PeranRingkas { id: number; perusahaanId: number; isDriver: boolean }`
  - `export function validasiAksesPt(utamaPerusahaanId: number | null, daftar: AksesPtInput[], peranList: PeranRingkas[], ptSatuHolding: Set<number>): string | null` — mengembalikan pesan galat pertama atau null.

- [ ] **Step 1: Tes** — kasus: akun Direktur (utama null) + daftar tak kosong → galat; PT = PT utama → galat; PT duplikat → galat; peran bukan milik PT itu → galat; peran driver → galat; PT di luar `ptSatuHolding` → galat; daftar kosong → null; daftar valid 2 PT → null.
- [ ] **Step 2:** Jalankan, harus gagal.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Jalankan, harus lulus.
- [ ] **Step 5:** Skrip DDL (pola skrip lain di `scripts/`, pakai `getPgPool`):
```sql
CREATE TABLE IF NOT EXISTS akun_perusahaan (
  akun_id integer NOT NULL REFERENCES akun(id) ON DELETE CASCADE,
  perusahaan_id integer NOT NULL REFERENCES perusahaan(id) ON DELETE CASCADE,
  peran_id integer NOT NULL REFERENCES peran(id) ON DELETE CASCADE,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (akun_id, perusahaan_id)
);
```
- [ ] **Step 6: Commit**

### Task 2: Data + form admin

**Files:**
- Modify: `src/lib/queries/akun.ts`, `src/app/grup/akun/actions.ts`, `src/components/dashboard/akun-list.tsx`, `src/app/grup/akun/page.tsx` (bila perlu props)

**Interfaces:**
- Consumes: `validasiAksesPt` (Task 1).
- Produces (akun.ts):
  - `AkunRow.aksesTambahan: { perusahaanId: number; perusahaanNama: string; perusahaanKode: string; peranId: number; peranNama: string }[]` (diisi di `listAkun` lewat satu query tambahan, digabung di aplikasi).
  - `export async function setAksesPt(akunId: number, daftar: AksesPtInput[]): Promise<void>` — transaksi DELETE semua milik akun lalu INSERT.
  - `updateAkun` juga `DELETE FROM akun_perusahaan WHERE akun_id=$id AND perusahaan_id=$perusahaanBaru`; bila perusahaan baru null (Direktur), hapus semua.
  - `listAllPeran` `akun_count` menambah `(SELECT count(*) FROM akun_perusahaan ap WHERE ap.peran_id = r.id)`.
  - `export async function holdingPerusahaanIds(akunId: number): Promise<Set<number>>` — id PT satu holding dengan akun (holding akun = COALESCE(holding akun, holding PT utama, 'pmp')).
- Produces (actions.ts): `setAkunAksesPtAction(akunId: number, daftar: AksesPtInput[]): Promise<ActionResult<void>>` — guard sama dengan action akun lain, validasi via `validasiAksesPt`, revalidatePath sama.

- [ ] **Step 1:** Query + action.
- [ ] **Step 2:** EditDialog: bagian "Akses PT lain" (disembunyikan bila PT utama Direktur): baris [Select PT (kecuali PT utama & yang sudah dipilih)] [Select Peran milik PT itu, tanpa peran driver] [tombol hapus], tombol "+ Tambah akses PT". Disimpan bersama tombol Simpan lewat `Promise.all` di `handleUpdate` (pola yang sudah ada). Mengganti PT utama membuang baris tambahan yang PT-nya sama.
- [ ] **Step 3:** `kelompokkanAkun`: akun juga dimasukkan ke kelompok PT/peran tambahan dengan penanda; baris itu menampilkan badge kecil "akses tambahan" (outline) di samping nama. Baris utama menampilkan teks kecil "+ N PT lain" bila punya akses tambahan. Hitungan "N akun" per PT menghitung keduanya; hitungan toolbar "x dari y akun" tetap per akun unik. Kunci React baris tambahan `${a.id}-${perusahaanId}`.
- [ ] **Step 4:** tsc + eslint bersih.
- [ ] **Step 5: Commit**

### Task 3: Pindah PT di sesi

**Files:**
- Modify: `src/lib/queries/akun.ts`, `src/lib/auth.ts`, `src/components/dashboard/sidebar-kaki.tsx`, `src/components/dashboard/user-menu.tsx`, `src/app/login/page.tsx`
- Create: `src/lib/ganti-pt-actions.ts` ("use server"), `src/components/dashboard/ganti-pt.tsx`

**Interfaces:**
- Produces (akun.ts):
  - `export interface AksesPtSesi { perusahaanId: number; perusahaanKode: string; perusahaanNama: string; peranId: number; utama: boolean }`
  - `export async function listAksesPtAkun(akunId: number): Promise<AksesPtSesi[]>` — PT utama (bila ada & akun aktif) + baris akun_perusahaan, utama dulu lalu nama.
  - `export async function findSesiPt(akunId: number, perusahaanId: number): Promise<{ perusahaanKode: string; peranId: number; isSuperAdmin; isSatpam; isDriver; isProduksi; isOperasional; bolehGenerateKodeAmbilAlih: boolean } | null>` — null bila akun tidak aktif atau PT tak termasuk aksesnya (utama atau tambahan).
- Produces (ganti-pt-actions.ts):
  - `daftarAksesPtSayaAction(): Promise<{ aktifId: number | null; daftar: AksesPtSesi[] }>` (dari `auth()`; daftar kosong bila tak login).
  - `gantiPtAction(perusahaanId: number): Promise<ActionResult<void>>` — cek `findSesiPt`, lalu `unstable_update({ user: { gantiPerusahaanId: perusahaanId } } as never)`.
- auth.ts: `NextAuth(...)` juga mengekspor `unstable_update`. Di `jwt({ token, user, trigger, session })`, cabang `trigger === "update"` dengan `session?.user?.gantiPerusahaanId` angka: `findSesiPt(Number(token.id), id)`; bila valid timpa `accountScope, perusahaanId, roleId, isSuperAdmin, isSatpam, isDriver, isProduksi, isOperasional, bolehGenerateKodeAmbilAlih, permissions` (permissions dihitung sama seperti authorize); bila tidak valid, token tidak diubah. Lanjutkan ke cek holding/revocation yang ada. Update lain (mis. kode-ambil-alih `update()`) tidak terpengaruh.
- ganti-pt.tsx: `GantiPt({ varian: "sidebar" | "menu" })` memanggil `daftarAksesPtSayaAction` saat mount; render null bila daftar ≤ 1. Sidebar: tombol berisi nama PT aktif + ikon ArrowLeftRight membuka DropdownMenu daftar PT (centang di yang aktif, tanda "utama"). Menu: `DropdownMenuItem` per PT di UserMenu. Memilih → `gantiPtAction` → `window.location.assign("/")` (muat penuh agar semua layout server membaca sesi baru; middleware mengarahkan ke rumah PT).
- Login page: setelah `signIn` sukses, panggil `daftarAksesPtSayaAction`; bila >1, tampilkan pilihan PT (kartu/tombol per PT) menggantikan form; pilih → `gantiPtAction` (lewati bila PT utama) → lanjut ke `callbackUrl` seperti biasa. Bila ≤1, alur lama.

- [ ] **Step 1:** Query + action + auth.ts.
- [ ] **Step 2:** Komponen + pasang di KakiSidebar (di atas baris akun) dan UserMenu.
- [ ] **Step 3:** Login page.
- [ ] **Step 4:** tsc + eslint + test bersih.
- [ ] **Step 5: Commit**

### Task 4: Verifikasi (controller)
- Jalankan skrip DDL (setelah izin), beri satu akun uji akses tambahan lewat UI hanya bila user mengizinkan; cek daftar /grup/akun, sidebar, dan perpindahan di browser dengan sesi user sendiri.
