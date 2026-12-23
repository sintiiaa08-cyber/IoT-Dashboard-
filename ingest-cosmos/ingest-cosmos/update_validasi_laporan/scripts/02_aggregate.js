'use strict';
// Langkah 2: out/raw/*.jsonl -> out/dat/*.dat (tabel TSV untuk gnuplot DAN langkah statistik).
const L = require('./lib');

// Kontrak: regresi memakai d.nilai.<gas>_ppm (skor = null). Cadangan: d.skor (array) bila nilai tidak ada.
const nilaiGas = (d, n) => n.map((g, i) => {
  let v = NaN;
  if (d.nilai && typeof d.nilai === 'object' && !Array.isArray(d.nilai)) {
    const x = d.nilai[`${L.slug(g)}_ppm`] ?? d.nilai[L.slug(g)] ?? d.nilai[g];
    if (x != null) v = Number(x);
  }
  if (!Number.isFinite(v) && Array.isArray(d.skor) && d.skor[i] != null) v = Number(d.skor[i]);
  return Number.isFinite(v) ? v : NaN;
});
// Surat mati/duplikat tidak membawa medan synthetic sendiri: ambil dari muatan asli / dokumen asal
function syntheticDariMuatan(d) {
  try {
    const t = d.payload_base64 ? Buffer.from(d.payload_base64, 'base64').toString('utf8') : (d.payload_teks || '');
    const o = JSON.parse(t);
    return o && typeof o === 'object' && typeof o.synthetic === 'boolean' ? o.synthetic : null;
  } catch { return null; }
}

function jalankan({ konfig = L.muatKonfig(), masuk = L.p('out', 'raw'), keluar = L.p('out', 'dat') } = {}) {
  const baca = (n) => L.bacaJsonl(`${masuk}/${n}.jsonl`);
  const telemetri = baca('telemetri'), kejadian = baca('kejadian'), mati = baca('surat_mati'), dup = baca('duplikat');

  // Pemeriksaan integritas: berkas mentah tidak boleh memuat dokumen di luar saringan
  for (const [nama, arr] of [['telemetri', telemetri], ['kejadian', kejadian]]) {
    const salah = arr.filter((d) => d.synthetic !== konfig.sintetis || (konfig.mode != null && d.mode !== konfig.mode));
    if (salah.length) throw new Error(`INTEGRITAS: ${salah.length} dokumen di ${nama} melanggar saringan synthetic/mode (contoh msg_id: ${salah[0].msg_id}). Laporan dibatalkan.`);
  }
  const kunci = (d) => `${d.device_id}\u0000${d.msg_id}`;
  const asal = new Map();
  [...telemetri, ...kejadian].forEach((d) => asal.set(kunci(d), d.synthetic));

  const matiOk = [], matiTak = [];
  for (const d of mati) { const s = syntheticDariMuatan(d); if (s === konfig.sintetis) matiOk.push(d); else if (s === null) matiTak.push(d); }
  const dupOk = [], dupTak = [];
  for (const d of dup) { const s = asal.get(kunci(d)); if (s === konfig.sintetis) dupOk.push(d); else if (s === undefined) dupTak.push(d); }

  // inferensi.dat: epoch device mode latensi_us gas...
  const inferensi = telemetri.filter((d) => d.jenis_pesan === 'telemetry_inference' || Array.isArray(d.skor) || (d.nilai && typeof d.nilai === 'object'))
    .map((d) => [L.epoch(d.diterima_pada), d.device_id, d.mode ?? '-', Number(d.latensi_inferensi_us ?? NaN), ...nilaiGas(d, konfig.nama_gas)])
    .filter((r) => Number.isFinite(r[0]));
  L.tulisDat(`${keluar}/inferensi.dat`, ['epoch', 'device', 'mode', 'latensi_us', ...konfig.nama_gas.map(L.slug)], inferensi);

  // penerimaan.dat per jam (UTC)
  const jam = new Map();
  const taruh = (iso, k) => { const e = L.epoch(iso); if (!Number.isFinite(e)) return; const j = Math.floor(e / 3600) * 3600; const r = jam.get(j) || [0, 0, 0]; r[k]++; jam.set(j, r); };
  [...telemetri, ...kejadian].forEach((d) => taruh(d.diterima_pada, 0));
  matiOk.forEach((d) => taruh(d.diterima_pada, 1));
  dupOk.forEach((d) => taruh(d.diterima_pada, 2));
  L.tulisDat(`${keluar}/penerimaan.dat`, ['epoch_jam', 'diterima', 'ditolak', 'duplikat'],
    [...jam.entries()].sort((a, b) => a[0] - b[0]).map(([j, r]) => [j, ...r]));

  // penolakan.dat per kode alasan
  const alasan = new Map();
  matiOk.forEach((d) => { const k = d.kode_alasan || 'tanpa_kode'; alasan.set(k, (alasan.get(k) || 0) + 1); });
  L.tulisDat(`${keluar}/penolakan.dat`, ['kode_alasan', 'jumlah'], [...alasan.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));

  // perangkat.dat
  const dev = new Map();
  const ambilDev = (id) => { if (!dev.has(id)) dev.set(id, { dt: 0, tl: 0, dp: 0, a: Infinity, b: -Infinity }); return dev.get(id); };
  [...telemetri, ...kejadian].forEach((d) => { const r = ambilDev(d.device_id); r.dt++; const e = L.epoch(d.diterima_pada); if (Number.isFinite(e)) { r.a = Math.min(r.a, e); r.b = Math.max(r.b, e); } });
  matiOk.forEach((d) => ambilDev(d.device_id || '(tidak-diketahui)').tl++);
  dupOk.forEach((d) => ambilDev(d.device_id || '(tidak-diketahui)').dp++);
  L.tulisDat(`${keluar}/perangkat.dat`, ['device', 'diterima', 'ditolak', 'duplikat', 'pertama', 'terakhir'],
    [...dev.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([id, r]) => [id, r.dt, r.tl, r.dp, Number.isFinite(r.a) ? r.a : NaN, Number.isFinite(r.b) ? r.b : NaN]));

  // kejadian.dat
  L.tulisDat(`${keluar}/kejadian.dat`, ['epoch', 'device', 'jenis_pesan', 'tingkat'],
    kejadian.map((d) => [L.epoch(d.diterima_pada), d.device_id, d.jenis_pesan ?? '-', d.tingkat ?? '-']).filter((r) => Number.isFinite(r[0])));

  const ringkas = {
    baris: { telemetri: telemetri.length, kejadian: kejadian.length, surat_mati: mati.length, duplikat: dup.length },
    telemetri_inferensi: inferensi.length,
    ditolak_sesuai: matiOk.length, ditolak_tak_dikategorikan: matiTak.length,
    duplikat_sesuai: dupOk.length, duplikat_tak_dikategorikan: dupTak.length,
    ada: { inferensi: inferensi.length > 0, penerimaan: jam.size > 0 },
    gas: konfig.nama_gas,
    mode_ditemukan: [...new Set([...telemetri, ...kejadian].map((d) => d.mode ?? '-'))].sort(),
  };
  L.tulisJson(`${keluar}/ringkas.json`, ringkas);
  console.log(`  inferensi: ${inferensi.length} baris, jam: ${jam.size}, perangkat: ${dev.size}`);
  return ringkas;
}

if (require.main === module) {
  console.log('[2/4] Agregasi ke .dat');
  try { jalankan(); } catch (e) { console.error('GAGAL agregasi:', e.message); process.exit(1); }
}
module.exports = { jalankan };
