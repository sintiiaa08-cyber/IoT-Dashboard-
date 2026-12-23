// Uji rantai laporan dengan Cosmos tiruan. Jalankan: node test_laporan.js
const fs = require('fs'), assert = require('assert'), { spawnSync } = require('child_process');
const L = require('./scripts/lib'), Q = require('./scripts/01_query'), A = require('./scripts/02_aggregate'), S = require('./scripts/03_stat');
const N = require('./scripts/04_nilai_tex'), LINT = require('./scripts/lint_tex');
let lulus = 0;
const uji = (n, f) => { try { f(); lulus++; console.log('  ok   ' + n); } catch (e) { console.error('  GAGAL ' + n + '\n       ' + e.message); process.exitCode = 1; } };
const dekat = (a, b) => assert(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

function wadah(dok) {
  const buat = (docs) => ({ items: { query(spec) {
    const par = Object.fromEntries((spec.parameters || []).map((x) => [x.name, x.value])), q = spec.query;
    let h = docs.filter((d) => !(q.includes('c.synthetic = @sint') && d.synthetic !== par['@sint']) && !(q.includes('NOT IS_DEFINED(c.synthetic)') && 'synthetic' in d)
      && !(q.includes('c.mode = @mode') && d.mode !== par['@mode']));
    h = q.includes('COUNT(1)') ? [h.length] : h.map((d) => ({ ...d, _rid: 'x', _etag: 'y' }));
    return { fetchAll: async () => ({ resources: h }) };
  } } });
  return Object.fromEntries(Object.keys(dok).map((k) => [k, buat(dok[k])]));
}
const T = (s) => `2026-12-20T${s}Z`;
const inf = (id, jam, skor, lat, x = {}) => ({ id, msg_id: id, device_id: 'esp32-live-01', jenis_pesan: 'telemetry_inference', mode: 'live', synthetic: false, skor, latensi_inferensi_us: lat, diterima_pada: T(jam), ...x });
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64');
const JAHAT = 'evil\\input{/etc/passwd}}\\end{document}$\\write18{touch /tmp/pwned_m7}%#_^&~<>|"';
const sim = { mode: 'replay', synthetic: true, device_id: 'esp32-sim-01' };
const DATA = {
  telemetri: [inf('m1', '10:00:00', [10, 1], 100), inf('m2', '10:00:10', [12, 2], 200), inf('m3', '10:00:20', [14, 3], 300), inf('m4', '10:01:20', [16, 4], 400), inf('m5', '10:01:30', [-2, null], 500),
    { id: 'h1', msg_id: 'h1', device_id: 'esp32-live-02', jenis_pesan: 'telemetry_health', mode: 'live', synthetic: false, diterima_pada: T('10:05:00') },
    { id: 'j1', msg_id: 'j1', device_id: JAHAT, jenis_pesan: 'telemetry_health', mode: 'live', synthetic: false, diterima_pada: T('10:06:00') },
    inf('s1', '11:00:00', [777, 888], 999999, sim), inf('s2', '11:00:10', [777, 888], 999999, sim)],
  kejadian: [{ id: 'o1', msg_id: 'o1', device_id: 'esp32-live-01', jenis_pesan: 'state_online', mode: 'live', synthetic: false, diterima_pada: T('09:59:00') },
    { id: 'a1', msg_id: 'a1', device_id: 'esp32-live-01', jenis_pesan: 'event_alarm', tingkat: 'peringatan', mode: 'live', synthetic: false, diterima_pada: T('10:02:00') },
    { id: 'a2', msg_id: 'a2', ...sim, jenis_pesan: 'event_alarm', tingkat: 'kritis', diterima_pada: T('11:01:00') },
    { id: 'x1', msg_id: 'x1', device_id: 'esp32-live-01', jenis_pesan: 'ota_status', diterima_pada: T('10:03:00') }],
  duplikat: [{ id: 'd1', device_id: 'esp32-live-01', msg_id: 'm1', diterima_pada: T('10:00:05') }, { id: 'd2', device_id: 'esp32-sim-01', msg_id: 's1', diterima_pada: T('11:00:05') },
    { id: 'd3', device_id: 'esp32-live-01', msg_id: 'tidak-ada', diterima_pada: T('10:00:06') }],
  surat_mati: [{ id: 'r1', device_id: 'esp32-live-01', kode_alasan: 'skema', diterima_pada: T('10:00:30'), payload_base64: b64({ synthetic: false }) },
    { id: 'r2', device_id: '(tidak-diketahui)', kode_alasan: 'json_rusak', diterima_pada: T('10:00:31'), payload_base64: b64('{rusak') },
    { id: 'r3', device_id: 'esp32-sim-01', kode_alasan: 'skema', diterima_pada: T('11:00:30'), payload_base64: b64({ synthetic: true }) },
    { id: 'r4', device_id: 'esp32-live-01', kode_alasan: 'topik_tidak_dikenal', diterima_pada: T('10:00:32'), payload_base64: b64({ synthetic: false }) }],
};
const baca = (f) => fs.readFileSync(L.p(f), 'utf8');
const teksPdf = () => { const pdf = fs.readdirSync(L.p('laporan')).filter((f) => f.endsWith('.pdf')).sort().pop(); return spawnSync('pdftotext', ['-layout', L.p('laporan', pdf), '-'], { encoding: 'utf8' }).stdout; };
const bangun = (env = {}, arg = []) => spawnSync(process.execPath, ['bangun_laporan.js', '--offline', ...arg], { cwd: L.ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
const log = (r) => (r.stdout || '') + (r.stderr || '');

(async () => {
  fs.rmSync(L.p('out'), { recursive: true, force: true }); fs.rmSync(L.p('laporan'), { recursive: true, force: true });
  const konfig = { ...L.BAWAAN, ...JSON.parse(baca('laporan.config.json')) };
  console.log('== Langkah 1-3 ==');
  const m = await Q.jalankan({ wadah: wadah(DATA), konfig });
  uji('telemetri nyata saja: 7 baris', () => assert.strictEqual(m.berkas.telemetri.baris, 7));
  uji('kejadian nyata saja: 2; tanpa-synthetic dilaporkan 1', () => { assert.strictEqual(m.berkas.kejadian.baris, 2); assert.strictEqual(m.tanpa_synthetic.kejadian, 1); });
  uji('medan _rid/_etag dibuang; hash manifest cocok', () => { assert(!baca('out/raw/telemetri.jsonl').includes('_etag')); assert.strictEqual(m.berkas.telemetri.sha256, L.sha256Berkas(L.p('out/raw/telemetri.jsonl'))); });
  const r = A.jalankan({ konfig });
  uji('ditolak 2 (+1 tak berlabel); duplikat 1 (+2 asal bukan di populasi ini)', () => { assert.deepStrictEqual([r.ditolak_sesuai, r.ditolak_tak_dikategorikan, r.duplikat_sesuai, r.duplikat_tak_dikategorikan], [2, 1, 1, 2]); });
  uji('inferensi.dat bebas angka sintetis', () => { const t = baca('out/dat/inferensi.dat'); assert(!t.includes('777') && !t.includes('999999')); });
  uji('berkas mentah tercemar -> INTEGRITAS menggagalkan', () => { const f = L.p('out/raw/telemetri.jsonl'), a = fs.readFileSync(f, 'utf8'); fs.appendFileSync(f, JSON.stringify(DATA.telemetri[7]) + '\n'); assert.throws(() => A.jalankan({ konfig }), /INTEGRITAS/); fs.writeFileSync(f, a); });
  A.jalankan({ konfig });
  const st = S.jalankan({ konfig, tanpaVersi: true });
  uji('penerimaan: 9 / 2 / 1 / total 12; persen tolak 2/11', () => { assert.deepStrictEqual([st.penerimaan.diterima, st.penerimaan.ditolak, st.penerimaan.duplikat, st.penerimaan.total_pesan], [9, 2, 1, 12]); dekat(st.penerimaan.persen_tolak, 200 / 11); });
  uji('etilena n5 rerata10 sd sqrt50 min-2 median12 maks16 negatif1', () => { const e = st.nilai.g_etilena; assert.strictEqual(e.n, 5); dekat(e.rerata, 10); dekat(e.sd, Math.sqrt(50)); assert.strictEqual(e.min, -2); dekat(e.median, 12); assert.strictEqual(e.negatif, 1); });
  uji('metana: null tidak dihitung (n4, rerata 2,5)', () => { assert.strictEqual(st.nilai.g_metana.n, 4); dekat(st.nilai.g_metana.rerata, 2.5); });
  uji('latensi median300 p95=480 maks500', () => { dekat(st.latensi.median, 300); dekat(st.latensi.p, 480); assert.strictEqual(st.latensi.maks, 500); });
  uji('jeda n4 median10 p95=52,5 maks60 celah1; alarm peringatan1 kritis0', () => { const k = st.ketersediaan; assert.strictEqual(k.jeda_n, 4); dekat(k.jeda_median, 10); dekat(k.jeda_p, 52.5); assert.strictEqual(k.jeda_maks, 60); assert.strictEqual(k.celah_jumlah, 1); assert.deepStrictEqual([k.alarm_peringatan, k.alarm_kritis], [1, 0]); });
  uji('enam kelompok statistik terisi', () => assert.strictEqual(Object.values(st.terisi).filter(Boolean).length, 6));

  console.log('== Langkah 4 dan pengamanan ==');
  N.jalankan();
  uji('p95 = 480,00; negatif memakai minus matematika', () => { const t = baca('out/nilai.tex'); assert(t.includes('nilai@latensi-p\\endcsname{480,00}')); assert(t.includes('\\endcsname{\\ensuremath{-}2,00}')); });
  uji('cacahan bulat (diterima 9), null jadi n/a', () => { assert(baca('out/nilai.tex').includes('nilai@penerimaan-diterima\\endcsname{9}')); assert.strictEqual(N.fmt(null, 'x'), 'n/a'); });
  uji('kunci tabrakan / huruf besar / newline ditolak', () => { assert.throws(() => N.buatNilaiTex({ a_b: 1, a: { b: 2 } }), /bertabrakan/); assert.throws(() => N.buatNilaiTex({ A: 1 }), /tidak valid/); assert.throws(() => N.buatNilaiTex({ 'a\n': 1 }), /tidak valid/); });
  uji('NaN, Infinity, array ditolak', () => { assert.throws(() => N.fmt(NaN, 'x')); assert.throws(() => N.fmt(Infinity, 'x')); assert.throws(() => N.fmt([1], 'x')); });
  uji('escape: baris kosong ganda dan karakter kendali jadi spasi', () => assert(!/[\n\r\t]/.test(N.esc('a\n\nb\tc\u202e'))));
  uji('tabel bangkitan memuat tabular lengkap', () => assert(baca('out/tabel_penolakan.tex').includes('\\begin{tabular}') && baca('out/tabel_penolakan.tex').includes('\\end{tabular}')));
  uji('lint: templat dan tabel lulus', () => { const mm = [['laporan', baca('tex/laporan.tex')], ...fs.readdirSync(L.p('out')).filter((f) => f.startsWith('tabel_')).map((f) => [f, baca('out/' + f)])].flatMap(([n, t]) => LINT.periksa(t, n)); assert(mm.length === 0, mm.join(' | ')); });
  uji('lint: angka diketik ditolak; \\write18/\\input mutlak/../ ditolak; timpa \\nilai ditolak', () => { assert.strictEqual(LINT.periksa('\\begin{document}\nRata-rata 42 ppm\n').length, 1); assert(LINT.periksa('\\immediate\\write18{ls}').length); assert(LINT.periksa('\\input{/etc/passwd}').length); assert(LINT.periksa('\\input{../x}').length); assert(LINT.periksa('\\renewcommand{\\nilai}[1]{9}').length); });

  console.log('== Satu perintah: gnuplot + pdflatex ==');
  fs.rmSync('/tmp/pwned_m7', { force: true });
  let b = bangun();
  uji('bangun_laporan.js --offline selesai', () => assert.strictEqual(b.status, 0, log(b).slice(-2500)));
  if (b.status === 0) {
    const t = teksPdf();
    uji('tiga grafik gnuplot terbentuk', () => ['nilai_waktu', 'latensi', 'penerimaan_jam'].forEach((n) => assert(fs.existsSync(L.p(`out/plots/${n}.pdf`)))));
    uji('PDF memuat 480,00 / 300,00 / 7,07 / 18,18', () => ['480,00', '300,00', '7,07', '18,18'].forEach((x) => assert(t.includes(x), 'tidak ada: ' + x)));
    uji('PDF tanpa angka sintetis', () => { assert(!t.includes('777,00')); assert(!t.includes('999.999')); });
    uji('PDF: DATA NYATA, metadata, hash, Keterbatasan', () => ['DATA NYATA', 'Halaman metadata', 'Hash SHA', 'Keterbatasan'].forEach((x) => assert(t.includes(x), x)));
    uji('injeksi: teks jahat tercetak biasa, tidak dieksekusi', () => { assert(t.includes('input{/etc/passwd}')); assert(!fs.existsSync('/tmp/pwned_m7')); assert(!t.includes('root:x:')); });
    uji('salinan bukti tersimpan', () => { const d = fs.readdirSync(L.p('laporan')).find((f) => f.endsWith('-sumber')); ['stat.json', 'nilai.tex', 'laporan.tex', 'manifest.json'].forEach((n) => assert(fs.existsSync(L.p('laporan', d, n)), n)); });
  }
  console.log('== Populasi sintetis ==');
  fs.rmSync(L.p('out'), { recursive: true, force: true });
  await Q.jalankan({ wadah: wadah(DATA), konfig: { ...konfig, sintetis: true } });
  b = bangun({ LAPORAN_SINTETIS: '1' });
  uji('mode sintetis terbangun', () => assert.strictEqual(b.status, 0, log(b).slice(-2500)));
  if (b.status === 0) { const t = teksPdf(); uji('berlabel DATA SINTETIS, hanya angka sintetis', () => { assert(t.includes('DATA SINTETIS')); assert(t.includes('888,00')); assert(!t.includes('480,00')); assert(!t.includes('esp32-live')); }); }
  console.log('== Mode replay dan nilai.<gas>_ppm ==');
  fs.rmSync(L.p('out'), { recursive: true, force: true });
  const rep = (id, jam, e, m) => ({ id, msg_id: id, device_id: 'esp32-enose-01', jenis_pesan: 'telemetry_inference', mode: 'replay', synthetic: false, skor: null, nilai: { etilena_ppm: e, metana_ppm: m }, latensi_inferensi_us: 260, diterima_pada: T(jam) });
  await Q.jalankan({ wadah: wadah({ telemetri: [rep('p1', '12:00:00', 10, 100), rep('p2', '12:00:10', 20, 200)], kejadian: [], surat_mati: [], duplikat: [] }), konfig });
  b = bangun();
  uji('mode replay terbangun; nilai dibaca dari nilai.<gas>_ppm walau skor null', () => { assert.strictEqual(b.status, 0, log(b).slice(-2500)); const t = teksPdf(); assert(t.includes('MODE REPLAY')); assert(t.includes('bukan akurasi')); assert(t.includes('15,00')); assert(t.includes('150,00')); assert(!t.includes('DATA NYATA')); });
  console.log('== Data kosong ==');
  fs.rmSync(L.p('out'), { recursive: true, force: true });
  await Q.jalankan({ wadah: wadah({ telemetri: [], kejadian: [], surat_mati: [], duplikat: [] }), konfig });
  b = bangun();
  uji('PDF kosong tetap jadi dan jujur', () => { assert.strictEqual(b.status, 0, log(b).slice(-2500)); const t = teksPdf(); assert(t.includes('Tidak ada data pada populasi ini')); assert(t.includes('penerimaan')); });
  b = bangun({}, ['--ketat']);
  uji('--ketat menggagalkan bila ada kelompok kosong', () => assert.notStrictEqual(b.status, 0));
  console.log(`\n${process.exitCode ? 'ADA YANG GAGAL' : 'SEMUA UJI LULUS'} (${lulus} lulus)`);
})();
