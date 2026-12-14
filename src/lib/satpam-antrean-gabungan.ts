// Antrean inspeksi aplikasi satpam, GABUNGAN semua PT yang dijaga satpam di
// gerbang yang sama (keputusan user 2026-12-14): jadwal Es Kristal tenant
// aktif + rit Es Balok PT_BALOK_SATPAM. Satpam tidak pindah PT.
//
// Es Balok hanya ikut untuk tenant Es Kristal bawaan (MKEsindo) — tenant
// SaaS lain (mis. demokristal) tidak menjaga gerbang PMPutra. Gangguan DB
// satu PT tidak mengosongkan antrean PT lain: dicatat di `galat`.
import { currentEskristalKode } from "@/lib/tenant-request";
import { eskristalKode } from "@/lib/tenant";
import { getSatpamInspectionList, getSatpamTimeline, type SatpamInspectionCard, type SatpamTimelineEntry } from "@/lib/queries/satpam-inspection";
import { getAntreanSatpamBalok, getRiwayatSatpamBalok, teksMuatanFisik } from "@/lib/queries/satpam-inspeksi-balok";
import { intiPlat, tanggalPapanBawaan } from "@/lib/papan-pengiriman-es-balok-handlers";
import { NAMA_PT_ESKRISTAL, PT_BALOK_SATPAM } from "@/lib/satpam-lintas-pt";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import { getLatestVehiclePositions } from "@/lib/queries/armada-gps";

export interface AntreanSatpam {
  cards: SatpamInspectionCard[];
  timeline: SatpamTimelineEntry[];
  /** Pesan per PT yang gagal dimuat. */
  galat: string[];
}


export async function ptBalokUntukSatpam(): Promise<(typeof PT_BALOK_SATPAM)[number][]> {
  return (await currentEskristalKode()) === eskristalKode() ? [...PT_BALOK_SATPAM] : [];
}

export async function getAntreanSatpam(businessDateISO: string): Promise<AntreanSatpam> {
  const kodeEk = await currentEskristalKode();
  const namaEk = NAMA_PT_ESKRISTAL[kodeEk] ?? kodeEk;
  const ptBalok = await ptBalokUntukSatpam();
  // Jendela Riwayat = jendela tanggal bisnis Es Kristal (ganti hari 14.00 WIB).
  const akhir = new Date(`${businessDateISO}T07:00:00Z`);
  const mulai = new Date(akhir.getTime() - 24 * 3600_000);
  const tanggalBalok = tanggalPapanBawaan();

  const [ek, ...balok] = await Promise.allSettled([
    Promise.all([getSatpamInspectionList(businessDateISO), getSatpamTimeline(businessDateISO)]),
    ...ptBalok.map((pt) => Promise.all([getAntreanSatpamBalok(pt.kode, tanggalBalok), getRiwayatSatpamBalok(pt.kode, mulai, akhir)])),
  ]);

  const cards: SatpamInspectionCard[] = [];
  const timeline: SatpamTimelineEntry[] = [];
  const galat: string[] = [];
  if (ek.status === "fulfilled") {
    cards.push(...ek.value[0].map((c) => ({ ...c, pt: kodeEk, ptNama: namaEk })));
    timeline.push(...ek.value[1].map((t) => ({ ...t, pt: kodeEk, ptNama: namaEk })));
  } else {
    console.error("[satpam] antrean Es Kristal gagal:", ek.reason);
    galat.push(`Antrean ${namaEk} gagal dimuat.`);
  }

  balok.forEach((hasil, i) => {
    const pt = ptBalok[i];
    if (hasil.status === "rejected") {
      console.error(`[satpam] antrean ${pt.kode} gagal:`, hasil.reason);
      galat.push(`Antrean ${pt.nama} gagal dimuat.`);
      return;
    }
    const [antrean, riwayat] = hasil.value;
    const dasar = { pt: pt.kode, ptNama: pt.nama, jadwalId: 0, armadaNama: "", vehicleNo: null, qty10KG: 0, qty5KG: 0, qtyRetur10KG: 0, qtyRetur5KG: 0, hasCheck: false, adaGps: false };
    for (const r of antrean.berangkat) {
      cards.push({
        ...dasar,
        ritId: r.ritId,
        armadaNama: r.plat,
        driverName: [r.sopir, r.kernet].filter(Boolean).join(" & ") || null,
        jamJadwal: `${tanggalBalok}T00:00:00+07:00`,
        jamEstimasiKedatangan: null,
        tanpaJam: true,
        chipQty: [
          { label: "Balok Kecil", nilai: r.muatan.kecil },
          { label: "Balok Besar", nilai: r.muatan.besar },
        ].filter((c) => c.nilai > 0),
        teksQty: teksMuatanFisik(r.muatan),
        nomorRit: r.nomor,
        lokasiTerjauh: r.lokasiTerjauh,
        hangus: r.hangus,
        // Es Balok tidak punya status Draft/Terbit; selalu bisa diinspeksi.
        status: "Terbit",
        tipe: "BERANGKAT",
      });
    }
    for (const r of antrean.datang) {
      cards.push({
        ...dasar,
        ritId: r.ritId,
        armadaNama: r.plat,
        driverName: [r.sopir, r.kernet].filter(Boolean).join(" & ") || null,
        jamJadwal: r.berangkatPada ?? new Date().toISOString(),
        jamEstimasiKedatangan: null,
        tanpaJam: false,
        chipQty: r.muatanTercatat != null ? [{ label: "Balok saat berangkat", nilai: r.muatanTercatat }] : [],
        teksQty: "Muatan berangkat tidak tercatat",
        nomorRit: r.nomor,
        lokasiTerjauh: r.lokasiTerjauh,
        hangus: false,
        status: "Terbit",
        tipe: "DATANG",
      });
    }
    for (const t of riwayat) {
      timeline.push({
        pt: pt.kode,
        ptNama: pt.nama,
        ritId: t.ritId,
        vehicleCheckId: t.vehicleCheckId,
        jadwalId: 0,
        tipe: t.tipe,
        armadaNama: t.plat,
        vehicleNo: null,
        driverName: t.sopir,
        checkedAt: t.checkedAt,
        odometerKM: t.odometerKM,
      });
    }
  });

  // Es Kristal berjam dulu menurut jam; rit Es Balok tanpa jam di belakang
  // (urutan getAntreanSatpamBalok dipertahankan). Kedatangan: terbaru dulu.
  const waktu = (c: SatpamInspectionCard) => Date.parse(c.tipe === "DATANG" ? (c.jamEstimasiKedatangan ?? c.jamJadwal) : c.jamJadwal);
  const urutan = new Map(cards.map((c, i) => [c, i]));
  cards.sort((a, b) => {
    if (a.tipe !== b.tipe) return a.tipe === "BERANGKAT" ? -1 : 1;
    if (a.tipe === "DATANG") return waktu(b) - waktu(a);
    if (a.tanpaJam !== b.tanpaJam) return Number(a.tanpaJam) - Number(b.tanpaJam);
    if (a.tanpaJam) return urutan.get(a)! - urutan.get(b)!;
    return waktu(a) - waktu(b);
  });
  timeline.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));

  // Armada ber-GPS: plat ada di posisi GPS tersimpan PT itu (baca Postgres
  // saja, tanpa sinkron ke provider). intiPlat: alias SoloFleet sering diberi
  // catatan ("AE 9791 US (sblmnya 9802)"). Gagal → tombol Posisi disembunyikan.
  const kodePt = [...new Set(cards.map((c) => c.pt))];
  const platGps = await Promise.all(
    kodePt.map(async (kode) => {
      try {
        const posisi = await getLatestVehiclePositions(await perusahaanIdDari(kode));
        return [kode, new Set(posisi.map((p) => intiPlat(p.plateRaw)))] as const;
      } catch (err) {
        console.warn(`[satpam] daftar GPS ${kode} gagal:`, err instanceof Error ? err.message : err);
        return [kode, new Set<string>()] as const;
      }
    })
  );
  const gpsPerPt = new Map(platGps);
  for (const c of cards) {
    const plat = c.vehicleNo && c.vehicleNo !== c.armadaNama ? c.vehicleNo : c.armadaNama;
    c.adaGps = gpsPerPt.get(c.pt)?.has(intiPlat(plat)) ?? false;
  }
  return { cards, timeline, galat };
}
