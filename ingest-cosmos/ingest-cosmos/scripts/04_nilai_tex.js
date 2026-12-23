'use strict';
// Langkah 4: out/stat.json -> out/nilai.tex (makro \nilai{kunci}) + out/tabel_*.tex (tabular LENGKAP, isinya hanya \nilai{...}).
// Pengaman: kunci divalidasi, tabrakan nama makro ditolak, nilai di-escape, NaN/Infinity/array ditolak.
const fs = require('fs');
const L = require('./lib');

const KUNCI = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/;
// Cacahan dicetak bulat; ukuran lain (rerata, persen, latensi, ...) selalu 2 desimal
const CACAHAN = /(^|\.)(n|jumlah|jenis|jumlah_gas|persentil|total_pesan|negatif|diterima\w*|ditolak\w*|duplikat\w*|baris_\w+|celah_\w+|jeda_n|alarm_\w+|kelompok_\w+|tanpa_synthetic_\w+)$/;

const LATEX = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&', '#': '\\#', '^': '\\^{}', '_': '\\_',
  '%': '\\%', '~': '\\~{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}', '"': '\\textquotedbl{}', '`': '\\textasciigrave{}' };
function esc(s) {
  let t = String(s).replace(/[\u0000-\u001F\u007F\u00A0]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (t.length > 200) t = t.slice(0, 197) + '...';
  let h = '';
  for (const c of t) h += LATEX[c] ?? (/[\u0020-\u007E\u00C0-\u00FF]/.test(c) ? c : '?');
  return h;
}
function formatAngka(v, desimal) {
  const s = Math.abs(v).toFixed(desimal);
  let [bulat, pecahan] = s.split('.');
  bulat = bulat.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (v < 0 && Number(s) !== 0 ? '\\ensuremath{-}' : '') + (pecahan ? `${bulat},${pecahan}` : bulat);
}
function fmt(v, kunci) {
  if (v === null) return 'n/a';
  if (typeof v === 'boolean') return v ? 'ya' : 'tidak';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`nilai bukan angka hingga untuk kunci ${kunci}`);
    return formatAngka(v, CACAHAN.test(kunci) ? 0 : 2);
  }
  if (typeof v === 'string') return esc(v);
  throw new Error(`tipe nilai tidak didukung untuk kunci ${kunci}: ${Array.isArray(v) ? 'array' : typeof v}`);
}
function* datar(o, awal = '') {
  for (const [k, v] of Object.entries(o)) {
    const kunci = awal + k;
    if (v && typeof v === 'object' && !Array.isArray(v)) yield* datar(v, kunci + '.'); else yield [kunci, v];
  }
}
const namaMakro = (k) => k.replace(/[_.]/g, '-');

function buatNilaiTex(stat, tambahan = {}) {
  const lihat = new Map();
  const baris = ['% DIBANGKITKAN dari stat.json oleh scripts/04_nilai_tex.js. Jangan diedit tangan.', '\\makeatletter',
    '\\newcommand{\\nilai}[1]{\\@ifundefined{nilai@#1}{\\PackageWarning{nilai}{Kunci tidak ada: #1}\\textbf{??#1??}}{\\csname nilai@#1\\endcsname}}'];
  for (const [kunci, v] of [...datar(stat), ...Object.entries(tambahan)]) {
    if (!KUNCI.test(kunci)) throw new Error(`Kunci tidak valid (ditolak): ${JSON.stringify(kunci)}`);
    const nama = namaMakro(kunci);
    if (lihat.has(nama)) throw new Error(`Kunci bertabrakan: "${kunci}" dan "${lihat.get(nama)}" sama-sama menjadi nilai@${nama}`);
    lihat.set(nama, kunci);
    baris.push(`\\expandafter\\def\\csname nilai@${nama}\\endcsname{${fmt(v, kunci)}}`);
  }
  baris.push('\\makeatother');
  return { teks: baris.join('\n') + '\n', makro: lihat };
}

const ref = (k) => `\\nilai{${namaMakro(k)}}`;
const sub = (o) => Object.keys(o).filter((k) => o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]));
function tabular(spek, kepala, isi, kolom, teksKosong) {
  const badan = isi.length ? isi.join('\n') : `\\multicolumn{${kolom}}{c}{\\textit{${teksKosong}}} \\\\`;
  return `% DIBANGKITKAN. Hanya berisi referensi makro nilai.\n\\begin{tabular}{${spek}}\n\\toprule\n${kepala} \\\\\n\\midrule\n${badan}\n\\bottomrule\n\\end{tabular}\n`;
}
function buatTabel(stat) {
  const baris = (o, prefix, medan) => sub(o).map((k) => medan.map((f) => ref(`${prefix}.${k}.${f}`)).join(' & ') + ' \\\\');
  return {
    penolakan: tabular('@{}lrr@{}', 'Kode alasan & Jumlah & Persen (\\%)', baris(stat.penolakan, 'penolakan', ['nama', 'jumlah', 'persen']), 3, 'Tidak ada pesan ditolak pada populasi ini'),
    perangkat: tabular('@{}lrrr@{}', 'Perangkat & Diterima & Ditolak & Duplikat', baris(stat.perangkat, 'perangkat', ['nama', 'diterima', 'ditolak', 'duplikat']), 4, 'Tidak ada data pada populasi ini'),
    perangkat_waktu: tabular('@{}lll@{}', 'Perangkat & Pesan pertama & Pesan terakhir', baris(stat.perangkat, 'perangkat', ['nama', 'pertama', 'terakhir']), 3, 'Tidak ada data pada populasi ini'),
    nilai: tabular('@{}lrrrrrrr@{}', 'Gas & n & Rerata & SD & Min & Median & Maks & Negatif', baris(stat.nilai, 'nilai', ['nama', 'n', 'rerata', 'sd', 'min', 'median', 'maks', 'negatif']), 8, 'Tidak ada data pada populasi ini'),
  };
}

function jalankan({ statFile = L.p('out', 'stat.json'), keluar = L.p('out') } = {}) {
  const stat = L.bacaJson(statFile);
  const { teks, makro } = buatNilaiTex(stat, { 'meta.sha_stat': L.potongHash(L.sha256Berkas(statFile)) });
  fs.writeFileSync(`${keluar}/nilai.tex`, teks);
  const tabel = buatTabel(stat);
  for (const [nama, isi] of Object.entries(tabel)) {
    for (const m of isi.matchAll(/\\nilai\{([^}]+)\}/g)) if (!makro.has(m[1])) throw new Error(`tabel_${nama}.tex merujuk kunci yang tidak ada: ${m[1]}`);
    fs.writeFileSync(`${keluar}/tabel_${nama}.tex`, isi);
  }
  console.log(`  ${makro.size} makro nilai, ${Object.keys(tabel).length} berkas tabel`);
}

if (require.main === module) {
  console.log('[4/4] stat.json -> nilai.tex');
  try { jalankan(); } catch (e) { console.error('GAGAL nilai.tex:', e.message); process.exit(1); }
}
module.exports = { esc, fmt, formatAngka, buatNilaiTex, buatTabel, jalankan };
