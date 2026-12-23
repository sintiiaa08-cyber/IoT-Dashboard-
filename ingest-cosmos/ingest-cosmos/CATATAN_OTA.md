# Pembaruan OTA sesuai kontrak 5A (kontrak_ota_v1.0.md)

Berkas: ota.js, server.js, ingest.js, test_ota_kontrak.js, test_ingest_kontrak.js

Yang berubah:
- Topik manifes: ota/offer (sebelumnya ota/manifest). Potongan: ota/chunk.
- Manifes memuat: schema_version, campaign_id, device_id, ts, fw_version, fw_version_code, fw_sha256, fw_size_byte,
  chunk_size_byte, chunk_count, chunk_encoding=base64, min_fw_version_code, allow_downgrade, timeout_unduh_s, timeout_self_test_s.
- Potongan memuat: schema_version, campaign_id, device_id, seq, total, data (base64), chunk_sha256. Maks 2048 byte mentah.
- Status perangkat dibaca dari medan state dan alasan. CONFIRMED = sukses, kecuali alasan rollback_selesai (= rollback).
  ROLLED_BACK = rollback. FAILED = gagal. Keadaan lain dicatat di riwayat kampanye.
- Ack dengan diterima=false atau chunk_hash_cocok=false memicu kirim ulang potongan itu.
- Laju kirim maks 20 pesan/detik (jeda >= 50 ms). Kode versi firmware wajib bilangan bulat >= 1.
- Server OTA hanya mendengarkan iot5/kel15/+/ota/ack dan iot5/kel15/+/ota/status.
- ingest.js mengabaikan ota/offer dan ota/chunk (pesan keluar server sendiri), supaya tidak masuk surat mati.

test_ota.js lama memakai nama medan lama (id_kampanye, indeks, data_base64, APPLIED). Pakai test_ota_kontrak.js sebagai gantinya.
