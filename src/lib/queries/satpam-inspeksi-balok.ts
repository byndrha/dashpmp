// Inspeksi kendaraan Es Balok oleh Satpam MKEsindo (antrean gabungan
// aplikasi satpam). Rit dibaca dari ERP Es Balok (PMP_Penjadwalan, baca-
// saja); hasil cek disimpan di DashboardVehicleCheckBalok DB "utama" PT itu
// (scripts/create-satpam-inspeksi-balok-schema.ts).
//
// Waktu: CheckedAt selalu dikirim dari aplikasi (Date JS → UTC oleh driver
// mssql), bukan GETDATE() server ERP yang zona waktunya tidak pasti.
import { sql } from "@/lib/db";
import { getCompanyPool } from "@/lib/db-company";
import { getPapanBalok, type RitBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import { muatPapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KodeEsBalok, PesananBalok } from "@/lib/queries/pemesanan-es-balok";
import { getPabrikLocation } from "@/lib/queries/pabrik-location";
import { haversineKm } from "@/lib/route-estimate";
const formatAngka = (n: number) => n.toLocaleString("id-ID");
import type {
  FuelBar,
  TekananBan,
  VehicleCheckPhoto,
  VehicleCheckRow,
  VehicleCheckTipe,
} from "@/lib/vehicle-check-types";

export interface MuatanFisik {
  kecil: number;
  besar: number;
}

// Muatan yang dibawa: realisasi bila sudah diisi, selain itu pesanan.
// Satpam menghitung balok FISIK di bak, jadi kecil dan besar dijumlah apa
// adanya (bukan balok setara). fisik-sengaja
export function muatanFisikRit(pesanan: PesananBalok[]): MuatanFisik {
  let kecil = 0;
  let besar = 0;
  for (const p of pesanan) {
    const adaReal = p.realKecil + p.realBesar > 0; // fisik-sengaja
    kecil += adaReal ? p.realKecil : p.pesanKecil;
    besar += adaReal ? p.realBesar : p.pesanBesar;
  }
  return { kecil, besar };
}

export function teksMuatanFisik(m: MuatanFisik): string {
  const bagian = [m.kecil ? `${formatAngka(m.kecil)} balok kecil` : null, m.besar ? `${formatAngka(m.besar)} balok besar` : null].filter(Boolean);
  return bagian.length ? bagian.join(" + ") : "Tanpa muatan";
}

export interface RitSatpamBalok {
  ritId: string;
  nomor: string;
  kendaraanId: string;
  plat: string;
  sopir: string | null;
  kernet: string | null;
  muatan: MuatanFisik;
  /** Drop terjauh dari pabrik; `pasti` false = belum ada pin, hanya wilayah tujuan. */
  lokasiTerjauh: { label: string; pasti: boolean } | null;
  /** Berangkat: sudah jalan tanpa Cek Berangkat (inspeksi hangus). */
  hangus: boolean;
  /** Kedatangan: jumlah balok fisik yang dicatat saat Cek Berangkat. */
  muatanTercatat: number | null;
  selesaiMuat: boolean;
  /** ISO — hanya untuk antrean Kedatangan (waktu Cek Berangkat). */
  berangkatPada: string | null;
}

export interface AntreanBalok {
  berangkat: RitSatpamBalok[];
  datang: RitSatpamBalok[];
}

// Drop terjauh dari pabrik (garis lurus) di antara pesanan yang punya pin
// lokasi mitra. Gerbang satpam sama dengan pabrik Es Kristal, jadi titik
// asal = lokasi pabrik tenant itu. Tanpa pin sama sekali → wilayah tujuan
// (dibakukan seadanya, tanpa klaim terjauh).
function dropTerjauh(
  pesanan: PesananBalok[],
  pin: Record<string, { lat: number; lng: number }>,
  pabrik: { lat: number; lng: number } | null
): RitSatpamBalok["lokasiTerjauh"] {
  let terjauh: { km: number; p: PesananBalok } | null = null;
  if (pabrik) {
    for (const p of pesanan) {
      const titik = p.agenId ? pin[p.agenId] : undefined;
      if (!titik) continue;
      const km = haversineKm(pabrik, titik);
      if (!terjauh || km > terjauh.km) terjauh = { km, p };
    }
  }
  if (terjauh) return { label: [terjauh.p.wilayah, terjauh.p.agen].filter(Boolean).join(" · "), pasti: true };
  const wilayah = [...new Set(pesanan.map((p) => p.wilayah?.trim()).filter((w): w is string => !!w))];
  if (!wilayah.length) return null;
  return { label: wilayah.join(", "), pasti: false };
}

function keRit(
  r: RitBalok,
  kendaraanId: string,
  plat: string,
  selesaiMuat: boolean,
  berangkatPada: string | null,
  lokasiTerjauh: RitSatpamBalok["lokasiTerjauh"] = null
): RitSatpamBalok {
  return {
    hangus: false,
    lokasiTerjauh,
    ritId: r.id,
    nomor: r.nomor,
    kendaraanId,
    plat,
    sopir: r.sopir,
    kernet: r.kernet,
    muatan: muatanFisikRit(r.pesanan),
    muatanTercatat: null,
    selesaiMuat,
    berangkatPada,
  };
}

// Keberangkatan: rit tanggal Papan (sama dengan Papan Pengiriman, ganti hari
// 21.00 WIB) yang belum Cek Berangkat. Kedatangan: sudah Cek Berangkat dalam
// 3 hari terakhir, belum Cek Datang (lokasi pabrik Es Balok belum tersimpan,
// jadi tiba di pabrik belum bisa dideteksi otomatis).
// Rit yang sudah jalan TANPA Cek Berangkat = inspeksi hangus (keputusan user
// 2026-12-14): tidak bisa diinspeksi lagi, tampil di bagian Hangus. Bukti
// sudah jalan (salah satu):
//  - GPS: truk sudah keluar pabrik untuk rit ini. Rit ke-n kendaraan itu
//    dipasangkan dengan perjalanan keluar-pabrik ke-n tanggal itu — aturan
//    yang sama dengan timeline Papan Pengiriman (susunBlok).
//  - retur rit itu sudah dicatat di ERP (truk sudah kembali);
//  - rit berikutnya kendaraan yang sama sudah Cek Berangkat.
// Status 3 ERP BUKAN bukti — terverifikasi 2026-12-14 diisi malam sebelumnya
// saat jadwal disusun, jauh sebelum truk berangkat.
function ritSudahJalan(
  rit: RitBalok,
  ritKendaraan: RitBalok[],
  jumlahKeluarGps: number,
  sudahBerangkat: (id: string) => boolean
): boolean {
  if (ritKendaraan.indexOf(rit) < jumlahKeluarGps) return true;
  if (rit.pesanan.some((p) => p.returKecil + p.returBesar > 0)) return true;
  return ritKendaraan.some((r) => r.id !== rit.id && r.nomor > rit.nomor && sudahBerangkat(r.id));
}

// Papan + perjalanan GPS keluar-pabrik per kendaraan. GPS gagal → papan
// tanpa perjalanan (aturan hangus GPS tidak berlaku, tidak salah hangus).
async function papanDenganPerjalanan(kode: KodeEsBalok, tanggalISO: string) {
  try {
    return await muatPapanEsBalok(kode, tanggalISO, true, false);
  } catch (err) {
    console.warn(`[satpam] jejak GPS ${kode} gagal:`, err instanceof Error ? err.message : err);
    return { ...(await getPapanBalok(kode, tanggalISO)), perjalanan: {} as Record<string, unknown[]> };
  }
}

export async function getAntreanSatpamBalok(kode: KodeEsBalok, tanggalISO: string): Promise<AntreanBalok> {
  const pool = await getCompanyPool(kode, "utama");
  const sejak = new Date(Date.now() - 3 * 24 * 3600_000);
  const [papan, cekRes, muatRes, pabrikLok] = await Promise.all([
    papanDenganPerjalanan(kode, tanggalISO),
    pool
      .request()
      .input("sejak", sql.DateTime, sejak)
      .query(`SELECT PenjadwalanID, Tipe, CheckedAt, MuatanQty FROM DashboardVehicleCheckBalok WHERE CheckedAt >= @sejak OR Tipe = 'BERANGKAT'`),
    pool.request().query(`SELECT PenjadwalanID FROM DashboardPengirimanSelesaiMuatBalok WHERE DibatalkanPada IS NULL`),
    getPabrikLocation().catch(() => null),
  ]);
  const pabrik = pabrikLok ? { lat: pabrikLok.latitude, lng: pabrikLok.longitude } : null;
  const cek = new Map<string, { berangkat?: Date; muatan?: number; datang?: boolean }>();
  for (const c of cekRes.recordset as { PenjadwalanID: string; Tipe: VehicleCheckTipe; CheckedAt: Date; MuatanQty: number }[]) {
    const v = cek.get(c.PenjadwalanID) ?? {};
    if (c.Tipe === "BERANGKAT") {
      v.berangkat = c.CheckedAt;
      v.muatan = c.MuatanQty;
    }
    else v.datang = true;
    cek.set(c.PenjadwalanID, v);
  }
  const selesaiMuat = new Set((muatRes.recordset as { PenjadwalanID: string }[]).map((r) => r.PenjadwalanID));

  const berangkat: RitSatpamBalok[] = [];
  for (const k of papan.kendaraan) {
    // Pseudo-kendaraan "Ambil Sendiri" = mitra mengambil sendiri, tidak ada
    // kendaraan pabrik yang lewat gerbang.
    if (/ambil\s*sendiri/i.test(k.nama)) continue;
    for (const r of k.rit) {
      if (cek.get(r.id)?.berangkat) continue;
      const rit = keRit(r, k.id, k.nama, selesaiMuat.has(r.id), null, dropTerjauh(r.pesanan, papan.pin, pabrik));
      rit.hangus = ritSudahJalan(r, k.rit, papan.perjalanan[k.id]?.length ?? 0, (id) => !!cek.get(id)?.berangkat);
      berangkat.push(rit);
    }
  }
  berangkat.sort((a, b) => Number(b.selesaiMuat) - Number(a.selesaiMuat) || a.nomor.localeCompare(b.nomor));

  // Rit Kedatangan bisa dari tanggal lain — dibaca langsung per ID.
  const menunggu = [...cek.entries()].filter(([, v]) => v.berangkat && v.berangkat >= sejak && !v.datang);
  const datang: RitSatpamBalok[] = [];
  if (menunggu.length) {
    const req = pool.request();
    const param = menunggu.map(([id], i) => {
      req.input(`r${i}`, sql.VarChar(16), id);
      return `@r${i}`;
    });
    const res = await req.query(`
      SELECT j.PenjadwalanID, j.NoDokumen, j.DaftarKendaraanID, k.Nama AS Plat, s.Nama AS Sopir, kn.Nama AS Kernet
      FROM PMP_Penjadwalan j
      LEFT JOIN PMP_DaftarKendaraan k ON k.DaftarKendaraanID = j.DaftarKendaraanID
      LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
      LEFT JOIN PMP_Sopir kn ON kn.SopirID = j.KernetID
      WHERE j.PenjadwalanID IN (${param.join(",")}) AND ISNULL(j.IsDeleted, 0) = 0
    `);
    for (const j of res.recordset as Record<string, unknown>[]) {
      const id = String(j.PenjadwalanID);
      const noDokumen = String(j.NoDokumen ?? "");
      datang.push({
        ritId: id,
        nomor: noDokumen.split("/")[2] ?? noDokumen,
        kendaraanId: String(j.DaftarKendaraanID ?? ""),
        plat: String(j.Plat ?? j.DaftarKendaraanID ?? "Tanpa kendaraan").trim(),
        sopir: typeof j.Sopir === "string" ? j.Sopir.trim() || null : null,
        kernet: typeof j.Kernet === "string" ? j.Kernet.trim() || null : null,
        muatan: { kecil: 0, besar: 0 },
        lokasiTerjauh: null,
        hangus: false,
        muatanTercatat: cek.get(id)!.muatan ?? null,
        selesaiMuat: true,
        berangkatPada: cek.get(id)!.berangkat!.toISOString(),
      });
    }
    datang.sort((a, b) => (b.berangkatPada ?? "").localeCompare(a.berangkatPada ?? ""));
  }
  return { berangkat, datang };
}

export interface RiwayatCekBalok {
  vehicleCheckId: number;
  ritId: string;
  tipe: VehicleCheckTipe;
  plat: string;
  sopir: string | null;
  checkedAt: string;
  odometerKM: number;
}

export async function getRiwayatSatpamBalok(kode: KodeEsBalok, mulai: Date, akhir: Date): Promise<RiwayatCekBalok[]> {
  const pool = await getCompanyPool(kode, "utama");
  const res = await pool
    .request()
    .input("mulai", sql.DateTime, mulai)
    .input("akhir", sql.DateTime, akhir).query(`
      SELECT c.VehicleCheckID, c.PenjadwalanID, c.Tipe, c.CheckedAt, c.OdometerKM,
             ISNULL(k.Nama, c.DaftarKendaraanID) AS Plat, s.Nama AS Sopir
      FROM DashboardVehicleCheckBalok c
      LEFT JOIN PMP_Penjadwalan j ON j.PenjadwalanID = c.PenjadwalanID
      LEFT JOIN PMP_DaftarKendaraan k ON k.DaftarKendaraanID = ISNULL(c.DaftarKendaraanID, j.DaftarKendaraanID)
      LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
      WHERE c.CheckedAt >= @mulai AND c.CheckedAt < @akhir
      ORDER BY c.CheckedAt DESC
    `);
  return (res.recordset as Record<string, unknown>[]).map((r) => ({
    vehicleCheckId: Number(r.VehicleCheckID),
    ritId: String(r.PenjadwalanID),
    tipe: r.Tipe as VehicleCheckTipe,
    plat: String(r.Plat ?? "").trim() || "Tanpa kendaraan",
    sopir: typeof r.Sopir === "string" ? r.Sopir.trim() || null : null,
    checkedAt: (r.CheckedAt as Date).toISOString(),
    odometerKM: Number(r.OdometerKM),
  }));
}

export interface KepalaRitBalok {
  ritId: string;
  nomor: string;
  kendaraanId: string;
  plat: string;
  sopir: string | null;
  muatan: MuatanFisik;
  muatanBerangkat: number | null;
  sudahCek: VehicleCheckTipe[];
  /** Sudah jalan tanpa Cek Berangkat → inspeksi hangus, tidak bisa diisi. */
  hangus: boolean;
}

// Kepala halaman inspeksi satu rit + muatan fisiknya (detail pesanan).
export async function getKepalaRitBalok(kode: KodeEsBalok, ritId: string): Promise<KepalaRitBalok | null> {
  const pool = await getCompanyPool(kode, "utama");
  const kepala = await pool
    .request()
    .input("id", sql.VarChar(16), ritId).query(`
      SELECT j.PenjadwalanID, j.NoDokumen, j.Tanggal, j.DaftarKendaraanID, k.Nama AS Plat, s.Nama AS Sopir
      FROM PMP_Penjadwalan j
      LEFT JOIN PMP_DaftarKendaraan k ON k.DaftarKendaraanID = j.DaftarKendaraanID
      LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
      WHERE j.PenjadwalanID = @id AND ISNULL(j.IsDeleted, 0) = 0
    `);
  const j = kepala.recordset[0] as Record<string, unknown> | undefined;
  if (!j) return null;
  const tanggal = (j.Tanggal as Date).toISOString().slice(0, 10);
  const papan = await papanDenganPerjalanan(kode, tanggal);
  const kendaraan = papan.kendaraan.find((k) => k.rit.some((r) => r.id === ritId));
  const rit = kendaraan?.rit.find((r) => r.id === ritId);
  const idRit = kendaraan?.rit.map((r) => r.id) ?? [ritId];
  const reqCek = pool.request();
  const param = idRit.map((id, i) => {
    reqCek.input(`r${i}`, sql.VarChar(16), id);
    return `@r${i}`;
  });
  const cekSemua = (
    await reqCek.query(`SELECT PenjadwalanID, Tipe, MuatanQty FROM DashboardVehicleCheckBalok WHERE PenjadwalanID IN (${param.join(",")})`)
  ).recordset as { PenjadwalanID: string; Tipe: VehicleCheckTipe; MuatanQty: number }[];
  const baris = cekSemua.filter((b) => b.PenjadwalanID === ritId);
  const sudahBerangkat = (id: string) => cekSemua.some((b) => b.PenjadwalanID === id && b.Tipe === "BERANGKAT");
  const noDokumen = String(j.NoDokumen ?? "");
  return {
    ritId,
    nomor: noDokumen.split("/")[2] ?? noDokumen,
    kendaraanId: String(j.DaftarKendaraanID ?? ""),
    plat: String(j.Plat ?? j.DaftarKendaraanID ?? "Tanpa kendaraan").trim(),
    sopir: typeof j.Sopir === "string" ? j.Sopir.trim() || null : null,
    muatan: rit ? muatanFisikRit(rit.pesanan) : { kecil: 0, besar: 0 },
    muatanBerangkat: baris.find((b) => b.Tipe === "BERANGKAT")?.MuatanQty ?? null,
    sudahCek: baris.map((b) => b.Tipe),
    hangus:
      !sudahBerangkat(ritId) &&
      !!rit &&
      !!kendaraan &&
      ritSudahJalan(rit, kendaraan.rit, papan.perjalanan[kendaraan.id]?.length ?? 0, sudahBerangkat),
  };
}

export async function simpanCekBalok(
  kode: KodeEsBalok,
  input: {
    ritId: string;
    kendaraanId: string | null;
    tipe: VehicleCheckTipe;
    odometerKM: number;
    fuelBar: FuelBar;
    muatanQty: number;
    remark: string | null;
    photos: VehicleCheckPhoto[];
    tekananBan: TekananBan[];
    userId: string;
    userNama: string | null;
  }
): Promise<void> {
  const pool = await getCompanyPool(kode, "utama");
  await pool
    .request()
    .input("rit", sql.VarChar(16), input.ritId)
    .input("kendaraan", sql.VarChar(16), input.kendaraanId)
    .input("tipe", sql.VarChar(10), input.tipe)
    .input("odo", sql.Int, Math.round(input.odometerKM))
    .input("fuel", sql.TinyInt, input.fuelBar)
    .input("muatan", sql.Int, Math.round(input.muatanQty))
    .input("remark", sql.NVarChar(500), input.remark)
    .input("foto", sql.NVarChar(sql.MAX), JSON.stringify(input.photos))
    .input("ban", sql.NVarChar(sql.MAX), input.tekananBan.length ? JSON.stringify(input.tekananBan) : null)
    .input("user", sql.VarChar(64), input.userId)
    .input("nama", sql.NVarChar(100), input.userNama)
    .input("pada", sql.DateTime, new Date()).query(`
      INSERT INTO DashboardVehicleCheckBalok
        (PenjadwalanID, DaftarKendaraanID, Tipe, OdometerKM, FuelBar, MuatanQty, Remark, FotoJson, TekananBanJson, CheckedByUserID, CheckedByNama, CheckedAt)
      VALUES (@rit, @kendaraan, @tipe, @odo, @fuel, @muatan, @remark, @foto, @ban, @user, @nama, @pada)
    `);
}

// Satu hasil cek dalam bentuk VehicleCheckRow (dipakai CheckSummary).
export async function getCekBalok(kode: KodeEsBalok, vehicleCheckId: number): Promise<VehicleCheckRow | null> {
  const pool = await getCompanyPool(kode, "utama");
  const res = await pool
    .request()
    .input("id", sql.Int, vehicleCheckId)
    .query(`SELECT * FROM DashboardVehicleCheckBalok WHERE VehicleCheckID = @id`);
  const r = res.recordset[0] as Record<string, unknown> | undefined;
  if (!r) return null;
  const json = <T,>(v: unknown, awal: T): T => {
    try {
      return typeof v === "string" ? (JSON.parse(v) as T) : awal;
    } catch {
      return awal;
    }
  };
  return {
    vehicleCheckId: Number(r.VehicleCheckID),
    jadwalId: 0,
    tipe: r.Tipe as VehicleCheckTipe,
    odometerKM: Number(r.OdometerKM),
    fuelBar: Number(r.FuelBar) as FuelBar,
    muatanQty: Number(r.MuatanQty),
    remark: (r.Remark as string | null) ?? null,
    checkedByUserId: String(r.CheckedByUserID),
    checkedAt: (r.CheckedAt as Date).toISOString(),
    photos: json<VehicleCheckPhoto[]>(r.FotoJson, []),
    tekananBan: json<TekananBan[]>(r.TekananBanJson, []),
  };
}
