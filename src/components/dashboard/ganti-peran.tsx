"use client";

// Pindah PT / Peran tanpa login ulang. Muncul bila akun punya lebih dari satu
// pasangan (peran utama + peran tambahan), atau peran aktif sesi tak lagi ada
// di daftar. Data diambil sendiri lewat server action supaya layout yang
// memasangnya tidak perlu diubah.
// Setelah pindah, halaman dimuat ulang penuh ke "/" supaya layout server
// membaca cookie sesi yang baru dan middleware mengarahkan sesuai PT.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Check, Loader2 } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { daftarPeranSayaAction, gantiPeranAction } from "@/lib/ganti-peran-actions";
import type { PasanganPeran } from "@/lib/queries/akun";
import { cn } from "@/lib/utils";

/** Kelompokkan pasangan per PT, mempertahankan urutan (utama dulu). */
export function kelompokkanPerPt(daftar: PasanganPeran[]): { perusahaanId: number; perusahaanNama: string; pasangan: PasanganPeran[] }[] {
  const hasil: { perusahaanId: number; perusahaanNama: string; pasangan: PasanganPeran[] }[] = [];
  for (const p of daftar) {
    let grup = hasil.find((g) => g.perusahaanId === p.perusahaanId);
    if (!grup) {
      grup = { perusahaanId: p.perusahaanId, perusahaanNama: p.perusahaanNama, pasangan: [] };
      hasil.push(grup);
    }
    grup.pasangan.push(p);
  }
  return hasil;
}

function useDaftarPeran() {
  const [data, setData] = useState<{ aktifPeranId: number | null; daftar: PasanganPeran[] } | null>(null);
  useEffect(() => {
    let batal = false;
    daftarPeranSayaAction().then((hasil) => {
      if (!batal) setData(hasil);
    });
    return () => {
      batal = true;
    };
  }, []);
  return data;
}

function ItemPasangan({
  pasangan,
  aktif,
  sibuk,
  onPilih,
}: {
  pasangan: PasanganPeran;
  aktif: boolean;
  sibuk: boolean;
  onPilih: (p: PasanganPeran) => void;
}) {
  return (
    <DropdownMenuItem disabled={sibuk} onClick={() => onPilih(pasangan)}>
      <Check className={cn("size-4", aktif ? "opacity-100" : "opacity-0")} />
      <span className="min-w-0 flex-1 truncate">{pasangan.peranNama}</span>
      {pasangan.utama && <span className="text-[11px] text-muted-foreground">utama</span>}
    </DropdownMenuItem>
  );
}

export function GantiPeran({ varian }: { varian: "sidebar" | "menu" | "chip" }) {
  const data = useDaftarPeran();
  const [sibuk, setSibuk] = useState(false);

  if (!data || data.daftar.length === 0) return null;
  const { aktifPeranId, daftar } = data;
  const aktif = daftar.find((p) => p.peranId === aktifPeranId) ?? null;
  // Satu pasangan saja biasanya disembunyikan, kecuali peran aktif sesi tidak
  // ada di daftar (mis. peran tambahannya baru dicabut): tetap tampil supaya
  // bisa kembali ke peran utama tanpa keluar-masuk.
  if (daftar.length === 1 && (aktifPeranId == null || aktif != null)) return null;
  const kelompok = kelompokkanPerPt(daftar);

  async function pilih(p: PasanganPeran) {
    if (p.peranId === aktifPeranId || sibuk) return;
    setSibuk(true);
    const hasil = await gantiPeranAction(p.peranId);
    if (!hasil.success) {
      setSibuk(false);
      toast.error(hasil.error);
      return;
    }
    window.location.assign("/");
  }

  const isiMenu = kelompok.map((g, i) => (
    <DropdownMenuGroup key={g.perusahaanId}>
      {i > 0 && <DropdownMenuSeparator />}
      <DropdownMenuLabel>{g.perusahaanNama}</DropdownMenuLabel>
      {g.pasangan.map((p) => (
        <ItemPasangan key={p.peranId} pasangan={p} aktif={p.peranId === aktifPeranId} sibuk={sibuk} onPilih={pilih} />
      ))}
    </DropdownMenuGroup>
  ));

  if (varian === "menu") {
    return (
      <>
        {/* Div biasa, bukan DropdownMenuLabel: GroupLabel Base UI wajib di dalam Group. */}
        <div className="flex items-center gap-1.5 px-1.5 py-1 text-xs font-medium text-muted-foreground">
          <ArrowLeftRight className="size-3.5" />
          Pindah PT / Peran
        </div>
        {kelompok.map((g) => (
          <DropdownMenuGroup key={g.perusahaanId}>
            <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">{g.perusahaanNama}</DropdownMenuLabel>
            {g.pasangan.map((p) => (
              <ItemPasangan key={p.peranId} pasangan={p} aktif={p.peranId === aktifPeranId} sibuk={sibuk} onPilih={pilih} />
            ))}
          </DropdownMenuGroup>
        ))}
        <DropdownMenuSeparator />
      </>
    );
  }

  if (varian === "chip") return <PemicuChip aktif={aktif} sibuk={sibuk} isiMenu={isiMenu} />;
  return <PemicuSidebar aktif={aktif} sibuk={sibuk} isiMenu={isiMenu} />;
}

// Chip ringkas untuk kepala aplikasi seluler (mis. Aplikasi Satpam): PT aktif
// selalu terlihat dan bisa dipindah sekali ketuk tanpa keluar-masuk akun.
function PemicuChip({ aktif, sibuk, isiMenu }: { aktif: PasanganPeran | null; sibuk: boolean; isiMenu: React.ReactNode }) {
  const label = aktif ? aktif.perusahaanNama : "Pindah PT";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={aktif ? `Pindah PT / Peran (aktif: ${aktif.perusahaanNama} · ${aktif.peranNama})` : "Pindah PT / Peran"}
            aria-label="Pindah PT / Peran"
            className="flex h-8 max-w-[11rem] min-w-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium transition-colors hover:bg-muted"
          />
        }
      >
        {sibuk ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <ArrowLeftRight className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 truncate">{label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        {isiMenu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PemicuSidebar({ aktif, sibuk, isiMenu }: { aktif: PasanganPeran | null; sibuk: boolean; isiMenu: React.ReactNode }) {
  const { isMobile } = useSidebar();
  const label = aktif ? `${aktif.perusahaanNama} · ${aktif.peranNama}` : "Pindah PT / Peran";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={`Pindah PT / Peran (aktif: ${label})`}
            aria-label="Pindah PT / Peran"
            className="flex h-8 min-w-0 items-center gap-2 rounded-lg px-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          />
        }
      >
        {sibuk ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <ArrowLeftRight className="size-3.5 shrink-0" />}
        <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">{label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={8} className="w-60">
        {isiMenu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
