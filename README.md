# Platform Cloud IoT E-Nose: Penerimaan, Dasbor, OTA, dan Pelaporan
**Teknologi IoT · Kelas 5C · Kelompok 18**

> **Alur ujung ke ujung:** ESP32-S3 milik 5A (model regresi P3-v1, mode *replay*) → **MQTT/TLS HiveMQ Cloud** → validasi JSON Schema, surat mati, dan deduplikasi → **Azure Cosmos DB** → **dasbor web**, **server OTA**, dan **laporan PDF** (`gnuplot` + `pdflatex`).

| Informasi | Keterangan |
|---|---|
| Dasbor (cloud, Railway) | https://iot-dashboard-production-e1079f8e.up.railway.app/ |
| Dasbor (lokal) | `http://localhost:3000` |
| Awalan topik | `iot5/kel15` |
| Perangkat | `esp32-enose-01` |
| Repo pasangan (5A, Kelompok 15) | https://github.com/Bymgrama/IOT_5A_Kelompok-15_P3 |

## Daftar Isi
1. [Identitas Kelompok](#1-identitas-kelompok)
2. [Perintah Tunggal Laporan](#2-perintah-tunggal-laporan)
3. [Gambaran Umum dan Arsitektur](#3-gambaran-umum-dan-arsitektur)
4. [Cara Kerja](#4-cara-kerja)
5. [Cara Menggunakan](#5-cara-menggunakan)
6. [Struktur Repositori](#6-struktur-repositori)
7. [Daftar Versi](#7-daftar-versi)
8. [Bukti dan Matriks Pengujian](#8-bukti-dan-matriks-pengujian)
9. [Peta Keluaran ke Laporan](#9-peta-keluaran-ke-laporan)
10. [Butir yang Belum Selesai](#10-butir-yang-belum-selesai)
11. [Perlu Verifikasi dan Keterbatasan](#11-perlu-verifikasi-dan-keterbatasan)
12. [Keamanan dan Kredensial](#12-keamanan-dan-kredensial)
13. [Atribusi Data dan Sitasi](#13-atribusi-data-dan-sitasi)

---

## 1. Identitas Kelompok

**Nama kelompok:** Kelompok 18  
**Kelas:** 5C · **Pasangan:** 5A Kelompok 15  
**Dosen:** Ahmad Radhy, S.Si., M.Si.  
**Departemen:** Teknik Instrumentasi, ITS · Semester Ganjil 2026/2027

[KONFIRMASI: cocokkan pembagian kerja dengan kenyataan, lalu hapus baris ini.]

| Nama | NRP | Pembagian kerja |
|---|---|---|
| Rafif Agung Makarim | 2042241066 | Basis data dan infrastruktur (M1, M4, I6): Azure Cosmos DB, kontainer dan *unique key*, broker HiveMQ Cloud, pengelolaan kredensial. |
| Aulia Putri Herawati | 2042241061 | Laporan otomatis dan pengujian (M7, M8): rantai laporan, halaman metadata, matriks pengujian, dokumentasi. |
| Sintia Ompusunggu | 2042241113 | Penerimaan, dasbor, dan OTA (M2, M3, M5, M6): penerima MQTT, surat mati, deduplikasi, dasbor, server OTA, penerapan ke cloud. |

---

## 2. Perintah Tunggal Laporan

Dijalankan dari folder `ingest-cosmos/ingest-cosmos`:

```powershell
node bangun_laporan.js
```

Rantainya: kueri → `.dat` → `stat.json` → gnuplot → `nilai.tex` → pemeriksa angka → `pdflatex` tanpa *shell escape*. Hasilnya `laporan/laporan-<tanggal>-<jam>.pdf`.

`LAPORAN_SINTETIS=0` hanya memuat `synthetic=false`, sedangkan `LAPORAN_SINTETIS=1` hanya memuat `synthetic=true`.

> Periode data dibaca dari `laporan.config.json` dan penanda siklus, belum menjadi argumen perintah. Perintah ini belum diuji pada salinan baru repositori.

---

## 3. Gambaran Umum dan Arsitektur

Kelas 5A menjalankan model di ESP32-S3 untuk memperkirakan kadar **etilena** dan **metana**. Platform 5C tidak menjalankan model, tetapi:

1. menerima dan memvalidasi data, serta menyimpan pesan yang ditolak di surat mati;
2. membuang duplikat lewat kunci unik `device_id` + `msg_id`;
3. memantau perangkat lewat dasbor;
4. mendistribusikan firmware secara OTA;
5. membuat laporan PDF otomatis.

> **Batas klaim:** data berasal dari pemutaran ulang himpunan data UCI, **bukan pengukuran gas nyata**.

```mermaid
flowchart LR
    ESP[ESP32-S3 5A] <--> BROKER[HiveMQ Cloud]
    BROKER --> SUB[subscriber]
    SUB --> DB[(Cosmos DB)]
    DB --> WEB[dasbor]
    DB --> PDF[laporan PDF]
    WEB --> OTA[server OTA]
    OTA <--> BROKER
```

| Berkas | Peran |
|---|---|
| `subscriber.js`, `ingest.js`, `schema.json` | Penerimaan, validasi, surat mati, deduplikasi |
| `server.js`, `dasbor.js`, `public/index.html` | Dasbor dan API |
| `ota.js` | Registri firmware dan kampanye OTA |
| `bangun_laporan.js`, `scripts/`, `plots/`, `tex/` | Rantai laporan |
| `start_cloud.js` | Penjalan di cloud |

---

## 4. Cara Kerja

### 4.1 Penerimaan Data

```mermaid
flowchart TD
    A[Pesan MQTT] --> B{Lolos validasi?}
    B -- tidak --> C[(surat_mati)]
    B -- ya --> D{msg_id sudah ada?}
    D -- ya --> E[(duplikat)]
    D -- tidak --> F[(telemetri / kejadian)]
```

| Kode alasan | Arti |
|---|---|
| `topik_tidak_dikenal` | Akhiran topik tidak ada dalam daftar |
| `muatan_terlalu_besar` | Muatan lebih dari 4096 byte |
| `json_tidak_sah` | Bukan objek JSON yang sah |
| `versi_tidak_dikenal` | `schema_version` bukan `1.0` |
| `device_id_tidak_cocok` | `device_id` berbeda dengan topik |
| `medan_hilang:<nama>` | Medan wajib tidak ada |
| `tipe_numerik_tidak_sah` | Angka dikirim dengan tipe lain |
| `skema` | Pelanggaran skema lainnya |

Pesan yang ditolak disimpan dengan byte aslinya (dipotong bila lebih dari 1 MB). Bila Cosmos DB gagal, pesan ditulis ke `cadangan_pesan.jsonl`. Penghitung diterima, ditolak, dan duplikat dihitung dari isi basis data.

### 4.2 Penyimpanan

| Kontainer | Isi | Kunci partisi |
|---|---|---|
| `telemetri` | Telemetri (unik per `msg_id`) | `/device_id` |
| `kejadian` | Alarm dan status (unik per `msg_id`) | `/device_id` |
| `surat_mati` | Pesan ditolak | `/device_id` |
| `duplikat` | Catatan pesan ganda | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

### 4.3 Pembaruan Firmware (OTA)

```mermaid
sequenceDiagram
    Operator->>Server: unggah .bin, luncurkan kampanye
    Server->>ESP32: ota/offer
    loop tiap potongan
        Server->>ESP32: ota/chunk
        ESP32->>Server: ota/ack
    end
    ESP32->>Server: ota/status
```

- Paling banyak 4 potongan menunggu konfirmasi, jeda minimal 50 ms.
- Potongan tanpa konfirmasi dikirim ulang (*timeout* 5 detik, maksimum 5 kali).
- Satu perangkat hanya boleh memiliki satu kampanye berjalan.
- Kampanye tanpa kabar lebih dari 15 menit ditandai **mandek**.

| Topik | Penerbit | QoS |
|---|---|---|
| `ota/offer`, `ota/chunk` | 5C | 1 |
| `ota/status`, `ota/ack` | 5A | 1 |

Perangkat dan platform memakai akun broker yang sama, sehingga pembatasan hak terbit per topik (ACL) belum diterapkan.

### 4.4 Dasbor

| Halaman | Tautan |
|---|---|
| Armada & Inferensi | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#monitor) |
| Penerimaan & Alarm | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#kesehatan) |
| Kampanye OTA | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#ota) |
| Broker & Basis Data | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#broker) |
| Kontrak & Laporan | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#laporan) |

| Status | Arti |
|---|---|
| Daring | Data terakhir paling lama 30 detik lalu |
| Luring | Ada pemberitahuan *offline* (LWT) yang lebih baru dari data |
| Hilang kontak | Diam tanpa pemberitahuan |

### 4.5 Laporan Otomatis

```mermaid
flowchart LR
    A[kueri] --> B[.dat] --> C[stat.json] --> D[nilai.tex] --> E[pdflatex]
    B --> G[gnuplot] --> E
```

- Angka di PDF berasal dari `stat.json` dan berkas `.dat`; `lint_tex.js` memeriksa angka yang diketik di `.tex`.
- Nilai ppm negatif tidak dipotong.
- Halaman metadata mencatat jendela waktu, filter, jumlah baris mentah, versi, dan hash SHA-256.
- Jam pada laporan memakai UTC (WIB = UTC+7).

---

## 5. Cara Menggunakan

### 5.1 Prasyarat
Node.js, MiKTeX (`pdflatex`), dan gnuplot di PATH.

### 5.2 Persiapan

```powershell
npm ci
Copy-Item bridge.env.contoh bridge.env
```

```ini
COSMOS_ENDPOINT=<alamat>
COSMOS_KEY=<kunci>
COSMOS_DATABASE=<nama>
MQTT_URL=mqtts://<broker>:8883
MQTT_USER=<pengguna>
MQTT_PASS=<kata_sandi>
MQTT_TOPIK=iot5/kel15/#
```

```powershell
node buat_container.js
node buat_ota.js
```

### 5.3 Menjalankan
Jalankan `node subscriber.js` dan `node server.js` di dua jendela PowerShell, atau `jalankan.cmd`.

### 5.4 Periode Uji dan Laporan

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/mulai
# biarkan perangkat mengirim data minimal 30 menit
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
node server.js   # lalu klik "Bangkitkan Laporan"
```

Perintah siklus dikirim saat `server.js` sudah berjalan.

### 5.5 OTA
1. Unggah `.bin` dari 5A beserta versi dan `fw_version_code`.
2. Pilih perangkat, lalu luncurkan kampanye.
3. Pantau sampai selesai, gagal, atau *rollback*.

### 5.6 Cloud
- Perintah mulai: `node start_cloud.js`.
- Isi variabel `bridge.env` sebagai *environment variables*, ditambah `DASHBOARD_ADMIN_TOKEN`.
- Aksi yang mengubah data meminta kata sandi. Halaman baca terbuka kecuali `KUNCI_SEMUA=1`.
- Laporan dibuat di komputer lokal. Firmware yang diunggah di cloud tidak permanen.

### 5.7 Pengujian

```powershell
node test_ingest_kontrak.js
node test_ota_kontrak.js
node test_ota.js
node test_dasbor.js
```

> **Peringatan:** `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

---

## 6. Struktur Repositori

```text
ingest-cosmos/ingest-cosmos/
├── subscriber.js, ingest.js, schema.json
├── server.js, dasbor.js, konfig.js
├── public/index.html
├── ota.js, buat_ota.js, firmware_store/
├── bangun_laporan.js, laporan.config.json
├── scripts/, plots/, tex/, laporan/
├── buat_container.js
├── bukti_*.log, hasil/
├── test*.js
├── start_cloud.js, jalankan.cmd
└── bridge.env.contoh
```

Struktur arsip penyerahan menurut panduan belum diterapkan.

---

## 7. Daftar Versi

| Komponen | Versi |
|---|---|
| Node.js | v26.15.1 |
| `@azure/cosmos` / `ajv` / `mqtt` | 4.10.4 / 8.20.0 / 5.18.0 |
| gnuplot | 6.0 patchlevel 5 |
| Distribusi TeX | MiKTeX 25.12 (pdfTeX 4.23) |
| Basis data | Azure Cosmos DB (layanan terkelola; versi tidak tercatat) |
| Broker MQTT | HiveMQ Cloud (layanan terkelola; versi tidak tercatat) |
| Python | Tidak dipakai di platform 5C |
| Crate Rust dan ESP-IDF | Dikerjakan 5A, lihat repo pasangan |

---

## 8. Bukti dan Matriks Pengujian

`LENGKAP` = bukti ada di repositori. `SEBAGIAN` = baru sebagian terbukti. `BELUM` = bukti belum ada. `GAGAL` = diperiksa dan tidak terpenuhi.

| Kode | Yang diuji | Status | Keterangan |
|---|---|---|---|
| T-ING-01–05 | Penolakan pesan | SEBAGIAN | `test_ingest_kontrak.js` lulus; `surat_mati_contoh.csv` belum ada |
| T-MQTT-04 | Deduplikasi QoS 1 | LENGKAP | `bukti_dedup.log`: 21 dikirim, 15 unik, 6 duplikat (perangkat tiruan) |
| T-DB-01 | Keunikan di basis data | LENGKAP | *Unique key* di `buat_container.js` |
| T-DB-02 | Filter `mode` dan `synthetic` | LENGKAP | `scripts/01_query.js`, `stat.json` |
| T-DB-03 | Agregasi berjendela waktu | BELUM | Waktu eksekusi kueri belum dicatat |
| T-DSH-01–03 | Status, firmware, kemajuan OTA | BELUM | Tangkapan dan rekaman tidak ada di repositori |
| T-OTS-01 | Manifes lolos di perangkat | BELUM | Belum diuji dengan ESP32 |
| T-OTS-02 | Potongan dan hash konsisten | SEBAGIAN | `bukti_ota.log` (perangkat tiruan) |
| T-OTS-03 | Kampanye gagal tercatat | SEBAGIAN | `bukti_ota.log` (perangkat tiruan) |
| T-STA-01 | Enam kelompok statistik | SEBAGIAN | Terisi 6 kelompok versi laporan, belum sesuai enam kelompok panduan |
| T-STA-02 | Angka PDF cocok dengan `.dat` | BELUM | Perbandingan tertulis belum ada |
| T-STA-03 | Uji hipotesis | BELUM | Hanya satu perangkat |
| T-REP-01 | Laporan satu perintah | LENGKAP | `bangun_laporan.js` |
| T-REP-02 | Dua kali jalan, statistik sama | BELUM | Belum dibandingkan pada data yang sama |
| T-REP-03 | Halaman metadata | LENGKAP | PDF di folder `laporan/` |
| T-SEC-01–02 | Pencegahan injeksi templat | BELUM | Log uji belum disimpan |
| T-SEC-03 | Tanpa *shell escape* | LENGKAP | `-no-shell-escape` di `bangun_laporan.js` |
| T-SEC-04 | Repositori bebas kredensial | GAGAL | Lihat bagian 12 |

Hasil uji lain: `test_ota_kontrak.js` dan `test_dasbor.js` lulus. `bukti_ingest.log` masih memakai kode alasan lama.

### Uji Integrasi Bersama 5A

| Kode | Yang diuji | Status |
|---|---|---|
| I1 | Kontrak diperiksa silang | BELUM (berita acara belum ada) |
| I2 | Telemetri minimal 30 menit | BELUM (periode belum tercatat di laporan) |
| I3 | OTA berhasil | BELUM |
| I4 | OTA gagal dan *rollback* | BELUM |
| I5 | Laporan PDF atas data papan | SEBAGIAN (`laporan-20261221-041751`, tanpa batas periode) |
| I6 | Ketahanan dan pemulihan | BELUM |

---

## 9. Peta Keluaran ke Laporan

| Tabel/gambar | Berkas sumber |
|---|---|
| Ringkasan penerimaan | `out/stat.json` → `out/nilai.tex` |
| Tabel penolakan, perangkat, dan nilai | `out/dat/*.dat` → `scripts/04_nilai_tex.js` |
| Gambar: pesan per jam | `out/dat/penerimaan.dat` + `plots/penerimaan_jam.gp` |
| Gambar: nilai inferensi terhadap waktu | `out/dat/inferensi.dat` + `plots/nilai_waktu.gp` |
| Gambar: sebaran latensi inferensi | `out/dat/inferensi.dat` + `plots/latensi.gp` |

---

## 10. Butir yang Belum Selesai

- [ ] Skema menolak muatan regresi dengan `label` dan `skor` bernilai null.
- [ ] `state/online`, `ota/status`, dan `ota/ack` belum divalidasi penuh.
- [ ] Surat mati belum menyimpan versi skema yang diharapkan.
- [ ] Penyaring rentang waktu di dasbor.
- [ ] ACL broker.
- [ ] Latensi ujung ke ujung, statistik kampanye OTA, proporsi waktu daring, dan pembandingan antarperangkat.
- [ ] Periode data sebagai argumen perintah.
- [ ] Uji laporan pada salinan baru repositori.
- [ ] Uji integrasi I1–I6, berita acara, dan laporan kelompok LaTeX.
- [ ] Dokumen kontrak MQTT dan OTA di folder `kontrak/`.
- [ ] Struktur arsip sesuai panduan.
- [ ] Penggantian kredensial dan pembersihan riwayat commit.

---

## 11. Perlu Verifikasi dan Keterbatasan

**[PERLU VERIFIKASI]**
- Pesan `synthetic=false` dikirim oleh papan fisik (label berasal dari muatan).
- Satuan nilai inferensi adalah ppm.

**Keterbatasan**
- Seluruh data papan bermode `replay`.
- `msg_id` kembali ke awal setelah papan dihidupkan ulang, sehingga pesan baru terbuang sebagai duplikat sampai melewati nomor lama.
- Akun Azure milik salah satu anggota tim.
- Server OTA baru diuji dengan perangkat tiruan.

---

## 12. Keamanan dan Kredensial

Kredensial platform dibaca dari `bridge.env` atau *environment variables*, dan `bridge.env` tercantum di `.gitignore`.

**Temuan 25 Desember 2026:** berkas firmware `.bin` di `firmware_store/` yang ter-*commit* memuat alamat broker, nama pengguna, dan kata sandi MQTT. Karena itu repositori ini **tidak bebas kredensial**. Kunci basis data, kata sandi MQTT, dan token admin juga pernah terekspos selama pengembangan.

Tindakan yang diperlukan (belum dilakukan): mengganti kata sandi MQTT, kunci Cosmos, dan token admin, serta menghapus berkas `.bin` dari riwayat repositori.

---

## 13. Atribusi Data dan Sitasi

**Himpunan data:** J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, 2015. DOI: `10.24432/C5WP4C`. Lisensi CC BY 4.0. Data diunduh dan diolah oleh 5A; platform 5C hanya menerima hasil inferensinya.  
https://archive.ics.uci.edu/dataset/322/gas+sensor+array+under+dynamic+gas+mixtures

**Artikel asal:** J. Fonollosa, S. Sheik, R. Huerta, dan S. Marco, "Reservoir computing compensates slow response of chemosensor arrays exposed to fast varying gas concentrations in continuous monitoring," *Sensors and Actuators B: Chemical*, vol. 215, hlm. 618–629, 2015.
