// Uji penyusunan data dashboard dengan Cosmos tiruan (jawaban kueri disiapkan di sini)
const assert = require('assert');
const { ambilDashboard, nilaiDari, keadaan } = require('./dasbor');

const SEKARANG = Date.parse('2026-12-20T15:00:00Z');
const t = (detikLalu) => new Date(SEKARANG - detikLalu * 1000).toISOString();

function jawab(nama, sql) {
  if (/MAX\(c\.diterima_pada\)/.test(sql)) return [{ device_id: 'd1', terakhir: t(10) }, { device_id: 'd2', terakhir: t(300) }, { device_id: 'd3', terakhir: t(20) }];
  if (/state_online/.test(sql)) return [{ device_id: 'd3', status: 'offline', diterima_pada: t(5) }];
  if (/telemetry_inference/.test(sql)) return [{ device_id: 'd1', diterima_pada: t(10), label: 'etilena_metana', skor: [14.17, -0.21], latensi_inferensi_us: 261, model_id: 'P3-v1', fw_version: '0.14.0', mode: 'replay', synthetic: true }];
  if (/event_alarm/.test(sql)) return [{ device_id: 'd1', jenis: 'nilai_negatif', tingkat: 'peringatan', pesan: 'x', diterima_pada: t(60), synthetic: true }];
  if (nama === 'surat_mati' && /TOP 50/.test(sql)) return [{ id: 'abcdef123456', diterima_pada: t(30), topik: 'a/b', kode_alasan: 'skema', alasan: 'msg_id hilang', jenis_skema: 'telemetry_inference', payload_teks: '{}' }];
  if (/GROUP BY c\.device_id/.test(sql)) return [{ device_id: 'd1', n: nama === 'telemetri' ? 7 : 1 }];
  if (/COUNT\(1\)/.test(sql)) return [{ telemetri: 7, kejadian: 2, surat_mati: 3, duplikat: 1 }[nama]];
  if (/TOP 20000/.test(sql)) return [{ diterima_pada: t(100) }, { diterima_pada: t(200) }];
  throw new Error('kueri tak dikenal: ' + sql);
}
const wadah = Object.fromEntries(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => [n,
  { items: { query: (spec) => ({ fetchAll: async () => ({ resources: jawab(n, spec.query) }) }) } }]));

(async () => {
  assert.deepStrictEqual(nilaiDari({ label: 'etilena_metana', skor: [1, 2] }), { etilena: 1, metana: 2 });
  assert.deepStrictEqual(nilaiDari({ label: 'kelas_a', skor: [1, 2, 3] }), { skor_0: 1, skor_1: 2, skor_2: 3 });
  assert.strictEqual(keadaan({ terakhir_ms: SEKARANG - 5000, offline_ms: 0 }, SEKARANG), 'daring');
  assert.strictEqual(keadaan({ terakhir_ms: SEKARANG - 300000, offline_ms: 0 }, SEKARANG), 'hilang');
  assert.strictEqual(keadaan({ terakhir_ms: SEKARANG - 20000, offline_ms: SEKARANG - 5000 }, SEKARANG), 'luring');

  const D = await ambilDashboard(wadah, { sekarang: SEKARANG, broker: 'mqtt://x' });
  const st = Object.fromEntries(D.devices.map((d) => [d.device_id, d.state]));
  assert.deepStrictEqual(st, { d1: 'daring', d2: 'hilang', d3: 'luring' });
  assert.strictEqual(D.counters.diterima, 9);
  assert.strictEqual(D.counters.ditolak, 3);
  assert.strictEqual(D.counters.duplikat, 1);
  assert.deepStrictEqual(D.inference[0].nilai, { etilena: 14.17, metana: -0.21 });
  assert.strictEqual(D.dead_letter[0].alasan, 'skema: msg_id hilang');
  console.log('SEMUA ASERSI LULUS');
})().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
