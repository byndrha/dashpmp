// Jumlah balok "setara" untuk modul Penjualan Es Balok: 1 balok besar
// dihitung 2 balok, sama dengan report manual Performa Day to Day
// (dicocokkan 2026-12-11 dengan PMPutra 1–10 Des: kecil + 2×besar cocok
// persis tiap hari, total 24.142). Jumlah per ukuran (chip Kecil/Besar,
// garis tren) tetap jumlah fisik. Murni — aman dipakai di klien.
export const BOBOT_BALOK_BESAR = 2;

export function balokSetara(kecil: number, besar: number): number {
  return kecil + BOBOT_BALOK_BESAR * besar;
}
