"use client";

import { useEffect, useState, useTransition } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { konfirmasi } from "@/components/konfirmasi";
import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { MitraSelect } from "@/components/dashboard/mitra-select";
import type { AturanBonus, KategoriBonus, SkemaBonus } from "@/lib/bonus-otomatis";
import type { MitraOption } from "@/lib/queries/marketing-wilayah";
import {
  deleteAturanBonusAction,
  getAllAturanBonusAction,
  upsertAturanBonusAction,
} from "@/app/mkesindo/(dashboard)/pemesanan/actions";

const namaAturan = (a: AturanBonus) => a.label || a.kunci;

function ringkasan(a: AturanBonus): string {
  if (a.skema === "REGULER") return `Tiap ${a.minKelipatan ?? "-"} → +${a.bonusPerKel ?? "-"}`;
  if (!a.tpiters?.length) return "Tingkat kosong/rusak";
  return [...a.tpiters]
    .sort((x, y) => x.batasBawah - y.batasBawah)
    .map((t) => `${t.perKelipatan ? "tiap" : "≥"} ${t.batasBawah} → +${t.bonus}`)
    .join(", ");
}

// Panel di halaman Pemesanan. Tertutup secara default; data baru dimuat saat
// dibuka (CollapsibleCard tidak memasang isinya selama tertutup).
export function BonusAturanPanel({ mitraList }: { mitraList: MitraOption[] }) {
  return (
    <CollapsibleCard
      title="Aturan Bonus"
      description="Bonus kantong otomatis per mitra dan per plat truk."
      defaultOpen={false}
    >
      <DaftarAturan mitraList={mitraList} />
    </CollapsibleCard>
  );
}

function DaftarAturan({ mitraList }: { mitraList: MitraOption[] }) {
  const [daftar, setDaftar] = useState<AturanBonus[] | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  // null = dialog tertutup; { awal: null } = tambah baru.
  const [form, setForm] = useState<{ awal: AturanBonus | null } | null>(null);
  const [pending, startTransition] = useTransition();

  async function muat() {
    const hasil = await getAllAturanBonusAction();
    if (hasil.success) {
      setDaftar(hasil.data);
      setGalat(null);
    } else {
      setGalat(hasil.error);
    }
  }

  useEffect(() => {
    let batal = false;
    getAllAturanBonusAction()
      .then((hasil) => {
        if (batal) return;
        if (hasil.success) setDaftar(hasil.data);
        else setGalat(hasil.error);
      })
      .catch(() => {
        if (!batal) setGalat("Gagal memuat aturan bonus.");
      });
    return () => {
      batal = true;
    };
  }, []);

  async function hapus(aturan: AturanBonus) {
    if (!(await konfirmasi(`Hapus aturan bonus "${namaAturan(aturan)}"?`))) return;
    startTransition(async () => {
      const hasil = await deleteAturanBonusAction(aturan.kunci);
      if (!hasil.success) {
        toast.error(hasil.error);
        return;
      }
      toast.success("Aturan bonus dihapus.");
      await muat();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <Button size="sm" className="self-end" disabled={daftar === null} onClick={() => setForm({ awal: null })}>
        <Plus className="size-4" />
        Tambah Aturan
      </Button>
      {galat && <p className="text-xs text-destructive">{galat}</p>}
      {daftar === null ? (
        !galat && <p className="py-4 text-center text-sm text-muted-foreground">Memuat data...</p>
      ) : daftar.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">Belum ada aturan bonus.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Mitra / Plat</TableHead>
              <TableHead>Kategori</TableHead>
              <TableHead>Skema</TableHead>
              <TableHead>Parameter</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {daftar.map((a) => (
              <TableRow key={a.kunci}>
                <TableCell className="font-medium">{namaAturan(a)}</TableCell>
                <TableCell>{a.kategori}</TableCell>
                <TableCell>{a.skema}</TableCell>
                <TableCell>{ringkasan(a)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit aturan ${namaAturan(a)}`}
                    disabled={pending}
                    onClick={() => setForm({ awal: a })}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Hapus aturan ${namaAturan(a)}`}
                    disabled={pending}
                    onClick={() => hapus(a)}
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent className="sm:max-w-md">
          {form && (
            <FormAturan
              awal={form.awal}
              daftar={daftar ?? []}
              mitraList={mitraList}
              onSelesai={async () => {
                setForm(null);
                await muat();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface BarisTier {
  id: number;
  batasBawah: string;
  bonus: string;
  perKelipatan: boolean;
}

const angka = (teks: string) => (teks.trim() === "" ? null : Number(teks));

function PilihanRadio<T extends string>({
  judul,
  nama,
  opsi,
  value,
  onChange,
  disabled,
}: {
  judul: string;
  nama: string;
  opsi: [T, string][];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">{judul}</legend>
      <div className="flex gap-4">
        {opsi.map(([nilai, teks]) => (
          <label key={nilai} className="flex items-center gap-1.5 text-sm">
            <input type="radio" name={nama} checked={value === nilai} onChange={() => onChange(nilai)} />
            {teks}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FormAturan({
  awal,
  daftar,
  mitraList,
  onSelesai,
}: {
  awal: AturanBonus | null;
  daftar: AturanBonus[];
  mitraList: MitraOption[];
  onSelesai: () => Promise<void>;
}) {
  const [kategori, setKategori] = useState<KategoriBonus>(awal?.kategori ?? "AGEN");
  const [skema, setSkema] = useState<SkemaBonus>(awal?.skema ?? "REGULER");
  const [kunci, setKunci] = useState(awal?.kunci ?? "");
  const [label, setLabel] = useState(awal?.label ?? "");
  const [minKelipatan, setMinKelipatan] = useState(String(awal?.minKelipatan ?? ""));
  const [bonusPerKel, setBonusPerKel] = useState(String(awal?.bonusPerKel ?? ""));
  const [tiers, setTiers] = useState<BarisTier[]>(() =>
    awal?.tpiters?.length
      ? awal.tpiters.map((t, id) => ({
          id,
          batasBawah: String(t.batasBawah),
          bonus: String(t.bonus),
          perKelipatan: !!t.perKelipatan,
        }))
      : [{ id: 0, batasBawah: "", bonus: "", perKelipatan: false }]
  );
  const [galat, setGalat] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const ubahTier = (id: number, ubahan: Partial<BarisTier>) =>
    setTiers((lama) => lama.map((t) => (t.id === id ? { ...t, ...ubahan } : t)));

  function simpan(e: React.FormEvent) {
    e.preventDefault();
    setGalat(null);
    // Simpan = upsert per kunci; saat tambah jangan menimpa aturan yang ada.
    const baku = (s: string) => s.replace(/\s+/g, "").toUpperCase();
    if (!awal && daftar.some((a) => baku(a.kunci) === baku(kunci))) {
      setGalat("Sudah ada aturan untuk mitra/plat ini. Gunakan tombol Edit.");
      return;
    }
    startTransition(async () => {
      const hasil = await upsertAturanBonusAction({
        kunci,
        kategori,
        skema,
        label,
        minKelipatan: angka(minKelipatan),
        bonusPerKel: angka(bonusPerKel),
        tpiters:
          skema === "BERJENJANG"
            ? tiers.map((t) => ({
                // Kosong → -1 agar ditolak server, bukan diam-diam jadi 0.
                batasBawah: angka(t.batasBawah) ?? -1,
                bonus: angka(t.bonus) ?? -1,
                perKelipatan: t.perKelipatan,
              }))
            : null,
      });
      if (!hasil.success) {
        setGalat(hasil.error);
        return;
      }
      toast.success("Aturan bonus disimpan.");
      await onSelesai();
    });
  }

  return (
    <form onSubmit={simpan} className="flex flex-col gap-3">
      <DialogHeader>
        <DialogTitle>{awal ? "Edit Aturan Bonus" : "Tambah Aturan Bonus"}</DialogTitle>
        <DialogDescription>Bonus berupa kantong gratis di pesanan.</DialogDescription>
      </DialogHeader>

      <PilihanRadio
        judul="Kategori"
        nama="kategori-bonus"
        opsi={[
          ["AGEN", "Agen"],
          ["COMPLIMENTARY", "Complimentary"],
        ]}
        value={kategori}
        disabled={!!awal}
        onChange={(nilai) => {
          setKategori(nilai);
          setKunci("");
          setLabel("");
        }}
      />

      {!awal &&
        (kategori === "AGEN" ? (
          <div className="flex flex-col gap-1.5">
            <Label>Mitra</Label>
            <MitraSelect
              options={mitraList}
              value={kunci}
              onChange={(id) => {
                setKunci(id);
                setLabel(mitraList.find((m) => m.BusinessPartnerID === id)?.Name.trim() ?? "");
              }}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bonus-plat">Plat truk</Label>
            <Input id="bonus-plat" value={kunci} maxLength={64} onChange={(e) => setKunci(e.target.value)} />
          </div>
        ))}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="bonus-label">Nama tampilan</Label>
        <Input id="bonus-label" value={label} maxLength={128} onChange={(e) => setLabel(e.target.value)} />
      </div>

      <PilihanRadio
        judul="Skema"
        nama="skema-bonus"
        opsi={[
          ["REGULER", "Reguler"],
          ["BERJENJANG", "Berjenjang"],
        ]}
        value={skema}
        onChange={setSkema}
      />

      {skema === "REGULER" ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bonus-kelipatan">Tiap kelipatan (kantong)</Label>
            <Input
              id="bonus-kelipatan"
              type="number"
              min={1}
              value={minKelipatan}
              onChange={(e) => setMinKelipatan(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bonus-per">Bonus (kantong)</Label>
            <Input
              id="bonus-per"
              type="number"
              min={1}
              value={bonusPerKel}
              onChange={(e) => setBonusPerKel(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {tiers.map((t, i) => (
            <div key={t.id} className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                placeholder="Batas bawah"
                aria-label={`Batas bawah tingkat ${i + 1}`}
                value={t.batasBawah}
                onChange={(e) => ubahTier(t.id, { batasBawah: e.target.value })}
              />
              <Input
                type="number"
                min={0}
                placeholder="Bonus"
                aria-label={`Bonus tingkat ${i + 1}`}
                value={t.bonus}
                onChange={(e) => ubahTier(t.id, { bonus: e.target.value })}
              />
              <label className="flex shrink-0 items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={t.perKelipatan}
                  onChange={(e) => ubahTier(t.id, { perKelipatan: e.target.checked })}
                />
                Per kelipatan
              </label>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Hapus tingkat ${i + 1}`}
                disabled={tiers.length === 1}
                onClick={() => setTiers((lama) => lama.filter((x) => x.id !== t.id))}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              setTiers((lama) => [
                ...lama,
                { id: Math.max(...lama.map((t) => t.id)) + 1, batasBawah: "", bonus: "", perKelipatan: false },
              ])
            }
          >
            <Plus className="size-4" />
            Tambah tingkat
          </Button>
        </div>
      )}

      {galat && <p className="text-xs text-destructive">{galat}</p>}
      <Button type="submit" disabled={pending}>
        {pending ? "Menyimpan..." : "Simpan"}
      </Button>
    </form>
  );
}
