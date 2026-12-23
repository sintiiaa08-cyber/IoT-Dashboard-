// Uji server OTA terhadap kontrak OTA v1.0 (5A) dengan perangkat tiruan yang berbicara format kontrak.
// Jalankan: node test_ota_kontrak.js
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { buatOta } = require('./ota');
const koleksi = () => { const m = new Map(); return { items: { async create(d) { if (m.has(d.id)) { const e = new Error('c'); e.code = 409; throw e; } m.set(d.id, { ...d }); return d; }, async upsert(d) { m.set(d.id, JSON.parse(JSON.stringify(d))); return d; }, readAll() { return { fetchAll: async () => ({ resources: [...m.values()] }) }; } } }; };
const DEV = 'esp32-enose-01', T = `iot5/kel15/${DEV}/ota`;
const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
let lulus = 0; const uji = async (n, f) => { try { await f(); lulus++; console.log('  ok   ' + n); } catch (e) { console.error('  GAGAL ' + n + '\n       ' + e.message); process.exitCode = 1; } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function buatUji(perilaku = {}) {
  const wadah = { firmware: koleksi(), kampanye_ota: koleksi() };
  const log = { offer: null, chunk: [], waktu: [], topik: [] };
  let ota;
  const ack = (c, seq, diterima = true) => ota.tangani(`${T}/ack`, JSON.stringify({ schema_version: '1.0', device_id: DEV, msg_id: 'x', ts: '2026-12-21T00:00:00Z', ts_sync: true, uptime_ms: 1, fw_version: '0.1.0', mode: 'replay', synthetic: false, campaign_id: c, seq, diterima, chunk_hash_cocok: diterima }));
  const status = (c, state, alasan = null) => ota.tangani(`${T}/status`, JSON.stringify({ schema_version: '1.0', device_id: DEV, campaign_id: c, state, state_sebelumnya: null, alasan, fw_version_berjalan: '0.1.0', slot_aktif: 'A' }));
  const publish = async (topik, isi) => {
    log.topik.push(topik); const o = JSON.parse(isi);
    if (topik.endsWith('/ota/offer')) { log.offer = o; setImmediate(() => status(o.campaign_id, 'OFFERED')); }
    if (topik.endsWith('/ota/chunk')) {
      log.chunk.push({ o, bytes: Buffer.byteLength(isi) }); log.waktu.push(Date.now());
      const benar = sha(Buffer.from(o.data, 'base64')) === o.chunk_sha256;
      const rusakSekali = perilaku.rusakSeq === o.seq && !log.sudahRusak?.has(o.seq);
      if (rusakSekali) { (log.sudahRusak ||= new Set()).add(o.seq); setImmediate(() => ack(o.campaign_id, o.seq, false)); }
      else if (benar) setImmediate(() => ack(o.campaign_id, o.seq, true));
    }
  };
  ota = buatOta({ wadah, publish, folder: fs.mkdtempSync(path.join(os.tmpdir(), 'ota-')), setelan: { jendela: 3, timeout_ms: 800, ...perilaku.setelan } });
  return { ota, log, ack, status, wadah };
}
const FW = crypto.randomBytes(5000);
async function tunggu(ota, id, ms = 4000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const c = (await ota.listKampanye()).find((x) => x.id === id); if (c && c.status !== 'berjalan') return c; await tidur(30); } return (await ota.listKampanye()).find((x) => x.id === id); }
async function tungguSemuaAck(u, c) { const t0 = Date.now(); while (Date.now() - t0 < 4000) { if (u.ota.aktif.get(c.id)?.ack.size === c.total) return; await tidur(20); } throw new Error('tidak semua potongan di-ack'); }
const siapkan = async (u, kode = 2) => { await u.ota.daftarkanFirmware({ versi: '0.2.0', kode, bytes: FW }); return u.ota.luncurkan({ versi: '0.2.0', device_id: DEV, chunk_bytes: 1024 }); };

(async () => {
  console.log('== Registri dan peluncuran ==');
  await uji('kode versi 0 ditolak; potongan > 2048 ditolak', async () => {
    const u = buatUji();
    await assert.rejects(u.ota.daftarkanFirmware({ versi: '9.9', kode: 0, bytes: FW }), /kode versi/);
    await u.ota.daftarkanFirmware({ versi: '0.2.0', kode: 2, bytes: FW });
    await assert.rejects(u.ota.luncurkan({ versi: '0.2.0', device_id: DEV, chunk_bytes: 4096 }), /64\.\.2048/);
    u.ota.hentikanSemua();
  });
  console.log('== I3: kampanye sukses sampai CONFIRMED ==');
  await uji('manifes ota/offer memuat semua medan kontrak dengan tipe benar', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    const o = u.log.offer;
    for (const k of ['schema_version', 'campaign_id', 'device_id', 'ts', 'fw_version', 'fw_version_code', 'fw_sha256', 'fw_size_byte', 'chunk_size_byte', 'chunk_count', 'chunk_encoding', 'min_fw_version_code', 'allow_downgrade', 'timeout_unduh_s', 'timeout_self_test_s']) assert(k in o, 'medan hilang: ' + k);
    assert.strictEqual(o.schema_version, '1.0'); assert.strictEqual(o.fw_version, '0.2.0'); assert.strictEqual(o.fw_version_code, 2);
    assert.strictEqual(o.fw_sha256, sha(FW)); assert.strictEqual(o.fw_size_byte, 5000); assert.strictEqual(o.chunk_count, 5); assert.strictEqual(o.chunk_encoding, 'base64'); assert.strictEqual(o.allow_downgrade, false);
    assert(u.log.topik[0].endsWith(`${DEV}/ota/offer`) && u.log.topik[0].startsWith('iot5/kel15/'));
    u.ota.hentikanSemua();
  });
  await uji('ota/chunk: seq, total, data, chunk_sha256; muatan < 4096 byte; biner utuh cocok fw_sha256', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    const per = new Map(u.log.chunk.map((x) => [x.o.seq, x]));
    assert.strictEqual(per.size, 5);
    for (const x of per.values()) { assert.strictEqual(x.o.total, 5); assert(x.bytes < 4096); assert.strictEqual(x.o.campaign_id, c.id); assert.strictEqual(x.o.device_id, DEV); }
    assert.strictEqual(sha(Buffer.concat([...per.keys()].sort().map((s) => Buffer.from(per.get(s).o.data, 'base64')))), sha(FW));
    u.ota.hentikanSemua();
  });
  await uji('laju pengiriman potongan <= 20 pesan/detik (jeda >= 50 ms)', async () => {
    const u = buatUji({ setelan: { jeda_ms: 1 } }); const c = await siapkan(u); await tungguSemuaAck(u, c);
    const w = u.log.waktu; for (let i = 1; i < w.length; i++) assert(w[i] - w[i - 1] >= 45, `jeda ${w[i] - w[i - 1]} ms`);
    u.ota.hentikanSemua();
  });
  await uji('urutan 10 keadaan sampai CONFIRMED -> kampanye "selesai" dengan riwayat lengkap', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    for (const s of ['DOWNLOADING', 'VERIFYING', 'READY_TO_BOOT', 'REBOOTING', 'SELF_TEST']) await u.status(c.id, s);
    await u.status(c.id, 'CONFIRMED');
    const k = await tunggu(u.ota, c.id);
    assert.strictEqual(k.status, 'selesai'); assert.strictEqual(k.keadaan, 'CONFIRMED');
    const r = k.riwayat.map((x) => x.keadaan);
    for (const s of ['OFFERED', 'DOWNLOADING', 'VERIFYING', 'READY_TO_BOOT', 'REBOOTING', 'SELF_TEST', 'CONFIRMED']) assert(r.includes(s), 'riwayat tanpa ' + s);
    assert.strictEqual(k.slot_aktif, 'A'); assert.strictEqual(k.terkirim, 5);
    u.ota.hentikanSemua();
  });
  console.log('== I4: gagal dan rollback ==');
  await uji('FAILED hash_tidak_cocok -> "gagal" dengan alasan dari perangkat', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    await u.status(c.id, 'VERIFYING'); await u.status(c.id, 'FAILED', 'hash_tidak_cocok');
    const k = await tunggu(u.ota, c.id); assert.strictEqual(k.status, 'gagal'); assert.strictEqual(k.keterangan, 'hash_tidak_cocok'); u.ota.hentikanSemua();
  });
  await uji('ROLLED_BACK self_test_gagal -> "rollback"', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    await u.status(c.id, 'SELF_TEST'); await u.status(c.id, 'ROLLED_BACK', 'self_test_gagal');
    const k = await tunggu(u.ota, c.id); assert.strictEqual(k.status, 'rollback'); assert.strictEqual(k.keterangan, 'self_test_gagal'); u.ota.hentikanSemua();
  });
  await uji('CONFIRMED + alasan rollback_selesai TIDAK dihitung sukses -> "rollback"', async () => {
    const u = buatUji(); const c = await siapkan(u); await tungguSemuaAck(u, c);
    await u.status(c.id, 'CONFIRMED', 'rollback_selesai');
    const k = await tunggu(u.ota, c.id); assert.strictEqual(k.status, 'rollback'); u.ota.hentikanSemua();
  });
  console.log('== Ketahanan ==');
  await uji('ack dengan hash potongan tidak cocok -> potongan dikirim ulang dan tetap selesai', async () => {
    const u = buatUji({ rusakSeq: 2 }); const c = await siapkan(u); await tungguSemuaAck(u, c);
    assert(u.log.chunk.filter((x) => x.o.seq === 2).length >= 2, 'potongan 2 tidak dikirim ulang'); u.ota.hentikanSemua();
  });
  await uji('perangkat yang sama tidak boleh punya dua kampanye bersamaan (409)', async () => {
    const u = buatUji(); const c = await siapkan(u);
    await assert.rejects(u.ota.luncurkan({ versi: '0.2.0', device_id: DEV }), (e) => e.http === 409); u.ota.hentikanSemua();
  });
  await uji('pesan status untuk kampanye tak dikenal atau JSON rusak diabaikan tanpa galat', async () => {
    const u = buatUji(); const c = await siapkan(u);
    assert.strictEqual(await u.ota.tangani(`${T}/status`, '{rusak'), true);
    await u.status('c-tidak-ada', 'FAILED', 'x'); await tidur(50);
    assert.strictEqual((await u.ota.listKampanye())[0].status, 'berjalan'); u.ota.hentikanSemua();
  });
  console.log(`\n${process.exitCode ? 'ADA YANG GAGAL' : 'SEMUA UJI LULUS'} (${lulus} lulus)`);
  process.exit(process.exitCode || 0);
})();
