import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { bolehAksiProduksi, canView, type ModuleKey } from "@/lib/permissions";
import type { KodeProduksi } from "@/lib/produksi-denah";
import { MARKETING_ROLE_ID, WILAYAH_MANAGER_ROLE_IDS, ACCOUNTING_ROLE_IDS } from "@/lib/roles";
import { isPmpDeployment, isPmpScope, tenantEskristalKodes } from "@/lib/tenant";

// An account has cross-PT authority if it's superadmin, OR its Perusahaan
// is "PMP Group" itself (accountScope "direktur", the holding level above
// every PT) — the holding company naturally oversees all PTs beneath it,
// not just accounts with the isSuperAdmin flag set.
//
// Di dalam satu PT, ini juga dipakai sebagai bypass edit/izin superadmin.
// Untuk halaman yang benar-benar MEMBACA PT LAIN (/grup, inventaris, PT Es
// Balok, PT switcher) pakai canAccessGrup() -- halaman itu hanya ada di
// deployment PMP.
export function canAccessAllPT(user: { isSuperAdmin: boolean; accountScope: string }): boolean {
  return user.isSuperAdmin || user.accountScope === "direktur";
}

// Akses lintas PT: hanya di deployment PMP DAN hanya untuk akun milik PMP --
// halaman lintas PT membaca database PT-PT milik PMP Group, jadi superadmin
// tenant tambahan (mis. holding demo yang dilayani deployment yang sama)
// tidak pernah lolos. Untuk akun PMP identik dengan canAccessAllPT().
export function canAccessGrup(user: { isSuperAdmin: boolean; accountScope: string }): boolean {
  return isPmpDeployment() && isPmpScope(user.accountScope) && canAccessAllPT(user);
}

// Permissions are baked into the JWT at sign-in (see auth.ts) rather than
// re-queried on every request, so a role/permission change made via the
// Peran editor takes effect the next time the affected user logs in, not
// immediately — the standard tradeoff of JWT sessions, and an acceptable
// one here since it's a low-frequency admin action.
export async function requireModuleAccess(moduleKey: ModuleKey) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  // A PMP Group-scoped account has no per-PT peran (permissions is always
  // {} for it — see auth.ts), so it must bypass this check the same way
  // isSuperAdmin does, or every module page in this PT's dashboard would
  // wrongly deny it.
  if (!canAccessAllPT(session.user) && !canView(session.user.permissions, moduleKey)) {
    redirect("/akses-ditolak");
  }
  return session;
}

// Untuk halaman yang terbuka bagi semua peran di perusahaan Es Kristal, tanpa
// izin modul. Cakupannya sama dengan mkesindo/(dashboard)/layout.
export async function requireEsKristalAccess() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessGrup(session.user) && !tenantEskristalKodes().includes(session.user.accountScope)) {
    redirect("/akses-ditolak");
  }
  return session;
}

export async function requireSuperAdmin() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.isSuperAdmin) redirect("/akses-ditolak");
  return session;
}

// Page-level defense-in-depth for /grup (and everything nested under it,
// including Akun/Perusahaan administration — see docs/superpowers/specs/
// 2026-07-30-postgres-directory-multi-company.md) — proxy.ts (repo root,
// not src/proxy.ts — see that file's own comment) already redirects by
// accountScope on every navigation, but a page component shouldn't rely
// on that alone. Uses canAccessAllPT() so any account with cross-PT
// authority reaches this, not just today's bootstrap mkesindo superadmin.
export async function requireGrupAccess() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessGrup(session.user)) redirect("/akses-ditolak");
  return session;
}

// Gerbang shell /grup/layout.tsx ONLY — deliberately more permissive than
// requireGrupAccess(). The layout renders the shared sidebar/header for
// EVERYTHING under /grup/*, including /grup/inventaris, which a
// canAksesInventaris account (not Direktur, not superadmin) is allowed to
// reach per requireInventarisAccess() above. Gating the shell on
// requireGrupAccess()'s stricter Direktur-only condition would redirect
// such an account to /akses-ditolak before it ever got to the page's own
// (correct) check. Akun/Perusahaan and their sub-pages/actions still call
// requireGrupAccess() themselves (defense-in-depth, unchanged by this
// function), so they stay Direktur/superadmin-only regardless of what the
// shell lets through.
export async function requireGrupShellAccess() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessGrup(session.user) && !(isPmpDeployment() && isPmpScope(session.user.accountScope) && session.user.canAksesInventaris)) {
    redirect("/akses-ditolak");
  }
  return session;
}

// Gerbang /grup/inventaris -- cross-PT, so unlike requireModuleAccess this
// does NOT check session.user.permissions (that map is scoped to a single
// company's peran and is never populated for a Direktur account anyway).
// canAccessAllPT() covers Direktur/superadmin; everyone else needs the
// per-account can_akses_inventaris flag set via /grup/akun (Task 11).
export async function requireInventarisAccess() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessGrup(session.user) && !(isPmpDeployment() && isPmpScope(session.user.accountScope) && session.user.canAksesInventaris)) {
    redirect("/akses-ditolak");
  }
  return session;
}

export async function requirePmputra() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!isPmpDeployment() || (session.user.accountScope !== "pmputra" && !canAccessGrup(session.user))) redirect("/akses-ditolak");
  return session;
}

export async function requirePmpersada() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!isPmpDeployment() || (session.user.accountScope !== "pmpersada" && !canAccessGrup(session.user))) redirect("/akses-ditolak");
  return session;
}

export async function requirePmpakis() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!isPmpDeployment() || (session.user.accountScope !== "pmpakis" && !canAccessGrup(session.user))) redirect("/akses-ditolak");
  return session;
}

// Gerbang layar operasional Produksi Es Balok (/{kode}/produksi-app dan tab
// operasional /{kode}/produksi): sesi pabrik itu + operator (is_produksi)
// atau admin produksi (bolehAksiProduksi). Kode di luar tiga pabrik ditolak.
export async function requireProduksiPabrik(kode: KodeProduksi) {
  let session;
  if (kode === "pmputra") session = await requirePmputra();
  else if (kode === "pmpersada") session = await requirePmpersada();
  else if (kode === "pmpakis") session = await requirePmpakis();
  else redirect("/akses-ditolak");
  if (!bolehAksiProduksi(session.user)) redirect("/akses-ditolak");
  return session;
}

// requirePmpersada() sendiri hanya cek accountScope company-wide, tanpa
// cek modul — akun operator produksi PMPersada baru (Task 1 rencana ini)
// otomatis punya accountScope==="pmpersada" juga (dari perusahaan_id yang
// sama), jadi tanpa lapisan ini mereka bisa ikut membuka data finansial.
// canAccessAllPT() tetap lolos (Direktur/superadmin selalu boleh lihat semua).
export async function requirePmpersadaKeuangan() {
  const session = await requirePmpersada();
  if (session.user.isProduksi && !canAccessAllPT(session.user)) redirect("/akses-ditolak");
  return session;
}

// Padanan requirePmpersadaKeuangan untuk PMPakis: akun operator produksi tidak boleh
// membuka data finansial, kecuali Direktur/superadmin (canAccessAllPT).
export async function requirePmpakisKeuangan() {
  const session = await requirePmpakis();
  if (session.user.isProduksi && !canAccessAllPT(session.user)) redirect("/akses-ditolak");
  return session;
}

// Padanan untuk PMPutra (pabrik ketiga, Produksi ditambahkan 2026-11-21).
export async function requirePmputraKeuangan() {
  const session = await requirePmputra();
  if (session.user.isProduksi && !canAccessAllPT(session.user)) redirect("/akses-ditolak");
  return session;
}

export async function requireSatpam() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.isSatpam) redirect("/akses-ditolak");
  return session;
}

// Gerbang /mkesindo/keamanan (admin roster shift Satpam) dan Server Action
// yang mengubah roster (add/remove/list) -- Supervisor/Accounting/Manager/
// Super Admin/Direktur, sama seperti requireWilayahManager di mitra/actions.ts.
// TIDAK dipakai untuk getSatpamOnDutyNowAction: itu action baca-saja yang
// akan dipanggil dari satpam-app oleh satpam biasa (bukan Supervisor),
// jadi hanya butuh sesi login yang valid, tidak digate role ini.
export async function requireSatpamRosterManager() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessAllPT(session.user) && !WILAYAH_MANAGER_ROLE_IDS.includes(session.user.roleId)) {
    redirect("/akses-ditolak");
  }
  return session;
}

export async function requireDriver() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.isDriver) redirect("/akses-ditolak");
  return session;
}

export async function requireProduksi() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.isProduksi) redirect("/akses-ditolak");
  return session;
}

// Gerbang /mkesindo/pemasaran-app — Marketing bukan boolean flag seperti
// Driver/Satpam/Produksi, tapi Role (MARKETING_ROLE_ID) yang sudah ada sejak
// modul Pemasaran desktop dibangun. Super Admin tetap boleh masuk untuk
// keperluan preview/testing, sama seperti pola akses lain di app ini.
export async function requireMarketing() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.isSuperAdmin && session.user.roleId !== MARKETING_ROLE_ID) redirect("/akses-ditolak");
  return session;
}

// Desktop /mkesindo/produksi is now a regular, permission-gated module
// (like Pengiriman, Penjualan, etc.) rather than exclusively is_produksi's
// own view — but is_produksi accounts still get automatic access without
// needing the "produksi" module permission explicitly granted, since they
// remain a special role (mirrors canAccessAllPT's superadmin/direktur
// bypass pattern, just for this one module instead of every module).
export async function requireProduksiView() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessAllPT(session.user) && !session.user.isProduksi && !canView(session.user.permissions, "produksi")) {
    redirect("/akses-ditolak");
  }
  return session;
}

// Stricter than requireProduksiView() — deliberately excludes the bare
// isProduksi bypass. Guards actions that must stay supervisor/admin-only
// even though ordinary is_produksi (floor/Kepala Produksi) accounts can
// otherwise reach every other action in this module — see
// setJadwalTimAction/updateTimKepalaAction in
// src/app/mkesindo/produksi/actions.ts, both of which let the caller
// affect OTHER teams/accounts, not just their own.
export async function requireProduksiAdmin() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessAllPT(session.user) && !canView(session.user.permissions, "produksi")) {
    redirect("/akses-ditolak");
  }
  return session;
}

// Gerbang untuk fitur kode ambil-alih Mulai/Selesai Muat manual (Task 3 & 4
// rencana ini) -- Manager ke atas, ditandai lewat peran.boleh_generate_kode_ambil_alih
// (diatur di /grup/akun/peran), bukan role/isXxx flag tetap seperti gerbang lain.
export async function requireManagerKeAtas() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessAllPT(session.user) && !session.user.bolehGenerateKodeAmbilAlih) {
    redirect("/akses-ditolak");
  }
  return session;
}

// Gerbang untuk aksi "Proses" di kartu Kesehatan Posting GL (/mkesindo/pnl)
// -- Manager ke atas (sama kondisi dengan requireManagerKeAtas) ATAU role
// Accounting. Sengaja DIPISAH dari requireManagerKeAtas (bukan menambahkan
// Accounting ke situ) supaya akses ini tidak ikut memberi akses ke fitur
// Kode Ambil-Alih Mulai/Selesai Muat yang tidak berhubungan sama sekali
// dengan posting GL. Diminta user 2026-09-23.
export async function requireGLBacklogAccess() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (
    !canAccessAllPT(session.user) &&
    !session.user.bolehGenerateKodeAmbilAlih &&
    !ACCOUNTING_ROLE_IDS.includes(session.user.roleId)
  ) {
    redirect("/akses-ditolak");
  }
  return session;
}
