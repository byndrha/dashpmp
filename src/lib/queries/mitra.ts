import { getPool, sql } from "@/lib/db";
import { PARTNER_TYPE_CASE } from "@/lib/queries/aging";
import {
  getMarketingWilayahAssignments,
  resolveResponsibleMarketing,
  resolveMitraOverrides,
} from "@/lib/queries/marketing-wilayah";
import type { PartnerType } from "@/types/dashboard";
import type { AlamatFields } from "@/lib/mitra-lokasi";
import { muatAlamatDanLokasiMitra, type LokasiPengirimanRow } from "@/lib/queries/mitra-lokasi-pengiriman";

// Executor MSSQL: pool biasa, atau transaksi milik pemanggil (form mitra
// menulis kolom ERP + pin + lokasi tambahan dalam satu transaksi, spec §8).
export type Exec = sql.ConnectionPool | sql.Transaction;

export interface MitraRow {
  BusinessPartnerID: string;
  Name: string;
  Kontak: string | null;
  Alamat: string | null;
  Wilayah: string | null;
  Kecamatan: string | null;
  PartnerType: PartnerType;
  Gender: string | null;
  PriceLevel: number | null;
  TermOfPaymentID: string | null;
  TermOfPaymentName: string | null;
  TermOfPaymentDays: number | null;
  Capacity: number | null;
  // GPS location saved via the "Lokasi Mitra" map field — separate from
  // Alamat above (ERP's own free-text address field) since these are two
  // independent data sources (DashboardMitraLocation, added specifically
  // for map-based distance routing).
  Latitude: number | null;
  Longitude: number | null;
  GeoAlamat: string | null;
  // Free-text list of competitors already serving this mitra, entered by
  // marketing/admin — stored in DashboardMitraCompetitor (companion table,
  // same pattern as DashboardMitraLocation) since BusinessPartner has no
  // matching free-text column and it's not an ERP-owned concept.
  Kompetitor: string | null;
  // When this mitra joined — populated for ERP-imported mitra, and now also
  // set on creation by createMitra() below, so "Mitra Terbaru" sorting
  // (mitra-do-panel.tsx) works for dashboard-created mitra too.
  JoinDate: string | null;
  // Resolved from DashboardMarketingWilayah via this Mitra's own
  // Wilayah/Kecamatan — see resolveResponsibleMarketing() in
  // marketing-wilayah.ts. Null when no Marketing covers this area yet.
  MarketingNama: string | null;
  // Repurposes the ERP's own BusinessPartner.IsSuspended column — verified
  // 100% false/unset across all 691 live non-deleted rows before reusing it,
  // same "confirm genuinely unused before repurposing" discipline as
  // JADWAL_BONUS_QTY_EXPR's Custom1 reuse. Deactivating a mitra hides it
  // from operational pickers (getMitraOptions, used by Buat Pemesanan and
  // Cakupan Wilayah) without touching its history — different from Hapus
  // (IsDeleted), which removes it from the Mitra module entirely.
  IsSuspended: boolean;
  // Mitra Cadangan (DashboardMitraCadangan): mitra semu tempat menumpang stok
  // es gratis cadangan (mis. "Complimentary") — bukan tujuan antar, tanpa
  // titik lokasi, dikecualikan dari rute & Aplikasi Driver.
  IsCadangan: boolean;
  // Kotak "lokasi pengiriman berbeda dari alamat mitra" dicentang = ada baris
  // DashboardMitraAlamat. Kolom Alamat/Wilayah/Kecamatan/Kontak di atas tetap
  // = lokasi pengiriman UTAMA (invarian spec §5).
  LokasiBerbeda: boolean;
  AlamatMitra: AlamatFields | null;
  // Lokasi ke-2 dst. yang aktif, urut Urutan.
  LokasiTambahan: LokasiPengirimanRow[];
}

type MitraDbRow = Omit<MitraRow, "MarketingNama" | "LokasiBerbeda" | "AlamatMitra" | "LokasiTambahan">;

export async function getMitraList(): Promise<MitraRow[]> {
  const pool = await getPool();
  const [result, marketingAssignments, lokasiMitra] = await Promise.all([
    pool.request().query(`
      SELECT
          bp.BusinessPartnerID,
          bp.Name,
          bp.MobileNo AS Kontak,
          bp.Address AS Alamat,
          bp.NPWPName AS Wilayah,
          bp.NPWPAddress AS Kecamatan,
          ${PARTNER_TYPE_CASE} AS PartnerType,
          bp.Gender,
          bp.PriceLevel,
          bp.TermOfPaymentID,
          top_.TermOfPayment AS TermOfPaymentName,
          top_.Value AS TermOfPaymentDays,
          bp.Capacity,
          ml.Latitude,
          ml.Longitude,
          ml.Alamat AS GeoAlamat,
          mc.Kompetitor,
          bp.JoinDate,
          ISNULL(bp.IsSuspended, 0) AS IsSuspended,
          CAST(CASE WHEN EXISTS (SELECT 1 FROM DashboardMitraCadangan mcad WHERE mcad.BusinessPartnerID = bp.BusinessPartnerID) THEN 1 ELSE 0 END AS BIT) AS IsCadangan
      FROM BusinessPartner bp
      LEFT JOIN TermOfPayment top_ ON top_.TermOfPaymentID = bp.TermOfPaymentID
      LEFT JOIN DashboardMitraLocation ml ON ml.BusinessPartnerID = bp.BusinessPartnerID
      LEFT JOIN DashboardMitraCompetitor mc ON mc.BusinessPartnerID = bp.BusinessPartnerID
      WHERE ISNULL(bp.IsDeleted, 0) = 0
      ORDER BY bp.Name
    `),
    getMarketingWilayahAssignments(),
    muatAlamatDanLokasiMitra(pool),
  ]);

  const mitraOverrides = await resolveMitraOverrides(marketingAssignments);
  return (result.recordset as MitraDbRow[]).map((r) => ({
    ...r,
    LokasiBerbeda: lokasiMitra.alamat.has(r.BusinessPartnerID),
    AlamatMitra: lokasiMitra.alamat.get(r.BusinessPartnerID) ?? null,
    LokasiTambahan: lokasiMitra.lokasi.get(r.BusinessPartnerID) ?? [],
    MarketingNama: resolveResponsibleMarketing(r.BusinessPartnerID, r.Wilayah, r.Kecamatan, marketingAssignments, mitraOverrides),
  }));
}

// Single-row counterpart to getMitraList() — fetched lazily (on demand, e.g.
// when a mitra name is clicked elsewhere in the app) rather than bundled
// into every page that might want to show mitra detail, since most of those
// call sites only need a handful of fields most of the time.
export async function getMitraDetail(businessPartnerId: string): Promise<MitraRow | null> {
  const pool = await getPool();
  const [result, marketingAssignments, lokasiMitra] = await Promise.all([
    pool
      .request()
      .input("businessPartnerId", sql.VarChar(16), businessPartnerId)
      .query(`
        SELECT
            bp.BusinessPartnerID,
            bp.Name,
            bp.MobileNo AS Kontak,
            bp.Address AS Alamat,
            bp.NPWPName AS Wilayah,
            bp.NPWPAddress AS Kecamatan,
            ${PARTNER_TYPE_CASE} AS PartnerType,
            bp.Gender,
            bp.PriceLevel,
            bp.TermOfPaymentID,
            top_.TermOfPayment AS TermOfPaymentName,
            top_.Value AS TermOfPaymentDays,
            bp.Capacity,
            ml.Latitude,
            ml.Longitude,
            ml.Alamat AS GeoAlamat,
            mc.Kompetitor,
            bp.JoinDate,
            ISNULL(bp.IsSuspended, 0) AS IsSuspended,
            CAST(CASE WHEN EXISTS (SELECT 1 FROM DashboardMitraCadangan mcad WHERE mcad.BusinessPartnerID = bp.BusinessPartnerID) THEN 1 ELSE 0 END AS BIT) AS IsCadangan
        FROM BusinessPartner bp
        LEFT JOIN TermOfPayment top_ ON top_.TermOfPaymentID = bp.TermOfPaymentID
        LEFT JOIN DashboardMitraLocation ml ON ml.BusinessPartnerID = bp.BusinessPartnerID
        LEFT JOIN DashboardMitraCompetitor mc ON mc.BusinessPartnerID = bp.BusinessPartnerID
        WHERE ISNULL(bp.IsDeleted, 0) = 0 AND bp.BusinessPartnerID = @businessPartnerId
      `),
    getMarketingWilayahAssignments(),
    muatAlamatDanLokasiMitra(pool, businessPartnerId),
  ]);

  const row = (result.recordset as MitraDbRow[])[0];
  if (!row) return null;

  const mitraOverrides = await resolveMitraOverrides(marketingAssignments);
  return {
    ...row,
    LokasiBerbeda: lokasiMitra.alamat.has(row.BusinessPartnerID),
    AlamatMitra: lokasiMitra.alamat.get(row.BusinessPartnerID) ?? null,
    LokasiTambahan: lokasiMitra.lokasi.get(row.BusinessPartnerID) ?? [],
    MarketingNama: resolveResponsibleMarketing(row.BusinessPartnerID, row.Wilayah, row.Kecamatan, marketingAssignments, mitraOverrides),
  };
}

export interface TermOfPaymentOption {
  TermOfPaymentID: string;
  TermOfPaymentName: string;
}

export async function getTermOfPaymentOptions(): Promise<TermOfPaymentOption[]> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT TermOfPaymentID, TermOfPayment AS TermOfPaymentName
    FROM TermOfPayment
    WHERE ISNULL(IsDeleted, 0) = 0
    ORDER BY Value
  `);
  return result.recordset;
}

export interface PriceLevelOption {
  Level: number;
  Price: number;
}

// BusinessPartner.PriceLevel selects which Item.UnitPriceN column applies to
// that mitra. There's no dedicated price-level lookup table, so this reads
// the nominal off a specific product Item — "Es Tube Jual" by default, but
// callers creating a 5KG-variant order (Pemesanan module) pass
// "Es Tube Jual 5 KG" instead, since that's a wholly separate Item row with
// its own UnitPriceN values.
//
// ERP bawaan hanya punya UnitPrice1-8; UnitPrice9 (Rp 12.000) ditambahkan
// manual di MKEsindo 2026-12-08 dan TIDAK dibaca ERP desktop. Karena itu
// kolom dibaca lewat SELECT * + pola nama, bukan daftar tetap, supaya
// tenant yang belum punya UnitPrice9 tetap jalan dan level tambahan
// berikutnya cukup ditambah di database.
export async function getPriceLevelOptions(itemName: string = "Es Tube Jual"): Promise<PriceLevelOption[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("itemName", sql.VarChar(150), itemName).query(`
      SELECT TOP 1 *
      FROM Item
      WHERE Name = @itemName AND ISNULL(IsDeleted, 0) = 0
    `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return [];

  const levels: PriceLevelOption[] = [];
  for (const [kolom, nilai] of Object.entries(row)) {
    const cocok = /^UnitPrice(\d+)$/.exec(kolom);
    if (!cocok) continue;
    const price = nilai == null ? null : Number(nilai);
    if (price != null && price > 0) levels.push({ Level: Number(cocok[1]), Price: price });
  }
  return levels.sort((a, b) => a.Level - b.Level);
}

export interface MitraInput {
  name: string;
  mobileNo: string | null;
  address: string | null;
  wilayah: string | null;
  kecamatan: string | null;
  gender: string | null;
  priceLevel: number | null;
  termOfPaymentId: string | null;
  capacity: number | null;
}

// Reference IDs (AP/AR clearing accounts, sales/purchase discount & tax
// defaults, sales/purchase deposit accounts) that the desktop ERP app
// requires on every BusinessPartner to use it in a transaction — a mitra
// created without them looks fine in the dashboard but silently can't be
// used for a sale/purchase in the desktop app (verified: constant across
// ~630 live customer records created via the desktop app's own "new
// customer" flow, which doesn't offer a per-mitra choice for these either).
const DEFAULT_GROUP_BUSINESS_PARTNER = "1";
const DEFAULT_ACCOUNT_PAYABLE_ID = "0137";
const DEFAULT_ACCOUNT_RECEIVABLE_ID = "019";
const DEFAULT_SALES_DISC_ID = "0183";
const DEFAULT_PURCHASE_DISC_ID = "0114";
const DEFAULT_TAX_IN_ID = "0122";
const DEFAULT_TAX_OUT_ID = "0147";
const DEFAULT_PURCHASE_DEPOSIT_ID = "0115";
const DEFAULT_SALES_DEPOSIT_ID = "0185";
const CUSTOMER_CODE_PREFIX = "CUST";

// BusinessPartnerID is the ERP's own numeric sequence (zero-padded 5 digits,
// e.g. "01719"), shared with the desktop app — must continue from the live
// max, not a dashboard-local counter, or the desktop app's own next insert
// could collide with it.
async function nextBusinessPartnerId(pool: Exec): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(BusinessPartnerID AS INT)) AS MaxID FROM BusinessPartner`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(5, "0");
}

// Code ("CUST" + 5-digit sequence) is a separate sequence from
// BusinessPartnerID — verified against live data that the two drift apart
// (e.g. BusinessPartnerID "01718" pairs with Code "CUST00708" while a
// differently-formatted "0211" row already holds "CUST00719") — so each
// must be computed from its own max, not derived from the other.
async function nextCustomerCode(pool: Exec): Promise<string> {
  const result = await pool.request().query(`
    SELECT MAX(TRY_CAST(SUBSTRING(Code, 5, 10) AS INT)) AS MaxNum
    FROM BusinessPartner
    WHERE Code LIKE '${CUSTOMER_CODE_PREFIX}[0-9][0-9][0-9][0-9][0-9]'
  `);
  const maxNum = (result.recordset[0]?.MaxNum as number | null) ?? 0;
  return `${CUSTOMER_CODE_PREFIX}${String(maxNum + 1).padStart(5, "0")}`;
}

// `exec` opsional: tanpa argumen = pool biasa (pemanggil lama tetap jalan);
// dengan transaksi = ikut transaksi pemanggil.
export async function createMitra(input: MitraInput, exec?: Exec): Promise<string> {
  const pool = exec ?? (await getPool());
  const id = await nextBusinessPartnerId(pool);
  const code = await nextCustomerCode(pool);
  await pool
    .request()
    .input("id", sql.VarChar(16), id)
    .input("code", sql.VarChar(128), code)
    .input("name", sql.VarChar(128), input.name)
    .input("mobileNo", sql.VarChar(128), input.mobileNo)
    .input("address", sql.VarChar(1024), input.address)
    .input("wilayah", sql.VarChar(128), input.wilayah)
    .input("kecamatan", sql.VarChar(128), input.kecamatan)
    .input("gender", sql.VarChar(50), input.gender)
    .input("priceLevel", sql.Int, input.priceLevel)
    .input("termOfPaymentId", sql.VarChar(16), input.termOfPaymentId)
    .input("capacity", sql.Decimal(23, 4), input.capacity)
    .input("groupBP", sql.VarChar(128), DEFAULT_GROUP_BUSINESS_PARTNER)
    .input("apId", sql.VarChar(16), DEFAULT_ACCOUNT_PAYABLE_ID)
    .input("arId", sql.VarChar(16), DEFAULT_ACCOUNT_RECEIVABLE_ID)
    .input("salesDiscId", sql.VarChar(16), DEFAULT_SALES_DISC_ID)
    .input("purchaseDiscId", sql.VarChar(16), DEFAULT_PURCHASE_DISC_ID)
    .input("taxInId", sql.VarChar(16), DEFAULT_TAX_IN_ID)
    .input("taxOutId", sql.VarChar(16), DEFAULT_TAX_OUT_ID)
    .input("purchaseDepositId", sql.VarChar(16), DEFAULT_PURCHASE_DEPOSIT_ID)
    .input("salesDepositId", sql.VarChar(16), DEFAULT_SALES_DEPOSIT_ID).query(`
      INSERT INTO BusinessPartner
        (BusinessPartnerID, Code, Name, MobileNo, Address, NPWPName, NPWPAddress, Gender, PriceLevel,
         TermOfPaymentID, Capacity, IsLoan, IsSuspended, IsTax, GroupBusinessPartner,
         AccountPayableID, AccountReceivableID, SalesDiscID, PurchaseDiscID, TaxInID, TaxOutID,
         [Limit], PurchaseDepositID, SalesDepositID, IsDeleted, JoinDate, ModifiedDate)
      VALUES
        (@id, @code, @name, @mobileNo, @address, @wilayah, @kecamatan, @gender, @priceLevel,
         @termOfPaymentId, @capacity, 0, 0, 0, @groupBP,
         @apId, @arId, @salesDiscId, @purchaseDiscId, @taxInId, @taxOutId,
         0, @purchaseDepositId, @salesDepositId, 0, GETDATE(), GETDATE())
    `);
  return id;
}

export async function updateMitra(id: string, input: MitraInput, exec?: Exec): Promise<void> {
  const pool = exec ?? (await getPool());
  await pool
    .request()
    .input("id", sql.VarChar(16), id)
    .input("name", sql.VarChar(128), input.name)
    .input("mobileNo", sql.VarChar(128), input.mobileNo)
    .input("address", sql.VarChar(1024), input.address)
    .input("wilayah", sql.VarChar(128), input.wilayah)
    .input("kecamatan", sql.VarChar(128), input.kecamatan)
    .input("gender", sql.VarChar(50), input.gender)
    .input("priceLevel", sql.Int, input.priceLevel)
    .input("termOfPaymentId", sql.VarChar(16), input.termOfPaymentId)
    .input("capacity", sql.Decimal(23, 4), input.capacity)
    .input("groupBP", sql.VarChar(128), DEFAULT_GROUP_BUSINESS_PARTNER)
    .input("apId", sql.VarChar(16), DEFAULT_ACCOUNT_PAYABLE_ID)
    .input("arId", sql.VarChar(16), DEFAULT_ACCOUNT_RECEIVABLE_ID)
    .input("salesDiscId", sql.VarChar(16), DEFAULT_SALES_DISC_ID)
    .input("purchaseDiscId", sql.VarChar(16), DEFAULT_PURCHASE_DISC_ID)
    .input("taxInId", sql.VarChar(16), DEFAULT_TAX_IN_ID)
    .input("taxOutId", sql.VarChar(16), DEFAULT_TAX_OUT_ID)
    .input("purchaseDepositId", sql.VarChar(16), DEFAULT_PURCHASE_DEPOSIT_ID)
    .input("salesDepositId", sql.VarChar(16), DEFAULT_SALES_DEPOSIT_ID).query(`
      UPDATE BusinessPartner SET
        Name = @name,
        MobileNo = @mobileNo,
        Address = @address,
        NPWPName = @wilayah,
        NPWPAddress = @kecamatan,
        Gender = @gender,
        PriceLevel = @priceLevel,
        TermOfPaymentID = @termOfPaymentId,
        Capacity = @capacity,
        IsLoan = ISNULL(IsLoan, 0),
        IsSuspended = ISNULL(IsSuspended, 0),
        IsTax = ISNULL(IsTax, 0),
        GroupBusinessPartner = ISNULL(NULLIF(LTRIM(RTRIM(GroupBusinessPartner)), ''), @groupBP),
        AccountPayableID = ISNULL(AccountPayableID, @apId),
        AccountReceivableID = ISNULL(AccountReceivableID, @arId),
        SalesDiscID = ISNULL(SalesDiscID, @salesDiscId),
        PurchaseDiscID = ISNULL(PurchaseDiscID, @purchaseDiscId),
        TaxInID = ISNULL(TaxInID, @taxInId),
        TaxOutID = ISNULL(TaxOutID, @taxOutId),
        [Limit] = ISNULL([Limit], 0),
        PurchaseDepositID = ISNULL(PurchaseDepositID, @purchaseDepositId),
        SalesDepositID = ISNULL(SalesDepositID, @salesDepositId),
        ModifiedDate = GETDATE()
      WHERE BusinessPartnerID = @id
    `);
}

// Targeted single-field update for the quick "ubah target" button on the
// Transaksi DO per Mitra panel — deliberately not routed through
// updateMitra()/MitraInput, which requires the full mitra form's field set
// and would need an extra fetch to backfill everything else just to touch
// this one column.
export async function updateMitraCapacity(businessPartnerId: string, capacity: number | null): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.VarChar(16), businessPartnerId)
    .input("capacity", sql.Decimal(23, 4), capacity)
    .query(`UPDATE BusinessPartner SET Capacity = @capacity, ModifiedDate = GETDATE() WHERE BusinessPartnerID = @id`);
}

export async function deleteMitra(id: string): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.VarChar(16), id)
    .query(`UPDATE BusinessPartner SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE BusinessPartnerID = @id`);
}

// Reversible, unlike deleteMitra — sets/clears BusinessPartner.IsSuspended.
// The mitra stays fully intact and visible in the Mitra module (with a
// "Nonaktif" badge), it just drops out of getMitraOptions() so it can't be
// picked for a new Pemesanan or Cakupan Wilayah assignment going forward.
export async function setMitraSuspended(id: string, suspended: boolean): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.VarChar(16), id)
    .input("suspended", sql.Bit, suspended)
    .query(`UPDATE BusinessPartner SET IsSuspended = @suspended, ModifiedDate = GETDATE() WHERE BusinessPartnerID = @id`);
}
