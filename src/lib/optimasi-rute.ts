// Optimasi urutan tujuan pengiriman (rute pabrik → semua tujuan → pabrik)
// terhadap matriks biaya (detik tempuh OSRM). Murni — tanpa I/O.
//
// `biaya[i][j]`: node 0 = pabrik, node k (1..n) = tujuan ke-k pada urutan
// saat ini. `kunci`: tujuan (1..n) yang harus tetap di posisinya sekarang
// (posisi ke-k untuk tujuan k). Tujuan lain bebas mengisi posisi sisanya.
//
// ≤ BATAS_EKSAK (16) tujuan bebas: pemrograman dinamis Held-Karp (pasti optimal).
// Lebih dari itu: tetangga terdekat + perbaikan lokal (tukar, pindah, dan
// balik potongan) hingga tidak ada perbaikan lagi — praktis optimal untuk
// ukuran satu muatan truk.

const BATAS_EKSAK = 16; // 16 tujuan bebas ≈ 0,35 dtk & ±70 MB sementara (diukur 2026-12-09)

export function biayaUrutan(biaya: number[][], urutan: number[]): number {
  let total = 0;
  let dari = 0;
  for (const k of urutan) {
    total += biaya[dari][k];
    dari = k;
  }
  return total + biaya[dari][0];
}

export function optimasiUrutan(biaya: number[][], kunci: ReadonlySet<number> = new Set(), batasEksak = BATAS_EKSAK): number[] {
  const n = biaya.length - 1;
  const awal = Array.from({ length: n }, (_, i) => i + 1);
  if (n <= 1) return awal;
  const bebas = awal.filter((k) => !kunci.has(k));
  if (bebas.length <= 1) return awal;
  return bebas.length <= batasEksak ? eksak(biaya, kunci, bebas, n) : heuristik(biaya, kunci, bebas, n);
}

// DP per posisi: keadaan = (himpunan tujuan bebas terpakai, node terakhir).
// Posisi terkunci memaksa node-nya sendiri; posisi bebas memilih tujuan
// bebas yang belum terpakai.
function eksak(biaya: number[][], kunci: ReadonlySet<number>, bebas: number[], n: number): number[] {
  const f = bebas.length;
  const penuh = 1 << f;
  const N = n + 1;
  // dp[mask * N + node] = biaya minimum; induk untuk merunut balik per posisi.
  let dp = new Float64Array(penuh * N).fill(Infinity);
  dp[0 * N + 0] = 0;
  const induk: Int32Array[] = [];
  for (let pos = 1; pos <= n; pos++) {
    const baru = new Float64Array(penuh * N).fill(Infinity);
    const asal = new Int32Array(penuh * N).fill(-1);
    for (let mask = 0; mask < penuh; mask++) {
      for (let last = 0; last < N; last++) {
        const c = dp[mask * N + last];
        if (c === Infinity) continue;
        if (kunci.has(pos)) {
          const idx = mask * N + pos;
          const v = c + biaya[last][pos];
          if (v < baru[idx]) {
            baru[idx] = v;
            asal[idx] = last;
          }
          continue;
        }
        for (let b = 0; b < f; b++) {
          if (mask & (1 << b)) continue;
          const node = bebas[b];
          const idx = (mask | (1 << b)) * N + node;
          const v = c + biaya[last][node];
          if (v < baru[idx]) {
            baru[idx] = v;
            asal[idx] = last;
          }
        }
      }
    }
    dp = baru;
    induk.push(asal);
  }
  const maskAkhir = penuh - 1;
  let terbaik = Infinity;
  let last = -1;
  for (let node = 1; node < N; node++) {
    const c = dp[maskAkhir * N + node];
    if (c === Infinity) continue;
    const v = c + biaya[node][0];
    if (v < terbaik) {
      terbaik = v;
      last = node;
    }
  }
  // Runut balik posisi n → 1.
  const urutan: number[] = new Array(n);
  let mask = maskAkhir;
  for (let pos = n; pos >= 1; pos--) {
    urutan[pos - 1] = last;
    const sebelum = induk[pos - 1][mask * N + last];
    if (!kunci.has(pos)) mask &= ~(1 << bebas.indexOf(last));
    last = sebelum;
  }
  return urutan;
}

function heuristik(biaya: number[][], kunci: ReadonlySet<number>, bebas: number[], n: number): number[] {
  const slotBebas = Array.from({ length: n }, (_, i) => i).filter((i) => !kunci.has(i + 1));

  // Isi posisi bebas berurutan dengan tujuan bebas terdekat dari node sebelumnya.
  const tetangga = (): number[] => {
    const sisa = new Set(bebas);
    const urutan: number[] = [];
    let dari = 0;
    for (let pos = 1; pos <= n; pos++) {
      if (kunci.has(pos)) {
        urutan.push(pos);
        dari = pos;
        continue;
      }
      let pilih = -1;
      for (const k of sisa) if (pilih === -1 || biaya[dari][k] < biaya[dari][pilih]) pilih = k;
      sisa.delete(pilih);
      urutan.push(pilih);
      dari = pilih;
    }
    return urutan;
  };

  const perbaiki = (urutan: number[]): number[] => {
    let saatIni = urutan.slice();
    let nilai = biayaUrutan(biaya, saatIni);
    let membaik = true;
    while (membaik) {
      membaik = false;
      const isiBebas = slotBebas.map((s) => saatIni[s]);
      const susun = (isi: number[]) => {
        const u = saatIni.slice();
        slotBebas.forEach((s, i) => (u[s] = isi[i]));
        return u;
      };
      const coba = (isi: number[]) => {
        const u = susun(isi);
        const v = biayaUrutan(biaya, u);
        if (v < nilai - 1e-9) {
          saatIni = u;
          nilai = v;
          membaik = true;
          return true;
        }
        return false;
      };
      outer: for (let i = 0; i < isiBebas.length; i++) {
        for (let j = i + 1; j < isiBebas.length; j++) {
          // Balik potongan (2-opt pada urutan tujuan bebas).
          const balik = [...isiBebas.slice(0, i), ...isiBebas.slice(i, j + 1).reverse(), ...isiBebas.slice(j + 1)];
          if (coba(balik)) break outer;
          // Pindah satu tujuan dari i ke j dan dari j ke i.
          const pindahMaju = isiBebas.slice();
          pindahMaju.splice(j, 0, pindahMaju.splice(i, 1)[0]);
          if (coba(pindahMaju)) break outer;
          const pindahMundur = isiBebas.slice();
          pindahMundur.splice(i, 0, pindahMundur.splice(j, 1)[0]);
          if (coba(pindahMundur)) break outer;
        }
        // Pindah potongan 2–3 tujuan berurutan (or-opt), utuh atau dibalik.
        for (const panjang of [2, 3]) {
          if (i + panjang > isiBebas.length) continue;
          const sisa = [...isiBebas.slice(0, i), ...isiBebas.slice(i + panjang)];
          const potong = isiBebas.slice(i, i + panjang);
          for (let j = 0; j <= sisa.length; j++) {
            if (j === i) continue;
            if (coba([...sisa.slice(0, j), ...potong, ...sisa.slice(j)])) break outer;
            if (coba([...sisa.slice(0, j), ...potong.slice().reverse(), ...sisa.slice(j)])) break outer;
          }
        }
      }
    }
    return saatIni;
  };

  const awal = Array.from({ length: n }, (_, i) => i + 1);
  let terbaik = [perbaiki(tetangga()), perbaiki(awal)].reduce((a, b) => (biayaUrutan(biaya, b) < biayaUrutan(biaya, a) ? b : a));
  let nilaiTerbaik = biayaUrutan(biaya, terbaik);

  // Pencarian lokal berulang: kocok urutan terbaik (double-bridge pada
  // tujuan bebas), perbaiki lagi, simpan bila lebih baik. Acak berbenih
  // tetap supaya hasil sama setiap kali dihitung.
  let benih = 12345;
  const acak = (m: number) => {
    benih = (benih * 16807) % 2147483647;
    return benih % m;
  };
  const putaran = slotBebas.length <= 20 ? 40 : 15;
  for (let r = 0; r < putaran && slotBebas.length >= 8; r++) {
    const isi = slotBebas.map((s) => terbaik[s]);
    const titik = [acak(isi.length - 3) + 1];
    titik.push(titik[0] + 1 + acak(isi.length - titik[0] - 2));
    titik.push(titik[1] + 1 + acak(isi.length - titik[1] - 1));
    const [p1, p2, p3] = titik;
    const kocok = [...isi.slice(0, p1), ...isi.slice(p2, p3), ...isi.slice(p1, p2), ...isi.slice(p3)];
    const u = terbaik.slice();
    slotBebas.forEach((s, i) => (u[s] = kocok[i]));
    const hasil = perbaiki(u);
    const nilai = biayaUrutan(biaya, hasil);
    if (nilai < nilaiTerbaik - 1e-9) {
      terbaik = hasil;
      nilaiTerbaik = nilai;
    }
  }
  return terbaik;
}
