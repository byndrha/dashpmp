"""Impor Overture Places (usaha sekitar rute) ke Postgres direktori.
Butuh kolom telepon (jalankan scripts/create-kesimpulan-tables.ts lebih dulu).

Pemakaian:
  python -I scripts/impor-overture.py --rilis 2026-11-18.0 [--bbox minLng,minLat,maxLng,maxLat] [--tulis]

Tanpa --tulis hanya mencetak jumlah per kategori (pratinjau).
Dengan --tulis: upsert ke tempat_overture (ON CONFLICT (id) DO UPDATE) lalu
hapus baris di kotak yang sama yang berasal dari rilis lain.
Kategori dibaca dari src/lib/kesimpulan/kategori-overture.json (sumber tunggal).
"""
import argparse
import json
import os
import re
import sys

import duckdb

AKAR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BBOX_BAWAAN = "110.9,-8.4,112.2,-7.4"  # Ponorogo-Madiun-Trenggalek-Pacitan-Ngawi
CONFIDENCE_MIN = 0.3


def baca_env(jalur):
    """Parser .env sederhana: KEY=VALUE, abaikan komentar, kupas kutip."""
    hasil = {}
    with open(jalur, encoding="utf-8") as f:
        for baris in f:
            baris = baris.strip()
            if not baris or baris.startswith("#") or "=" not in baris:
                continue
            k, v = baris.split("=", 1)
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            hasil[k.strip()] = v
    return hasil


def kutip(v):
    """Nilai untuk string koneksi libpq (kunci=nilai)."""
    return "'" + str(v).replace("\\", "\\\\").replace("'", "\\'") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rilis", required=True)
    ap.add_argument("--bbox", default=BBOX_BAWAAN)
    ap.add_argument("--tulis", action="store_true")
    a = ap.parse_args()

    if not re.fullmatch(r"[0-9A-Za-z.\-]+", a.rilis):
        sys.exit("--rilis tidak valid")
    try:
        min_lng, min_lat, max_lng, max_lat = (float(x) for x in a.bbox.split(","))
    except ValueError:
        sys.exit("--bbox harus minLng,minLat,maxLng,maxLat")

    with open(
        os.path.join(AKAR, "src", "lib", "kesimpulan", "kategori-overture.json"),
        encoding="utf-8",
    ) as f:
        kategori = json.load(f)
    if not kategori:
        sys.exit("kategori-overture.json kosong")

    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")

    sumber = (
        f"read_parquet('s3://overturemaps-us-west-2/release/{a.rilis}"
        "/theme=places/type=place/*', hive_partitioning=1)"
    )
    # Titik tempat = bbox.xmin/ymin; lewati nama kosong.
    q = f"""
    SELECT id,
           names.primary AS nama,
           taxonomy.primary AS kategori,
           CAST(confidence AS REAL) AS confidence,
           bbox.ymin AS lat,
           bbox.xmin AS lng,
           addresses[1].freeform AS alamat,
           phones[1] AS telepon,
           '{a.rilis}' AS rilis
    FROM {sumber}
    WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ?
      AND taxonomy.primary IN ({",".join("?" * len(kategori))})
      AND confidence >= {CONFIDENCE_MIN}
      AND names.primary IS NOT NULL AND names.primary <> ''
    """
    params = [min_lng, max_lng, min_lat, max_lat, *kategori]
    con.execute("CREATE TEMP TABLE hasil AS " + q, params)

    total = con.execute("SELECT count(*) FROM hasil").fetchone()[0]
    print(f"rilis {a.rilis} | kotak {a.bbox} | total {total}")
    for kat, n in con.execute(
        "SELECT kategori, count(*) n FROM hasil GROUP BY 1 ORDER BY n DESC"
    ).fetchall():
        print(f"  {kat}: {n}")

    if a.tulis and total == 0:
        sys.exit("hasil kosong, tidak menulis")

    if not a.tulis:
        print("(pratinjau; tambahkan --tulis untuk menulis ke Postgres)")
        return

    env = baca_env(os.path.join(AKAR, ".env"))
    conn = (
        f"host={kutip(env['DIRECTORY_DB_HOST'])} "
        f"port={kutip(env.get('DIRECTORY_DB_PORT') or '5432')} "
        f"dbname={kutip(env['DIRECTORY_DB_NAME'])} "
        f"user={kutip(env['DIRECTORY_DB_USER'])} "
        f"password={kutip(env['DIRECTORY_DB_PASSWORD'])}"
    )
    if (env.get("DIRECTORY_DB_SSL") or "").lower() == "true":
        conn += " sslmode=require"

    con.execute("INSTALL postgres; LOAD postgres;")
    try:
        con.execute(f"ATTACH '{conn.replace(chr(39), chr(39) * 2)}' AS pg (TYPE postgres)")
    except Exception as e:
        # Jangan cetak pesan asli: bisa memuat string koneksi (termasuk password).
        sys.exit(f"Gagal terhubung ke Postgres ({type(e).__name__}); periksa DIRECTORY_DB_* di .env")

    # DuckDB tidak mendukung ON CONFLICT ke tabel postgres: lewat tabel staging.
    con.execute("CALL postgres_execute('pg', 'DROP TABLE IF EXISTS tempat_overture_stage')")
    con.execute(
        "CALL postgres_execute('pg', 'CREATE TABLE tempat_overture_stage "
        "(LIKE tempat_overture INCLUDING DEFAULTS)')"
    )
    con.execute(
        "INSERT INTO pg.public.tempat_overture_stage "
        "(id, nama, kategori, confidence, lat, lng, alamat, telepon, rilis) "
        "SELECT id, nama, kategori, confidence, lat, lng, alamat, telepon, rilis FROM hasil"
    )
    # Upsert + hapus rilis lain + hapus staging dalam satu transaksi (atomik; satu blok DO = satu pernyataan, satu transaksi).
    # Baris di kotak ini yang tak ada di rilis baru (termasuk kategori yang dicabut) ikut terhapus.
    con.execute(
        "CALL postgres_execute('pg', 'DO $$ BEGIN "
        "INSERT INTO tempat_overture "
        "(id, nama, kategori, confidence, lat, lng, alamat, telepon, rilis) "
        "SELECT id, nama, kategori, confidence, lat, lng, alamat, telepon, rilis "
        "FROM tempat_overture_stage "
        "ON CONFLICT (id) DO UPDATE SET nama=EXCLUDED.nama, kategori=EXCLUDED.kategori, "
        "confidence=EXCLUDED.confidence, lat=EXCLUDED.lat, lng=EXCLUDED.lng, "
        "alamat=EXCLUDED.alamat, telepon=EXCLUDED.telepon, rilis=EXCLUDED.rilis, diimpor_pada=now(); "
        f"DELETE FROM tempat_overture WHERE rilis <> ''{a.rilis}'' "
        f"AND lng BETWEEN {min_lng} AND {max_lng} AND lat BETWEEN {min_lat} AND {max_lat}; "
        "DROP TABLE tempat_overture_stage; END $$')"
    )
    n = con.execute("SELECT count(*) FROM pg.public.tempat_overture").fetchone()[0]
    print(f"tempat_overture sekarang berisi {n} baris")


if __name__ == "__main__":
    main()
