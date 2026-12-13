// Bangun src/data/wilayah-jawa.json: kabupaten/kota, kecamatan, desa/kelurahan
// Jawa Timur (35), Jawa Tengah (33), DI Yogyakarta (34) dari Kepmendagri
// terbaru via wilayah.id (cahyadsn/wilayah). Sengaja BUKAN emsifa (dipakai
// /api/wilayah/*): data emsifa versi lama, ±650 desa Jawa Timur tidak ada
// (mis. Desa Weru, Paciran).
// Dipakai fitur "Perbaiki alamat otomatis" Mitra Es Balok. Jalankan ulang bila
// data administratif berubah: npx tsx scripts/bangun-data-wilayah-jawa.ts
import { writeFileSync } from "node:fs";
import path from "node:path";

const BASE = "https://wilayah.id/api";
const PROVINSI = ["35", "33", "34"];

type Baris = { id: string; name: string };
type Respon = { data: { code: string; name: string }[] };

async function ambil(url: string, coba = 4): Promise<Baris[]> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as Respon;
      return j.data.map((d) => ({ id: d.code, name: d.name }));
    } catch (e) {
      if (i >= coba) throw new Error(`${url}: ${(e as Error).message}`);
      await new Promise((s) => setTimeout(s, 500 * (i + 1)));
    }
  }
}

async function paralel<T, U>(daftar: T[], n: number, fn: (x: T) => Promise<U>): Promise<U[]> {
  const hasil: U[] = new Array(daftar.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < daftar.length) {
        const k = i++;
        hasil[k] = await fn(daftar[k]);
      }
    })
  );
  return hasil;
}

const judul = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();

async function main() {
  // kab: [kode, nama, provinsiKode]; kec: [kode, idxKab, nama]; desa: [idxKec, nama]
  const kab: [string, string, string][] = [];
  const kec: [string, number, string][] = [];
  const desa: [number, string][] = [];
  for (const p of PROVINSI) {
    for (const r of await ambil(`${BASE}/regencies/${p}.json`)) kab.push([r.id, r.name.trim(), p]);
  }
  const kecPerKab = await paralel(kab, 6, (k) => ambil(`${BASE}/districts/${k[0]}.json`));
  kecPerKab.forEach((daftar, ik) => daftar.forEach((d) => kec.push([d.id, ik, judul(d.name)])));
  const desaPerKec = await paralel(kec, 6, (k) => ambil(`${BASE}/villages/${k[0]}.json`));
  desaPerKec.forEach((daftar, ic) => daftar.forEach((v) => desa.push([ic, judul(v.name)])));
  const keluar = path.resolve(__dirname, "../src/data/wilayah-jawa.json");
  writeFileSync(keluar, JSON.stringify({ sumber: "Kepmendagri via wilayah.id", provinsi: PROVINSI, kab, kec, desa }));
  console.log(`kab ${kab.length}, kec ${kec.length}, desa ${desa.length} → ${keluar}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
