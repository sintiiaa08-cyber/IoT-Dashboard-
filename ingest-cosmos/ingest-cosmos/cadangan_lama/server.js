// Menyajikan dashboard (public/index.html), data (/api/dashboard) dan API OTA.
// Jalankan: node server.js, buka http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ambilDashboard } = require('./dasbor');

const MAKS_BODY = 9 * 1024 * 1024;
const bacaBody = (req) => new Promise((ok, gagal) => {
  const bag = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > MAKS_BODY) { gagal(Object.assign(new Error('berkas terlalu besar'), { http: 413 })); req.destroy(); } else bag.push(c); });
  req.on('end', () => ok(Buffer.concat(bag)));
  req.on('error', gagal);
});
const json = (res, kode, obj) => { res.writeHead(kode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

// Laporan PDF LaTeX: dibangun oleh bangun_laporan.js (rantai kueri -> .dat -> stat.json -> gnuplot -> nilai.tex -> pdflatex)
const RE_NAMA = /^laporan-[\w-]+\.pdf$/;
function daftarLaporan(folder) {
  try {
    return fs.readdirSync(folder).filter((f) => RE_NAMA.test(f))
      .map((f) => ({ nama: f, url: '/laporan/' + f, dibuat_ms: fs.statSync(path.join(folder, f)).mtimeMs }))
      .sort((a, b) => b.dibuat_ms - a.dibuat_ms).slice(0, 20);
  } catch { return []; }
}

function bangunLaporan(sintetis, kerja, skrip) {
  return new Promise((ok, gagal) => {
    const c = spawn(process.execPath, [skrip], { cwd: kerja, env: { ...process.env, LAPORAN_SINTETIS: sintetis ? '1' : '0' } });
    let log = '';
    c.stdout.on('data', (d) => { log += d; });
    c.stderr.on('data', (d) => { log += d; });
    const batas = setTimeout(() => c.kill(), 180000);
    c.on('error', (e) => { clearTimeout(batas); gagal(e); });
    c.on('close', (kode) => {
      clearTimeout(batas);
      const m = log.match(/SELESAI: (laporan[\\/][\w.-]+\.pdf)/);
      if (kode === 0 && m) ok(path.join(kerja, m[1]));
      else gagal(new Error(log.split('\n').filter((b) => /GAGAL|Error|tidak/i.test(b)).slice(-6).join('\n') || log.slice(-800)));
    });
  });
}

// laporan = { kerja, skrip } hanya untuk pengujian; bawaan: folder ini dan bangun_laporan.js
function buatServer(wadah, broker = '', ota = null, laporan = {}) {
  const kerja = laporan.kerja || __dirname;
  const skrip = laporan.skrip || 'bangun_laporan.js';
  const DIR_LAPORAN = path.join(kerja, 'laporan');
  let sedangBangun = false; // satu pembangunan laporan pada satu waktu
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/api/dashboard' && req.method === 'GET') {
        const data = await ambilDashboard(wadah, { sintetis: url.searchParams.get('synthetic') !== '0', broker });
        if (ota) {
          const [firmware, campaigns] = await Promise.all([ota.listFirmware(), ota.listKampanye()]);
          const selesai = campaigns.find((c) => c.status === 'selesai');
          data.ota = { mandek_menit: data.ota.mandek_menit, firmware, campaigns };
          if (selesai) data.platform.firmware_aktif = selesai.versi;
        }
        data.laporan = daftarLaporan(DIR_LAPORAN);
        return json(res, 200, data);
      }
      if (url.pathname === '/api/firmware' && req.method === 'POST') {
        if (!ota) return json(res, 503, { error: 'server OTA tidak aktif' });
        const q = url.searchParams;
        const hasil = await ota.daftarkanFirmware({ versi: q.get('versi'), kode: q.get('kode'), catatan: q.get('catatan') || '',
          sha256Klien: q.get('sha256') || '', bytes: await bacaBody(req) });
        return json(res, 201, hasil);
      }
      if (url.pathname === '/api/ota/campaigns' && req.method === 'POST') {
        if (!ota) return json(res, 503, { error: 'server OTA tidak aktif' });
        const o = JSON.parse((await bacaBody(req)).toString('utf8') || '{}');
        return json(res, 201, await ota.luncurkan({ versi: o.versi, device_id: o.device_id, chunk_bytes: o.chunk_bytes }));
      }
      if (url.pathname === '/api/laporan/generate' && req.method === 'POST') {
        if (sedangBangun) return json(res, 409, { error: 'Laporan sedang dibangun. Coba lagi sebentar.' });
        sedangBangun = true;
        try {
          const pdf = await bangunLaporan(url.searchParams.get('synthetic') === '1', kerja, skrip);
          return json(res, 200, { ok: true, nama: path.basename(pdf), url: '/laporan/' + path.basename(pdf) });
        } catch (e) {
          console.error('Gagal membangun laporan:', e.message);
          return json(res, 500, { error: 'Laporan gagal dibangun: ' + e.message.slice(0, 300) });
        } finally { sedangBangun = false; }
      }
      const mPdf = url.pathname.match(/^\/laporan\/(laporan-[\w-]+\.pdf)$/);
      if (mPdf) {
        const f = path.join(DIR_LAPORAN, mPdf[1]);
        if (!fs.existsSync(f)) { res.writeHead(404); return res.end('Tidak ditemukan'); }
        const isi = fs.readFileSync(f);
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': isi.length, 'Content-Disposition': `inline; filename="${mPdf[1]}"` });
        return res.end(isi);
      }
      if (url.pathname === '/api/laporan.pdf') {
        if (sedangBangun) { res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Laporan sedang dibangun. Coba lagi sebentar.'); }
        sedangBangun = true;
        try {
          const pdf = await bangunLaporan(url.searchParams.get('synthetic') === '1', kerja, skrip);
          const isi = fs.readFileSync(pdf);
          res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': isi.length, 'Content-Disposition': `attachment; filename="${path.basename(pdf)}"`, 'Cache-Control': 'no-store' });
          return res.end(isi);
        } catch (e) {
          console.error('Gagal membangun laporan:', e.message);
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Laporan gagal dibangun:\n' + e.message);
        } finally { sedangBangun = false; }
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
      }
      res.writeHead(404); res.end('Tidak ditemukan');
    } catch (e) {
      const kode = e.http || (e instanceof SyntaxError ? 400 : 500);
      if (kode === 500) console.error('Galat server:', e.message);
      json(res, kode, { error: e.message });
    }
  });
}

if (require.main === module) {
  const { CosmosClient } = require('@azure/cosmos');
  const mqtt = require('mqtt');
  const { muatEnv, butuh } = require('./konfig');
  const { buatOta } = require('./ota');
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const wadah = Object.fromEntries(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => [n, db.container(n)]));
  const wadahOta = { firmware: db.container('firmware'), kampanye_ota: db.container('kampanye_ota') };
  const port = Number(env.PORT) || 3000;

  let klien = null; let ota = null;
  if (env.MQTT_URL) {
    klien = mqtt.connect(env.MQTT_URL, { username: env.MQTT_USER, password: env.MQTT_PASS, clientId: 'ota-server-' + Math.random().toString(16).slice(2, 8) });
    const publish = (topik, isi) => new Promise((ok, gagal) => {
      if (!klien.connected) return gagal(new Error('MQTT belum tersambung'));
      klien.publish(topik, isi, { qos: 1 }, (e) => (e ? gagal(e) : ok()));
    });
    const setelan = { jendela: Number(env.OTA_JENDELA) || 4, jeda_ms: Number(env.OTA_JEDA_MS) || 50 };
    ota = buatOta({ wadah: wadahOta, publish, folder: path.join(__dirname, 'firmware_store'), setelan });
    if (env.OTA_AWALAN) ota.KONTRAK.awalan = env.OTA_AWALAN;
    klien.on('connect', () => { console.log('OTA: tersambung ke broker'); klien.subscribe(['+/+/+/ota/ack', '+/+/+/ota/status', '+/+/ota/ack', '+/+/ota/status'], { qos: 1 }); });
    klien.on('message', (t, p) => ota.tangani(t, p).catch((e) => console.error('OTA galat:', e.message)));
    klien.on('error', (e) => console.error('MQTT:', e.message));
  } else console.log('MQTT_URL kosong di bridge.env: server OTA tidak aktif.');
  buatServer(wadah, env.MQTT_URL || '', ota).listen(port, '127.0.0.1', () => console.log(`Dashboard: http://localhost:${port}`));
}

module.exports = { buatServer };
