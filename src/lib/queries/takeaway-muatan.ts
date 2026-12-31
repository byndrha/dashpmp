import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";
import { getNaiveWibTransDate } from "@/lib/business-date";
import type { KantongVariant } from "@/lib/queries/sales-order";
import { allocateTakeAwayStock } from "@/lib/queries/takeaway-alokasi";
import { postDeliveryOrderRealtime, postSalesInvoiceRealtime } from "@/lib/queries/gl-posting-backfill";

// Semua kolom waktu di bawah (dibuat/mulai/selesai) dinormalkan ke instant
// UTC yang benar di SQL (UTC_DARI) — kolom aslinya diisi GETDATE() server
// DB yang zona waktunya tidak dijamin — supaya browser bisa menghitung
// shift (WIB) & lama menunggu dengan benar.
export interface TakeAwayMuatanPendingRow {
  takeAwayMuatanId: number;
  salesOrderId: string;
  soVoucherNo: string | null;
  customerName: string;
  variant: KantongVariant;
  qtyDipesan: number;
  dibuatPada: Date;
  jamMulaiMuat: Date | null;
}

export interface TakeAwayMuatanSelesaiRow {
  takeAwayMuatanId: number;
  salesOrderId: string;
  soVoucherNo: string | null;
  customerName: string;
  variant: KantongVariant;
  qtyDipesan: number;
  qtyDimuat: number;
  dibuatPada: Date;
  jamSelesaiMuat: Date;
}

// Naive DATETIME dari GETDATE() server → instant UTC (mssql membaca naive
// sebagai UTC), apa pun zona waktu server DB.
const UTC_DARI = (kolom: string) => `DATEADD(MINUTE, DATEDIFF(MINUTE, GETDATE(), GETUTCDATE()), ${kolom})`;

// Called from createTakeAwayPemesanan (takeaway.ts) right after the
// SalesOrder itself is created — one Draft row per TakeAway order,
// JamMulaiMuat/JamSelesaiMuat/QtyDimuat all NULL until produksi-app acts
// on it. See docs/superpowers/specs/2026-08-31-takeaway-alur-muat-produksi-design.md.
export async function createTakeAwayMuatanDraft(
  salesOrderId: string,
  variant: KantongVariant,
  qtyDipesan: number
): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("soId", sql.VarChar(16), salesOrderId)
    .input("variant", sql.VarChar(8), variant)
    .input("qty", sql.Int, qtyDipesan)
    .query(`INSERT INTO DashboardTakeAwayMuatan (SalesOrderID, Variant, QtyDipesan) VALUES (@soId, @variant, @qty)`);
}

// Menunggu diproses ("Draft") + sedang dimuat (JamMulaiMuat sudah diisi,
// JamSelesaiMuat belum) digabung satu daftar — sama seperti
// getAllDraftJadwalForProduksi (produksi-muatan.ts) menampilkan Draft apa
// pun status JamMulaiMuat-nya. (Dulu oldest-first sebagai antrian walk-in,
// kini terbaru-dulu dan dibatasi 5 hari — lihat WHERE di bawah.)
// LEFT JOIN (bukan INNER) supaya baris tetap tampil walau BusinessPartner-nya
// pernah dihapus setelah order dibuat.
export async function getTakeAwayMuatanPending(): Promise<TakeAwayMuatanPendingRow[]> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT tam.TakeAwayMuatanID, tam.SalesOrderID, so.VoucherNo, ISNULL(bp.Name, 'Tidak diketahui') AS CustomerName,
           tam.Variant, tam.QtyDipesan, ${UTC_DARI("tam.CreatedDate")} AS DibuatPada,
           ${UTC_DARI("tam.JamMulaiMuat")} AS JamMulaiMuat
    FROM DashboardTakeAwayMuatan tam
    LEFT JOIN SalesOrder so ON so.SalesOrderID = tam.SalesOrderID
    LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
    WHERE tam.IsDeleted = 0 AND tam.JamSelesaiMuat IS NULL
      -- Hanya 5 hari terakhir, terbaru di atas (permintaan pengguna
      -- 2026-11-22, menggantikan urutan antrian terlama-dulu). Pesanan yang
      -- menunggu > 24 jam dilabeli "Tidak dilaksanakan" di produksi-app.
      AND tam.CreatedDate >= DATEADD(DAY, -5, GETDATE())
    ORDER BY tam.CreatedDate DESC
  `);
  return (
    result.recordset as {
      TakeAwayMuatanID: number;
      SalesOrderID: string;
      VoucherNo: string | null;
      CustomerName: string;
      Variant: KantongVariant;
      QtyDipesan: number;
      DibuatPada: Date;
      JamMulaiMuat: Date | null;
    }[]
  ).map((r) => ({
    takeAwayMuatanId: r.TakeAwayMuatanID,
    salesOrderId: r.SalesOrderID,
    soVoucherNo: r.VoucherNo,
    customerName: r.CustomerName,
    variant: r.Variant,
    qtyDipesan: r.QtyDipesan,
    dibuatPada: r.DibuatPada,
    jamMulaiMuat: r.JamMulaiMuat,
  }));
}

// Sudah Selesai Muat — 50 terbaru dalam 36 jam terakhir, sekadar agar operator melihat apa yang
// baru saja diselesaikan tanpa pindah tab (pola sama seperti
// fetchRecentSelesaiMuatJadwalForProduksi di produksi-muatan.ts).
export async function getTakeAwayMuatanSelesaiRecent(): Promise<TakeAwayMuatanSelesaiRow[]> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT TOP (50) tam.TakeAwayMuatanID, tam.SalesOrderID, so.VoucherNo, ISNULL(bp.Name, 'Tidak diketahui') AS CustomerName,
           tam.Variant, tam.QtyDipesan, tam.QtyDimuat, ${UTC_DARI("tam.CreatedDate")} AS DibuatPada,
           ${UTC_DARI("tam.JamSelesaiMuat")} AS JamSelesaiMuat
    FROM DashboardTakeAwayMuatan tam
    LEFT JOIN SalesOrder so ON so.SalesOrderID = tam.SalesOrderID
    LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
    WHERE tam.IsDeleted = 0 AND tam.JamSelesaiMuat IS NOT NULL
      -- Maksimal 36 jam terakhir (permintaan pengguna 2026-11-22). Dibanding
      -- GETDATE() server yang sama dengan yang menulis JamSelesaiMuat, jadi
      -- tidak terpengaruh zona waktu Node.
      AND tam.JamSelesaiMuat >= DATEADD(HOUR, -36, GETDATE())
    ORDER BY tam.JamSelesaiMuat DESC
  `);
  return (
    result.recordset as {
      TakeAwayMuatanID: number;
      SalesOrderID: string;
      VoucherNo: string | null;
      CustomerName: string;
      Variant: KantongVariant;
      QtyDipesan: number;
      QtyDimuat: number;
      DibuatPada: Date;
      JamSelesaiMuat: Date;
    }[]
  ).map((r) => ({
    takeAwayMuatanId: r.TakeAwayMuatanID,
    salesOrderId: r.SalesOrderID,
    soVoucherNo: r.VoucherNo,
    customerName: r.CustomerName,
    variant: r.Variant,
    qtyDipesan: r.QtyDipesan,
    qtyDimuat: r.QtyDimuat,
    dibuatPada: r.DibuatPada,
    jamSelesaiMuat: r.JamSelesaiMuat,
  }));
}

// Atomic claim — the guard is the WHERE clause itself (JamMulaiMuat IS
// NULL), not a separate SELECT-then-UPDATE, so two concurrent taps on the
// same card can't both succeed. Mirrors startMuat()'s own
// UPDATE ... WHERE Status = 'Draft' pattern in pengiriman-jadwal.ts.
export async function takeAwayMulaiMuat(takeAwayMuatanId: number): Promise<void> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("id", sql.Int, takeAwayMuatanId)
    .query(
      `UPDATE DashboardTakeAwayMuatan SET JamMulaiMuat = GETDATE() WHERE TakeAwayMuatanID = @id AND IsDeleted = 0 AND JamMulaiMuat IS NULL`
    );
  if (result.rowsAffected[0] === 0) {
    throw new AppError("Order TakeAway ini sudah tidak tersedia atau sudah dimulai.");
  }
}

// Guards deletePemesanan (pemesanan.ts) against cancelling a TakeAway order
// that Kepala Produksi has already started physically loading -- mirrors
// deletePemesanan's own DeliveryOrder-exists guard for the non-TakeAway
// case, closing the same kind of gap for TakeAway's own in-between state
// (Mulai Muat done, Selesai Muat not yet) that has no DeliveryOrder to
// check against. No-op-safe (returns false) for a non-TakeAway SO, same
// convention as softDeleteTakeAwayMuatanForSalesOrder below.
export async function isTakeAwayMuatanStarted(salesOrderId: string): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("soId", sql.VarChar(16), salesOrderId)
    .query(
      `SELECT COUNT(*) AS Cnt FROM DashboardTakeAwayMuatan WHERE SalesOrderID = @soId AND IsDeleted = 0 AND JamMulaiMuat IS NOT NULL AND JamSelesaiMuat IS NULL`
    );
  return (result.recordset[0] as { Cnt: number }).Cnt > 0;
}

// Dipanggil dari deletePemesanan (pemesanan.ts, Task 4) saat SO TakeAway
// dibatalkan sebelum Mulai Muat — mencegah baris ini terus muncul di daftar
// menunggu produksi-app padahal SO-nya sudah dihapus. Aman dipanggil untuk
// SO non-TakeAway juga: tidak ada baris yang cocok, tidak melakukan apa-apa.
export async function softDeleteTakeAwayMuatanForSalesOrder(salesOrderId: string): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("soId", sql.VarChar(16), salesOrderId)
    .query(`UPDATE DashboardTakeAwayMuatan SET IsDeleted = 1 WHERE SalesOrderID = @soId`);
}

// '0127' ("Ambil Sendiri") — same code PARTNER_TYPE_CASE (aging.ts) already
// treats as the TakeAway classification. Moved here from takeaway.ts along
// with the DO/SI-creation code below (docs/superpowers/specs/
// 2026-08-31-takeaway-alur-muat-produksi-design.md) — takeaway.ts still
// needs this value to pass to createSalesOrderManual, so it's exported.
export const TAKEAWAY_SALESMAN_ID = "0127";
const BRANCH_ID = "011";
const DEPARTMENT_ID = "0110";
const DOC_SUFFIX = "003/001";

// Semua helper next*Id/next*VoucherSeq di bawah WAJIB dipanggil dengan
// `transaction` milik takeAwaySelesaiMuat, BUKAN `pool`. Dengan `pool`
// (koneksi lain), SELECT MAX(...) atas tabel detail menunggu lock baris
// detail baris-sebelumnya yang belum commit di transaksi ini (RCSI OFF) --
// transaksi menunggu query pool, query pool menunggu transaksi, sampai
// requestTimeout 40 dtk. Hanya kena SO dengan >=2 baris (mis. Jual + Bonus);
// SO 1-baris lolos karena baris detail pertama belum ada saat ID dibaca.
async function nextDeliveryOrderId(db: sql.ConnectionPool | sql.Transaction): Promise<string> {
  const result = await db.request().query(`SELECT MAX(TRY_CAST(DeliveryOrderID AS INT)) AS MaxID FROM DeliveryOrder`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextDeliveryOrderDetailId(db: sql.ConnectionPool | sql.Transaction): Promise<string> {
  const result = await db.request().query(`SELECT MAX(TRY_CAST(DeliveryOrderDetailID AS INT)) AS MaxID FROM DeliveryOrderDetail`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextDOVoucherSeq(db: sql.ConnectionPool | sql.Transaction, yearMonth: string): Promise<string> {
  const result = await db
    .request()
    .input("pattern", sql.VarChar(64), `MKE/DO/%/${yearMonth}/${DOC_SUFFIX}`).query(`
      SELECT MAX(TRY_CAST(SUBSTRING(VoucherNo, 8, 6) AS INT)) AS MaxSeq FROM DeliveryOrder WHERE VoucherNo LIKE @pattern
    `);
  const maxSeq = (result.recordset[0]?.MaxSeq as number | null) ?? 0;
  return String(maxSeq + 1).padStart(6, "0");
}

async function nextSalesInvoiceId(db: sql.ConnectionPool | sql.Transaction): Promise<string> {
  const result = await db.request().query(`SELECT MAX(TRY_CAST(SalesInvoiceID AS INT)) AS MaxID FROM SalesInvoice`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextSalesInvoiceDetailId(db: sql.ConnectionPool | sql.Transaction): Promise<string> {
  const result = await db.request().query(`SELECT MAX(TRY_CAST(SalesInvoiceDetailID AS INT)) AS MaxID FROM SalesInvoiceDetail`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextSIVoucherSeq(db: sql.ConnectionPool | sql.Transaction, yearMonth: string): Promise<string> {
  const result = await db
    .request()
    .input("pattern", sql.VarChar(64), `MKE/SI/%/${yearMonth}/${DOC_SUFFIX}`).query(`
      SELECT MAX(TRY_CAST(SUBSTRING(VoucherNo, 8, 6) AS INT)) AS MaxSeq FROM SalesInvoice WHERE VoucherNo LIKE @pattern
    `);
  const maxSeq = (result.recordset[0]?.MaxSeq as number | null) ?? 0;
  return String(maxSeq + 1).padStart(6, "0");
}

export interface TakeAwaySelesaiMuatResult {
  deliveryOrderId: string;
  salesInvoiceId: string;
}

// The "Selesai Muat" step for TakeAway: creates the real
// DeliveryOrder+DeliveryOrderDetail+SalesInvoice+SalesInvoiceDetail
// documents (this SQL is unchanged from what used to run immediately in
// createTakeAwayPemesanan — only the timing moved, per
// docs/superpowers/specs/2026-08-31-takeaway-alur-muat-produksi-design.md),
// then records the result on the DashboardTakeAwayMuatan row. Caller
// (takeAwaySelesaiMuatAction) enqueues the print job afterward — this
// function only creates documents, matching how selesaiMuat() in
// pengiriman-jadwal.ts doesn't enqueue prints itself either.
export async function takeAwaySelesaiMuat(
  takeAwayMuatanId: number,
  dicatatOlehAkunId: number,
  alokasi: { batchId: number; qty10KG: number }[]
): Promise<TakeAwaySelesaiMuatResult> {
  const pool = await getPool();

  const muatanResult = await pool
    .request()
    .input("id", sql.Int, takeAwayMuatanId)
    .query(
      `SELECT SalesOrderID, Variant, QtyDipesan, JamMulaiMuat, JamSelesaiMuat FROM DashboardTakeAwayMuatan WHERE TakeAwayMuatanID = @id AND IsDeleted = 0`
    );
  const muatan = muatanResult.recordset[0] as
    | { SalesOrderID: string; Variant: KantongVariant; QtyDipesan: number; JamMulaiMuat: Date | null; JamSelesaiMuat: Date | null }
    | undefined;
  if (!muatan) throw new AppError("Order TakeAway ini tidak ditemukan.");
  if (!muatan.JamMulaiMuat) throw new AppError("Mulai Muat belum dilakukan untuk order ini.");
  if (muatan.JamSelesaiMuat) throw new AppError("Order TakeAway ini sudah selesai dimuat.");

  const totalAlokasi = alokasi.reduce((sum, a) => sum + a.qty10KG, 0);
  if (totalAlokasi !== muatan.QtyDipesan) {
    throw new AppError(`Total alokasi (${totalAlokasi}) tidak sama dengan qty pesanan (${muatan.QtyDipesan}).`);
  }

  const salesOrderId = muatan.SalesOrderID;

  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    for (const item of alokasi) {
      const claim = await new sql.Request(transaction)
        .input("batchId", sql.Int, item.batchId)
        .input("qty", sql.Int, item.qty10KG).query(`
          UPDATE DashboardProduksiBatch
          SET SisaQty10KG = SisaQty10KG - @qty, ModifiedDate = GETDATE()
          OUTPUT INSERTED.SisaQty10KG
          WHERE BatchID = @batchId AND SisaQty10KG >= @qty AND IsDeleted = 0
        `);
      if (claim.recordset.length === 0) {
        throw new AppError(`Stok di batch ${item.batchId} tidak cukup — mungkin sudah diambil transaksi lain.`);
      }
      await new sql.Request(transaction)
        .input("takeAwayMuatanId", sql.Int, takeAwayMuatanId)
        .input("batchId", sql.Int, item.batchId)
        .input("qty", sql.Int, item.qty10KG).query(`
          INSERT INTO DashboardTakeAwayAlokasi (TakeAwayMuatanID, SumberTipe, BatchID, Qty)
          VALUES (@takeAwayMuatanId, 'BATCH', @batchId, @qty)
        `);
    }

    const soResult = await new sql.Request(transaction)
      .input("soId", sql.VarChar(16), salesOrderId)
      .query(`SELECT BusinessPartnerID, DueDate, TermOfPaymentID FROM SalesOrder WHERE SalesOrderID = @soId`);
    const so = soResult.recordset[0] as { BusinessPartnerID: string; DueDate: Date; TermOfPaymentID: string } | undefined;
    if (!so) throw new AppError("Sales Order tidak ditemukan.");

    const sodResult = await new sql.Request(transaction)
      .input("soId", sql.VarChar(16), salesOrderId)
      .query(`SELECT SalesOrderDetailID, ItemID, Name, Qty, Unit, Price, Amount FROM SalesOrderDetail WHERE SalesOrderID = @soId`);
    const soDetails = sodResult.recordset as {
      SalesOrderDetailID: string;
      ItemID: string;
      Name: string;
      Qty: number;
      Unit: string;
      Price: number;
      Amount: number;
    }[];
    const totalAmount = soDetails.reduce((sum, d) => sum + d.Amount, 0);

    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

    const deliveryOrderId = await nextDeliveryOrderId(transaction);
    const doVoucherSeq = await nextDOVoucherSeq(transaction, yearMonth);
    const doVoucherNo = `MKE/DO/${doVoucherSeq}/${yearMonth}/${DOC_SUFFIX}`;
    const doTransDate = getNaiveWibTransDate();
    await new sql.Request(transaction)
      .input("id", sql.VarChar(16), deliveryOrderId)
      .input("voucherNo", sql.VarChar(128), doVoucherNo)
      .input("branchId", sql.VarChar(16), BRANCH_ID)
      .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
      .input("bpId", sql.VarChar(16), so.BusinessPartnerID)
      .input("soId", sql.VarChar(16), salesOrderId)
      .input("salesmanId", sql.VarChar(16), TAKEAWAY_SALESMAN_ID)
      .input("transDate", sql.DateTime, doTransDate)
      .input("dueDate", sql.DateTime, so.DueDate).query(`
        INSERT INTO DeliveryOrder
          (DeliveryOrderID, VoucherNo, TransDate, BranchID, DepartmentID, BusinessPartnerID, Notes, SalesOrderID,
           IsClosed, ExpeditionID, VehicleNo, AddressDelivery, IsDeleted, ModifiedDate, PIC, ShippingNo,
           BusinessPartnerLocationID, IsInvoiced, CurrencyID, Rate, StatusForm, SalesmanID, OverLimit,
           ReferenceNo, DueDate, ProjectID, AddressDeliveryID, IsDOReturn)
        VALUES
          (@id, @voucherNo, @transDate, @branchId, @departmentId, @bpId, '', @soId,
           0, '', '', '', 0, GETDATE(), '', NULL,
           NULL, 0, '', 1, 1, @salesmanId, 0,
           '', @dueDate, '', '', NULL)
      `);

    for (const sod of soDetails) {
      const detailId = await nextDeliveryOrderDetailId(transaction);
      await new sql.Request(transaction)
        .input("id", sql.VarChar(16), detailId)
        .input("doId", sql.VarChar(16), deliveryOrderId)
        .input("itemId", sql.VarChar(160), sod.ItemID)
        .input("name", sql.VarChar(160), sod.Name)
        .input("qty", sql.Decimal(23, 4), sod.Qty)
        .input("unit", sql.VarChar(8), sod.Unit)
        .input("price", sql.Decimal(23, 4), sod.Price)
        .input("amount", sql.Decimal(23, 4), sod.Amount)
        .input("soDetailId", sql.VarChar(16), sod.SalesOrderDetailID).query(`
          INSERT INTO DeliveryOrderDetail
            (DeliveryOrderDetailID, DeliveryOrderID, ItemID, Qty, Unit, UnitRatio, Ratio, Price, Disc, DiscValue,
             DiscRp, Amount, Delivered, Name, Outstanding, Description, Cashback, SalesOrderDetailID)
          VALUES
            (@id, @doId, @itemId, @qty, @unit, @qty, 1, @price, 0, NULL,
             0, @amount, @qty, @name, @qty, NULL, 0, @soDetailId)
        `);
    }

    await postDeliveryOrderRealtime(transaction, {
      voucherNo: doVoucherNo,
      documentId: deliveryOrderId,
      transDate: doTransDate,
      branchId: BRANCH_ID,
      departmentId: DEPARTMENT_ID,
      businessPartnerId: so.BusinessPartnerID,
      currencyId: "",
      rate: 1,
      deliveryOrderId: null,
    });

    const salesInvoiceId = await nextSalesInvoiceId(transaction);
    const siVoucherSeq = await nextSIVoucherSeq(transaction, yearMonth);
    const siVoucherNo = `MKE/SI/${siVoucherSeq}/${yearMonth}/${DOC_SUFFIX}`;
    const siTransDate = getNaiveWibTransDate();
    await new sql.Request(transaction)
      .input("id", sql.VarChar(16), salesInvoiceId)
      .input("voucherNo", sql.VarChar(128), siVoucherNo)
      .input("dueDate", sql.DateTime, so.DueDate)
      .input("termOfPaymentId", sql.VarChar(16), so.TermOfPaymentID)
      .input("soId", sql.VarChar(16), salesOrderId)
      // Wrapped in literal single quotes to match the ERP's own historical
      // storage convention for SalesInvoice.DeliveryOrderID — see the
      // identical fix/comment on createSalesInvoiceForStop in
      // pengiriman-jadwal.ts for the live evidence behind this. Every read
      // site already strips these quotes via REPLACE(DeliveryOrderID,
      // '''', ''), so this doesn't break anything downstream.
      .input("doId", sql.VarChar(16), `'${deliveryOrderId}'`)
      .input("bpId", sql.VarChar(16), so.BusinessPartnerID)
      .input("branchId", sql.VarChar(16), BRANCH_ID)
      .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
      .input("amount", sql.Decimal(23, 4), totalAmount)
      // IsAccountReceiveable (5th value on the "0, 0, GETDATE(), 1, '', 0, 1"
      // VALUES line below) was hardcoded to 1 (true) — see the identical
      // fix/comment on createSalesInvoiceForStop in pengiriman-jadwal.ts
      // for the live-diff evidence behind changing it to 0 (false), matching
      // 98.6% of real desktop-ERP-created invoices regardless of paid status.
      .input("transDate", sql.DateTime, siTransDate)
      .input("salesmanId", sql.VarChar(16), TAKEAWAY_SALESMAN_ID).query(`
        INSERT INTO SalesInvoice
          (SalesInvoiceID, VoucherNo, ReferenceNo, TaxNo, TransDate, DueDate, Notes, TermOfPaymentID,
           SalesOrderID, DeliveryOrderID, SalesDepositID, BusinessPartnerID, BranchID, DepartmentID,
           Amount, Disc, DiscValue, DiscRp, Tax, TaxValue, Netto, BankID, Paid, Deposit, PaidDate,
           IsClosed, IsDeleted, ModifiedDate, Rate, CurrencyID, IsAccountReceiveable, StatusForm,
           SalesmanID, ServiceTax, ServiceTaxValue, Visitor, IsTX, PromotionID, IsPerforma,
           DiscRpBefore, ProjectID, IsExported, BillOfQuantityID)
        VALUES
          (@id, @voucherNo, '', '', @transDate, @dueDate, '', @termOfPaymentId,
           @soId, @doId, '', @bpId, @branchId, @departmentId,
           @amount, 0, 0, 0, 0, 0, @amount, '', 0, 0, NULL,
           0, 0, GETDATE(), 1, '', 0, 1,
           @salesmanId, 0, 0, 0, 0, '', 0,
           0, '', 0, '')
      `);

    for (const sod of soDetails) {
      const detailId = await nextSalesInvoiceDetailId(transaction);
      await new sql.Request(transaction)
        .input("id", sql.VarChar(16), detailId)
        .input("siId", sql.VarChar(16), salesInvoiceId)
        .input("itemId", sql.VarChar(160), sod.ItemID)
        .input("name", sql.VarChar(160), sod.Name)
        .input("qty", sql.Decimal(23, 4), sod.Qty)
        .input("unit", sql.VarChar(8), sod.Unit)
        .input("price", sql.Decimal(23, 4), sod.Price)
        .input("amount", sql.Decimal(23, 4), sod.Amount).query(`
          INSERT INTO SalesInvoiceDetail
            (SalesInvoiceDetailID, SalesInvoiceID, ItemID, Qty, Unit, Ratio, UnitRatio, Price, Disc, DiscValue,
             DiscRp, Amount, Name, Value, Netto, Description, WaiterName, Cashback, Total)
          VALUES
            (@id, @siId, @itemId, @qty, @unit, 1, 1, @price, 0, 0,
             0, @amount, @name, @amount, @amount, '', '', 0, NULL)
        `);
    }

    await postSalesInvoiceRealtime(transaction, {
      voucherNo: siVoucherNo,
      documentId: salesInvoiceId,
      transDate: siTransDate,
      branchId: BRANCH_ID,
      departmentId: DEPARTMENT_ID,
      businessPartnerId: so.BusinessPartnerID,
      currencyId: "",
      rate: 1,
      deliveryOrderId,
    });

    await new sql.Request(transaction)
      .input("soId", sql.VarChar(16), salesOrderId)
      .query(`UPDATE SalesOrder SET IsClosed = 1, IsInvoiced = 1, ModifiedDate = GETDATE() WHERE SalesOrderID = @soId`);
    await new sql.Request(transaction)
      .input("doId", sql.VarChar(16), deliveryOrderId)
      .query(`UPDATE DeliveryOrder SET IsClosed = 1, IsInvoiced = 1, ModifiedDate = GETDATE() WHERE DeliveryOrderID = @doId`);

    await new sql.Request(transaction)
      .input("id", sql.Int, takeAwayMuatanId)
      .input("akunId", sql.Int, dicatatOlehAkunId)
      .input("doId", sql.VarChar(16), deliveryOrderId)
      .input("siId", sql.VarChar(16), salesInvoiceId).query(`
        UPDATE DashboardTakeAwayMuatan
        SET JamSelesaiMuat = GETDATE(), QtyDimuat = QtyDipesan, DicatatOlehAkunID = @akunId,
            DeliveryOrderID = @doId, SalesInvoiceID = @siId
        WHERE TakeAwayMuatanID = @id
      `);

    await transaction.commit();
    return { deliveryOrderId, salesInvoiceId };
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}
