// Urutan armada menurut ketersediaan (tersedia duluan), dipakai dropdown
// "Pilih armada" dan ringkasan armada di halaman Pemesanan.
import { infoKapasitas } from "@/components/dashboard/armada-pilihan";
import type { ArmadaRow } from "@/lib/queries/armada";
import type { ArmadaKetersediaan } from "@/lib/queries/pengiriman-jadwal";

export type GrupArmada = "tersedia" | "penuh" | "dipakai" | "nonaktif";

const PRIORITAS: Record<GrupArmada, number> = { tersedia: 0, penuh: 1, dipakai: 2, nonaktif: 3 };

export function grupArmada(armada: ArmadaRow, k: ArmadaKetersediaan | undefined, candidateQty: number): GrupArmada {
  if (armada.Status !== "Baik") return "nonaktif";
  // Data belum dimuat: anggap tersedia supaya armada tidak turun/hilang.
  if (!k) return "tersedia";
  const kind = k.operasional?.kind;
  if (kind && kind !== "diam" && kind !== "tiba") return "dipakai";
  const info = infoKapasitas(armada, k, candidateQty);
  // Batch di jam itu sudah berangkat: server akan menolak, jadi bukan "tersedia"
  // (dan bukan "penuh", labelnya menyesatkan).
  if (info.bentrokTerbit) return "dipakai";
  return info.melebihi ? "penuh" : "tersedia";
}

export function sortArmadaByKetersediaan(
  armadaList: ArmadaRow[],
  ketersediaan: Map<number, ArmadaKetersediaan>,
  candidateQty: number
): Array<{ armada: ArmadaRow; grup: GrupArmada }> {
  return armadaList
    .map((armada) => {
      const k = ketersediaan.get(armada.ArmadaID);
      // Sisa tidak diketahui (belum dimuat / kapasitas belum diatur) = -1,
      // jadi jatuh di bawah yang diketahui dan sesamanya urut nama.
      const sisa = (k && infoKapasitas(armada, k, candidateQty).sisa) ?? -1;
      return { armada, grup: grupArmada(armada, k, candidateQty), sisa };
    })
    .sort(
      (a, b) =>
        PRIORITAS[a.grup] - PRIORITAS[b.grup] ||
        (a.grup === "tersedia" ? b.sisa - a.sisa : 0) ||
        a.armada.Nama.localeCompare(b.armada.Nama, "id")
    )
    .map(({ armada, grup }) => ({ armada, grup }));
}
