# M7: laporan PDF gaya LaTeX dari dashboard

## Pasang sekali (Windows)
1. MiKTeX (https://miktex.org). Saat pertama kali jalan, pilih "Install missing packages on-the-fly: Yes".
2. gnuplot (https://sourceforge.net/projects/gnuplot/), centang "Add to PATH".
3. Tutup lalu buka lagi PowerShell. Cek: `pdflatex --version` dan `gnuplot --version`.

## Pasang berkas
Salin isi zip ini ke folder `ingest-cosmos` (gabungkan, timpa `server.js`). Hasilnya:
`scripts/`, `plots/`, `tex/`, `bangun_laporan.js`, `laporan.config.json`, `test_laporan.js`, `server.js`.
Berkas `bridge.env` / `.env` yang sudah ada tidak berubah. Tidak ada dependensi npm baru.

## Pakai
- Satu perintah: `node bangun_laporan.js`  -> `laporan/laporan-<waktu>.pdf` (+ folder `-sumber` berisi stat.json, nilai.tex, laporan.tex, manifest.json)
- Dari dashboard: buka `http://localhost:3000/api/laporan.pdf` (data nyata) atau `...?synthetic=1` (data sintetis/replay, diberi label). PDF terunduh otomatis; butuh sekitar 10-30 detik.
- Tombol di `public/index.html`: `<a class="btn" href="/api/laporan.pdf" download>Unduh Laporan PDF (LaTeX)</a>`
- Uji tanpa Cosmos: `node test_laporan.js` (data tiruan, 31 pemeriksaan)
- Opsi: `--ketat` gagal bila ada kelompok statistik kosong; `--offline` pakai out/raw yang sudah ada.

## Pengaturan
`laporan.config.json`: kelas, judul, `sintetis`, `mode` (mis. "live"), `dari`/`sampai` (ISO), `nama_gas` (urutan sama dengan array `skor`), `satuan`, `persentil`, `celah_detik`.

## Rantai (tiap langkah punya berkas hasil)
01_query.js (SQL ke Cosmos, saringan synthetic/mode DI KUERI) -> out/raw/*.jsonl + manifest.json (hash)
02_aggregate.js -> out/dat/*.dat -> 03_stat.js -> out/stat.json (6 kelompok: penerimaan, penolakan, perangkat, nilai, latensi, ketersediaan)
-> gnuplot (plots/*.gp, dari .dat) -> 04_nilai_tex.js -> out/nilai.tex + out/tabel_*.tex -> lint_tex.js -> pdflatex -> laporan/*.pdf
Semua angka di PDF datang dari stat.json lewat \nilai{...}; tidak ada angka yang diketik di templat (diperiksa lint).
