<div align="center">

# Platform Cloud IoT E-Nose

### Penerimaan Data, Dasbor, Server OTA, dan Laporan Otomatis untuk ESP32-S3 (5A)

![node](https://img.shields.io/badge/node.js-v26-339933)
![mqtt](https://img.shields.io/badge/mqtt-HiveMQ%20Cloud%20TLS%208883-purple)
![cosmos](https://img.shields.io/badge/database-Azure%20Cosmos%20DB-0078D4)
![railway](https://img.shields.io/badge/cloud-Railway-black)
![report](https://img.shields.io/badge/laporan-gnuplot%20%2B%20pdflatex-0B7285)

**Proyek Teknologi IoT: Kelas 5C Kelompok 18 &amp; Kelas 5A Kelompok 15**<br>
Departemen Teknik Instrumentasi, Fakultas Vokasi, ITS

| Nama | Kelas | NRP |
| :--- | :---: | :---: |
| Rafif Agung Makarim | 5C | `2042241066` |
| Aulia Putri Herawati | 5C | `2042241061` |
| Sintia Ompusunggu | 5C | `2042241113` |

Dosen Pengampu: **Ahmad Radhy, S.Si., M.Si.**

[**Live Dashboard**](https://iot-dashboard-production-e1079f8e.up.railway.app/) &nbsp;·&nbsp;
[**Repo Kelas 5A (ESP32)**](https://github.com/Bymgrama/IOT_5A_Kelompok-15_P3) &nbsp;·&nbsp;
[**Laporan PDF**](hasil/)

</div>

---

## Daftar Isi

- [Overview](#overview)
- [Arsitektur Sistem](#arsitektur-sistem)
- [Fitur Utama](#fitur-utama)
- [Technology Stack](#technology-stack)
- [Hasil Utama](#hasil-utama)
- [Screenshots](#screenshots)
- [Struktur Repository](#struktur-repository)
- [Cara Menjalankan](#cara-menjalankan)
- [Kontrak MQTT dan OTA v1.0](#kontrak-mqtt-dan-ota-v10)
- [Status Pengujian dan Butir Terbuka](#status-pengujian-dan-butir-terbuka)
- [Keterbatasan yang Diketahui](#keterbatasan-yang-diketahui)
- [Pembagian Kerja](#pembagian-kerja)
- [Kebijakan Kredensial](#kebijakan-kredensial)
- [Atribusi Data](#atribusi-data)

---

## Overview

Proyek ini menggabungkan dua sisi dari satu sistem IoT:

- **Kelas 5A (edge):** menjalankan model **P3-v1** (regresi kadar **etilena** dan **metana** dalam ppm) pada ESP32-S3 dengan firmware Rust. Papan bekerja dalam **mode replay** memakai himpunan data UCI D3, lalu mengirim hasil inferensi lewat MQTT dan menerima pembaruan firmware (OTA).
- **Kelas 5C (cloud, repo ini):** menerima pesan dari broker, memvalidasinya, menyimpan ke basis data, menampilkan dasbor, mengirim firmware OTA, dan membuat laporan PDF otomatis.

Kedua kelas hanya terhubung lewat broker MQTT dan mengikuti **kontrak MQTT dan OTA v1.0** yang disepakati bersama. Isi skema pesan (`schema.json`) adalah kesepakatan dengan 5A dan **tidak diubah oleh platform ini**; kode hanya membacanya.

> **Batas klaim.** Data berasal dari mode *replay* himpunan data UCI, **bukan pengukuran gas nyata**. Angka ppm tidak boleh dibaca sebagai akurasi mengenali gas di lapangan.

Empat kriteria yang dijaga platform ini:

1. Pesan yang ditolak tidak pernah hilang (disimpan di tabel surat mati beserta alasannya).
2. Label `synthetic` dan `mode` bisa dipakai menyaring data dari ujung ke ujung (basis data, dasbor, laporan).
3. Semua angka di PDF berasal dari `nilai.tex` yang dibangkitkan dari `stat.json`; tidak ada angka yang diketik tangan di berkas `.tex`.
4. Pesan ganda (QoS 1) tidak menggandakan data.

---

## Arsitektur Sistem

### Alur keseluruhan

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

### Jalur penerimaan pesan

```mermaid
flowchart TD
    A[Pesan MQTT] --> B{Lolos validasi?}
    B -- tidak --> C[(surat_mati)]
    B -- ya --> D{msg_id sudah ada?}
    D -- ya --> E[(duplikat)]
    D -- tidak --> F[(telemetri / kejadian)]
```

Kotak "Lolos validasi?" memeriksa berurutan: topik dikenal, ukuran paling besar 4096 byte, JSON sah, `schema_version`, `device_id` sama dengan topik, lalu skema.

### Jalur OTA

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

### Jalur laporan

```mermaid
flowchart LR
    A[kueri SQL] --> B[.dat] --> C[stat.json] --> D[nilai.tex] --> E[pdflatex]
    B --> G[gnuplot] --> E
```

---

## Fitur Utama

| Bagian | Fitur |
| :--- | :--- |
| Penerimaan | Validasi berlapis (topik, ukuran, JSON, versi, `device_id`, skema) dengan kode alasan penolakan yang sama dengan kontrak 5A |
| Penerimaan | Surat mati: pesan ditolak disimpan utuh (byte asli) beserta kode alasannya |
| Penerimaan | Deduplikasi QoS 1 lewat kunci unik `msg_id` di basis data, sehingga tetap berlaku walau program dijalankan ulang |
| Penerimaan | Cadangan lokal `cadangan_pesan.jsonl` bila Cosmos DB tidak terjangkau, diputar ulang saat basis data kembali |
| Penerimaan | Penghitung `diterima`, `ditolak`, `duplikat` dihitung dari isi basis data, bukan dari memori program |
| Dasbor | Tiga keadaan perangkat (daring, luring, hilang kontak), versi firmware, nilai inferensi, alarm |
| Dasbor | Kotak "Tampilkan data simulasi" menyaring `synthetic=true` dari seluruh tampilan |
| Dasbor | Pesan yang dibuang sebagai duplikat tetap dihitung sebagai tanda perangkat hidup |
| OTA | Registri firmware, manifes, potongan 2048 byte dengan konfirmasi per potongan (`ota/ack`) |
| OTA | Jendela 4 potongan, jeda minimal 50 ms, *timeout* 5 detik, ulang maksimum 5 kali |
| OTA | Satu perangkat hanya boleh punya satu kampanye berjalan; kampanye tanpa kabar lebih dari 15 menit ditandai mandek |
| OTA | Sepuluh keadaan sesuai kontrak: IDLE, OFFERED, DOWNLOADING, VERIFYING, READY_TO_BOOT, REBOOTING, SELF_TEST, CONFIRMED, FAILED, ROLLED_BACK |
| Laporan | Satu perintah `node bangun_laporan.js` dari kueri SQL sampai PDF |
| Laporan | `pdflatex` dijalankan tanpa *shell escape*; `lint_tex.js` menghentikan proses bila ada angka diketik di `.tex` |
| Laporan | Halaman metadata: jendela waktu, filter `synthetic` dan `mode`, jumlah baris mentah, versi perangkat lunak, hash SHA-256 |
| Keamanan | Aksi yang mengubah data di dasbor cloud dikunci dengan kata sandi admin |

---

## Technology Stack

| Lapisan | Teknologi |
| :--- | :--- |
| Runtime | Node.js v26.15.1 |
| Broker | HiveMQ Cloud, MQTT TLS port 8883 |
| Klien MQTT | `mqtt` 5.18.0 |
| Validasi | `ajv` 8.20.0 (JSON Schema) |
| Basis data | Azure Cosmos DB, SDK `@azure/cosmos` 4.10.4 |
| Dasbor | Node.js (`server.js`, `dasbor.js`) dan halaman web `public/index.html` |
| Cloud | Railway (`node start_cloud.js`) |
| Laporan | gnuplot 6.0 patchlevel 5, MiKTeX 25.12 (pdfTeX 4.23) |
| Python | Tidak dipakai di platform 5C |

---

## Hasil Utama

Sumber: laporan otomatis `laporan-20261221-023959.pdf` (data papan 5A, mode *replay*, `synthetic = false`) dan berkas bukti di repo ini.

**Penerimaan data, perangkat `esp32-enose-01`**

| Metrik | Nilai |
| :--- | :--- |
| Telemetri tersimpan | 555 |
| Pesan ditolak | 0 |
| Pesan duplikat tercatat | 24 (142 baris duplikat mentah, 118 di luar populasi laporan) |
| Pesan pertama / terakhir (UTC) | 01:41:30 / 02:39:35 |
| Sampel inferensi etilena / metana | 470 / 470 |
| Nilai ppm negatif etilena / metana | 59 / 118 (dilaporkan apa adanya, tidak dipotong) |
| Latensi inferensi di papan: median / p95 / maks | 259 µs / 261,55 µs / 463 µs |

> Catatan: pada laporan ini jendela waktu belum dibatasi (periode siklus belum diterapkan). Laporan dengan jendela terukur akan menggantikan angka di atas. [KONFIRMASI: perbarui tabel ini setelah laporan baru dibuat]

**Bukti deduplikasi (`bukti_dedup.log`, perangkat tiruan)**

| Metrik | Nilai |
| :--- | :--- |
| Pesan dikirim | 21 (nomor 1–10, lalu 5–10 dikirim ulang, lalu 11–15) |
| Tersimpan unik | 15 |
| Dibuang sebagai duplikat | 6 |
| Kesimpulan skrip | LULUS |

**Pengujian otomatis**

| Berkas | Jumlah uji | Hasil |
| :--- | :---: | :---: |
| `test_ingest_kontrak.js` | 15 | lulus |
| `test_ota_kontrak.js` | 11 | lulus |
| `test_ota.js` (perangkat tiruan, `bukti_ota.log`) | semua asersi | lulus |

---

## Screenshots

> Screenshot hanya bukti tampilan. Seluruh angka statistik di laporan berasal dari berkas data dan gnuplot.

[KONFIRMASI: simpan tangkapan layar di `docs/tangkapan_dasbor/` dengan nama berikut, lalu hapus baris ini.]

**1. Dasbor: perangkat daring dan nilai inferensi**

![Dasbor](docs/tangkapan_dasbor/01_dasbor_daring.png)

**2. Dasbor: perangkat hilang kontak**

![Hilang kontak](docs/tangkapan_dasbor/02_hilang_kontak.png)

**3. Dasbor: kampanye OTA dan registri firmware**

![OTA](docs/tangkapan_dasbor/03_ota.png)

**4. Dasbor: halaman Penerimaan dan Alarm**

![Penerimaan](docs/tangkapan_dasbor/04_penerimaan.png)

**5. Laporan PDF otomatis dan halaman metadata**

![Laporan](docs/tangkapan_dasbor/05_laporan_metadata.png)

**6. Cosmos DB: isi kontainer `telemetri`**

![Cosmos](docs/tangkapan_dasbor/06_cosmos_telemetri.png)

---

## Struktur Repository

```text
ingest-cosmos/
├── README.md
├── subscriber.js, ingest.js, schema.json   # penerimaan, validasi, surat mati, dedup
├── konfig.js, buat_container.js            # konfigurasi dan pembuatan kontainer
├── server.js, dasbor.js, public/           # dasbor dan API
├── ota.js, buat_ota.js, firmware_store/    # server OTA dan registri firmware
├── bangun_laporan.js, laporan.config.json  # laporan otomatis (satu perintah)
├── scripts/                                # 01_query … 04_nilai_tex, lint_tex
├── plots/, tex/                            # skrip gnuplot dan templat LaTeX
├── laporan/, hasil/                        # keluaran PDF dan bukti uji
├── bukti_dedup.js, bukti_dedup.log         # bukti deduplikasi
├── bukti_ota.log                           # bukti OTA (perangkat tiruan)
├── test_*.js                               # pengujian
├── start_cloud.js, jalankan.cmd            # penjalan untuk cloud dan Windows
└── bridge.env.contoh                       # templat kredensial (tanpa rahasia)
```

Kontainer Cosmos DB:

| Kontainer | Isi | Kunci partisi |
| :--- | :--- | :--- |
| `telemetri` | Data telemetri (unik per `msg_id`) | `/device_id` |
| `kejadian` | Alarm, status, pesan OTA (unik per `msg_id`) | `/device_id` |
| `surat_mati` | Pesan yang ditolak beserta kode alasan | `/device_id` |
| `duplikat` | Catatan pesan ganda | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

---

## Cara Menjalankan

Prasyarat: Node.js, MiKTeX (`pdflatex`), dan gnuplot yang sudah masuk PATH. Semua perintah dijalankan di **Windows PowerShell** dari folder `ingest-cosmos/ingest-cosmos`.

**1. Persiapan**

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

**2. Jalankan penerima dan dasbor** (dua jendela PowerShell)

```powershell
node subscriber.js
```

```powershell
node server.js
```

Dasbor terbuka di `http://localhost:3000`.

**3. Periode uji dan laporan**

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/mulai
# biarkan perangkat mengirim data minimal 30 menit tanpa dimatikan
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
node bangun_laporan.js
```

Hasil ada di `laporan/laporan-<tanggal>-<jam>.pdf`. Mode data: `LAPORAN_SINTETIS=0` (bawaan) hanya memuat `synthetic=false`, `LAPORAN_SINTETIS=1` hanya memuat `synthetic=true`. Dua jenis data itu tidak pernah dicampur.

**4. OTA**

1. Buka halaman **Kampanye OTA** di dasbor.
2. Unggah `.bin` dari 5A beserta versi dan `fw_version_code` yang benar dari 5A.
3. Pilih perangkat, luncurkan kampanye, lalu pantau sampai selesai, gagal, atau *rollback*.

**5. Pengujian**

```powershell
node test_ingest_kontrak.js | Tee-Object hasil\test_ingest_kontrak.log
node test_ota_kontrak.js    | Tee-Object hasil\test_ota_kontrak.log
node test_ota.js
node test_dasbor.js
```

> `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya pada salinan repo.

**6. Deploy ke cloud (Railway)**

- Perintah mulai: `node start_cloud.js`.
- Isi variabel lingkungan: `COSMOS_ENDPOINT`, `COSMOS_KEY`, `COSMOS_DATABASE`, `MQTT_URL`, `MQTT_USER`, `MQTT_PASS`, `MQTT_TOPIK`, `DASHBOARD_ADMIN_TOKEN`. Nilai tidak boleh diawali spasi.
- Semua aksi yang mengubah data (unggah firmware, OTA, siklus, laporan) meminta kata sandi: nama pengguna bebas, kata sandinya `DASHBOARD_ADMIN_TOKEN`.
- Pembuatan laporan PDF dilakukan di komputer lokal karena hosting tidak memiliki LaTeX dan gnuplot.
- Firmware yang diunggah ke server cloud tersimpan di disk sementara dan hilang saat server dijalankan ulang.

---

## Kontrak MQTT dan OTA v1.0

Awalan topik: `iot5/kel15`. Perangkat: `esp32-enose-01`. Dokumen lengkap ada di repo 5A: `kontrak/kontrak_mqtt_v1.0.md` dan `kontrak/kontrak_ota_v1.0.md`.

| Arah | Topik | QoS | Isi |
| :--- | :--- | :---: | :--- |
| 5A → 5C | `<device_id>/telemetry/inference` | 1 | Hasil inferensi (etilena, metana dalam ppm) |
| 5A → 5C | `<device_id>/state/online` | 1 | Status daring, luring, LWT |
| 5A → 5C | `<device_id>/ota/status` | 1 | Keadaan OTA |
| 5A → 5C | `<device_id>/ota/ack` | 1 | Konfirmasi tiap potongan |
| 5C → 5A | `<device_id>/ota/offer` | 1 | Manifes firmware |
| 5C → 5A | `<device_id>/ota/chunk` | 1 | Potongan firmware (base64 + SHA-256) |

[KONFIRMASI: cocokkan daftar topik dengan `kontrak_mqtt_v1.0.md`, tambahkan topik telemetri atau alarm lain bila ada.]

Kode alasan surat mati:

| Kode alasan | Arti |
| :--- | :--- |
| `topik_tidak_dikenal` | Akhiran topik tidak ada dalam daftar |
| `muatan_terlalu_besar` | Ukuran muatan lebih dari 4096 byte |
| `json_tidak_sah` | Muatan bukan objek JSON yang sah |
| `versi_tidak_dikenal` | `schema_version` bukan `1.0` |
| `device_id_tidak_cocok` | `device_id` berbeda dengan yang ada di topik |
| `medan_hilang:<nama>` | Medan wajib tidak ada |
| `tipe_numerik_tidak_sah` | Angka dikirim dengan tipe lain |
| `skema` | Pelanggaran skema lainnya |

Manifes OTA memuat `campaign_id`, `fw_version`, `fw_version_code`, `fw_sha256`, `fw_size_byte`, `chunk_size_byte` (2048), `chunk_count`, `min_fw_version_code`, `allow_downgrade`, dan batas waktu. Potongan memuat `seq`, `total`, `data` (base64), dan `chunk_sha256`. Ukuran slot firmware 3 MiB dan berkas harus berformat `.bin`.

Status kontrak: [KONFIRMASI: kolom "Kelas 5C" pada kedua kontrak masih perlu diisi 18, lalu ditandatangani kedua kelas.]

---

## Status Pengujian dan Butir Terbuka

Arti status:
- `LENGKAP`: berkas bukti ada di repositori dan sudah diperiksa.
- `BELUM`: bukti belum ada.
- `[KONFIRMASI]`: ubah menjadi `LENGKAP` hanya setelah berkasnya diperiksa dengan `Test-Path`.

**Uji integrasi bersama 5A**

| Kode | Yang diuji | Status |
| :--- | :--- | :---: |
| I1 | Kontrak diperiksa silang | [KONFIRMASI] |
| I2 | Telemetri papan nyata minimal 30 menit | [KONFIRMASI] |
| I3 | Kampanye OTA sampai CONFIRMED | BELUM |
| I4 | Kampanye OTA gagal sampai ROLLED_BACK | BELUM |
| I5 | Laporan PDF atas data papan (mode `replay`) | [KONFIRMASI] |
| I6 | Ketahanan dan pemulihan | [KONFIRMASI] |

**Matriks uji 5C**

| Kode | Yang diuji | Status |
| :--- | :--- | :---: |
| T-ING-01 s.d. 05 | Penolakan: bukan JSON, versi, medan hilang, ID beda, terlalu besar | [KONFIRMASI] |
| T-MQTT-04 | Deduplikasi QoS 1 | LENGKAP (`bukti_dedup.log`) |
| T-DB-01 s.d. 03 | Keunikan, penyaringan `mode`/`synthetic`, agregasi berjendela | [KONFIRMASI] |
| T-DSH-01 s.d. 03 | Tiga keadaan, versi firmware, kemajuan OTA | [KONFIRMASI] |
| T-OTS-01 s.d. 03 | Manifes, potongan, riwayat kampanye gagal | [KONFIRMASI] |
| T-STA-01 | Enam kelompok statistik | LENGKAP (halaman metadata laporan) |
| T-STA-02, 03 | Angka PDF cocok dengan `.dat`; uji hipotesis | [KONFIRMASI] |
| T-REP-01 | Laporan satu perintah | LENGKAP (`node bangun_laporan.js`) |
| T-REP-02 | Dua kali jalan, statistik sama | [KONFIRMASI] |
| T-REP-03 | Halaman metadata | LENGKAP |
| T-SEC-01, 02 | Karakter khusus LaTeX dan pola perintah *shell* | [KONFIRMASI] |
| T-SEC-03 | `pdflatex` tanpa *shell escape* | LENGKAP (`-no-shell-escape -halt-on-error`) |
| T-SEC-04 | Arsip dan riwayat commit bebas kredensial | BELUM |

**Butir terbuka**

- [ ] Uji OTA dengan ESP32 asli (I3 dan I4), termasuk firmware yang sengaja gagal di tahap SELF_TEST.
- [ ] Periode data dijadikan parameter perintah laporan.
- [ ] Laporan dengan jendela waktu bersih (dua batas waktu tercetak di halaman metadata).
- [ ] Bukti uji injeksi templat LaTeX (T-SEC-01, 02) disimpan di `hasil/`.
- [ ] Penyaring rentang waktu di dasbor.
- [ ] Dokumentasi pembatasan hak terbit topik OTA di broker (ACL).
- [ ] Salinan kontrak v1.0 dan berita acara ditaruh di `kontrak/`.
- [ ] Susunan arsip penyerahan disesuaikan dengan format 5C.
- [x] Kode alasan penolakan sama dengan kontrak (`test_ingest_kontrak.js`).
- [x] Bukti deduplikasi (`bukti_dedup.log`).

---

## Keterbatasan yang Diketahui

- **Mode replay.** Data berasal dari cuplikan himpunan data UCI, bukan pengukuran gas nyata.
- **`msg_id` kembali ke nomor awal setelah papan dihidupkan ulang.** Pesan baru dengan `msg_id` yang pernah tersimpan dibuang sebagai duplikat, sampai nomornya melewati nomor tertinggi sebelumnya. Awal sesi setelah restart karenanya tampak jarang. Dasbor tetap menganggap perangkat daring karena pesan duplikat dihitung sebagai tanda hidup. Usulan ke 5A: buat `msg_id` unik lintas restart, misalnya dengan nomor boot.
- **Waktu papan belum sinkron.** Pesan membawa `ts_sync=false` dan `ts` tahun 1970, sehingga analisis memakai waktu penerimaan di server (`diterima_pada`, UTC). Semua jam di laporan dalam UTC (WIB = UTC+7).
- **Basis data bersama.** Akun Azure dimiliki satu anggota tim; aplikasi mengaksesnya lewat *endpoint* dan kunci.
- **Cloud paket gratis.** Penjalan dapat berhenti saat sepi, dan firmware yang diunggah tidak permanen.
- **OTA** baru diuji dengan perangkat tiruan (`bukti_ota.log`); belum dengan ESP32 asli.

---

## Pembagian Kerja

[KONFIRMASI: ini usulan. Sesuaikan dengan kenyataan, bahas dengan anggota lain, lalu hapus baris ini. Setiap anggota harus bisa menjelaskan bagiannya saat sidang.]

| Nama | Tanggung jawab |
| :--- | :--- |
| Rafif Agung Makarim | Basis data dan infrastruktur (M1, M4, I6): akun Azure dan Cosmos DB, kontainer dan *unique key*, broker HiveMQ Cloud, pengelolaan dan penggantian kredensial, uji ketahanan |
| Aulia Putri Herawati | Laporan otomatis dan pengujian (M7, M8): rantai SQL sampai PDF, halaman metadata, uji injeksi templat, matriks pengujian, berita acara |
| Sintia Ompusunggu | Penerimaan, dasbor, OTA (M2, M3, M5, M6): penerima MQTT, surat mati, dedup, bukti dedup, dasbor, server OTA, integrasi dengan 5A, deploy cloud |

---

## Kebijakan Kredensial

Repository ini **tidak** menyimpan kunci Cosmos DB, kata sandi MQTT, token admin, atau berkas `.env`. Kredensial dibaca dari `bridge.env` lokal (diabaikan `.gitignore`, bersama `.env`, `bridge.local.env`, `firmware_store`, dan `out`) dan dari variabel lingkungan di Railway. Yang di-commit hanya templat `bridge.env.contoh`.

Pemindaian sebelum penyerahan (keluarannya harus kosong):

```powershell
git log --all --oneline -- bridge.env .env bridge.local.env
Select-String -Path (git ls-files) -Pattern "AccountKey=|COSMOS_KEY=[A-Za-z0-9+/=]{20,}|MQTT_PASS=\S{4,}" -ErrorAction SilentlyContinue
```

Penggantian kredensial setelah penilaian: kunci Cosmos [ISI tanggal], kata sandi MQTT [ISI tanggal], token admin [ISI tanggal].

---

## Atribusi Data

**Himpunan data:** J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, 2015. DOI `10.24432/C5WP4C`. Lisensi CC BY 4.0. Tanggal unduh: [ISI].
https://archive.ics.uci.edu/dataset/322/gas+sensor+array+under+dynamic+gas+mixtures

<div align="center">

**Live Dashboard:** [Platform Cloud IoT E-Nose, Kelas 5C](https://iot-dashboard-production-e1079f8e.up.railway.app/)

Kelas 5C Kelompok 18 &amp; Kelas 5A Kelompok 15 · Teknologi IoT, Semester Ganjil 2026/2027

</div>
