# E-Nose Cloud 5C

*Sisi cloud untuk hidung elektronik ESP32-S3 milik Kelas 5A: menerima pesan, menyimpannya dengan rapi, menampilkannya, memperbarui firmware dari jauh, dan menulis laporannya sendiri.*

![node](https://img.shields.io/badge/node.js-v26-339933?style=flat-square)
![broker](https://img.shields.io/badge/broker-HiveMQ%20Cloud-6f42c1?style=flat-square)
![db](https://img.shields.io/badge/db-Azure%20Cosmos%20DB-0078D4?style=flat-square)
![host](https://img.shields.io/badge/host-Railway-111111?style=flat-square)
![laporan](https://img.shields.io/badge/laporan-gnuplot%20%2B%20pdflatex-0B7285?style=flat-square)

**Teknologi IoT, Semester Ganjil 2026/2027 · Departemen Teknik Instrumentasi, Fakultas Vokasi, ITS**
Kelas 5C Kelompok 18, berpasangan dengan Kelas 5A Kelompok 15 · Dosen: Ahmad Radhy, S.Si., M.Si.

| Anggota | NRP |
| :--- | :---: |
| Rafif Agung Makarim | `2042241066` |
| Aulia Putri Herawati | `2042241061` |
| Sintia Ompusunggu | `2042241113` |

Dasbor langsung: <https://iot-dashboard-production-e1079f8e.up.railway.app/>
Repo pasangan (5A): <https://github.com/Bymgrama/IOT_5A_Kelompok-15_P3>

---

## Navigasi

| Ingin tahu | Lompat ke |
| :--- | :--- |
| Sistem ini sebenarnya apa | [Sekilas](#sekilas) |
| Apa yang terjadi pada satu pesan | [Perjalanan Satu Pesan](#perjalanan-satu-pesan) |
| Bagaimana bagian-bagiannya terhubung | [Peta Sistem](#peta-sistem) |
| Apa saja alat yang dipakai | [Perkakas](#perkakas) |
| Angka apa yang sudah didapat | [Angka dari Lapangan](#angka-dari-lapangan) |
| Masalah apa yang ditemukan di jalan | [Temuan Selama Pengerjaan](#temuan-selama-pengerjaan) |
| Tampilan sistemnya | [Galeri](#galeri) |
| Letak setiap berkas | [Peta Folder](#peta-folder) |
| Cara menyalakan | [Menyalakan Sistem](#menyalakan-sistem) |
| Janji dengan 5A | [Perjanjian dengan 5A](#perjanjian-dengan-5a) |
| Apa yang sudah dan belum teruji | [Papan Status](#papan-status) |
| Batas yang kami akui | [Batas yang Kami Akui](#batas-yang-kami-akui) |
| Siapa mengerjakan apa | [Siapa Mengerjakan Apa](#siapa-mengerjakan-apa) |
| Keamanan kredensial | [Menjaga Rahasia](#menjaga-rahasia) |

---

## Sekilas

Kelas 5A menanamkan model **P3-v1** di ESP32-S3 untuk memperkirakan kadar **etilena** dan **metana** (satuan ppm). Papan bekerja dalam **mode replay** memakai himpunan data UCI D3, lalu melaporkan hasilnya lewat MQTT. Kelas 5C, yaitu repo ini, membangun semua yang ada di seberang broker.

> **Pagar klaim.** Data berasal dari putar ulang himpunan data UCI, **bukan pengukuran gas nyata**. Angka ppm di repo ini tidak boleh dibaca sebagai kemampuan mengenali gas di lapangan.

Ada empat pegangan yang kami jaga dari awal sampai akhir:

1. **Tidak ada pesan yang hilang.** Pesan yang ditolak disimpan utuh di tabel surat mati beserta alasannya.
2. **Setiap data berlabel.** `synthetic` dan `mode` bisa dipakai menyaring data di basis data, dasbor, dan laporan.
3. **Angka di PDF punya satu sumber.** Semuanya dibaca dari `nilai.tex` yang dibangkitkan dari `stat.json`. Tidak ada angka yang diketik tangan di berkas `.tex`.
4. **Pesan kembar tidak menggandakan data.** QoS 1 boleh mengirim ulang, basis data yang menjaga keunikannya.

Skema pesan (`schema.json`) adalah kesepakatan dengan 5A. Platform ini hanya **membacanya** dan tidak pernah mengubahnya.

---

## Perjalanan Satu Pesan

Cara paling mudah memahami sistem ini adalah mengikuti satu pesan dari papan sampai ke halaman PDF.

1. **Papan menerbitkan.** ESP32-S3 selesai menghitung satu inferensi, lalu menerbitkan JSON ke `iot5/kel15/esp32-enose-01/telemetry/inference` dengan QoS 1.
2. **Broker meneruskan.** HiveMQ Cloud menerima lewat TLS port 8883 dan menyalurkannya ke `subscriber.js`.
3. **Pemeriksaan berlapis.** Topiknya dikenal? Ukurannya tidak lebih dari 4096 byte? JSON-nya sah? `schema_version` benar? `device_id` di isi pesan sama dengan di topik? Skemanya terpenuhi? Satu saja gagal, pesan langsung ke surat mati dengan satu kode alasan, misalnya `medan_hilang:skor`.
4. **Pemeriksaan kembar.** Pesan yang lolos mencoba masuk ke `telemetri`. Kalau pasangan `device_id` + `msg_id` sudah ada, Cosmos DB menjawab 409 dan pesan dicatat ke `duplikat`. Isinya tidak ditimpa.
5. **Penyimpanan.** Pesan yang baru dan sah tersimpan di `telemetri`. Kalau Cosmos DB sedang tidak terjangkau, pesan ditulis ke `cadangan_pesan.jsonl` dan diputar ulang saat basis data kembali.
6. **Dasbor menyapa.** Dasbor membaca basis data dan menentukan keadaan perangkat: daring, luring, atau hilang kontak.
7. **Laporan merangkum.** `node bangun_laporan.js` menarik data, menghitung statistik ke `stat.json`, menggambar grafik dengan gnuplot, menulis `nilai.tex`, lalu `pdflatex` menyusun PDF.
8. **Jejak tercatat.** Halaman metadata PDF memuat jendela waktu, filter, jumlah baris mentah, dan hash SHA-256 sehingga siapa pun bisa memeriksa dari mana angkanya datang.

Pesan yang ditolak di langkah 3 tidak berhenti di situ. Ia tetap ada di `surat_mati` dan ikut dihitung di laporan.

---

## Peta Sistem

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

**Jalur masuk pesan**

```mermaid
flowchart TD
    A[Pesan MQTT] --> B{Lolos validasi?}
    B -- tidak --> C[(surat_mati)]
    B -- ya --> D{msg_id sudah ada?}
    D -- ya --> E[(duplikat)]
    D -- tidak --> F[(telemetri / kejadian)]
```

**Jalur pembaruan firmware**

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

Aturan main OTA: paling banyak 4 potongan menunggu konfirmasi, jeda antarkiriman minimal 50 ms, tiap potongan menunggu 5 detik sebelum dikirim ulang (maksimum 5 kali). Satu perangkat hanya boleh punya satu kampanye berjalan. Kampanye yang diam lebih dari 15 menit ditandai **mandek**.

**Jalur laporan**

```mermaid
flowchart LR
    A[kueri SQL] --> B[.dat] --> C[stat.json] --> D[nilai.tex] --> E[pdflatex]
    B --> G[gnuplot] --> E
```

---

## Perkakas

| Kebutuhan | Yang dipakai | Versi |
| :--- | :--- | :--- |
| Bahasa dan runtime | Node.js | v26.15.1 |
| Pesan | HiveMQ Cloud, MQTT TLS 8883, paket `mqtt` | 5.18.0 |
| Pemeriksa skema | `ajv` | 8.20.0 |
| Penyimpanan | Azure Cosmos DB, paket `@azure/cosmos` | 4.10.4 |
| Dasbor | `server.js`, `dasbor.js`, `public/index.html` | |
| Hosting | Railway, `node start_cloud.js` | |
| Grafik | gnuplot | 6.0 patchlevel 5 |
| Penyusun PDF | MiKTeX (pdfTeX) | 25.12 (4.23) |
| Python | tidak dipakai di sisi 5C | |

---

## Angka dari Lapangan

**Data papan 5A, perangkat `esp32-enose-01`** (sumber: laporan otomatis `laporan-20261221-023959.pdf`, mode *replay*, `synthetic = false`)

| Yang diukur | Hasil |
| :--- | :--- |
| Telemetri tersimpan | 555 |
| Pesan ditolak | 0 |
| Pesan kembar tercatat | 24 (142 baris mentah, 118 di antaranya di luar populasi laporan) |
| Rentang pesan (UTC) | 01:41:30 sampai 02:39:35 |
| Sampel inferensi etilena / metana | 470 / 470 |
| Nilai ppm negatif etilena / metana | 59 / 118, dilaporkan apa adanya dan tidak dipotong |
| Waktu inferensi di papan: median / p95 / maksimum | 259 µs / 261,55 µs / 463 µs |

> Pada laporan ini jendela waktu belum dibatasi, sehingga halaman metadata menulis "tanpa batas bawah sampai tanpa batas atas". Angka akan diganti setelah laporan dengan jendela terukur dibuat. [KONFIRMASI: perbarui tabel ini sesudah laporan baru]

**Bukti penyaring kembar** (`bukti_dedup.log`, perangkat tiruan dengan `synthetic=true`)

| Langkah | Hasil |
| :--- | :--- |
| Dikirim | nomor 1 sampai 10, sesi diputus paksa, lalu nomor 5 sampai 10 dikirim ulang bersama 11 sampai 15 (total 21 pesan) |
| Tersimpan unik | 15 |
| Dibuang sebagai kembar | 6 |
| Putusan skrip | LULUS |

**Pengujian otomatis**

| Berkas | Jumlah uji | Hasil |
| :--- | :---: | :---: |
| `test_ingest_kontrak.js` | 15 | lulus |
| `test_ota_kontrak.js` | 11 | lulus |
| `test_ota.js` (perangkat tiruan) | seluruh asersi | lulus |

---

## Temuan Selama Pengerjaan

Beberapa hal baru kelihatan setelah sistem benar-benar berjalan dengan papan. Kami mencatatnya karena semuanya memengaruhi cara membaca data.

**Nomor pesan kembali ke nol setelah papan restart.** Pesan baru memakai `msg_id` yang sudah pernah tersimpan, sehingga dibuang sebagai kembar. Jumlah kembar di dasbor naik dari 5 ke 79 lalu 84, dan awal setiap sesi tampak jarang. Akibat di dasbor kami perbaiki dengan menghitung pesan kembar sebagai tanda perangkat hidup. Akarnya ada di sisi papan, jadi usulan kami ke 5A: `msg_id` dibuat unik lintas restart, misalnya dengan menyertakan nomor boot.

**Jam papan tidak bisa dipercaya.** Pesan membawa `ts_sync=false` dan `ts` tahun 1970. Seluruh analisis memakai waktu terima di server (`diterima_pada`, UTC), dan jam di laporan dalam UTC (WIB = UTC + 7).

**Periode laporan perlu dibatasi dengan sengaja.** Laporan pertama tanpa batas waktu menyerap semua data yang pernah masuk. Karena itu kami menambah penanda siklus (`/api/siklus/mulai` dan `/api/siklus/selesai`), dan batasnya tercetak di halaman metadata.

**Server OTA butuh bukti yang tidak bergantung pada papan.** Untuk itu kami membuat perangkat tiruan di `test_ota.js` yang menjalankan seluruh alur dan menulis `bukti_ota.log`. Ini bukti server, bukan bukti papan.

---

## Galeri

> Gambar hanya memperlihatkan antarmuka. Seluruh angka statistik berasal dari berkas data dan gnuplot.

[KONFIRMASI: taruh gambar di `docs/gambar/` dengan nama persis seperti di bawah, lalu hapus baris ini.]

**Dasbor, perangkat daring dengan nilai inferensi**
![armada daring](docs/gambar/01_dasbor_armada_daring.png)

**Dasbor, perangkat hilang kontak**
![hilang kontak](docs/gambar/02_dasbor_hilang_kontak.png)

**Dasbor, halaman penerimaan dan alarm**
![penerimaan](docs/gambar/03_dasbor_penerimaan.png)

**Dasbor, registri firmware dan kampanye OTA**
![ota](docs/gambar/04_dasbor_ota_registri.png)

**Terminal, bukti penyaring kembar lulus**
![dedup](docs/gambar/05_terminal_bukti_dedup.png)

**Terminal, uji kontrak penerimaan dan OTA lulus**
![uji kontrak](docs/gambar/06_terminal_uji_kontrak.png)

**Cosmos DB, isi kontainer `telemetri`**
![cosmos telemetri](docs/gambar/07_cosmos_telemetri.png)

**Cosmos DB, isi kontainer `surat_mati`**
![cosmos surat mati](docs/gambar/08_cosmos_surat_mati.png)

**Laporan PDF, halaman statistik dan grafik**
![laporan statistik](docs/gambar/09_laporan_statistik.png)

**Laporan PDF, halaman metadata dan hash**
![laporan metadata](docs/gambar/10_laporan_metadata.png)

**Railway, layanan berstatus aktif**
![railway](docs/gambar/11_railway_aktif.png)

---

## Peta Folder

```text
ingest-cosmos/
├── README.md
│
├── subscriber.js            # menerima pesan dari broker
├── ingest.js                # validasi, surat mati, deduplikasi, penyimpanan
├── schema.json              # skema kesepakatan dengan 5A (hanya dibaca)
├── konfig.js                # pembaca konfigurasi
├── buat_container.js        # membuat kontainer Cosmos DB
│
├── server.js                # dasbor dan API
├── dasbor.js                # logika keadaan perangkat
├── public/                  # halaman web dasbor
│
├── ota.js                   # kampanye dan state machine OTA
├── buat_ota.js              # kontainer firmware dan kampanye
├── firmware_store/          # berkas .bin yang diunggah (tidak di-commit)
│
├── bangun_laporan.js        # satu perintah untuk seluruh laporan
├── laporan.config.json
├── scripts/                 # 01_query ... 04_nilai_tex, lint_tex
├── plots/                   # skrip gnuplot
├── tex/                     # templat LaTeX
├── laporan/                 # PDF hasil
├── hasil/                   # log dan bukti uji
│
├── bukti_dedup.js           # pembuktian deduplikasi
├── test_*.js                # pengujian
├── start_cloud.js           # penjalan untuk Railway
├── jalankan.cmd             # penjalan untuk Windows
└── bridge.env.contoh        # templat kredensial, tanpa rahasia
```

Kontainer di Cosmos DB:

| Kontainer | Isi | Kunci partisi |
| :--- | :--- | :--- |
| `telemetri` | Data telemetri, unik per `msg_id` | `/device_id` |
| `kejadian` | Alarm, status, pesan OTA, unik per `msg_id` | `/device_id` |
| `surat_mati` | Pesan ditolak beserta kode alasan | `/device_id` |
| `duplikat` | Catatan pesan kembar | `/device_id` |
| `firmware` | Registri firmware | `/versi` |
| `kampanye_ota` | Riwayat kampanye | `/device_id` |

---

## Menyalakan Sistem

Semua perintah dijalankan di **Windows PowerShell**, di dalam folder `ingest-cosmos/ingest-cosmos`. Perlu Node.js, MiKTeX (`pdflatex`), dan gnuplot yang sudah ada di PATH.

**Langkah 1. Siapkan kredensial**

```powershell
npm ci
Copy-Item bridge.env.contoh bridge.env
```

Isi `bridge.env`, jangan pernah di-commit:

```ini
COSMOS_ENDPOINT=<alamat>
COSMOS_KEY=<kunci>
COSMOS_DATABASE=<nama>
MQTT_URL=mqtts://<broker>:8883
MQTT_USER=<pengguna>
MQTT_PASS=<kata_sandi>
MQTT_TOPIK=iot5/kel15/#
```

**Langkah 2. Buat kontainer (sekali saja)**

```powershell
node buat_container.js
node buat_ota.js
```

**Langkah 3. Nyalakan penerima dan dasbor**, masing-masing di jendela PowerShell sendiri:

```powershell
node subscriber.js
```

```powershell
node server.js
```

Dasbor terbuka di `http://localhost:3000`.

**Langkah 4. Ambil data satu periode lalu buat laporan**

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/mulai
# biarkan papan mengirim minimal 30 menit tanpa dimatikan
Invoke-RestMethod -Method Post http://localhost:3000/api/siklus/selesai
node bangun_laporan.js
```

Hasilnya `laporan/laporan-<tanggal>-<jam>.pdf`. Data nyata dan data sintetis tidak pernah dicampur: `LAPORAN_SINTETIS=0` (bawaan) hanya memuat `synthetic=false`, `LAPORAN_SINTETIS=1` hanya memuat `synthetic=true`.

**Langkah 5. Coba OTA**

1. Buka halaman **Kampanye OTA**.
2. Unggah `.bin` dari 5A bersama versi dan `fw_version_code` yang benar dari mereka.
3. Pilih perangkat, luncurkan, lalu pantau sampai CONFIRMED, FAILED, atau ROLLED_BACK.

**Langkah 6. Jalankan pengujian**

```powershell
node test_ingest_kontrak.js | Tee-Object hasil\test_ingest_kontrak.log
node test_ota_kontrak.js    | Tee-Object hasil\test_ota_kontrak.log
node test_ota.js
node test_dasbor.js
```

> `test_laporan.js` menghapus folder `laporan/` dan `out/`. Jalankan hanya di salinan repo.

**Naik ke cloud (Railway)**

- Perintah mulai: `node start_cloud.js`.
- Isi variabel lingkungan: `COSMOS_ENDPOINT`, `COSMOS_KEY`, `COSMOS_DATABASE`, `MQTT_URL`, `MQTT_USER`, `MQTT_PASS`, `MQTT_TOPIK`, `DASHBOARD_ADMIN_TOKEN`. Nilainya tidak boleh diawali spasi.
- Aksi yang mengubah data (unggah firmware, OTA, siklus, laporan) meminta kata sandi: nama pengguna bebas, kata sandinya `DASHBOARD_ADMIN_TOKEN`.
- PDF laporan dibuat di komputer lokal karena server hosting tidak memiliki LaTeX dan gnuplot.
- Firmware yang diunggah ke server cloud hilang ketika server dijalankan ulang.

---

## Perjanjian dengan 5A

Awalan topik `iot5/kel15`, perangkat `esp32-enose-01`. Dokumen lengkapnya ada di repo 5A: `kontrak/kontrak_mqtt_v1.0.md` dan `kontrak/kontrak_ota_v1.0.md`.

| Arah | Topik | QoS | Isi |
| :--- | :--- | :---: | :--- |
| 5A ke 5C | `<device_id>/telemetry/inference` | 1 | Hasil inferensi etilena dan metana |
| 5A ke 5C | `<device_id>/state/online` | 1 | Daring, luring, LWT |
| 5A ke 5C | `<device_id>/ota/status` | 1 | Keadaan OTA |
| 5A ke 5C | `<device_id>/ota/ack` | 1 | Konfirmasi tiap potongan |
| 5C ke 5A | `<device_id>/ota/offer` | 1 | Manifes firmware |
| 5C ke 5A | `<device_id>/ota/chunk` | 1 | Potongan firmware (base64 dan SHA-256) |

[KONFIRMASI: cocokkan daftar ini dengan `kontrak_mqtt_v1.0.md`, tambahkan topik lain bila ada.]

**Sepuluh keadaan OTA:** `IDLE`, `OFFERED`, `DOWNLOADING`, `VERIFYING`, `READY_TO_BOOT`, `REBOOTING`, `SELF_TEST`, `CONFIRMED`, `FAILED`, `ROLLED_BACK`.

**Manifes** memuat `campaign_id`, `fw_version`, `fw_version_code`, `fw_sha256`, `fw_size_byte`, `chunk_size_byte` (2048), `chunk_count`, `min_fw_version_code`, `allow_downgrade`, dan batas waktu. **Potongan** memuat `seq`, `total`, `data` (base64), dan `chunk_sha256`. Slot firmware 3 MiB dan berkas harus berformat `.bin`.

**Kode alasan surat mati**

| Kode | Arti |
| :--- | :--- |
| `topik_tidak_dikenal` | Akhiran topik tidak ada dalam daftar |
| `muatan_terlalu_besar` | Lebih dari 4096 byte |
| `json_tidak_sah` | Bukan objek JSON yang sah |
| `versi_tidak_dikenal` | `schema_version` bukan `1.0` |
| `device_id_tidak_cocok` | `device_id` berbeda dengan yang ada di topik |
| `medan_hilang:<nama>` | Medan wajib tidak ada |
| `tipe_numerik_tidak_sah` | Angka dikirim dengan tipe lain |
| `skema` | Pelanggaran skema lainnya |

Status dokumen: [KONFIRMASI: kolom "Kelas 5C" di kedua kontrak masih perlu diisi 18, lalu ditandatangani kedua kelas.]

---

## Papan Status

Arti penanda:
- **LENGKAP**: berkas bukti ada di repo dan sudah diperiksa.
- **BELUM**: bukti belum ada.
- **[KONFIRMASI]**: bukti diperkirakan ada; ubah menjadi LENGKAP hanya setelah `Test-Path` membuktikannya.

**Uji bersama 5A**

| Kode | Yang diuji | Status |
| :--- | :--- | :---: |
| I1 | Kontrak diperiksa silang | [KONFIRMASI] |
| I2 | Telemetri papan nyata minimal 30 menit | [KONFIRMASI] |
| I3 | Kampanye OTA sampai CONFIRMED | BELUM |
| I4 | Kampanye OTA gagal sampai ROLLED_BACK | BELUM |
| I5 | Laporan PDF dari data papan (mode `replay`) | [KONFIRMASI] |
| I6 | Ketahanan dan pemulihan | [KONFIRMASI] |

**Matriks uji 5C**

| Kode | Yang diuji | Status |
| :--- | :--- | :---: |
| T-ING-01 s.d. 05 | Penolakan: bukan JSON, versi, medan hilang, ID beda, terlalu besar | [KONFIRMASI] |
| T-MQTT-04 | Deduplikasi QoS 1 | LENGKAP (`bukti_dedup.log`) |
| T-DB-01 s.d. 03 | Keunikan, penyaring `mode` dan `synthetic`, agregasi berjendela | [KONFIRMASI] |
| T-DSH-01 s.d. 03 | Tiga keadaan, versi firmware, kemajuan OTA | [KONFIRMASI] |
| T-OTS-01 s.d. 03 | Manifes, potongan, riwayat kampanye gagal | [KONFIRMASI] |
| T-STA-01 | Enam kelompok statistik | LENGKAP (halaman metadata) |
| T-STA-02, 03 | Angka PDF cocok dengan `.dat`, uji hipotesis | [KONFIRMASI] |
| T-REP-01 | Laporan satu perintah | LENGKAP (`node bangun_laporan.js`) |
| T-REP-02 | Dua kali jalan, statistik sama | [KONFIRMASI] |
| T-REP-03 | Halaman metadata | LENGKAP |
| T-SEC-01, 02 | Karakter khusus LaTeX, pola perintah *shell* | [KONFIRMASI] |
| T-SEC-03 | `pdflatex` tanpa *shell escape* | LENGKAP (`-no-shell-escape -halt-on-error`) |
| T-SEC-04 | Arsip dan riwayat commit bebas kredensial | BELUM |

**Yang masih terbuka**

- [ ] Uji OTA dengan ESP32 asli (I3 dan I4), termasuk firmware yang sengaja gagal di tahap SELF_TEST.
- [ ] Periode data menjadi parameter perintah laporan.
- [ ] Laporan dengan jendela waktu bersih (dua batas waktu tercetak di metadata).
- [ ] Bukti uji injeksi templat LaTeX disimpan di `hasil/`.
- [ ] Penyaring rentang waktu di dasbor.
- [ ] Dokumentasi pembatasan hak terbit topik OTA di broker (ACL).
- [ ] Salinan kontrak dan berita acara di folder `kontrak/`.
- [ ] Susunan arsip penyerahan disesuaikan dengan format 5C.
- [x] Kode alasan penolakan sama dengan kontrak (`test_ingest_kontrak.js`).
- [x] Bukti deduplikasi (`bukti_dedup.log`).

---

## Batas yang Kami Akui

- **Mode replay.** Angka ppm berasal dari cuplikan himpunan data UCI, bukan pengukuran gas nyata.
- **Nomor pesan terulang setelah restart papan.** Dijelaskan di [Temuan Selama Pengerjaan](#temuan-selama-pengerjaan).
- **Jam papan belum sinkron.** Seluruh analisis memakai waktu terima server dalam UTC.
- **Akun Azure dipakai bersama.** Pemiliknya satu anggota tim; aplikasi masuk lewat *endpoint* dan kunci, bukan lewat portal.
- **Hosting gratis.** Layanan bisa berhenti saat sepi, dan firmware yang diunggah tidak permanen.
- **OTA baru teruji dengan perangkat tiruan.** Uji dengan ESP32 asli belum dilakukan.
- **Versi layanan.** Versi HiveMQ Cloud dan Azure Cosmos DB [ISI setelah dicek di konsol masing-masing].

---

## Siapa Mengerjakan Apa

[KONFIRMASI: ini usulan. Sesuaikan dengan kenyataan, bahas bersama, lalu hapus baris ini. Setiap anggota harus bisa menjelaskan bagiannya saat sidang.]

| Anggota | Tanggung jawab |
| :--- | :--- |
| Rafif Agung Makarim | Basis data dan infrastruktur (M1, M4, I6): akun Azure dan Cosmos DB, kontainer dan *unique key*, broker HiveMQ Cloud, penggantian kredensial, uji ketahanan |
| Aulia Putri Herawati | Laporan otomatis dan pengujian (M7, M8): rantai SQL sampai PDF, halaman metadata, uji injeksi templat, matriks pengujian, berita acara |
| Sintia Ompusunggu | Penerimaan, dasbor, OTA (M2, M3, M5, M6): penerima MQTT, surat mati, deduplikasi, dasbor, server OTA, integrasi dengan 5A, deploy cloud |

---

## Menjaga Rahasia

Repo ini tidak menyimpan kunci Cosmos DB, kata sandi MQTT, token admin, maupun berkas `.env`. Semuanya dibaca dari `bridge.env` lokal atau dari variabel lingkungan di Railway. Berkas `bridge.env`, `.env`, `bridge.local.env`, `firmware_store`, dan `out` masuk `.gitignore`; yang di-commit hanya templat `bridge.env.contoh`.

Pemindaian sebelum penyerahan (keluarannya harus kosong):

```powershell
git log --all --oneline -- bridge.env .env bridge.local.env
Select-String -Path (git ls-files) -Pattern "AccountKey=|COSMOS_KEY=[A-Za-z0-9+/=]{20,}|MQTT_PASS=\S{4,}" -ErrorAction SilentlyContinue
```

Penggantian kredensial setelah penilaian: kunci Cosmos [ISI tanggal], kata sandi MQTT [ISI tanggal], token admin [ISI tanggal].

---

## Sumber Data

J. Fonollosa, *Gas Sensor Array Under Dynamic Gas Mixtures*, UCI Machine Learning Repository, 2015. DOI `10.24432/C5WP4C`, lisensi CC BY 4.0. Tanggal unduh: [ISI].
<https://archive.ics.uci.edu/dataset/322/gas+sensor+array+under+dynamic+gas+mixtures>

Artikel asal: J. Fonollosa, S. Sheik, R. Huerta, dan S. Marco, "Reservoir computing compensates slow response of chemosensor arrays exposed to fast varying gas concentrations in continuous monitoring," *Sensors and Actuators B: Chemical*, vol. 215, hlm. 618 sampai 629, 2015.
