'use strict';
// Pustaka kecil bersama untuk rantai laporan M7. Tanpa dependensi luar.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const p = (...a) => path.join(ROOT, ...a);

const BAWAAN = {
  kelas: '5C',
  judul: 'Laporan Telemetri E-Nose',
  kontrak: '1.0',
  sintetis: false,   // false = HANYA data nyata, true = HANYA data sintetis/replay. Tidak pernah dicampur.
  mode: null,        // contoh "live" untuk menyaring lagi berdasarkan medan mode
  dari: null,        // ISO batas bawah diterima_pada
  sampai: null,      // ISO batas atas
  nama_gas: ['etilena', 'metana'], // urutan sama dengan isi array skor
  satuan: 'ppm',
  persentil: 95,
  celah_detik: 30,
};

function muatKonfig() {
  const f = process.env.LAPORAN_CONFIG || p('laporan.config.json');
  const dariBerkas = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  const k = { ...BAWAAN, ...dariBerkas };
  if (process.env.LAPORAN_SINTETIS === '1') k.sintetis = true;
  if (process.env.LAPORAN_SINTETIS === '0') k.sintetis = false;
  // Batas waktu siklus dari server (env) menimpa isi config
  for (const [env, medan] of [['LAPORAN_DARI', 'dari'], ['LAPORAN_SAMPAI', 'sampai']]) {
    if (process.env[env]) {
      if (!Number.isFinite(Date.parse(process.env[env]))) throw new Error(`${env} bukan tanggal ISO yang valid`);
      k[medan] = new Date(process.env[env]).toISOString();
    }
  }
  if (typeof k.sintetis !== 'boolean') throw new Error('config: "sintetis" harus true atau false');
  if (!Array.isArray(k.nama_gas) || !k.nama_gas.every((x) => /^[A-Za-z0-9_ ]{1,30}$/.test(x)))
    throw new Error('config: nama_gas hanya boleh huruf, angka, spasi, garis bawah');
  if (!/^[A-Za-z0-9_%]{1,12}$/.test(k.satuan)) throw new Error('config: satuan hanya huruf/angka');
  if (!(k.persentil > 0 && k.persentil < 100)) throw new Error('config: persentil harus di antara 0 dan 100');
  return k;
}

const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
// Dua nama berbeda tidak pernah menghasilkan kunci yang sama
function pembuatSlug(awalan) {
  const dipakai = new Map();
  return (asli) => {
    const dasar = awalan + (slug(asli) || 'x');
    let k = dasar, i = 2;
    while (dipakai.has(k) && dipakai.get(k) !== asli) k = `${dasar}_${i++}`;
    dipakai.set(k, asli);
    return k;
  };
}

const sha256Berkas = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sha256Teks = (t) => crypto.createHash('sha256').update(t).digest('hex');
const potongHash = (h) => h.match(/.{1,16}/g).join(' '); // 4 kelompok supaya bisa dipatahkan baris di PDF

const bacaJsonl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((b) => JSON.parse(b)) : []);
const tulisJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n'); };
const bacaJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const bersihTsv = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').replace(/^#/, '_');
function tulisDat(f, kolom, baris) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const isi = ['# ' + kolom.join('\t'), ...baris.map((r) => r.map((v) => (typeof v === 'number' && !Number.isFinite(v) ? 'nan' : bersihTsv(v))).join('\t'))];
  fs.writeFileSync(f, isi.join('\n') + '\n');
}
const bacaDat = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((b) => b && !b.startsWith('#')).map((b) => b.split('\t')) : []);
const angka = (s) => { const n = Number(s); return s === 'nan' || s === '' || !Number.isFinite(n) ? NaN : n; };

// Persentil interpolasi linear (R tipe 7); array harus terurut naik
function persentil(urut, pr) {
  if (!urut.length) return null;
  const h = (urut.length - 1) * (pr / 100), lo = Math.floor(h), hi = Math.ceil(h);
  return urut[lo] + (h - lo) * (urut[hi] - urut[lo]);
}
function statDasar(arr) {
  const v = arr.filter(Number.isFinite).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, rerata: null, sd: null, min: null, median: null, maks: null, negatif: 0 };
  const rerata = v.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - rerata) ** 2, 0) / (n - 1)) : null; // simpangan baku sampel
  return { n, rerata, sd, min: v[0], median: persentil(v, 50), maks: v[n - 1], negatif: v.filter((x) => x < 0).length };
}
const epoch = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN; };

module.exports = { ROOT, p, BAWAAN, muatKonfig, slug, pembuatSlug, sha256Berkas, sha256Teks, potongHash,
  bacaJsonl, tulisJson, bacaJson, tulisDat, bacaDat, angka, persentil, statDasar, epoch };
