'use strict';
// Langkah 1: kueri SQL ke Cosmos DB -> out/raw/*.jsonl + manifest.json (hash tiap berkas).
// Saringan synthetic/mode dilakukan DI KUERI, bukan di kode sesudahnya.
// Siklus otomatis: bila "dari" di config kosong, batas bawah = awal rentetan pesan terakhir
// (jeda sepi > celah_siklus_menit memutus rentetan). Data lama tidak dihapus, hanya tidak ikut.
const fs = require('fs');
const L = require('./lib');

const NAMA = ['telemetri', 'kejadian', 'surat_mati', 'duplikat'];

function bangunKueri(nama, k) {
  const kond = [], par = [];
  if (nama === 'telemetri' || nama === 'kejadian') {
    kond.push('c.synthetic = @sint'); par.push({ name: '@sint', value: k.sintetis });
    if (k.mode != null) { kond.push('c.mode = @mode'); par.push({ name: '@mode', value: k.mode }); }
  }
  if (k.dari) { kond.push('c.diterima_pada >= @dari'); par.push({ name: '@dari', value: k.dari }); }
  if (k.sampai) { kond.push('c.diterima_pada <= @sampai'); par.push({ name: '@sampai', value: k.sampai }); }
  return { query: 'SELECT * FROM c' + (kond.length ? ' WHERE ' + kond.join(' AND ') : ''), parameters: par };
}
// Dokumen tanpa medan synthetic tidak bisa disaring; jumlahnya DILAPORKAN, bukan dibuang diam-diam
function kueriTanpaSynthetic(k) {
  const kond = ['NOT IS_DEFINED(c.synthetic)'], par = [];
  if (k.dari) { kond.push('c.diterima_pada >= @dari'); par.push({ name: '@dari', value: k.dari }); }
  if (k.sampai) { kond.push('c.diterima_pada <= @sampai'); par.push({ name: '@sampai', value: k.sampai }); }
  return { query: 'SELECT VALUE COUNT(1) FROM c WHERE ' + kond.join(' AND '), parameters: par };
}
const ambil = async (wadah, spec) => (await wadah.items.query(spec).fetchAll()).resources;
const buangSistem = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith('_')));

// Awal siklus = awal rentetan pesan terakhir. Jeda > celah_siklus_menit antar dua pesan memutus rentetan.
async function awalSiklus(wadah, k) {
  const celah = (k.celah_siklus_menit ?? 10) * 60000;
  const spec = { query: 'SELECT VALUE c.diterima_pada FROM c WHERE c.synthetic = @sint',
                 parameters: [{ name: '@sint', value: k.sintetis }] };
  const t = [...(await ambil(wadah.telemetri, spec)), ...(await ambil(wadah.kejadian, spec))]
    .map((x) => Date.parse(x)).filter(Number.isFinite).sort((a, b) => b - a);
  if (!t.length) return null;
  let awal = t[0];
  for (const x of t) { if (awal - x > celah) break; awal = x; }
  return new Date(awal).toISOString();
}

async function jalankan({ wadah, konfig: konfigAsli, keluar = L.p('out', 'raw') }) {
  fs.mkdirSync(keluar, { recursive: true });
  const otomatis = konfigAsli.dari == null && konfigAsli.siklus_otomatis !== false;
  const dari = konfigAsli.dari ?? (otomatis ? await awalSiklus(wadah, konfigAsli) : null);
  const konfig = { ...konfigAsli, dari };
  if (otomatis) console.log(`  siklus otomatis: mulai ${dari ?? '(belum ada data)'} (celah ${konfigAsli.celah_siklus_menit ?? 10} menit)`);

  const manifest = { dibuat: new Date().toISOString(),
    saringan: { sintetis: konfig.sintetis, mode: konfig.mode, dari: konfig.dari, sampai: konfig.sampai },
    siklus: { otomatis, celah_menit: konfigAsli.celah_siklus_menit ?? 10 },
    kueri: {}, berkas: {}, tanpa_synthetic: {} };
  for (const nama of NAMA) {
    const spec = bangunKueri(nama, konfig);
    const baris = (await ambil(wadah[nama], spec)).map(buangSistem)
      .sort((a, b) => String(a.diterima_pada).localeCompare(String(b.diterima_pada)) || String(a.id).localeCompare(String(b.id)));
    const f = `${keluar}/${nama}.jsonl`;
    fs.writeFileSync(f, baris.map((b) => JSON.stringify(b)).join('\n') + (baris.length ? '\n' : ''));
    manifest.kueri[nama] = spec;
    manifest.berkas[nama] = { baris: baris.length, sha256: L.sha256Berkas(f) };
    if (nama === 'telemetri' || nama === 'kejadian') {
      const [n] = await ambil(wadah[nama], kueriTanpaSynthetic(konfig));
      manifest.tanpa_synthetic[nama] = n ?? 0;
    }
    console.log(`  ${nama}: ${baris.length} baris`);
  }
  L.tulisJson(`${keluar}/manifest.json`, manifest);
  return manifest;
}

if (require.main === module) {
  const { CosmosClient } = require('@azure/cosmos');
  const { muatEnv, butuh } = require('../konfig');
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const wadah = Object.fromEntries(NAMA.map((n) => [n, db.container(n)]));
  console.log('[1/4] Kueri Cosmos DB');
  jalankan({ wadah, konfig: L.muatKonfig() }).catch((e) => { console.error('GAGAL kueri:', e.message); process.exit(1); });
}
module.exports = { jalankan, bangunKueri, awalSiklus, NAMA };