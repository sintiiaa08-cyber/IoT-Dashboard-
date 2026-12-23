'use strict';
// Pemeriksa templat: (1) tidak ada angka diketik di badan dokumen, (2) tidak ada perintah berbahaya.
// Pemakaian: node scripts/lint_tex.js tex/laporan.tex out/tabel_*.tex
const fs = require('fs');
const DILARANG = [/\\write\b/, /\\immediate\b/, /\\openout\b/, /\\openin\b/, /\\read\b/, /\\catcode\b/, /\\input\{\s*[\/\\]/, /\\input\{[^}]*\.\./,
  /\\include\b/, /\\usepackage(\[[^\]]*\])?\{[^}]*(shellesc|minted|pythontex|catchfile)[^}]*\}/, /\\def\\nilai\b/, /\\renewcommand\{\\nilai\}/];

function periksa(teks, nama = 'berkas') {
  const masalah = [];
  const tanpaKomentar = teks.split('\n').map((b) => b.replace(/(^|[^\\])%.*$/, '$1'));
  tanpaKomentar.forEach((b, i) => DILARANG.forEach((re) => { if (re.test(b)) masalah.push(`${nama}:${i + 1}: perintah dilarang (${re})`); }));
  const isi = tanpaKomentar.join('\n');
  const awal = isi.indexOf('\\begin{document}');
  const badan = awal >= 0 ? isi.slice(awal) : isi;
  const geser = awal >= 0 ? isi.slice(0, awal).split('\n').length - 1 : 0;
  const bersih = badan
    .replace(/\\nilai\{[^}]*\}/g, '').replace(/\\includegraphics(\[[^\]]*\])?\{[^}]*\}/g, '').replace(/\\input\{[^}]*\}/g, '')
    .replace(/\\(begin|end)\{[^}]*\}(\[[^\]]*\])?(\{[^}]*(\{[^}]*\}[^}]*)*\})?/g, '')
    .replace(/\\multicolumn\{[^}]*\}\{[^}]*\}/g, '')
    .replace(/-?\d*\.?\d+\s*(pt|cm|mm|em|ex|in|bp)\b/g, '')
    .replace(/\d*\.?\d+\s*\\(textwidth|linewidth|columnwidth|textheight)/g, '')
    .replace(/\\(vspace|hspace|setlength|rule)\*?(\{[^}]*\})+/g, '');
  bersih.split('\n').forEach((b, i) => { if (/\d/.test(b)) masalah.push(`${nama}:${geser + i + 1}: angka diketik di badan dokumen ("${b.trim().slice(0, 60)}"). Semua angka harus lewat \\nilai{...}`); });
  return masalah;
}
if (require.main === module) {
  const berkas = process.argv.slice(2);
  if (!berkas.length) { console.error('Pemakaian: node scripts/lint_tex.js berkas.tex ...'); process.exit(2); }
  const semua = berkas.flatMap((f) => periksa(fs.readFileSync(f, 'utf8'), f));
  if (semua.length) { console.error('LINT GAGAL:\n  ' + semua.join('\n  ')); process.exit(1); }
  console.log(`  lint lulus (${berkas.length} berkas)`);
}
module.exports = { periksa };
