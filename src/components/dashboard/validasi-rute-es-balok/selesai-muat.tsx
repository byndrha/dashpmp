"use client";

// Tanda manual Selesai Muat: tombol (konfirmasi) atau chip + Batalkan.
// Batal nonaktif selama truk sudah terdeteksi keluar pabrik (GPS).

import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { konfirmasi } from "@/components/konfirmasi";
import type { ActionResult } from "@/lib/action-result";
import { bolehBatalSelesaiMuat } from "@/lib/validasi-rute-es-balok/aturan";
import type { RitValidasi } from "@/lib/queries/validasi-rute-es-balok";
import type { Tulis } from "./tulis";

// `pada` tabel dashboard = waktu lokal server (WIB) berlabel "Z" → format UTC.
const jamPada = (isoStr: string) =>
  new Date(isoStr).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export function SelesaiMuatKontrol({
  rit,
  sudahKeluarPabrik,
  sibuk,
  tulis,
  tandai,
  batal,
}: {
  rit: RitValidasi;
  sudahKeluarPabrik: boolean;
  sibuk: boolean;
  tulis: Tulis;
  tandai: () => Promise<ActionResult<unknown>>;
  batal: () => Promise<ActionResult<unknown>>;
}) {
  if (!rit.selesaiMuat) {
    return (
      <Button
        variant="outline"
        size="xs"
        disabled={sibuk}
        onClick={async () => {
          const ok = await konfirmasi("Tandai rit ini Selesai Muat? Isi rit (keluarkan, pindah, tambah pesanan) akan terkunci.", {
            tombol: "Selesai Muat",
          });
          if (ok) await tulis(tandai, { sukses: "Rit ditandai Selesai Muat" });
        }}
      >
        <CheckCircle2 />
        Selesai Muat
      </Button>
    );
  }
  const boleh = bolehBatalSelesaiMuat(sudahKeluarPabrik);
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex items-center gap-1 rounded-full bg-emerald-600/15 px-2 py-px text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="size-3" />
        {`Selesai Muat · ${rit.selesaiMuat.olehNama ?? "-"} ${jamPada(rit.selesaiMuat.pada)}`}
      </span>
      <span title={boleh ? undefined : "Truk sudah keluar pabrik"}>
        <Button
          variant="ghost"
          size="xs"
          disabled={sibuk || !boleh}
          onClick={async () => {
            const ok = await konfirmasi("Batalkan tanda Selesai Muat? Isi rit bisa diubah lagi.", { tombol: "Batalkan tanda", bahaya: true });
            if (ok) await tulis(batal, { sukses: "Tanda Selesai Muat dibatalkan" });
          }}
        >
          Batalkan
        </Button>
      </span>
    </span>
  );
}
