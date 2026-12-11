"use client";

// Isi tooltip (Popup Leaflet) pin Penjualan di peta Validasi Rute.
// - Mitra belum pesan: terakhir pesan, pola pesan, piutang, marketing, wilayah.
//   Piutang dimuat saat pin dibuka saja (react-leaflet hanya memasang isi
//   Popup ketika terbuka) — kueri piutang ±1–2 dtk, terlalu mahal untuk
//   semua mitra sekaligus saat panel dimuat.
// - Calon mitra: jenis usaha, alamat, wilayah/kecamatan & marketing
//   (perkiraan dari mitra terdekat), telepon, jam buka.

import { useEffect, useState, type ReactNode } from "react";
import { TautanGoogleMaps } from "@/components/ui/ikon-google-maps";
import { formatRupiah } from "@/lib/format";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import { tautanGoogleMaps } from "@/lib/kesimpulan/penjualan";
import type { PenandaPenjualan } from "@/components/dashboard/penjualan-pengiriman";
import type { MitraPiutangSummary } from "@/lib/queries/mitra-piutang";

const ABU = "#6b7280";

function tglPanjang(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: iso.length === 10 ? "UTC" : "Asia/Jakarta",
  });
}

function Baris({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 8, lineHeight: 1.35 }}>
      <span style={{ color: ABU, minWidth: 84, flexShrink: 0 }}>{label}</span>
      <span style={{ minWidth: 0 }}>{children}</span>
    </div>
  );
}

const Kosong = ({ teks = "Belum ada data" }: { teks?: string }) => <span style={{ color: ABU, fontStyle: "italic" }}>{teks}</span>;

function wilayahTeks(p: PenandaPenjualan): string | null {
  const bagian = [p.wilayah, p.kecamatan].filter((x): x is string => !!x && x.trim() !== "");
  return bagian.length ? bagian.join(" | ") : null;
}

type KeadaanPiutang = { keadaan: "memuat" } | { keadaan: "siap"; data: MitraPiutangSummary } | { keadaan: "galat" };

function PiutangMitra({ bpId }: { bpId: string }) {
  const [s, setS] = useState<KeadaanPiutang>({ keadaan: "memuat" });
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/mkesindo/kesimpulan-pengiriman?piutang=${encodeURIComponent(bpId)}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: MitraPiutangSummary) => setS({ keadaan: "siap", data }))
      .catch((e) => {
        if (!ac.signal.aborted) setS({ keadaan: "galat" });
        void e;
      });
    return () => ac.abort();
  }, [bpId]);

  if (s.keadaan === "memuat") return <Kosong teks="Memuat…" />;
  if (s.keadaan === "galat") return <span style={{ color: "#dc2626" }}>Gagal dimuat</span>;
  const d = s.data;
  return (
    <span>
      {d.Outstanding > 0 ? (
        <strong style={{ color: "#dc2626" }}>{formatRupiah(d.Outstanding)}</strong>
      ) : (
        <span style={{ color: "#059669" }}>Lunas (Rp 0)</span>
      )}
      {d.RasioPiutangOmzet != null && d.Outstanding > 0 && (
        <span style={{ color: ABU }}> · {Math.round(d.RasioPiutangOmzet * 100)}% omzet 3 bln</span>
      )}
      <br />
      <span style={{ color: ABU }}>
        {d.TerakhirBayarTanggal
          ? `Bayar terakhir ${tglPanjang(d.TerakhirBayarTanggal)}${d.TerakhirBayarNominal != null ? ` · ${formatRupiah(d.TerakhirBayarNominal)}` : ""}`
          : "Belum pernah bayar"}
      </span>
    </span>
  );
}

export function PopupPenandaPenjualan({ p, warna, labelKelompok }: { p: PenandaPenjualan; warna: string; labelKelompok?: string }) {
  const wilayah = wilayahTeks(p);
  const isi: ReactNode =
    p.jenis === "mitra" ? (
      <>
        <span style={{ color: warna, fontWeight: 600 }}>Belum pesan · {labelKelompok}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 6 }}>
          <Baris label="Terakhir pesan">
            {p.terakhirPesan ? (
              <>
                {tglPanjang(p.terakhirPesan)}
                {p.hariSejakPesan != null && <span style={{ color: ABU }}> ({p.hariSejakPesan} hari lalu)</span>}
              </>
            ) : (
              <Kosong teks="Belum pernah pesan (180 hari)" />
            )}
          </Baris>
          {(p.intervalHari != null || p.rataKantong != null) && (
            <Baris label="Pola pesan">
              {[
                p.intervalHari != null ? `tiap ±${Math.round(p.intervalHari)} hari` : null,
                p.rataKantong != null ? `±${Math.round(p.rataKantong)} kantong/pesanan` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Baris>
          )}
          <Baris label="Piutang">
            <PiutangMitra bpId={p.id} />
          </Baris>
          <Baris label="Marketing">{p.marketing ?? <Kosong teks="Tanpa marketing" />}</Baris>
          <Baris label="Wilayah">{wilayah ?? <Kosong />}</Baris>
        </div>
      </>
    ) : (
      <>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ color: ABU }}>{p.jenisUsaha ?? "Calon mitra"}</span>
          <TautanGoogleMaps href={tautanGoogleMaps(p.lat, p.lng)} />
        </span>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 6 }}>
          {p.alamat && <Baris label="Alamat">{p.alamat}</Baris>}
          <Baris label="Wilayah">
            {wilayah ? (
              <>
                {wilayah}
                {p.acuanJarakM != null && (
                  <span style={{ color: ABU }}> (perkiraan: mitra terdekat {formatJarakM(p.acuanJarakM)})</span>
                )}
              </>
            ) : (
              <Kosong />
            )}
          </Baris>
          <Baris label="Marketing">{p.marketing ?? <Kosong teks="Belum ada marketing wilayah ini" />}</Baris>
          <Baris label="Telepon">
            {p.telepon ? <a href={`tel:${p.telepon.replace(/[^\d+]/g, "")}`}>{p.telepon}</a> : <Kosong />}
          </Baris>
          <Baris label="Jam buka">{p.jamBuka ?? <Kosong />}</Baris>
        </div>
      </>
    );
  return (
    <div style={{ minWidth: 230, maxWidth: 300, fontSize: 12 }}>
      <strong style={{ fontSize: 13, display: "block" }}>{p.nama}</strong>
      {isi}
    </div>
  );
}
