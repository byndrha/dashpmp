// Pengaman ulang atas aturan peran tambahan saat penyimpanan
// (validasiPeranTambahan), dipakai bersama oleh sesi web (akun.ts) dan token
// DrivePMP (driver-app-token.ts) supaya keduanya menyaring baris yang sama:
// akun aktif & punya pasangan utama, peran milik PT baris itu, bukan peran
// utama, bukan Super Administrator, dan PT satu holding dengan akun.
//
// Alias yang dipakai: `t` = akun_peran_tambahan, `a` = akun (harus sudah ada
// di FROM / lingkup luar). Fragmen JOIN menambahkan alias pu, p, r, ha, hpu,
// hp, jadi jangan dipakai bersama alias lain bernama sama di FROM yang sama.
export const JOIN_SYARAT_PERAN_TAMBAHAN = `
  JOIN perusahaan pu ON pu.id = a.perusahaan_id
  JOIN perusahaan p ON p.id = t.perusahaan_id
  JOIN peran r ON r.id = t.peran_id AND r.perusahaan_id = t.perusahaan_id
  LEFT JOIN holding ha ON ha.id = a.holding_id
  LEFT JOIN holding hpu ON hpu.id = pu.holding_id
  LEFT JOIN holding hp ON hp.id = p.holding_id`;

export const WHERE_SYARAT_PERAN_TAMBAHAN = `
  a.is_active = true
  AND a.peran_id IS NOT NULL
  AND t.peran_id <> a.peran_id
  AND COALESCE(r.is_super_admin, false) = false
  AND COALESCE(hp.kode, 'pmp') = COALESCE(ha.kode, hpu.kode, 'pmp')`;
