// Server OTA (M6): registri firmware, manifest, pengiriman potongan dengan kendali laju,
// progres per perangkat, kampanye gagal. Status mandek dihitung dashboard dari updated_ms.
//
// KONTRAK OTA: semua nama topik dan nama medan yang dipakai tim 5A ada di objek KONTRAK di bawah.
// Kalau kontrak OTA v1.0 kalian berbeda, ubah HANYA bagian ini. Skema JSON tidak disentuh.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KONTRAK = {
  awalan: 'iot5/kel15',                                   // topik perangkat: <awalan>/<device_id>/...
  topikManifest: (a, d) => `${a}/${d}/ota/manifest`,      // server -> perangkat
  topikPotongan: (a, d) => `${a}/${d}/ota/chunk`,         // server -> perangkat
  // perangkat -> server (topik berakhiran ota/ack dan ota/status)
  bacaAck: (o) => ({ kampanye: o.id_kampanye ?? o.campaign_id, indeks: o.indeks ?? o.index ?? o.chunk }),
  bacaStatus: (o) => ({ kampanye: o.id_kampanye ?? o.campaign_id, keadaan: String(o.keadaan ?? o.state ?? o.status ?? '').toUpperCase(),
    keterangan: o.keterangan ?? o.reason ?? '' }),
  keadaanSelesai: ['APPLIED', 'SUCCESS', 'DONE', 'SELESAI', 'BOOTED'],
  keadaanRollback: ['ROLLBACK', 'ROLLED_BACK'],
  keadaanGagal: ['FAILED', 'ERROR', 'GAGAL', 'REJECTED'],
};

const MAKS_FIRMWARE = 8 * 1024 * 1024;
const RE_VERSI = /^[0-9A-Za-z._-]{1,32}$/;
const galat = (kode, pesan) => Object.assign(new Error(pesan), { http: kode });

function buatOta({ wadah, publish, folder, kontrak = KONTRAK, now = Date.now, setelan = {} }) {
  const S = { jendela: 4, jeda_ms: 50, timeout_ms: 5000, maks_ulang: 5, ...setelan };
  const aktif = new Map(); // id kampanye -> keadaan kerja di memori
  fs.mkdirSync(folder, { recursive: true });

  const daftar = async (nama) => (await wadah[nama].items.readAll().fetchAll()).resources;
  const bersih = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith('_')));

  async function daftarkanFirmware({ versi, kode, catatan = '', bytes, sha256Klien = '' }) {
    if (!RE_VERSI.test(versi || '')) throw galat(400, 'versi hanya boleh huruf, angka, titik, minus, garis bawah (maks 32)');
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw galat(400, 'berkas firmware kosong');
    if (bytes.length > MAKS_FIRMWARE) throw galat(413, 'berkas firmware terlalu besar (maks 8 MB)');
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha256Klien && sha256Klien.toLowerCase() !== sha256) throw galat(400, 'SHA256 tidak cocok, berkas rusak saat diunggah');
    const doc = { id: versi, versi, kode: Number(kode) || 0, catatan: String(catatan).slice(0, 500), sha256, ukuran: bytes.length,
      berkas: sha256 + '.bin', diunggah_pada: new Date(now()).toISOString() };
    try { await wadah.firmware.items.create(doc); } catch (e) {
      if (e.code === 409) throw galat(409, `versi ${versi} sudah ada di registri`);
      throw e;
    }
    fs.writeFileSync(path.join(folder, doc.berkas), bytes);
    return doc;
  }

  const listFirmware = async () => (await daftar('firmware')).map(bersih).sort((a, b) => b.diunggah_pada.localeCompare(a.diunggah_pada));
  const listKampanye = async () => (await daftar('kampanye_ota')).map(bersih).sort((a, b) => b.mulai_ms - a.mulai_ms);

  async function simpan(c) {
    c.updated_ms = now();
    c.durasi_s = Math.round((c.updated_ms - c.mulai_ms) / 1000);
    await wadah.kampanye_ota.items.upsert(c);
  }

  async function akhiri(k, status, keadaan, keterangan) {
    if (k.selesai) return;
    k.selesai = true; clearTimeout(k.timer);
    Object.assign(k.doc, { status, keadaan, keterangan });
    aktif.delete(k.doc.id);
    await simpan(k.doc);
  }

  async function luncurkan({ versi, device_id, chunk_bytes = 1024, synthetic = false }) {
    if (!RE_VERSI.test(device_id || '') ) throw galat(400, 'device_id tidak valid');
    chunk_bytes = Number(chunk_bytes);
    if (!Number.isInteger(chunk_bytes) || chunk_bytes < 64 || chunk_bytes > 8192) throw galat(400, 'ukuran potongan harus 64..8192 byte');
    const fw = (await daftar('firmware')).find((f) => f.versi === versi);
    if (!fw) throw galat(404, `versi ${versi} tidak ada di registri`);
    for (const k of aktif.values()) if (k.doc.device_id === device_id) throw galat(409, `perangkat ${device_id} masih punya kampanye berjalan (${k.doc.id})`);
    const bytes = fs.readFileSync(path.join(folder, fw.berkas));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== fw.sha256) throw galat(500, 'berkas firmware di penyimpanan rusak (SHA256 berubah)');
    const total = Math.ceil(bytes.length / chunk_bytes);
    const id = 'c-' + now().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
    const doc = { id, versi, device_id, keadaan: 'MENGIRIM_MANIFEST', status: 'berjalan', keterangan: '', chunk_bytes, total, terkirim: 0,
      ukuran: bytes.length, sha256: fw.sha256, mulai_ms: now(), updated_ms: now(), durasi_s: 0, synthetic: !!synthetic };
    const k = { doc, bytes, berikut: 0, ack: new Set(), kirimPada: new Map(), ulang: new Map(), timer: null, selesai: false, terakhirSimpan: 0 };
    aktif.set(id, k);
    await simpan(doc);
    await publish(kontrak.topikManifest(kontrak.awalan, device_id), JSON.stringify({
      id_kampanye: id, versi, kode_versi: fw.kode, ukuran: bytes.length, sha256: fw.sha256, ukuran_potongan: chunk_bytes, jumlah_potongan: total }));
    doc.keadaan = 'MENGIRIM_POTONGAN';
    await simpan(doc);
    pompa(k);
    return bersih(doc);
  }

  // Kendali laju: paling banyak S.jendela potongan belum di-ack, jeda S.jeda_ms antar kiriman.
  // Potongan tanpa ack setelah S.timeout_ms dikirim ulang; lewat S.maks_ulang kali -> kampanye gagal.
  function pompa(k) {
    if (k.selesai) return;
    clearTimeout(k.timer);
    const tunda = (ms) => { k.timer = setTimeout(() => pompa(k), ms); };
    const nowMs = now();
    for (const [i, t] of k.kirimPada) {
      if (k.ack.has(i) || nowMs - t < S.timeout_ms) continue;
      const n = (k.ulang.get(i) || 0) + 1;
      if (n > S.maks_ulang) return void akhiri(k, 'gagal', 'GAGAL', `potongan ${i} tidak di-ack setelah ${S.maks_ulang} kali kirim ulang`);
      k.ulang.set(i, n); k.kirimPada.delete(i);
      return void kirimPotongan(k, i).then(() => tunda(S.jeda_ms));
    }
    const menunggu = [...k.kirimPada.keys()].filter((i) => !k.ack.has(i)).length;
    if (k.berikut < k.doc.total && menunggu < S.jendela) {
      const i = k.berikut++;
      return void kirimPotongan(k, i).then(() => tunda(S.jeda_ms));
    }
    if (k.ack.size === k.doc.total && k.doc.keadaan === 'MENGIRIM_POTONGAN') {
      k.doc.keadaan = 'MENUNGGU_KONFIRMASI_PERANGKAT'; simpan(k.doc);
    }
    tunda(Math.min(S.timeout_ms, 200));
  }

  async function kirimPotongan(k, i) {
    const { chunk_bytes: cb, total, id, device_id } = k.doc;
    k.kirimPada.set(i, now());
    try {
      await publish(kontrak.topikPotongan(kontrak.awalan, device_id), JSON.stringify({
        id_kampanye: id, indeks: i, total, data_base64: k.bytes.subarray(i * cb, (i + 1) * cb).toString('base64') }));
    } catch (e) { k.kirimPada.set(i, now() - S.timeout_ms); } // gagal publish: akan dicoba lagi lewat jalur kirim ulang
  }

  // Dipanggil untuk tiap pesan MQTT dari perangkat. Mengembalikan true bila pesan OTA dan sudah diproses.
  async function tangani(topik, muatan) {
    const m = /(?:^|\/)([^/]+)\/ota\/(ack|status)$/.exec(topik);
    if (!m) return false;
    let o; try { o = JSON.parse(Buffer.isBuffer(muatan) ? muatan.toString('utf8') : muatan); } catch { return true; }
    if (!o || typeof o !== 'object') return true;
    const [, device, jenis] = m;
    const info = jenis === 'ack' ? kontrak.bacaAck(o) : kontrak.bacaStatus(o);
    let k = info.kampanye && aktif.get(info.kampanye);
    if (!k) k = [...aktif.values()].find((x) => x.doc.device_id === device);
    if (!k || k.doc.device_id !== device) return true;
    if (jenis === 'ack') {
      const i = Number(info.indeks);
      if (!Number.isInteger(i) || i < 0 || i >= k.doc.total) return true;
      k.ack.add(i); k.doc.terkirim = k.ack.size;
      if (k.ack.size === k.doc.total && k.doc.keadaan === 'MENGIRIM_POTONGAN') k.doc.keadaan = 'MENUNGGU_KONFIRMASI_PERANGKAT';
      if (now() - k.terakhirSimpan > 1000 || k.ack.size === k.doc.total) { k.terakhirSimpan = now(); await simpan(k.doc); }
      return true;
    }
    const kead = info.keadaan;
    if (kontrak.keadaanSelesai.includes(kead)) { k.doc.terkirim = k.doc.total; await akhiri(k, 'selesai', kead, info.keterangan || 'firmware terpasang'); }
    else if (kontrak.keadaanRollback.includes(kead)) await akhiri(k, 'rollback', kead, info.keterangan || 'perangkat kembali ke firmware lama');
    else if (kontrak.keadaanGagal.includes(kead)) await akhiri(k, 'gagal', kead, info.keterangan || 'perangkat melaporkan gagal');
    else if (kead) { k.doc.keadaan = kead; await simpan(k.doc); }
    return true;
  }

  const hentikanSemua = () => { for (const k of aktif.values()) clearTimeout(k.timer); aktif.clear(); };
  return { daftarkanFirmware, listFirmware, listKampanye, luncurkan, tangani, hentikanSemua, aktif, KONTRAK: kontrak };
}

module.exports = { buatOta, KONTRAK };
