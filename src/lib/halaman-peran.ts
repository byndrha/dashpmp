// Halaman wajib per peran di dashboard Es Kristal (/mkesindo): Satpam,
// Marketing, Driver, Produksi masing-masing terkurung di aplikasinya.
//
// Dipakai middleware.ts SEBELUM halaman dirender. Layout (dashboard) juga
// punya cek yang sama, tetapi sejak ada loading.tsx layout dan halaman
// dirender bersamaan: halaman Beranda ikut menjalankan
// requireModuleAccess("beranda") -> redirect /akses-ditolak, sehingga satu
// respons RSC membawa dua redirect yang bertabrakan dan login macet di
// "Memproses..." (terbukti 2026-12-14, akun Produksi). Edge-safe: tanpa
// impor server/DB.
import { MARKETING_ROLE_ID } from "./roles";

export interface PeranSesi {
  isSuperAdmin?: boolean;
  isSatpam?: boolean;
  isDriver?: boolean;
  isProduksi?: boolean;
  roleId?: number;
}

// null = boleh di path ini; selain itu = tujuan pengalihan. Urutan sama
// dengan layout (dashboard).
export function halamanPeranEsKristal(u: PeranSesi, path: string): string | null {
  const cek = (tujuan: string, awalan = tujuan) => (path.startsWith(awalan) ? null : tujuan);
  if (u.isSatpam) return cek("/mkesindo/satpam-app");
  if (u.isSuperAdmin) return null;
  if (u.roleId === MARKETING_ROLE_ID) return cek("/mkesindo/pemasaran-app");
  if (u.isDriver) return cek("/mkesindo/driver-app");
  if (u.isProduksi) return cek("/mkesindo/produksi-app", "/mkesindo/produksi");
  return null;
}
