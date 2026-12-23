'use strict';
// Langkah 3: out/dat/*.dat -> out/stat.json. Satu-satunya sumber angka untuk laporan.
// Enam kelompok statistik wajib: penerimaan, penolakan, perangkat, nilai, latensi, ketersediaan.
const { execFileSync } = require('child_process');
const L = require('./lib');

const versi = (cmd, args = ['--version']) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 }).split('\n')[0].trim().slice(0, 100); }
  catch { return 'tidak terdeteksi'; }
};
// Label data menurut synthetic DAN mode. Data mode replay tidak boleh diklaim sebagai pengenalan gas nyata.
function labelData(sintetis, modeAda) {
  const replay = modeAda.includes('replay'), live = modeAda.includes('live');
  const daftar = modeAda.join(', ') || 'tidak diketahui';
  if (sintetis) return { label: 'DATA SINTETIS (synthetic = true)', peringatan: 'Seluruh angka berasal dari penerbit tiruan atau uji beban. Ini bukan akurasi mengenali gas nyata.' };
  if (replay && live) return { label: `DATA CAMPURAN MODE (${daftar})`, peringatan: 'Laporan memuat data mode live dan mode replay sekaligus. Angka replay berasal dari cuplikan dataset yang diputar ulang di papan dan bukan akurasi mengenali gas nyata. Sebaiknya bangkitkan laporan terpisah per mode.' };
  if (replay) return { label: 'DATA PAPAN MODE REPLAY (synthetic = false)', peringatan: 'Data dikirim papan fisik, tetapi isinya cuplikan dataset yang diputar ulang (mode replay). Angka ini bukan akurasi mengenali gas nyata.' };
  if (live) return { label: 'DATA NYATA MODE LIVE (synthetic = false)', peringatan: 'Hanya data dengan synthetic = false dari sensor asli. Data sintetis dikecualikan.' };
  return { label: 'DATA NYATA (synthetic = false)', peringatan: 'Hanya data dengan synthetic = false. Data sintetis dikecualikan. Tidak ada data pada populasi ini, atau mode tidak diketahui.' };
}
const persen = (a, b) => (b > 0 ? (a / b) * 100 : null);

function jalankan({ konfig = L.muatKonfig(), dat = L.p('out', 'dat'), raw = L.p('out', 'raw'), tanpaVersi = false } = {}) {
  const ringkas = L.bacaJson(`${dat}/ringkas.json`);
  const manifest = L.bacaJson(`${raw}/manifest.json`);
  const inf = L.bacaDat(`${dat}/inferensi.dat`).map((r) => ({ t: L.angka(r[0]), dev: r[1], lat: L.angka(r[3]), gas: r.slice(4).map(L.angka) }));
  const sDev = L.pembuatSlug('d_'), sKode = L.pembuatSlug('k_'), sGas = L.pembuatSlug('g_');

  const diterima = ringkas.baris.telemetri + ringkas.baris.kejadian;
  const ditolak = ringkas.ditolak_sesuai, duplikat = ringkas.duplikat_sesuai;
  const penerimaan = {
    diterima, diterima_telemetri: ringkas.baris.telemetri, diterima_kejadian: ringkas.baris.kejadian, diterima_inferensi: ringkas.telemetri_inferensi,
    ditolak, duplikat, total_pesan: diterima + ditolak + duplikat,
    persen_tolak: persen(ditolak, diterima + ditolak), persen_duplikat: persen(duplikat, diterima + duplikat),
    ditolak_tak_dikategorikan: ringkas.ditolak_tak_dikategorikan, duplikat_tak_dikategorikan: ringkas.duplikat_tak_dikategorikan,
  };

  const penolakan = { jenis: 0 };
  for (const [kode, jml] of L.bacaDat(`${dat}/penolakan.dat`)) {
    penolakan[sKode(kode)] = { nama: kode, jumlah: Number(jml), persen: persen(Number(jml), ditolak) };
    penolakan.jenis++;
  }

  const iso = (e) => (Number.isFinite(L.angka(e)) ? new Date(L.angka(e) * 1000).toISOString().replace('.000Z', 'Z') : 'n/a');
  const perangkat = { jumlah: 0 };
  for (const r of L.bacaDat(`${dat}/perangkat.dat`)) {
    perangkat[sDev(r[0])] = { nama: r[0], diterima: Number(r[1]), ditolak: Number(r[2]), duplikat: Number(r[3]), pertama: iso(r[4]), terakhir: iso(r[5]) };
    perangkat.jumlah++;
  }

  // nilai negatif TIDAK dipotong: angka laporan harus sama dengan datanya
  const nilai = { jumlah_gas: konfig.nama_gas.length, satuan: konfig.satuan };
  konfig.nama_gas.forEach((g, i) => { nilai[sGas(g)] = { nama: g, ...L.statDasar(inf.map((r) => r.gas[i])) }; });

  const lat = inf.map((r) => r.lat).filter(Number.isFinite).sort((a, b) => a - b);
  const latensi = { n: lat.length, min: lat[0] ?? null, median: L.persentil(lat, 50), persentil: konfig.persentil,
    p: L.persentil(lat, konfig.persentil), maks: lat[lat.length - 1] ?? null };

  const perDev = new Map();
  inf.forEach((r) => { if (!perDev.has(r.dev)) perDev.set(r.dev, []); perDev.get(r.dev).push(r.t); });
  const jeda = [];
  for (const ts of perDev.values()) { ts.sort((a, b) => a - b); for (let i = 1; i < ts.length; i++) jeda.push(ts[i] - ts[i - 1]); }
  jeda.sort((a, b) => a - b);
  const alarm = L.bacaDat(`${dat}/kejadian.dat`).filter((r) => r[2] === 'event_alarm');
  const tingkat = (t) => alarm.filter((r) => r[3] === t).length;
  const ketersediaan = {
    jeda_n: jeda.length, jeda_median: L.persentil(jeda, 50), jeda_p: L.persentil(jeda, konfig.persentil), jeda_maks: jeda[jeda.length - 1] ?? null,
    celah_ambang: konfig.celah_detik, celah_jumlah: jeda.filter((x) => x > konfig.celah_detik).length,
    alarm_total: alarm.length, alarm_info: tingkat('info'), alarm_peringatan: tingkat('peringatan'), alarm_kritis: tingkat('kritis'),
  };

  const terisi = {
    penerimaan: penerimaan.total_pesan > 0, penolakan: penerimaan.total_pesan > 0, perangkat: perangkat.jumlah > 0,
    nilai: Object.values(nilai).some((v) => v && typeof v === 'object' && v.n > 0),
    latensi: latensi.n > 0, ketersediaan: ketersediaan.jeda_n > 0,
  };
  const kosong = Object.entries(terisi).filter(([, v]) => !v).map(([k]) => k);

  const modeAda = ringkas.mode_ditemukan.filter((m) => m !== '-');
  const label = labelData(konfig.sintetis, modeAda);
  const meta = {
    kelas: konfig.kelas, judul: konfig.judul, kontrak: konfig.kontrak,
    waktu_bangkit: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    label_data: label.label, peringatan: label.peringatan,
    filter_synthetic: konfig.sintetis ? 'true (hanya sintetis)' : 'false (hanya nyata)',
    filter_mode: konfig.mode ?? 'semua mode',
    jendela: `${konfig.dari ?? 'tanpa batas bawah'} s.d. ${konfig.sampai ?? 'tanpa batas atas'}`,
    mode_ditemukan: ringkas.mode_ditemukan.join(', ') || 'n/a',
    tanpa_synthetic_telemetri: manifest.tanpa_synthetic.telemetri ?? 0, tanpa_synthetic_kejadian: manifest.tanpa_synthetic.kejadian ?? 0,
    baris_telemetri: ringkas.baris.telemetri, baris_kejadian: ringkas.baris.kejadian, baris_surat_mati: ringkas.baris.surat_mati, baris_duplikat: ringkas.baris.duplikat,
    versi_node: process.version,
    versi_gnuplot: tanpaVersi ? 'tidak dicek' : versi('gnuplot'),
    versi_pdflatex: tanpaVersi ? 'tidak dicek' : versi('pdflatex'),
    commit_git: tanpaVersi ? 'tidak dicek' : versi('git', ['rev-parse', '--short=12', 'HEAD']),
    sha_telemetri: L.potongHash(manifest.berkas.telemetri.sha256), sha_kejadian: L.potongHash(manifest.berkas.kejadian.sha256),
    sha_surat_mati: L.potongHash(manifest.berkas.surat_mati.sha256), sha_duplikat: L.potongHash(manifest.berkas.duplikat.sha256),
    sha_kueri: L.potongHash(L.sha256Teks(JSON.stringify(manifest.kueri))),
    sha_config: L.potongHash(L.sha256Teks(JSON.stringify(konfig))),
    kelompok_terisi: Object.values(terisi).filter(Boolean).length, kelompok_total: Object.keys(terisi).length,
    kelompok_kosong: kosong.join(', ') || 'tidak ada',
  };
  const stat = { meta, penerimaan, penolakan, perangkat, nilai, latensi, ketersediaan, terisi };
  L.tulisJson(L.p('out', 'stat.json'), stat);
  console.log(`  kelompok terisi: ${meta.kelompok_terisi}/${meta.kelompok_total}` + (kosong.length ? `  (KOSONG: ${kosong.join(', ')})` : ''));
  return stat;
}

if (require.main === module) {
  console.log('[3/4] Statistik -> stat.json');
  try { jalankan(); } catch (e) { console.error('GAGAL statistik:', e.message); process.exit(1); }
}
module.exports = { jalankan };
