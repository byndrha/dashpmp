"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { canAccessGrup } from "@/lib/require-access";
import { tenantEskristalKodes } from "@/lib/tenant";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import { simpanAuditStokAktual, type InputAuditStok } from "@/lib/queries/operasional-audit-stok";

// Siapa saja yang punya peran di perusahaan Es Kristal boleh mengisi (belum ada
// plotting shift dari HR). Cakupan perusahaannya sama dengan (dashboard)/layout:
// layout tidak menjaga Server Action, jadi dicek ulang di sini. Akun pengisi
// diambil dari sesi, bukan dari argumen klien.
export async function simpanAuditStokAktualAction(input: InputAuditStok): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await auth();
    if (!session?.user || (!canAccessGrup(session.user) && !tenantEskristalKodes().includes(session.user.accountScope))) {
      throw new AppError("Anda tidak punya akses untuk mengisi audit stok.");
    }
    await simpanAuditStokAktual(input, Number(session.user.id));
    revalidatePath("/mkesindo/operasional");
  });
}
