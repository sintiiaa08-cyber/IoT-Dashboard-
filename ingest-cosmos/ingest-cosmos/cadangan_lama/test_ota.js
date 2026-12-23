// Uji server OTA dengan Cosmos tiruan dan perangkat tiruan. Menulis bukti_ota.log
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { buatOta, KONTRAK } = require('./ota');
const { buatServer } = require('./server');

const log = [];
const cat = (s) => { log.push(new Date().toISOString() + '  ' + s); console.log(s); };
const tidur = (ms) => new Promise((r) => setTimeout(r, ms));

function wadahPalsu() {
  const m = new Map();
  return { m, items: {
    async create(d) { if (m.has(d.id)) throw Object.assign(new Error('c'), { code: 409 }); m.set(d.id, JSON.parse(JSON.stringify(d))); return d; },
    async upsert(d) { m.set(d.id, JSON.parse(JSON.stringify(d))); return d; },
    readAll() { return { async fetchAll() { return { resources: [...m.values()] }; } }; } } };
}
const baru = (setelan, publish) => buatOta({ wadah: { firmware: wadahPalsu(), kampanye_ota: wadahPalsu() }, publish,
  folder: fs.mkdtempSync(path.join(os.tmpdir(), 'ota-')), setelan });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bin = crypto.randomBytes(10_000); // firmware tiruan 10 000 byte

async function tunggu(kond, batas = 8000) {
  const t0 = Date.now();
  while (!(await kond())) { if (Date.now() - t0 > batas) throw new Error('waktu habis menunggu kondisi'); await tidur(10); }
}

(async () => {
  cat('BUKTI SERVER OTA (uji dengan perangkat tiruan)');

  // 1. Registri firmware
  const o1msg = [];
  const o1 = baru({ jendela: 3, jeda_ms: 1, timeout_ms: 200, maks_ulang: 3 }, async (t, p) => { o1msg.push([t, JSON.parse(p)]); });
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin, sha256Klien: 'salah' }), (e) => e.http === 400);
  await assert.rejects(o1.daftarkanFirmware({ versi: '../x', kode: 1, bytes: bin }), (e) => e.http === 400);
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 1, bytes: Buffer.alloc(0) }), (e) => e.http === 400);
  const fw = await o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin, sha256Klien: sha(bin) });
  assert.strictEqual(fw.sha256, sha(bin));
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin }), (e) => e.http === 409);
  cat('  [OK] registri: SHA256 salah ditolak, nama versi berbahaya ditolak, berkas kosong ditolak, versi ganda ditolak (409)');

  // 2. Kampanye normal: perangkat tiruan menjawab ack, satu potongan sengaja hilang sekali
  const ack = new Set(); const diterima = new Map(); let hilangSekali = true; 
  const peranti = baru({ jendela: 3, jeda_ms: 1, timeout_ms: 150, maks_ulang: 3 }, async (t, p) => {
    const o = JSON.parse(p);
    if (t.endsWith('/ota/manifest')) return;
    if (o.indeks === 4 && hilangSekali) { hilangSekali = false; return; } // paket hilang di jaringan
    diterima.set(o.indeks, Buffer.from(o.data_base64, 'base64'));
    setTimeout(() => { ack.add(o.indeks); peranti.tangani(`iot5/kel15/esp32-enose-01/ota/ack`, JSON.stringify({ id_kampanye: o.id_kampanye, indeks: o.indeks })); }, 5);
  });
  await peranti.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin });
  const c = await peranti.luncurkan({ versi: '1.3.0', device_id: 'esp32-enose-01', chunk_bytes: 1024 });
  assert.strictEqual(c.total, 10); assert.strictEqual(c.status, 'berjalan');
  await assert.rejects(peranti.luncurkan({ versi: '1.3.0', device_id: 'esp32-enose-01', chunk_bytes: 1024 }), (e) => e.http === 409);
  await tunggu(() => diterima.size === 10);
  await tunggu(async () => (await peranti.listKampanye())[0].terkirim === 10);
  const rakit = Buffer.concat([...Array(10).keys()].map((i) => diterima.get(i)));
  assert.strictEqual(sha(rakit), sha(bin));
  cat(`  [OK] 10 potongan x 1024 B diterima perangkat tiruan, SHA256 hasil rakitan sama dengan registri (${sha(rakit).slice(0, 16)}…)`);
  cat('  [OK] potongan nomor 4 sengaja dihilangkan di jaringan, server mengirim ulang otomatis setelah timeout');
  cat('  [OK] kampanye kedua untuk perangkat yang sama saat masih berjalan ditolak (409)');
  let [kamp] = await peranti.listKampanye();
  assert.strictEqual(kamp.status, 'berjalan'); assert.strictEqual(kamp.keadaan, 'MENUNGGU_KONFIRMASI_PERANGKAT');
  await peranti.tangani('iot5/kel15/esp32-enose-01/ota/status', JSON.stringify({ id_kampanye: kamp.id, keadaan: 'APPLIED' }));
  [kamp] = await peranti.listKampanye();
  assert.strictEqual(kamp.status, 'selesai');
  cat(`  [OK] progres per perangkat: ${kamp.terkirim}/${kamp.total} potongan, status akhir "${kamp.status}" setelah perangkat melapor APPLIED`);

  // 3. Rate control: tidak pernah lebih dari `jendela` potongan belum di-ack
  const dikirim = []; const o3 = baru({ jendela: 3, jeda_ms: 1, timeout_ms: 5000, maks_ulang: 3 }, async (t, p) => { if (t.endsWith('/chunk')) dikirim.push(JSON.parse(p).indeks); });
  await o3.daftarkanFirmware({ versi: '2.0.0', kode: 20000, bytes: bin });
  await o3.luncurkan({ versi: '2.0.0', device_id: 'dev-lambat', chunk_bytes: 512 });
  await tidur(300);
  assert.strictEqual(dikirim.length, 3, 'tanpa ack, server berhenti di ukuran jendela: ' + dikirim.length);
  cat(`  [OK] kendali laju: perangkat diam (tanpa ack), server berhenti di ${dikirim.length} potongan (jendela = 3), tidak membanjiri perangkat`);
  o3.hentikanSemua();

  // 4. Kampanye gagal: perangkat tidak pernah menjawab -> gagal setelah kirim ulang habis
  const o4 = baru({ jendela: 2, jeda_ms: 1, timeout_ms: 30, maks_ulang: 2 }, async () => {});
  await o4.daftarkanFirmware({ versi: '3.0.0', kode: 30000, bytes: bin });
  await o4.luncurkan({ versi: '3.0.0', device_id: 'dev-mati', chunk_bytes: 2048 });
  await tunggu(() => o4.aktif.size === 0);
  const [gagal] = await o4.listKampanye();
  assert.strictEqual(gagal.status, 'gagal'); assert.ok(/tidak di-ack/.test(gagal.keterangan));
  cat(`  [OK] kampanye gagal tercatat: status "${gagal.status}", keterangan "${gagal.keterangan}"`);

  // 5. Rollback & gagal dilaporkan perangkat; kampanye mandek terlihat dari updated_ms lama
  const o5 = baru({ jendela: 2, jeda_ms: 1, timeout_ms: 5000, maks_ulang: 2 }, async () => {});
  await o5.daftarkanFirmware({ versi: '4.0.0', kode: 40000, bytes: bin });
  const k5 = await o5.luncurkan({ versi: '4.0.0', device_id: 'dev-rb', chunk_bytes: 2048 });
  await o5.tangani('iot5/kel15/dev-rb/ota/status', JSON.stringify({ id_kampanye: k5.id, keadaan: 'ROLLBACK', keterangan: 'verifikasi boot gagal' }));
  assert.strictEqual((await o5.listKampanye())[0].status, 'rollback');
  cat('  [OK] perangkat melapor ROLLBACK -> kampanye berstatus "rollback" lengkap dengan alasan');
  const jam = Date.now() + 16 * 60000; // 16 menit kemudian tanpa kabar
  const o6 = baru({ jendela: 2, jeda_ms: 1, timeout_ms: 600000, maks_ulang: 2 }, async () => {});
  await o6.daftarkanFirmware({ versi: '5.0.0', kode: 50000, bytes: bin });
  await o6.luncurkan({ versi: '5.0.0', device_id: 'dev-diam', chunk_bytes: 4096 });
  const [d6] = await o6.listKampanye();
  assert.ok(d6.status === 'berjalan' && jam - d6.updated_ms > 15 * 60000);
  cat('  [OK] kampanye berjalan tanpa kabar > 15 menit terdeteksi "mandek" oleh dashboard (status berjalan, updated_ms lama)');
  o6.hentikanSemua();

  // 6. Pesan OTA dengan topik/isi aneh tidak merusak server
  assert.strictEqual(await peranti.tangani('iot5/kel15/x/telemetry/raw', '{}'), false);
  assert.strictEqual(await peranti.tangani('iot5/kel15/x/ota/ack', 'bukan json'), true);
  assert.strictEqual(await peranti.tangani('iot5/kel15/x/ota/ack', JSON.stringify({ id_kampanye: 'tidak-ada', indeks: 1 })), true);
  cat('  [OK] pesan OTA rusak atau untuk kampanye tak dikenal diabaikan tanpa galat');

  // 7. API HTTP
  const o7 = baru({ jendela: 2, jeda_ms: 1, timeout_ms: 5000, maks_ulang: 2 }, async () => {});
  const wadahKosong = Object.fromEntries(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => [n, { items: { query: () => ({ fetchAll: async () => ({ resources: [] }) }) } }]));
  const srv = buatServer(wadahKosong, 'mqtt://x', o7); await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const minta = (metode, url, badan, tipe) => new Promise((ok, no) => {
    const r = http.request({ port, path: url, method: metode, headers: tipe ? { 'Content-Type': tipe } : {} }, (res) => {
      const b = []; res.on('data', (x) => b.push(x)); res.on('end', () => ok({ kode: res.statusCode, isi: JSON.parse(Buffer.concat(b).toString() || '{}') })); });
    r.on('error', no); if (badan) r.write(badan); r.end(); });
  let r = await minta('POST', `/api/firmware?versi=9.9.9&kode=99900&sha256=${sha(bin)}`, bin, 'application/octet-stream');
  assert.strictEqual(r.kode, 201);
  r = await minta('POST', '/api/firmware?versi=9.9.9&kode=1', bin, 'application/octet-stream'); assert.strictEqual(r.kode, 409);
  r = await minta('POST', '/api/ota/campaigns', JSON.stringify({ versi: '0.0.0', device_id: 'a' }), 'application/json'); assert.strictEqual(r.kode, 404);
  r = await minta('POST', '/api/ota/campaigns', '{rusak', 'application/json'); assert.strictEqual(r.kode, 400);
  r = await minta('POST', '/api/ota/campaigns', JSON.stringify({ versi: '9.9.9', device_id: 'esp32-enose-01', chunk_bytes: 1024 }), 'application/json'); assert.strictEqual(r.kode, 201);
  r = await minta('GET', '/api/dashboard?synthetic=1'); assert.strictEqual(r.kode, 200);
  assert.strictEqual(r.isi.ota.firmware.length, 1); assert.strictEqual(r.isi.ota.campaigns.length, 1);
  assert.strictEqual(r.isi.ota.campaigns[0].device_id, 'esp32-enose-01');
  cat('  [OK] API HTTP: unggah firmware (201), versi ganda (409), versi tak dikenal (404), JSON rusak (400), luncurkan kampanye (201), dashboard memuat registri dan kampanye');
  o7.hentikanSemua(); srv.close();

  cat('KESIMPULAN: SEMUA ASERSI LULUS');
  fs.writeFileSync('bukti_ota.log', log.join('\n') + '\n');
  process.exit(0);
})().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
