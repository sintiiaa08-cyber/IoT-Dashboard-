// Penjalan untuk cloud (Render, dll). Jalankan: node start_cloud.js
// Tugasnya: (1) membuat bridge.env sementara dari Environment Variables hosting,
// (2) menyalakan subscriber.js dan server.js (otomatis dinyalakan lagi kalau mati),
// (3) membuka pintu publik di PORT hosting, dengan kata sandi admin untuk semua aksi yang mengubah sesuatu.
// Berkas lain (server.js, subscriber.js, dst.) TIDAK diubah.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const KUNCI = ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE', 'MQTT_URL', 'MQTT_USER', 'MQTT_PASS', 'MQTT_TOPIK',
  'DASHBOARD_ADMIN_TOKEN', 'OTA_AWALAN', 'OTA_JENDELA', 'OTA_JEDA_MS'];
const PORT_PUBLIK = Number(process.env.PORT) || 3000;
const PORT_DALAM = PORT_PUBLIK === 3001 ? 3002 : 3001;
const TOKEN = (process.env.DASHBOARD_ADMIN_TOKEN || '').trim();
const KUNCI_SEMUA = process.env.KUNCI_SEMUA === '1'; // 1 = dashboard pun butuh kata sandi

// ---- 1. bridge.env sementara: isi berkas lokal (kalau ada) lalu ditimpa Environment Variables ----
function bacaEnvBerkas(f) {
  const o = {};
  try {
    for (const b of fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const s = b.trim(); if (!s || s.startsWith('#') || !s.includes('=')) continue;
      const i = s.indexOf('='); o[s.slice(0, i).trim()] = s.slice(i + 1).trim().replace(/^"|"$/g, '');
    }
  } catch { /* tidak ada berkas: normal di cloud */ }
  return o;
}
const env = bacaEnvBerkas(path.join(__dirname, 'bridge.env'));
for (const k of KUNCI) if (process.env[k] !== undefined && process.env[k].trim() !== '') env[k] = process.env[k].trim();
env.PORT = String(PORT_DALAM);
const hilang = ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE', 'MQTT_URL', 'MQTT_USER', 'MQTT_PASS'].filter((k) => !env[k]);
if (hilang.length) { console.error('Environment Variable belum diisi: ' + hilang.join(', ')); process.exit(1); }
const kerja = fs.mkdtempSync(path.join(os.tmpdir(), 'enose-'));
fs.writeFileSync(path.join(kerja, 'bridge.env'), Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
process.on('exit', () => { try { fs.rmSync(kerja, { recursive: true, force: true }); } catch { /* abaikan */ } });

// ---- 2. nyalakan dua program, nyalakan lagi bila mati ----
let berhenti = false;
const anak = [];
function nyalakan(nama, berkas) {
  const c = spawn(process.execPath, [path.join(__dirname, berkas)], { cwd: kerja, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const awal = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((b) => console.log(`[${nama}] ${b}`));
  c.stdout.on('data', awal); c.stderr.on('data', awal);
  c.on('exit', (kode) => { if (berhenti) return; console.log(`[${nama}] berhenti (kode ${kode}), dinyalakan lagi 3 detik lagi`); setTimeout(() => nyalakan(nama, berkas), 3000); });
  anak.push(c);
}
nyalakan('subscriber', 'subscriber.js');
nyalakan('server', 'server.js');

// ---- 3. pintu publik + kata sandi ----
const hash = (s) => crypto.createHash('sha256').update(s).digest();
const sandiBenar = (terima) => TOKEN.length > 0 && crypto.timingSafeEqual(hash(terima), hash(TOKEN));
function perluSandi(req) {
  const jalur = req.url.split('?')[0];
  if (req.method !== 'GET' && req.method !== 'HEAD') return true; // unggah firmware, luncurkan OTA, siklus, bangkitkan laporan
  return KUNCI_SEMUA || jalur === '/api/laporan.pdf';
}
function sandiDariHeader(req) {
  const m = /^Basic (.+)$/i.exec(req.headers.authorization || ''); if (!m) return '';
  const t = Buffer.from(m[1], 'base64').toString('utf8'); return t.slice(t.indexOf(':') + 1);
}
const gerbang = http.createServer((req, res) => {
  if (perluSandi(req)) {
    if (!TOKEN) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('DASHBOARD_ADMIN_TOKEN belum diisi, aksi ini dikunci.'); }
    if (!sandiBenar(sandiDariHeader(req))) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Admin E-Nose 5C", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Butuh kata sandi admin.');
    }
  }
  const p = http.request({ host: '127.0.0.1', port: PORT_DALAM, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1' } }, (r) => {
    res.writeHead(r.statusCode, { ...r.headers, 'X-Content-Type-Options': 'nosniff' }); r.pipe(res);
  });
  p.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Server sedang menyala, coba lagi sebentar.'); });
  req.pipe(p);
});
gerbang.listen(PORT_PUBLIK, '0.0.0.0', () => console.log(`Pintu publik di port ${PORT_PUBLIK} (aksi pengubah ${TOKEN ? 'dikunci kata sandi' : 'DIKUNCI TOTAL karena token kosong'})`));

for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { berhenti = true; anak.forEach((c) => c.kill()); gerbang.close(); process.exit(0); });
