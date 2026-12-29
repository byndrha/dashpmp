"use client";

import { KinerjaMarketingSubTab } from "@/components/pemasaran-app/kinerja-marketing-sub-tab";
import { KunjunganHariIni } from "@/components/pemasaran-app/kunjungan-hari-ini";
import { PesananSaya } from "@/components/pemasaran-app/pesanan-saya";

// Dulu punya 2 sub-tab ("Kinerja Marketing" + "Pengajuan") -- "Pengajuan"
// dipindah jadi "Riwayat Pengajuan" (ikon di sebelah tombol "Ajukan Mitra"
// di tab Mitra, lihat mitra-tab.tsx/riwayat-pengajuan-sheet.tsx), sehingga
// tab ini sekarang hanya berisi Kinerja Marketing -- bar sub-tab jadi tidak
// perlu lagi (cuma 1 pilihan). Sesuai permintaan user 2026-09-23.
// 2026-11-30: daftar "Pesanan saya" (pesanan dari Aplikasi Marketing) di atasnya.
export function PemasaranTab() {
  return (
    <div className="h-full">
      <KunjunganHariIni />
      <PesananSaya />
      <KinerjaMarketingSubTab />
    </div>
  );
}
