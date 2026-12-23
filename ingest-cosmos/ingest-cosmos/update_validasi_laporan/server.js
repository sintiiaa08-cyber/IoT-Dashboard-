// Menyajikan dashboard (public/index.html), data (/api/dashboard), dan laporan PDF LaTeX (/api/laporan.pdf).
// Jalankan: node server.js, buka http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ambilDashboard } = require('./dasbor');

const DIR_LAPORAN = path.join(__dirname, 'laporan');
function daftarLaporan() {
  try {
    return fs.readdirSync(DIR_LAPORAN).filter((f) => /^laporan-[\w-]+\.pdf$/.test(f))
      .map((f) => ({ nama: f, url: '/laporan/' + f, dibuat_ms: fs.statSync(path.join(DIR_LAPORAN, f)).mtimeMs }))
      .sort((a, b) => b.dibuat_ms - a.dibuat_ms).slice(0, 20);
  } catch { return []; }
}

// Penanda awal siklus: laporan hanya memuat data yang diterima sejak waktu ini. Cosmos tidak dihapus.
const FILE_SIKLUS = path.join(__dirname, 'siklus.json');
const bacaSiklusObj = () => { try { return JSON.parse(fs.readFileSync(FILE_SIKLUS, 'utf8')); } catch { return {}; } };
const bacaSiklus = () => bacaSiklusObj().dari || null;
const bacaSelesai = () => bacaSiklusObj().sampai || null;

let sedangBangun = false; // satu pembangunan laporan pada satu waktu (folder out/ dipakai bersama)

// Menjalankan: node bangun_laporan.js  (rantai lengkap kueri -> .dat -> stat.json -> gnuplot -> nilai.tex -> pdflatex)
function bangunLaporan(sintetis) {
  return new Promise((ok, gagal) => {
    const c = spawn(process.execPath, ['bangun_laporan.js'], { cwd: __dirname, env: { ...process.env, LAPORAN_SINTETIS: sintetis ? '1' : '0', LAPORAN_DARI: bacaSiklus() || '', LAPORAN_SAMPAI: bacaSelesai() || '' } });
    let log = '';
    c.stdout.on('data', (d) => { log += d; });
    c.stderr.on('data', (d) => { log += d; });
    const batas = setTimeout(() => c.kill(), 180000);
    c.on('error', (e) => { clearTimeout(batas); gagal(e); });
    c.on('close', (kode) => {
      clearTimeout(batas);
      const m = log.match(/SELESAI: (laporan[\\/][\w.-]+\.pdf)/);
      if (kode === 0 && m) ok(path.join(__dirname, m[1]));
      else gagal(new Error(log.split('\n').filter((b) => /GAGAL|Error|tidak/i.test(b)).slice(-6).join('\n') || log.slice(-800)));
    });
  });
}

function buatServer(wadah, broker = '') {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/dashboard') {
      try {
        const data = await ambilDashboard(wadah, { sintetis: url.searchParams.get('synthetic') !== '0', broker });
        data.laporan = daftarLaporan();
        data.siklus_dari = bacaSiklus();
        data.siklus_sampai = bacaSelesai();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(data));
      } catch (e) {
        console.error('Gagal menyusun data:', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }
    // Siklus baru: POST /api/siklus/mulai menandai "mulai sekarang"; POST /api/siklus/reset menghapus tanda (semua data dipakai lagi)
    if (url.pathname === '/api/siklus/mulai' && req.method === 'POST') {
      const dari = new Date().toISOString();
      fs.writeFileSync(FILE_SIKLUS, JSON.stringify({ dari }) + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: true, dari })); return;
    }
    // Mengakhiri siklus: data setelah saat ini tidak ikut laporan (untuk I5: periode I2 = mulai sampai selesai)
    if (url.pathname === '/api/siklus/selesai' && req.method === 'POST') {
      const o = bacaSiklusObj();
      if (!o.dari) { res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: 'Belum ada siklus. Jalankan /api/siklus/mulai dulu.' })); return; }
      const sampai = new Date().toISOString();
      fs.writeFileSync(FILE_SIKLUS, JSON.stringify({ dari: o.dari, sampai }) + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: true, dari: o.dari, sampai })); return;
    }
    if (url.pathname === '/api/siklus/reset' && req.method === 'POST') {
      fs.rmSync(FILE_SIKLUS, { force: true });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: true, dari: null })); return;
    }
    // Tombol "Bangkitkan Laporan" di dashboard: membangun PDF baru, lalu daftar laporan ikut diperbarui.
    if (url.pathname === '/api/laporan/generate' && req.method === 'POST') {
      if (sedangBangun) { res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: 'Laporan sedang dibangun. Coba lagi sebentar.' })); return; }
      sedangBangun = true;
      try {
        const pdf = await bangunLaporan(url.searchParams.get('synthetic') === '1');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, nama: path.basename(pdf), url: '/laporan/' + path.basename(pdf) }));
      } catch (e) {
        console.error('Gagal membangun laporan:', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Laporan gagal dibangun: ' + e.message.slice(0, 300) }));
      } finally { sedangBangun = false; }
      return;
    }
    // Berkas PDF yang sudah dibangun (nama dibatasi pola, tidak bisa keluar dari folder laporan)
    const mPdf = url.pathname.match(/^\/laporan\/(laporan-[\w-]+\.pdf)$/);
    if (mPdf) {
      const f = path.join(DIR_LAPORAN, mPdf[1]);
      if (!fs.existsSync(f)) { res.writeHead(404); res.end('Tidak ditemukan'); return; }
      const isi = fs.readFileSync(f);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': isi.length, 'Content-Disposition': `inline; filename="${mPdf[1]}"` });
      res.end(isi);
      return;
    }
    // Unduh laporan PDF gaya LaTeX. ?synthetic=0 (nyata, bawaan) atau ?synthetic=1 (sintetis/replay). Tidak pernah dicampur.
    if (url.pathname === '/api/laporan.pdf') {
      if (sedangBangun) { res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Laporan sedang dibangun. Coba lagi sebentar.'); return; }
      sedangBangun = true;
      try {
        const pdf = await bangunLaporan(url.searchParams.get('synthetic') === '1');
        const isi = fs.readFileSync(pdf);
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': isi.length, 'Content-Disposition': `attachment; filename="${path.basename(pdf)}"`, 'Cache-Control': 'no-store' });
        res.end(isi);
      } catch (e) {
        console.error('Gagal membangun laporan:', e.message);
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Laporan gagal dibangun:\n' + e.message);
      } finally { sedangBangun = false; }
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
      return;
    }
    res.writeHead(404); res.end('Tidak ditemukan');
  });
}

if (require.main === module) {
  const { CosmosClient } = require('@azure/cosmos');
  const { muatEnv, butuh } = require('./konfig');
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const wadah = Object.fromEntries(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => [n, db.container(n)]));
  const port = Number(env.PORT) || 3000;
  buatServer(wadah, env.MQTT_URL || '').listen(port, '127.0.0.1', () => console.log(`Dashboard: http://localhost:${port}`));
}

module.exports = { buatServer };
