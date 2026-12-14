// Jadwal yang sudah jalan (alias j) — dipakai untuk aturan "berangkat tanpa
// inspeksi = hangus" (keputusan user 2026-12-14): driver sudah mencatat antar
// di salah satu stop, sudah dicatat Tiba (manual/otomatis), atau armada yang
// sama sudah Cek Berangkat untuk jadwal yang lebih baru.
export const JADWAL_SUDAH_JALAN_SQL = `(
  EXISTS (
    SELECT 1 FROM DashboardPengirimanStopDelivery sd
    JOIN DashboardPengirimanJadwalDetail sjd ON sjd.JadwalDetailID = sd.JadwalDetailID
    WHERE sjd.JadwalID = j.JadwalID
  )
  OR EXISTS (SELECT 1 FROM DashboardPengirimanTiba stb WHERE stb.JadwalID = j.JadwalID)
  OR EXISTS (
    SELECT 1 FROM DashboardPengirimanJadwal j2
    JOIN DashboardVehicleCheck vc2 ON vc2.JadwalID = j2.JadwalID AND vc2.Tipe = 'BERANGKAT'
    WHERE j2.ArmadaID = j.ArmadaID AND j2.IsDeleted = 0 AND j2.JadwalID <> j.JadwalID AND j2.JamJadwal > j.JamJadwal
  )
)`;
