// Saran alamat baku (Kabupaten/Kota → Kecamatan → Desa) dari teks alamat
// mitra yang tidak standar. Wilayah ERP Es Balok berisi campuran nama
// kabupaten (PONOROGO), kecamatan (MAOSPATI), desa/tempat (PRIGI, POPOH),
// bahkan singkatan (JOGJA); kolom Alamat sering hanya satu nama. Fungsi ini
// mencocokkan potongan teks ke data Kemendagri (src/data/wilayah-jawa.json)
// lalu memilih kombinasi paling masuk akal. Murni — dites di
// src/lib/__tests__/perbaiki-alamat.test.ts.

export interface DataWilayah {
  /** [kode, nama, kodeProvinsi] */
  kab: [string, string, string][];
  /** [kode, idxKab, nama] */
  kec: [string, number, string][];
  /** [idxKec, nama] */
  desa: [number, string][];
}

export interface SaranAlamat {
  kabupaten: string; // "Kabupaten Magetan" / "Kota Madiun"
  /** Kecamatan hanya diduga dari nama kabupaten (mis. PACITAN → Kec. Pacitan). */
  kecamatanDugaan: boolean;
  /** Nama pembanding untuk mencocokkan Wilayah ERP ("MAGETAN"). */
  kabupatenKunci: string;
  kecamatan: string | null;
  desa: string | null;
  skor: number;
  alasan: string[];
}

export interface HasilSaranAlamat {
  terbaik: SaranAlamat | null;
  yakin: "tinggi" | "sedang" | "rendah";
  /** Kandidat lain (termasuk terbaik di urutan pertama), maks 6. */
  kandidat: SaranAlamat[];
}

// Nama tempat populer yang bukan nama wilayah administratif.
const ALIAS: Record<string, { kab: string; kec?: string; desa?: string }> = {
  JOGJA: { kab: "KOTAYOGYAKARTA" },
  JOGJAKARTA: { kab: "KOTAYOGYAKARTA" },
  YOGYA: { kab: "KOTAYOGYAKARTA" },
  YOGYAKARTA: { kab: "KOTAYOGYAKARTA" },
  POPOH: { kab: "KABUPATENTULUNGAGUNG", kec: "BESUKI", desa: "BESOLE" },
  CARUBAN: { kab: "KABUPATENMADIUN", kec: "MEJAYAN" },
  GLONDONG: { kab: "KABUPATENTUBAN", kec: "TAMBAKBOYO", desa: "GLONDONGGEDE" },
};

// Kata penanda yang dibuang dari teks sebelum dicocokkan.
const PENANDA = new Set([
  "KAB", "KABUPATEN", "KOTA", "KOT", "KEC", "KECAMATAN", "DESA", "DS", "KEL", "KELURAHAN", "DUSUN", "DSN", "DK",
  "DUKUH", "RT", "RW", "JL", "JLN", "JALAN", "NO", "TPI", "PANTAI", "PASAR", "PS", "PELABUHAN", "GANG", "GG",
]);
// Kata arah/umum: tidak boleh berdiri sendiri sebagai nama desa (terlalu banyak
// desa bernama ini), tetapi tetap boleh cocok sebagai kecamatan (mis. Kec. Barat, Magetan).
const UMUM = new Set(["UTARA", "SELATAN", "BARAT", "TIMUR", "TENGAH", "KULON", "WETAN", "LOR", "KIDUL", "KRAJAN", "BARU", "LAMA"]);

/** Kunci pembanding: huruf besar, hanya A–Z/0–9, tanpa spasi. */
export function kunciNama(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** "Kabupaten Madiun"/"Kota Madiun" → "MADIUN" (sama dengan pembanding Wilayah ERP). */
export function kunciKabupaten(nama: string): string {
  return kunciNama(nama.replace(/^\s*(kabupaten|kab\.?|kota)\s+/i, ""));
}

function kata(teks: string): string[] {
  return teks
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((k) => k && !PENANDA.has(k) && !/^\d+$/.test(k));
}

/** Semua frasa 1–3 kata berurutan, sebagai kunci tanpa spasi. */
function frasa(teks: string): { kunci: string; panjang: number }[] {
  const k = kata(teks);
  const hasil: { kunci: string; panjang: number }[] = [];
  for (let n = 3; n >= 1; n--) {
    for (let i = 0; i + n <= k.length; i++) hasil.push({ kunci: k.slice(i, i + n).join(""), panjang: n });
  }
  return hasil;
}

export interface IndeksWilayah {
  data: DataWilayah;
  kab: Map<string, number[]>; // kunci tanpa awalan → idx
  kabPenuh: Map<string, number>; // "KABUPATENMADIUN" → idx
  kec: Map<string, number[]>;
  desa: Map<string, number[]>; // kunci → idx baris desa
}

export function bangunIndeks(data: DataWilayah): IndeksWilayah {
  const tambah = (m: Map<string, number[]>, k: string, i: number) => {
    const a = m.get(k);
    if (a) a.push(i);
    else m.set(k, [i]);
  };
  const kab = new Map<string, number[]>();
  const kabPenuh = new Map<string, number>();
  data.kab.forEach(([, nama], i) => {
    tambah(kab, kunciKabupaten(nama), i);
    kabPenuh.set(kunciNama(nama), i);
  });
  const kec = new Map<string, number[]>();
  data.kec.forEach(([, , nama], i) => tambah(kec, kunciNama(nama), i));
  const desa = new Map<string, number[]>();
  data.desa.forEach(([, nama], i) => tambah(desa, kunciNama(nama), i));
  return { data, kab, kabPenuh, kec, desa };
}

interface Kombinasi {
  kab: number;
  kec: number | null;
  desa: number | null;
  skor: number;
  alasan: string[];
  /** ≥2 bukti independen, atau kecamatan/desa = seluruh isi satu teks. */
  kuat: boolean;
}

/**
 * @param teks       Potongan teks alamat mitra, urut dari paling spesifik
 *                   (mis. [Alamat, Kecamatan, nama Wilayah ERP]).
 * @param preferensi Kabupaten yang dilayani PT ini (preferensiDariWilayah) —
 *                   pemecah seri saat nama sama ada di beberapa kabupaten.
 */
export interface PreferensiKabupaten {
  /** Kabupaten yang namanya langsung dipakai sebagai Wilayah ERP PT. */
  utama: Set<string>;
  /** Kabupaten turunan dari nama kecamatan unik (lebih lemah). */
  turunan: Set<string>;
}

export function sarankanAlamat(indeks: IndeksWilayah, teks: (string | null | undefined)[], preferensi: PreferensiKabupaten): HasilSaranAlamat {
  const { data } = indeks;
  const kabNamed = new Map<number, string>(); // idx → frasa
  const kecNamed = new Map<number, string>();
  const desaNamed = new Map<number, string>();
  // Frasa dari teks pertama (paling spesifik, mis. kolom Alamat) — diutamakan
  // di atas nama Wilayah ERP yang sering hanya nama kota terdekat.
  const dariUtama = new Set<string>();
  // Teks yang SELURUHNYA satu nama (mis. Alamat "SARANG") — bukti kuat;
  // kata yang hanya potongan teks lebih panjang ("KEDUNG MIRI" → MIRI) lemah.
  const utuh = new Set<string>();
  const alasanAlias: string[] = [];
  const set = (m: Map<number, string>, i: number, k: string) => {
    if (!m.has(i)) m.set(i, k);
  };

  for (const [urutan, t] of teks.entries()) {
    if (!t || !t.trim()) continue;
    utuh.add(kata(t).join(""));
    for (const { kunci, panjang } of frasa(t)) {
      if (urutan === 0) dariUtama.add(kunci);
      if (kunci.length < 3) continue;
      const alias = ALIAS[kunci];
      if (alias) {
        const ik = indeks.kabPenuh.get(alias.kab);
        if (ik != null) {
          set(kabNamed, ik, kunci);
          if (alias.kec) {
            const ic = (indeks.kec.get(alias.kec) ?? []).find((i) => data.kec[i][1] === ik);
            if (ic != null) {
              set(kecNamed, ic, kunci);
              if (alias.desa) {
                const id = (indeks.desa.get(alias.desa) ?? []).find((i) => data.desa[i][0] === ic);
                if (id != null) set(desaNamed, id, `${kunci}#desa`);
              }
            }
          }
          alasanAlias.push(`"${kunci}" dikenal sebagai ${data.kab[ik][1]}`);
        }
        continue;
      }
      for (const i of indeks.kab.get(kunci) ?? []) set(kabNamed, i, kunci);
      for (const i of indeks.kec.get(kunci) ?? []) set(kecNamed, i, kunci);
      if (panjang > 1 || !UMUM.has(kunci)) {
        if (kunci.length >= 4) for (const i of indeks.desa.get(kunci) ?? []) set(desaNamed, i, kunci);
      }
    }
  }

  const kombinasi = new Map<string, Kombinasi>();
  const prefBonus = (ik: number) => {
    const k = kunciKabupaten(data.kab[ik][1]);
    return preferensi.utama.has(k) ? 2.5 : preferensi.turunan.has(k) ? 0.5 : 0;
  };
  function catat(kab: number, kec: number | null, desa: number | null) {
    const alasan: string[] = [];
    let skor = 0;
    const fKab = kabNamed.get(kab);
    const fKec = kec != null ? kecNamed.get(kec) : undefined;
    let fDesa = desa != null ? desaNamed.get(desa) : undefined;
    // Satu kata tidak dihitung dua kali: desa bernama sama dengan kecamatannya
    // dari frasa yang sama (MAOSPATI) bukan bukti tambahan → desa diabaikan.
    if (fDesa && fDesa === fKec) {
      desa = null;
      fDesa = undefined;
    }
    if (fKab) {
      skor += 3;
      alasan.push(`${data.kab[kab][1]} disebut`);
    }
    if (fKec) {
      // Kecamatan yang namanya sama dengan kabupaten dan berasal dari frasa
      // yang sama (PACITAN) hanya dugaan "kecamatan kota", bukan bukti.
      const lemah = fKec === fKab;
      skor += lemah ? 0.5 : 2.5;
      if (dariUtama.has(fKec) && !lemah) skor += 1;
      alasan.push(lemah ? `Kec. ${data.kec[kec!][2]} (dugaan, sama dengan nama kabupaten)` : `Kec. ${data.kec[kec!][2]} disebut`);
    }
    if (fDesa) {
      skor += 1.5;
      if (dariUtama.has(fDesa)) skor += 1;
      alasan.push(`Desa ${data.desa[desa!][1]} disebut`);
    }
    const pb = prefBonus(kab);
    if (pb) {
      skor += pb;
      alasan.push("wilayah layanan PT");
    }
    // Kota vs Kabupaten bernama sama (Madiun): kabupaten diutamakan bila
    // tidak ada kecamatan yang memastikan.
    if (kec == null && /^Kota /.test(data.kab[kab][1])) skor -= 0.5;
    const kunci = `${kab}|${kec ?? ""}|${desa ?? ""}`;
    const lama = kombinasi.get(kunci);
    if (kec != null && fKec && fKec === fKab) {
      // tandai agar tingkat keyakinan tidak "tinggi" hanya karena dugaan ini
      alasan.push("~dugaan");
    }
    const lemahKec = fKec != null && fKec === fKab;
    const bukti = [fKab, lemahKec ? undefined : fKec, fDesa].filter(Boolean).length;
    const kuat = bukti >= 2 || [lemahKec ? undefined : fKec, fDesa].some((f) => f != null && utuh.has(f.replace(/#desa$/, "")));
    if (!lama || lama.skor < skor) kombinasi.set(kunci, { kab, kec, desa, skor, alasan, kuat });
  }
  for (const id of desaNamed.keys()) {
    const ic = data.desa[id][0];
    catat(data.kec[ic][1], ic, id);
  }
  for (const ic of kecNamed.keys()) catat(data.kec[ic][1], ic, null);
  for (const ik of kabNamed.keys()) catat(ik, null, null);

  const kuatPer = new Map<string, boolean>();
  const urut = [...kombinasi.values()].sort((a, b) => b.skor - a.skor || spesifik(b) - spesifik(a));
  const kandidat: SaranAlamat[] = [];
  const sudah = new Set<string>();
  for (const k of urut) {
    const s = keSaran(data, k, alasanAlias);
    const id = `${s.kabupaten}|${s.kecamatan ?? ""}|${s.desa ?? ""}`;
    if (sudah.has(id)) continue;
    sudah.add(id);
    kuatPer.set(id, k.kuat);
    kandidat.push(s);
    if (kandidat.length >= 6) break;
  }
  const terbaik = kandidat[0] ?? null;
  let yakin: HasilSaranAlamat["yakin"] = "rendah";
  if (terbaik) {
    const kedua = kandidat.find((k) => k.kabupaten !== terbaik.kabupaten || k.kecamatan !== terbaik.kecamatan);
    const selisih = kedua ? terbaik.skor - kedua.skor : Infinity;
    const dugaan = terbaik.kecamatanDugaan;
    const kuat = kuatPer.get(`${terbaik.kabupaten}|${terbaik.kecamatan ?? ""}|${terbaik.desa ?? ""}`) ?? false;
    if (terbaik.kecamatan && !dugaan && kuat && selisih >= 1.5) yakin = "tinggi";
    else if (terbaik.kecamatan || selisih >= 1.5) yakin = "sedang";
  }
  return { terbaik, yakin, kandidat };
}

function spesifik(k: Kombinasi): number {
  return (k.kec != null ? 1 : 0) + (k.desa != null ? 1 : 0);
}

function keSaran(data: DataWilayah, k: Kombinasi, alasanAlias: string[]): SaranAlamat {
  const kabupaten = data.kab[k.kab][1];
  return {
    kabupaten,
    kabupatenKunci: kunciKabupaten(kabupaten),
    kecamatanDugaan: k.alasan.includes("~dugaan"),
    kecamatan: k.kec != null ? data.kec[k.kec][2] : null,
    desa: k.desa != null ? data.desa[k.desa][1] : null,
    skor: k.skor,
    alasan: [...alasanAlias.filter((a) => a.includes(kabupaten)), ...k.alasan.filter((a) => a !== "~dugaan")],
  };
}

/**
 * Kunci kabupaten wilayah layanan PT, diturunkan dari daftar nama Wilayah ERP
 * PT itu sendiri: nama yang langsung nama kabupaten, plus kabupaten dari nama
 * yang cocok dengan tepat SATU kecamatan (mis. MAOSPATI → Magetan).
 */
export function preferensiDariWilayah(indeks: IndeksWilayah, namaWilayah: string[]): PreferensiKabupaten {
  const utama = new Set<string>();
  const turunan = new Set<string>();
  for (const nama of namaWilayah) {
    const k = kunciNama(nama);
    const alias = ALIAS[k];
    if (alias) {
      const ik = indeks.kabPenuh.get(alias.kab);
      if (ik != null) utama.add(kunciKabupaten(indeks.data.kab[ik][1]));
      continue;
    }
    if (indeks.kab.has(k)) {
      utama.add(k);
      continue;
    }
    const kec = indeks.kec.get(k) ?? [];
    if (kec.length === 1) turunan.add(kunciKabupaten(indeks.data.kab[indeks.data.kec[kec[0]][1]][1]));
  }
  for (const k of utama) turunan.delete(k);
  return { utama, turunan };
}

/**
 * Teks Alamat baru: bila Alamat lama hanya berisi nama wilayah (yang kini
 * sudah tercatat di Wilayah/Kecamatan) dan desa ditemukan → "Desa X".
 * Alamat yang memuat keterangan lain (jalan, dusun, RT) tidak diubah.
 */
export function usulanTeksAlamat(alamatLama: string | null, saran: SaranAlamat, namaWilayahLama: string | null): string | null {
  const lama = (alamatLama ?? "").trim();
  const k = kunciNama(lama);
  const namaSaja =
    !k ||
    k === kunciNama(saran.kecamatan ?? "") ||
    k === kunciNama(saran.desa ?? "") ||
    k === saran.kabupatenKunci ||
    k === kunciNama(namaWilayahLama ?? "");
  if (!namaSaja) return lama || null;
  if (saran.desa) return `Desa ${saran.desa}`;
  return lama || null;
}
