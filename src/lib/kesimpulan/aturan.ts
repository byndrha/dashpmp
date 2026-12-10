// Aturan penilaian Kesimpulan Pengiriman: waktu, kendaraan, inspeksi,
// status akhir. Murni (tanpa I/O) supaya bisa diuji.
import { type AmbangKesimpulan, tingkatTiga } from "./ambang";
import type { CatatanDriver, Kesimpulan, MasukanKesimpulan, Temuan, Tingkat } from "./tipe";
import { jarakKeGarisM, jarakM } from "../klasifikasi-berhenti";
import { SINYAL_HILANG_MS, type CatatanPerjalanan } from "../analisis-jejak";
import { JENIS_FOTO_LABEL, JENIS_FOTO_LIST, LABEL_POSISI_BAN, psiAman, type JenisFotoKendaraan } from "../vehicle-check-types";

const MS_MENIT = 60_000;
const WIB_MS = 7 * 3_600_000;
// Health Check driver mulai berlaku 26 Nov 2026 (WIB); jadwal sebelumnya
// tidak dinilai.
const HEALTH_CHECK_MULAI_MS = Date.parse("2026-11-26T00:00:00+07:00");
// Satu jeda antar-titik ngebut dihitung paling lama segini — jeda lebih
// panjang (sampel jarang) tidak boleh menggelembungkan total menit ngebut.
const JEDA_NGEBUT_MAKS_MS = 5 * MS_MENIT;
// Tujuan "tidak didatangi" tidak dinilai bila garis lurus sebuah jeda
// sinyal GPS lewat dalam radius ini dari pin tujuan.
const RADIUS_SINYAL_TUJUAN_M = 1500;

type SinyalHilang = Extract<CatatanPerjalanan, { jenis: "sinyal_hilang" }>;
const sinyalHilang = (catatan: CatatanPerjalanan[] | undefined): SinyalHilang[] =>
  (catatan ?? []).filter((c): c is SinyalHilang => c.jenis === "sinyal_hilang");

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
  if (tunggu !== null && tunggu < 0) {
    hasil.push({
      kode: "tunggu_berangkat", bahasan: "waktu", tingkat: "tidak_dinilai", pihak: "info",
      judul: "Tunggu berangkat tidak dinilai — jam selesai muat tercatat sesudah jam berangkat",
    });
  } else if (tunggu !== null) {
    hasil.push({
      kode: "tunggu_berangkat",
      bahasan: "waktu",
      tingkat: tingkatTiga(tunggu, a.tungguBerangkatMnt),
      pihak: "driver",
      judul: `Berangkat ${tunggu} menit setelah selesai muat (${jamWib(j.selesaiMuat!)})`,
    });
  }

  const muat = selisihMnt(j.mulaiMuat, j.selesaiMuat);
  if (muat !== null && muat < 0) {
    hasil.push({
      kode: "lama_muat", bahasan: "waktu", tingkat: "tidak_dinilai", pihak: "info",
      judul: "Lama muat tidak dinilai — jam selesai muat tercatat sebelum jam mulai muat",
    });
  } else if (muat !== null) {
    hasil.push({
      kode: "lama_muat",
      bahasan: "waktu",
      tingkat: tingkatTiga(muat, a.lamaMuatMnt),
      pihak: "muat",
      judul: `Muat berlangsung ${muat} menit (${jamWib(j.mulaiMuat!)}-${jamWib(j.selesaiMuat!)})`,
    });
  }

  if (j.tiba?.sumber === "OTOMATIS") {
    // Tiba otomatis = dicatat saat Cek Berangkat berikutnya, bukan jam tiba
    // sebenarnya — tidak boleh dipakai menilai keterlambatan driver.
    hasil.push({
      kode: "tiba_telat", bahasan: "waktu", tingkat: "tidak_dinilai", pihak: "info",
      judul: "Waktu tiba otomatis, tidak dinilai",
    });
  } else if (j.tiba) {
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

  // Health Check — baru dinilai setelah berangkat; gagal dimuat = tidak dinilai.
  const hc = m.healthCheck;
  let hcTingkat: Tingkat | null;
  let hcJudul = "";
  if (!m.jadwal.berangkat) {
    hcTingkat = null;
  } else if (m.healthCheckGagalDimuat) {
    hcTingkat = "tidak_dinilai";
    hcJudul = "Health Check gagal dimuat — tidak dinilai";
  } else if (m.adaDriver === false) {
    hcTingkat = "tidak_dinilai";
    hcJudul = "Jadwal tanpa driver — Health Check tidak dinilai";
  } else if (!(Date.parse(m.jadwal.jamJadwal) >= HEALTH_CHECK_MULAI_MS)) {
    hcTingkat = "tidak_dinilai";
    hcJudul = "Jadwal sebelum Health Check berlaku (26 Nov 2026) — tidak dinilai";
  } else if (hc && hc.lolos) {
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
  if (hcTingkat) {
    hasil.push({
      kode: "health_check", bahasan: "kendaraan", tingkat: hcTingkat,
      pihak: hcTingkat === "tidak_dinilai" ? "info" : "driver", judul: hcJudul,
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

/**
 * Inspeksi kendaraan oleh satpam (Cek Berangkat & Cek Datang): ada/tidaknya
 * cek, kelengkapan foto, hitungan muatan, BBM, tekanan ban, odometer, dan
 * catatan satpam.
 */
export function nilaiInspeksi(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const hasil: Temuan[] = [];
  const cb = m.cekBerangkat;
  const cd = m.cekDatang;

  // Cek Berangkat wajib sebelum armada berangkat.
  if (cb) {
    hasil.push({
      kode: "cek_berangkat", bahasan: "inspeksi", tingkat: "baik", pihak: "satpam",
      judul: `Cek Berangkat dicatat pukul ${jamWib(cb.checkedAt)}`,
    });
  } else if (m.jadwal.berangkat) {
    hasil.push({
      kode: "cek_berangkat", bahasan: "inspeksi", tingkat: "masalah", pihak: "satpam",
      judul: "Armada berangkat tanpa Cek Berangkat",
    });
  }

  // Foto wajib per cek. Foto tekanan ban hanya diminta pada Cek Berangkat
  // yang mencatat tekanan ban (cek sebelum fitur itu tidak punya).
  for (const c of [cb, cd]) {
    if (!c) continue;
    const wajib: JenisFotoKendaraan[] =
      c.tipe === "BERANGKAT" && c.tekananBan.length > 0 ? [...JENIS_FOTO_LIST, "TEKANAN_BAN"] : JENIS_FOTO_LIST;
    const ada = new Set(c.photos.map((f) => f.jenisFoto));
    const kurang = wajib.filter((j) => !ada.has(j));
    const nama = c.tipe === "BERANGKAT" ? "Cek Berangkat" : "Cek Datang";
    hasil.push({
      kode: "foto_inspeksi", bahasan: "inspeksi", tingkat: kurang.length > 0 ? "perhatian" : "baik", pihak: "satpam",
      judul:
        kurang.length > 0
          ? `${nama} kurang ${kurang.length} foto (${kurang.map((j) => JENIS_FOTO_LABEL[j]).join(", ")})`
          : `Foto ${nama} lengkap (${wajib.length})`,
    });
  }

  // Hitungan muatan satpam saat Cek Berangkat vs rencana muatan jadwal.
  if (cb) {
    // Kantong 5 KG dihitung setengah (rencana bisa x,5) sedangkan hitungan
    // satpam bilangan bulat — selisih < 1 kantong dianggap sesuai.
    const beda = cb.muatanQty - m.jadwal.muatan;
    const sesuai = Math.abs(beda) < 1;
    const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
    hasil.push({
      kode: "muatan_cek", bahasan: "inspeksi", tingkat: sesuai ? "baik" : "perhatian", pihak: "muat",
      judul: sesuai
        ? `Hitungan muatan satpam sesuai rencana (${angka(cb.muatanQty)} kantong)`
        : `Hitungan muatan satpam ${angka(cb.muatanQty)} kantong, rencana ${angka(m.jadwal.muatan)} (${beda > 0 ? "+" : ""}${angka(beda)})`,
      rincian: sesuai ? undefined : "Bila tujuan diubah setelah Cek Berangkat, selisih ini bisa berasal dari perubahan itu.",
    });
  }

  // BBM saat berangkat
  if (cb && cb.fuelBar <= a.bbmBerangkatBar) {
    hasil.push({
      kode: "bbm_berangkat", bahasan: "inspeksi", tingkat: "perhatian", pihak: "driver",
      judul: `Berangkat dengan BBM ${cb.fuelBar} bar`,
    });
  }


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
      bahasan: "inspeksi",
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
      bahasan: "inspeksi",
      tingkat: "info",
      pihak: "info",
      judul: `BBM saat datang tinggal ${m.cekDatang.fuelBar} bar, perlu isi`,
    });
  }

  const tiba = m.jadwal.tiba;
  if (tiba && tiba.sumber !== "INSPEKSI") {
    hasil.push({
      kode: "tiba_tanpa_inspeksi",
      bahasan: "inspeksi",
      tingkat: "perhatian",
      pihak: "satpam",
      judul:
        tiba.sumber === "OTOMATIS"
          ? "Tiba tercatat otomatis, tanpa Cek Datang"
          : "Tiba dicatat lewat tombol Tiba, tanpa Cek Datang",
    });
  }

  // Selisih odometer vs jarak GPS (butuh kedua odometer dan jejak)
  const odoMundur = !!(cb && cd && cd.odometerKM < cb.odometerKM);
  if (odoMundur) {
    hasil.push({
      kode: "odometer_mundur", bahasan: "inspeksi", tingkat: "perhatian", pihak: "satpam",
      judul: `Odometer Cek Datang (${cd!.odometerKM.toLocaleString("id-ID")} km) lebih kecil dari Cek Berangkat (${cb!.odometerKM.toLocaleString("id-ID")} km)`,
      rincian: "Kemungkinan salah ketik saat inspeksi.",
    });
  }

  // Catatan satpam umumnya rutin ("aman, retur nihil") — ditampilkan sebagai
  // info, tidak memengaruhi status.
  if (cd?.remark?.trim()) {
    hasil.push({
      kode: "catatan_satpam", bahasan: "inspeksi", tingkat: "info", pihak: "info",
      judul: "Catatan satpam saat Cek Datang",
      rincian: cd.remark.trim(),
    });
  }

  if (!odoMundur && m.cekBerangkat && m.cekDatang && m.jejak && m.jejak.titik.length > 1) {
    let meter = 0;
    for (let i = 1; i < m.jejak.titik.length; i++) {
      const [lat1, lng1] = m.jejak.titik[i - 1];
      const [lat2, lng2] = m.jejak.titik[i];
      meter += jarakM({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
    }
    const gpsKm = meter / 1000;
    const odoKm = m.cekDatang.odometerKM - m.cekBerangkat.odometerKM;
    if (gpsKm > 0 && sinyalHilang(m.jejak.analisis?.catatan).length > 0) {
      // Jarak GPS kurang selama sinyal hilang — perbandingan tidak adil.
      hasil.push({
        kode: "selisih_km", bahasan: "inspeksi", tingkat: "tidak_dinilai", pihak: "info",
        judul: `Selisih odometer tidak dinilai — sinyal GPS hilang, jarak GPS (${Math.round(gpsKm)} km) tidak lengkap`,
      });
    } else if (gpsKm > 0) {
      const persen = (Math.abs(odoKm - gpsKm) / gpsKm) * 100;
      const lewat = persen > a.selisihKmPersen;
      hasil.push({
        kode: "selisih_km",
        bahasan: "inspeksi",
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

/**
 * Menit sebuah berhenti yang TIDAK tertutup catatan driver. Istirahat dan BBM
 * menutup selama rentangnya (selesai null = berlangsung sampai `sekarang`,
 * tanpa `sekarang` dianggap menutup sampai berhenti usai). SOS/Kendala
 * (satu titik waktu) yang jatuh di dalam berhenti menjelaskan seluruh berhenti.
 */
export function menitTakTertutup(
  b: { mulai: string; selesai: string },
  catatan: CatatanDriver,
  sekarang?: string
): number {
  return Math.round(msTakTertutup(b, catatan, sekarang) / MS_MENIT);
}

/** Seperti menitTakTertutup, dalam milidetik tanpa pembulatan. */
function msTakTertutup(
  b: { mulai: string; selesai: string },
  catatan: CatatanDriver,
  sekarang?: string
): number {
  const s = Date.parse(b.mulai);
  const e = Date.parse(b.selesai);
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return 0;
  const batasTerbuka = sekarang ? Date.parse(sekarang) : Infinity;

  if (catatan.sos.some((x) => {
    const w = Date.parse(x.waktu);
    return w >= s && w <= e;
  })) return 0;

  const rentang: [number, number][] = [];
  for (const r of [...catatan.istirahat, ...catatan.bbm]) {
    const a = Date.parse(r.mulai);
    const z = r.selesai ? Date.parse(r.selesai) : batasTerbuka;
    if (Number.isNaN(a) || Number.isNaN(z)) continue;
    const lo = Math.max(a, s);
    const hi = Math.min(z, e);
    if (hi > lo) rentang.push([lo, hi]);
  }
  rentang.sort((x, y) => x[0] - y[0]);
  let tertutup = 0;
  let akhir = -Infinity;
  for (const [lo, hi] of rentang) {
    const mulai = Math.max(lo, akhir);
    if (hi > mulai) tertutup += hi - mulai;
    akhir = Math.max(akhir, hi);
  }
  return e - s - tertutup;
}

function nilaiNgebut(j: NonNullable<MasukanKesimpulan["jejak"]>, a: AmbangKesimpulan): Temuan {
  const { titik, waktu, kecepatan } = j;
  const cepat = (i: number) => (kecepatan[i] ?? 0) >= a.ngebutKmj && waktu[i] != null;
  let total = 0; // ms
  let puncak = 0;
  // Puncak masalah hanya bila ≥ 2 sampel BERUNTUN di atas ambang masalah
  // (satu sampel bisa lonjakan GPS).
  let puncakBeruntun = false;
  let fokus: Temuan["fokus"];
  let jumlah = 0;
  for (let i = 0; i < titik.length; i++) {
    if (!cepat(i)) continue;
    // Satu ruas ngebut berakhir saat kecepatan turun ATAU ada jeda sinyal
    // (≥ SINYAL_HILANG_MS): waktu tanpa data bukan waktu ngebut.
    let k = i;
    while (k + 1 < titik.length && cepat(k + 1) && waktu[k + 1]! - waktu[k]! < SINYAL_HILANG_MS) {
      total += Math.min(Math.max(0, waktu[k + 1]! - waktu[k]!), JEDA_NGEBUT_MAKS_MS);
      k++;
    }
    jumlah++;
    for (let p = i; p <= k; p++) {
      if ((kecepatan[p] ?? 0) > puncak) {
        puncak = kecepatan[p]!;
        fokus = { lat: titik[p][0], lng: titik[p][1] };
      }
      if (p < k && kecepatan[p]! >= a.ngebutMasalahKmj && kecepatan[p + 1]! >= a.ngebutMasalahKmj) puncakBeruntun = true;
    }
    i = k;
  }
  if (jumlah === 0) {
    return { kode: "ngebut", bahasan: "perilaku", tingkat: "baik", pihak: "driver", judul: `Tidak ada kecepatan ≥ ${a.ngebutKmj} km/j` };
  }
  const menit = total / MS_MENIT;
  const masalah = puncakBeruntun || menit >= a.ngebutMasalahMnt;
  return {
    kode: "ngebut",
    bahasan: "perilaku",
    tingkat: masalah ? "masalah" : "perhatian",
    pihak: "driver",
    judul: `Ngebut ${jumlah}x, puncak ${Math.round(puncak)} km/j, total ${Math.round(menit)} menit di atas ${a.ngebutKmj} km/j`,
    fokus,
  };
}

export function nilaiPerilaku(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const j = m.jejak;
  if (!j) {
    return [{
      kode: "tanpa_jejak", bahasan: "perilaku", tingkat: "tidak_dinilai", pihak: "info",
      judul: "Tidak ada jejak GPS, perilaku di jalan tidak dinilai",
    }];
  }
  const hasil: Temuan[] = [nilaiNgebut(j, a)];

  // Berhenti di luar pabrik/tujuan yang tak dijelaskan catatan driver.
  // Singgah yang diduga lokasi drop sebenarnya (kandidatDrop) adalah bongkar
  // di pin yang salah — sudah dilaporkan sebagai drop_meleset, bukan berhenti.
  const kandidat = j.analisis.berhenti.filter(
    (b) =>
      (b.jenis === "di_jalur" || b.jenis === "menyimpang") &&
      b.menit >= a.berhentiMinMnt &&
      !j.analisis.kandidatDrop.has(b.mulai)
  );
  let total = 0;
  let terbesar: { menit: number; lat: number; lng: number } | null = null;
  const rincian: string[] = [];
  for (const b of kandidat) {
    const menit = menitTakTertutup(b, m.catatan, m.sekarang);
    if (menit <= 0) continue;
    total += menit;
    rincian.push(`${jamWib(b.mulai)}-${jamWib(b.selesai)} (${menit} menit)`);
    if (!terbesar || menit > terbesar.menit) terbesar = { menit, lat: b.lat, lng: b.lng };
  }
  hasil.push({
    kode: "berhenti_tanpa_catatan",
    bahasan: "perilaku",
    tingkat: tingkatTiga(total, a.berhentiTanpaCatatanMnt),
    pihak: "driver",
    judul: total > 0 ? `Berhenti ${total} menit tanpa catatan Istirahat/BBM/SOS` : "Tidak ada berhenti tanpa catatan",
    rincian: rincian.length ? rincian.join("; ") : undefined,
    fokus: terbesar ? { lat: terbesar.lat, lng: terbesar.lng } : undefined,
  });

  // Keluar jalur yang bukan menuju drop mitra.
  if (!j.adaRencana) {
    hasil.push({
      kode: "keluar_jalur", bahasan: "perilaku", tingkat: "tidak_dinilai", pihak: "info",
      judul: "Rute rencana tidak tersedia — keluar jalur tidak dinilai",
    });
  } else {
    let keluarAda = false;
    for (const c of j.analisis.catatan) {
      if (c.jenis !== "keluar_jalur" || c.menujuDrop.length > 0) continue;
      keluarAda = true;
      // Jarak TAMBAHAN = tempuh di luar jalur − garis lurus masuk→keluar
      // (armada tetap harus menempuh jarak itu walau lewat jalan lain).
      const tambahKm = Math.max(0, c.tempuhM - jarakM(c.awal, c.akhir)) / 1000;
      // Menit yang tertutup catatan Istirahat/BBM/SOS tidak dihitung.
      const durasiAda = Date.parse(c.selesai) > Date.parse(c.mulai);
      const sisaMs = durasiAda ? msTakTertutup(c, m.catatan, m.sekarang) : null;
      const menit = sisaMs == null ? c.menit : Math.round(sisaMs / MS_MENIT);
      const rentang = `${jamWib(c.mulai)}-${jamWib(c.selesai)}`;
      if (sisaMs != null && sisaMs <= 0) {
        hasil.push({
          kode: "keluar_jalur", bahasan: "perilaku", tingkat: "info", pihak: "info",
          judul: `Keluar jalur ${rentang} tertutup catatan Istirahat/BBM/SOS`,
          fokus: { lat: c.lat, lng: c.lng },
        });
        continue;
      }
      const ringan = tambahKm < a.keluarJalurKm && menit <= a.keluarJalurMnt;
      hasil.push({
        kode: "keluar_jalur",
        bahasan: "perilaku",
        tingkat: ringan ? "perhatian" : "masalah",
        pihak: "driver",
        judul: `Keluar jalur, tambahan ${tambahKm.toFixed(1)} km selama ${menit} menit (${rentang})`,
        rincian:
          menit < c.menit
            ? `Tempuh ${(c.tempuhM / 1000).toFixed(1)} km; ${c.menit - menit} menit tertutup catatan Istirahat/BBM/SOS`
            : `Tempuh ${(c.tempuhM / 1000).toFixed(1)} km di luar jalur`,
        fokus: { lat: c.lat, lng: c.lng },
      });
    }
    if (!keluarAda) {
      hasil.push({ kode: "keluar_jalur", bahasan: "perilaku", tingkat: "baik", pihak: "driver", judul: "Tidak keluar jalur" });
    }
  }

  const aktual = j.analisis.urutanAktual;
  if (aktual) {
    hasil.push({
      kode: "urutan_beda",
      bahasan: "perilaku",
      tingkat: "info",
      pihak: "driver",
      judul: `Urutan kunjungan ${aktual.map((t) => `#${t.nomor}`).join(", ")} berbeda dari rencana`,
    });
  }

  // Jeda sinyal GPS: data tidak lengkap, bukan pelanggaran.
  const hilang = j.analisis.catatan.filter((c) => c.jenis === "sinyal_hilang");
  if (hilang.length > 0) {
    const menit = hilang.reduce((n, c) => n + c.menit, 0);
    hasil.push({
      kode: "sinyal_hilang",
      bahasan: "kelengkapan",
      tingkat: "tidak_dinilai",
      pihak: "info",
      judul: `Sinyal GPS hilang ${hilang.length}x (total ${menit} menit), data tidak lengkap`,
      rincian: hilang.map((c) => `${jamWib(c.mulai)}-${jamWib(c.selesai)} (${c.menit} menit)`).join("; "),
      fokus: { lat: hilang[0].lat, lng: hilang[0].lng },
    });
  }
  return hasil;
}

export function nilaiPengiriman(m: MasukanKesimpulan, a: AmbangKesimpulan): Temuan[] {
  const hasil: Temuan[] = [];

  if (m.jejak) {
    const hilang = sinyalHilang(m.jejak.analisis.catatan);
    const urut = [...m.jejak.analisis.masalahPerTujuan].sort(
      ([x], [y]) => (m.tujuan.find((t) => t.id === x)?.nomor ?? x) - (m.tujuan.find((t) => t.id === y)?.nomor ?? y)
    );
    for (const [id, daftar] of urut) {
      const t = m.tujuan.find((x) => x.id === id);
      const nama = t ? `#${t.nomor} ${t.nama}` : `tujuan ${id}`;
      for (const x of daftar) {
        switch (x.jenis) {
          case "tidak_didatangi": {
            const kendala = m.catatan.terkendala.find((k) => k.jadwalDetailId === id);
            // Jeda sinyal GPS yang garis lurusnya lewat dekat pin: armada bisa
            // saja singgah di sana tanpa terekam — tidak dinilai.
            const pin = t && t.lat != null && t.lng != null ? { lat: t.lat, lng: t.lng } : null;
            const sinyalDekat =
              !kendala &&
              pin != null &&
              hilang.some((c) => (jarakKeGarisM(pin, [c.awal, { lat: c.lat, lng: c.lng }]) ?? Infinity) <= RADIUS_SINYAL_TUJUAN_M);
            if (sinyalDekat) {
              hasil.push({
                kode: "tidak_didatangi", bahasan: "pengiriman", tingkat: "tidak_dinilai", pihak: "info",
                judul: `${nama} tidak dinilai — sinyal GPS hilang di sekitar tujuan`,
                fokus: { lat: x.lat, lng: x.lng },
              });
              break;
            }
            hasil.push({
              kode: "tidak_didatangi", bahasan: "pengiriman",
              tingkat: kendala ? "perhatian" : "masalah", pihak: "driver",
              judul: `${nama} tidak didatangi`,
              rincian: kendala ? `Terkendala: ${kendala.alasan}` : undefined,
              fokus: { lat: x.lat, lng: x.lng },
            });
            break;
          }
          case "hanya_melintas":
            hasil.push({
              kode: "hanya_melintas", bahasan: "pengiriman", tingkat: "perhatian", pihak: "driver",
              judul: `${nama} hanya dilewati tanpa singgah`,
              fokus: { lat: x.lat, lng: x.lng },
            });
            break;
          case "drop_meleset":
            hasil.push({
              kode: "drop_meleset", bahasan: "pengiriman", tingkat: "perhatian", pihak: "data_mitra",
              judul: `${nama}: singgah ${Math.round(x.jarakM)} m ke ${x.arah} dari pin, titik drop kemungkinan salah`,
              fokus: { lat: x.kandidat.lat, lng: x.kandidat.lng },
            });
            break;
          case "bongkar_lama":
            if (x.menit >= a.bongkarLamaMnt) {
              hasil.push({
                kode: "bongkar_lama", bahasan: "pengiriman", tingkat: "info", pihak: "info",
                judul: `${nama}: bongkar ${x.menit} menit`,
              });
            }
            break;
          case "pin_di_pabrik":
            hasil.push({
              kode: "pin_di_pabrik", bahasan: "pengiriman", tingkat: "perhatian", pihak: "data_mitra",
              judul: `${nama}: pin berada di area pabrik (${Math.round(x.jarakM)} m)`,
            });
            break;
        }
      }
    }
  }

  const { retur, muatan } = m.jadwal;
  if (muatan > 0) {
    const persen = (retur / muatan) * 100;
    hasil.push({
      kode: "retur", bahasan: "pengiriman", tingkat: tingkatTiga(persen, a.returPersen), pihak: "info",
      judul: retur > 0 ? `Retur ${retur} dari ${muatan} (${Math.round(persen)}%)` : "Tidak ada retur",
    });
  }
  return hasil;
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
    ...nilaiInspeksi(m, a),
  ];
  // Sort stabil: urutan asal dipertahankan dalam tingkat yang sama.
  const temuan = semua
    .map((t, i) => ({ t, i }))
    .sort((x, y) => URUTAN_TINGKAT.indexOf(x.t.tingkat) - URUTAN_TINGKAT.indexOf(y.t.tingkat) || x.i - y.i)
    .map((x) => x.t);
  return {
    status: m.jadwal.berangkat ? statusAkhir(temuan) : "belum_berangkat",
    sementara: m.jadwal.tiba == null,
    temuan,
  };
}
