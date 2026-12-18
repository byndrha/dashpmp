"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { kunciWilayah, namaDariNilai, nilaiStandar, type DataWilayahStandar } from "@/lib/wilayah-standar";

interface ItemValue {
  value: string;
  label: string;
}

const NILAI_LAMA = "__lama__";

// Sekali per tab browser — dipakai bersama semua baris alamat & form.
let janjiData: Promise<DataWilayahStandar> | null = null;
function muatData(): Promise<DataWilayahStandar> {
  janjiData ??= fetch("/api/wilayah/jawa")
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<DataWilayahStandar>;
    })
    .catch((e) => {
      janjiData = null; // coba lagi pada pemasangan berikutnya
      throw e;
    });
  return janjiData;
}

/** Daftar Kab/Kota + Kecamatan baku (null = sedang dimuat/gagal). */
export function useWilayahStandar(): DataWilayahStandar | null {
  const [data, setData] = useState<DataWilayahStandar | null>(null);
  useEffect(() => {
    let batal = false;
    muatData()
      .then((d) => {
        if (!batal) setData(d);
      })
      .catch(() => {});
    return () => {
      batal = true;
    };
  }, []);
  return data;
}

/**
 * Kab/Kota baku untuk isian Wilayah Es Balok: "std:<Nama>" langsung, atau
 * WilayahID ERP yang namanya sudah baku ("TUBAN" → Tuban). null = isian
 * kosong, atau Wilayah ERP lama yang tidak baku (POPOH, JOGJA, MAOSPATI…).
 */
export function wilayahBakuDari(
  nilai: string | null | undefined,
  namaErp: (id: string) => string | null,
  data: DataWilayahStandar | null
): { kode: string; nama: string } | null {
  if (!nilai || !data) return null;
  const nama = namaDariNilai(nilai) ?? namaErp(nilai);
  if (!nama) return null;
  const k = kunciWilayah(nama);
  return data.kab.find((x) => kunciWilayah(x.nama) === k) ?? null;
}

/** True bila isian berisi Wilayah ERP lama yang tidak baku (perlu dibakukan). */
export function wilayahPerluDibakukan(
  nilai: string | null | undefined,
  namaErp: (id: string) => string | null,
  data: DataWilayahStandar | null
): boolean {
  return !!nilai && !!data && wilayahBakuDari(nilai, namaErp, data) == null;
}

// Slot Wilayah + Kecamatan Mitra Es Balok — daftar baku Kemendagri (sama
// dengan Es Kristal), bukan daftar PMP_Wilayah ERP. Isian lama yang tidak
// baku tetap tampil "(Wilayah ERP lama)" dan tersimpan apa adanya sampai
// diganti. Merender dua sel grid.
export function WilayahStandarField({
  wilayah,
  kecamatan,
  namaErp,
  onChange,
  disabled,
}: {
  wilayah: string;
  kecamatan: string;
  namaErp: (id: string) => string | null;
  onChange: (wilayah: string, kecamatan: string) => void;
  disabled?: boolean;
}) {
  const data = useWilayahStandar();
  const baku = wilayahBakuDari(wilayah, namaErp, data);
  const lama = !!wilayah && !baku;
  const labelLama = lama ? `${namaDariNilai(wilayah) ?? namaErp(wilayah) ?? `Wilayah ${wilayah}`} (Wilayah ERP lama)` : null;

  const itemKab = useMemo<ItemValue[]>(() => {
    const daftar = (data?.kab ?? []).map((k) => ({ value: k.kode, label: k.nama }));
    return labelLama ? [{ value: NILAI_LAMA, label: labelLama }, ...daftar] : daftar;
  }, [data, labelLama]);
  const kabTerpilih = baku ? (itemKab.find((i) => i.value === baku.kode) ?? null) : lama ? itemKab[0] : null;

  const itemKec = useMemo<ItemValue[]>(() => {
    const daftar = baku ? (data?.kec[baku.kode] ?? []) : [];
    const items = daftar.map((n) => ({ value: n, label: n }));
    // Kecamatan tersimpan yang tidak ada di daftar tetap tampil.
    if (kecamatan && !daftar.some((n) => n.toLowerCase() === kecamatan.toLowerCase())) {
      items.unshift({ value: kecamatan, label: kecamatan });
    }
    return items;
  }, [data, baku, kecamatan]);
  const kecTerpilih = kecamatan ? (itemKec.find((i) => i.value.toLowerCase() === kecamatan.toLowerCase()) ?? null) : null;

  return (
    <>
      <Combobox
        items={itemKab}
        value={kabTerpilih}
        disabled={disabled}
        onValueChange={(item: ItemValue | null) => {
          if (!item) {
            onChange("", "");
            return;
          }
          if (item.value === NILAI_LAMA) return;
          if (baku?.kode === item.value) return;
          onChange(nilaiStandar(item.label), "");
        }}
      >
        <ComboboxInput placeholder={data ? "Cari kabupaten/kota..." : "Memuat..."} disabled={disabled || !data} />
        <ComboboxContent>
          <ComboboxEmpty>Tidak ditemukan.</ComboboxEmpty>
          <ComboboxList>
            {(item: ItemValue) => (
              <ComboboxItem key={item.value} value={item}>
                {item.label}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <Combobox
        items={itemKec}
        value={kecTerpilih}
        disabled={disabled || !baku}
        onValueChange={(item: ItemValue | null) => onChange(wilayah, item?.label ?? "")}
      >
        <ComboboxInput
          placeholder={!baku ? (kecamatan ? kecamatan : "Pilih Kab/Kota baku dahulu") : "Cari kecamatan..."}
          disabled={disabled || !baku}
        />
        <ComboboxContent>
          <ComboboxEmpty>Tidak ditemukan.</ComboboxEmpty>
          <ComboboxList>
            {(item: ItemValue) => (
              <ComboboxItem key={item.value} value={item}>
                {item.label}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </>
  );
}
