// Uji aturan validasi kontrak V1-V6 (T-ING). Skema di bawah hanya tiruan untuk uji; di sistem asli dipakai schema.json milikmu.
const assert = require('assert');
const { buatPenerima } = require('./ingest');
const bersama = { schema_version: { const: '1.0' }, device_id: { type: 'string' }, msg_id: { type: 'string' }, ts: { type: 'string' }, ts_sync: { type: 'boolean' }, uptime_ms: { type: 'integer', minimum: 0 }, fw_version: { type: 'string' }, mode: { enum: ['replay', 'live'] }, synthetic: { type: 'boolean' } };
const wajib = Object.keys(bersama);
const jenis = (ekstra = {}, wj = []) => ({ type: 'object', properties: { ...bersama, ...ekstra }, required: [...wajib, ...wj] });
const schema = { $id: 'enose', $defs: {
  telemetry_inference: jenis({ nilai: { type: 'object', properties: { etilena_ppm: { type: 'number' }, metana_ppm: { type: 'number' } } }, latensi_inferensi_us: { type: 'number' } }, ['latensi_inferensi_us']),
  telemetry_raw: jenis(), telemetry_health: jenis(), event_alarm: jenis(), state_online: jenis(), ota_status: jenis(), ota_ack: jenis() } };

const tersimpan = { telemetri: [], kejadian: [], surat_mati: [], duplikat: [] };
const ada = new Set();
const wadah = Object.fromEntries(Object.keys(tersimpan).map((n) => [n, { items: { async create(d) {
  if (n === 'telemetri') { const k = d.device_id + '|' + d.msg_id; if (ada.has(k)) { const e = new Error('Conflict'); e.code = 409; throw e; } ada.add(k); }
  tersimpan[n].push(d); } } }]));
const p = buatPenerima({ wadah, schema, cadangan: '/tmp/cad_uji.jsonl' });
const T = 'iot5/kel15/esp32-enose-01/telemetry/inference';
const baik = { schema_version: '1.0', device_id: 'esp32-enose-01', msg_id: 'm-1', ts: '2026-12-20T10:00:00Z', ts_sync: true, uptime_ms: 1000, fw_version: '0.1.0', mode: 'replay', synthetic: false, nilai: { etilena_ppm: 1.5, metana_ppm: 2.5 }, latensi_inferensi_us: 260 };
const kirim = (t, o) => p.terima(t, Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)));
const kode = () => tersimpan.surat_mati[tersimpan.surat_mati.length - 1].kode_alasan;
const dev = () => tersimpan.surat_mati[tersimpan.surat_mati.length - 1].device_id;
let lulus = 0; const uji = async (n, f) => { try { await f(); lulus++; console.log('  ok   ' + n); } catch (e) { console.error('  GAGAL ' + n + ': ' + e.message); process.exitCode = 1; } };
(async () => {
  await uji('pesan valid diterima', async () => assert.strictEqual(await kirim(T, baik), 'diterima'));
  await uji('pesan sama lagi = duplikat', async () => assert.strictEqual(await kirim(T, baik), 'duplikat'));
  await uji('V1 JSON rusak -> json_tidak_sah', async () => { assert.strictEqual(await kirim(T, '{rusak'), 'ditolak'); assert.strictEqual(kode(), 'json_tidak_sah'); assert.strictEqual(dev(), 'esp32-enose-01'); });
  await uji('V1 bukan objek -> json_tidak_sah', async () => { await kirim(T, '[1,2]'); assert.strictEqual(kode(), 'json_tidak_sah'); });
  await uji('V2 versi 2.0 -> versi_tidak_dikenal', async () => { await kirim(T, { ...baik, msg_id: 'm-2', schema_version: '2.0' }); assert.strictEqual(kode(), 'versi_tidak_dikenal'); });
  await uji('V3 msg_id hilang -> medan_hilang:msg_id', async () => { const { msg_id, ...o } = baik; await kirim(T, o); assert.strictEqual(kode(), 'medan_hilang:msg_id'); });
  await uji('V3 device_id hilang -> medan_hilang:device_id, partisi dari topik', async () => { const { device_id, ...o } = baik; await kirim(T, { ...o, msg_id: 'm-3' }); assert.strictEqual(kode(), 'medan_hilang:device_id'); assert.strictEqual(dev(), 'esp32-enose-01'); });
  await uji('V4 device_id beda dengan topik -> device_id_tidak_cocok', async () => { await kirim(T, { ...baik, msg_id: 'm-4', device_id: 'perangkat-lain' }); assert.strictEqual(kode(), 'device_id_tidak_cocok'); });
  await uji('V5 nilai bukan angka -> tipe_numerik_tidak_sah', async () => { await kirim(T, { ...baik, msg_id: 'm-5', latensi_inferensi_us: 'abc' }); assert.strictEqual(kode(), 'tipe_numerik_tidak_sah'); });
  await uji('V5 "NaN" teks di nilai -> tipe_numerik_tidak_sah', async () => { await kirim(T, { ...baik, msg_id: 'm-6', nilai: { etilena_ppm: 'NaN', metana_ppm: 1 } }); assert.strictEqual(kode(), 'tipe_numerik_tidak_sah'); });
  await uji('V6 muatan > 4096 byte -> muatan_terlalu_besar', async () => { await kirim(T, { ...baik, msg_id: 'm-7', catatan: 'x'.repeat(5000) }); assert.strictEqual(kode(), 'muatan_terlalu_besar'); });
  await uji('topik tak dikenal -> topik_tidak_dikenal', async () => { await kirim('iot5/kel15/esp32-enose-01/entah', baik); assert.strictEqual(kode(), 'topik_tidak_dikenal'); });
  await uji('pesan ditolak disimpan utuh (base64 sama dengan asli)', async () => { const o = JSON.stringify({ ...baik, msg_id: 'm-8', schema_version: '9' }); await kirim(T, o); const b = tersimpan.surat_mati.at(-1); assert.strictEqual(Buffer.from(b.payload_base64, 'base64').toString(), o); });
  await uji('ota/offer dan ota/chunk (pesan keluar server OTA) diabaikan, tidak masuk surat mati', async () => { const n = tersimpan.surat_mati.length; assert.strictEqual(await kirim('iot5/kel15/esp32-enose-01/ota/chunk', { x: 1 }), 'diabaikan'); assert.strictEqual(await kirim('iot5/kel15/esp32-enose-01/ota/offer', '{rusak'), 'diabaikan'); assert.strictEqual(tersimpan.surat_mati.length, n); });
  await uji('hitungan: 1 diterima, 1 duplikat, 11 ditolak', async () => { assert.deepStrictEqual([tersimpan.telemetri.length, tersimpan.duplikat.length, tersimpan.surat_mati.length], [1, 1, 11]); });
  console.log(`\n${process.exitCode ? 'ADA YANG GAGAL' : 'SEMUA UJI LULUS'} (${lulus} lulus)`);
})();
