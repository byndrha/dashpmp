"use client";

// Kru & catatan ERP rit: sopir, kernet (dari daftar sopir PT), catatan ERP maks 128.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ActionResult } from "@/lib/action-result";
import type { RitValidasi } from "@/lib/queries/validasi-rute-es-balok";
import type { Tulis } from "./tulis";

const KOSONG = "__kosong";
const MAKS_CATATAN_ERP = 128;

function PilihOrang({
  label,
  nilai,
  pilihan,
  onUbah,
  disabled,
}: {
  label: string;
  nilai: string;
  pilihan: { id: string; nama: string }[];
  onUbah: (v: string) => void;
  disabled: boolean;
}) {
  const nama = (v: string) => (v === KOSONG ? "— Kosong —" : (pilihan.find((o) => o.id === v)?.nama ?? v));
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-muted-foreground">
      {label}
      <Select value={nilai} onValueChange={(v) => onUbah(v ?? KOSONG)} disabled={disabled}>
        <SelectTrigger size="sm" aria-label={label} className="w-full text-xs text-foreground">
          <SelectValue>{(v: string) => nama(v ?? nilai)}</SelectValue>
        </SelectTrigger>
        <SelectContent className="w-auto min-w-(--anchor-width)">
          <SelectItem value={KOSONG}>— Kosong —</SelectItem>
          {pilihan.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.nama}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function KruRit({
  rit,
  sopirPilihan,
  sibuk,
  tulis,
  simpan,
}: {
  rit: RitValidasi;
  sopirPilihan: { id: string; nama: string }[];
  sibuk: boolean;
  tulis: Tulis;
  simpan: (data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null }) => Promise<ActionResult<unknown>>;
}) {
  const [sopir, setSopir] = useState(rit.sopirId ?? KOSONG);
  const [kernet, setKernet] = useState(rit.kernetId ?? KOSONG);
  const [catatan, setCatatan] = useState(rit.catatanErp ?? "");

  // Orang yang terpasang di rit tetapi tak ada di daftar (nonaktif) tetap tampil.
  const denganSaatIni = (id: string | null, nama: string | null) =>
    id && !sopirPilihan.some((o) => o.id === id) ? [...sopirPilihan, { id, nama: nama ?? id }] : sopirPilihan;
  const pilSopir = denganSaatIni(rit.sopirId, rit.sopir);
  const pilKernet = denganSaatIni(rit.kernetId, rit.kernet);

  const berubah =
    sopir !== (rit.sopirId ?? KOSONG) || kernet !== (rit.kernetId ?? KOSONG) || catatan.trim() !== (rit.catatanErp ?? "");

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card/60 p-2.5">
      <div className="flex gap-2">
        <PilihOrang label="Sopir" nilai={sopir} pilihan={pilSopir} onUbah={setSopir} disabled={sibuk} />
        <PilihOrang label="Kernet" nilai={kernet} pilihan={pilKernet} onUbah={setKernet} disabled={sibuk} />
      </div>
      <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
        Catatan ERP
        <Input
          value={catatan}
          maxLength={MAKS_CATATAN_ERP}
          disabled={sibuk}
          onChange={(e) => setCatatan(e.target.value)}
          placeholder="Catatan di ERP desktop"
          className="h-7 text-xs text-foreground"
        />
      </label>
      <div className="flex justify-end">
        <Button
          size="sm"
          disabled={sibuk || !berubah}
          onClick={() =>
            void tulis(
              () =>
                simpan({
                  sopirId: sopir === KOSONG ? null : sopir,
                  kernetId: kernet === KOSONG ? null : kernet,
                  catatanErp: catatan.trim() || null,
                }),
              { sukses: "Kru rit disimpan" }
            )
          }
        >
          Simpan kru
        </Button>
      </div>
    </div>
  );
}
