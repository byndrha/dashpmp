"use client";

import { StatusHealthCheck, type RingkasHealthCheck } from "@/components/dashboard/status-health-check";
import { konfirmasi } from "@/components/konfirmasi";
import { DndContext, useDraggable, useDroppable, useSensor, useSensors, PointerSensor, type DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, Plus, User, Combine, Share2, ChevronDown, Loader2, Image as ImageIcon, List, ShoppingBag, Truck, Package, Settings, ArrowUpRight, ArrowDownLeft, Check, X } from "lucide-react";
import { Petunjuk } from "@/components/ui/petunjuk";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ArmadaManager, ArmadaFormDialog, STATUS_BADGE, rowToForm } from "@/components/dashboard/armada-dialog";
import { ArmadaConflictDialog } from "@/components/dashboard/armada-conflict-dialog";
import { DriverManager } from "@/components/dashboard/driver-manager";
import { RouteValidationDialog, type RouteValidationDialogHandle } from "@/components/dashboard/route-validation-dialog";
import { UbahPemesananDialog, type UbahPemesananTarget } from "@/components/dashboard/ubah-pemesanan-dialog";
import { formatDate, formatTime, formatTimeWib, formatKemasanQty } from "@/lib/format";
import { mergeImagesGrid, shareImageBlob, shareTextBlock } from "@/lib/share-image";
import { PratinjauBagikanRute, type BagianRute } from "@/components/dashboard/pratinjau-bagikan-rute";
import { ROLLOVER_HOUR, shiftDateISO, resolveBusinessDateTime, naiveWibTransDateToUtcInstant } from "@/lib/business-date";
import { cn } from "@/lib/utils";
import type { ArmadaRow, ArmadaInput } from "@/lib/queries/armada";
import { jumlahBanArmada } from "@/lib/vehicle-check-types";
import type { ArmadaGpsRingkas } from "@/lib/queries/armada-gps";
import type { ExpeditionVehicleOption } from "@/lib/queries/expedition";
import type {
  JadwalCard as JadwalCardData,
  AvailableSalesOrder,
  ExternalDelivery,
  ArmadaConflictInfo,
  TakeawayOrder,
} from "@/lib/queries/pengiriman-jadwal";
import type { DriverOption } from "@/lib/queries/delivery";
import type { ArmadaActivity, ArmadaActivityType } from "@/lib/armada-activity-types";
import { ARMADA_ACTIVITY_TYPES, ARMADA_ACTIVITY_LABEL } from "@/lib/armada-activity-types";
import type { DriverProfileRow } from "@/lib/queries/driver-profile";
import {
  createJadwalDraftAction,
  getAvailableSalesOrdersAction,
  updateJadwalDriverTimeAction,
  updateJadwalArmadaAction,
  updateArmadaAction,
  createArmadaActivityAction,
  updateArmadaActivityAction,
  deleteArmadaActivityAction,
  mergeExternalDeliveriesAction,
  getMaxSalesOrderTransDateForDeliveriesAction,
  checkArmadaConflictAction,
} from "@/app/mkesindo/(dashboard)/delivery/actions";

// 24-hour axis, but the per-hour width is now derived from the available
// container width at render time (see useContainerWidth below) instead of a
// fixed 80px — a fixed width made the timeline wider than most screens,
// forcing a long horizontal scrollbar. DAY_WIDTH now equals the container's
// own width MINUS the sticky info column (INFO_COL_WIDTH, matching w-56),
// since that column shares the same scroll container and permanently eats
// into its width — omitting it here previously left a residual ~224px of
// overflow no matter how wide the screen was.
const MIN_HOUR_WIDTH = 28;
// Wide enough that Draft/Terbit cards keep their 4 lines of text legible
// even when several land in the same hour and get pushed into separate
// lanes (assignLanes) instead of overlapping.
const MIN_CARD_WIDTH = 92;
const INFO_COL_WIDTH = 224;
const DATE_SEGMENT_HEIGHT = 20;
// Batas atas sumbu waktu bila diperpanjang melewati akhir hari penjualan
// (24 = tepat satu hari penjualan; 48 = sampai 14.00 hari berikutnya).
const BATAS_JAM_PERPANJANGAN = 48;
const HOUR_RULER_HEIGHT = 20;
// Setinggi kolom info armada di kiri (foto + ringkasan), supaya kartu
// mengisi barisnya dan tidak menyisakan ruang kosong di atas lajur Driver.
const CARD_HEIGHT = 80;
const CARD_GAP = 4;
const ROW_TOP_PADDING = 8;
// Lajur Driver dulu setinggi satu kartu penuh (64 px) hanya untuk satu nama;
// kini strip tipis supaya satu armada tidak memakan ruang berlebih.
const DRIVER_LANE_HEIGHT = 26;
const DRIVER_BLOCK_HEIGHT = 20;
// Kartu Takeaway: lebih pendek & lebih lebar dari kartu jadwal supaya nama
// mitra terbaca dan barisnya tidak menjulang saat banyak yang bertumpuk.
const TAKEAWAY_CARD_HEIGHT = 36;
const TAKEAWAY_CARD_WIDTH = 116;
// Titik status di sudut foto armada (kolom info papan).
const STATUS_DOT: Record<ArmadaRow["Status"], string> = {
  Baik: "bg-emerald-500",
  Rusak: "bg-destructive",
  Perbaikan: "bg-warning",
  Tertahan: "bg-muted-foreground",
};

// Timeline-relative hour (0-24), not the actual wall-clock hour — the axis
// starts at ROLLOVER_HOUR (14:00 WIB) and wraps to ROLLOVER_HOUR the next
// day, matching the business-date label the board is keyed on (see
// ROLLOVER_HOUR in business-date.ts). An actual 15:00 departure lands at
// timeline position 1, actual 02:00 lands at position 12, etc.
function hourFraction(value: string | Date): number {
  const d = new Date(value);
  const hour = d.getHours() + d.getMinutes() / 60;
  return (hour - ROLLOVER_HOUR + 24) % 24;
}

// Same purpose as hourFraction, but for a "naive WIB" timestamp (raw UTC
// components ARE the WIB wall-clock value — see business-date.ts's own
// convention, e.g. DeliveryOrder.TransDate for Takeaway/desktop-ERP rows)
// instead of a genuine true-UTC instant like JamJadwal. hourFraction's
// plain .getHours()/.getMinutes() are LOCAL-timezone getters — correct
// only when the underlying value is real true-UTC, so a WIB-set browser
// converts it correctly for display. Applying those to an already
// WIB-labeled naive value shifts it by another +7h on top, which is
// exactly why Takeaway and ExternalDoCard cards used to render up to 7
// hours later on the timeline than their own (correctly shown, via
// formatTimeWib) label time — confirmed live 2026-08-31.
function hourFractionNaiveWib(value: string | Date): number {
  const d = new Date(value);
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
  return (hour - ROLLOVER_HOUR + 24) % 24;
}

// Posisi awal kartu jadwal di sumbu periode papan (jam). Kartu lanjutan
// (keberangkatan periode sebelumnya yang masih berjalan saat periode ini
// dimulai) bernilai negatif — kartunya terpotong di tepi kiri sumbu.
function mulaiJamJadwal(j: Pick<JadwalCardData, "JamJadwal" | "Lanjutan">): number {
  return hourFraction(j.JamJadwal) - (j.Lanjutan ? 24 : 0);
}

interface TimelineBlock {
  key: string;
  left: number;
  width: number;
}

// Multiple cards can legitimately share the same Armada + time slot (e.g.
// two Pemesanan submitted for the same departure, or a Pengiriman that
// overlaps a manually-logged Perawatan) — without lane assignment they'd
// all render at the exact same absolute {left, top}, perfectly overlapping
// so only the topmost one is visible/clickable even though every one of
// them still exists. Greedy interval-graph-coloring: sort by horizontal
// position, place each block in the first lane whose previous occupant
// doesn't overlap it, else open a new lane. Generic over pixel-space
// blocks so the same function lanes Jadwal cards, ArmadaActivity cards,
// and the auto-derived Memuat/Perjalanan/Kembali segments together.
function assignLanes(blocks: TimelineBlock[]): { laneOf: Map<string, number>; laneCount: number } {
  const sorted = [...blocks].sort((a, b) => a.left - b.left);
  const laneEnds: number[] = [];
  const laneOf = new Map<string, number>();
  for (const b of sorted) {
    const right = b.left + b.width;
    let lane = laneEnds.findIndex((end) => end <= b.left);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(right);
    } else {
      laneEnds[lane] = right;
    }
    laneOf.set(b.key, lane);
  }
  return { laneOf, laneCount: laneEnds.length };
}

// Real-time duration in hours between two datetimes — timezone-agnostic
// (epoch difference), unlike hourFraction which is only meaningful for a
// single point on the ROLLOVER_HOUR-based axis.
function durationHours(start: string | Date, end: string | Date): number {
  return (new Date(end).getTime() - new Date(start).getTime()) / 3_600_000;
}

// Measures the scroll container's own clientWidth on mount and on resize,
// so the 24h axis can be sized to fit it exactly.
function useContainerWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(MIN_HOUR_WIDTH * 24);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}

// Keeps followerRef's sticky `top` pinned exactly to anchorRef's current
// bottom edge (both read live via getBoundingClientRect, viewport-relative)
// — stacks the timeline header directly below the sticky CardHeader with no
// gap. Deliberately NOT "measure CardHeader's height once, then compute
// top-14 + height": that approach drifted out of sync with the header's
// real rendered height (e.g. when its button/date-picker row wraps to a
// second line on a narrower viewport), leaving a visible blank gap between
// the two sticky bars. Reading the anchor's actual live bottom edge on every
// scroll/resize is self-correcting instead — whatever height CardHeader
// ends up at, the follower always lands exactly at its bottom edge. Writes
// directly to the DOM (no React state) to stay cheap on scroll.
function useStickyBelow(anchorRef: React.RefObject<HTMLElement | null>, followerRef: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    function sync() {
      const anchor = anchorRef.current;
      const follower = followerRef.current;
      if (!anchor || !follower) return;
      follower.style.top = `${anchor.getBoundingClientRect().bottom}px`;
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    const resizeObserver = new ResizeObserver(sync);
    if (anchorRef.current) resizeObserver.observe(anchorRef.current);
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      resizeObserver.disconnect();
    };
  }, [anchorRef, followerRef]);
}

function CreateJadwalDialog({
  open,
  onOpenChange,
  armadaId,
  businessDate,
  kapasitasMaks,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  armadaId: number | null;
  businessDate: string;
  // Hard-caps total selected Qty against the target Armada's KapasitasMaks —
  // null means no limit has been configured, so nothing is disabled.
  kapasitasMaks: number | null;
}) {
  const [available, setAvailable] = useState<AvailableSalesOrder[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [time, setTime] = useState("08:00");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ info: ArmadaConflictInfo; jamJadwal: Date } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    // Resets the form when the dialog re-opens for a new Armada — not
    // derivable from render since these are user-editable fields.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(new Set());
    setTime("08:00");
    setError(null);
    setConflict(null);
    getAvailableSalesOrdersAction(businessDate).then(setAvailable);
  }, [open, businessDate]);

  const selectedQty = useMemo(
    () => available.filter((so) => selected.has(so.SalesOrderID)).reduce((sum, so) => sum + so.Qty, 0),
    [available, selected]
  );

  function toggle(id: string, qty: number) {
    setSelected((prev) => {
      const isSelected = prev.has(id);
      if (!isSelected && kapasitasMaks != null && selectedQty + qty > kapasitasMaks) {
        return prev;
      }
      const next = new Set(prev);
      if (isSelected) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function doCreate(jamJadwal: Date) {
    if (armadaId == null) return;
    startTransition(async () => {
      const result = await createJadwalDraftAction({
        armadaId,
        jamJadwal,
        salesOrderIds: [...selected],
      });
      if (!result.success) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
    });
  }

  function handleSubmit() {
    if (armadaId == null || selected.size === 0) return;
    setError(null);
    const jamJadwal = resolveBusinessDateTime(businessDate, time);
    startTransition(async () => {
      const check = await checkArmadaConflictAction(armadaId, jamJadwal, selectedQty, null);
      if (check) {
        setConflict({ info: check, jamJadwal });
        return;
      }
      doCreate(jamJadwal);
    });
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Keberangkatan Baru</DialogTitle>
          <DialogDescription>
            Pilih Sales Order yang akan menjadi DO pada keberangkatan ini. Driver &amp; rute divalidasi setelah draft
            dibuat — dokumen DO baru terbit saat klik Berangkat.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <TimeInput value={time} onChange={setTime} />
            {kapasitasMaks != null && (
              <span
                className={cn(
                  "ml-auto text-xs tabular-nums",
                  selectedQty > kapasitasMaks ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {selectedQty} / {kapasitasMaks} kantong
              </span>
            )}
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border">
            {available.map((so) => {
              const isSelected = selected.has(so.SalesOrderID);
              const overCapacity = !isSelected && kapasitasMaks != null && selectedQty + so.Qty > kapasitasMaks;
              const transDate = so.TransDate ? new Date(so.TransDate) : null;
              const dueDate = so.DueDate ? new Date(so.DueDate) : null;
              const fmtTgl = (d: Date) => d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
              const fmtJam = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
              return (
                <button
                  key={so.SalesOrderID}
                  type="button"
                  disabled={overCapacity}
                  onClick={() => toggle(so.SalesOrderID, so.Qty)}
                  className={cn(
                    "flex flex-col gap-0.5 px-3 py-2 text-left text-sm transition-colors",
                    isSelected && "bg-primary/10",
                    !isSelected && !overCapacity && "hover:bg-muted",
                    overCapacity && "cursor-not-allowed opacity-40"
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium">
                      {so.CustomerName}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatKemasanQty(so.Qty10KG, so.Qty5KG)}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span>{so.Wilayah}</span>
                    <span>·</span>
                    {transDate && <span>dibuat {fmtTgl(transDate)}</span>}
                    {dueDate && <><span>·</span><span>kirim {fmtTgl(dueDate)} {fmtJam(dueDate)}</span></>}
                    {so.BonusQty > 0 && (
                      <><span>·</span><span className="text-primary">+{Math.round(so.BonusQty)} bonus</span></>
                    )}
                    {overCapacity && <><span>·</span><span className="text-destructive">kapasitas penuh</span></>}
                  </span>
                </button>
              );
            })}
            {available.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">Tidak ada SO yang tersedia.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button disabled={pending || selected.size === 0 || armadaId == null} onClick={handleSubmit} className="ml-auto">
            {pending ? "Menyimpan..." : `Buat Draft (${selected.size} SO)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {conflict && (
      <ArmadaConflictDialog
        conflict={conflict.info}
        onCancel={() => setConflict(null)}
        onConfirm={() => {
          const jamJadwal = conflict.jamJadwal;
          setConflict(null);
          doCreate(jamJadwal);
        }}
      />
    )}
    </>
  );
}

// Turns a manually-picked set of external (desktop-ERP) DeliveryOrder cards
// into one real Draft Jadwal — see mergeExternalDeliveriesIntoJadwal's own
// comment for why Draft (not Terbit): it's what unlocks full editing
// (time, driver, stop order) via the existing Validasi Rute UI afterwards.
function MergeExternalDialog({
  open,
  onOpenChange,
  armadaId,
  deliveries,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  armadaId: number | null;
  deliveries: ExternalDelivery[];
  onDone: () => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("08:00");
  // Full ceiled SalesOrder.TransDate (date + time), kept alongside `date`/
  // `time`'s own display strings — submitting the auto-filled default must
  // reuse this Date directly rather than re-derive it from `date`+`time`.
  // Once the user touches either field, `date`+`time` are combined directly
  // (same free, un-derived combination route-validation-dialog.tsx's own
  // date/time editor already uses) instead of going through
  // resolveBusinessDateTime(businessDate, time), which can only ever produce
  // a datetime on `businessDate` or `businessDate` minus one day (see its own
  // comment) — too narrow a window for picking an arbitrary merge date. A
  // SalesOrder touched outside that 2-day window (confirmed live: a
  // same-day-edited SO can carry a TransDate whose calendar date sits a full
  // day ahead of the delivery's own business day) falls outside what any
  // resolveBusinessDateTime-derived value could ever satisfy, permanently
  // tripping assertJamJadwalNotBeforeOrders no matter the input — the free
  // date field lets the user pick that SalesOrder's own date directly instead.
  const [defaultJamJadwal, setDefaultJamJadwal] = useState<Date | null>(null);
  const [timeEdited, setTimeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ info: ArmadaConflictInfo; jamJadwal: Date } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open || deliveries.length === 0) return;
    // Resets stale state from a previous open — not derivable from render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    setTimeEdited(false);
    setConflict(null);
    const ids = deliveries.map((d) => d.DeliveryOrderID);
    // Defaults to the latest underlying SalesOrder's own TransDate (not a
    // DeliveryOrder's own TransDate — confirmed live those don't reliably
    // move together), ceil-rounded to the next minute so the default never
    // trips assertJamJadwalNotBeforeOrders's strict "departure can't be
    // earlier than the order it's delivering" check. The HH:MM shown in the
    // time input is built by hand (never via formatTime(), whose id-ID
    // locale output uses "." as the separator and silently produces an
    // Invalid Date once fed into resolveBusinessDateTime/the time input) —
    // same pattern already used correctly in route-validation-dialog.tsx.
    getMaxSalesOrderTransDateForDeliveriesAction(ids).then((iso) => {
      if (iso == null) {
        setDefaultJamJadwal(null);
        return;
      }
      // iso is SalesOrder.TransDate — a "naive WIB" value (raw components
      // ARE the WIB wall-clock value, see getNaiveWibTransDate's comment)
      // whose DATE portion may be a rollover-adjusted business-date label
      // rather than the real calendar day — convert via
      // naiveWibTransDateToUtcInstant (not the plain naiveWibToUtcInstant,
      // which would silently reconstruct a moment 24h later than reality
      // for any order placed at/after ROLLOVER_HOUR) to the true-UTC instant
      // it represents before using it as jamJadwal (a true-UTC value, like
      // every other JamJadwal here) or reading it with the local getters
      // below.
      const naiveWib = new Date(Math.ceil(new Date(iso).getTime() / 60000) * 60000);
      const ceiled = naiveWibTransDateToUtcInstant(naiveWib);
      setDefaultJamJadwal(ceiled);
      setDate(
        `${ceiled.getFullYear()}-${String(ceiled.getMonth() + 1).padStart(2, "0")}-${String(ceiled.getDate()).padStart(2, "0")}`
      );
      setTime(`${String(ceiled.getHours()).padStart(2, "0")}:${String(ceiled.getMinutes()).padStart(2, "0")}`);
    });
  }, [open, deliveries]);

  const totalKantong = deliveries.reduce((sum, d) => sum + d.TotalKantong, 0);

  function doMerge(jamJadwal: Date) {
    if (armadaId == null) return;
    startTransition(async () => {
      const result = await mergeExternalDeliveriesAction(armadaId, deliveries.map((d) => d.DeliveryOrderID), jamJadwal);
      if (!result.success) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
      onDone();
    });
  }

  function handleSubmit() {
    if (armadaId == null || deliveries.length === 0) return;
    setError(null);
    // Untouched default -> reuse the exact ceiled SalesOrder.TransDate Date
    // directly, date and all. Once the user touches either field, `date` and
    // `time` combine directly (free, un-derived) — same shape as
    // route-validation-dialog.tsx's own buildJamJadwal().
    const jamJadwal = !timeEdited && defaultJamJadwal ? defaultJamJadwal : new Date(`${date}T${time}:00`);
    startTransition(async () => {
      const check = await checkArmadaConflictAction(armadaId, jamJadwal, totalKantong, null);
      if (check) {
        setConflict({ info: check, jamJadwal });
        return;
      }
      doMerge(jamJadwal);
    });
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gabungkan jadi Jadwal</DialogTitle>
          <DialogDescription>
            {deliveries.length} DO dari ERP akan digabung jadi satu keberangkatan Draft — bisa diatur ulang jam,
            driver, dan urutan stop-nya lewat Validasi Rute setelah ini.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setTimeEdited(true);
              }}
              className="w-40"
            />
            <TimeInput
              value={time}
              onChange={(v) => {
                setTime(v);
                setTimeEdited(true);
              }}
            />
            <span className="ml-auto text-xs text-muted-foreground">{totalKantong} kantong</span>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex max-h-64 flex-col divide-y overflow-y-auto rounded-lg border">
            {deliveries.map((d) => (
              <div key={d.DeliveryOrderID} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {d.CustomerName} <span className="text-xs text-muted-foreground">· {formatTimeWib(d.TransDate)}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{d.TotalKantong} kantong</span>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button disabled={pending || deliveries.length === 0 || armadaId == null} onClick={handleSubmit} className="ml-auto">
            {pending ? "Menyimpan..." : `Gabungkan (${deliveries.length} DO)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {conflict && (
      <ArmadaConflictDialog
        conflict={conflict.info}
        onCancel={() => setConflict(null)}
        onConfirm={() => {
          const jamJadwal = conflict.jamJadwal;
          setConflict(null);
          doMerge(jamJadwal);
        }}
      />
    )}
    </>
  );
}

interface CardSegment {
  label: string;
  colorClass: string;
  startPct: number;
  widthPct: number;
}

const SEGMENT_COLOR: Record<string, string> = {
  "Sedang Memuat": "bg-amber-500/70",
  "Menunggu Keberangkatan": "bg-amber-300/50",
  "Dalam Perjalanan": "bg-primary/40",
  "Kembali ke Pabrik": "bg-emerald-500/60",
};

// Proportional-width status breakdown for one Terbit Jadwal's own card —
// replaces the old separate floating AutoSegmentCard boxes (Sedang Memuat/
// Menunggu Keberangkatan/Dalam Perjalanan/Kembali ke Pabrik used to live on
// their own timeline lanes) with a single striped background painted INSIDE
// the Jadwal's own reference card, so the card's already-correct width
// (cardWidthFor — JamJadwal to JamKembaliAktual once known, else the
// EstimasiDurasiMenit estimate) becomes the one shared timeline the whole
// status history tiles across, with no separate lane/position to drift out
// of alignment with it. A Draft ("Parkir") card never reaches here — it has
// no milestones yet, and keeps its plain dashed styling untouched.
function computeCardSegments(j: JadwalCardData): CardSegment[] {
  if (j.Status !== "Terbit") return [];
  const cardStart = new Date(j.JamJadwal).getTime();
  const totalMs = j.JamKembaliAktual
    ? new Date(j.JamKembaliAktual).getTime() - cardStart
    : j.EstimasiDurasiMenit * 60_000;
  if (totalMs <= 0) return [];

  // Each breakpoint starts a segment running until the NEXT breakpoint (or
  // the card's own end) — "Sedang Memuat" deliberately starts at JamJadwal
  // (the card's own left edge), not JamMulaiMuat, so any gap between the
  // scheduled and actual loading-start time reads as part of that segment
  // rather than an unlabeled 5th one nobody asked for.
  const points: { t: number; label: string }[] = [{ t: cardStart, label: "Sedang Memuat" }];
  if (j.JamSelesaiMuat) points.push({ t: new Date(j.JamSelesaiMuat).getTime(), label: "Menunggu Keberangkatan" });
  if (j.JamAktualBerangkat) points.push({ t: new Date(j.JamAktualBerangkat).getTime(), label: "Dalam Perjalanan" });

  const cardEndMs = cardStart + totalMs;
  const segments: CardSegment[] = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i].t;
    const end = i + 1 < points.length ? points[i + 1].t : cardEndMs;
    if (end <= start) continue;
    segments.push({
      label: points[i].label,
      colorClass: SEGMENT_COLOR[points[i].label],
      startPct: ((start - cardStart) / totalMs) * 100,
      widthPct: ((end - start) / totalMs) * 100,
    });
  }

  // "Kembali ke Pabrik" only once the return is actually confirmed (not the
  // still-estimated case) — carved as a thin trailing slice out of the last
  // segment's own tail (capped at 8% of the card, or half that segment if
  // it's shorter) rather than extending past the card's own end, since
  // there's no room to: the card's right edge already IS the return moment.
  const last = segments[segments.length - 1];
  if (j.JamKembaliAktual && last) {
    const kembaliWidthPct = Math.min(8, last.widthPct / 2);
    last.widthPct -= kembaliWidthPct;
    segments.push({
      label: "Kembali ke Pabrik",
      colorClass: SEGMENT_COLOR["Kembali ke Pabrik"],
      startPct: last.startPct + last.widthPct,
      widthPct: kembaliWidthPct,
    });
  }
  return segments;
}

// Tahap proses satu Jadwal, untuk urutan "Bagikan Semua Rute → Data Rute":
// 0 Draft (belum diproses) · 1 Mulai Muat · 2 Selesai Muat (Terbit, belum
// berangkat) · 3 Berangkat · 4 Selesai (sudah Cek Datang).
function tahapJadwal(j: JadwalCardData): number {
  if (j.JamKembaliAktual) return 4;
  if (j.JamAktualBerangkat) return 3;
  if (j.Status === "Terbit") return 2;
  if (j.JamMulaiMuat) return 1;
  return 0;
}

// Waktu nyata satu Jadwal untuk kartu papan. Kembali = Cek Datang Satpam
// (JamKembaliAktual); bila belum ada, perkiraan = berangkat + DurasiMenit
// (OSRM, diisi saat Berangkat), dengan kembaliPerkiraan = true.
function waktuKartuJadwal(j: JadwalCardData) {
  const berangkat = j.JamAktualBerangkat ? new Date(j.JamAktualBerangkat) : null;
  const telatMenit = berangkat
    ? Math.max(0, Math.round((berangkat.getTime() - new Date(j.JamJadwal).getTime()) / 60_000))
    : 0;
  let kembali: Date | null = null;
  let kembaliPerkiraan = false;
  if (j.JamKembaliAktual) {
    kembali = new Date(j.JamKembaliAktual);
  } else if (berangkat && j.DurasiMenit != null) {
    kembali = new Date(berangkat.getTime() + j.DurasiMenit * 60_000);
    kembaliPerkiraan = true;
  }
  return { berangkat, telatMenit, kembali, kembaliPerkiraan };
}

function formatMenit(menit: number) {
  if (menit < 60) return `${menit}m`;
  const j = Math.floor(menit / 60);
  const m = menit % 60;
  return m ? `${j}j ${m}m` : `${j}j`;
}

// Latar kartu Terbit adalah strip status berwarna (computeCardSegments), jadi
// teks polos di atasnya kurang terbaca — tiap elemen isi kartu dibungkus
// chip solid terang ini agar kontras di atas warna apa pun.
const CHIP_KARTU =
  "inline-flex w-fit max-w-full items-center rounded-[4px] bg-card/45 px-1 py-px";

function DraggableJadwalCard({
  jadwal: j,
  hourWidth,
  cardWidth,
  top,
  onCardClick,
}: {
  jadwal: JadwalCardData;
  hourWidth: number;
  cardWidth: number;
  top: number;
  onCardClick: (jadwalId: number) => void;
}) {
  const isDraft = j.Status === "Draft";
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `jadwal-${j.JadwalID}`,
    data: { jadwalId: j.JadwalID },
    disabled: !isDraft,
  });
  const lokasiTerjauh = j.LokasiTerjauh
    ? `${j.LokasiTerjauh.Wilayah}${j.LokasiTerjauh.Kecamatan ? ` - ${j.LokasiTerjauh.Kecamatan}` : ""}`
    : null;
  const segments = computeCardSegments(j);
  const waktu = waktuKartuJadwal(j);
  const rincian = [
    `Jadwal ${formatTime(j.JamJadwal)}`,
    j.JamMulaiMuat
      ? `Muat ${formatTime(j.JamMulaiMuat)}${j.JamSelesaiMuat ? ` – ${formatTime(j.JamSelesaiMuat)}` : " (berlangsung)"}`
      : null,
    waktu.berangkat
      ? `Berangkat ${formatTime(waktu.berangkat)}${waktu.telatMenit > 0 ? ` (terlambat ${formatMenit(waktu.telatMenit)})` : ""}`
      : null,
    waktu.kembali
      ? `${waktu.kembaliPerkiraan ? "Perkiraan kembali" : "Kembali ke pabrik"} ${formatTime(waktu.kembali)}`
      : null,
    waktu.berangkat && waktu.kembali && !waktu.kembaliPerkiraan
      ? `Lama di jalan ${formatMenit(Math.round((waktu.kembali.getTime() - waktu.berangkat.getTime()) / 60_000))}`
      : null,
    lokasiTerjauh ? `Lokasi terjauh: ${lokasiTerjauh}` : null,
    j.Lanjutan ? "Lanjutan dari periode sebelumnya" : null,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      type="button"
      onClick={() => !isDragging && onCardClick(j.JadwalID)}
      title={rincian}
      className={cn(
        "absolute overflow-hidden rounded-md border text-left shadow-sm",
        isDraft ? "border-dashed border-muted-foreground/40 bg-muted/40" : "border-primary/30",
        isDragging && "z-20 opacity-70 shadow-lg"
      )}
      style={{
        left: mulaiJamJadwal(j) * hourWidth,
        top,
        width: cardWidth,
        height: CARD_HEIGHT,
        // Both axes now (was X-only): dragging vertically into a different
        // armada's row is how a card gets reassigned (see handleDragEnd /
        // useDroppable on ArmadaRowBoard) — the card needs to visually
        // follow the cursor there too, not just slide sideways.
        transform: CSS.Translate.toString(transform),
      }}
    >
      {/* Status-history background strip — replaces the old separate
          floating Sedang Memuat/Menunggu Keberangkatan/Dalam Perjalanan/
          Kembali ke Pabrik boxes with one striped fill painted behind this
          same card's own text, tiled exactly across cardWidth (see
          computeCardSegments). Absent entirely for a Draft ("Parkir") card
          — nothing to show yet, so it keeps its plain dashed fill above. */}
      {segments.length > 0 && (
        <div className="pointer-events-none absolute inset-0">
          {segments.map((seg) => (
            <div
              key={seg.label}
              title={seg.label}
              className={cn("absolute inset-y-0", seg.colorClass)}
              style={{ left: `${seg.startPct}%`, width: `${seg.widthPct}%` }}
            />
          ))}
        </div>
      )}
      {/* Kartu lanjutan: bagian kiri terpotong di tepi sumbu — isi kartu
          digeser supaya mulai dari tepi yang terlihat. */}
      <div
        className="relative flex h-full flex-col justify-between gap-0.5 px-1.5 py-1.5"
        style={j.Lanjutan ? { paddingLeft: Math.max(6, -mulaiJamJadwal(j) * hourWidth + 6) } : undefined}
      >
      {j.AdaReturTersedia && (
        <span
          title="Ada retur berkondisi Baik yang masih bisa dijual ulang"
          className="absolute right-0 top-0 z-10 flex size-4 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white"
        >
          !
        </span>
      )}
      <div className="flex items-center justify-between gap-1 leading-none">
        <span className={cn(CHIP_KARTU, "shrink-0 gap-0.5 text-[10px] leading-3 font-bold tabular-nums")}>
          {j.Lanjutan && <ChevronsLeft className="size-3" aria-label="Lanjutan dari periode sebelumnya" />}
          {j.Lanjutan ? `${new Date(j.JamJadwal).toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ` : ""}
          {formatTime(j.JamJadwal)}
        </span>
        <span
          className={cn(
            "min-w-0 truncate whitespace-nowrap rounded-[4px] px-1 py-px text-[8px] leading-3 font-extrabold tracking-wide uppercase shadow-sm",
            // Each label names the LATEST milestone already reached, not the
            // next action still pending — Draf -> Mulai Muat -> Selesai Muat
            // (menunggu Berangkat) -> Berangkat -> Selesai. Amber covers both
            // still-at-the-yard stages (loading in progress / done, waiting
            // to leave); primary/emerald are reserved for "actually on the
            // road" and "returned", matching the desktop dialog's own
            // currentStatusLabel wording for the same milestones.
            isDraft
              ? j.JamMulaiMuat == null
                ? "bg-slate-600 text-white"
                : "bg-amber-600 text-white"
              : j.JamAktualBerangkat == null
                ? "bg-amber-600 text-white"
                : j.JamKembaliAktual
                  ? "bg-emerald-600 text-white"
                  : "bg-primary text-primary-foreground"
          )}
        >
          {isDraft
            ? j.JamMulaiMuat == null
              ? "Draf"
              : "Mulai Muat"
            : j.JamAktualBerangkat == null
              ? "Selesai Muat"
              : j.JamKembaliAktual
                ? "Selesai"
                : "Berangkat"}
        </span>
      </div>
      <div className={cn(CHIP_KARTU, "items-baseline gap-1 leading-none")}>
        {/* leading-none harus di elemen ini sendiri: text-base Tailwind v4
            membawa line-height 24px yang tidak mewarisi dari induk, dan
            dulu mendorong baris "tujuan" keluar dari kartu. */}
        <span className="text-base leading-none font-bold tabular-nums">{j.TotalKantong}</span>
        <span className="text-[9px] text-muted-foreground">kantong</span>
      </div>
      <div className="flex flex-col gap-0.5">
        {/* Waktu sesungguhnya: ↗ berangkat (+ keterlambatan dari jadwal),
            ↙ kembali ke pabrik dari Cek Datang Satpam — atau perkiraannya
            (miring, ±) selama Satpam belum mencatat. Rincian lengkap ada di
            tooltip kartu. */}
        {waktu.berangkat && (
          <p className={cn(CHIP_KARTU, "min-w-0 gap-1.5 truncate text-[9px] leading-[11px] font-semibold tabular-nums")}>
            <span className="inline-flex items-center gap-px">
              <ArrowUpRight className="size-2.5 text-muted-foreground" />
              {formatTime(waktu.berangkat)}
              {waktu.telatMenit > 5 && (
                <span className="ml-0.5 font-bold text-amber-700 dark:text-amber-400">+{formatMenit(waktu.telatMenit)}</span>
              )}
            </span>
            {waktu.kembali && (
              <span className={cn("inline-flex items-center gap-px", waktu.kembaliPerkiraan && "italic opacity-70")}>
                <ArrowDownLeft className="size-2.5 text-muted-foreground" />
                {waktu.kembaliPerkiraan ? "±" : ""}
                {formatTime(waktu.kembali)}
              </span>
            )}
          </p>
        )}
        <p className={cn(CHIP_KARTU, "block truncate text-[9px] leading-[11px] font-medium tabular-nums text-foreground/80")}>
          {j.TotalStop} tujuan{lokasiTerjauh ? ` · ${lokasiTerjauh}` : ""}
        </p>
      </div>
      </div>
    </button>
  );
}

const ACTIVITY_COLOR: Record<ArmadaActivityType, string> = {
  Perawatan: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  Pencucian: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  IsiBBM: "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-400",
  Menganggur: "border-muted-foreground/30 bg-muted/40 text-muted-foreground",
};

// Manually-logged, non-delivery armada states (Perawatan/Pencucian/Isi
// BBM/Menganggur) — clicking opens ArmadaActivityFormDialog pre-filled for
// editing (type/time/notes) or deleting, instead of the old v1 behavior of
// an instant delete-confirm on click. No drag-to-reschedule still, since
// these remain simple fixed blocks a dispatcher logs after the fact, not
// something that needs the Pengiriman draft's kind of rescheduling.
function ArmadaActivityCard({
  activity,
  hourWidth,
  width,
  top,
  onEdit,
}: {
  activity: ArmadaActivity;
  hourWidth: number;
  width: number;
  top: number;
  onEdit: (activity: ArmadaActivity) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onEdit(activity)}
      title="Klik untuk mengedit atau menghapus"
      className={cn(
        "absolute flex flex-col justify-center overflow-hidden rounded-md border px-1.5 py-1 text-left text-[9px]",
        ACTIVITY_COLOR[activity.ActivityType]
      )}
      style={{ left: hourFraction(activity.StartTime) * hourWidth, top, width, height: CARD_HEIGHT }}
    >
      <span className="truncate font-semibold">{ARMADA_ACTIVITY_LABEL[activity.ActivityType]}</span>
      <span className="truncate tabular-nums opacity-80">
        {formatTime(activity.StartTime)}&ndash;{formatTime(activity.EndTime)}
      </span>
      {activity.Notes && <span className="truncate opacity-70">{activity.Notes}</span>}
    </button>
  );
}

const EXTERNAL_DO_WIDTH = 80;

// A DeliveryOrder created directly in the desktop ERP app, resolved to this
// armada via VehicleNo (see ExternalDelivery in pengiriman-jadwal.ts) —
// shown as a read-only marker (amber dashed border, distinct from
// AutoSegmentCard's neutral one) since it was never scheduled through this
// dashboard. Clickable to select (checkbox) for merging several of these
// into one real Jadwal via "Gabungkan jadi Jadwal" — see MergeExternalDialog.
// Positioned at a single point (TransDate) rather than a duration, since a
// raw DeliveryOrder carries no departure/arrival time.
function ExternalDoCard({
  delivery,
  hourWidth,
  top,
  selected,
  onToggle,
}: {
  delivery: ExternalDelivery;
  hourWidth: number;
  top: number;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={`${delivery.VoucherNo} — ${delivery.CustomerName} (${delivery.TotalKantong} kantong) — dari ERP, belum dijadwalkan lewat dashboard`}
      className={cn(
        "absolute flex flex-col justify-center overflow-hidden rounded-md border border-dashed px-1.5 py-1 text-left text-[9px] transition-colors",
        selected ? "border-warning bg-warning/25 text-warning" : "border-warning/50 bg-warning/10 text-warning hover:bg-warning/20"
      )}
      style={{ left: hourFractionNaiveWib(delivery.TransDate) * hourWidth, top, width: EXTERNAL_DO_WIDTH, height: CARD_HEIGHT }}
    >
      <span className="flex items-center gap-1">
        <span
          className={cn(
            "size-2.5 shrink-0 rounded-sm border border-warning",
            selected && "bg-warning"
          )}
        />
        <span className="truncate font-semibold">{delivery.CustomerName}</span>
      </span>
      <span className="truncate tabular-nums opacity-80">{formatTimeWib(delivery.TransDate)} &middot; {delivery.TotalKantong} kantong</span>
      <span className="truncate opacity-70">ERP &middot; belum terjadwal</span>
    </button>
  );
}

// A Takeaway (Ambil Sendiri) DeliveryOrder — no Armada, no Jadwal, so it
// can't live inside any ArmadaRowBoard. Rendered as its own row above the
// armada rows instead (see TakeawayRowBoard).
function TakeawayCard({ order, hourWidth, top }: { order: TakeawayOrder; hourWidth: number; top: number }) {
  return (
    <div
      title={`${order.VoucherNo} — ${order.CustomerName} (${order.TotalKantong} kantong) — Takeaway`}
      className="absolute flex flex-col justify-center gap-0.5 overflow-hidden rounded-md border border-primary/30 bg-primary/10 px-1.5 text-left text-[10px] leading-none text-primary transition-colors hover:bg-primary/15"
      style={{ left: hourFractionNaiveWib(order.TransDate) * hourWidth, top, width: TAKEAWAY_CARD_WIDTH, height: TAKEAWAY_CARD_HEIGHT }}
    >
      <span className="truncate font-semibold">{order.CustomerName}</span>
      <span className="truncate tabular-nums opacity-80">
        {formatTimeWib(order.TransDate)} &middot; {order.TotalKantong} kantong
      </span>
    </div>
  );
}

// Garis per jam di latar satu baris timeline. Jumlah jamnya diturunkan dari
// lebar baris (dayWidth = hourWidth × jamTotal), jadi ikut memanjang saat
// sumbu diperpanjang. Area setelah jam ke-24 (lewat 14.00, batas hari
// penjualan) diberi arsiran amber + garis putus-putus sebagai penanda.
function GridJam({ hourWidth, dayWidth }: { hourWidth: number; dayWidth: number }) {
  const jam = Math.round(dayWidth / hourWidth);
  return (
    <>
      {Array.from({ length: jam }, (_, h) => (
        <div key={h} className="absolute top-0 h-full border-r" style={{ left: h * hourWidth, width: hourWidth }} />
      ))}
      {jam > 24 && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 h-full border-l-2 border-dashed border-amber-400/80 bg-[repeating-linear-gradient(135deg,transparent_0,transparent_6px,rgb(251_191_36/0.07)_6px,rgb(251_191_36/0.07)_12px)]"
          style={{ left: 24 * hourWidth, width: (jam - 24) * hourWidth }}
        />
      )}
    </>
  );
}

function TakeawayRowBoard({ orders, hourWidth, dayWidth }: { orders: TakeawayOrder[]; hourWidth: number; dayWidth: number }) {
  const blocks = useMemo(
    () => orders.map((o) => ({ key: o.DeliveryOrderID, left: hourFractionNaiveWib(o.TransDate) * hourWidth, width: TAKEAWAY_CARD_WIDTH })),
    [orders, hourWidth]
  );
  const { laneOf, laneCount } = useMemo(() => assignLanes(blocks), [blocks]);
  const rowHeight = ROW_TOP_PADDING + Math.max(1, laneCount) * (TAKEAWAY_CARD_HEIGHT + CARD_GAP);
  const totalKantong = orders.reduce((t, o) => t + o.TotalKantong, 0);

  if (orders.length === 0) return null;

  return (
    <div className="flex items-stretch">
      <div className="sticky left-0 shadow-(--bayangan-kolom-armada) z-10 flex w-56 shrink-0 items-center gap-2 bg-card py-2 pr-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <ShoppingBag className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">Takeaway</p>
          <p className="text-[11px] text-muted-foreground">
            {orders.length} ambil sendiri &middot; {totalKantong.toLocaleString("id-ID")} kantong
          </p>
        </div>
      </div>
      <div className="relative shrink-0 border-l" style={{ width: dayWidth, height: rowHeight }}>
        <GridJam hourWidth={hourWidth} dayWidth={dayWidth} />
        {orders.map((o) => (
          <TakeawayCard
            key={o.DeliveryOrderID}
            order={o}
            hourWidth={hourWidth}
            top={ROW_TOP_PADDING + (laneOf.get(o.DeliveryOrderID) ?? 0) * (TAKEAWAY_CARD_HEIGHT + CARD_GAP)}
          />
        ))}
      </div>
    </div>
  );
}

// Garis vertikal "sekarang" melintasi semua baris saat papan menampilkan
// tanggal bisnis hari ini. Menit diambil lewat useSyncExternalStore (bukan
// Date.now() saat render) — server snapshot null, jadi tidak ada hydration
// mismatch; diperbarui tiap 30 detik.
function berlanggananMenit(cb: () => void) {
  const id = setInterval(cb, 30_000);
  return () => clearInterval(id);
}
// `geserJam` = 24 saat papan menampilkan hari penjualan KEMARIN dan sumbunya
// diperpanjang melewati batas 14.00 — garis jatuh di area perpanjangan.
function GarisSekarang({ hourWidth, geserJam = 0, jamTotal = 24 }: { hourWidth: number; geserJam?: number; jamTotal?: number }) {
  const menit = useSyncExternalStore(
    berlanggananMenit,
    () => Math.floor(Date.now() / 60_000),
    () => null
  );
  if (menit == null) return null;
  const posisi = hourFraction(new Date(menit * 60_000)) + geserJam;
  if (posisi > jamTotal) return null;
  const kiri = 224 + posisi * hourWidth; // 224 = w-56 kolom info
  return (
    <div aria-hidden className="pointer-events-none absolute inset-y-0 z-[15] w-px bg-destructive/70" style={{ left: kiri }}>
      <span className="absolute -top-0.5 -left-[3px] size-[7px] rounded-full bg-destructive" />
    </div>
  );
}

// Mirrors whichever driver is on whatever's happening in the Armada row
// directly above it, at the same horizontal position — not an independent
// schedule, just a second read of the same Jadwal-derived segments with
// the driver's name instead of delivery details (per design decision: no
// separate driver-shift data model backs this row).
function DriverBlock({
  name,
  left,
  width,
  top,
  healthCheck,
}: {
  name: string;
  left: number;
  width: number;
  top: number;
  healthCheck: RingkasHealthCheck | null;
}) {
  return (
    <div
      className="absolute flex items-center gap-1 overflow-hidden rounded-full border border-primary/20 bg-primary/5 pr-2 pl-px text-[10px] text-primary"
      style={{ left, width, top, height: DRIVER_BLOCK_HEIGHT }}
    >
      {/* Ikon orang = status Health Check pengiriman ini (hijau/merah/kuning, tooltip waktu cek). */}
      <StatusHealthCheck row={healthCheck} ikon="orang" />
      <span className="truncate font-medium">{name}</span>
    </div>
  );
}

function ArmadaActivityFormDialog({
  open,
  onOpenChange,
  armadaId,
  businessDate,
  editing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  armadaId: number | null;
  businessDate: string;
  // Non-null puts the dialog in edit mode (pre-filled from this activity,
  // Simpan updates it in place, and a Hapus button appears) instead of
  // create mode.
  editing: ArmadaActivity | null;
}) {
  const [activityType, setActivityType] = useState<ArmadaActivityType>("Perawatan");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("10:00");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    // Pre-fills from the activity being edited, or resets to blank
    // create-mode defaults — not derivable from render since these are
    // user-editable fields with no other server-sourced initial value.
    if (editing) {
      const s = new Date(editing.StartTime);
      const e = new Date(editing.EndTime);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActivityType(editing.ActivityType);
      setStartTime(`${String(s.getHours()).padStart(2, "0")}:${String(s.getMinutes()).padStart(2, "0")}`);
      setEndTime(`${String(e.getHours()).padStart(2, "0")}:${String(e.getMinutes()).padStart(2, "0")}`);
      setNotes(editing.Notes ?? "");
    } else {
      setActivityType("Perawatan");
      setStartTime("08:00");
      setEndTime("10:00");
      setNotes("");
    }
    setError(null);
  }, [open, editing]);

  function handleSubmit() {
    if (armadaId == null) return;
    setError(null);
    startTransition(async () => {
      const result = editing
        ? await updateArmadaActivityAction(editing.ActivityID, {
            activityType,
            startTime: resolveBusinessDateTime(businessDate, startTime),
            endTime: resolveBusinessDateTime(businessDate, endTime),
            notes: notes.trim() || null,
          })
        : await createArmadaActivityAction({
            armadaId,
            activityType,
            startTime: resolveBusinessDateTime(businessDate, startTime),
            endTime: resolveBusinessDateTime(businessDate, endTime),
            notes: notes.trim() || null,
          });
      if (!result.success) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
    });
  }

  async function handleDelete() {
    if (!editing) return;
    if (!(await konfirmasi(`Hapus aktivitas ${ARMADA_ACTIVITY_LABEL[editing.ActivityType]}?`))) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteArmadaActivityAction(editing.ActivityID);
      if (!result.success) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Aktivitas Armada" : "Aktivitas Armada"}</DialogTitle>
          <DialogDescription>
            Catat kondisi armada di luar pengiriman — Perawatan, Pencucian, Isi BBM, atau Menganggur.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Select value={activityType} onValueChange={(v) => setActivityType((v as ArmadaActivityType) ?? "Perawatan")}>
            <SelectTrigger className="w-full">
              <SelectValue>{(v: string) => ARMADA_ACTIVITY_LABEL[v as ArmadaActivityType]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {ARMADA_ACTIVITY_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {ARMADA_ACTIVITY_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <TimeInput value={startTime} onChange={setStartTime} className="w-full" />
            <TimeInput value={endTime} onChange={setEndTime} className="w-full" />
          </div>
          <Input placeholder="Catatan (opsional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter className={editing ? "sm:justify-between" : undefined}>
          {editing && (
            <Button type="button" variant="outline" className="text-destructive" disabled={pending} onClick={handleDelete}>
              Hapus
            </Button>
          )}
          <Button disabled={pending} onClick={handleSubmit}>
            {pending ? "Menyimpan..." : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Fixed minimum width for the ArmadaActivity boxes (Perawatan/Pencucian/
// Isi BBM/Menganggur) — these don't ride on cardWidth (that's sized for the
// Jadwal card's own 4 lines of text) since they only need to show a short
// label, and a real activity span can be much shorter than a hover slot.
const MIN_AUTO_WIDTH = 56;

// GPS dianggap aktif bila ping terakhir ≤ 24 jam lalu.
const BATAS_GPS_AKTIF_MS = 24 * 60 * 60_000;
const LABEL_PROVIDER_GPS: Record<string, string> = { hino: "Hino Connect", solofleet: "SoloFleet" };

function ChipGps({ gps }: { gps: ArmadaGpsRingkas | undefined }) {
  const aktif = gps != null && Date.now() - Date.parse(gps.terakhir) <= BATAS_GPS_AKTIF_MS;
  const sumber = gps?.providers.map((p) => LABEL_PROVIDER_GPS[p] ?? p).join(" + ");
  const isi = !gps
    ? "Tidak ada perangkat GPS / tidak ada data 14 hari terakhir"
    : `${sumber} · ping terakhir ${formatDate(gps.terakhir)} ${formatTime(gps.terakhir)}${aktif ? "" : " (lebih dari 24 jam)"}`;
  return (
    <Petunjuk judul={aktif ? "GPS aktif" : "GPS tidak aktif"} isi={isi} render={<span className="shrink-0" />}>
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-[4px] px-1 text-[10px] leading-4 font-semibold",
          aktif
            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
            : "bg-destructive/10 text-destructive"
        )}
      >
        GPS
        {aktif ? <Check className="size-2.5" strokeWidth={3} /> : <X className="size-2.5" strokeWidth={3} />}
      </span>
    </Petunjuk>
  );
}

function ArmadaRowBoard({
  armada,
  gps,
  jadwal,
  activities,
  externalDeliveries,
  hourWidth,
  dayWidth,
  onCardClick,
  onCreateClick,
  onCreateActivityClick,
  onEditActivity,
  expeditionOptions,
}: {
  armada: ArmadaRow;
  gps: ArmadaGpsRingkas | undefined;
  jadwal: JadwalCardData[];
  activities: ArmadaActivity[];
  externalDeliveries: ExternalDelivery[];
  hourWidth: number;
  dayWidth: number;
  onCardClick: (jadwalId: number) => void;
  onCreateClick: (armadaId: number) => void;
  onCreateActivityClick: (armadaId: number) => void;
  onEditActivity: (activity: ArmadaActivity) => void;
  expeditionOptions: ExpeditionVehicleOption[];
}) {
  const [selectedExternal, setSelectedExternal] = useState<Set<string>>(new Set());
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false);

  function toggleExternal(deliveryOrderId: string) {
    setSelectedExternal((prev) => {
      const next = new Set(prev);
      if (next.has(deliveryOrderId)) next.delete(deliveryOrderId);
      else next.add(deliveryOrderId);
      return next;
    });
  }

  const selectedExternalDeliveries = externalDeliveries.filter((d) => selectedExternal.has(d.DeliveryOrderID));

  // Card width scales with the summed per-stop delivery-time estimate (see
  // delivery-duration.ts) instead of a fixed hourWidth-derived size — a
  // Jadwal with more/bigger stops visibly takes longer on the timeline.
  // Once a real Cek Datang exists (JamKembaliAktual), the card switches to
  // its real elapsed width (JamJadwal -> JamKembaliAktual) instead of the
  // pre-departure estimate — computeCardSegments (above DraggableJadwalCard)
  // mirrors this exact same width so its status strip always tiles the
  // card's own rendered width with no gap or overflow. useCallback so the
  // lane-layout useMemo below can depend on it directly instead of
  // missing-dep warnings from redefining it every render.
  const cardWidthFor = useCallback(
    (j: JadwalCardData) => {
      // Kartu lanjutan: bagian yang tampak (setelah tepi kiri sumbu) minimal
      // selebar kartu biasa supaya isinya terbaca.
      const minimal = j.Lanjutan ? -mulaiJamJadwal(j) * hourWidth + MIN_CARD_WIDTH : MIN_CARD_WIDTH;
      if (j.JamKembaliAktual) {
        return Math.max(minimal, durationHours(j.JamJadwal, j.JamKembaliAktual) * hourWidth);
      }
      return Math.max(minimal, (j.EstimasiDurasiMenit / 60) * hourWidth);
    },
    [hourWidth]
  );

  // Sedang Memuat/Menunggu Keberangkatan/Dalam Perjalanan/Kembali ke Pabrik
  // no longer get their own timeline lane -- they're now painted as a
  // striped background INSIDE each Jadwal's own card (computeCardSegments,
  // used directly by DraggableJadwalCard), so `blocks` here only needs the
  // Jadwal card itself, ArmadaActivity boxes, and external DOs.
  const { laneOf, laneCount } = useMemo(() => {
    const blocks: TimelineBlock[] = [
      ...jadwal.map((j) => ({ key: `j-${j.JadwalID}`, left: mulaiJamJadwal(j) * hourWidth, width: cardWidthFor(j) })),
      ...activities.map((a) => ({
        key: `a-${a.ActivityID}`,
        left: hourFraction(a.StartTime) * hourWidth,
        width: Math.max(MIN_AUTO_WIDTH, durationHours(a.StartTime, a.EndTime) * hourWidth),
      })),
      ...externalDeliveries.map((d) => ({
        key: `ext-${d.DeliveryOrderID}`,
        left: hourFractionNaiveWib(d.TransDate) * hourWidth,
        width: EXTERNAL_DO_WIDTH,
      })),
    ];
    return assignLanes(blocks);
  }, [jadwal, activities, externalDeliveries, hourWidth, cardWidthFor]);

  // Drag-to-select (marquee) for external DO cards — an alternative to
  // clicking each checkbox one by one when several need selecting at once.
  // Only starts when the mousedown lands on empty timeline background (not
  // on a card, all of which render as <button>), so it never fights the
  // existing dnd-kit drag-to-reschedule on Jadwal cards.
  const timelineRef = useRef<HTMLDivElement>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  function handleTimelineMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (externalDeliveries.length === 0) return;
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect) return;
    const point = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setDragStart(point);
    setDragCurrent(point);
  }

  useEffect(() => {
    if (!dragStart) return;
    function relativePoint(e: MouseEvent) {
      const rect = timelineRef.current?.getBoundingClientRect();
      return rect ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : null;
    }
    function handleMove(e: MouseEvent) {
      const point = relativePoint(e);
      if (point) setDragCurrent(point);
    }
    function handleUp(e: MouseEvent) {
      const end = relativePoint(e);
      if (end && dragStart) {
        const minX = Math.min(dragStart.x, end.x);
        const maxX = Math.max(dragStart.x, end.x);
        const minY = Math.min(dragStart.y, end.y);
        const maxY = Math.max(dragStart.y, end.y);
        // A real drag, not just a click that barely moved — small clicks on
        // empty background leave the current selection untouched instead of
        // selecting nothing.
        if (maxX - minX > 4 || maxY - minY > 4) {
          const hits = new Set<string>();
          for (const d of externalDeliveries) {
            const left = hourFractionNaiveWib(d.TransDate) * hourWidth;
            const top = ROW_TOP_PADDING + (laneOf.get(`ext-${d.DeliveryOrderID}`) ?? 0) * (CARD_HEIGHT + CARD_GAP);
            if (left < maxX && left + EXTERNAL_DO_WIDTH > minX && top < maxY && top + CARD_HEIGHT > minY) {
              hits.add(d.DeliveryOrderID);
            }
          }
          setSelectedExternal(hits);
        }
      }
      setDragStart(null);
      setDragCurrent(null);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [dragStart, externalDeliveries, hourWidth, laneOf]);

  const laneCountSafe = Math.max(1, laneCount);
  const rowHeight = 2 * ROW_TOP_PADDING + laneCountSafe * CARD_HEIGHT + Math.max(0, laneCountSafe - 1) * CARD_GAP;
  // Kartu lanjutan milik periode sebelumnya — tidak ikut total periode ini.
  const jadwalPeriode = jadwal.filter((j) => !j.Lanjutan);
  const totalKantongHariIni =
    jadwalPeriode.reduce((sum, j) => sum + j.TotalKantong, 0) + externalDeliveries.reduce((sum, d) => sum + d.TotalKantong, 0);
  // "telah ditempuh" (already traveled) — only Jadwal that actually
  // departed (JamAktualBerangkat set) contribute; a Draft hasn't gone
  // anywhere yet, so it contributes 0 regardless of its JarakKM (which is
  // always null for a Draft anyway — JarakKM is only ever set at
  // startBerangkat).
  const totalJarakHariIni = jadwalPeriode
    .filter((j) => j.JamAktualBerangkat != null)
    .reduce((sum, j) => sum + (j.JarakKM ?? 0), 0);

  const [editing, setEditing] = useState(false);
  const [editPending, startEditTransition] = useTransition();
  const [editError, setEditError] = useState<string | null>(null);

  // Drop target for reassigning a dragged Jadwal card to this armada — see
  // handleDragEnd in PengirimanBoard, which reads event.over.id back out.
  // Disabled for a non-"Baik" armada, matching "Aktivitas Armada"/
  // "Pengiriman Baru" already refusing new dispatch work there.
  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: `armada-${armada.ArmadaID}`,
    disabled: armada.Status !== "Baik",
  });

  function handleUpdateArmada(input: ArmadaInput) {
    setEditError(null);
    startEditTransition(async () => {
      const result = await updateArmadaAction(armada.ArmadaID, input);
      if (!result.success) {
        setEditError(result.error);
        return;
      }
      setEditing(false);
    });
  }

  return (
    <div
      ref={setDroppableRef}
      className={cn("flex flex-col rounded-lg transition-colors", isOver && "bg-primary/5 ring-2 ring-primary/40")}
    >
    <div className="flex items-stretch self-start">
      {/* Whole box opens the edit form — the "+" button below is the one
          exception, since it's its own action (start a new Draft here),
          not "edit this armada"; it stops propagation so a click there
          doesn't also pop the edit dialog open underneath it. */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => setEditing(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setEditing(true);
          }
        }}
        className="group/armada sticky left-0 shadow-(--bayangan-kolom-armada) z-10 flex w-56 shrink-0 cursor-pointer flex-col justify-center gap-1.5 bg-card py-2 pr-3 text-left transition-colors hover:bg-[color-mix(in_oklab,var(--muted)_30%,var(--card))]"
      >
        <div className="flex items-stretch gap-2.5">
          {/* Foto besar setinggi seluruh kolom info + titik status di
              sudutnya. Status selain "Baik" juga dieja di bawah nama. */}
          <div className="relative size-20 shrink-0">
            {armada.FotoPath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={armada.FotoPath}
                alt={armada.Nama}
                className="size-full rounded-xl object-cover ring-1 ring-border"
              />
            ) : (
              <div className="flex size-full items-center justify-center rounded-xl bg-muted ring-1 ring-border">
                <Truck className="size-7 text-muted-foreground" />
              </div>
            )}
            {/* Plat nomor menguasai tepi bawah foto; titik status di pojok
                kanan atas. */}
            <span className="absolute inset-x-0.5 -bottom-1.5 truncate rounded-[4px] border border-foreground/30 bg-background/90 px-0.5 text-center font-mono text-[10px] leading-4 font-semibold tracking-tight whitespace-nowrap shadow-sm backdrop-blur-sm">
              {armada.PlatNomor ?? "—"}
            </span>
            {/* Indikator status sekaligus tombol Aktivitas Armada (ikon
                gir, berdenyut). Nonaktif untuk armada yang tidak "Baik",
                sama seperti tombol Aktivitas sebelumnya. */}
            <button
              type="button"
              disabled={armada.Status !== "Baik"}
              title={`Status: ${armada.Status} · Aktivitas Armada`}
              aria-label={`Aktivitas Armada ${armada.Nama} (status ${armada.Status})`}
              onClick={(e) => {
                e.stopPropagation();
                onCreateActivityClick(armada.ArmadaID);
              }}
              onKeyDown={(e) => e.stopPropagation()}
              className="group/status absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full disabled:cursor-not-allowed"
            >
              <span
                className={cn("absolute inset-0 animate-ping rounded-full opacity-50", STATUS_DOT[armada.Status])}
              />
              <span
                className={cn(
                  "relative flex size-6 items-center justify-center rounded-full text-white shadow-sm ring-2 ring-card transition-transform group-enabled/status:group-hover/status:scale-110",
                  STATUS_DOT[armada.Status]
                )}
              >
                <Settings className="size-3.5" />
              </span>
            </button>
          </div>
          <div className="flex min-w-0 flex-1 flex-col items-start justify-between gap-1">
            <div className="flex w-full min-w-0 items-center gap-1.5">
              <p className="min-w-0 truncate text-sm leading-tight font-semibold">{armada.Nama}</p>
              <ChipGps gps={gps} />
            </div>
            <div className="flex items-center gap-1">
              <span
                title={`Kapasitas maksimal ${armada.KapasitasMaks ?? "-"} kantong per keberangkatan`}
                className="inline-flex items-center gap-0.5 rounded-[4px] bg-muted px-1 text-[10px] leading-4 font-semibold tabular-nums"
              >
                <Package className="size-2.5 text-muted-foreground" />
                <span className="font-normal text-muted-foreground">Kapasitas</span>
                {armada.KapasitasMaks?.toLocaleString("id-ID") ?? "—"}
              </span>
              {armada.Status !== "Baik" && (
                <Badge className={cn("h-4 px-1.5 text-[10px]", STATUS_BADGE[armada.Status])}>{armada.Status}</Badge>
              )}
            </div>
            <p className="text-[11px] leading-tight text-muted-foreground tabular-nums">
              <span className="font-semibold text-foreground">{totalKantongHariIni.toLocaleString("id-ID")}</span>{" "}
              kantong
            </p>
            <p className="text-[11px] leading-tight text-muted-foreground tabular-nums">
              <span className="font-semibold text-foreground">
                {totalJarakHariIni.toLocaleString("id-ID", { maximumFractionDigits: 1 })}
              </span>{" "}
              km
            </p>
          </div>
        </div>
        {/* Tombol Keberangkatan Baru duduk tepat di persimpangan batas kolom
            armada | garis waktu dan batas baris | lajur Driver. Aktivitas
            Armada lewat indikator status di foto. */}
        <Button
          size="icon"
          className="absolute -right-3 -bottom-3 z-20 size-6 rounded-full shadow-sm ring-2 ring-card"
          disabled={armada.Status !== "Baik"}
          title="Keberangkatan Baru"
          aria-label={`Keberangkatan Baru ${armada.Nama}`}
          onClick={(e) => {
            e.stopPropagation();
            onCreateClick(armada.ArmadaID);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Plus className="size-3.5" />
        </Button>
        {selectedExternal.size > 0 && (
          <Button
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={(e) => {
              e.stopPropagation();
              setMergeDialogOpen(true);
            }}
          >
            <Combine className="size-3.5" />
            Gabungkan {selectedExternal.size} jadi Jadwal
          </Button>
        )}
      </div>
      <ArmadaFormDialog
        open={editing}
        onOpenChange={setEditing}
        initial={rowToForm(armada)}
        title={`Edit Armada — ${armada.Nama}`}
        onSubmit={handleUpdateArmada}
        pending={editPending}
        error={editError}
        expeditionOptions={expeditionOptions}
      />
      <MergeExternalDialog
        open={mergeDialogOpen}
        onOpenChange={setMergeDialogOpen}
        armadaId={armada.ArmadaID}
        deliveries={selectedExternalDeliveries}
        onDone={() => setSelectedExternal(new Set())}
      />
      <div
        ref={timelineRef}
        onMouseDown={handleTimelineMouseDown}
        className="relative shrink-0 overflow-x-clip border-l"
        style={{ width: dayWidth, height: rowHeight }}
      >
        <GridJam hourWidth={hourWidth} dayWidth={dayWidth} />
        {dragStart && dragCurrent && (
          <div
            className="pointer-events-none absolute z-30 rounded border-2 border-primary/60 bg-primary/10"
            style={{
              left: Math.min(dragStart.x, dragCurrent.x),
              top: Math.min(dragStart.y, dragCurrent.y),
              width: Math.abs(dragCurrent.x - dragStart.x),
              height: Math.abs(dragCurrent.y - dragStart.y),
            }}
          />
        )}
        {jadwal.map((j) => (
          <DraggableJadwalCard
            key={j.JadwalID}
            jadwal={j}
            hourWidth={hourWidth}
            cardWidth={cardWidthFor(j)}
            top={ROW_TOP_PADDING + (laneOf.get(`j-${j.JadwalID}`) ?? 0) * (CARD_HEIGHT + CARD_GAP)}
            onCardClick={onCardClick}
          />
        ))}
        {activities.map((a) => (
          <ArmadaActivityCard
            key={a.ActivityID}
            activity={a}
            hourWidth={hourWidth}
            width={Math.max(MIN_AUTO_WIDTH, durationHours(a.StartTime, a.EndTime) * hourWidth)}
            top={ROW_TOP_PADDING + (laneOf.get(`a-${a.ActivityID}`) ?? 0) * (CARD_HEIGHT + CARD_GAP)}
            onEdit={onEditActivity}
          />
        ))}
        {externalDeliveries.map((d) => (
          <ExternalDoCard
            key={d.DeliveryOrderID}
            delivery={d}
            hourWidth={hourWidth}
            top={ROW_TOP_PADDING + (laneOf.get(`ext-${d.DeliveryOrderID}`) ?? 0) * (CARD_HEIGHT + CARD_GAP)}
            selected={selectedExternal.has(d.DeliveryOrderID)}
            onToggle={() => toggleExternal(d.DeliveryOrderID)}
          />
        ))}
      </div>
    </div>
    {/* Driver row — mirrors whichever Jadwal card (only ones that carry a
        driver) sits in the row above, at the same horizontal position, so
        the two rows read as one strip per trip. Fixed to a single card's
        height rather than inheriting the main row's (possibly multi-lane)
        rowHeight: one armada can never have two genuinely overlapping
        departures (same-armada+same-time Jadwal always merge into one, see
        createPemesanan/reschedulePemesanan), so this row never actually
        needs more than one lane — no independent driver-schedule data
        model backs this (see driver-manager.tsx). */}
    <div className="flex items-stretch self-start border-t border-dashed">
      {/* z-[9], satu di bawah kolom info (z-10), supaya tombol Keberangkatan
          Baru di persimpangan batas tidak tertutup label ini. */}
      <div className="sticky left-0 shadow-(--bayangan-kolom-armada) z-[9] flex w-56 shrink-0 items-center gap-1 bg-card pr-3 text-[10px] text-muted-foreground">
        <User className="size-3" /> Driver
      </div>
      <div className="relative shrink-0 overflow-x-clip border-l" style={{ width: dayWidth, height: DRIVER_LANE_HEIGHT }}>
        <GridJam hourWidth={hourWidth} dayWidth={dayWidth} />
        {jadwal
          .filter((j) => j.DriverName)
          .map((j) => (
            <DriverBlock
              key={j.JadwalID}
              name={j.DriverName as string}
              healthCheck={j.HealthCheck}
              left={mulaiJamJadwal(j) * hourWidth}
              width={cardWidthFor(j)}
              top={(DRIVER_LANE_HEIGHT - DRIVER_BLOCK_HEIGHT) / 2}
            />
          ))}
      </div>
    </div>
    </div>
  );
}

export function PengirimanBoard({
  armada,
  jadwal,
  externalDeliveries,
  takeawayOrders,
  activities,
  driverProfiles,
  drivers,
  businessDate,
  todayISO,
  expeditionOptions,
  gpsArmada = [],
  bolehAturKesimpulan = false,
}: {
  armada: ArmadaRow[];
  gpsArmada?: ArmadaGpsRingkas[];
  jadwal: JadwalCardData[];
  externalDeliveries: ExternalDelivery[];
  takeawayOrders: TakeawayOrder[];
  activities: ArmadaActivity[];
  driverProfiles: DriverProfileRow[];
  drivers: DriverOption[];
  businessDate: string;
  todayISO: string;
  expeditionOptions: ExpeditionVehicleOption[];
  // Izin ubah ambang Kesimpulan Pengiriman (Validasi Rute).
  bolehAturKesimpulan?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const isToday = businessDate === todayISO;
  const gpsByArmada = useMemo(() => new Map(gpsArmada.map((g) => [g.armadaId, g])), [gpsArmada]);
  const [detailJadwalId, setDetailJadwalId] = useState<number | null>(null);
  // Drives RouteValidationDialog through every Terbit Jadwal in turn for
  // the batch "Bagikan Semua Rute" toolbar button — see its own handler
  // below and RouteValidationDialogHandle's comment for why a plain
  // detailJadwalId swap alone isn't enough to know when each route is
  // actually ready to capture.
  const routeDialogRef = useRef<RouteValidationDialogHandle>(null);
  const [batchSharing, setBatchSharing] = useState<{ current: number; total: number } | null>(null);
  // Hasil tangkapan "Bagikan Semua Rute → Data Rute" yang sedang ditata di
  // dialog pratinjau (null = tertutup).
  const [pratinjauRute, setPratinjauRute] = useState<BagianRute[] | null>(null);
  const [createArmadaId, setCreateArmadaId] = useState<number | null>(null);
  const [createActivityArmadaId, setCreateActivityArmadaId] = useState<number | null>(null);
  const [editingActivity, setEditingActivity] = useState<ArmadaActivity | null>(null);
  const [editingSalesOrder, setEditingSalesOrder] = useState<UbahPemesananTarget | null>(null);
  const [dragConflict, setDragConflict] = useState<{
    info: ArmadaConflictInfo;
    jadwalId: number;
    targetArmadaId: number;
    currentArmadaId: number;
    newJamJadwal: Date | undefined; // undefined = time unchanged (pure armada-row move)
    salesmanId: string | null;
  } | null>(null);
  // Bumped every time UbahPemesananDialog closes (saved or cancelled — both
  // are handled the same way here) — RouteValidationDialog watches this to
  // refetch its stop list, since it deliberately stays open underneath
  // UbahPemesananDialog (see onEditSalesOrder below) and its own `order`
  // state would otherwise go stale after an in-place Qty edit reachable
  // through that dialog.
  const [salesOrderEditSignal, setSalesOrderEditSignal] = useState(0);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const [containerRef, containerWidth] = useContainerWidth<HTMLDivElement>();
  const cardHeaderRef = useRef<HTMLDivElement>(null);
  const timelineHeaderRef = useRef<HTMLDivElement>(null);
  useStickyBelow(cardHeaderRef, timelineHeaderRef);
  // The date/hour header used to live INSIDE containerRef (the armada rows'
  // own overflow-x-auto scroller) so it could ride that element's native
  // horizontal scroll for free. Confirmed live (getBoundingClientRect on
  // both, before/after scrolling) that this broke its position:sticky
  // entirely: containerRef's overflow-x-auto still gets treated as this
  // header's nearest scrolling ancestor even with overflow-y-visible set
  // alongside it, so instead of clamping at its `top`, it just scrolled
  // away with the page like a static element — while the sticky CardHeader
  // right above it, which sits OUTSIDE containerRef, worked correctly the
  // whole time. Fix: the header now lives as a plain sibling of
  // containerRef (outside its scroll context, so its own sticky is
  // unaffected), with its date/hour cells in their OWN small
  // overflow-x-auto strip whose scrollLeft is mirrored bidirectionally
  // with containerRef below — same technique as mitra-do-panel.tsx's
  // header/body split.
  // Header jam TIDAK lagi punya scroller sendiri yang disinkronkan dua arah:
  // pantulan event scroll-nya (asinkron, datang setelah penanda sinkron
  // direset) menarik containerRef kembali ke posisi lama di tengah scroll
  // momentum trackpad — terasa patah-patah. Kini satu arah saja: isi header
  // digeser dengan transform mengikuti containerRef; roda/geser di atas
  // header diteruskan ke containerRef.
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const timelineIsiRef = useRef<HTMLDivElement>(null);
  const hourWidth = Math.max(MIN_HOUR_WIDTH, (containerWidth - INFO_COL_WIDTH) / 24);
  // Sumbu tetap 24 jam (satu hari penjualan, 14.00 → 14.00) selebar layar,
  // tetapi DIPERPANJANG melewati batas hari penjualan bila ada kartu yang
  // ujungnya lewat 14.00 (pengiriman yang belum tiba, estimasi durasi
  // panjang, atau kartu sempit di dekat akhir hari). Tanpa ini isi baris
  // lebih lebar dari header jam — header berhenti di "13" sementara baris
  // terus bergeser, sehingga posisi jam tidak lagi sejajar dengan kartu.
  const jamTotal = useMemo(() => {
    let ujung = 24;
    const catat = (mulai: number, lebarPx: number, durasiJam = 0) => {
      ujung = Math.max(ujung, mulai + Math.max(lebarPx / hourWidth, durasiJam));
    };
    for (const j of jadwal) {
      const durasi = j.JamKembaliAktual ? durationHours(j.JamJadwal, j.JamKembaliAktual) : j.EstimasiDurasiMenit / 60;
      catat(mulaiJamJadwal(j), MIN_CARD_WIDTH, durasi);
    }
    for (const a of activities) catat(hourFraction(a.StartTime), MIN_AUTO_WIDTH, durationHours(a.StartTime, a.EndTime));
    for (const d of externalDeliveries) catat(hourFractionNaiveWib(d.TransDate), EXTERNAL_DO_WIDTH);
    for (const o of takeawayOrders) catat(hourFractionNaiveWib(o.TransDate), TAKEAWAY_CARD_WIDTH);
    return Math.min(BATAS_JAM_PERPANJANGAN, Math.ceil(ujung - 1e-6));
  }, [jadwal, activities, externalDeliveries, takeawayOrders, hourWidth]);
  const dayWidth = hourWidth * jamTotal;

  function handleContainerScroll(e: React.UIEvent<HTMLDivElement>) {
    const isi = timelineIsiRef.current;
    if (isi) isi.style.transform = `translate3d(${-e.currentTarget.scrollLeft}px,0,0)`;
  }

  // Roda/geser horizontal (atau Shift+roda) di atas header jam diteruskan ke
  // containerRef, karena header kini overflow-hidden (bukan scroller).
  function handleTimelineWheel(e: React.WheelEvent<HTMLDivElement>) {
    const dx = e.deltaX !== 0 ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (dx !== 0 && containerRef.current) containerRef.current.scrollLeft += dx;
  }

  const jadwalByArmada = useMemo(() => {
    const map = new Map<number, JadwalCardData[]>();
    for (const j of jadwal) {
      const list = map.get(j.ArmadaID) ?? [];
      list.push(j);
      map.set(j.ArmadaID, list);
    }
    return map;
  }, [jadwal]);

  const activitiesByArmada = useMemo(() => {
    const map = new Map<number, ArmadaActivity[]>();
    for (const a of activities) {
      const list = map.get(a.ArmadaID) ?? [];
      list.push(a);
      map.set(a.ArmadaID, list);
    }
    return map;
  }, [activities]);

  const externalByArmada = useMemo(() => {
    const map = new Map<number, ExternalDelivery[]>();
    for (const d of externalDeliveries) {
      const list = map.get(d.ArmadaID) ?? [];
      list.push(d);
      map.set(d.ArmadaID, list);
    }
    return map;
  }, [externalDeliveries]);

  const sortedArmada = useMemo(() => {
    function nextPendingHour(armadaId: number): number {
      const list = jadwalByArmada.get(armadaId) ?? [];
      const pending = list.filter((j) => !j.JamAktualBerangkat);
      if (pending.length === 0) return Infinity;
      return Math.min(...pending.map((j) => hourFraction(j.JamJadwal)));
    }
    return [...armada].sort((a, b) => {
      const diff = nextPendingHour(a.ArmadaID) - nextPendingHour(b.ArmadaID);
      return diff !== 0 ? diff : a.Nama.localeCompare(b.Nama);
    });
  }, [armada, jadwalByArmada]);

  // Ringkasan kantong hari ini di seluruh papan, dipecah 3 bagian sesuai
  // permintaan: 10KG dan 5KG (raw, un-halved bag count) untuk jadwal
  // terjadwal lewat dashboard + DO eksternal dari ERP yang belum
  // dijadwalkan -- keduanya sama-sama "pengiriman via armada terjadwal",
  // beda dengan Takeaway (Ambil Sendiri, tidak punya Armada/Jadwal sama
  // sekali) yang sengaja dipisah sebagai bucket sendiri, bukan ikut dipecah
  // 10KG/5KG. Total akhir tetap kantong-ekivalen (10KG + 5KG/2), sama
  // seperti TotalKantong di seluruh app ini.
  // Kartu lanjutan (periode sebelumnya) tidak ikut ringkasan & Bagikan.
  const jadwalPeriode = jadwal.filter((j) => !j.Lanjutan);
  const totalQty10KGTerjadwal =
    jadwalPeriode.reduce((sum, j) => sum + j.Qty10KG, 0) + externalDeliveries.reduce((sum, d) => sum + d.Qty10KG, 0);
  const totalQty5KGTerjadwal =
    jadwalPeriode.reduce((sum, j) => sum + j.Qty5KG, 0) + externalDeliveries.reduce((sum, d) => sum + d.Qty5KG, 0);
  const totalKantongTakeaway = takeawayOrders.reduce((sum, o) => sum + o.TotalKantong, 0);
  const totalKantongSemua = totalQty10KGTerjadwal + totalQty5KGTerjadwal / 2 + totalKantongTakeaway;

  const openJadwal = jadwal.find((j) => j.JadwalID === detailJadwalId) ?? null;
  const openArmada = openJadwal ? armada.find((a) => a.ArmadaID === openJadwal.ArmadaID) : null;
  const createArmada = createArmadaId != null ? armada.find((a) => a.ArmadaID === createArmadaId) : null;

  // Batch "Bagikan Semua Rute" — drives the single RouteValidationDialog
  // instance through every Terbit Jadwal for this businessDate in turn
  // (Draft/"Parkir" cards skipped: no confirmed route to validate yet),
  // reusing whatever share content each one would produce manually.
  // Per explicit spec: the result is always ONE shared file, never one per
  // route — "seluruhnya"/"data" stack every route's screenshot into a
  // single grid image (mergeImagesGrid: 4 kolom / 6 kolom, kartu portrait), "detail" concatenates every
  // route's plain-text stop list into one text block.
  async function handleBagikanSemuaRute(mode: "seluruhnya" | "detail" | "data") {
    if (batchSharing) return;
    if (detailJadwalId != null) {
      toast.error("Tutup dulu Validasi Rute yang sedang terbuka.");
      return;
    }
    const menurutJam = (a: JadwalCardData, b: JadwalCardData) =>
      new Date(a.JamJadwal).getTime() - new Date(b.JamJadwal).getTime();
    // "Data Rute" menyertakan rute Draft juga, diurutkan per tahap —
    // Draft lebih dulu (prioritas, belum diproses), lalu Mulai Muat, Selesai
    // Muat, Berangkat, hingga Selesai; di dalam tahap yang sama menurut jam.
    // Mode lain tetap hanya rute Terbit.
    const targets =
      mode === "data"
        ? [...jadwalPeriode].sort((a, b) => tahapJadwal(a) - tahapJadwal(b) || menurutJam(a, b))
        : [...jadwalPeriode].filter((j) => j.Status === "Terbit").sort(menurutJam);
    if (targets.length === 0) {
      toast.error(
        mode === "data"
          ? "Tidak ada rute untuk dibagikan pada tanggal ini."
          : "Tidak ada rute Terbit untuk dibagikan pada tanggal ini."
      );
      return;
    }

    const imageParts: { label: string; blob: Blob }[] = [];
    const textParts: string[] = [];
    setBatchSharing({ current: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i++) {
        const j = targets[i];
        setBatchSharing({ current: i + 1, total: targets.length });
        setDetailJadwalId(j.JadwalID);
        // Lets React commit the prop swap so RouteValidationDialog's own
        // jadwalId-keyed effect actually starts fetching this route's
        // detail before captureForBatch/getTextForBatch starts polling it.
        await new Promise((resolve) => setTimeout(resolve, 30));
        if (!routeDialogRef.current) continue;
        const armadaLabel = armada.find((a) => a.ArmadaID === j.ArmadaID)?.Nama ?? "Armada";
        const label = `${armadaLabel} · ${formatTime(j.JamAktualBerangkat ?? j.JamJadwal)}`;
        if (mode === "detail") {
          const text = await routeDialogRef.current.getTextForBatch(j.JadwalID);
          if (text) textParts.push(text);
        } else {
          const blob = await routeDialogRef.current.captureForBatch(j.JadwalID, mode);
          if (blob) imageParts.push({ label, blob });
        }
      }
    } finally {
      setDetailJadwalId(null);
      setBatchSharing(null);
    }

    if (mode === "detail") {
      if (textParts.length === 0) {
        toast.error("Tidak ada rute yang berhasil diproses.");
        return;
      }
      await shareTextBlock(textParts.join("\n\n———\n\n"), `Detail Rute — ${formatDate(businessDate)}`);
      return;
    }
    if (imageParts.length === 0) {
      toast.error("Tidak ada rute yang berhasil diproses.");
      return;
    }
    // "Data Rute": user menata dulu di pratinjau (urutkan/keluarkan) —
    // penggabungan & salin ke papan klip terjadi dari tombol Bagikan di sana.
    if (mode === "data") {
      setPratinjauRute(imageParts);
      return;
    }
    try {
      const merged = await mergeImagesGrid(imageParts);
      await shareImageBlob(merged, `validasi-rute-${businessDate}.png`, `Validasi Rute — ${formatDate(businessDate)}`);
    } catch {
      toast.error("Gagal menggabungkan screenshot rute.");
    }
  }

  function goToDate(newDate: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("pengirimanDate", newDate);
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
    });
  }

  function shiftDate(deltaDays: number) {
    goToDate(shiftDateISO(businessDate, deltaDays));
  }

  async function commitDragMove(pending: {
    jadwalId: number;
    targetArmadaId: number;
    currentArmadaId: number;
    newJamJadwal: Date | undefined;
    salesmanId: string | null;
  }) {
    if (pending.targetArmadaId !== pending.currentArmadaId) {
      // Dropped on a different armada's row — reassigns the Jadwal
      // there, carrying the new time along too if the drag also moved
      // horizontally (a diagonal drag changes both at once).
      const result = await updateJadwalArmadaAction(pending.jadwalId, pending.targetArmadaId, pending.newJamJadwal);
      if (!result.success) toast.error(result.error);
    } else if (pending.newJamJadwal != null) {
      // Same armada, time-only reschedule-by-drag — driver stays as-is.
      const result = await updateJadwalDriverTimeAction(pending.jadwalId, {
        jamJadwal: pending.newJamJadwal,
        salesmanId: pending.salesmanId,
      });
      if (!result.success) toast.error(result.error);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    const jadwalId = event.active.data.current?.jadwalId as number | undefined;
    if (jadwalId == null) return;

    const current = jadwal.find((j) => j.JadwalID === jadwalId);
    if (!current) return;

    // Which armada row (if any) the card was released over — see the
    // useDroppable({id: `armada-${ArmadaID}`}) on each ArmadaRowBoard.
    // Falls back to the card's own current armada when dropped somewhere
    // that isn't a valid row (e.g. released over the date/hour ruler, or
    // over a non-"Baik" armada whose droppable is disabled).
    const overId = event.over?.id;
    const targetArmadaId =
      typeof overId === "string" && overId.startsWith("armada-") ? Number(overId.slice("armada-".length)) : current.ArmadaID;

    let newTime: string | null = null;
    if (event.delta.x !== 0) {
      const currentHour = hourFraction(current.JamJadwal); // timeline-relative
      const deltaHours = event.delta.x / hourWidth;
      const newTimelineHour = Math.min(23.75, Math.max(0, Math.round((currentHour + deltaHours) * 4) / 4));
      // Convert back to an actual wall-clock hour before formatting/resolving
      // the calendar day — hourFraction/newTimelineHour are both relative to
      // the ROLLOVER_HOUR-based axis, not the real hour of day.
      const actualHour = (newTimelineHour + ROLLOVER_HOUR) % 24;
      const hour = Math.floor(actualHour);
      const minute = Math.round((actualHour - hour) * 60);
      newTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }

    if (targetArmadaId === current.ArmadaID && newTime == null) return; // dropped back where it started

    const newJamJadwal = newTime != null ? resolveBusinessDateTime(businessDate, newTime) : undefined;
    const candidateStart = newJamJadwal ?? new Date(current.JamJadwal);
    const pending = {
      jadwalId,
      targetArmadaId,
      currentArmadaId: current.ArmadaID,
      newJamJadwal,
      salesmanId: current.SalesmanID,
    };

    startTransition(async () => {
      const check = await checkArmadaConflictAction(targetArmadaId, candidateStart, current.TotalKantong, jadwalId);
      if (check) {
        setDragConflict({ info: check, ...pending });
        return;
      }
      await commitDragMove(pending);
    });
  }

  return (
    // Jarak atas dipindah dari Card (pt-0) ke kepala sticky sendiri (pt-4):
    // padding Card tertinggal saat menggulir, jadi tombol menempel ke header.
    <Card className="relative overflow-visible pt-0">
      <div
        ref={cardHeaderRef}
        className="sticky top-(--tinggi-kepala-halaman,0px) z-30 rounded-t-xl border-b bg-card pt-4 pb-3"
      >
        {isPending && (
          <div className="absolute inset-x-0 bottom-0 z-10 h-0.5 overflow-hidden bg-primary/15">
            <div className="h-full w-1/3 animate-indeterminate rounded-full bg-primary" />
          </div>
        )}
        <CardHeader className="flex flex-col gap-2">
          <div className="flex w-full flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="font-display">
              Papan Pengiriman {isToday ? "Hari Ini" : formatDate(businessDate)}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <ArmadaManager armada={armada} expeditionOptions={expeditionOptions} />
              <DriverManager drivers={driverProfiles} />
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon" className="size-8" disabled={isPending} onClick={() => shiftDate(-1)}>
                  <ChevronLeft className="size-4" />
                </Button>
                <Input
                  type="date"
                  value={businessDate}
                  disabled={isPending}
                  onChange={(e) => e.target.value && goToDate(e.target.value)}
                  className="h-8 w-40 text-xs"
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8"
                  disabled={isPending}
                  onClick={() => shiftDate(1)}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          </div>
          <div className="flex w-full flex-row flex-wrap items-center justify-between gap-2">
            <CardDescription>
              {jadwalPeriode.length} keberangkatan terjadwal &middot; 10KG: {totalQty10KGTerjadwal} &middot; 5KG: {totalQty5KGTerjadwal}{" "}
              &middot; Takeaway: {totalKantongTakeaway} kantong ={" "}
              {totalKantongSemua.toLocaleString("id-ID", { maximumFractionDigits: 1 })} kantong
            </CardDescription>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="gap-1.5" disabled={batchSharing != null} />}>
                {batchSharing ? <Loader2 className="size-3.5 animate-spin" /> : <Share2 className="size-3.5" />}
                {batchSharing ? `Memproses ${batchSharing.current}/${batchSharing.total}...` : "Bagikan Semua Rute"}
                {!batchSharing && <ChevronDown className="size-3 opacity-60" />}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => handleBagikanSemuaRute("seluruhnya")}>
                  <ImageIcon className="size-4" />
                  Seluruhnya
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleBagikanSemuaRute("detail")}>
                  <List className="size-4" />
                  Detail Rute
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleBagikanSemuaRute("data")}>
                  <ImageIcon className="size-4" />
                  Data Rute
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardHeader>
      </div>
      <CardContent>
        {sortedArmada.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Belum ada armada. Tambah lewat &quot;Kelola Armada&quot;.</p>
        ) : (
          <>
            {/* Date segment bar + hour ruler — shared rows instead of
                repeating labels per armada, aligned to the exact same
                hourWidth grid every ArmadaRowBoard draws its own gridlines
                against. The axis starts at ROLLOVER_HOUR (14:00 WIB), not
                midnight, matching the business-date label this board is
                keyed on (see ROLLOVER_HOUR in business-date.ts) — so it
                spans two actual calendar dates, called out here since the
                hour numbers alone (14..23, 00..13) don't make that obvious.
                Sticky directly below the sticky CardHeader — top is synced
                live to CardHeader's own bottom edge (useStickyBelow above).
                Deliberately a SIBLING of containerRef below, not nested
                inside it: confirmed live that containerRef's
                overflow-x-auto still gets treated as this element's nearest
                scrolling ancestor for position:sticky purposes even with
                overflow-y-visible also set, which broke its sticky
                entirely (it just scrolled away with the page instead of
                clamping). Its own date/hour cells follow
                containerRef's scroll one-way via handleContainerScroll
                (transform on timelineIsiRef) — no two-way scroll sync, which
                caused stutter during momentum scrolling. */}
            <div ref={timelineHeaderRef} className="sticky z-20 border-b bg-card" style={{ top: "7rem" }}>
              <div className="flex items-stretch">
                <div className="relative z-10 w-56 shrink-0 bg-card shadow-[8px_0_10px_-6px_rgb(15_23_42/0.18)] dark:shadow-[8px_0_12px_-6px_rgb(0_0_0/0.7)]" />
                <div
                  ref={timelineScrollRef}
                  onWheel={handleTimelineWheel}
                  className="min-w-0 flex-1 overflow-hidden border-l"
                >
                  <div ref={timelineIsiRef} className="will-change-transform" style={{ width: dayWidth }}>
                    <div className="relative" style={{ height: DATE_SEGMENT_HEIGHT }}>
                      <div
                        className="absolute top-0 flex h-full items-center justify-center truncate border-r px-1 text-[10px] font-medium text-muted-foreground"
                        style={{ left: 0, width: (24 - ROLLOVER_HOUR) * hourWidth }}
                      >
                        {formatDate(shiftDateISO(businessDate, -1))}
                      </div>
                      <div
                        className="absolute top-0 flex h-full items-center justify-center truncate border-r px-1 text-[10px] font-medium text-muted-foreground"
                        style={{ left: (24 - ROLLOVER_HOUR) * hourWidth, width: ROLLOVER_HOUR * hourWidth }}
                      >
                        {formatDate(businessDate)}
                      </div>
                      {jamTotal > 24 && (
                        <div
                          className="absolute top-0 flex h-full items-center gap-1 truncate border-l-2 border-dashed border-amber-400/80 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                          style={{ left: 24 * hourWidth, width: (jamTotal - 24) * hourWidth }}
                          title={`Lewat batas hari penjualan ${formatDate(businessDate)} (14.00). Hanya menampilkan pengiriman dari penjualan hari ini yang belum selesai.`}
                        >
                          <span className="truncate">Lewat batas hari penjualan</span>
                        </div>
                      )}
                    </div>
                    <div className="relative" style={{ height: HOUR_RULER_HEIGHT }}>
                      {Array.from({ length: jamTotal }, (_, h) => (
                        <div
                          key={h}
                          className={cn(
                            "absolute top-0 flex h-full items-center border-r pl-1 text-[9px] tabular-nums",
                            h >= 24 ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground",
                            h === 24 && "border-l-2 border-dashed border-l-amber-400/80"
                          )}
                          style={{ left: h * hourWidth, width: hourWidth }}
                        >
                          {String((h + ROLLOVER_HOUR) % 24).padStart(2, "0")}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
              <div ref={containerRef} onScroll={handleContainerScroll} className="relative overflow-x-auto [--bayangan-kolom-armada:8px_0_10px_-6px_rgb(15_23_42/0.18)] dark:[--bayangan-kolom-armada:8px_0_12px_-6px_rgb(0_0_0/0.7)]">
                {/* gap-y-3 separates one armada's whole block (its own
                    timeline + its driver row underneath) from the next
                    armada's block, so they don't visually stick together —
                    the tight spacing WITHIN one armada's block (timeline to
                    its own driver row, just a dashed border-t) is untouched. */}
                <div className="relative flex flex-col divide-y gap-y-3">
                  {businessDate === todayISO && <GarisSekarang hourWidth={hourWidth} jamTotal={jamTotal} />}
                  {jamTotal > 24 && businessDate === shiftDateISO(todayISO, -1) && (
                    <GarisSekarang hourWidth={hourWidth} geserJam={24} jamTotal={jamTotal} />
                  )}
                  <TakeawayRowBoard orders={takeawayOrders} hourWidth={hourWidth} dayWidth={dayWidth} />
                  {sortedArmada.map((a) => (
                    <ArmadaRowBoard
                      key={a.ArmadaID}
                      armada={a}
                      gps={gpsByArmada.get(a.ArmadaID)}
                      jadwal={jadwalByArmada.get(a.ArmadaID) ?? []}
                      activities={activitiesByArmada.get(a.ArmadaID) ?? []}
                      externalDeliveries={externalByArmada.get(a.ArmadaID) ?? []}
                      hourWidth={hourWidth}
                      dayWidth={dayWidth}
                      onCardClick={setDetailJadwalId}
                      onCreateClick={setCreateArmadaId}
                      onCreateActivityClick={setCreateActivityArmadaId}
                      onEditActivity={setEditingActivity}
                      expeditionOptions={expeditionOptions}
                    />
                  ))}
                </div>
              </div>
            </DndContext>
          </>
        )}
      </CardContent>

      <RouteValidationDialog
        ref={routeDialogRef}
        jadwal={openJadwal}
        businessDate={businessDate}
        todayISO={todayISO}
        drivers={drivers}
        armadaId={openArmada?.ArmadaID ?? null}
        armadaNama={openArmada?.Nama ?? null}
        armadaPlat={openArmada?.PlatNomor ?? null}
        konsumsiBBM={openArmada?.KonsumsiBBM ?? null}
        kapasitasMaks={openArmada?.KapasitasMaks ?? null}
        jenisBBM={openArmada?.JenisBBM ?? null}
        biayaBBMPerLiter={openArmada?.BiayaBBMPerLiter ?? null}
        jumlahBan={openArmada ? jumlahBanArmada(openArmada) : undefined}
        bolehAturKesimpulan={bolehAturKesimpulan}
        onOpenChange={(open) => !open && setDetailJadwalId(null)}
        onDeleted={() => setDetailJadwalId(null)}
        salesOrderEditSignal={salesOrderEditSignal}
        onEditSalesOrder={(detail) => {
          // Validasi Rute deliberately stays open underneath — Ubah
          // Pemesanan is meant to be a quick in-place edit for one stop,
          // and closing/reopening the route dialog around it would lose
          // scroll position and re-trigger its own data fetch for no reason.
          setEditingSalesOrder({
            salesOrderId: detail.SalesOrderID,
            customerName: detail.CustomerName,
            wilayah: detail.Wilayah,
            qty: detail.Qty,
            qty10KG: detail.Qty10KG,
            qty5KG: detail.Qty5KG,
          });
        }}
      />
      <CreateJadwalDialog
        open={createArmadaId != null}
        onOpenChange={(open) => !open && setCreateArmadaId(null)}
        armadaId={createArmadaId}
        businessDate={businessDate}
        kapasitasMaks={createArmada?.KapasitasMaks ?? null}
      />
      <ArmadaActivityFormDialog
        open={createActivityArmadaId != null || editingActivity != null}
        onOpenChange={(open) => {
          if (!open) {
            setCreateActivityArmadaId(null);
            setEditingActivity(null);
          }
        }}
        armadaId={editingActivity ? editingActivity.ArmadaID : createActivityArmadaId}
        businessDate={businessDate}
        editing={editingActivity}
      />
      <UbahPemesananDialog
        target={editingSalesOrder}
        onOpenChange={(open) => {
          if (!open) {
            setEditingSalesOrder(null);
            setSalesOrderEditSignal((n) => n + 1);
          }
        }}
        armadaList={armada}
        drivers={drivers}
      />
      {dragConflict && (
        <ArmadaConflictDialog
          conflict={dragConflict.info}
          onCancel={() => setDragConflict(null)}
          onConfirm={() => {
            const pending = dragConflict;
            setDragConflict(null);
            startTransition(async () => {
              await commitDragMove(pending);
            });
          }}
        />
      )}
      <PratinjauBagikanRute
        bagian={pratinjauRute}
        judul={`Bagikan Semua Rute — ${formatDate(businessDate)}`}
        namaBerkas={`validasi-rute-${businessDate}.png`}
        onTutup={() => setPratinjauRute(null)}
      />
    </Card>
  );
}
