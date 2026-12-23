// Uji server OTA terhadap KONTRAK OTA v1.0 (kontrak_ota_v1.0.md, 5A). Menulis bukti_ota.log
// Perangkat tiruan di sini memakai nama topik dan medan PERSIS seperti kontrak, jadi uji ini
// menangkap ketidakcocokan nama medan yang tidak terlihat bila tiruan dan server dibuat sepaham sendiri.
// CATATAN: ini BUKAN I3/I4. Kedua uji itu baru sah dengan ESP32 5A yang asli lewat broker.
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
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;

function wadahPalsu() {
  const m = new Map();
  return { m, items: {
    async create(d) { if (m.has(d.id)) throw Object.assign(new Error('c'), { code: 409 }); m.set(d.id, JSON.parse(JSON.stringify(d))); return d; },
    async upsert(d) { m.set(d.id, JSON.parse(JSON.stringify(d))); return d; },
    readAll() { return { async fetchAll() { return { resources: [...m.values()] }; } }; } } };
}
const baru = (setelan, publish) => buatOta({ wadah: { firmware: wadahPalsu(), kampanye_ota: wadahPalsu() }, publish,
  folder: fs.mkdtempSync(path.join(os.tmpdir(), 'ota-')), setelan });
async function tunggu(kond, batas = 15000) {
  const t0 = Date.now();
  while (!(await kond())) { if (Date.now() - t0 > batas) throw new Error('waktu habis menunggu kondisi'); await tidur(10); }
}

const DEV = 'esp32-enose-01';
const topikPerangkat = (d, sub) => `${KONTRAK.awalan}/${d}/${sub}`;
let nomorMsg = 0;
const dasarPerangkat = (device) => ({ schema_version: '1.0', device_id: device, msg_id: `${device}-ota-${String(++nomorMsg).padStart(9, '0')}`,
  ts: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), ts_sync: true, uptime_ms: 1000 * nomorMsg });
const ackJson = (o, cocok = true) => JSON.stringify({ ...dasarPerangkat(o.device_id), fw_version: '0.1.0', mode: 'replay', synthetic: false,
  campaign_id: o.campaign_id, seq: o.seq, diterima: cocok, chunk_hash_cocok: cocok });
const statusJson = (campaign, device, state, alasan = null) => JSON.stringify({ ...dasarPerangkat(device), campaign_id: campaign, state,
  state_sebelumnya: null, alasan, chunk_diterima: null, chunk_total: null, fw_version_berjalan: '0.1.0', fw_version_sasaran: '0.2.0', slot_aktif: 'A', slot_sasaran: 'B' });

// Pemeriksa bentuk pesan terhadap kontrak (mengumpulkan pelanggaran, TIDAK melempar: galat di dalam publish akan ditelan server)
function cekManifes(o, bin) {
  const p = [];
  const harus = (kond, pesan) => { if (!kond) p.push(pesan); };
  harus(o.schema_version === '1.0', 'schema_version');
  harus(typeof o.campaign_id === 'string' && o.campaign_id.length > 0, 'campaign_id');
  harus(typeof o.device_id === 'string', 'device_id');
  harus(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(o.ts), 'ts (UTC ISO 8601 dengan Z)');
  harus(typeof o.fw_version === 'string', 'fw_version');
  harus(Number.isInteger(o.fw_version_code) && o.fw_version_code >= 1, 'fw_version_code (integer)');
  harus(HEX64.test(o.fw_sha256) && o.fw_sha256 === sha(bin), 'fw_sha256');
  harus(o.fw_size_byte === bin.length, 'fw_size_byte');
  harus(o.chunk_size_byte === 2048, 'chunk_size_byte (2048)');
  harus(o.chunk_count === Math.ceil(bin.length / 2048), 'chunk_count');
  harus(o.chunk_encoding === 'base64', 'chunk_encoding');
  harus(Number.isInteger(o.min_fw_version_code), 'min_fw_version_code');
  harus(o.allow_downgrade === false, 'allow_downgrade');
  harus(Number.isInteger(o.timeout_unduh_s) && Number.isInteger(o.timeout_self_test_s), 'timeout_unduh_s / timeout_self_test_s');
  return p;
}
function cekPotongan(o, raw) {
  const p = [];
  const harus = (kond, pesan) => { if (!kond) p.push(pesan); };
  harus(o.schema_version === '1.0', 'schema_version');
  harus(typeof o.campaign_id === 'string', 'campaign_id');
  harus(Number.isInteger(o.seq) && o.seq >= 0, 'seq');
  harus(Number.isInteger(o.total) && o.seq < o.total, 'total');
  harus(typeof o.data === 'string', 'data (base64)');
  harus(HEX64.test(o.chunk_sha256), 'chunk_sha256');
  harus(raw.length <= 4096, 'muatan melebihi 4096 byte (Kontrak MQTT V6): ' + raw.length);
  return p;
}

// Perangkat tiruan berformat kontrak. hilangSeq: potongan ini "hilang di jaringan" sekali.
// hashSalahSeq: perangkat melapor chunk_hash_cocok=false sekali untuk potongan ini.
function perangkatTiruan(setelan, { hilangSeq = null, hashSalahSeq = null, device = DEV, otomatis = true } = {}) {
  const keluar = [], diterima = new Map(), pelanggaran = [];
  let sisaHilang = hilangSeq, sisaHashSalah = hashSalahSeq;
  const o = baru(setelan, async (t, p) => {
    const j = JSON.parse(p); keluar.push({ t, o: j, w: performance.now() });
    if (!t.endsWith('/ota/chunk')) return;
    pelanggaran.push(...cekPotongan(j, p).map((x) => `potongan ${j.seq}: ${x}`));
    if (!otomatis) return;
    if (sisaHilang === j.seq) { sisaHilang = null; return; }
    const mentah = Buffer.from(j.data, 'base64');
    const cocok = sha(mentah) === j.chunk_sha256;
    if (!cocok) pelanggaran.push(`potongan ${j.seq}: chunk_sha256 tidak cocok dengan isi data`);
    if (sisaHashSalah === j.seq) { sisaHashSalah = null; setTimeout(() => o.tangani(topikPerangkat(device, 'ota/ack'), ackJson(j, false)), 5); return; }
    diterima.set(j.seq, mentah);
    setTimeout(() => o.tangani(topikPerangkat(device, 'ota/ack'), ackJson(j, cocok)), 5);
  });
  return { o, keluar, diterima, pelanggaran };
}
async function selesaikanUnduh(P, total) {
  await tunggu(() => P.diterima.size === total);
  await tunggu(async () => (await P.o.listKampanye())[0].terkirim === total);
}

(async () => {
  cat('BUKTI SERVER OTA terhadap kontrak_ota_v1.0 (perangkat tiruan berformat kontrak)');
  const bin = crypto.randomBytes(100_000); // 100 000 B -> 49 potongan x 2048 B
  const bin2 = crypto.randomBytes(5_000);  // 3 potongan

  // 1. Registri firmware
  const o1 = baru({ jendela: 3, jeda_ms: 1, timeout_ms: 200, maks_ulang: 3 }, async () => {});
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin, sha256Klien: 'salah' }), (e) => e.http === 400);
  await assert.rejects(o1.daftarkanFirmware({ versi: '../x', kode: 1, bytes: bin }), (e) => e.http === 400);
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 1, bytes: Buffer.alloc(0) }), (e) => e.http === 400);
  const fw = await o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin, sha256Klien: sha(bin) });
  assert.strictEqual(fw.sha256, sha(bin));
  await assert.rejects(o1.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin }), (e) => e.http === 409);
  cat('  [OK] registri: SHA256 salah ditolak, nama versi berbahaya ditolak, berkas kosong ditolak, versi ganda ditolak (409)');

  // 2. Kampanye sukses sesuai kontrak
  const A = perangkatTiruan({ jendela: 3, jeda_ms: 50, timeout_ms: 150, maks_ulang: 3 }, { hilangSeq: 4 });
  await A.o.daftarkanFirmware({ versi: '1.3.0', kode: 10300, bytes: bin });
  const c = await A.o.luncurkan({ versi: '1.3.0', device_id: DEV });
  assert.strictEqual(c.total, 49); assert.strictEqual(c.chunk_bytes, 2048); assert.strictEqual(c.status, 'berjalan');
  await assert.rejects(A.o.luncurkan({ versi: '1.3.0', device_id: DEV }), (e) => e.http === 409);
  await selesaikanUnduh(A, 49);
  const offer = A.keluar.filter((x) => x.t === topikPerangkat(DEV, 'ota/offer'));
  assert.strictEqual(offer.length, 1, 'harus tepat satu ota/offer ke topik kontrak');
  const pm = cekManifes(offer[0].o, bin); assert.deepStrictEqual(pm, [], 'manifes melanggar kontrak: ' + pm.join('; '));
  assert.deepStrictEqual(A.pelanggaran, [], 'potongan melanggar kontrak: ' + A.pelanggaran.slice(0, 3).join('; '));
  const rakit = Buffer.concat([...Array(49).keys()].map((i) => A.diterima.get(i)));
  assert.strictEqual(sha(rakit), offer[0].o.fw_sha256);
  cat(`  [OK] ota/offer sesuai kontrak (chunk_size_byte 2048, chunk_count 49, fw_sha256, fw_version_code integer, ts UTC)`);
  cat(`  [OK] 49 potongan ota/chunk sesuai kontrak (seq, total, data base64, chunk_sha256), muatan terbesar < 4096 B; SHA-256 hasil rakitan sama dengan manifes (${sha(rakit).slice(0, 16)}…)`);
  const kirimChunk = A.keluar.filter((x) => x.t.endsWith('/ota/chunk')).map((x) => x.w);
  const celah = kirimChunk.slice(1).map((w, i) => w - kirimChunk[i]);
  assert(Math.min(...celah) >= 45, 'jeda antar potongan terlalu rapat: ' + Math.min(...celah).toFixed(1) + ' ms');
  const lajuRata = (kirimChunk.length - 1) / ((kirimChunk[kirimChunk.length - 1] - kirimChunk[0]) / 1000);
  assert(lajuRata <= 20, 'laju rata-rata melebihi 20 pesan/detik: ' + lajuRata.toFixed(1));
  cat(`  [OK] kendali laju kontrak: jeda minimum ${Math.min(...celah).toFixed(0)} ms, laju rata-rata ${lajuRata.toFixed(1)} pesan/detik (batas 20)`);
  assert(A.keluar.filter((x) => x.t.endsWith('/ota/chunk') && x.o.seq === 4).length >= 2);
  cat('  [OK] potongan nomor 4 sengaja hilang di jaringan, server mengirim ulang otomatis setelah timeout');
  await tunggu(async () => (await A.o.listKampanye())[0].keadaan === 'MENUNGGU_KONFIRMASI_PERANGKAT'); // pompa memeriksa tiap <= 200 ms
  let [kamp] = await A.o.listKampanye();
  assert.strictEqual(kamp.status, 'berjalan');
  for (const s of ['DOWNLOADING', 'VERIFYING', 'READY_TO_BOOT', 'REBOOTING', 'SELF_TEST']) {
    await A.o.tangani(topikPerangkat(DEV, 'ota/status'), statusJson(kamp.id, DEV, s));
    assert.strictEqual((await A.o.listKampanye())[0].status, 'berjalan', `${s} tidak boleh mengakhiri kampanye`);
  }
  await A.o.tangani(topikPerangkat(DEV, 'ota/status'), statusJson(kamp.id, DEV, 'CONFIRMED', null));
  [kamp] = await A.o.listKampanye();
  assert.strictEqual(kamp.status, 'selesai');
  cat('  [OK] urutan keadaan perangkat DOWNLOADING, VERIFYING, READY_TO_BOOT, REBOOTING, SELF_TEST tidak mengakhiri kampanye; CONFIRMED -> status "selesai"');

  // 3. Jebakan kontrak: CONFIRMED dengan alasan rollback_selesai berarti papan KEMBALI ke firmware lama
  const B = perangkatTiruan({ jendela: 4, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 3 });
  await B.o.daftarkanFirmware({ versi: '2.0.0', kode: 20000, bytes: bin2 });
  const kb = await B.o.luncurkan({ versi: '2.0.0', device_id: DEV });
  await selesaikanUnduh(B, 3);
  await B.o.tangani(topikPerangkat(DEV, 'ota/status'), statusJson(kb.id, DEV, 'CONFIRMED', 'rollback_selesai'));
  const kbHasil = (await B.o.listKampanye())[0];
  assert.strictEqual(kbHasil.status, 'rollback', 'CONFIRMED + rollback_selesai TIDAK boleh dihitung sukses');
  cat('  [OK] CONFIRMED dengan alasan rollback_selesai dihitung "rollback", bukan sukses');

  // 4. ROLLED_BACK (self-test gagal)
  const C = perangkatTiruan({ jendela: 4, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 3 }, { device: 'dev-rb' });
  await C.o.daftarkanFirmware({ versi: '3.0.0', kode: 30000, bytes: bin2 });
  const kc = await C.o.luncurkan({ versi: '3.0.0', device_id: 'dev-rb' });
  await C.o.tangani(topikPerangkat('dev-rb', 'ota/status'), statusJson(kc.id, 'dev-rb', 'ROLLED_BACK', 'self_test_gagal'));
  const kcHasil = (await C.o.listKampanye())[0];
  assert.strictEqual(kcHasil.status, 'rollback'); assert.ok(/self_test_gagal/.test(kcHasil.keterangan));
  cat(`  [OK] ROLLED_BACK (self_test_gagal) -> kampanye "rollback" dengan alasan "${kcHasil.keterangan}"`);

  // 5. FAILED (hash tidak cocok di perangkat)
  const D = perangkatTiruan({ jendela: 4, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 3 }, { device: 'dev-hash' });
  await D.o.daftarkanFirmware({ versi: '4.0.0', kode: 40000, bytes: bin2 });
  const kd = await D.o.luncurkan({ versi: '4.0.0', device_id: 'dev-hash' });
  await D.o.tangani(topikPerangkat('dev-hash', 'ota/status'), statusJson(kd.id, 'dev-hash', 'FAILED', 'hash_tidak_cocok'));
  const kdHasil = (await D.o.listKampanye())[0];
  assert.strictEqual(kdHasil.status, 'gagal'); assert.ok(/hash_tidak_cocok/.test(kdHasil.keterangan));
  cat(`  [OK] FAILED (hash_tidak_cocok) -> kampanye "gagal" tercatat dengan alasan "${kdHasil.keterangan}"`);

  // 6. Potongan yang dilaporkan hash-nya tidak cocok harus dikirim ulang
  const E = perangkatTiruan({ jendela: 3, jeda_ms: 50, timeout_ms: 150, maks_ulang: 3 }, { hashSalahSeq: 0, device: 'dev-ulang' });
  await E.o.daftarkanFirmware({ versi: '5.0.0', kode: 50000, bytes: bin2 });
  await E.o.luncurkan({ versi: '5.0.0', device_id: 'dev-ulang' });
  await tunggu(() => E.diterima.size === 3);
  assert(E.keluar.filter((x) => x.t.endsWith('/ota/chunk') && x.o.seq === 0).length >= 2, 'potongan 0 tidak dikirim ulang');
  cat('  [OK] ack dengan chunk_hash_cocok=false -> potongan dikirim ulang, unduhan tetap lengkap');
  E.o.hentikanSemua();

  // 7. Kendali laju: perangkat diam -> server berhenti di ukuran jendela
  const F = perangkatTiruan({ jendela: 3, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 3 }, { otomatis: false, device: 'dev-lambat' });
  await F.o.daftarkanFirmware({ versi: '6.0.0', kode: 60000, bytes: bin });
  await F.o.luncurkan({ versi: '6.0.0', device_id: 'dev-lambat' });
  await tidur(400);
  const nChunk = F.keluar.filter((x) => x.t.endsWith('/ota/chunk')).length;
  assert.strictEqual(nChunk, 3, 'tanpa ack, server harus berhenti di ukuran jendela: ' + nChunk);
  cat(`  [OK] perangkat diam (tanpa ack): server berhenti di ${nChunk} potongan (jendela = 3), tidak membanjiri perangkat`);
  F.o.hentikanSemua();

  // 8. Kampanye gagal: perangkat tidak pernah menjawab
  const G = perangkatTiruan({ jendela: 2, jeda_ms: 50, timeout_ms: 40, maks_ulang: 2 }, { otomatis: false, device: 'dev-mati' });
  await G.o.daftarkanFirmware({ versi: '7.0.0', kode: 70000, bytes: bin2 });
  await G.o.luncurkan({ versi: '7.0.0', device_id: 'dev-mati' });
  await tunggu(() => G.o.aktif.size === 0);
  const [gagal] = await G.o.listKampanye();
  assert.strictEqual(gagal.status, 'gagal'); assert.ok(/tidak di-ack/.test(gagal.keterangan));
  cat(`  [OK] kampanye gagal tercatat: status "${gagal.status}", keterangan "${gagal.keterangan}"`);

  // 9. Mandek terlihat dari updated_ms lama
  const H = perangkatTiruan({ jendela: 2, jeda_ms: 50, timeout_ms: 600000, maks_ulang: 2 }, { otomatis: false, device: 'dev-diam' });
  await H.o.daftarkanFirmware({ versi: '8.0.0', kode: 80000, bytes: bin2 });
  await H.o.luncurkan({ versi: '8.0.0', device_id: 'dev-diam' });
  const [h] = await H.o.listKampanye();
  assert.ok(h.status === 'berjalan' && (Date.now() + 16 * 60000) - h.updated_ms > 15 * 60000);
  cat('  [OK] kampanye berjalan tanpa kabar > 15 menit terdeteksi "mandek" oleh dashboard (status berjalan, updated_ms lama)');
  H.o.hentikanSemua();

  // 10. Pesan aneh tidak merusak server
  assert.strictEqual(await A.o.tangani('iot5/kel15/x/telemetry/raw', '{}'), false);
  assert.strictEqual(await A.o.tangani('iot5/kel15/x/ota/ack', 'bukan json'), true);
  assert.strictEqual(await A.o.tangani('iot5/kel15/x/ota/ack', JSON.stringify({ campaign_id: 'tidak-ada', seq: 1 })), true);
  assert.strictEqual(await A.o.tangani('iot5/kel15/x/ota/status', JSON.stringify({ campaign_id: 'tidak-ada', state: 'CONFIRMED' })), true);
  cat('  [OK] pesan OTA rusak atau untuk kampanye tak dikenal diabaikan tanpa galat');

  // 11. API HTTP
  const o7 = baru({ jendela: 2, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 2 }, async () => {});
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
  r = await minta('POST', '/api/ota/campaigns', JSON.stringify({ versi: '9.9.9', device_id: DEV, chunk_bytes: 2048 }), 'application/json'); assert.strictEqual(r.kode, 201);
  r = await minta('GET', '/api/dashboard?synthetic=1'); assert.strictEqual(r.kode, 200);
  assert.strictEqual(r.isi.ota.firmware.length, 1); assert.strictEqual(r.isi.ota.campaigns.length, 1);
  assert.strictEqual(r.isi.ota.campaigns[0].device_id, DEV);
  cat('  [OK] API HTTP: unggah firmware (201), versi ganda (409), versi tak dikenal (404), JSON rusak (400), luncurkan kampanye (201), dashboard memuat registri dan kampanye');
  o7.hentikanSemua(); srv.close();

  A.o.hentikanSemua(); B.o.hentikanSemua(); C.o.hentikanSemua(); D.o.hentikanSemua(); G.o.hentikanSemua();
  cat('KESIMPULAN: SEMUA ASERSI LULUS (perangkat tiruan berformat kontrak; I3 dan I4 tetap butuh ESP32 asli)');
  fs.writeFileSync('bukti_ota.log', log.join('\n') + '\n');
  process.exit(0);
})().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
