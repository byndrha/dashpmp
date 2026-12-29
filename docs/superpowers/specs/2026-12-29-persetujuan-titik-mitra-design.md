# Persetujuan Perubahan Titik Mitra

## Intent

Setiap perubahan koordinat lokasi mitra — dari sumber apa pun (kunjungan
marketing, pin marketing, drop driver, Validasi Rute, form mitra, dsb.) —
tidak lagi langsung berlaku. Perubahan masuk sebagai **pengajuan** yang
harus **disetujui** oleh peran berwenang sebelum koordinat berubah di
sistem. Peran berwenang juga dapat **menolak** pengajuan atau
**mengembalikan** (revert) perubahan yang sudah disetujui.

### Mengapa

Marketing (dan sumber lain) kadang memindahkan pin ke lokasi yang salah.
Tanpa gate, koordinat langsung berubah dan bisa menyesatkan rute
pengiriman. Dengan persetujuan, ada satu titik kontrol sebelum titik resmi
berubah.

## Goals

1. Semua perubahan titik mitra melewati alur persetujuan.
2. UI persetujuan di halaman Mitra dashboard (bukan di aplikasi marketing).
3. Pengaju mendapat umpan balik (disetujui / ditolak) di riwayat.
4. Perubahan yang sudah disetujui bisa dikembalikan ke titik sebelumnya.

## Non-goals

- Notifikasi real-time (push/email) ke approver — iterasi berikutnya.
- Persetujuan bertingkat (satu approver cukup).
- Approval untuk penghapusan mitra atau perubahan data non-koordinat.

## Anti-goals

- Memblokir flow kunjungan marketing — marketing tetap bisa mengonfirmasi
  kunjungan walau titik belum disetujui (kunjungan berjalan seperti biasa,
  hanya titik yang tertunda).
- Mengubah tabel `DashboardMitraTitikLog` — log riwayat tetap ditulis
  SETELAH pengajuan disetujui, bukan saat diajukan.

## Pendekatan

### Tabel baru: `DashboardMitraTitikPengajuan`

| Kolom                | Tipe              | Keterangan                            |
| -------------------- | ----------------- | ------------------------------------- |
| PengajuanID          | INT IDENTITY PK   |                                       |
| BusinessPartnerID    | VARCHAR(16) NN    | FK ke BusinessPartner                 |
| LokasiPengirimanID   | INT NULL          | NULL = pin utama                      |
| LatLama              | DECIMAL(10,7)     | Koordinat sebelumnya (NULL jika baru) |
| LngLama              | DECIMAL(10,7)     |                                       |
| LatBaru              | DECIMAL(10,7) NN  | Koordinat yang diajukan               |
| LngBaru              | DECIMAL(10,7) NN  |                                       |
| Sumber               | VARCHAR(20) NN    | SumberTitik                           |
| AkurasiM             | INT NULL          |                                       |
| JadwalDetailID       | INT NULL          | Ref ke jadwal (drop driver/VR)        |
| VisitLogRef          | INT NULL          | Ref ke kunjungan                      |
| OlehAkunID           | VARCHAR(16) NN    | Siapa yang mengajukan                 |
| Status               | VARCHAR(10) NN    | MENUNGGU / DISETUJUI / DITOLAK        |
| DiputuskanOleh       | VARCHAR(16) NULL  | Akun yang menyetujui/menolak          |
| DiputuskanPada       | DATETIME NULL     |                                       |
| Catatan              | NVARCHAR(500) NULL| Alasan tolak (opsional)               |
| DibuatPada           | DATETIME NN DEFAULT GETDATE() |                             |

Index: `(BusinessPartnerID, Status)` untuk query pending per mitra,
`(Status, DibuatPada)` untuk daftar global pending.

### Alur

```
Sumber apa pun → INSERT DashboardMitraTitikPengajuan (Status = MENUNGGU)
                     ↓
         (koordinat belum berubah di sistem)
                     ↓
     Approver buka halaman Mitra → lihat badge "N pengajuan"
                     ↓
            ┌── Setujui ──→ ubahTitikMitra() + log → Status = DISETUJUI
            ├── Tolak ────→ Status = DITOLAK (catatan opsional)
            └── Kembalikan (hanya yang sudah DISETUJUI)
                          → buat pengajuan baru: baru↔lama dibalik,
                            sumber = "REVERT", auto-approved
```

### Peran yang berhak menyetujui

Sama dengan `WILAYAH_MANAGER_ROLE_IDS` + `canAccessAllPT` (Supervisor,
Accounting, Manager, Super Admin) — peran yang sudah bisa mengubah Pemilik
mitra.

### Dampak pada flow yang ada

1. **`ubahTitikMitra` / `setMitraLocation`** — tidak diubah. Fungsi ini
   tetap menulis langsung. Yang berubah adalah **pemanggil**: alih-alih
   memanggil `ubahTitikMitra`, mereka memanggil `ajukanPerubahanTitik`
   yang INSERT ke tabel pengajuan.

2. **Kunjungan marketing** (`perbaruiTitikKunjunganAction`,
   `setMitraLocationAction`) — INSERT pengajuan, TIDAK langsung ubah titik.
   Marketing melihat pesan "Perubahan titik diajukan, menunggu persetujuan".
   Kunjungan tetap bisa dikonfirmasi (jarak dihitung ke titik resmi saat ini).

3. **Drop driver** (`simpanTitikDropAction` di driver-app/actions.ts) —
   INSERT pengajuan. Driver tidak tahu tentang approval (silent).

4. **Validasi Rute** (`ubahTitikDariValidasiRuteAction`,
   `ubahTitikMitraLainDariValidasiRute`) — INSERT pengajuan. Operator
   melihat pesan "Menunggu persetujuan".

5. **Form Mitra** (dashboard `setMitraLocationAction` di mitra/actions.ts) —
   INSERT pengajuan. Jika pengaju adalah approver sendiri, pengajuan tetap
   MENUNGGU (konsisten, bukan auto-approve) — mereka bisa langsung setujui
   dari UI yang sama.

6. **DashboardMitraTitikLog** — log tetap ditulis, tapi hanya saat
   pengajuan DISETUJUI (di dalam `setujuiPengajuanTitik`), bukan saat
   diajukan. Kolom `VisitLogRef` / `JadwalDetailID` di-copy dari pengajuan.

### Kunjungan: titik pengajuan belum berlaku, marketing di luar radius

Skenario: marketing mengajukan perubahan titik karena di luar radius,
tapi pengajuan belum disetujui. Kunjungan berikutnya, marketing masih di
luar radius dari titik resmi.

**Solusi:** saat mengonfirmasi kunjungan, jika sudah ada pengajuan
MENUNGGU untuk mitra ini dari marketing yang sama, confirmKunjungan tetap
lolos (anggap titik sedang dalam proses pembetulan). Tidak perlu ajukan
ulang.

### UI di halaman Mitra (dashboard)

**Lokasi:** panel baru "Perubahan Titik" di halaman detail mitra
(`/mkesindo/mitra` → klik baris → panel detail sudah ada), atau sebagai
tab/bagian di komponen `MitraList`.

**Daftar pengajuan per mitra:**
- Baris: tanggal, sumber, pengaju, koordinat lama → baru, jarak, status
- Status MENUNGGU: tombol **Setujui** (hijau) + **Tolak** (merah)
- Status DISETUJUI: tombol **Kembalikan** (oranye) — buat pengajuan revert
- Status DITOLAK: hanya tampil (read-only)
- Peta kecil: titik lama (merah) + titik baru (biru) untuk membantu
  keputusan

**Badge di daftar mitra:**
- Kolom/badge di tabel daftar mitra menunjukkan jumlah pengajuan MENUNGGU
- Filter "Ada pengajuan" untuk mempermudah approver

**Daftar global (opsional, iterasi berikutnya):**
- Halaman khusus semua pengajuan MENUNGGU lintas mitra, untuk approver
  yang ingin review batch.

## Constraints

- Tabel baru hanya di `DashboardMitraTitikPengajuan` (1 tabel).
- Tidak mengubah signature `ubahTitikMitra` / `setMitraLocation`.
- `DashboardMitraTitikLog` tetap ditulis — hanya timing berubah (saat
  approve, bukan saat ajukan).
- Tidak ada auto-approve untuk peran apa pun (konsistensi).
- Harus berjalan per tenant (MKEsindo + Demo minimal).
