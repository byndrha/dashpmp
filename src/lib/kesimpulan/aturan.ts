// Aturan penilaian Kesimpulan Pengiriman: waktu, kendaraan, kelengkapan,
// status akhir. Murni (tanpa I/O) supaya bisa diuji.
import { type AmbangKesimpulan, tingkatTiga } from "./ambang";
import type { Kesimpulan, MasukanKesimpulan, Temuan, Tingkat } from "./tipe";
import { jarakM } from "../klasifikasi-berhenti";
import { LABEL_POSISI_BAN, psiAman } from "../vehicle-check-types";

const MS_MENIT = 60_000;
const WIB_MS = 7 * 3_600_000;

/** Jam WIB "HH.MM" dari ISO (UTC); tidak bergantung zona waktu mesin. */
function jamWib(iso: string): string {
  const d = new Date(Date.parse(iso) + WIB_MS);
  return `${String(d.getUTCHours()).padStart(2, "0")}.${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Selisih menit (b - a), dibulatkan; null bila salah satu tak valid. */
function selisihMnt(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const x = Date.parse(a);
  const y = Date.parse(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return Math.round((y - x) / MS_MENIT);
}

export function nilaiWaktu(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const j = m.jadwal;
  const hasil: Temuan[] = [];

  const telat = selisihMnt(j.jamJadwal, j.berangkat);
  if (telat !== null) {
    const selesaiLewatJadwal = (selisihMnt(j.jamJadwal, j.selesaiMuat) ?? 0) > 0;
    const tingkat = tingkatTiga(telat, a.berangkatTelatMnt);
    hasil.push({
      kode: "berangkat_telat",
      bahasan: "waktu",
      tingkat,
      pihak: selesaiLewatJadwal ? "muat" : "driver",
      judul:
        telat > 0
          ? `Berangkat terlambat ${telat} menit dari jadwal ${jamWib(j.jamJadwal)}`
          : `Berangkat tepat waktu (jadwal ${jamWib(j.jamJadwal)})`,
    });
  }

  const tunggu = selisihMnt(j.selesaiMuat, j.berangkat);
  if (tunggu !== null) {
    hasil.push({
      kode: "tunggu_berangkat",
      bahasan: "waktu",
      tingkat: tingkatTiga(tunggu, a.tungguBerangkatMnt),
      pihak: "driver",
      judul: `Berangkat ${tunggu} menit setelah selesai muat (${jamWib(j.selesaiMuat!)})`,
    });
  }

  const muat = selisihMnt(j.mulaiMuat, j.selesaiMuat);
  if (muat !== null) {
    hasil.push({
      kode: "lama_muat",
      bahasan: "waktu",
      tingkat: tingkatTiga(muat, a.lamaMuatMnt),
      pihak: "muat",
      judul: `Muat berlangsung ${muat} menit (${jamWib(j.mulaiMuat!)}-${jamWib(j.selesaiMuat!)})`,
    });
  }

  if (j.tiba) {
    const tiba = selisihMnt(j.estimasiKembali, j.tiba.jam);
    if (tiba !== null) {
      hasil.push({
        kode: "tiba_telat",
        bahasan: "waktu",
        tingkat: tingkatTiga(tiba, a.tibaTelatMnt),
        pihak: "driver",
        judul:
          tiba > 0
            ? `Tiba ${tiba} menit lewat estimasi ${jamWib(j.estimasiKembali!)} (tiba ${jamWib(j.tiba.jam)})`
            : `Tiba sesuai estimasi ${jamWib(j.estimasiKembali!)} (tiba ${jamWib(j.tiba.jam)})`,
      });
    }
  }
  return hasil;
}

export function nilaiKendaraan(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const hasil: Temuan[] = [];

  // Health Check
  const hc = m.healthCheck;
  let hcTingkat: Tingkat;
  let hcJudul: string;
  if (hc && hc.lolos) {
    hcTingkat = "baik";
    hcJudul = "Health Check lolos sebelum berangkat";
  } else if (hc && hc.ambilAlih) {
    hcTingkat = "perhatian";
    hcJudul = "Health Check lolos dengan ambil alih kode";
  } else if (hc) {
    hcTingkat = "masalah";
    hcJudul = "Health Check tidak lolos";
  } else {
    hcTingkat = "masalah";
    hcJudul = "Tidak ada Health Check sebelum berangkat";
  }
  hasil.push({ kode: "health_check", bahasan: "kendaraan", tingkat: hcTingkat, pihak: "driver", judul: hcJudul });

  // Tekanan ban: kekurangan terbesar dari psiAman (Cek Berangkat; cadangan Cek Datang).
  const ban = m.cekBerangkat?.tekananBan?.length
    ? m.cekBerangkat.tekananBan
    : (m.cekDatang?.tekananBan ?? []);
  if (ban.length > 0) {
    let terburuk = ban[0];
    let kurang = -Infinity;
    for (const b of ban) {
      const aman = psiAman(m.jumlahBan, b.posisi);
      const persen = ((aman - b.psi) / aman) * 100;
      if (persen > kurang) {
        kurang = persen;
        terburuk = b;
      }
    }
    const persen = Math.max(0, Math.round(kurang));
    const aman = psiAman(m.jumlahBan, terburuk.posisi);
    hasil.push({
      kode: "tekanan_ban",
      bahasan: "kendaraan",
      tingkat: tingkatTiga(Math.max(0, kurang), a.banKurangPersen),
      pihak: "driver",
      judul:
        persen > 0
          ? `Tekanan ban kurang ${persen}% (${LABEL_POSISI_BAN[terburuk.posisi]} ${terburuk.psi} psi, aman ${aman} psi)`
          : "Tekanan ban semua sesuai patokan",
    });
  }

  // BBM saat datang
  if (m.cekDatang && m.cekDatang.fuelBar <= a.bbmDatangBar) {
    hasil.push({
      kode: "bbm_datang",
      bahasan: "kendaraan",
      tingkat: "info",
      pihak: "info",
      judul: `BBM saat datang tinggal ${m.cekDatang.fuelBar} bar, perlu isi`,
    });
  }

  // Muatan melebihi kapasitas
  const { muatan, kapasitas } = m.jadwal;
  if (kapasitas !== null && kapasitas > 0) {
    hasil.push({
      kode: "muatan_lebih",
      bahasan: "kendaraan",
      tingkat: muatan > kapasitas ? "perhatian" : "baik",
      pihak: "muat",
      judul:
        muatan > kapasitas
          ? `Muatan ${muatan} melebihi kapasitas ${kapasitas}`
          : `Muatan ${muatan} dalam kapasitas ${kapasitas}`,
    });
  }
  return hasil;
}

export function nilaiKelengkapan(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const hasil: Temuan[] = [];

  const tiba = m.jadwal.tiba;
  if (tiba && tiba.sumber !== "INSPEKSI") {
    hasil.push({
      kode: "tiba_tanpa_inspeksi",
      bahasan: "kelengkapan",
      tingkat: "perhatian",
      pihak: "satpam",
      judul:
        tiba.sumber === "OTOMATIS"
          ? "Tiba tercatat otomatis, tanpa Cek Datang"
          : "Tiba dicatat lewat tombol Tiba, tanpa Cek Datang",
    });
  }

  // Selisih odometer vs jarak GPS (butuh kedua odometer dan jejak)
  if (m.cekBerangkat && m.cekDatang && m.jejak && m.jejak.titik.length > 1) {
    let meter = 0;
    for (let i = 1; i < m.jejak.titik.length; i++) {
      const [lat1, lng1] = m.jejak.titik[i - 1];
      const [lat2, lng2] = m.jejak.titik[i];
      meter += jarakM({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
    }
    const gpsKm = meter / 1000;
    if (gpsKm > 0) {
      const odoKm = m.cekDatang.odometerKM - m.cekBerangkat.odometerKM;
      const persen = (Math.abs(odoKm - gpsKm) / gpsKm) * 100;
      const lewat = persen > a.selisihKmPersen;
      hasil.push({
        kode: "selisih_km",
        bahasan: "kelengkapan",
        tingkat: lewat ? "perhatian" : "baik",
        pihak: "satpam",
        judul: lewat
          ? `Odometer ${Math.round(odoKm)} km beda ${Math.round(persen)}% dari jarak GPS ${Math.round(gpsKm)} km`
          : `Odometer ${Math.round(odoKm)} km sesuai jarak GPS ${Math.round(gpsKm)} km`,
      });
    }
  }
  return hasil;
}

// Diisi di Task 3.
export function nilaiPerilaku(_m: MasukanKesimpulan, _a: AmbangKesimpulan): Temuan[] {
  return [];
}
export function nilaiPengiriman(_m: MasukanKesimpulan, _a: AmbangKesimpulan): Temuan[] {
  return [];
}

const URUTAN_TINGKAT: Tingkat[] = ["masalah", "perhatian", "info", "tidak_dinilai", "baik"];

export function statusAkhir(temuan: Temuan[]): Kesimpulan["status"] {
  if (temuan.some((t) => t.tingkat === "masalah")) return "bermasalah";
  if (temuan.some((t) => t.tingkat === "perhatian")) return "perlu_perhatian";
  return "baik";
}

export function nilaiKesimpulan(m: MasukanKesimpulan, a: AmbangKesimpulan): Kesimpulan {
  const semua = [
    ...nilaiWaktu(m, a),
    ...nilaiPerilaku(m, a),
    ...nilaiPengiriman(m, a),
    ...nilaiKendaraan(m, a),
    ...nilaiKelengkapan(m, a),
  ];
  // Sort stabil: urutan asal dipertahankan dalam tingkat yang sama.
  const temuan = semua
    .map((t, i) => ({ t, i }))
    .sort((x, y) => URUTAN_TINGKAT.indexOf(x.t.tingkat) - URUTAN_TINGKAT.indexOf(y.t.tingkat) || x.i - y.i)
    .map((x) => x.t);
  return { status: statusAkhir(temuan), sementara: m.jadwal.tiba == null, temuan };
}
