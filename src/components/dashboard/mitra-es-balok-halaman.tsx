"use client";

import { konfirmasi } from "@/components/konfirmasi";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MitraEsBalokList } from "@/components/dashboard/mitra-es-balok-list";
import { MitraEsBalokDetailDialog } from "@/components/dashboard/mitra-es-balok-detail-dialog";
import { MitraEsBalokFormDialog, type AksiMitraEsBalok } from "@/components/dashboard/mitra-es-balok-form-dialog";
import { kunciKartu } from "@/lib/mitra-es-balok-form";
import type { MitraCard, SumberAgen } from "@/lib/queries/mitra-es-balok";
import type { ActionResult } from "@/lib/action-result";
import type { AksiBatchMitra, HasilBatchMitra } from "@/lib/mitra-es-balok-aksi";

export interface AksiHalamanMitraEsBalok extends AksiMitraEsBalok {
  setSuspended: (sumber: SumberAgen, agenId: string, isActive: boolean) => Promise<void>;
  hapus: (sumber: SumberAgen, agenId: string) => Promise<void>;
  batch: (items: { sumber: SumberAgen; agenId: string }[], aksi: AksiBatchMitra) => Promise<ActionResult<HasilBatchMitra>>;
}

const LABEL_BATCH: Record<AksiBatchMitra, { kerja: string; selesai: string }> = {
  aktifkan: { kerja: "Aktifkan", selesai: "diaktifkan" },
  nonaktifkan: { kerja: "Nonaktifkan", selesai: "dinonaktifkan" },
  hapus: { kerja: "Hapus", selesai: "dihapus" },
};

// Isi halaman /…/mitra Es Balok (daftar + detail + form), dipakai bersama
// pmputra/pmpersada/pmpakis. `aksi` = server action halaman masing-masing;
// WAJIB objek konstan level modul (dipakai sebagai dependensi efek form).
export function MitraEsBalokHalaman({ kode, cards, aksi }: { kode: string; cards: MitraCard[]; aksi: AksiHalamanMitraEsBalok }) {
  const router = useRouter();
  // Simpan kunci, bukan objek: setelah router.refresh() kartu terpilih ikut
  // data terbaru. Kunci memuat AgenDetailID supaya kartu ganda Agen yang
  // sama tidak tertukar.
  const [kunciTerpilih, setKunciTerpilih] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [form, setForm] = useState<{ card: MitraCard | null; seri: number; perbaikiAlamat: boolean } | null>(null);

  const perKunci = useMemo(() => new Map(cards.map((c) => [kunciKartu(c), c])), [cards]);
  const jumlahPerAgen = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of cards) m.set(`${c.sumber}:${c.agenId}`, (m.get(`${c.sumber}:${c.agenId}`) ?? 0) + 1);
    return m;
  }, [cards]);
  const terpilih = kunciTerpilih ? (perKunci.get(kunciTerpilih) ?? null) : null;

  async function bukaForm(card: MitraCard | null, perbaikiAlamat = false) {
    setDetailOpen(false);
    setForm((f) => ({ card, seri: (f?.seri ?? 0) + 1, perbaikiAlamat }));
  }

  async function handleSuspendToggle(card: MitraCard) {
    try {
      await aksi.setSuspended(card.sumber, card.agenId, !card.isActive);
      router.refresh();
    } catch {
      toast.error("Gagal mengubah status Mitra.");
    }
  }

  async function handleDelete(card: MitraCard) {
    if (!(await konfirmasi(`Hapus Mitra "${card.nama}"? Tindakan ini tidak bisa dibatalkan lewat aplikasi ini.`, { tahan: true }))) return;
    try {
      await aksi.hapus(card.sumber, card.agenId);
      router.refresh();
    } catch {
      toast.error("Gagal menghapus Mitra.");
    }
  }

  // true = selesai (pilihan boleh dikosongkan), false = batal/gagal total.
  async function handleBatch(terpilih: MitraCard[], jenis: AksiBatchMitra): Promise<boolean> {
    // Kartu ganda Agen yang sama = satu mitra.
    const items = [...new Map(terpilih.map((c) => [`${c.sumber}:${c.agenId}`, { sumber: c.sumber, agenId: c.agenId }])).values()];
    if (items.length === 0) return false;
    const label = LABEL_BATCH[jenis];
    if (jenis !== "aktifkan") {
      const contoh = terpilih.slice(0, 3).map((c) => `"${c.nama}"`).join(", ") + (items.length > 3 ? `, dan ${items.length - 3} lainnya` : "");
      const pesan =
        jenis === "hapus"
          ? `Hapus ${items.length} Mitra (${contoh})? Tindakan ini tidak bisa dibatalkan lewat aplikasi ini.`
          : `Nonaktifkan ${items.length} Mitra (${contoh})?`;
      if (!(await konfirmasi(pesan, { tahan: jenis === "hapus" }))) return false;
    }
    const r = await aksi.batch(items, jenis);
    if (!r.success) {
      toast.error(r.error || `Gagal ${label.kerja.toLowerCase()} Mitra.`);
      return false;
    }
    const { berhasil, gagal } = r.data;
    if (gagal.length === 0) toast.success(`${berhasil} Mitra ${label.selesai}.`);
    else {
      const nama = new Map(terpilih.map((c) => [c.agenId, c.nama]));
      toast.warning(
        `${berhasil} Mitra ${label.selesai}, ${gagal.length} gagal: ` + gagal.slice(0, 5).map((g) => nama.get(g.agenId) ?? g.agenId).join(", ") + (gagal.length > 5 ? ", …" : "")
      );
    }
    router.refresh();
    return true;
  }

  return (
    <>
      <MitraEsBalokList
        kode={kode}
        cards={cards}
        onAddNew={() => bukaForm(null)}
        onSelect={(card) => {
          setKunciTerpilih(kunciKartu(card));
          setDetailOpen(true);
        }}
        onEdit={(card) => bukaForm(card)}
        onPerbaikiAlamat={(card) => bukaForm(card, true)}
        onSuspendToggle={handleSuspendToggle}
        onDelete={handleDelete}
        onBatch={handleBatch}
      />

      <MitraEsBalokDetailDialog open={detailOpen} onOpenChange={setDetailOpen} kode={kode} data={terpilih} onEdit={(c) => bukaForm(c)} onPerbaikiAlamat={(c) => bukaForm(c, true)} />

      {form && (
        <MitraEsBalokFormDialog
          key={form.seri}
          open
          onOpenChange={(o) => {
            if (!o) setForm(null);
          }}
          kode={kode}
          card={form.card}
          jumlahKartuAgen={form.card ? (jumlahPerAgen.get(`${form.card.sumber}:${form.card.agenId}`) ?? 1) : 1}
          aksi={aksi}
          perbaikiAlamat={form.perbaikiAlamat}
          onSelesai={() => {
            setForm(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
