import type { Metadata } from "next";
import { requireModuleAccess } from "@/lib/require-access";
import { getJabatanByPeranId, getAspekKinerjaList } from "@/lib/queries/kinerja-jabatan";
import { getCalculator } from "@/lib/kinerja/registry";
import { TANPA_MARKETING_ID } from "@/lib/kinerja/marketing-collection-penjualan";
import { listAkun } from "@/lib/queries/akun";
import { MARKETING_ROLE_ID } from "@/lib/roles";
import { getBusinessDateISO } from "@/lib/business-date";
import { KinerjaPenjualanTable } from "@/components/dashboard/kinerja-penjualan-table";

export const metadata: Metadata = { title: "Kinerja" };

export default async function KinerjaPage() {
  const session = await requireModuleAccess("kinerja");

  const jabatan = await getJabatanByPeranId(MARKETING_ROLE_ID);
  if (!jabatan) {
    return <p className="text-sm text-muted-foreground">Jabatan Marketing and Collection belum dikonfigurasi.</p>;
  }
  const aspekList = await getAspekKinerjaList(jabatan.id);
  const aspekPenjualan = aspekList.find((a) => a.kode === "penjualan");
  if (!aspekPenjualan) {
    return <p className="text-sm text-muted-foreground">Aspek Penjualan belum dikonfigurasi untuk jabatan ini.</p>;
  }

  const calculator = getCalculator(jabatan.kode, aspekPenjualan.kode);
  if (!calculator) {
    return <p className="text-sm text-muted-foreground">Business rule untuk aspek ini belum tersedia.</p>;
  }

  const [historiByAkunId, allAkun] = await Promise.all([calculator.hitungHistoriSemuaKaryawan(), listAkun()]);

  const isPlainMarketing = !session.user.isSuperAdmin && session.user.roleId === MARKETING_ROLE_ID;
  // Hanya Marketing yang masih aktif yang ditampilkan (permintaan user
  // 2026-11-18: Novy & Ridho sudah non-aktif, Ferdi bukan Marketing). Kredit
  // historis mereka tetap ada di data, hanya barisnya tidak ditampilkan;
  // penjualan setelah tanggal nonaktif_sejak tetap mengalir ke "Tanpa
  // Marketing".
  // Tanggal nonaktif_sejak yang sudah tiba juga menyembunyikan barisnya
  // walau akunnya belum dimatikan.
  const hariIni = getBusinessDateISO();
  const marketingAkunList = allAkun.filter(
    (a) => a.peranId === MARKETING_ROLE_ID && a.isActive && (a.nonaktifSejak == null || a.nonaktifSejak > hariIni)
  );
  const visibleAkunList = isPlainMarketing
    ? marketingAkunList.filter((a) => String(a.id) === session.user.id)
    : marketingAkunList;

  const karyawanList = visibleAkunList.map((akun) => ({
    akunId: String(akun.id),
    nama: akun.nama,
    histori: historiByAkunId.get(String(akun.id)) ?? { akunId: String(akun.id), bulanList: [] },
  }));

  // historiByAkunId is sourced independently from MSSQL and can also hold
  // akunIds outside marketingAkunList (non-aktif, peran bukan Marketing
  // lagi, atau terhapus). Sejak 2026-11-18 (permintaan user) baris-baris itu
  // tidak ditampilkan lagi — hanya bucket bersama "Tanpa Marketing" yang
  // tetap muncul untuk viewer non-Marketing.
  if (!isPlainMarketing) {
    const tanpaMarketing = historiByAkunId.get(TANPA_MARKETING_ID);
    if (tanpaMarketing) {
      karyawanList.push({ akunId: TANPA_MARKETING_ID, nama: "Tanpa Marketing", histori: tanpaMarketing });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-xl font-semibold">Kinerja Karyawan</h1>
      <p className="text-sm text-muted-foreground">
        {jabatan.nama} — Aspek {aspekPenjualan.nama}, dihitung dari jumlah {aspekPenjualan.satuan}.
      </p>
      <KinerjaPenjualanTable
        jabatanNama={jabatan.nama}
        aspekNama={aspekPenjualan.nama}
        satuan={aspekPenjualan.satuan}
        karyawanList={karyawanList}
      />
    </div>
  );
}
