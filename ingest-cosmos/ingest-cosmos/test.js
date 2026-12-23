// Uji tanpa Azure: container Cosmos ditiru di memori (id unik per partisi device_id, kode 409 saat bentrok)
const assert = require('assert');
const fs = require('fs');
const { buatPenerima, TIDAK_DIKETAHUI } = require('./ingest');
const schema = require('./schema.json');

const log = [];
const cetak = (...a) => { const s = a.join(' '); log.push(s); console.log(s); };

function wadahPalsu() {
  const m = new Map();
  const w = { m, rusak: false, items: {
    async create(d) {
      if (w.rusak) throw new Error('koneksi terputus');
      const k = d.device_id + '|' + d.id;
      if (m.has(k)) throw Object.assign(new Error('conflict'), { code: 409 });
      m.set(k, d); return d;
    },
    query() { return { async fetchAll() { return { resources: [m.size] }; } }; },
  } };
  return w;
}

(async () => {
  const wadah = { telemetri: wadahPalsu(), kejadian: wadahPalsu(), surat_mati: wadahPalsu(), duplikat: wadahPalsu() };
  try { fs.unlinkSync('cadangan_pesan.jsonl'); } catch {}
  const p = buatPenerima({ wadah, schema });
  const T = 'enose/d1/telemetry/inference';
  const ok = { schema_version: '1.0', device_id: 'd1', msg_id: 'm1', ts: '2026-12-20T15:00:00Z', ts_sync: true,
    uptime_ms: 1, fw_version: '0.14.0', mode: 'replay', synthetic: true, model_id: 'P3-v1', tugas: 'P3',
    label: 'etilena_metana', skor: [14.17, 66.53], latensi_inferensi_us: 261 };
  const kirim = (o, t = T) => p.terima(t, Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)));

  cetak('== PESAN VALID ==');
  cetak('valid pertama      ->', await kirim(ok));
  cetak('kirim ulang (sama) ->', await kirim(ok));
  cetak('msg_id baru        ->', await kirim({ ...ok, msg_id: 'm2' }));

  cetak('\n== PENOLAKAN (disimpan di surat_mati) ==');
  cetak('T-ING-01 json rusak         ->', await kirim('{rusak'));
  cetak('T-ING-02 medan wajib hilang ->', await kirim({ ...ok, msg_id: undefined }));
  cetak('T-ING-03 tipe salah         ->', await kirim({ ...ok, msg_id: 'm3', skor: 'x' }));
  cetak('T-ING-04 versi skema salah  ->', await kirim({ ...ok, msg_id: 'm4', schema_version: '2.0' }));
  cetak('T-ING-05 topik tak dikenal  ->', await kirim(ok, 'enose/d1/entah'));
  const biner = Buffer.from([0xff, 0xfe, 0x7b, 0x00]);
  cetak('byte bukan UTF-8            ->', await p.terima(T, biner));

  cetak('\n== STATE (LWT) TANPA msg_id ==');
  cetak('state_online ->', await kirim({ device_id: 'd1', status: 'offline' }, 'enose/d1/state/online'));

  cetak('\n== COSMOS TIDAK TERJANGKAU ==');
  wadah.telemetri.rusak = true;
  cetak('pesan valid saat DB mati ->', await kirim({ ...ok, msg_id: 'm5' }));
  wadah.telemetri.rusak = false;
  cetak('diputar ulang setelah DB pulih:', await p.putarUlang(), 'pesan');

  cetak('\n== ISI surat_mati ==');
  const sm = [...wadah.surat_mati.m.values()];
  sm.forEach((r, i) => cetak(`#${i + 1} [${r.kode_alasan}] ${r.alasan.slice(0, 70)} | partisi=${r.device_id}`));

  const st = await p.statistik();
  cetak('\n== penghitung ==', JSON.stringify(st));
  cetak('synthetic/mode tersimpan:', JSON.stringify([...wadah.telemetri.m.values()].map((d) => ({ mode: d.mode, synthetic: d.synthetic }))));

  assert.deepStrictEqual(st, { diterima: 4, ditolak: 6, duplikat: 1 });
  assert.ok(sm.every((r) => r.payload_base64 && r.alasan));
  const bin = sm.find((r) => r.kode_alasan === 'json_rusak' && r.payload_base64 === biner.toString('base64'));
  assert.ok(bin, 'byte asli harus tersimpan utuh');
  assert.strictEqual(sm.find((r) => r.topik === 'enose/d1/telemetry/inference' && r.payload_teks === '{rusak').device_id, TIDAK_DIKETAHUI);
  cetak('\nSEMUA ASERSI LULUS');
  fs.writeFileSync('bukti_ingest.log', log.join('\n') + '\n');
})().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
