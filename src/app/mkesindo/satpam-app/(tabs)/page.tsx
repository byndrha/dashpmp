import type { Metadata } from "next";
import { requireSatpam } from "@/lib/require-access";
import { getAntreanSatpam } from "@/lib/satpam-antrean-gabungan";
import { getBusinessDateISO } from "@/lib/business-date";
import { getUserById } from "@/lib/queries/akun";
import { SatpamTabShell } from "@/components/satpam-app/satpam-tab-shell";
import {
  getActivePatroliSesiAction,
  getPatroliRiwayatAction,
  getTamuDiDalamAction,
  getTamuRiwayatAction,
} from "@/app/mkesindo/satpam-app/actions";

export const metadata: Metadata = { title: "Inspeksi" };

export default async function SatpamInspeksiPage() {
  const session = await requireSatpam();
  const businessDateISO = getBusinessDateISO();
  const [antrean, profile, activePatroliResult, patroliRiwayatResult, tamuDiDalamResult, tamuRiwayatResult] =
    await Promise.all([
      getAntreanSatpam(businessDateISO),
      getUserById(Number(session.user.id)),
      getActivePatroliSesiAction(),
      getPatroliRiwayatAction(),
      getTamuDiDalamAction(),
      getTamuRiwayatAction(),
    ]);
  const activePatroliSesi = activePatroliResult.success ? activePatroliResult.data : null;
  const patroliRiwayat = patroliRiwayatResult.success ? patroliRiwayatResult.data : [];
  const tamuDiDalam = tamuDiDalamResult.success ? tamuDiDalamResult.data : [];
  const tamuRiwayat = tamuRiwayatResult.success ? tamuRiwayatResult.data : [];

  return (
    <SatpamTabShell
      initialTab="inspeksi"
      userName={session.user.name ?? session.user.username}
      profile={profile}
      initialCards={antrean.cards}
      initialTimeline={antrean.timeline}
      galatAntrean={antrean.galat}
      initialActivePatroliSesi={activePatroliSesi}
      initialPatroliRiwayat={patroliRiwayat}
      initialTamuDiDalam={tamuDiDalam}
      initialTamuRiwayat={tamuRiwayat}
    />
  );
}
