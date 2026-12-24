# Platform Cloud IoT E-Nose: Penerimaan, Dasbor, OTA, dan Pelaporan
**Kelas 5C · Kelompok 18**

> **Alur ujung ke ujung:** ESP32-S3 milik 5A (model regresi P3-v1, mode *replay*) → **MQTT/TLS HiveMQ Cloud** → validasi JSON Schema, surat mati, dan deduplikasi → **Azure Cosmos DB** → **dasbor web**, **server OTA**, dan **laporan PDF** (`gnuplot` + `pdflatex`).

| Informasi | Keterangan |
|---|---|
| Dasbor (cloud, Railway) | https://iot-dashboard-production-e1079f8e.up.railway.app/ |
| Dasbor (lokal) | `http://localhost:3000` |
| Awalan topik | `iot5/kel15` |
| Perangkat | `esp32-enose-01` |
| Repo pasangan (5A, Kelompok 15) | https://github.com/Bymgrama/IOT_5A_Kelompok-15_P3 |

## Daftar Isi
1. [Gambaran Umum](#1-gambaran-umum)
2. [Arsitektur](#2-arsitektur)
3. [Cara Kerja](#3-cara-kerja)
4. [Cara Menggunakan](#4-cara-menggunakan)
5. [Struktur Repositori](#5-struktur-repositori)
6. [Identitas, Versi, Bukti, dan Status](#6-identitas-versi-bukti-dan-status)

---

## 1. Gambaran Umum

Kelas 5A menjalankan model di ESP32-S3 untuk memperkirakan kadar **etilena** dan **metana**. Platform ini (5C) tidak menjalankan model, tetapi bertugas untuk:

1. **Menerima dan memeriksa data.** Pesan yang tidak sesuai disimpan utuh di surat mati beserta alasannya.
2. **Membuang duplikat** melalui kunci unik `device_id` + `msg_id` di basis data.
3. **Memantau perangkat** melalui dasbor yang menampilkan status, grafik, alarm, dan penghitung.
4. **Mengirim firmware** secara OTA per potongan dengan kendali laju.
5. **Membuat laporan PDF** dengan satu perintah.

> **Catatan:** Data berasal dari pemutaran ulang himpunan data UCI, **bukan pengukuran gas nyata**.

---

## 2. Arsitektur

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffffff','primaryTextColor':'#000000','primaryBorderColor':'#000000','lineColor':'#000000','secondaryColor':'#ffffff','tertiaryColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#000000','titleColor':'#000000','edgeLabelBackground':'#ffffff'}}}%%
flowchart TB
    subgraph K[" "]
        subgraph EDGE["Edge (Kelas 5A)"]
            ESP["ESP32-S3<br/>Model P3-v1 (replay)"]
        end
        BROKER["HiveMQ Cloud<br/>MQTT/TLS :8883"]
        subgraph PLATFORM["Platform Node.js (Kelas 5C)"]
            SUB["subscriber.js + ingest.js<br/>Validasi dan deduplikasi"]
            DB[("Azure Cosmos DB")]
            WEB["server.js + dasbor.js<br/>Dasbor dan API"]
            OTA["ota.js<br/>Server OTA"]
            PDF["bangun_laporan.js<br/>gnuplot + pdflatex"]
        end
        ESP <--> BROKER
        BROKER --> SUB --> DB
        DB --> WEB
        DB --> PDF
        WEB --> OTA
        OTA <--> BROKER
    end
```

| Berkas | Peran |
|---|---|
| `subscriber.js`, `ingest.js`, `schema.json` | Penerimaan MQTT, validasi, surat mati, dan deduplikasi |
| `server.js`, `dasbor.js`, `public/index.html` | Dasbor dan API |
| `ota.js` | Registri firmware dan kampanye OTA |
| `bangun_laporan.js`, `scripts/`, `plots/`, `tex/` | Rantai pembuatan laporan |
| `start_cloud.js` | Penjalan untuk *hosting* cloud |

### Kontainer Cosmos DB

| Kontainer | Isi | Kunci partisi |
|---|---|---|
| `telemetri` | Data telemetri (unik per `msg_id`) | `/device_id` |
| `kejadian` | Alarm, status, dan pesan OTA (unik per `msg_id`) | `/device_id` |
| `surat_mati` | Pesan yang ditolak | `/device_id` |
| `duplikat` | Catatan pesan ganda | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

---

## 3. Cara Kerja

### 3.1 Penerimaan Data

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffffff','primaryTextColor':'#000000','primaryBorderColor':'#000000','lineColor':'#000000','secondaryColor':'#ffffff','tertiaryColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#000000','titleColor':'#000000','edgeLabelBackground':'#ffffff'}}}%%
flowchart TB
    subgraph K[" "]
        M["Pesan MQTT"] --> T{"Topik<br/>dikenal?"}
        T -- Tidak --> X[("surat_mati")]
        T -- Ya --> S{"Ukuran ≤ 4096 B<br/>dan JSON sah?"}
        S -- Tidak --> X
        S -- Ya --> V{"Versi, device_id,<br/>dan skema cocok?"}
        V -- Tidak --> X
        V -- Ya --> D{"msg_id<br/>sudah ada?"}
        D -- Ya --> DUP[("duplikat")]
        D -- Tidak --> OK[("telemetri / kejadian")]
    end
```

| Kode alasan | Arti |
|---|---|
| `topik_tidak_dikenal` | Akhiran topik tidak ada dalam daftar |
| `muatan_terlalu_besar` | Ukuran muatan lebih dari 4096 byte |
| `json_tidak_sah` | Muatan bukan objek JSON yang sah |
| `versi_tidak_dikenal` | `schema_version` bukan `1.0` |
| `device_id_tidak_cocok` | `device_id` berbeda dengan yang ada di topik |
| `medan_hilang:<nama>` | Medan wajib tidak ada |
| `tipe_numerik_tidak_sah` | Angka dikirim dengan tipe lain |
| `skema` | Pelanggaran skema lainnya |

Jika penyimpanan ke Cosmos DB gagal, pesan ditulis ke `cadangan_pesan.jsonl`.

### 3.2 Pembaruan Firmware (OTA)

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffffff','primaryTextColor':'#000000','primaryBorderColor':'#000000','lineColor':'#000000','actorBkg':'#ffffff','actorBorder':'#000000','actorTextColor':'#000000','actorLineColor':'#000000','signalColor':'#000000','signalTextColor':'#000000','labelBoxBkgColor':'#ffffff','labelBoxBorderColor':'#000000','labelTextColor':'#000000','loopTextColor':'#000000'}}}%%
sequenceDiagram
    actor U as Operator
    participant S as Server OTA
    participant E as ESP32-S3
    rect rgb(255, 255, 255)
        U->>S: Unggah .bin, versi, kode versi
        S->>S: Hitung SHA-256
        U->>S: Luncurkan kampanye
        S->>E: ota/offer (manifes)
        loop Tiap potongan (maks. 2048 byte)
            S->>E: ota/chunk
            E->>S: ota/ack
        end
        E->>S: ota/status (CONFIRMED, FAILED, atau ROLLED_BACK)
    end
```

Aturan pengiriman:
- Paling banyak 4 potongan menunggu konfirmasi, dengan jeda minimal 50 ms.
- Potongan tanpa konfirmasi dikirim ulang (*timeout* 5 detik, maksimum 5 kali).
- Satu perangkat hanya boleh memiliki satu kampanye berjalan.
- Kampanye tanpa kabar lebih dari 15 menit ditandai **mandek**.

### 3.3 Halaman Dasbor

| Halaman | Tautan |
|---|---|
| Armada & Inferensi | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#monitor) |
| Penerimaan & Alarm | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#kesehatan) |
| Kampanye OTA | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#ota) |
| Broker & Basis Data | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#broker) |
| Kontrak & Laporan | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#laporan) |

### 3.4 Status Perangkat

| Status | Arti |
|---|---|
| Daring | Data terakhir diterima paling lama 30 detik yang lalu |
| Luring | Ada pemberitahuan *offline* (LWT) yang lebih baru daripada data |
| Hilang kontak | Perangkat diam tanpa pemberitahuan |

### 3.5 Laporan Otomatis

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffffff','primaryTextColor':'#000000','primaryBorderColor':'#000000','lineColor':'#000000','secondaryColor':'#ffffff','tertiaryColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#000000','titleColor':'#000000','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    subgraph K[" "]
        Q["01_query.js"] --> A["02_aggregate.js<br/>.dat"] --> S["03_stat.js<br/>stat.json"] --> G["gnuplot"] --> N["04_nilai_tex.js<br/>nilai.tex"] --> L["lint_tex.js"] --> P["pdflatex<br/>-no-shell-escape"]
    end
```

---

## 4. Cara Menggunakan

Semua perintah dijalankan dari folder `ingest-cosmos/ingest-cosmos`.

### Perintah Tunggal Laporan

Menjalankan seluruh rantai pembangkit laporan:

```powershell
node bangun_laporan.js
```

Mengompilasi laporan dari sumber `.tex`:

```powershell
[ISI: satu perintah kompilasi beserta nama berkas .tex, sudah diuji pada direktori bersih]
```

### A. Prasyarat
- Node.js
- MiKTeX (`pdflatex`)
- gnuplot

Pastikan semuanya sudah masuk PATH.

### B. Persiapan

```powershell
npm ci
Copy-Item bridge.env.contoh bridge.env
```

Isi `bridge.env` (jangan di-*commit*):

```ini
COSMOS_ENDPOINT=<alamat>
COSMOS_KEY=<kunci>
COSMOS_DATABASE=<nama>
MQTT_URL=mqtts://<broker>:8883
MQTT_USER=<pengguna>
MQTT_PASS=<kata_sandi>
MQTT_TOPIK=iot5/kel15/#
```

Buat kontainer (cukup sekali):

```powershell
node buat_container.js
node buat_ota.js
```

### C. Menjalankan

Buka dua jendela PowerShell, lalu jalankan satu perintah di masing-masing jendela.

Jendela 1:

```powershell
node subscriber.js
```

Jendela 2:

```powershell
node server.js
```

Di Windows, bisa juga dengan mengeklik `jalankan.cmd`.

### D. Menandai Periode Uji dan Membuat Laporan

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/mulai
# biarkan perangkat mengirim data
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
```

Setelah itu, klik **Bangkitkan Laporan** di dasbor. Hasilnya ada di folder `laporan/`. Laporan juga bisa dibuat lewat terminal dengan `node bangun_laporan.js` (periode diambil dari `laporan.config.json`).

### E. OTA
1. Di halaman [**Kampanye OTA**](https://iot-dashboard-production-e1079f8e.up.railway.app/#ota), unggah berkas `.bin` dari 5A beserta versi dan `fw_version_code`.
2. Pilih perangkat, lalu luncurkan kampanye.
3. Pantau sampai statusnya selesai, gagal, atau *rollback*.

### F. Menjalankan di Cloud
Platform dipasang di Railway: https://iot-dashboard-production-e1079f8e.up.railway.app/

- Perintah mulai: `node start_cloud.js`.
- Isi variabel `bridge.env` sebagai *environment variables*, ditambah `DASHBOARD_ADMIN_TOKEN`.
- Kata sandi diminta untuk semua aksi yang mengubah data.
- Pembuatan laporan tidak berjalan di *hosting* tanpa LaTeX dan gnuplot.

### G. Pengujian

```powershell
node test_ingest_kontrak.js
node test_ota_kontrak.js
node test_ota.js
node test_dasbor.js
```

> **Peringatan:** `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

---

## 5. Struktur Repositori

```text
ingest-cosmos/ingest-cosmos/
├── subscriber.js, ingest.js, schema.json    # penerimaan data
├── server.js, dasbor.js, konfig.js          # server dan pengaturan
├── public/index.html                        # dasbor
├── ota.js, buat_ota.js, firmware_store/     # OTA
├── bangun_laporan.js, laporan.config.json   # laporan
├── scripts/, plots/, tex/                   # komponen laporan
├── buat_container.js                        # pembuatan kontainer
├── bukti_*.log, hasil/                      # bukti uji
├── test*.js                                 # pengujian
├── start_cloud.js, jalankan.cmd             # penjalan
└── bridge.env.contoh                        # contoh konfigurasi
```

---

## 6. Identitas, Versi, Bukti, dan Status

### 6.1 Kelompok
**Mata kuliah:** Teknologi IoT, D4 Teknologi Rekayasa Instrumentasi, ITS  
**Dosen:** Ahmad Radhy, S.Si., M.Si.  
**Nama kelompok:** [ISI]  
**Kelas:** 5C · **Nomor kelompok:** 18 · **Pasangan:** 5A Kelompok 15

| Nama | NRP | Pembagian kerja yang sebenarnya |
|---|---|---|
| Rafif Agung Makarim | 2042241066 | [ISI] |
| Aulia Putri Herawati | 2042241061 | [ISI] |
| Sintia Ompusunggu | 2042241113 | [ISI] |

### 6.2 Versi

| Komponen | Versi |
|---|---|
| Node.js | v26.15.1 |
| `@azure/cosmos` / `ajv` / `mqtt` | 4.10.4 / 8.20.0 / 5.18.0 |
| gnuplot | 6.0 patchlevel 5 |
| MiKTeX | 25.12 (pdfTeX 4.23) |
| Basis data | Azure Cosmos DB (layanan terkelola), SDK `@azure/cosmos` 4.10.4 |
| Broker MQTT | HiveMQ Cloud, versi [PERLU VERIFIKASI] |
| Python dan pustaka | Tidak dipakai di platform 5C |
| Crate Rust dan ESP-IDF | Dikerjakan 5A, lihat repo pasangan |

### 6.3 Peta Bukti

| Yang dibuktikan | Berkas | Catatan |
|---|---|---|
| Deduplikasi saat sesi diputus (T-MQTT-04) | `bukti_dedup.log` | 21 dikirim, 15 unik, 6 duplikat; perangkat tiruan |
| Server OTA | `bukti_ota.log` | Perangkat tiruan, bukan ESP32 asli |
| Validasi penerimaan | `test_ingest_kontrak.js` | 15 uji lulus |
| Kontrak OTA | `test_ota_kontrak.js` | 11 uji lulus |

Angka pada laporan otomatis berasal dari `out/stat.json` melalui `out/nilai.tex`. Grafiknya berasal dari `out/dat/*.dat` melalui `plots/*.gp`.

#### Peta Berkas Keluaran ke Tabel dan Gambar Laporan

| Tabel/gambar di laporan | Berkas sumber |
|---|---|
| [ISI: Tabel ...] | `out/stat.json` → `out/nilai.tex` |
| [ISI: Gambar ...] | `out/dat/[ISI].dat` + `plots/[ISI].gp` |

### 6.4 Butir Belum Selesai (Status: Terbuka)
- [ ] Skema masih menolak regresi dengan `label` dan `skor` bernilai null.
- [ ] `state/online`, `ota/status`, dan `ota/ack` belum divalidasi penuh.
- [ ] Surat mati belum menyimpan versi skema yang diharapkan.
- [ ] Statistik latensi ujung ke ujung, kampanye OTA, ketersediaan, dan pembandingan antarperangkat belum ada.
- [ ] Penyaring rentang waktu di dasbor belum ada.
- [ ] OTA dengan ESP32 asli (I3, I4) belum diuji.
- [ ] Uji integrasi I1–I6, berita acara, dan matriks pengujian belum lengkap.
- [ ] Data `synthetic=false` perlu dipastikan memang dikirim oleh papan fisik.
- [ ] Struktur repositori belum mengikuti susunan arsip penyerahan 5C (`platform/`, `laporan_otomatis/`, `hasil/`, `dok/`, `kontrak/`).

### 6.5 Pernyataan `[PERLU VERIFIKASI]`

Daftar ini harus memuat semua penanda yang muncul di laporan.

| Pernyataan | Alasan belum dapat diverifikasi |
|---|---|
| Versi broker HiveMQ Cloud | [ISI: misalnya versi tidak ditampilkan di konsol, setelah dicek] |
| [ISI: penanda lain dari laporan] | [ISI] |

### 6.6 Keamanan dan Kredensial

Kredensial dibaca dari `bridge.env` atau *environment variables*, dan `bridge.env` tercantum di `.gitignore`.

[KONFIRMASI setelah memindai berkas dan riwayat commit: "Arsip ini tidak memuat kredensial, token, maupun kunci privat." Bila pernah ada rahasia ter-commit, ganti rahasianya dan catat kejadiannya di sini.]

### 6.7 Atribusi Data (CC BY 4.0)
J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, DOI `10.24432/C5WP4C`. Tanggal unduh: [ISI].
