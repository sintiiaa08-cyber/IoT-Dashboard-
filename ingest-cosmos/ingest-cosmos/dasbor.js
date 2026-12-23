// Menyusun data untuk dashboard dari 4 container Cosmos. Semua angka dihitung dari isi database.
const SATUAN = 'ppm';           // satuan nilai model P3 (konfirmasi ke 5A)
const AMBANG_DARING_MS = 30_000; // data lebih lama dari ini = tidak lagi "daring"
const MANDEK_MENIT = 15;

const q = async (wadah, nama, query, parameters = []) =>
  (await wadah[nama].items.query({ query, parameters }).fetchAll()).resources;
const ms = (iso) => (iso ? Date.parse(iso) : 0);

// skor [14.17, 66.53] + label "etilena_metana" -> { etilena: 14.17, metana: 66.53 }
function nilaiDari(d) {
  const skor = Array.isArray(d.skor) ? d.skor : [];
  const nama = typeof d.label === 'string' ? d.label.split('_') : [];
  const nilai = {};
  skor.forEach((v, i) => { nilai[nama.length === skor.length ? nama[i] : 'skor_' + i] = v; });
  return nilai;
}

// daring = data terbaru; luring = ada pemberitahuan offline (LWT) yang lebih baru dari data; hilang = diam tanpa kabar
function keadaan({ terakhir_ms, offline_ms }, sekarang) {
  if (offline_ms && offline_ms >= terakhir_ms) return 'luring';
  if (sekarang - terakhir_ms <= AMBANG_DARING_MS) return 'daring';
  return 'hilang';
}

async function ambilDashboard(wadah, { sintetis = true, broker = '', sekarang = Date.now() } = {}) {
  const f = sintetis ? '' : ' AND (NOT IS_DEFINED(c.synthetic) OR c.synthetic = false)';
  const jam1 = sekarang - 3_600_000, jam24 = sekarang - 86_400_000;
  const iso = (t) => new Date(t).toISOString();
  const filterNama = (n) => (n === 'telemetri' || n === 'kejadian' ? f : '');

  const hitung = async (nama, sejak) => {
    const p = sejak ? [{ name: '@t', value: iso(sejak) }] : [];
    const sql = `SELECT VALUE COUNT(1) FROM c WHERE IS_DEFINED(c.id)${sejak ? ' AND c.diterima_pada >= @t' : ''}${filterNama(nama)}`;
    return (await q(wadah, nama, sql, p))[0] ?? 0;
  };
  const kelompok = (nama) =>
    q(wadah, nama, `SELECT c.device_id, COUNT(1) AS n FROM c WHERE IS_DEFINED(c.id)${filterNama(nama)} GROUP BY c.device_id`);
  const waktu = (nama) =>
    q(wadah, nama, `SELECT TOP 20000 c.diterima_pada FROM c WHERE c.diterima_pada >= @t${filterNama(nama)}`, [{ name: '@t', value: iso(jam24) }]);

  const [terakhir, state, inferensi, alarm, mati, tot, j1, j24, kel, wkt] = await Promise.all([
    q(wadah, 'telemetri', 'SELECT c.device_id, MAX(c.diterima_pada) AS terakhir FROM c WHERE IS_DEFINED(c.id) GROUP BY c.device_id'),
    q(wadah, 'kejadian', "SELECT TOP 200 c.device_id, c.status, c.online, c.diterima_pada FROM c WHERE c.jenis_pesan = 'state_online' ORDER BY c.diterima_pada DESC"),
    q(wadah, 'telemetri', `SELECT TOP 100 c.device_id, c.diterima_pada, c.label, c.skor, c.latensi_inferensi_us, c.model_id, c.tugas, c.fw_version, c.mode, c.synthetic FROM c WHERE c.jenis_pesan = 'telemetry_inference'${f} ORDER BY c.diterima_pada DESC`),
    q(wadah, 'kejadian', `SELECT TOP 50 c.device_id, c.jenis, c.tingkat, c.pesan, c.diterima_pada, c.synthetic FROM c WHERE c.jenis_pesan = 'event_alarm'${f} ORDER BY c.diterima_pada DESC`),
    q(wadah, 'surat_mati', 'SELECT TOP 50 c.id, c.diterima_pada, c.topik, c.kode_alasan, c.alasan, c.jenis_skema, c.payload_teks FROM c ORDER BY c.diterima_pada DESC'),
    Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => hitung(n))),
    Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => hitung(n, jam1))),
    Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => hitung(n, jam24))),
    Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map(kelompok)),
    Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map(waktu)),
  ]);

  // perangkat + keadaan
  const lastMs = Object.fromEntries(terakhir.map((r) => [r.device_id, ms(r.terakhir)]));
  const offlineMs = {};
  for (const s of state) {
    const off = s.status === 'offline' || s.online === false;
    if (off && !(s.device_id in offlineMs)) offlineMs[s.device_id] = ms(s.diterima_pada);
    if (!off && !(s.device_id in offlineMs)) offlineMs[s.device_id] = 0; // status terbaru = online
  }
  const ids = [...new Set([...Object.keys(lastMs), ...Object.keys(offlineMs)])].sort();
  const devices = ids.map((id) => {
    const baris = inferensi.find((r) => r.device_id === id) || {};
    return { device_id: id, last_seen_ms: lastMs[id] || 0, fw_version: baris.fw_version, mode: baris.mode, synthetic: baris.synthetic,
      state: keadaan({ terakhir_ms: lastMs[id] || 0, offline_ms: offlineMs[id] || 0 }, sekarang) };
  });

  // penghitung
  const [t, k, s, d] = tot, [t1, k1, s1, d1] = j1, [t24, k24, , d24] = j24;
  const counters = { diterima: t + k, ditolak: s, duplikat: d, per_jam_ini: t1 + k1, rerata_24j: Math.round((t24 + k24) / 24 * 10) / 10,
    duplikat_jam_ini: d1, duplikat_rerata_24j: Math.round(d24 / 24 * 10) / 10 };

  const pd = {};
  const tambah = (rows, kunci) => rows.forEach((r) => { (pd[r.device_id] ??= { device_id: r.device_id, diterima: 0, ditolak: 0, duplikat: 0 })[kunci] += r.n; });
  tambah(kel[0], 'diterima'); tambah(kel[1], 'diterima'); tambah(kel[2], 'ditolak'); tambah(kel[3], 'duplikat');
  const per_device = Object.values(pd).map((r) => ({ ...r, update_ms: lastMs[r.device_id] || 0 }));

  const jam = {};
  const lompat = (rows, kunci) => rows.forEach((r) => {
    const dt = new Date(ms(r.diterima_pada)); dt.setMinutes(0, 0, 0);
    (jam[dt.getTime()] ??= { diterima: 0, ditolak: 0, duplikat: 0 })[kunci]++;
  });
  lompat(wkt[0], 'diterima'); lompat(wkt[1], 'diterima'); lompat(wkt[2], 'ditolak'); lompat(wkt[3], 'duplikat');
  const hourly = Object.keys(jam).map(Number).sort((a, b) => a - b)
    .map((h) => ({ jam: String(new Date(h).getHours()).padStart(2, '0') + ':00', ...jam[h] }));

  return {
    devices, counters, per_device, hourly,
    inference: inferensi.map((r) => ({ received_at_ms: ms(r.diterima_pada), device_id: r.device_id, label: r.label, nilai: nilaiDari(r),
      nilai_satuan: SATUAN, latensi_inferensi_us: r.latensi_inferensi_us, model_id: r.model_id, tugas: r.tugas, fw_version: r.fw_version,
      mode: r.mode, synthetic: r.synthetic })),
    alarms: alarm.map((r) => ({ waktu_ms: ms(r.diterima_pada), device_id: r.device_id, jenis: r.jenis, tingkat: r.tingkat, pesan: r.pesan, synthetic: r.synthetic })),
    dead_letter: mati.map((r) => ({ id: r.id.slice(0, 8), waktu_ms: ms(r.diterima_pada), topik: r.topik, alasan: `${r.kode_alasan}: ${r.alasan}`,
      skema: r.jenis_skema, muatan: r.payload_teks })),
    ota: { mandek_menit: MANDEK_MENIT, firmware: [], campaigns: [] }, // server OTA belum ada
    platform: { broker, database: 'Azure Cosmos DB (kueri SQL)', kontrak: 'v1.0' },
    laporan: [],
  };
}

module.exports = { ambilDashboard, nilaiDari, keadaan, SATUAN };
