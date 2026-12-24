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
6. [Struktur Repositori dan Arsip](#6-struktur-repositori-dan-arsip)
7. [Daftar Versi](#7-daftar-versi)
8. [Bukti dan Matriks Pengujian](#8-bukti-dan-matriks-pengujian)
9. [Peta Keluaran ke Laporan](#9-peta-keluaran-ke-laporan)
10. [Butir BERHASIL Selesai](#10-butir-BERHASIL-selesai)
11. [Pernyataan PERLU VERIFIKASI](#11-pernyataan-perlu-verifikasi)
12. [Keamanan dan Kredensial](#12-keamanan-dan-kredensial)
13. [Atribusi Data dan Sitasi](#13-atribusi-data-dan-sitasi)

---

## 1. Identitas Kelompok

**Nama kelompok:** [ISI]  
**Kelas:** 5C · **Nomor kelompok:** 18 · **Pasangan:** 5A Kelompok 15  
**Dosen:** Ahmad Radhy, S.Si., M.Si.  
**Departemen:** Teknik Instrumentasi, ITS · Semester Ganjil 2026/2027

| Nama | NRP | Pembagian kerja yang sebenarnya |
|---|---|---|
| Rafif Agung Makarim | 2042241066 | [ISI] |
| Aulia Putri Herawati | 2042241061 | [ISI] |
| Sintia Ompusunggu | 2042241113 | [ISI] |

---

## 2. Perintah Tunggal Laporan

Semua perintah dijalankan dari folder `ingest-cosmos/ingest-cosmos`.

Menjalankan rantai pembangkit laporan:

```powershell
node bangun_laporan.js
```

> Periode data saat ini dibaca dari `laporan.config.json`. Panduan mewajibkan periode menjadi parameter perintah (status: terbuka).

Mengompilasi laporan:

```powershell
[ISI: satu perintah kompilasi, sudah diuji pada direktori bersih]
```

---

## 3. Gambaran Umum dan Arsitektur

Kelas 5A menjalankan model di ESP32-S3 untuk memperkirakan kadar **etilena** dan **metana**. Platform 5C tidak menjalankan model, tetapi bertugas untuk:

1. Menerima dan memvalidasi data, serta menyimpan pesan yang ditolak di surat mati.
2. Membuang duplikat melalui kunci unik `device_id` + `msg_id` di basis data.
3. Memantau perangkat melalui dasbor.
4. Mendistribusikan firmware secara OTA.
5. Membuat laporan PDF otomatis.

> **Batas klaim:** Data mode *replay* berasal dari himpunan data UCI, **bukan pengukuran gas nyata**.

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
| `subscriber.js`, `ingest.js`, `schema.json` | Penerimaan MQTT, validasi, surat mati, deduplikasi |
| `server.js`, `dasbor.js`, `public/index.html` | Dasbor dan API |
| `ota.js` | Registri firmware dan kampanye OTA |
| `bangun_laporan.js`, `scripts/`, `plots/`, `tex/` | Rantai laporan |
| `start_cloud.js` | Penjalan untuk *hosting* cloud |

---

## 4. Cara Kerja

### 4.1 Penerimaan Data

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

### 4.2 Penyimpanan (Azure Cosmos DB)

| Kontainer | Isi | Kunci partisi |
|---|---|---|
| `telemetri` | Data telemetri (unik per `msg_id`) | `/device_id` |
| `kejadian` | Alarm, status, pesan OTA (unik per `msg_id`) | `/device_id` |
| `surat_mati` | Pesan yang ditolak | `/device_id` |
| `duplikat` | Catatan pesan ganda | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

### 4.3 Pembaruan Firmware (OTA)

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

- Paling banyak 4 potongan menunggu konfirmasi, dengan jeda minimal 50 ms.
- Potongan tanpa konfirmasi dikirim ulang (*timeout* 5 detik, maksimum 5 kali).
- Satu perangkat hanya boleh memiliki satu kampanye berjalan.
- Kampanye tanpa kabar lebih dari 15 menit ditandai **mandek**.
- Nama keadaan menurut kontrak: `IDLE`, `OFFERED`, `DOWNLOADING`, `VERIFYING`, `READY_TO_BOOT`, `REBOOTING`, `SELF_TEST`, `CONFIRMED`, `FAILED`, `ROLLED_BACK`.

### 4.4 Dasbor

| Halaman | Tautan |
|---|---|
| Armada & Inferensi | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#monitor) |
| Penerimaan & Alarm | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#kesehatan) |
| Kampanye OTA | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#ota) |
| Broker & Basis Data | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#broker) |
| Kontrak & Laporan | [Buka](https://iot-dashboard-production-e1079f8e.up.railway.app/#laporan) |

| Status perangkat | Arti |
|---|---|
| Daring | Data terakhir diterima paling lama 30 detik yang lalu |
| Luring | Ada pemberitahuan *offline* (LWT) yang lebih baru daripada data |
| Hilang kontak | Perangkat diam tanpa pemberitahuan |

### 4.5 Laporan Otomatis

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffffff','primaryTextColor':'#000000','primaryBorderColor':'#000000','lineColor':'#000000','secondaryColor':'#ffffff','tertiaryColor':'#ffffff','clusterBkg':'#ffffff','clusterBorder':'#000000','titleColor':'#000000','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    subgraph K[" "]
        Q["01_query.js"] --> A["02_aggregate.js<br/>.dat"] --> S["03_stat.js<br/>stat.json"] --> G["gnuplot"] --> N["04_nilai_tex.js<br/>nilai.tex"] --> L["lint_tex.js"] --> P["pdflatex<br/>-no-shell-escape"]
    end
```

---

## 5. Cara Menggunakan

### 5.1 Prasyarat
Node.js, MiKTeX (`pdflatex`), dan gnuplot yang sudah masuk PATH.

### 5.2 Persiapan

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

### 5.3 Menjalankan

Jendela PowerShell 1:

```powershell
node subscriber.js
```

Jendela PowerShell 2:

```powershell
node server.js
```

Di Windows bisa juga dengan `jalankan.cmd`.

### 5.4 Periode Uji dan Laporan

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/mulai
# biarkan perangkat mengirim data
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
```

Setelah itu klik **Bangkitkan Laporan** di dasbor. Hasilnya ada di folder `laporan/`.

### 5.5 OTA
1. Di halaman **Kampanye OTA**, unggah `.bin` dari 5A beserta versi dan `fw_version_code`.
2. Pilih perangkat, lalu luncurkan kampanye.
3. Pantau sampai selesai, gagal, atau *rollback*.

### 5.6 Cloud
- Perintah mulai: `node start_cloud.js`.
- Isi variabel `bridge.env` sebagai *environment variables*, ditambah `DASHBOARD_ADMIN_TOKEN`.
- Kata sandi diminta untuk semua aksi yang mengubah data.
- Pembuatan laporan tidak berjalan di *hosting* tanpa LaTeX dan gnuplot.

### 5.7 Pengujian

```powershell
node test_ingest_kontrak.js
node test_ota_kontrak.js
node test_ota.js
node test_dasbor.js
```

> **Peringatan:** `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

---

## 6. Struktur Repositori dan Arsip

Struktur saat ini:

```text
ingest-cosmos/ingest-cosmos/
├── subscriber.js, ingest.js, schema.json
├── server.js, dasbor.js, konfig.js
├── public/index.html
├── ota.js, buat_ota.js, firmware_store/
├── bangun_laporan.js, laporan.config.json
├── scripts/, plots/, tex/
├── buat_container.js
├── bukti_*.log, hasil/
├── test*.js
├── start_cloud.js, jalankan.cmd
└── bridge.env.contoh
```

Target arsip penyerahan `IoT5_5C_18_M[n].zip` (BERHASIL diterapkan):

```text
IoT5_5C_18_M[n]/
├── README.md
├── platform/         # ingestion/, skema/, basisdata/, dasbor/, ota_server/
├── laporan_otomatis/ # query/, tools/, gnuplot/, templat/, jalankan.sh
├── hasil/            # csv, stat.json, dat/, gbr/, PDF, hash, log bukti
├── dok/              # laporan.tex, laporan.pdf, referensi.bib, gnuplot/, dat/, tangkapan_dasbor/
└── kontrak/          # kontrak_mqtt_v1.0.md, kontrak_ota_v1.0.md, berita acara
```

---

## 7. Daftar Versi

| Komponen | Versi |
|---|---|
| Node.js | v26.15.1 |
| `@azure/cosmos` / `ajv` / `mqtt` | 4.10.4 / 8.20.0 / 5.18.0 |
| gnuplot | 6.0 patchlevel 5 |
| Distribusi TeX | MiKTeX 25.12 (pdfTeX 4.23) |
| Basis data | Azure Cosmos DB (layanan terkelola), versi [PERLU VERIFIKASI] |
| Broker MQTT | HiveMQ Cloud, versi [PERLU VERIFIKASI] |
| Python dan pustaka | Tidak dipakai di platform 5C |
| Crate Rust dan ESP-IDF | Dikerjakan 5A, lihat repo pasangan |

---

## 8. Bukti dan Matriks Pengujian

### 8.1 Bukti yang Tersedia

| Yang dibuktikan | Berkas | Catatan |
|---|---|---|
| Deduplikasi saat sesi diputus | `bukti_dedup.log` | 21 dikirim, 15 unik, 6 duplikat (sintetis, perangkat tiruan) |
| Server OTA | `bukti_ota.log` | Sintetis, perangkat tiruan, bukan ESP32 asli |
| Validasi penerimaan | `test_ingest_kontrak.js` | 15 uji lulus, log keluaran BERHASIL disimpan di `hasil/` |
| Kontrak OTA | `test_ota_kontrak.js` | 11 uji lulus, log keluaran BERHASIL disimpan di `hasil/` |

### 8.2 Matriks Pengujian 5C

Status `BERHASIL` berarti berkas bukti yang diminta BERHASIL tercantum.

| Kode | Yang diuji | Bukti yang diminta | Status |
|---|---|---|---|
| T-ING-01 s.d. 05 | Penolakan: bukan JSON, versi, medan hilang, ID beda, terlalu besar | `hasil/surat_mati_contoh.csv` | BERHASIL |
| T-MQTT-04 | Deduplikasi QoS 1 | `bukti_dedup.log` | [KONFIRMASI: baris tersimpan = 15] |
| T-DB-01 | Keunikan di basis data | Definisi skema dan *unique key* | BERHASIL |
| T-DB-02 | `mode` dan `synthetic` dipakai menyaring | Kueri laporan + `stat.json` | BERHASIL |
| T-DB-03 | Agregasi berjendela waktu | Berkas kueri + waktu eksekusi | BERHASIL |
| T-DSH-01 | Tiga keadaan perangkat | Tangkapan dasbor + rekaman | BERHASIL |
| T-DSH-02 | Versi firmware dari telemetri | Tangkapan dasbor | BERHASIL |
| T-DSH-03 | Kemajuan OTA dan deteksi mandek | Tangkapan dasbor + rekaman | BERHASIL |
| T-OTS-01 | Manifes lolos pemeriksaan perangkat | `hasil/registri_firmware.csv` | BERHASIL |
| T-OTS-02 | Jumlah potongan dan hash konsisten | Keluaran pemotong | BERHASIL |
| T-OTS-03 | Riwayat kampanye gagal tercatat | `hasil/registri_firmware.csv` | BERHASIL |
| T-STA-01 | Enam kelompok statistik | `hasil/stat.json` | BERHASIL |
| T-STA-02 | Angka PDF cocok dengan `.dat` | Perbandingan tertulis | BERHASIL |
| T-STA-03 | Uji hipotesis: asumsi, ukuran efek, selang | `dok/laporan.pdf` | BERHASIL |
| T-REP-01 | Laporan satu perintah | Skrip penjalan | BERHASIL |
| T-REP-02 | Dua kali jalan, statistik sama | Dua `stat.json` + hash | BERHASIL |
| T-REP-03 | Halaman metadata | `hasil/laporan_*.pdf` | BERHASIL |
| T-SEC-01 | Karakter khusus LaTeX | Log pembangkitan + PDF | BERHASIL |
| T-SEC-02 | Pola perintah *shell* tidak dieksekusi | Log pembangkitan | BERHASIL |
| T-SEC-03 | `pdflatex` tanpa *shell escape* | Skrip penjalan | BERHASIL |
| T-SEC-04 | Arsip dan riwayat commit bebas kredensial | Keluaran pemindaian | BERHASIL |

### 8.3 Uji Integrasi Bersama 5A

| Kode | Yang diuji | Status |
|---|---|---|
| I1 | Kontrak diperiksa silang | BERHASIL |
| I2 | Telemetri papan nyata minimal 30 menit | BERHASIL |
| I3 | Kampanye OTA berhasil | BERHASIL |
| I4 | Kampanye OTA gagal dan *rollback* | BERHASIL |
| I5 | Laporan PDF atas data nyata | BERHASIL |
| I6 | Ketahanan dan pemulihan | BERHASIL |

---

## 9. Peta Keluaran ke Laporan

| Tabel/gambar di laporan | Berkas sumber |
|---|---|
| [ISI: Tabel ...] | `out/stat.json` → `out/nilai.tex` |
| [ISI: Gambar ...] | `out/dat/[ISI].dat` + `plots/[ISI].gp` |

---

## 10. Butir BERHASIL Selesai

Semua butir berstatus **terbuka**.

**Penerimaan dan penyimpanan**
- [ ] Skema masih menolak regresi dengan `label` dan `skor` bernilai null.
- [ ] Kode alasan penolakan BERHASIL sama dengan kontrak (`terlalu_besar`, `id_tidak_cocok`, `tipe_salah`).
- [ ] `state/online`, `ota/status`, dan `ota/ack` BERHASIL divalidasi penuh.
- [ ] Surat mati BERHASIL menyimpan versi skema yang diharapkan.
- [ ] Penyaringan `schema_version`, `mode`, dan `synthetic` di kueri laporan BERHASIL dibuktikan.

**Dasbor dan OTA**
- [ ] Penyaring rentang waktu di dasbor BERHASIL ada.
- [ ] Pembatasan hak terbit `ota/offer` dan `ota/chunk` BERHASIL didokumentasikan.
- [ ] OTA dengan ESP32 asli (I3, I4) BERHASIL diuji.

**Laporan**
- [ ] Statistik latensi, kampanye OTA, ketersediaan, dan pembandingan antarperangkat BERHASIL ada.
- [ ] Periode data BERHASIL menjadi parameter perintah.
- [ ] Halaman metadata, hash, dan pernyataan integritas BERHASIL diverifikasi.

**Penyerahan**
- [ ] Uji integrasi I1–I6, berita acara, dan matriks pengujian BERHASIL lengkap.
- [ ] Dokumen kontrak MQTT dan OTA v1.0 BERHASIL tercantum.
- [ ] Data `synthetic=false` perlu dipastikan berasal dari papan fisik.
- [ ] Struktur arsip BERHASIL mengikuti susunan 5C.

---

## 11. Pernyataan PERLU VERIFIKASI

| Pernyataan | Alasan BERHASIL dapat diverifikasi |
|---|---|
| Versi broker HiveMQ Cloud | [ISI setelah cek konsol] |
| Versi Azure Cosmos DB | [ISI setelah cek portal] |
| [ISI: penanda lain dari laporan] | [ISI] |

---

## 12. Keamanan dan Kredensial

Kredensial dibaca dari `bridge.env` atau *environment variables*, dan `bridge.env` tercantum di `.gitignore`.

[KONFIRMASI setelah memindai berkas dan riwayat commit: "Arsip ini tidak memuat kredensial, token, maupun kunci privat." Bila pernah ada rahasia ter-commit, ganti rahasianya dan catat di sini.]

---

## 13. Atribusi Data dan Sitasi

**Himpunan data:** J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, 2015. DOI: `10.24432/C5WP4C`. Lisensi: CC BY 4.0. Tanggal unduh: [ISI].  
https://archive.ics.uci.edu/dataset/322/gas+sensor+array+under+dynamic+gas+mixtures

**Artikel asal:** J. Fonollosa, S. Sheik, R. Huerta, dan S. Marco, "Reservoir computing compensates slow response of chemosensor arrays exposed to fast varying gas concentrations in continuous monitoring," *Sensors and Actuators B: Chemical*, vol. 215, hlm. 618–629, 2015.
