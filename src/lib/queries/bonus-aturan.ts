// Baca/tulis DashboardBonusAturan (dibuat oleh
// scripts/create-bonus-aturan-table.ts, per tenant).
import sql from "mssql";
import { getPool } from "@/lib/db";
import { parseTierJSON, type AturanBonus, type KategoriBonus, type SkemaBonus, type TierBerjenjang } from "@/lib/bonus-otomatis";

// Bentuknya sama dengan AturanBonus: tpiters dipakai BERJENJANG,
// minKelipatan/bonusPerKel dipakai REGULER.
export type UpsertBonusAturanInput = AturanBonus;

interface BarisAturan {
  Kunci: string;
  Kategori: KategoriBonus;
  Skema: SkemaBonus;
  MinKelipatan: number | null;
  BonusPerKel: number | null;
  TierJSON: string | null;
  Label: string | null;
}

const KOLOM = "Kunci, Kategori, Skema, MinKelipatan, BonusPerKel, TierJSON, Label";

function keAturan(r: BarisAturan): AturanBonus {
  const tiers: TierBerjenjang[] | null = r.Skema === "BERJENJANG" ? parseTierJSON(r.TierJSON) : null;
  return {
    kunci: r.Kunci,
    kategori: r.Kategori,
    skema: r.Skema,
    minKelipatan: r.MinKelipatan,
    bonusPerKel: r.BonusPerKel,
    tpiters: tiers,
    label: r.Label,
  };
}

async function cariAturan(kunci: string, kategori: KategoriBonus | null): Promise<AturanBonus | null> {
  const pool = await getPool();
  const { recordset } = await pool
    .request()
    .input("kunci", sql.VarChar(64), kunci)
    .input("kategori", sql.VarChar(16), kategori)
    .query<BarisAturan>(`
      SELECT ${KOLOM} FROM DashboardBonusAturan
      WHERE Kunci = @kunci AND (@kategori IS NULL OR Kategori = @kategori)
    `);
  return recordset[0] ? keAturan(recordset[0]) : null;
}

export function getAturanBonusByBpId(bpId: string): Promise<AturanBonus | null> {
  return cariAturan(bpId, "AGEN");
}

export function getAturanBonusByKunci(kunci: string): Promise<AturanBonus | null> {
  return cariAturan(kunci, null);
}

export async function getAllAturanBonus(): Promise<AturanBonus[]> {
  const pool = await getPool();
  const { recordset } = await pool
    .request()
    .query<BarisAturan>(`SELECT ${KOLOM} FROM DashboardBonusAturan ORDER BY Kategori, Label, Kunci`);
  return recordset.map(keAturan);
}

export async function upsertAturanBonus(input: UpsertBonusAturanInput): Promise<void> {
  const berjenjang = input.skema === "BERJENJANG";
  const pool = await getPool();
  await pool
    .request()
    .input("kunci", sql.VarChar(64), input.kunci)
    .input("kategori", sql.VarChar(16), input.kategori)
    .input("skema", sql.VarChar(16), input.skema)
    .input("minKelipatan", sql.Int, berjenjang ? null : input.minKelipatan)
    .input("bonusPerKel", sql.Int, berjenjang ? null : input.bonusPerKel)
    .input("tierJson", sql.NVarChar(sql.MAX), berjenjang && input.tpiters ? JSON.stringify(input.tpiters) : null)
    .input("label", sql.NVarChar(128), input.label)
    .query(`
      MERGE DashboardBonusAturan WITH (HOLDLOCK) AS target
      USING (SELECT @kunci AS Kunci) AS source ON target.Kunci = source.Kunci
      WHEN MATCHED THEN UPDATE SET
        Kategori = @kategori, Skema = @skema, MinKelipatan = @minKelipatan,
        BonusPerKel = @bonusPerKel, TierJSON = @tierJson, Label = @label
      WHEN NOT MATCHED THEN
        INSERT (${KOLOM})
        VALUES (@kunci, @kategori, @skema, @minKelipatan, @bonusPerKel, @tierJson, @label);
    `);
}

export async function deleteAturanBonus(kunci: string): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("kunci", sql.VarChar(64), kunci)
    .query("DELETE FROM DashboardBonusAturan WHERE Kunci = @kunci");
}
