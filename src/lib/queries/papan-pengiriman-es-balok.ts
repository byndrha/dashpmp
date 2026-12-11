// Papan Pengiriman Es Balok (PMPutra/PMPersada/PMPakis) — BACA-SAJA dari
// ERP Es Balok database `utama` (sama dengan pemesanan-es-balok.ts).
//
// Struktur ERP (dicek live 2026-12-11):
//   PMP_Penjadwalan  = satu DO/rit per kendaraan (Tanggal = tanggal kirim +
//                      jam input; diinput ±21.30 malam sebelumnya), SopirID &
//                      KernetID → PMP_Sopir, DaftarKendaraanID →
//                      PMP_DaftarKendaraan (Nama = plat, MaxQty = kapasitas,
//                      0 = belum diisi).
//   PMP_PenjadwalanDetail = satu baris per pesanan (PemesananID). Tanggal
//                      pesanan selalu sama dengan tanggal jadwalnya (601/601).
// Pin mitra dari DashboardAgenLocation DB yang sama (utama).
import { sql } from "@/lib/db";
import { getCompanyPool } from "@/lib/db-company";
import { balokSetara } from "@/lib/balok-setara";
import { getPesananBalokHari, type KodeEsBalok, type PesananBalok } from "@/lib/queries/pemesanan-es-balok";

export interface RitBalok {
  id: string;
  noDokumen: string;
  nomor: string; // "000155" — potongan NoDokumen untuk label kartu
  sopir: string | null;
  kernet: string | null;
  catatan: string | null;
  pesanan: PesananBalok[];
  setara: number; // balok setara (kecil + 2×besar) realisasi − retur
}

export interface KendaraanPapan {
  id: string;
  nama: string; // plat
  kapasitas: number | null; // MaxQty; null bila 0/belum diisi
  sopirTetap: string | null;
  kernetTetap: string | null;
  rit: RitBalok[];
  setara: number;
}

export interface PapanBalok {
  tanggal: string;
  kendaraan: KendaraanPapan[]; // yang punya rit hari itu dulu, lalu yang kosong
  belumTerjadwal: PesananBalok[];
  pin: Record<string, { lat: number; lng: number }>; // per AgenID
}

const teks = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};

export const setaraPesanan = (p: PesananBalok) =>
  Math.max(0, balokSetara(p.realKecil - p.returKecil, p.realBesar - p.returBesar));

export async function getPapanBalok(kode: KodeEsBalok, tanggalISO: string): Promise<PapanBalok> {
  const mulai = new Date(`${tanggalISO}T00:00:00Z`);
  const akhir = new Date(mulai);
  akhir.setUTCDate(akhir.getUTCDate() + 1);
  const pool = await getCompanyPool(kode, "utama");

  const [pesanan, jadwalRes, detailRes, kendaraanRes] = await Promise.all([
    getPesananBalokHari(kode, tanggalISO),
    pool
      .request()
      .input("mulai", sql.DateTime, mulai)
      .input("akhir", sql.DateTime, akhir)
      .query(`
        SELECT j.PenjadwalanID, j.NoDokumen, j.DaftarKendaraanID, j.Catatan, s.Nama AS Sopir, kn.Nama AS Kernet
        FROM PMP_Penjadwalan j
        LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
        LEFT JOIN PMP_Sopir kn ON kn.SopirID = j.KernetID
        WHERE ISNULL(j.IsDeleted, 0) = 0 AND j.Tanggal >= @mulai AND j.Tanggal < @akhir
        ORDER BY j.NoDokumen
      `),
    pool
      .request()
      .input("mulai", sql.DateTime, mulai)
      .input("akhir", sql.DateTime, akhir)
      .query(`
        SELECT d.PenjadwalanID, d.PemesananID
        FROM PMP_PenjadwalanDetail d
        JOIN PMP_Penjadwalan j ON j.PenjadwalanID = d.PenjadwalanID AND ISNULL(j.IsDeleted, 0) = 0
        WHERE ISNULL(d.IsDeleted, 0) = 0 AND j.Tanggal >= @mulai AND j.Tanggal < @akhir
      `),
    pool.request().query(`
      SELECT k.DaftarKendaraanID, k.Nama, k.MaxQty, s.Nama AS Sopir, kn.Nama AS Kernet
      FROM PMP_DaftarKendaraan k
      LEFT JOIN PMP_Sopir s ON s.SopirID = k.SopirID
      LEFT JOIN PMP_Sopir kn ON kn.SopirID = k.KernetID
      WHERE ISNULL(k.IsDeleted, 0) = 0
    `),
  ]);

  const pesananById = new Map(pesanan.map((p) => [p.id, p]));
  const pesananPerJadwal = new Map<string, PesananBalok[]>();
  const terjadwal = new Set<string>();
  for (const d of detailRes.recordset as { PenjadwalanID: string; PemesananID: string }[]) {
    const p = pesananById.get(d.PemesananID);
    if (!p) continue; // pesanan terhapus/void
    terjadwal.add(p.id);
    const daftar = pesananPerJadwal.get(d.PenjadwalanID) ?? [];
    daftar.push(p);
    pesananPerJadwal.set(d.PenjadwalanID, daftar);
  }

  const kendaraan = new Map<string, KendaraanPapan>();
  for (const k of kendaraanRes.recordset as Record<string, unknown>[]) {
    const kapasitas = Number(k.MaxQty);
    kendaraan.set(String(k.DaftarKendaraanID), {
      id: String(k.DaftarKendaraanID),
      nama: teks(k.Nama) ?? String(k.DaftarKendaraanID),
      kapasitas: Number.isFinite(kapasitas) && kapasitas > 0 ? kapasitas : null,
      sopirTetap: teks(k.Sopir),
      kernetTetap: teks(k.Kernet),
      rit: [],
      setara: 0,
    });
  }

  for (const j of jadwalRes.recordset as Record<string, unknown>[]) {
    const id = String(j.PenjadwalanID);
    const kid = String(j.DaftarKendaraanID ?? "");
    let k = kendaraan.get(kid);
    if (!k) {
      // Kendaraan sudah dihapus dari master tapi masih dipakai jadwal.
      k = { id: kid, nama: kid || "Tanpa kendaraan", kapasitas: null, sopirTetap: null, kernetTetap: null, rit: [], setara: 0 };
      kendaraan.set(kid, k);
    }
    const daftar = (pesananPerJadwal.get(id) ?? []).sort((a, b) => a.agen.localeCompare(b.agen, "id"));
    const noDokumen = String(j.NoDokumen ?? "");
    const rit: RitBalok = {
      id,
      noDokumen,
      nomor: noDokumen.split("/")[2] ?? noDokumen,
      sopir: teks(j.Sopir),
      kernet: teks(j.Kernet),
      catatan: teks(j.Catatan),
      pesanan: daftar,
      setara: daftar.reduce((n, p) => n + setaraPesanan(p), 0),
    };
    k.rit.push(rit);
    k.setara += rit.setara;
  }

  const agenIds = [...new Set(pesanan.map((p) => p.agenId).filter((a): a is string => !!a))];
  const pin: PapanBalok["pin"] = {};
  if (agenIds.length) {
    const req = pool.request();
    const param = agenIds.map((a, i) => {
      req.input(`a${i}`, sql.VarChar(16), a);
      return `@a${i}`;
    });
    const r = await req.query(
      `SELECT AgenID, Latitude, Longitude FROM DashboardAgenLocation WHERE AgenID IN (${param.join(",")})`
    );
    for (const row of r.recordset as { AgenID: string; Latitude: number; Longitude: number }[]) {
      if (row.Latitude != null && row.Longitude != null) pin[row.AgenID] = { lat: Number(row.Latitude), lng: Number(row.Longitude) };
    }
  }

  const urut = [...kendaraan.values()].sort(
    (a, b) => Number(b.rit.length > 0) - Number(a.rit.length > 0) || a.nama.localeCompare(b.nama, "id")
  );
  return {
    tanggal: tanggalISO,
    kendaraan: urut,
    belumTerjadwal: pesanan.filter((p) => !terjadwal.has(p.id)).sort((a, b) => a.agen.localeCompare(b.agen, "id")),
    pin,
  };
}
