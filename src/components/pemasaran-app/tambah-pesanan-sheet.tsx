"use client";

// Tombol "Pesan / Tawar" Aplikasi Pemasaran: membuat SO atau mencatat penawaran
// lewat chat/telepon TANPA kunjungan. Form pesanan sama dengan yang di detail
// mitra (BuatPesananForm).
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Search, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { BuatPesananForm } from "@/components/pemasaran-app/buat-pesanan-sheet";
import { getMitraListAction, tambahLogPenawaranMarketingAction } from "@/app/mkesindo/pemasaran-app/actions";
import type { MitraRow } from "@/lib/queries/mitra";

type Mode = "pesanan" | "penawaran";

const MODE: { key: Mode; label: string }[] = [
  { key: "pesanan", label: "Pesanan" },
  { key: "penawaran", label: "Penawaran" },
];

export function TambahPesananSheet() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="absolute bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] left-4 z-30 flex items-center gap-2 rounded-full border bg-card px-4 py-3 text-sm font-medium text-foreground shadow-lg transition-transform hover:scale-105"
      >
        <ShoppingCart className="size-4" /> Pesan / Tawar
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[90dvh] gap-0 overflow-y-auto rounded-t-2xl">
          {/* Isi dipasang baru tiap dibuka, jadi pilihan & isian selalu kosong. */}
          <IsiSheet onSelesai={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}

function IsiSheet({ onSelesai }: { onSelesai: () => void }) {
  const [mode, setMode] = useState<Mode>("pesanan");
  const [daftar, setDaftar] = useState<MitraRow[] | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [cari, setCari] = useState("");
  const [mitra, setMitra] = useState<MitraRow | null>(null);

  useEffect(() => {
    let batal = false;
    getMitraListAction()
      .then((res) => {
        if (batal) return;
        if (res.success) setDaftar(res.data);
        else setGalat(res.error);
      })
      .catch(() => {
        if (!batal) setGalat("Gagal memuat daftar mitra.");
      });
    return () => {
      batal = true;
    };
  }, []);

  const q = cari.trim().toLowerCase();
  // Mitra nonaktif tidak bisa dipesankan, tapi tetap bisa ditawari.
  const pilihan = (daftar ?? []).filter(
    (m) => (mode === "penawaran" || !m.IsSuspended) && (!q || m.Name.toLowerCase().includes(q))
  );

  function gantiMode(next: Mode) {
    setMode(next);
    if (next === "pesanan" && mitra?.IsSuspended) setMitra(null);
  }

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle>Pesanan &amp; Penawaran</SheetTitle>
        <SheetDescription>Tanpa kunjungan.</SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-3 px-4 pt-4">
        <div className="grid grid-cols-2 gap-2">
          {MODE.map((m) => (
            <Button
              key={m.key}
              type="button"
              variant={mode === m.key ? "default" : "outline"}
              onClick={() => gantiMode(m.key)}
              aria-pressed={mode === m.key}
            >
              {m.label}
            </Button>
          ))}
        </div>

        {mitra ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <p className="min-w-0 truncate text-sm font-medium">{mitra.Name}</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMitra(null)}>
              Ganti
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 pb-4">
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Cari nama mitra..." className="pl-8" value={cari} onChange={(e) => setCari(e.target.value)} />
            </div>
            {galat ? (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{galat}</p>
            ) : !daftar ? (
              <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Memuat mitra…
              </p>
            ) : pilihan.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Mitra tidak ditemukan.</p>
            ) : (
              <div className="flex max-h-[45dvh] flex-col overflow-y-auto rounded-lg border">
                {pilihan.map((m) => (
                  <button
                    key={m.BusinessPartnerID}
                    type="button"
                    onClick={() => setMitra(m)}
                    className="flex flex-col border-b px-3 py-2 text-left last:border-b-0 hover:bg-muted"
                  >
                    <span className="truncate text-sm font-medium">{m.Name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {m.Wilayah ?? "-"}
                      {m.Kecamatan ? ` - ${m.Kecamatan}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {mitra &&
        (mode === "pesanan" ? (
          <BuatPesananForm key={mitra.BusinessPartnerID} mitra={mitra} onSelesai={onSelesai} />
        ) : (
          <PenawaranForm key={mitra.BusinessPartnerID} businessPartnerId={mitra.BusinessPartnerID} onSelesai={onSelesai} />
        ))}
    </>
  );
}

function PenawaranForm({ businessPartnerId, onSelesai }: { businessPartnerId: string; onSelesai: () => void }) {
  const [saluran, setSaluran] = useState<"Chat" | "Telepon">("Chat");
  const [hasil, setHasil] = useState("");
  const [angka, setAngka] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const angkaNilai = angka === "" ? null : Number(angka);
  const angkaValid = angkaNilai == null || (Number.isFinite(angkaNilai) && angkaNilai >= 0);
  const bisaKirim = (hasil.trim() !== "" || angkaNilai != null) && angkaValid && !pending;

  function kirim() {
    if (!bisaKirim) return;
    setError(null);
    startTransition(async () => {
      const res = await tambahLogPenawaranMarketingAction({
        businessPartnerId,
        contactType: saluran,
        hasilPenawaran: hasil.trim() || null,
        angkaPemesanan: angkaNilai,
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      toast.success("Penawaran dicatat.");
      onSelesai();
    });
  }

  return (
    <>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label>Melalui</Label>
          <div className="grid grid-cols-2 gap-2">
            {(["Chat", "Telepon"] as const).map((s) => (
              <Button
                key={s}
                type="button"
                variant={saluran === s ? "default" : "outline"}
                onClick={() => setSaluran(s)}
                aria-pressed={saluran === s}
              >
                {s}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="penawaran-hasil">Hasil penawaran</Label>
          <Textarea id="penawaran-hasil" maxLength={500} value={hasil} onChange={(e) => setHasil(e.target.value)} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="penawaran-angka">Angka pemesanan (kantong)</Label>
          <Input
            id="penawaran-angka"
            type="number"
            inputMode="numeric"
            min={0}
            value={angka}
            onChange={(e) => setAngka(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Isi hasil penawaran atau angka pemesanan. Angka di sini tidak membuat pesanan.
          </p>
        </div>

        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      </div>

      <SheetFooter className="border-t">
        <Button type="button" onClick={kirim} disabled={!bisaKirim} className="w-full gap-1.5">
          {pending && <Loader2 className="size-4 animate-spin" />}
          Simpan Penawaran
        </Button>
      </SheetFooter>
    </>
  );
}
