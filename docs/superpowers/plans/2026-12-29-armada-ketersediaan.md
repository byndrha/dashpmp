# Ketersediaan Armada Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sorting dropdown armada berdasarkan ketersediaan (tersedia duluan) + panel ringkasan armada di halaman Pemesanan.

**Architecture:** Sorting dilakukan client-side di komponen `ArmadaPilihan` menggunakan fungsi murni yang mengelompokkan armada ke 4 grup prioritas. Panel ringkasan armada adalah komponen kolaps baru di halaman Pemesanan, memanggil action server yang sudah ada dengan `candidateQty=0`.

**Tech Stack:** React (client components), TypeScript, node:test + node:assert/strict

**Spec:** `docs/superpowers/specs/2026-12-29-armada-ketersediaan-design.md`

## Global Constraints

- Commit messages dalam Bahasa Indonesia.
- Tidak menambah tabel DB baru.
- `armada-pilihan.tsx` dipakai di `pemesanan-form-dialog.tsx` (Buat) dan `ubah-pemesanan-dialog.tsx` (Ubah) — keduanya harus ikut ter-sort.
- Panel ringkasan hanya di halaman Pemesanan Es Kristal (MKEsindo).
- Tidak mengubah query `getArmadaKetersediaan` yang sudah ada.
- Kapasitas tetap warn-only (bukan hard-block).
- Proyek ini menggunakan Next.js versi khusus — baca panduan di `node_modules/next/dist/docs/` sebelum menulis kode.

## Review Focus

1. **Armada tanpa data ketersediaan** (ketersediaan Map kosong, misalnya saat memuat): sorting harus tetap stabil — armada tampil urut nama, tidak hilang atau acak. → tes di Task 1: `sortArmadaByKetersediaan` dengan Map kosong.
2. **ArmadaPilihan dengan `tanpaWaktu=true`** (Ubah Pemesanan tanpa jam): sorting tidak boleh crash — `InfoKapasitas.sisa` null, grup "penuh" tidak berlaku. → tes di Task 1: sorting dengan `tanpaWaktu=true`.
3. **Semua armada Rusak/Perbaikan**: panel ringkasan dan dropdown tetap menampilkan semuanya (redup), bukan daftar kosong. → tes di Task 1: semua armada non-Baik.
4. **Panel ringkasan di-refresh saat tanggal Papan berubah**: panel harus ikut tanggal yang dipilih, bukan hardcode hari ini. → Task 3 memastikan `tanggal` prop dari page diteruskan ke panel.
5. **armadaList kosong**: sorting mengembalikan array kosong, panel menampilkan pesan "Belum ada armada". → tes di Task 1 dan pengecekan di Task 3.

---

### Task 1: Fungsi Sorting Armada

**Files:**
- Create: `src/lib/armada-sort.ts`
- Test: `src/lib/__tests__/armada-sort.test.ts`

**Interfaces:**
- Consumes: `ArmadaRow` dari `@/lib/queries/armada`, `ArmadaKetersediaan` dan `ArmadaOperationalStatus` dari `@/lib/queries/pengiriman-jadwal`, `infoKapasitas` dari `@/components/dashboard/armada-pilihan`
- Produces:
  - `GrupArmada` — `"tersedia" | "penuh" | "dipakai" | "nonaktif"`
  - `grupArmada(armada: ArmadaRow, k: ArmadaKetersediaan | undefined, candidateQty: number): GrupArmada`
  - `sortArmadaByKetersediaan(armadaList: ArmadaRow[], ketersediaan: Map<number, ArmadaKetersediaan>, candidateQty: number): Array<{ armada: ArmadaRow; grup: GrupArmada }>`

- [ ] **Step 1: Write failing tests in `src/lib/__tests__/armada-sort.test.ts`**

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sortArmadaByKetersediaan, grupArmada } from "../armada-sort";

// Stub minimal ArmadaRow — hanya field yang dipakai sorting
const armada = (id: number, nama: string, status = "Baik" as const, kapasitas: number | null = 100) => ({
  ArmadaID: id, Nama: nama, Status: status, KapasitasMaks: kapasitas,
  PlatNomor: `AB ${id} CD`, FotoPath: null,
}) as any;

// Stub ArmadaKetersediaan
const ket = (armadaId: number, kind: string, terisi = 0) => [armadaId, {
  armadaId, operasional: { kind } as any,
  batch: terisi > 0 ? { jadwalId: 1, status: "Draft", jamJadwal: new Date().toISOString(), terisi } : null,
}] as const;

describe("grupArmada", () => {
  it("diam → tersedia", ...);
  it("tiba → tersedia", ...);
  it("dalam_pengiriman → dipakai", ...);
  it("proses_muat → dipakai", ...);
  it("Status Rusak → nonaktif", ...);
  it("tersedia tapi melebihi kapasitas → penuh", ...);
  it("tanpa ketersediaan (undefined) → tersedia (fallback)", ...);
});

describe("sortArmadaByKetersediaan", () => {
  it("urutkan tersedia > penuh > dipakai > nonaktif", ...);
  it("dalam grup tersedia, sisa terbesar duluan", ...);
  it("dalam grup yang sama, urutkan nama abjad", ...);
  it("Map kosong → semua jadi tersedia, urut nama", ...);
  it("array kosong → array kosong", ...);
  it("semua nonaktif → tetap tampil semua", ...);
});
```

Assertions: `grupArmada` mengembalikan string enum sesuai aturan spec. `sortArmadaByKetersediaan` mengembalikan array `{armada, grup}` dalam urutan yang benar.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --no-install tsx --test src/lib/__tests__/armada-sort.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `grupArmada` dan `sortArmadaByKetersediaan` di `src/lib/armada-sort.ts`**

`grupArmada`: cek `armada.Status !== "Baik"` → `"nonaktif"`. Lalu cek `operasional.kind`: `"diam" | "tiba"` → cek kapasitas via `infoKapasitas` → `melebihi ? "penuh" : "tersedia"`. Sisanya → `"dipakai"`. Tanpa ketersediaan → `"tersedia"`.

`sortArmadaByKetersediaan`: map armadaList ke `{armada, grup}`, sort dengan prioritas `{tersedia:0, penuh:1, dipakai:2, nonaktif:3}`, tiebreak: grup tersedia → sisa descending lalu nama; lainnya → nama ascending.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --no-install tsx --test src/lib/__tests__/armada-sort.test.ts`
Expected: PASS semua

- [ ] **Step 5: Commit**

```bash
git add src/lib/armada-sort.ts src/lib/__tests__/armada-sort.test.ts
git commit -m "feat(armada): fungsi sorting armada berdasarkan ketersediaan"
```

---

### Task 2: Integrasi Sorting ke Dropdown ArmadaPilihan

**Files:**
- Modify: `src/components/dashboard/armada-pilihan.tsx`

**Interfaces:**
- Consumes: `sortArmadaByKetersediaan`, `GrupArmada` dari `src/lib/armada-sort.ts`; `infoKapasitas` sudah ada di file ini
- Produces: komponen `ArmadaPilihan` yang sudah ter-sort — API props tidak berubah, konsumen (`pemesanan-form-dialog.tsx`, `ubah-pemesanan-dialog.tsx`) otomatis ikut

- [ ] **Step 1: Tambahkan label pemisah grup**

Buat komponen lokal `LabelGrup` di `armada-pilihan.tsx`:

```tsx
const LABEL_GRUP: Record<GrupArmada, string> = {
  tersedia: "Tersedia",
  penuh: "Kapasitas penuh",
  dipakai: "Sedang dipakai",
  nonaktif: "Tidak beroperasi",
};
```

Render sebagai `<div>` teks kecil abu-abu (bukan `SelectItem`) di atas item pertama tiap grup di `SelectContent`.

- [ ] **Step 2: Terapkan sorting di render**

Di dalam `ArmadaPilihan`, setelah data `ketersediaan` tersedia: panggil `sortArmadaByKetersediaan(armadaList, ketersediaan, candidateQty)`. Saat `memuat` dan Map kosong, tampilkan urutan asli (fallback: sort tanpa ketersediaan tetap urut nama, via Map kosong di fungsi sort). Ganti `.map((a) =>` di `SelectContent` dengan iterasi hasil sorted, sisipkan `LabelGrup` saat grup berubah.

- [ ] **Step 3: Verifikasi manual**

Run dev server, buka halaman Pemesanan, klik Buat Pesanan → dropdown armada harus menampilkan label grup dan armada tersedia di atas.

- [ ] **Step 4: Commit**

```bash
git add src/components/dashboard/armada-pilihan.tsx
git commit -m "feat(armada): sorting dropdown armada berdasarkan ketersediaan"
```

---

### Task 3: Panel Ringkasan Armada + Integrasi Halaman

**Files:**
- Create: `src/components/dashboard/armada-ringkasan-panel.tsx`
- Modify: `src/app/mkesindo/(dashboard)/pemesanan/actions.ts`
- Modify: `src/app/mkesindo/(dashboard)/pemesanan/page.tsx`

**Interfaces:**
- Consumes: `sortArmadaByKetersediaan`, `GrupArmada` dari `src/lib/armada-sort.ts`; `getArmadaKetersediaan` dari `@/lib/queries/pengiriman-jadwal`; `getArmadaList` dari `@/lib/queries/armada`; `ArmadaPilihan` exports: `infoKapasitas`, `InfoKapasitas`
- Produces:
  - Action: `getRingkasanArmadaAction(tanggal: string): Promise<Array<{ armada: ArmadaRow; ketersediaan: ArmadaKetersediaan }>>` di `pemesanan/actions.ts`
  - Komponen: `<ArmadaRingkasanPanel tanggal={string} />` — client component, kolaps

- [ ] **Step 1: Tambah server action `getRingkasanArmadaAction` di `pemesanan/actions.ts`**

```ts
export async function getRingkasanArmadaAction(tanggal: string) {
  // "use server" sudah di atas file
  const armadaList = await getArmadaList();
  const ids = armadaList.map((a) => a.ArmadaID);
  const start = naiveWibTransDateToUtcInstant(tanggal, "07:00");
  const kets = await getArmadaKetersediaan(ids, start, 0);
  return armadaList.map((a) => ({
    armada: a,
    ketersediaan: kets.find((k) => k.armadaId === a.ArmadaID) ?? { armadaId: a.ArmadaID, operasional: null, batch: null },
  }));
}
```

Gunakan `naiveWibTransDateToUtcInstant` dari `@/lib/business-date` (sudah diimpor di file ini) dengan jam `"07:00"` (pagi, hanya untuk mendapat batch hari itu — `candidateQty=0`).

- [ ] **Step 2: Buat `armada-ringkasan-panel.tsx`**

Client component (`"use client"`) dengan state kolaps (`Collapsible` dari radix atau div+button sederhana). Judul: **"Ketersediaan Armada"** dengan ikon `Truck`. Konten:

- Panggil `getRingkasanArmadaAction(tanggal)` via `useEffect` saat panel dibuka (dan saat `tanggal` berubah).
- Auto-refresh setiap 60 detik selama panel terbuka (`setInterval`).
- Render grid kartu (CSS grid, 2–3 kolom via `grid-cols-2 lg:grid-cols-3`), setiap kartu:
  - Foto kecil (40×40) atau ikon Truck — reuse pola `Foto` dari `armada-pilihan.tsx` (bisa dipindah ke file bersama atau diduplikasi lokal — duplikasi lokal lebih YAGNI).
  - Nama + plat (chip hitam, pola `Plat` dari `armada-pilihan.tsx`).
  - Chip status operasional (warna sesuai `labelOperasional` — duplikasi lokal fungsi ini).
  - Bar kapasitas: `terisi/maks`, bar horizontal, warna `bg-primary` (< 70%), `bg-warning` (70–90%), `bg-destructive` (> 90%).
- Kartu diurutkan via `sortArmadaByKetersediaan(armadaList, map, 0)`.
- Armada `Status !== "Baik"` ditampilkan `opacity-50`.
- Array kosong → teks "Belum ada armada".

Props: `tanggal: string`.

- [ ] **Step 3: Integrasikan ke `page.tsx`**

Import `ArmadaRingkasanPanel`. Letakkan setelah `BonusAturanPanel`, sebelum konten Papan/Daftar/Kendaraan. Teruskan `tanggal` dari state halaman (tanggal operasional yang sudah dipakai di tampilan papan).

- [ ] **Step 4: Verifikasi manual**

Run dev server, buka halaman Pemesanan → panel "Ketersediaan Armada" muncul di atas, bisa buka/tutup, kartu armada tampil dengan warna dan urutan yang benar.

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard/armada-ringkasan-panel.tsx src/app/mkesindo/\(dashboard\)/pemesanan/actions.ts src/app/mkesindo/\(dashboard\)/pemesanan/page.tsx
git commit -m "feat(armada): panel ringkasan ketersediaan armada di halaman Pemesanan"
```
