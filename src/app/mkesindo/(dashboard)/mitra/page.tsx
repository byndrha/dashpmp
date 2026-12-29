import type { Metadata } from "next";
import { auth } from "@/lib/auth";
import { canAccessAllPT, requireModuleAccess } from "@/lib/require-access";
import { getMitraList, getTermOfPaymentOptions, getPriceLevelOptions } from "@/lib/queries/mitra";
import { getMitraGrowthByWilayah } from "@/lib/queries/mitra-growth";
import { getMarketingUsers, getDriverUserOptions, getMarketingMitraAssignments } from "@/lib/queries/marketing-wilayah";
import { WILAYAH_MANAGER_ROLE_IDS } from "@/lib/roles";
import { MitraList } from "@/components/dashboard/mitra-list";
import { MitraLocationsPanel } from "@/components/dashboard/mitra-locations-panel";
import type { MitraLocationPoint } from "@/components/dashboard/mitra-locations-map";

export const metadata: Metadata = { title: "Mitra" };

export default async function MitraPage() {
  await requireModuleAccess("mitra");
  const session = await auth();
  const user = session?.user;
  // Same role gate as setMitraPemilikAction (mitra/actions.ts) — the
  // dropdown itself is only fetched/rendered for a session that could
  // actually save a change through it.
  const canEditPemilik = !!user && (canAccessAllPT(user) || WILAYAH_MANAGER_ROLE_IDS.includes(user.roleId));
  const canApprove = canEditPemilik;

  const [mitra, termOptions, priceLevels, growth, pemilikData] = await Promise.all([
    getMitraList(),
    getTermOfPaymentOptions(),
    getPriceLevelOptions(),
    getMitraGrowthByWilayah(),
    canEditPemilik
      ? Promise.all([getMarketingUsers(), getDriverUserOptions(), getMarketingMitraAssignments()])
      : Promise.resolve(null),
  ]);
  const pemilikOptions = pemilikData ? { marketing: pemilikData[0], driver: pemilikData[1] } : { marketing: [], driver: [] };
  // Only an EXPLICIT Mitra Prioritas override counts as "current Pemilik"
  // here — MitraRow.MarketingNama (used for display elsewhere) is the
  // resolved effective name, which can come from Wilayah/Kecamatan
  // fallback instead of a real override, and has no matching akun.id to
  // pre-fill the dropdown with.
  const currentPemilikMap: Record<string, string> = {};
  if (pemilikData) {
    for (const a of pemilikData[2]) currentPemilikMap[a.BusinessPartnerID] = a.MarketingUserID;
  }

  // Satu titik per lokasi pengiriman: utama (DashboardMitraLocation, sudah
  // ada di getMitraList()) + lokasi tambahan aktif yang punya koordinat.
  // Mitra nonaktif (IsSuspended) dikecualikan — sudah disembunyikan dari
  // pemilih operasional, peta diperlakukan sama. Filter "pin" di daftar
  // tetap memakai lokasi utama saja.
  const locations: MitraLocationPoint[] = mitra
    .filter((m) => !m.IsSuspended)
    .flatMap((m) => {
      const titik: MitraLocationPoint[] = [];
      if (m.Latitude != null && m.Longitude != null) {
        titik.push({
          Key: `${m.BusinessPartnerID}:utama`,
          BusinessPartnerID: m.BusinessPartnerID,
          Name: m.Name,
          Label: "Utama",
          Wilayah: m.Wilayah,
          Latitude: m.Latitude,
          Longitude: m.Longitude,
        });
      }
      for (const l of m.LokasiTambahan) {
        if (l.latitude == null || l.longitude == null) continue;
        titik.push({
          Key: `${m.BusinessPartnerID}:${l.LokasiPengirimanID}`,
          BusinessPartnerID: m.BusinessPartnerID,
          Name: m.Name,
          Label: l.Label?.trim() || `Lokasi ${l.Urutan}`,
          Wilayah: l.wilayah,
          Latitude: l.latitude,
          Longitude: l.longitude,
        });
      }
      return titik;
    });

  return (
    <div className="flex flex-col gap-4">
      <MitraLocationsPanel points={locations} growthRows={growth} />

      <MitraList
        mitra={mitra}
        termOptions={termOptions}
        priceLevels={priceLevels}
        canEditPemilik={canEditPemilik}
        canApprove={canApprove}
        pemilikOptions={pemilikOptions}
        currentPemilikMap={currentPemilikMap}
      />
    </div>
  );
}
