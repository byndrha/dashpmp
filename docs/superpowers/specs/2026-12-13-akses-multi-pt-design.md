# Akses Multi-PT (Pindah PT / Peran) — Desain

## Maksud
Satu orang (satu username) bisa bekerja di lebih dari satu PT, dan/atau memegang lebih dari satu peran, tanpa akun ganda. Dipilih user 2026-12-13: **pindah** (satu PT + satu peran aktif per sesi), bukan tampilan gabungan.

Contoh dari user (2026-12-13):
- Direktur A hanya PT A & PT B; Direktur B hanya PT C & PT D — informasi diakses dengan berpindah lewat pemilih PT.
- Satpam A inspeksi armada PT A & PT B; Satpam B hanya PT C.
- Sama untuk Manager, Marketing, dan peran lain.
- Karyawan A kadang Staff, kadang Supir (bisa di PT yang sama).
- Karyawan B Peran A di PT A, Peran B di PT B.

## Tujuan
- Akun punya **peran utama** (kolom akun yang ada: PT + peran) dan nol atau lebih **peran tambahan**: pasangan (PT, Peran). PT yang sama boleh muncul dengan peran berbeda (Staff + Supir).
- Peran tambahan berperan Driver wajib memilih Driver (salesman ERP PT itu); peran lain tanpa salesman.
- /grup/akun: form akun punya bagian "Peran & PT tambahan"; akun muncul di setiap kelompok PT/Peran yang ia pegang, yang tambahan diberi tanda "tambahan".
- Login tetap satu username/password. Bila punya >1 pasangan, setelah login muncul pilihan (di halaman login itu sendiri).
- Kaki sidebar dan menu pengguna aplikasi HP punya pemilih "PT · Peran" bila punya >1 pasangan. Berpindah tanpa login ulang.
- Setelah berpindah, sesi (accountScope, perusahaanId, roleId, salesmanId, flag peran, permission map) mengikuti pasangan tujuan — jadi Satpam A di PT B benar-benar membuka aplikasi satpam PT B, Karyawan A sebagai Supir membuka aplikasi driver.
- Daftar orang yang dipilih berdasarkan peran (Marketing, Driver, pelaku follow-up, posisi Marketing di peta) ikut menyertakan pemegang peran tambahan.
- Aplikasi Driver native (token): akun yang Driver-nya peran tambahan tetap bisa masuk; memakai pasangan Driver pertamanya.

## Direktur terbatas (Direktur A/B)
Akun "Direktur" tanpa PT hari ini = pemilik, membuka SEMUA PT dan /grup. Direktur terbatas dibuat sebagai akun ber-PT dengan peran pimpinan di tiap PT-nya (mis. peran "Direktur" yang semua izinnya dicentang) lewat peran tambahan. **Jangan beri peran Super Administrator**: hari ini Super Administrator di PT mana pun otomatis membuka semua PT dan /grup (require-access.ts `canAccessAllPT`, middleware) — itu akan menembus batas PT A & B. Form akun menampilkan peringatan ini.

## Bukan tujuan / anti-tujuan
- Bukan tampilan gabungan lintas PT; Direktur terbatas tidak mendapat /grup.
- Guard dan middleware tidak diubah logikanya — sesi tetap memegang SATU PT + SATU peran.
- Klien tidak bisa memilih pasangan yang tidak diberikan: setiap perpindahan diverifikasi ulang ke DB di jwt callback.
- Akun pemilik (Direktur tanpa PT) tidak mendapat peran tambahan.

## Batasan
- Tabel baru di Postgres `pmp_directory` (PRODUKSI): `akun_peran_tambahan(akun_id, perusahaan_id, peran_id, salesman_id)`, PK (akun_id, peran_id) (peran sudah per PT, perusahaan_id disimpan untuk join/validasi), FK CASCADE ke akun, perusahaan, peran. Hanya CREATE TABLE baru. Skrip `scripts/buat-tabel-akun-peran-tambahan.ts`, dijalankan setelah izin user.
- Peran tambahan: perannya milik PT itu, PT satu holding dengan akun, tidak sama dengan peran utama, tidak duplikat.
- Peran utama diganti menjadi peran yang ada di tambahan → baris tambahan itu dihapus.
- Hitungan akun per peran (halaman Peran) ikut menghitung tambahan; menghapus peran ikut menghapus tambahannya (CASCADE).
- Peran yang diatur lewat RoleID tetap (MARKETING_ROLE_ID, APPROVER_ROLE_IDS, WILAYAH_MANAGER_ROLE_IDS di roles.ts) bekerja karena sesi roleId ikut berpindah.
- Jangan ubah file Es Kristal yang dilarang (src/app/mkesindo/** dll.) — pemilih dipasang di komponen bersama (KakiSidebar, UserMenu) yang mengambil datanya sendiri lewat server action.

## Pendekatan
1. **Pindah, sesi satu pasangan (dipilih).** `unstable_update` NextAuth menukar field sesi setelah verifikasi DB. Guard yang ada tetap benar.
2. Sesi memegang daftar PT, guard mengecek keanggotaan — ditolak: 50+ pemanggil bergantung pada accountScope tunggal.
3. Akun ganda per PT/peran — ditolak: dua password/riwayat, bukan yang diminta.

## Keputusan builder (catatan saya)
- Pilihan saat login: ditampilkan setelah signIn sukses bila pasangan >1; peran utama ditandai "utama". Lewati = peran utama.
- Aplikasi Driver native memakai pasangan Driver pertama (utama dulu, lalu tambahan urut nama PT); pindah PT di aplikasi native di luar cakupan.
