import { createHash, randomBytes } from "crypto";

// Token Bearer DrivePMP: 32 byte acak. Server hanya menyimpan hash SHA-256-nya
// (tabel driver_app_token), jadi kebocoran tabel tidak membocorkan token.
export function buatTokenAcak(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
