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
10. [Butir yang Belum Selesai](#10-butir-yang-belum-selesai)
11. [Pernyataan PERLU VERIFIKASI dan Keterbatasan](#11-pernyataan-perlu-verifikasi-dan-keterbatasan)
12. [Keamanan dan Kredensial](#12-keamanan-dan-kredensial)
13. [Atribusi Data dan Sitasi](#13-atribusi-data-dan-sitasi)

---

## 1. Identitas Kelompok

**Nama kelompok:** [ISI]  
**Kelas:** 5C · **Nomor kelompok:** 18 · **Pasangan:** 5A Kelompok 15  
**Dosen:** Ahmad Radhy, S.Si., M.Si.  
**Departemen:** Teknik Instrumentasi, ITS · Semester Ganjil 2026/2027

[KONFIRMASI: sesuaikan tabel ini dengan kenyataan sebelum dikumpulkan, lalu hapus baris ini.]

| Nama | NRP | Pembagian kerja yang sebenarnya |
|---|---|---|
| Rafif Agung Makarim | 2042241066 | Basis data dan infrastruktur (M1, M4, I6): akun Azure dan Cosmos DB, kontainer dan *unique key* `/msg_id`, indeks, broker HiveMQ Cloud, pengelolaan dan penggantian kredensial, uji ketahanan. |
| Aulia Putri Herawati | 2042241061 | Laporan otomatis dan pengujian (M7, M8): rantai laporan SQL sampai PDF, halaman metadata, uji pencegahan injeksi templat (I5), matriks pengujian, berita acara, dokumentasi. |
| Sintia Ompusunggu | 2042241113 | Penerimaan, dasbor, dan OTA (M2, M3, M5, M6): penerima MQTT dengan validasi, surat mati, dan deduplikasi; bukti dedup; dasbor; server OTA; integrasi dengan 5A (I2, I3, I4); penerapan ke cloud. |

---

## 2. Perintah Tunggal Laporan

Semua perintah dijalankan dari folder `ingest-cosmos/ingest-cosmos`.

Satu perintah menjalankan seluruh rantai laporan (kueri SQL → `.dat` → `stat.json` → gnuplot → `nilai.tex` → pemeriksa angka di `.tex` → `pdflatex` tanpa *shell escape*):

```powershell
node bangun_laporan.js
```

Hasilnya berupa `laporan/laporan-<tanggal>-<jam>.pdf`. Data nyata dan data sintetis tidak pernah dicampur: `LAPORAN_SINTETIS=0` (bawaan) hanya memuat `synthetic=false`, `LAPORAN_SINTETIS=1` hanya memuat `synthetic=true`.

> Periode data saat ini dibaca dari `laporan.config.json` dan penanda siklus (`/api/siklus/mulai` dan `/api/siklus/selesai`). Panduan mewajibkan periode menjadi parameter perintah (status: terbuka, lihat bagian 10).
>
> [KONFIRMASI: perintah di atas sudah diuji pada direktori bersih, yaitu salinan baru repositori tanpa folder `out/` dan `laporan/`.]

---

## 3. Gambaran Umum dan Arsitektur

Kelas 5A menjalankan model di ESP32-S3 untuk memperkirakan kadar **etilena** dan **metana**. Platform 5C tidak menjalankan model, tetapi bertugas untuk:

1. Menerima dan memvalidasi data, serta menyimpan pesan yang ditolak di surat mati.
2. Membuang duplikat melalui kunci unik `device_id` + `msg_id` di basis data.
3. Memantau perangkat melalui dasbor.
4. Mendistribusikan firmware secara OTA.
5. Membuat laporan PDF otomatis.

> **Batas klaim:** Data mode *replay* berasal dari himpunan data UCI, **bukan pengukuran gas nyata**. Pesan dari papan 5A bermode `replay` memakai `synthetic=false` karena dikirim oleh papan fisik; angkanya tidak boleh dibaca sebagai akurasi mengenali gas nyata.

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
| `subscriber.js`, `ingest.js`, `schema.json` | Penerimaan MQTT, validasi, surat mati, deduplikasi |
| `server.js`, `dasbor.js`, `public/index.html` | Dasbor dan API |
| `ota.js` | Registri firmware dan kampanye OTA |
| `bangun_laporan.js`, `scripts/`, `plots/`, `tex/` | Rantai laporan |
| `start_cloud.js` | Penjalan untuk *hosting* cloud |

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

Kotak "Lolos validasi?" memeriksa berurutan: topik dikenal, ukuran paling besar 4096 byte, JSON sah, `schema_version`, `device_id` sama dengan topik, dan skema. Kegagalan di salah satunya masuk ke `surat_mati` dengan kode alasan berikut.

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

Pesan yang ditolak disimpan utuh (byte asli) di `surat_mati` beserta kode alasannya, dan tidak pernah dibuang. Jika penyimpanan ke Cosmos DB gagal, pesan ditulis ke `cadangan_pesan.jsonl` lalu diputar ulang saat basis data kembali.

Tiga penghitung (`diterima`, `ditolak`, `duplikat`) dihitung dari isi basis data, bukan dari memori program.

### 4.2 Penyimpanan (Azure Cosmos DB)

| Kontainer | Isi | Kunci partisi |
|---|---|---|
| `telemetri` | Data telemetri (unik per `msg_id`) | `/device_id` |
| `kejadian` | Alarm, status, pesan OTA (unik per `msg_id`) | `/device_id` |
| `surat_mati` | Pesan yang ditolak | `/device_id` |
| `duplikat` | Catatan pesan ganda | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

Keunikan `device_id` + `msg_id` dijaga oleh kebijakan *unique key* (`/msg_id`) pada kontainer `telemetri` dan `kejadian`, sehingga tetap berlaku walaupun aplikasi dijalankan ulang.

### 4.3 Pembaruan Firmware (OTA)

```mermaid
sequenceDiagram
    Operator->>Server OTA: unggah .bin, luncurkan kampanye
    Server OTA->>ESP32: ota/offer
    loop tiap potongan
        Server OTA->>ESP32: ota/chunk
        ESP32->>Server OTA: ota/ack
    end
    ESP32->>Server OTA: ota/status
```

- Paling banyak 4 potongan menunggu konfirmasi, dengan jeda minimal 50 ms.
- Potongan tanpa konfirmasi dikirim ulang (*timeout* 5 detik, maksimum 5 kali).
- Satu perangkat hanya boleh memiliki satu kampanye berjalan.
- Kampanye tanpa kabar lebih dari 15 menit ditandai **mandek**.
- Nama keadaan menurut kontrak: `IDLE`, `OFFERED`, `DOWNLOADING`, `VERIFYING`, `READY_TO_BOOT`, `REBOOTING`, `SELF_TEST`, `CONFIRMED`, `FAILED`, `ROLLED_BACK`.

**Pembagian hak terbit topik OTA (menurut kontrak v1.0):**

| Topik | Penerbit | QoS |
|---|---|---|
| `ota/offer`, `ota/chunk` | 5C (server OTA) | 1 |
| `ota/status`, `ota/ack` | 5A (perangkat) | 1 |

> [KONFIRMASI: apakah HiveMQ Cloud membatasi hak terbit per topik (ACL) atau masih satu akun bersama. Isi jawabannya di sini.]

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
| Daring | Data terakhir diterima paling lama 30 detik yang lalu (pesan yang dibuang sebagai duplikat tetap dihitung sebagai tanda hidup) |
| Luring | Ada pemberitahuan *offline* (LWT) yang lebih baru daripada data |
| Hilang kontak | Perangkat diam tanpa pemberitahuan |

Kotak **Tampilkan data simulasi** menyaring data berlabel `synthetic=true` dari seluruh tampilan.

### 4.5 Laporan Otomatis

```mermaid
flowchart LR
    A[kueri SQL] --> B[.dat] --> C[stat.json] --> D[nilai.tex] --> E[pdflatex]
    B --> G[gnuplot] --> E
```

Aturan integritas laporan:
- Semua angka di PDF dibaca dari `nilai.tex`, yang dibangkitkan dari `stat.json`. Tidak ada angka yang diketik di `.tex`; `lint_tex.js` menghentikan proses bila ada.
- Judul laporan menyesuaikan mode data (misalnya "DATA PAPAN MODE REPLAY (synthetic = false)") dan memuat peringatan bahwa angkanya bukan akurasi mengenali gas nyata. Bila mode `live` dan `replay` bercampur, labelnya "DATA CAMPURAN MODE".
- Nilai ppm negatif dilaporkan apa adanya dan tidak dipotong.
- Halaman metadata mencatat jendela waktu, filter `synthetic` dan `mode`, jumlah baris mentah, versi perangkat lunak, dan hash SHA-256 untuk `stat.json`, berkas data mentah, kueri SQL, dan konfigurasi.
- Semua jam pada laporan memakai UTC (WIB = UTC+7).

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
# biarkan perangkat mengirim data minimal 30 menit tanpa dimatikan
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
```

Setelah itu klik **Bangkitkan Laporan** di dasbor, atau jalankan `node bangun_laporan.js`. Hasilnya ada di folder `laporan/`. Batas periode tercetak di halaman metadata.

### 5.5 OTA
1. Di halaman **Kampanye OTA**, unggah `.bin` dari 5A beserta versi dan `fw_version_code`.
2. Pilih perangkat, lalu luncurkan kampanye (ukuran potongan 2048).
3. Pantau sampai selesai, gagal, atau *rollback*.

### 5.6 Cloud
- Perintah mulai: `node start_cloud.js`.
- Isi variabel `bridge.env` sebagai *environment variables*, ditambah `DASHBOARD_ADMIN_TOKEN`.
- Kata sandi diminta untuk semua aksi yang mengubah data (unggah firmware, OTA, siklus, laporan).
- Pembuatan laporan tidak berjalan di *hosting* tanpa LaTeX dan gnuplot; laporan dibuat di komputer lokal.
- Firmware yang diunggah ke server cloud tersimpan di disk sementara dan hilang saat server dijalankan ulang.

### 5.7 Pengujian

```powershell
node test_ingest_kontrak.js
node test_ota_kontrak.js
node test_ota.js
node test_dasbor.js
```

> **Peringatan:** `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

Simpan keluaran uji sebagai bukti:

```powershell
node test_ingest_kontrak.js | Tee-Object hasil\test_ingest_kontrak.log
node test_ota_kontrak.js    | Tee-Object hasil\test_ota_kontrak.log
```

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

Target arsip penyerahan `IoT5_5C_18_M[n].zip` (**belum diterapkan**):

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
| Server OTA | `bukti_ota.log` | Sintetis, perangkat tiruan, **bukan ESP32 asli** |
| Validasi penerimaan | `test_ingest_kontrak.js` | 15 uji lulus. [KONFIRMASI: log keluaran sudah disimpan di `hasil/test_ingest_kontrak.log`] |
| Kontrak OTA | `test_ota_kontrak.js` | 11 uji lulus. [KONFIRMASI: log keluaran sudah disimpan di `hasil/test_ota_kontrak.log`] |

### 8.2 Matriks Pengujian 5C

Arti status:
- `LENGKAP`: berkas bukti yang diminta ada di repositori dan sudah diperiksa.
- `BELUM`: bukti belum ada.
- `[KONFIRMASI]`: bukti diperkirakan ada; ubah menjadi `LENGKAP` hanya setelah berkasnya diperiksa (`Test-Path`).

| Kode | Yang diuji | Bukti yang diminta | Status |
|---|---|---|---|
| T-ING-01 s.d. 05 | Penolakan: bukan JSON, versi, medan hilang, ID beda, terlalu besar | `hasil/surat_mati_contoh.csv` | [KONFIRMASI] |
| T-MQTT-04 | Deduplikasi QoS 1 | `bukti_dedup.log` | LENGKAP (15 baris unik tersimpan, 6 duplikat) |
| T-DB-01 | Keunikan di basis data | Definisi skema dan *unique key* | [KONFIRMASI] |
| T-DB-02 | `mode` dan `synthetic` dipakai menyaring | Kueri laporan + `stat.json` | [KONFIRMASI] |
| T-DB-03 | Agregasi berjendela waktu | Berkas kueri + waktu eksekusi | [KONFIRMASI] |
| T-DSH-01 | Tiga keadaan perangkat | Tangkapan dasbor + rekaman | [KONFIRMASI] |
| T-DSH-02 | Versi firmware dari telemetri | Tangkapan dasbor | [KONFIRMASI] |
| T-DSH-03 | Kemajuan OTA dan deteksi mandek | Tangkapan dasbor + rekaman | [KONFIRMASI] |
| T-OTS-01 | Manifes lolos pemeriksaan perangkat | `hasil/registri_firmware.csv` | [KONFIRMASI] |
| T-OTS-02 | Jumlah potongan dan hash konsisten | Keluaran pemotong | [KONFIRMASI] |
| T-OTS-03 | Riwayat kampanye gagal tercatat | `hasil/registri_firmware.csv` | [KONFIRMASI] |
| T-STA-01 | Enam kelompok statistik | `hasil/stat.json` | LENGKAP (halaman metadata: 6 dari 6 terisi) |
| T-STA-02 | Angka PDF cocok dengan `.dat` | Perbandingan tertulis | [KONFIRMASI] |
| T-STA-03 | Uji hipotesis: asumsi, ukuran efek, selang | `dok/laporan.pdf` | [KONFIRMASI] |
| T-REP-01 | Laporan satu perintah | Skrip penjalan | LENGKAP (`node bangun_laporan.js`) |
| T-REP-02 | Dua kali jalan, statistik sama | Dua `stat.json` + hash | [KONFIRMASI] |
| T-REP-03 | Halaman metadata | `hasil/laporan_*.pdf` | LENGKAP (halaman metadata dengan hash pada PDF laporan) |
| T-SEC-01 | Karakter khusus LaTeX | Log pembangkitan + PDF | [KONFIRMASI] |
| T-SEC-02 | Pola perintah *shell* tidak dieksekusi | Log pembangkitan | [KONFIRMASI] |
| T-SEC-03 | `pdflatex` tanpa *shell escape* | Skrip penjalan | LENGKAP (`-no-shell-escape -halt-on-error`) |
| T-SEC-04 | Arsip dan riwayat commit bebas kredensial | Keluaran pemindaian | BELUM (lihat bagian 12) |

### 8.3 Uji Integrasi Bersama 5A

| Kode | Yang diuji | Status |
|---|---|---|
| I1 | Kontrak diperiksa silang | [KONFIRMASI] (kolom "Kelas 5C" pada kedua kontrak masih perlu diisi) |
| I2 | Telemetri papan nyata minimal 30 menit | [KONFIRMASI] (isi dengan periode siklus yang dipakai) |
| I3 | Kampanye OTA berhasil | BELUM (belum diuji dengan ESP32 asli) |
| I4 | Kampanye OTA gagal dan *rollback* | BELUM (belum diuji dengan ESP32 asli) |
| I5 | Laporan PDF atas data papan (mode `replay`) | [KONFIRMASI] (isi dengan nama PDF dan periodenya) |
| I6 | Ketahanan dan pemulihan | [KONFIRMASI] (sisi 5A: lulus menurut berita acara 5A; sisi 5C: LWT tercatat di dasbor) |

---

## 9. Peta Keluaran ke Laporan

| Tabel/gambar di laporan | Berkas sumber |
|---|---|
| Tabel ringkasan penerimaan | `out/stat.json` → `out/nilai.tex` |
| Tabel penolakan menurut kode alasan | `out/stat.json` → `out/nilai.tex` |
| Tabel per perangkat | `out/stat.json` → `out/nilai.tex` |
| Tabel statistik nilai inferensi (etilena dan metana) | `out/stat.json` → `out/nilai.tex` |
| Gambar 1: jumlah pesan per jam | `out/dat/penerimaan.dat` + `plots/[ISI].gp` |
| Gambar 2: nilai inferensi terhadap waktu | `out/dat/inferensi.dat` + `plots/[ISI].gp` |
| Gambar 3: sebaran latensi inferensi | `out/dat/[ISI].dat` + `plots/[ISI].gp` |

---

## 10. Butir yang Belum Selesai

Butir bertanda `[x]` sudah selesai; yang bertanda `[ ]` masih terbuka.

**Penerimaan dan penyimpanan**
- [ ] Skema masih menolak regresi dengan `label` dan `skor` bernilai null (kontrak 5A: `skor` bernilai null untuk regresi, sedangkan firmware saat ini mengirim `skor` dan `nilai`).
- [x] Kode alasan penolakan sudah sama dengan kontrak (`muatan_terlalu_besar`, `device_id_tidak_cocok`, `tipe_numerik_tidak_sah`, dan seterusnya). Bukti: `test_ingest_kontrak.js`.
- [ ] `state/online`, `ota/status`, dan `ota/ack` belum divalidasi penuh (skemanya baru `{"type":"object"}`).
- [ ] Surat mati belum menyimpan versi skema yang diharapkan.
- [ ] Penyaringan `schema_version`, `mode`, dan `synthetic` di kueri laporan belum dibuktikan.

**Dasbor dan OTA**
- [ ] Penyaring rentang waktu di dasbor belum ada.
- [ ] Pembatasan hak terbit `ota/offer` dan `ota/chunk` di broker belum didokumentasikan sebagai ACL (pembagian penerbit menurut kontrak sudah ada di bagian 4.3).
- [ ] OTA dengan ESP32 asli (I3, I4) belum diuji.

**Laporan**
- [ ] Statistik latensi, kampanye OTA, ketersediaan, dan pembandingan antarperangkat belum lengkap (latensi dan ketersediaan sudah ada; kampanye OTA dan pembandingan antarperangkat belum).
- [ ] Periode data belum menjadi parameter perintah.
- [ ] Halaman metadata, hash, dan pernyataan integritas belum diverifikasi.

**Penyerahan**
- [ ] Uji integrasi I1–I6, berita acara, dan matriks pengujian belum lengkap.
- [ ] Dokumen kontrak MQTT dan OTA v1.0 belum tercantum di repositori ini (salin dari repo 5A ke `kontrak/`).
- [ ] Data `synthetic=false` perlu dipastikan berasal dari papan fisik.
- [ ] Struktur arsip belum mengikuti susunan 5C.

---

## 11. Pernyataan PERLU VERIFIKASI dan Keterbatasan

### 11.1 Pernyataan yang perlu diverifikasi

| Pernyataan | Alasan belum dapat diverifikasi |
|---|---|
| Versi broker HiveMQ Cloud | [ISI setelah cek konsol] |
| Versi Azure Cosmos DB | [ISI setelah cek portal] |
| Pembatasan hak terbit topik di broker | [ISI setelah cek konsol HiveMQ] |

### 11.2 Keterbatasan yang diketahui

- **Mode replay.** Seluruh data dari papan bermode `replay` (cuplikan himpunan data UCI). Angka ppm bukan pengukuran gas nyata, dan akurasinya tidak boleh diklaim sebagai akurasi mengenali gas.
- **`msg_id` kembali ke nomor awal setelah papan dihidupkan ulang.** Pesan baru dengan `msg_id` yang sudah pernah tersimpan dibuang sebagai duplikat oleh kunci unik, sampai nomornya melewati nomor tertinggi sebelumnya. Akibatnya awal sesi setelah restart tampak jarang. Dasbor tetap menganggap perangkat daring karena pesan duplikat dihitung sebagai tanda hidup. Usulan ke 5A: `msg_id` dibuat unik lintas restart (misalnya memuat nomor boot).
- **Waktu papan belum sinkron.** Pesan membawa `ts_sync=false` dan `ts` tahun 1970, sehingga seluruh analisis memakai waktu penerimaan di server (`diterima_pada`, UTC).
- **Basis data bersama.** Akun Azure milik salah satu anggota tim. Aplikasi mengakses basis data lewat *endpoint* dan kunci, bukan lewat portal.
- **Cloud paket gratis.** Penjalan di cloud dapat berhenti saat sepi, dan firmware yang diunggah tidak permanen.
- **Server OTA** baru diuji dengan perangkat tiruan (`bukti_ota.log`); uji dengan ESP32 asli (I3, I4) masih terbuka.

---

## 12. Keamanan dan Kredensial

Kredensial dibaca dari `bridge.env` atau *environment variables*, dan `bridge.env` tercantum di `.gitignore`. Aksi yang mengubah data di dasbor cloud dikunci dengan kata sandi admin.

Kunci basis data, kata sandi MQTT, dan token admin pernah terlihat di tangkapan layar selama pengembangan. [KONFIRMASI: ganti seluruhnya setelah penilaian dan catat tanggalnya di sini: kunci Cosmos [ISI tanggal], kata sandi MQTT [ISI tanggal], token admin [ISI tanggal].]

Pemindaian sebelum penyerahan (jalankan di PowerShell dari folder repositori):

```powershell
git log --all --oneline -- bridge.env .env bridge.local.env
Select-String -Path (git ls-files) -Pattern "AccountKey=|COSMOS_KEY=[A-Za-z0-9+/=]{20,}|MQTT_PASS=\S{4,}" -ErrorAction SilentlyContinue
```

Keluarannya harus kosong. [KONFIRMASI setelah memindai berkas dan riwayat commit: "Arsip ini tidak memuat kredensial, token, maupun kunci privat." Bila pernah ada rahasia ter-commit, ganti rahasianya dan catat di sini.]

---

## 13. Atribusi Data dan Sitasi

**Himpunan data:** J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, 2015. DOI: `10.24432/C5WP4C`. Lisensi: CC BY 4.0. Tanggal unduh: [ISI].  
https://archive.ics.uci.edu/dataset/322/gas+sensor+array+under+dynamic+gas+mixtures

**Artikel asal:** J. Fonollosa, S. Sheik, R. Huerta, dan S. Marco, "Reservoir computing compensates slow response of chemosensor arrays exposed to fast varying gas concentrations in continuous monitoring," *Sensors and Actuators B: Chemical*, vol. 215, hlm. 618–629, 2015.
