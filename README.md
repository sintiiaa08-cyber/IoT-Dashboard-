# IoT5 5C: Platform Telemetri E-Nose

Platform Kelas 5C: penerimaan data MQTT, penyimpanan di Azure Cosmos DB, dasbor, server OTA, dan laporan PDF otomatis.

## 1. Identitas kelompok

- **Nama kelompok:** [ISI]
- **Kelas:** 5C
- **Nomor kelompok:** [ISI] (topik di kode memakai `kel15`)

| Nama | NRP | Pembagian kerja yang sebenarnya |
|---|---|---|
| [Sintia Ompusunggu] | [2042241113] | [ISI] |
| [ISI] | [ISI] | [ISI] |
| [ISI] | [ISI] | [ISI] |

## 2. Perintah

### Persiapan

1. Pasang Node.js, MiKTeX, dan gnuplot (tambahkan gnuplot ke PATH).
2. `npm ci`
3. Salin `bridge.env.contoh` menjadi `bridge.env`, lalu isi nilainya. Berkas ini tidak boleh di-commit.
4. Sekali saja: `node buat_container.js` dan `node buat_ota.js`.

### Menjalankan platform

```
node subscriber.js
node server.js
```

Dasbor ada di http://localhost:3000. Di Windows bisa memakai `jalankan.cmd`. Untuk hosting cloud: `node start_cloud.js`, dengan `DASHBOARD_ADMIN_TOKEN` diisi.

### Perintah tunggal rantai pembangkit laporan

```
node bangun_laporan.js
```

Hasilnya `laporan/laporan-<waktu>.pdf` beserta folder `-sumber`. Periode data diatur lewat `dari` dan `sampai` di `laporan.config.json`.

### Perintah tunggal kompilasi laporan kelompok

Belum tersedia, karena sumber laporan kelompok (`dok/laporan.tex`) belum dibuat.

### Pengujian

```
node test_ingest_kontrak.js
node test_ota_kontrak.js
node test_dasbor.js
```

**Peringatan:** `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

## 3. Daftar versi

| Komponen | Versi |
|---|---|
| Node.js | v26.15.1 |
| @azure/cosmos | 4.10.4 |
| ajv | 8.20.0 |
| mqtt (mqtt.js) | 5.18.0 |
| gnuplot | 6.0 patchlevel 5 |
| Distribusi TeX | MiKTeX 25.12 (pdfTeX 4.23) |
| Basis data | Azure Cosmos DB, API SQL ([ISI versi/tier]) |
| Broker MQTT | [ISI nama dan versi] |
| Python | Tidak dipakai di platform ini |
| Crate Rust dan ESP-IDF | Dikerjakan Kelas 5A |

## 4. Peta berkas ke angka di laporan otomatis

Laporan ditulis di `tex/laporan.tex`. Angkanya berasal dari `out/stat.json` melalui `out/nilai.tex`.

| Tabel atau gambar | Data sumber | Pembangkit |
|---|---|---|
| Ringkasan penerimaan | `out/stat.json` (`penerimaan`) | `scripts/03_stat.js` |
| Gambar: pesan per jam | `out/dat/penerimaan.dat` | `plots/penerimaan_jam.gp` |
| Tabel penolakan | `out/dat/penolakan.dat` | `scripts/04_nilai_tex.js` |
| Tabel perangkat dan waktu pesan | `out/dat/perangkat.dat` | `scripts/04_nilai_tex.js` |
| Tabel nilai inferensi | `out/dat/inferensi.dat` | `scripts/04_nilai_tex.js` |
| Gambar: nilai terhadap waktu | `out/dat/inferensi.dat` | `plots/nilai_waktu.gp` |
| Latensi inferensi (teks dan gambar) | `out/dat/inferensi.dat` | `scripts/03_stat.js`, `plots/latensi.gp` |
| Ketersediaan dan alarm | `out/dat/inferensi.dat`, `out/dat/kejadian.dat` | `scripts/03_stat.js` |
| Halaman metadata | `out/stat.json`, `out/raw/manifest.json` | `scripts/03_stat.js` |

Data mentah berasal dari `scripts/01_query.js`, lalu diolah `scripts/02_aggregate.js`.

## 5. Butir yang belum selesai (status: TERBUKA)

- [ ] Skema menolak muatan regresi dengan `label` dan `skor` bernilai null (Lampiran A).
- [ ] `state/online`, `ota/status`, dan `ota/ack` belum divalidasi penuh.
- [ ] Surat mati belum menyimpan versi skema yang diharapkan.
- [ ] Latensi ujung ke ujung dan grafik CDF belum ada.
- [ ] Statistik kampanye OTA, pembandingan antarperangkat, dan ketersediaan (proporsi daring, episode luring) belum ada.
- [ ] Penyaring rentang waktu di dasbor (D3).
- [ ] Uji OTA dengan ESP32 asli (I3 dan I4).
- [ ] `test.js` dan `bukti_ingest.log` masih memakai kode alasan lama.
- [ ] Folder `kontrak/`, berita acara integrasi, matriks pengujian, dan `dok/`.
- [ ] TLS pada broker dan pembatasan hak publish `ota/offer` serta `ota/chunk`.
- [ ] Struktur arsip belum mengikuti Bagian 15.

## 6. Pernyataan [PERLU VERIFIKASI]

| Pernyataan | Alasan belum diverifikasi |
|---|---|
| Data mode replay berlabel `synthetic=false` dikirim papan fisik | Label dibuat otomatis dari muatan. Identitas pengirim belum dibuktikan. |
| Satuan nilai inferensi adalah ppm | Perlu dikonfirmasi ke Kelas 5A. |
| Server OTA bekerja dengan perangkat | Baru diuji dengan perangkat tiruan. |

## 7. Pernyataan kredensial

[KONFIRMASI SEBELUM DISERAHKAN] Arsip ini tidak memuat kredensial, token, maupun kunci privat, baik di berkas maupun riwayat commit.

## Daftar isi arsip

| Berkas atau folder | Isi |
|---|---|
| `subscriber.js`, `ingest.js`, `schema.json` | Penerimaan, validasi, deduplikasi |
| `server.js`, `dasbor.js`, `public/` | Dasbor dan API |
| `ota.js`, `firmware_store/` | Server OTA dan berkas firmware |
| `bangun_laporan.js`, `scripts/`, `plots/`, `tex/` | Rantai laporan |
| `laporan/` | PDF hasil dan berkas sumbernya |
| `bukti_*.log`, `hasil/` | Bukti pengujian |
| `test*.js`, `uji_sesi_persisten.js` | Skrip pengujian |
