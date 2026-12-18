// Server action modul Pengiriman Es Balok (pmpersada) — Papan Pengiriman & GPS Kendaraan.
"use server";

import { runAction } from "@/lib/action-result";
import { requirePmpersada } from "@/lib/require-access";
import { muatGpsEsBalok, muatJejakPerangkatEsBalok } from "@/lib/gps-es-balok-handlers";
import { muatPapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import { muatRuteAktifEsBalok } from "@/lib/rute-aktif-es-balok-handlers";
import {
  batalSelesaiMuatEsBalok,
  keluarkanPesananEsBalok,
  muatPenjualanEsBalok,
  muatPesananBelumTerjadwalEsBalok,
  muatValidasiEsBalok,
  pindahPesananEsBalok,
  samakanQtyPesananEsBalok,
  simpanAmbangEsBalok,
  simpanCatatanRitEsBalok,
  simpanUrutanEsBalok,
  tambahPesananEsBalok,
  tandaiSelesaiMuatEsBalok,
  ubahKruRitEsBalok,
  usulanUrutanEsBalok,
} from "@/lib/validasi-rute-es-balok-handlers";
import type { UrutanSimpan } from "@/lib/validasi-rute-es-balok/aturan";

const KODE = "pmpersada";

export async function muatGpsAction() {
  return runAction(async () => {
    await requirePmpersada();
    return muatGpsEsBalok(KODE, true);
  });
}

export async function muatJejakAction(externalVehicleId: string, jam: number) {
  return runAction(async () => {
    await requirePmpersada();
    return muatJejakPerangkatEsBalok(KODE, externalVehicleId, jam);
  });
}

// Rute rencana rit berjalan + jejak aktual sejak keluar pabrik, untuk peta GPS Kendaraan.
export async function muatRuteAktifAction() {
  return runAction(async () => {
    await requirePmpersada();
    return muatRuteAktifEsBalok(KODE);
  });
}

export async function muatPapanAction(tanggal: string) {
  return runAction(async () => {
    await requirePmpersada();
    return muatPapanEsBalok(KODE, tanggal);
  });
}

// --- Validasi Rute Es Balok ---------------------------------------------
// Pengguna audit (ID + nama) selalu diambil dari sesi, bukan dari klien.

async function olehSesi() {
  const session = await requirePmpersada();
  return { id: session.user.id, nama: session.user.username ?? null };
}

export async function muatValidasiEsBalokAction(ritId: string) {
  return runAction(async () => {
    await requirePmpersada();
    return muatValidasiEsBalok(KODE, ritId);
  });
}

export async function usulanUrutanEsBalokAction(ritId: string, kunciIds: string[]) {
  return runAction(async () => {
    await requirePmpersada();
    return usulanUrutanEsBalok(KODE, ritId, kunciIds);
  });
}

export async function muatPenjualanEsBalokAction(ritId: string, jalur: { lat: number; lng: number }[]) {
  return runAction(async () => {
    await requirePmpersada();
    return muatPenjualanEsBalok(KODE, ritId, jalur);
  });
}

export async function muatPesananBelumTerjadwalEsBalokAction(ritId: string) {
  return runAction(async () => {
    await requirePmpersada();
    return muatPesananBelumTerjadwalEsBalok(KODE, ritId);
  });
}

export async function ubahKruRitEsBalokAction(
  ritId: string,
  versi: string,
  data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null }
) {
  return runAction(async () => ubahKruRitEsBalok(KODE, ritId, versi, data, await olehSesi()));
}

export async function keluarkanPesananEsBalokAction(ritId: string, versi: string, pemesananId: string) {
  return runAction(async () => keluarkanPesananEsBalok(KODE, ritId, versi, pemesananId, await olehSesi()));
}

export async function pindahPesananEsBalokAction(ritAsal: string, versiAsal: string, ritTujuan: string, pemesananId: string) {
  return runAction(async () => pindahPesananEsBalok(KODE, ritAsal, versiAsal, ritTujuan, pemesananId, await olehSesi()));
}

export async function tambahPesananEsBalokAction(ritId: string, versi: string, pemesananId: string) {
  return runAction(async () => tambahPesananEsBalok(KODE, ritId, versi, pemesananId, await olehSesi()));
}

export async function samakanQtyPesananEsBalokAction(
  pemesananId: string,
  versi: string,
  alasan: { kategori: string; teks: string | null }
) {
  return runAction(async () => samakanQtyPesananEsBalok(KODE, pemesananId, versi, alasan, await olehSesi()));
}

export async function simpanUrutanEsBalokAction(ritId: string, urutan: UrutanSimpan[]) {
  return runAction(async () => simpanUrutanEsBalok(KODE, ritId, urutan, await olehSesi()));
}

export async function simpanCatatanRitEsBalokAction(ritId: string, teks: string) {
  return runAction(async () => simpanCatatanRitEsBalok(KODE, ritId, teks, await olehSesi()));
}

export async function tandaiSelesaiMuatEsBalokAction(ritId: string) {
  return runAction(async () => tandaiSelesaiMuatEsBalok(KODE, ritId, await olehSesi()));
}

export async function batalSelesaiMuatEsBalokAction(ritId: string) {
  return runAction(async () => batalSelesaiMuatEsBalok(KODE, ritId, await olehSesi()));
}

export async function simpanAmbangEsBalokAction(ambang: unknown) {
  return runAction(async () => simpanAmbangEsBalok(KODE, ambang, await olehSesi()));
}
