import { AsyncLocalStorage } from "node:async_hooks";
import { eskristalKode, tenantEskristalKodes } from "@/lib/tenant";

// Konteks permintaan API DrivePMP (/api/driver/v1/**). Rute ini tidak memakai
// sesi NextAuth, jadi currentEskristalKode() (tenant-request.ts) membaca
// accountScope akun driver dari sini untuk memilih database perusahaan.
const penyimpanan = new AsyncLocalStorage<{ scope: string }>();

export function jalankanSebagaiDriver<T>(scope: string, fn: () => Promise<T>): Promise<T> {
  return penyimpanan.run({ scope }, fn);
}

export function scopeDriverAktif(): string | null {
  return penyimpanan.getStore()?.scope ?? null;
}

// Sama dengan aturan sesi: scope tenant tambahan ke database-nya sendiri,
// scope lain (akun PMP) ke perusahaan Es Kristal bawaan.
export function eskristalUntukScope(scope: string): string {
  return tenantEskristalKodes().includes(scope) ? scope : eskristalKode();
}
