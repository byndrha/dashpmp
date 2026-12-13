# Akses Multi-PT (Pindah PT) — Desain

## Maksud
Satu orang (satu username) bisa bekerja di lebih dari satu PT, dengan peran yang bisa berbeda di tiap PT, tanpa membuat akun ganda. Dipilih user 2026-12-13: **pindah PT** (satu PT aktif per sesi), bukan tampilan gabungan.

## Tujuan
- Admin (/grup/akun) memberi akun "Akses PT lain": daftar (PT, Peran) di luar PT utama akun.
- Akun muncul di kartu setiap PT yang bisa ia akses; di PT tambahan diberi tanda "akses tambahan".
- Login tetap satu username/password. Bila akun punya >1 PT, setelah login muncul pilihan PT (di halaman login itu sendiri, tanpa rute baru).
- Kaki sidebar (semua dashboard) dan menu pengguna aplikasi HP punya "Ganti PT" bila akun punya >1 PT. Berpindah tidak perlu login ulang.
- Setelah berpindah: accountScope, perusahaanId, roleId, flag peran (isSuperAdmin, isSatpam, isProduksi, isOperasional, bolehGenerateKodeAmbilAlih) dan permission map mengikuti peran di PT tujuan.

## Bukan tujuan / anti-tujuan
- Bukan tampilan gabungan lintas PT.
- Halaman, guard (require-access.ts) dan middleware tidak diubah logikanya — sesi tetap memegang SATU PT.
- Tidak boleh ada jalan bagi klien memilih PT yang tidak diberikan: setiap perpindahan diverifikasi ulang ke DB di sisi server (jwt callback).
- Akun Direktur (tanpa PT) tidak mendapat akses tambahan (sudah lintas-PT).

## Batasan
- Tabel baru di Postgres `pmp_directory` (PRODUKSI): `akun_perusahaan(akun_id, perusahaan_id, peran_id)`, PK (akun_id, perusahaan_id), FK CASCADE ke akun, perusahaan, peran. Hanya CREATE TABLE baru; tidak mengubah tabel lama. Dibuat lewat skrip `scripts/buat-tabel-akun-perusahaan.ts`, dijalankan setelah izin user.
- PT tambahan harus satu holding dengan akun, bukan PT utama, dan perannya harus milik PT itu.
- Peran driver tidak boleh dipakai sebagai akses tambahan (salesman_id terikat ke ERP PT utama).
- Saat PT utama akun diganti ke PT yang ada di akses tambahan, baris tambahan itu dihapus.
- Hitungan akun per peran (halaman Peran) ikut menghitung akses tambahan.
- Jangan ubah file Es Kristal yang dilarang (src/app/mkesindo/** dll.) — tombol Ganti PT dipasang di komponen bersama (KakiSidebar, UserMenu) yang mengambil datanya sendiri lewat server action.

## Pendekatan
1. **Pindah PT, sesi satu PT (dipilih).** Keanggotaan tambahan di tabel baru; `unstable_update` NextAuth menukar field sesi setelah verifikasi DB. Semua guard yang ada tetap benar apa adanya.
2. Sesi memegang daftar PT, guard mengecek keanggotaan — ditolak: 50+ pemanggil bergantung pada accountScope tunggal, peran berbeda per PT membuat permission map ganda.
3. Akun ganda per PT dengan "tautan" — ditolak: tetap dua password/riwayat, bukan yang diminta.

## Keputusan builder (catatan saya)
- PT pilihan saat login: ditampilkan di halaman login setelah signIn sukses bila akses >1; PT utama ditandai "utama". Tanpa pilihan (klik di luar) = PT utama (sesi default sudah PT utama).
- Daftar orang per PT yang menyaring `a.perusahaan_id` (mis. dropdown pelaku follow-up, hitung super admin aktif) TIDAK diperluas sekarang — dicatat sebagai keterbatasan.
