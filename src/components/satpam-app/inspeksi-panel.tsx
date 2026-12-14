"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { User, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatTime, formatDate, formatKemasanQty } from "@/lib/format";
import type { SatpamInspectionCard, SatpamTimelineEntry } from "@/lib/queries/satpam-inspection";
import { VerticalTimeline, VerticalTimelineItem } from "@/components/ui/vertical-timeline";
import { CheckSummary } from "@/components/vehicle-check-summary";
import { getVehicleChecksForJadwalAction } from "@/app/mkesindo/(dashboard)/delivery/actions";
import { getCekBalokSatpamAction } from "@/app/mkesindo/satpam-app/actions";
import { cn } from "@/lib/utils";
import type { VehicleCheckRow } from "@/lib/vehicle-check-types";

// Warna label PT: PT Es Kristal pemilik akun netral, PT lain berwarna
// supaya kartu campuran mudah dibedakan sekilas.
function LabelPt({ pt, nama, utama }: { pt: string; nama: string; utama: boolean }) {
  return (
    <span
      data-pt={pt}
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
        utama ? "bg-muted text-muted-foreground" : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
      )}
    >
      {nama}
    </span>
  );
}

function hrefInspeksi(card: SatpamInspectionCard): string {
  return card.ritId
    ? `/mkesindo/satpam-app/inspeksi-balok/${card.pt}/${encodeURIComponent(card.ritId)}?tipe=${card.tipe}`
    : `/mkesindo/satpam-app/inspeksi/${card.jadwalId}?tipe=${card.tipe}`;
}

function InspectionCard({ card, ptUtama }: { card: SatpamInspectionCard; ptUtama: string }) {
  const router = useRouter();
  const ready = card.status === "Terbit";
  // Kedatangan shows when the armada is estimated back at the pabrik
  // (JamAktualBerangkat + estimated travel time), not the original
  // departure schedule — falls back to jamJadwal only if the estimate
  // genuinely isn't available (see the field's own doc comment).
  const displayTime = card.tipe === "DATANG" && card.jamEstimasiKedatangan ? card.jamEstimasiKedatangan : card.jamJadwal;

  return (
    <Card className={`flex flex-row overflow-hidden p-0 ${ready ? "border-warning/40" : ""}`}>
      <div className={`w-2 shrink-0 ${ready ? "bg-warning" : "bg-border"}`} />
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="mb-1">
              <LabelPt pt={card.pt} nama={card.ptNama} utama={card.pt === ptUtama} />
            </div>
            <p className="font-display text-lg font-semibold leading-tight">
              {card.armadaNama}
              {card.vehicleNo && card.vehicleNo !== card.armadaNama ? ` — ${card.vehicleNo}` : ""}
            </p>
            <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
              <User className="size-4" /> {card.driverName ?? "Belum ada driver"}
            </p>
          </div>
          {!card.tanpaJam && (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="flex items-center gap-1 rounded bg-muted px-2 py-1 font-mono text-sm">
                <Clock className="size-3.5" /> {formatTime(displayTime)}
              </span>
              <span className="text-xs text-muted-foreground">{formatDate(displayTime)}</span>
            </div>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between border-t pt-2">
          <span className="text-sm text-muted-foreground">
            {card.teksQty ??
              (card.tipe === "DATANG" ? formatKemasanQty(card.qtyRetur10KG, card.qtyRetur5KG) : formatKemasanQty(card.qty10KG, card.qty5KG))}
          </span>
          {ready ? (
            <Button
              size="sm"
              className="bg-warning text-warning-foreground hover:bg-warning/90"
              onClick={() => router.push(hrefInspeksi(card))}
            >
              Inspeksi
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled>
              Proses Muat
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

// Departed/completed cards used to simply vanish from the active list with
// no way back in — this makes the "Riwayat Hari Ini" entry clickable to
// re-open a read-only view of what was actually recorded (photos +
// odometer + fuel + muatan), fetched on demand via the same
// getVehicleChecksForJadwalAction the desktop dialog already uses.
function TimelineCard({ entry, ptUtama }: { entry: SatpamTimelineEntry; ptUtama: string }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<VehicleCheckRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleOpen() {
    setOpen(true);
    if (check) return;
    setLoading(true);
    setError(null);
    const muat: Promise<VehicleCheckRow[]> = entry.ritId
      ? getCekBalokSatpamAction(entry.pt, entry.vehicleCheckId).then((r) => {
          if (!r.success) throw new Error(r.error);
          return r.data ? [r.data] : [];
        })
      : getVehicleChecksForJadwalAction(entry.jadwalId);
    muat
      .then((checks) => {
        const found = checks.find((c) => c.vehicleCheckId === entry.vehicleCheckId);
        if (!found) {
          setError("Data cek kendaraan tidak ditemukan.");
          return;
        }
        setCheck(found);
      })
      .catch(() => setError("Gagal memuat data cek kendaraan."))
      .finally(() => setLoading(false));
  }

  return (
    <>
      <Card
        role="button"
        tabIndex={0}
        onClick={handleOpen}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && handleOpen()}
        className="cursor-pointer p-3 text-left transition-colors active:bg-muted/50"
      >
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          <LabelPt pt={entry.pt} nama={entry.ptNama} utama={entry.pt === ptUtama} />
          {entry.tipe === "BERANGKAT" ? "Cek Berangkat" : "Cek Datang"} — {entry.armadaNama}
          {entry.vehicleNo && entry.vehicleNo !== entry.armadaNama ? ` (${entry.vehicleNo})` : ""}
        </p>
        <p className="text-xs text-muted-foreground">
          {entry.driverName ?? "Tanpa driver"} &mdash; {entry.odometerKM.toLocaleString("id-ID")} KM
        </p>
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {entry.tipe === "BERANGKAT" ? "Cek Berangkat" : "Cek Datang"} — {entry.armadaNama}
            </DialogTitle>
          </DialogHeader>
          {loading && <p className="text-sm text-muted-foreground">Memuat...</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {check && <CheckSummary check={check} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

// Konten tab "Inspeksi" — diekstrak dari SatpamBerandaClient lama, minus
// <header>-nya (header sekarang dimiliki SatpamTabShell, dipakai bersama
// oleh ketiga tab).
export function InspeksiPanel({
  cards,
  timeline,
  galat,
  active,
}: {
  cards: SatpamInspectionCard[];
  timeline: SatpamTimelineEntry[];
  galat: string[];
  active: boolean;
}) {
  const [tab, setTab] = useState<"BERANGKAT" | "DATANG">("BERANGKAT");
  // Antrean gabungan semua PT; saringan PT opsional ("" = semua).
  const [ptSaring, setPtSaring] = useState("");
  const daftarPt = [...new Map([...cards, ...timeline].map((c) => [c.pt, c.ptNama])).entries()];
  // PT Es Kristal pemilik akun = entri tanpa ritId (label netral).
  const ptUtama = [...cards, ...timeline].find((c) => !c.ritId)?.pt ?? "";
  const cocokPt = (pt: string) => !ptSaring || pt === ptSaring;
  const filtered = cards.filter((c) => c.tipe === tab && cocokPt(c.pt));
  const timelineTampil = timeline.filter((t) => cocokPt(t.pt));
  const router = useRouter();

  // Polling only runs while this panel is the visible/active tab -- if it
  // kept running while hidden behind Patroli/Tamu, router.refresh() would
  // fire while Next's router believes the current route is that OTHER
  // tab's path (history.replaceState alone is enough for Next's App Router
  // to update its internal "current route" tracking, confirmed via network
  // log), causing a real remount that resets this component's own `tab`
  // state. Starting/stopping the interval on `active` keeps refresh timing
  // aligned with whichever route Next's router actually believes is current.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), 30000);
    return () => clearInterval(id);
  }, [router, active]);

  // Tidak pakai min-h-screen di sini (beda dari beranda-client.tsx lama) --
  // panel ini akan dibungkus wrapper h-full overflow-y-auto milik shell
  // (Task 2/3), bukan lagi dirender sebagai halaman penuh sendiri.
  return (
    <div className="flex flex-col bg-background">
      <Tabs value={tab} onValueChange={(v) => setTab(v as "BERANGKAT" | "DATANG")} className="flex-1">
        <div className="px-4 pt-3">
          <TabsList className="w-full">
            <TabsTrigger value="BERANGKAT" className="flex-1">
              Keberangkatan
            </TabsTrigger>
            <TabsTrigger value="DATANG" className="flex-1">
              Kedatangan
            </TabsTrigger>
          </TabsList>
        </div>
        {daftarPt.length > 1 && (
          <div role="radiogroup" aria-label="Saring PT" className="flex gap-1.5 overflow-x-auto px-4 pt-3">
            {[["", "Semua"] as const, ...daftarPt].map(([kode, nama]) => (
              <button
                key={kode || "semua"}
                type="button"
                role="radio"
                aria-checked={ptSaring === kode}
                onClick={() => setPtSaring(kode)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  ptSaring === kode ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
                )}
              >
                {nama}
                {kode && ` (${cards.filter((c) => c.pt === kode && c.tipe === tab).length})`}
              </button>
            ))}
          </div>
        )}
        <TabsContent value={tab} className="flex flex-col gap-3 px-4 py-4">
          {galat.map((g) => (
            <p key={g} className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {g} Coba muat ulang sebentar lagi.
            </p>
          ))}
          <p className="text-sm text-muted-foreground">Menunggu Inspeksi ({filtered.length})</p>
          {filtered.map((c) => (
            <InspectionCard key={`${c.pt}-${c.ritId ?? c.jadwalId}-${c.tipe}`} card={c} ptUtama={ptUtama} />
          ))}
          {filtered.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">Tidak ada yang perlu diinspeksi.</p>
          )}
        </TabsContent>
      </Tabs>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        <h2 className="font-display text-base font-semibold">Riwayat Hari Ini</h2>
        {timelineTampil.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Belum ada aktivitas hari ini.</p>
        ) : (
          <VerticalTimeline>
            {timelineTampil.map((entry, i) => (
              <VerticalTimelineItem
                key={`${entry.pt}-${entry.vehicleCheckId}`}
                time={formatTime(entry.checkedAt)}
                isLast={i === timelineTampil.length - 1}
              >
                <TimelineCard entry={entry} ptUtama={ptUtama} />
              </VerticalTimelineItem>
            ))}
          </VerticalTimeline>
        )}
      </div>
    </div>
  );
}
