// Server OTA (M6): registri firmware, manifes, pengiriman potongan dengan kendali laju,
// progres per perangkat, kampanye gagal. Status mandek dihitung dashboard dari updated_ms.
//
// KONTRAK OTA v1.0 (kontrak_ota_v1.0.md, Kelas 5A). Semua nama topik dan medan ada di objek KONTRAK.
// Server -> perangkat: ota/offer (manifes) dan ota/chunk. Perangkat -> server: ota/status dan ota/ack.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KONTRAK = {
  awalan: 'iot5/kel15',                                  // topik perangkat: <awalan>/<device_id>/...
  versi: '1.0',
  topikManifest: (a, d) => `${a}/${d}/ota/offer`,
  topikPotongan: (a, d) => `${a}/${d}/ota/chunk`,
  // perangkat -> server
  bacaAck: (o) => ({ kampanye: o.campaign_id, indeks: o.seq, diterima: o.diterima !== false && o.chunk_hash_cocok !== false }),
  bacaStatus: (o) => ({ kampanye: o.campaign_id, keadaan: String(o.state ?? '').toUpperCase(), keterangan: o.alasan ?? '',
    fw_berjalan: o.fw_version_berjalan ?? null, slot_aktif: o.slot_aktif ?? null }),
  // Sepuluh keadaan sah: IDLE OFFERED DOWNLOADING VERIFYING READY_TO_BOOT REBOOTING SELF_TEST CONFIRMED FAILED ROLLED_BACK
  keadaanSelesai: ['CONFIRMED'],        // kecuali alasan = rollback_selesai (lihat ALASAN_ROLLBACK)
  keadaanRollback: ['ROLLED_BACK'],
  keadaanGagal: ['FAILED'],
  alasanRollback: 'rollback_selesai',
};

const MAKS_FIRMWARE = 8 * 1024 * 1024;
const MAKS_POTONGAN = 2048;   // kontrak: base64 + header harus di bawah 4096 byte (Kontrak MQTT V6)
const JEDA_MIN_MS = 50;       // kontrak: ota/chunk maksimal 20 pesan per detik
const RE_VERSI = /^[0-9A-Za-z._-]{1,32}$/;
const galat = (kode, pesan) => Object.assign(new Error(pesan), { http: kode });
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

function buatOta({ wadah, publish, folder, kontrak = KONTRAK, now = Date.now, setelan = {} }) {
  const S = { jendela: 4, jeda_ms: JEDA_MIN_MS, timeout_ms: 5000, maks_ulang: 5, ...setelan };
  S.jeda_ms = Math.max(JEDA_MIN_MS, Number(S.jeda_ms) || JEDA_MIN_MS);
  const aktif = new Map(); // id kampanye -> keadaan kerja di memori
  fs.mkdirSync(folder, { recursive: true });

  const daftar = async (nama) => (await wadah[nama].items.readAll().fetchAll()).resources;
  const bersih = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith('_')));

  async function daftarkanFirmware({ versi, kode, catatan = '', bytes, sha256Klien = '' }) {
    if (!RE_VERSI.test(versi || '')) throw galat(400, 'versi hanya boleh huruf, angka, titik, minus, garis bawah (maks 32)');
    const kodeVersi = Number(kode);
    if (!Number.isInteger(kodeVersi) || kodeVersi < 1) throw galat(400, 'kode versi (fw_version_code) harus bilangan bulat >= 1 dan lebih besar dari versi yang berjalan di perangkat');
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw galat(400, 'berkas firmware kosong');
    if (bytes.length > MAKS_FIRMWARE) throw galat(413, 'berkas firmware terlalu besar (maks 8 MB)');
    const hash = sha256(bytes);
    if (sha256Klien && sha256Klien.toLowerCase() !== hash) throw galat(400, 'SHA256 tidak cocok, berkas rusak saat diunggah');
    const doc = { id: versi, versi, kode: kodeVersi, catatan: String(catatan).slice(0, 500), sha256: hash, ukuran: bytes.length,
      berkas: hash + '.bin', diunggah_pada: new Date(now()).toISOString() };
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
  const catat = (doc, keadaan, alasan) => {
    doc.riwayat = [...(doc.riwayat || []), { keadaan, alasan: alasan || null, t_ms: now() }].slice(-60);
  };

  async function akhiri(k, status, keadaan, keterangan) {
    if (k.selesai) return;
    k.selesai = true; clearTimeout(k.timer);
    Object.assign(k.doc, { status, keadaan, keterangan });
    catat(k.doc, keadaan, keterangan);
    aktif.delete(k.doc.id);
    await simpan(k.doc);
  }

  async function luncurkan({ versi, device_id, chunk_bytes = MAKS_POTONGAN, min_fw_version_code = 1, allow_downgrade = false,
    timeout_unduh_s = 120, timeout_self_test_s = 30, synthetic = false }) {
    if (!RE_VERSI.test(device_id || '')) throw galat(400, 'device_id tidak valid');
    chunk_bytes = Number(chunk_bytes);
    if (!Number.isInteger(chunk_bytes) || chunk_bytes < 64 || chunk_bytes > MAKS_POTONGAN) throw galat(400, `ukuran potongan harus 64..${MAKS_POTONGAN} byte (batas kontrak: muatan MQTT < 4096 byte)`);
    for (const [n, v] of [['min_fw_version_code', min_fw_version_code], ['timeout_unduh_s', timeout_unduh_s], ['timeout_self_test_s', timeout_self_test_s]])
      if (!Number.isInteger(Number(v)) || Number(v) < 0) throw galat(400, `${n} harus bilangan bulat >= 0`);
    const fw = (await daftar('firmware')).find((f) => f.versi === versi);
    if (!fw) throw galat(404, `versi ${versi} tidak ada di registri`);
    if (!Number.isInteger(fw.kode) || fw.kode < 1) throw galat(409, `firmware ${versi} tidak punya kode versi (fw_version_code) yang sah; unggah ulang dengan nama versi baru dan kode >= 1`);
    for (const k of aktif.values()) if (k.doc.device_id === device_id) throw galat(409, `perangkat ${device_id} masih punya kampanye berjalan (${k.doc.id})`);
    const bytes = fs.readFileSync(path.join(folder, fw.berkas));
    if (sha256(bytes) !== fw.sha256) throw galat(500, 'berkas firmware di penyimpanan rusak (SHA256 berubah)');
    const total = Math.ceil(bytes.length / chunk_bytes);
    const id = 'c-' + now().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
    const doc = { id, versi, device_id, keadaan: 'MENGIRIM_MANIFEST', status: 'berjalan', keterangan: '', chunk_bytes, total, terkirim: 0,
      ukuran: bytes.length, sha256: fw.sha256, fw_version_code: fw.kode, mulai_ms: now(), updated_ms: now(), durasi_s: 0,
      synthetic: !!synthetic, riwayat: [] };
    catat(doc, 'MENGIRIM_MANIFEST', null);
    const k = { doc, bytes, berikut: 0, ack: new Set(), kirimPada: new Map(), ulang: new Map(), timer: null, selesai: false, terakhirSimpan: 0 };
    aktif.set(id, k);
    await simpan(doc);
    await publish(kontrak.topikManifest(kontrak.awalan, device_id), JSON.stringify({
      schema_version: kontrak.versi, campaign_id: id, device_id, ts: new Date(now()).toISOString().replace(/\.\d+Z$/, 'Z'),
      fw_version: versi, fw_version_code: fw.kode, fw_sha256: fw.sha256, fw_size_byte: bytes.length,
      chunk_size_byte: chunk_bytes, chunk_count: total, chunk_encoding: 'base64',
      min_fw_version_code: Number(min_fw_version_code), allow_downgrade: !!allow_downgrade,
      timeout_unduh_s: Number(timeout_unduh_s), timeout_self_test_s: Number(timeout_self_test_s) }));
    doc.keadaan = 'MENGIRIM_POTONGAN';
    catat(doc, 'MENGIRIM_POTONGAN', null);
    await simpan(doc);
    pompa(k);
    return bersih(doc);
  }

  // Kendali laju: paling banyak S.jendela potongan belum di-ack, jeda minimal 50 ms antar kiriman (<= 20 pesan/detik).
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
      k.doc.keadaan = 'MENUNGGU_KONFIRMASI_PERANGKAT'; catat(k.doc, k.doc.keadaan, null); simpan(k.doc);
    }
    tunda(Math.min(S.timeout_ms, 200));
  }

  async function kirimPotongan(k, i) {
    const { chunk_bytes: cb, total, id, device_id } = k.doc;
    k.kirimPada.set(i, now());
    const mentah = k.bytes.subarray(i * cb, (i + 1) * cb);
    try {
      await publish(kontrak.topikPotongan(kontrak.awalan, device_id), JSON.stringify({
        schema_version: kontrak.versi, campaign_id: id, device_id, seq: i, total, data: mentah.toString('base64'), chunk_sha256: sha256(mentah) }));
    } catch (e) { k.kirimPada.set(i, now() - S.timeout_ms); } // gagal publish: dicoba lagi lewat jalur kirim ulang
  }

  // Dipanggil untuk tiap pesan MQTT dari perangkat. Mengembalikan true bila pesan OTA dan sudah diproses.
  async function tangani(topik, muatan) {
    const m = /(?:^|\/)([^/]+)\/ota\/(ack|status)$/.exec(topik);
    if (!m) return false;
    let o; try { o = JSON.parse(Buffer.isBuffer(muatan) ? muatan.toString('utf8') : muatan); } catch { return true; }
    if (!o || typeof o !== 'object') return true;
    const [, device, jenis] = m;
    const info = jenis === 'ack' ? kontrak.bacaAck(o) : kontrak.bacaStatus(o);
    // Pesan yang menyebut kampanye lain/tak dikenal diabaikan. Cadangan lewat perangkat hanya untuk pesan tanpa campaign_id.
    let k = info.kampanye ? aktif.get(info.kampanye) : [...aktif.values()].find((x) => x.doc.device_id === device);
    if (!k || k.doc.device_id !== device) return true;
    if (jenis === 'ack') {
      const i = Number(info.indeks);
      if (!Number.isInteger(i) || i < 0 || i >= k.doc.total) return true;
      if (!info.diterima) { k.ack.delete(i); k.kirimPada.set(i, now() - S.timeout_ms); k.doc.terkirim = k.ack.size; return true; } // hash potongan tak cocok: kirim ulang
      k.ack.add(i); k.doc.terkirim = k.ack.size;
      if (k.ack.size === k.doc.total && k.doc.keadaan === 'MENGIRIM_POTONGAN') { k.doc.keadaan = 'MENUNGGU_KONFIRMASI_PERANGKAT'; catat(k.doc, k.doc.keadaan, null); }
      if (now() - k.terakhirSimpan > 1000 || k.ack.size === k.doc.total) { k.terakhirSimpan = now(); await simpan(k.doc); }
      return true;
    }
    const kead = info.keadaan;
    if (info.fw_berjalan) k.doc.fw_berjalan = info.fw_berjalan;
    if (info.slot_aktif) k.doc.slot_aktif = info.slot_aktif;
    if (kead === 'CONFIRMED' && info.keterangan === kontrak.alasanRollback) await akhiri(k, 'rollback', kead, info.keterangan);
    else if (kontrak.keadaanSelesai.includes(kead)) { k.doc.terkirim = k.doc.total; await akhiri(k, 'selesai', kead, info.keterangan || 'firmware terpasang dan dikonfirmasi'); }
    else if (kontrak.keadaanRollback.includes(kead)) await akhiri(k, 'rollback', kead, info.keterangan || 'perangkat kembali ke firmware lama');
    else if (kontrak.keadaanGagal.includes(kead)) await akhiri(k, 'gagal', kead, info.keterangan || 'perangkat melaporkan gagal');
    else if (kead) { k.doc.keadaan = kead; catat(k.doc, kead, info.keterangan); await simpan(k.doc); }
    return true;
  }

  const hentikanSemua = () => { for (const k of aktif.values()) clearTimeout(k.timer); aktif.clear(); };
  return { daftarkanFirmware, listFirmware, listKampanye, luncurkan, tangani, hentikanSemua, aktif, KONTRAK: kontrak };
}

module.exports = { buatOta, KONTRAK };
