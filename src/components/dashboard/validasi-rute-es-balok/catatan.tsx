"use client";

// Catatan singkat opsional rit (dashboard, maks 500): simpan saat blur/Enter.

import { useRef, useState } from "react";
import { NotebookPen } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action-result";
import type { Tulis } from "./tulis";

const MAKS_CATATAN = 500;

// Pemanggil memberi `key` yang berganti saat catatan tersimpan berubah.
export function CatatanRit({
  awal,
  sibuk,
  tulis,
  simpan,
}: {
  awal: string;
  sibuk: boolean;
  tulis: Tulis;
  simpan: (teks: string) => Promise<ActionResult<unknown>>;
}) {
  const [teks, setTeks] = useState(awal);
  // Enter lalu blur memicu dua simpan: nilai yang sudah dikirim dicatat di sini.
  const terkirim = useRef(awal);

  function kirim() {
    const baru = teks.trim();
    if (baru === terkirim.current) return;
    terkirim.current = baru;
    void tulis(() => simpan(baru), { sukses: baru ? "Catatan disimpan" : "Catatan dihapus" }).then((ok) => {
      if (!ok) terkirim.current = awal;
    });
  }

  return (
    <label className="flex basis-full items-center gap-2">
      <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" />
      <Input
        value={teks}
        maxLength={MAKS_CATATAN}
        disabled={sibuk}
        onChange={(e) => setTeks(e.target.value)}
        onBlur={kirim}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        placeholder="Catatan rit (opsional)…"
        aria-label="Catatan rit"
        className="h-7 text-xs"
      />
    </label>
  );
}
