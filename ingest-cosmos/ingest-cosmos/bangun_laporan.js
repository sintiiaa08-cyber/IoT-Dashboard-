'use strict';
// SATU PERINTAH: node bangun_laporan.js
// Rantai: kueri SQL -> .dat -> stat.json -> gnuplot -> nilai.tex -> lint -> pdflatex -> laporan/laporan-<waktu>.pdf
// Opsi: --offline = pakai out/raw yang sudah ada (tanpa Cosmos); --ketat = gagal bila ada kelompok statistik kosong
// Env:  LAPORAN_SINTETIS=1|0 menimpa isi laporan.config.json
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const L = require('./scripts/lib');

const args = new Set(process.argv.slice(2));
const ROOT = L.ROOT;

function jalan(cmd, argumen, label) {
  const r = spawnSync(cmd, argumen, { cwd: ROOT, stdio: 'inherit' });
  if (r.error) throw new Error(`${label}: tidak bisa menjalankan "${cmd}" (${r.error.code || r.error.message}). Pastikan terpasang dan ada di PATH.`);
  if (r.status !== 0) throw new Error(`${label} gagal (kode ${r.status})`);
}
const adaAlat = (c) => !spawnSync(c, ['--version'], { stdio: 'ignore' }).error;

function bangun({ offline = false, ketat = false } = {}) {
  const kurang = ['gnuplot', 'pdflatex'].filter((c) => !adaAlat(c));
  if (kurang.length) throw new Error(`Alat belum terpasang atau tidak ada di PATH: ${kurang.join(', ')}. Pasang MiKTeX (pdflatex) dan gnuplot, lalu buka ulang terminal.`);
  if (offline && !fs.existsSync(L.p('out', 'raw', 'manifest.json'))) throw new Error('--offline butuh out/raw/manifest.json (jalankan sekali tanpa --offline).');
  const konfig = L.muatKonfig();
  for (const n of ['dat', 'plots', 'stat.json', 'nilai.tex', 'tabel_penolakan.tex', 'tabel_perangkat.tex', 'tabel_perangkat_waktu.tex', 'tabel_nilai.tex', 'laporan.pdf', 'laporan.log', 'laporan.aux', ...(offline ? [] : ['raw'])])
    fs.rmSync(L.p('out', n), { recursive: true, force: true });
  fs.mkdirSync(L.p('out', 'plots'), { recursive: true });
  const node = process.execPath;

  if (!offline) jalan(node, ['scripts/01_query.js'], 'Langkah 1 (kueri)');
  jalan(node, ['scripts/02_aggregate.js'], 'Langkah 2 (agregasi)');
  jalan(node, ['scripts/03_stat.js'], 'Langkah 3 (statistik)');

  const stat = L.bacaJson(L.p('out', 'stat.json'));
  const kosong = Object.entries(stat.terisi).filter(([, v]) => !v).map(([k]) => k);
  if (kosong.length) {
    console.warn(`PERINGATAN: kelompok statistik kosong: ${kosong.join(', ')}`);
    if (ketat) throw new Error('Mode --ketat: ada kelompok statistik yang belum terisi.');
  }

  console.log('[gnuplot] membuat grafik dari .dat');
  const r = L.bacaJson(L.p('out', 'dat', 'ringkas.json'));
  const inf = 'out/dat/inferensi.dat', ada = r.ada.inferensi ? 1 : 0;
  jalan('gnuplot', ['-e', `FILE='${inf}'; OUT='out/plots/nilai_waktu.pdf'; ada=${ada}; NGAS=${r.gas.length}; NAMA='${r.gas.join(' ')}'; SATUAN='${konfig.satuan}'`, 'plots/nilai_waktu.gp'], 'gnuplot nilai_waktu');
  jalan('gnuplot', ['-e', `FILE='${inf}'; OUT='out/plots/latensi.pdf'; ada=${ada}`, 'plots/latensi.gp'], 'gnuplot latensi');
  jalan('gnuplot', ['-e', `FILE='out/dat/penerimaan.dat'; OUT='out/plots/penerimaan_jam.pdf'; ada=${r.ada.penerimaan ? 1 : 0}`, 'plots/penerimaan_jam.gp'], 'gnuplot penerimaan_jam');

  jalan(node, ['scripts/04_nilai_tex.js'], 'Langkah 4 (nilai.tex)');
  const tabel = fs.readdirSync(L.p('out')).filter((f) => /^tabel_.*\.tex$/.test(f)).map((f) => `out/${f}`);
  jalan(node, ['scripts/lint_tex.js', 'tex/laporan.tex', ...tabel], 'Lint templat');

  console.log('[pdflatex] kompilasi (dua kali)');
  for (let i = 0; i < 2; i++)
    jalan('pdflatex', ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error', '-output-directory=out', 'tex/laporan.tex'], 'pdflatex');
  if (/Package nilai Warning/.test(fs.readFileSync(L.p('out', 'laporan.log'), 'utf8')))
    throw new Error('Ada \\nilai{...} yang kuncinya tidak ada di stat.json (lihat out/laporan.log, cari "Package nilai Warning").');

  const cap = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
  fs.mkdirSync(L.p('laporan'), { recursive: true });
  const pdf = L.p('laporan', `laporan-${cap}.pdf`);
  fs.copyFileSync(L.p('out', 'laporan.pdf'), pdf);
  const bukti = L.p('laporan', `laporan-${cap}-sumber`);
  fs.mkdirSync(bukti, { recursive: true });
  for (const [dari, ke] of [['out/stat.json', 'stat.json'], ['out/nilai.tex', 'nilai.tex'], ['tex/laporan.tex', 'laporan.tex'], ['out/raw/manifest.json', 'manifest.json']])
    if (fs.existsSync(L.p(dari))) fs.copyFileSync(L.p(dari), path.join(bukti, ke));
  console.log(`\nSELESAI: laporan/${path.basename(pdf)}\nSumber/bukti: laporan/${path.basename(bukti)}`);
  return pdf;
}

if (require.main === module) {
  try { bangun({ offline: args.has('--offline'), ketat: args.has('--ketat') }); }
  catch (e) { console.error('\nLAPORAN GAGAL: ' + e.message); process.exit(1); }
}
module.exports = { bangun };
