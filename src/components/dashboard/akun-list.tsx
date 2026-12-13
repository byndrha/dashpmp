"use client";

import { toast } from "sonner";
import { konfirmasi } from "@/components/konfirmasi";
import { useMemo, useRef, useState, useTransition } from "react";
import { Plus, Pencil, KeyRound, Trash2, Phone, Mail, Building2, Search, Truck, UserX } from "lucide-react";
import { Kosong } from "@/components/ui/kosong";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { formatDate } from "@/lib/format";
import type { AkunRow, PerusahaanDirektoriOption, PeranRow, CreateAkunInput, UpdateAkunInput } from "@/lib/queries/akun";
import type { DriverProfileRow } from "@/lib/queries/driver-profile";
import {
  createAkunAction,
  updateAkunAction,
  resetAkunPasswordAction,
  deleteAkunAction,
  setAkunCanAksesInventarisAction,
  setAkunNonaktifSejakAction,
} from "@/app/grup/akun/actions";

// Kolom tabel akun (md+): Akun | PT & kontak | Peran | Login terakhir | Aksi.
// Di bawah md baris menjadi kartu bertumpuk (grid 2 kolom: isi + aksi).
const KOLOM_AKUN = "md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_7.5rem_6.5rem]";

function inisial(nama: string): string {
  const kata = nama.trim().split(/\s+/).filter(Boolean);
  return ((kata[0]?.[0] ?? "") + (kata.length > 1 ? kata[kata.length - 1][0] : "")).toUpperCase() || "?";
}

const DIREKTUR_FILTER = "direktur";
const ALL_FILTER = "all";

function scopeLabel(a: Pick<AkunRow, "perusahaanNama">): string {
  return a.perusahaanNama ?? "Direktur (PMP Group)";
}

// Shared by the create and edit forms: PT dropdown, then a Peran dropdown
// filtered to that PT's own roles, or hidden entirely for "Direktur".
function ScopeFields({
  perusahaanList,
  peranList,
  perusahaanId,
  peranId,
  onPerusahaanChange,
  onPeranChange,
}: {
  perusahaanList: PerusahaanDirektoriOption[];
  peranList: PeranRow[];
  perusahaanId: number | null;
  peranId: number | null;
  onPerusahaanChange: (id: number | null) => void;
  onPeranChange: (id: number | null) => void;
}) {
  const peranOptions = peranList.filter((p) => p.perusahaanId === perusahaanId);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label>Perusahaan</Label>
        <Select
          value={perusahaanId != null ? String(perusahaanId) : DIREKTUR_FILTER}
          onValueChange={(v) => {
            const next = v === DIREKTUR_FILTER ? null : Number(v);
            onPerusahaanChange(next);
            onPeranChange(null);
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue>
              {() => (perusahaanId == null ? "Direktur (PMP Group)" : perusahaanList.find((p) => p.id === perusahaanId)?.nama ?? "")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DIREKTUR_FILTER}>Direktur (PMP Group)</SelectItem>
            {perusahaanList.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.nama}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {perusahaanId != null && (
        <div className="flex flex-col gap-1.5">
          <Label>Peran</Label>
          <Select value={peranId != null ? String(peranId) : ""} onValueChange={(v) => onPeranChange(v ? Number(v) : null)}>
            <SelectTrigger className="w-full">
              <SelectValue>{() => peranOptions.find((p) => p.id === peranId)?.nama ?? "Pilih peran"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {peranOptions.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>
                  {p.nama}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {peranOptions.length === 0 && (
            <p className="text-xs text-muted-foreground">Belum ada peran untuk PT ini — buat dulu di halaman Peran &amp; Otoritas.</p>
          )}
        </div>
      )}
    </>
  );
}

function DriverLinkField({
  driverProfiles,
  peranList,
  peranId,
  salesmanId,
  onSalesmanIdChange,
}: {
  driverProfiles: DriverProfileRow[];
  peranList: PeranRow[];
  peranId: number | null;
  salesmanId: string | null;
  onSalesmanIdChange: (id: string | null) => void;
}) {
  const isDriverRole = peranId != null && (peranList.find((p) => p.id === peranId)?.isDriver ?? false);
  if (!isDriverRole) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <Label>Driver (Salesman)</Label>
      <Select value={salesmanId ?? ""} onValueChange={(v) => onSalesmanIdChange(v || null)}>
        <SelectTrigger className="w-full">
          <SelectValue>{() => driverProfiles.find((d) => d.SalesmanID === salesmanId)?.Name ?? "Pilih driver"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {driverProfiles.map((d) => (
            <SelectItem key={d.SalesmanID} value={d.SalesmanID}>
              {d.Name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        Wajib diisi agar akun ini dapat login ke Aplikasi Driver dan melihat tugas miliknya sendiri.
      </p>
    </div>
  );
}

// Direktur accounts (perusahaanId null) and Super Administrator roles already
// get full cross-PT access via canAccessAllPT() in require-access.ts, so this
// manual flag would be a no-op for them — hidden the same way DriverLinkField
// above hides itself for non-driver roles, rather than showing a toggle that
// does nothing.
function InventarisAccessField({
  perusahaanId,
  peranList,
  peranId,
  checked,
  onCheckedChange,
}: {
  perusahaanId: number | null;
  peranList: PeranRow[];
  peranId: number | null;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const isSuperAdminRole = peranId != null && (peranList.find((p) => p.id === peranId)?.isSuperAdmin ?? false);
  if (perusahaanId == null || isSuperAdminRole) return null;
  return (
    <label className="flex items-center gap-2 rounded-md border border-border p-2 text-xs">
      <input type="checkbox" className="accent-primary" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} />
      <span>
        Akses Inventaris
        <span className="block text-muted-foreground">Mengizinkan akun ini membuka Modul Inventaris (lintas-PT), di luar peran/PT-nya.</span>
      </span>
    </label>
  );
}

function CreateDialog({
  open,
  onOpenChange,
  perusahaanList,
  peranList,
  driverProfiles,
  onSubmit,
  pending,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  perusahaanList: PerusahaanDirektoriOption[];
  peranList: PeranRow[];
  driverProfiles: DriverProfileRow[];
  onSubmit: (input: CreateAkunInput) => void;
  pending: boolean;
  error: string | null;
}) {
  const [perusahaanId, setPerusahaanId] = useState<number | null>(null);
  const [peranId, setPeranId] = useState<number | null>(null);
  const [salesmanId, setSalesmanId] = useState<string | null>(null);

  // Clears the driver link the moment the selected Peran stops being a
  // driver role (including via ScopeFields' own onPerusahaanChange, which
  // calls this with null) — otherwise a stale salesmanId from an earlier
  // driver-role selection would silently ride along in the submit payload
  // and get persisted onto a non-driver account.
  function handlePeranChange(newPeranId: number | null) {
    setPeranId(newPeranId);
    const isDriverRole = newPeranId != null && (peranList.find((p) => p.id === newPeranId)?.isDriver ?? false);
    if (!isDriverRole) setSalesmanId(null);
  }

  function handleSubmit(formData: FormData) {
    onSubmit({
      nama: String(formData.get("nama") ?? ""),
      username: String(formData.get("username") ?? ""),
      password: String(formData.get("password") ?? ""),
      email: String(formData.get("email") ?? "") || null,
      nomorTelepon: String(formData.get("nomorTelepon") ?? "") || null,
      perusahaanId,
      peranId,
      salesmanId,
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Tambah Akun</DialogTitle>
          <DialogDescription>Buat akun login baru untuk PT mana pun, atau akun Direktur lintas-PT.</DialogDescription>
        </DialogHeader>
        <form action={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nama">Nama</Label>
            <Input id="nama" name="nama" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="username">Username</Label>
            <Input id="username" name="username" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input id="password" name="password" type="password" minLength={6} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nomorTelepon">Nomor Telepon</Label>
            <Input id="nomorTelepon" name="nomorTelepon" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" />
          </div>
          <ScopeFields
            perusahaanList={perusahaanList}
            peranList={peranList}
            perusahaanId={perusahaanId}
            peranId={peranId}
            onPerusahaanChange={setPerusahaanId}
            onPeranChange={handlePeranChange}
          />
          <DriverLinkField
            driverProfiles={driverProfiles}
            peranList={peranList}
            peranId={peranId}
            salesmanId={salesmanId}
            onSalesmanIdChange={setSalesmanId}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={pending || (perusahaanId != null && peranId == null)} className="ml-auto">
              {pending ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({
  akun,
  perusahaanList,
  peranList,
  driverProfiles,
  onOpenChange,
  onSubmit,
  pending,
  error,
}: {
  akun: AkunRow;
  perusahaanList: PerusahaanDirektoriOption[];
  peranList: PeranRow[];
  driverProfiles: DriverProfileRow[];
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: UpdateAkunInput, canAksesInventaris: boolean, nonaktifSejak: string | null) => void;
  pending: boolean;
  error: string | null;
}) {
  const [perusahaanId, setPerusahaanId] = useState<number | null>(akun.perusahaanId);
  const [peranId, setPeranId] = useState<number | null>(akun.peranId);
  const [status, setStatus] = useState(akun.isActive ? "active" : "inactive");
  const [salesmanId, setSalesmanId] = useState<string | null>(akun.salesmanId);
  const [canAksesInventaris, setCanAksesInventaris] = useState(akun.canAksesInventaris);
  const [nonaktifSejak, setNonaktifSejak] = useState(akun.nonaktifSejak ?? "");

  // Same reset rule as CreateDialog: drop the driver link the moment the
  // selected Peran is no longer a driver role, so a stale salesmanId from
  // an earlier driver-role selection can't ride along in the submit
  // payload and get persisted onto a non-driver account.
  function handlePeranChange(newPeranId: number | null) {
    setPeranId(newPeranId);
    const isDriverRole = newPeranId != null && (peranList.find((p) => p.id === newPeranId)?.isDriver ?? false);
    if (!isDriverRole) setSalesmanId(null);
  }

  function handleSubmit(formData: FormData) {
    onSubmit(
      {
        id: akun.id,
        nama: String(formData.get("nama") ?? ""),
        email: String(formData.get("email") ?? "") || null,
        nomorTelepon: String(formData.get("nomorTelepon") ?? "") || null,
        perusahaanId,
        peranId,
        isActive: status === "active",
        salesmanId,
      },
      canAksesInventaris,
      nonaktifSejak || null
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onOpenChange(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Akun &mdash; {akun.nama}</DialogTitle>
          <DialogDescription>Username &ldquo;{akun.username}&rdquo; tidak dapat diubah.</DialogDescription>
        </DialogHeader>
        <form action={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nama">Nama</Label>
            <Input id="nama" name="nama" defaultValue={akun.nama} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nomorTelepon">Nomor Telepon</Label>
            <Input id="nomorTelepon" name="nomorTelepon" defaultValue={akun.nomorTelepon ?? ""} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" defaultValue={akun.email ?? ""} />
          </div>
          <ScopeFields
            perusahaanList={perusahaanList}
            peranList={peranList}
            perusahaanId={perusahaanId}
            peranId={peranId}
            onPerusahaanChange={setPerusahaanId}
            onPeranChange={handlePeranChange}
          />
          <DriverLinkField
            driverProfiles={driverProfiles}
            peranList={peranList}
            peranId={peranId}
            salesmanId={salesmanId}
            onSalesmanIdChange={setSalesmanId}
          />
          <InventarisAccessField
            perusahaanId={perusahaanId}
            peranList={peranList}
            peranId={peranId}
            checked={canAksesInventaris}
            onCheckedChange={setCanAksesInventaris}
          />
          <div className="flex flex-col gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v ?? "active")}>
              <SelectTrigger className="w-full">
                <SelectValue>{(v: string) => (v === "active" ? "Aktif" : "Nonaktif")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Aktif</SelectItem>
                <SelectItem value="inactive">Nonaktif</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nonaktifSejak">Nonaktif sejak (resign)</Label>
            <Input
              id="nonaktifSejak"
              type="date"
              value={nonaktifSejak}
              onChange={(e) => setNonaktifSejak(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Isi hanya jika karyawan sudah resign/tidak menjabat. Untuk Kinerja Karyawan, hari sejak tanggal ini
              berhenti dihitung sebagai kontribusi akun ini dan masuk ke &ldquo;Tanpa Marketing&rdquo;. Kosongkan
              untuk membatalkan.
            </p>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={pending || (perusahaanId != null && peranId == null)} className="ml-auto">
              {pending ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({
  akun,
  onOpenChange,
  onSubmit,
  pending,
  error,
}: {
  akun: AkunRow;
  onOpenChange: (open: boolean) => void;
  onSubmit: (id: number, password: string) => void;
  pending: boolean;
  error: string | null;
}) {
  function handleSubmit(formData: FormData) {
    onSubmit(akun.id, String(formData.get("password") ?? ""));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onOpenChange(false)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Reset Password &mdash; {akun.nama}</DialogTitle>
          <DialogDescription>Password baru berlaku langsung untuk login berikutnya.</DialogDescription>
        </DialogHeader>
        <form action={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password Baru</Label>
            <Input id="password" name="password" type="password" minLength={6} required />
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={pending} className="ml-auto">
              {pending ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AkunList({
  akunList,
  perusahaanList,
  peranList,
  driverProfiles,
}: {
  akunList: AkunRow[];
  perusahaanList: PerusahaanDirektoriOption[];
  peranList: PeranRow[];
  driverProfiles: DriverProfileRow[];
}) {
  const [filter, setFilter] = useState<string>(ALL_FILTER);
  const [cari, setCari] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AkunRow | null>(null);
  const [resetting, setResetting] = useState<AkunRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // The Create/Edit/Reset dialogs are mutually exclusive but all three
  // share this component's single `error` state. Each ref below is set
  // when its own dialog opens and cleared when it closes, so a request
  // whose dialog has since been dismissed (or replaced by a different
  // dialog/row) can be detected inside the async handlers below and
  // skipped, instead of painting its stale error (or closing the dialog
  // on a stale success) over whatever is now showing.
  const creatingActiveRef = useRef(false);
  const editingIdRef = useRef<number | null>(null);
  const resettingIdRef = useRef<number | null>(null);

  const filtered = useMemo(() => {
    const perPT =
      filter === ALL_FILTER
        ? akunList
        : filter === DIREKTUR_FILTER
          ? akunList.filter((a) => a.perusahaanId == null)
          : akunList.filter((a) => a.perusahaanKode === filter);
    const q = cari.trim().toLowerCase();
    if (!q) return perPT;
    return perPT.filter((a) =>
      [a.nama, a.username, a.peranNama, a.email, a.nomorTelepon].some((v) => v?.toLowerCase().includes(q))
    );
  }, [akunList, filter, cari]);

  function handleCreate(input: CreateAkunInput) {
    setError(null);
    startTransition(async () => {
      const result = await createAkunAction(input);
      if (!creatingActiveRef.current) return;
      if (!result.success) {
        setError(result.error);
        return;
      }
      creatingActiveRef.current = false;
      setCreating(false);
    });
  }

  function handleUpdate(input: UpdateAkunInput, canAksesInventaris: boolean, nonaktifSejak: string | null) {
    const targetId = input.id;
    setError(null);
    startTransition(async () => {
      // canAksesInventaris/nonaktifSejak each live on their own Server
      // Action (see actions.ts's comment), not inside updateAkunAction —
      // same "one Simpan button, multiple independent actions" pattern as
      // RoleCard.handleSave in peran-editor.tsx.
      const results = await Promise.all([
        updateAkunAction(input),
        setAkunCanAksesInventarisAction(targetId, canAksesInventaris),
        setAkunNonaktifSejakAction(targetId, nonaktifSejak),
      ]);
      if (editingIdRef.current !== targetId) return;
      const failed = results.find((r) => !r.success);
      if (failed && !failed.success) {
        setError(failed.error);
        return;
      }
      editingIdRef.current = null;
      setEditing(null);
    });
  }

  function handleResetPassword(id: number, password: string) {
    setError(null);
    startTransition(async () => {
      const result = await resetAkunPasswordAction(id, password);
      if (resettingIdRef.current !== id) return;
      if (!result.success) {
        setError(result.error);
        return;
      }
      resettingIdRef.current = null;
      setResetting(null);
    });
  }

  async function handleDelete(akun: AkunRow) {
    if (!(await konfirmasi(`Hapus akun "${akun.nama}" (@${akun.username})? Tindakan ini tidak dapat dibatalkan.`, { tahan: true }))) return;
    startTransition(async () => {
      const result = await deleteAkunAction(akun.id);
      if (!result.success) {
        toast.error(result.error);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              placeholder="Cari nama, username, peran"
              aria-label="Cari akun"
              className="h-8 w-60 pl-8 text-xs"
            />
          </div>
          <Select value={filter} onValueChange={(v) => setFilter(v ?? ALL_FILTER)}>
            <SelectTrigger className="h-8 w-48 text-xs">
              <SelectValue>
                {() => {
                  if (filter === ALL_FILTER) return "Semua PT";
                  if (filter === DIREKTUR_FILTER) return "Direktur (PMP Group)";
                  return perusahaanList.find((p) => p.kode === filter)?.nama ?? filter;
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FILTER}>Semua PT</SelectItem>
              <SelectItem value={DIREKTUR_FILTER}>Direktur (PMP Group)</SelectItem>
              {perusahaanList.map((p) => (
                <SelectItem key={p.kode} value={p.kode}>
                  {p.nama}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground tabular-nums">
            {filtered.length} dari {akunList.length} akun
          </p>
        </div>
        <Button
          onClick={() => {
            setError(null);
            creatingActiveRef.current = true;
            setCreating(true);
          }}
        >
          <Plus className="size-4" />
          Tambah Akun
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div
          className={cn(
            KOLOM_AKUN,
            "hidden border-b bg-muted/40 px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase md:grid"
          )}
        >
          <span>Akun</span>
          <span>PT &amp; kontak</span>
          <span>Peran</span>
          <span>Login terakhir</span>
          <span className="text-right">Aksi</span>
        </div>
        <ul className="divide-y">
          {filtered.map((a) => {
            const driverNama = a.salesmanId
              ? (driverProfiles.find((d) => d.SalesmanID === a.salesmanId)?.Name ?? a.salesmanId)
              : null;
            return (
              <li
                key={a.id}
                className={cn(
                  KOLOM_AKUN,
                  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/40",
                  !a.isActive && "bg-muted/30"
                )}
              >
                {/* Akun */}
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      a.isActive ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {inisial(a.nama)}
                  </span>
                  <div className="min-w-0">
                    <p className={cn("truncate font-medium leading-snug", !a.isActive && "text-muted-foreground")}>{a.nama}</p>
                    <p className="truncate font-data text-xs text-muted-foreground">@{a.username}</p>
                  </div>
                </div>

                {/* PT & kontak */}
                <div className="col-span-2 flex min-w-0 flex-col gap-0.5 pl-12 text-xs text-muted-foreground md:col-span-1 md:pl-0">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground/80">
                    <Building2 className="size-3 shrink-0" />
                    <span className="truncate">{scopeLabel(a)}</span>
                  </span>
                  {(a.nomorTelepon || a.email) && (
                    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                      {a.nomorTelepon && (
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <Phone className="size-3 shrink-0" />
                          <span className="truncate">{a.nomorTelepon}</span>
                        </span>
                      )}
                      {a.email && (
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <Mail className="size-3 shrink-0" />
                          <span className="truncate">{a.email}</span>
                        </span>
                      )}
                    </span>
                  )}
                  {driverNama && (
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Truck className="size-3 shrink-0" />
                      <span className="truncate">Driver: {driverNama}</span>
                    </span>
                  )}
                </div>

                {/* Peran + status */}
                <div className="col-span-2 flex flex-wrap items-center gap-1.5 pl-12 md:col-span-1 md:pl-0">
                  <Badge variant={a.peranNama === "Super Administrator" ? "default" : "secondary"} className="h-5 max-w-full truncate px-2 text-[11px]">
                    {a.peranNama ?? "Direktur"}
                  </Badge>
                  {!a.isActive && (
                    <Badge variant="destructive" className="h-5 gap-1 px-2 text-[11px]">
                      <UserX className="size-3" />
                      Nonaktif
                    </Badge>
                  )}
                </div>

                {/* Login terakhir */}
                <div className="col-span-2 pl-12 text-xs text-muted-foreground tabular-nums md:col-span-1 md:pl-0">
                  <span className="md:hidden">Login terakhir: </span>
                  {a.lastLoginAt ? formatDate(a.lastLoginAt) : <span className="italic">Belum pernah</span>}
                </div>

                {/* Aksi */}
                <div className="col-start-2 row-start-1 flex items-center justify-end gap-0.5 md:col-start-auto md:row-start-auto">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Ubah akun ${a.nama}`}
                    title="Ubah akun"
                    onClick={() => {
                      setError(null);
                      editingIdRef.current = a.id;
                      setEditing(a);
                    }}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Atur ulang password ${a.nama}`}
                    title="Atur ulang password"
                    onClick={() => {
                      setError(null);
                      resettingIdRef.current = a.id;
                      setResetting(a);
                    }}
                  >
                    <KeyRound className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Hapus akun ${a.nama}`}
                    title="Hapus akun"
                    disabled={pending}
                    onClick={() => handleDelete(a)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {filtered.length === 0 && (
          <Kosong
            ikon={Search}
            judul="Tidak ada akun yang cocok"
            keterangan={cari ? `Tidak ada akun untuk "${cari}" pada filter ini.` : "Tidak ada akun untuk filter ini."}
          />
        )}
      </div>

      <CreateDialog
        open={creating}
        onOpenChange={(open) => {
          if (!open) creatingActiveRef.current = false;
          setCreating(open);
        }}
        perusahaanList={perusahaanList}
        peranList={peranList}
        driverProfiles={driverProfiles}
        onSubmit={handleCreate}
        pending={pending}
        error={error}
      />
      {editing && (
        <EditDialog
          key={editing.id}
          akun={editing}
          perusahaanList={perusahaanList}
          peranList={peranList}
          driverProfiles={driverProfiles}
          onOpenChange={(open) => {
            if (!open) {
              editingIdRef.current = null;
              setEditing(null);
            }
          }}
          onSubmit={handleUpdate}
          pending={pending}
          error={error}
        />
      )}
      {resetting && (
        <ResetPasswordDialog
          akun={resetting}
          onOpenChange={(open) => {
            if (!open) {
              resettingIdRef.current = null;
              setResetting(null);
            }
          }}
          onSubmit={handleResetPassword}
          pending={pending}
          error={error}
        />
      )}
    </div>
  );
}
