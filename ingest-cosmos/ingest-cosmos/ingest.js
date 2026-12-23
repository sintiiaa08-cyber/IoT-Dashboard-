const fs = require('fs');
const crypto = require('crypto');
const Ajv2020 = require('ajv/dist/2020');

// Satu-satunya tempat yang menentukan jenis pesan dari topik. Cocokkan dengan kontrak MQTT v1.0.
const TOPIK_JENIS = {
  'telemetry/inference': 'telemetry_inference',
  'telemetry/raw': 'telemetry_raw',
  'telemetry/health': 'telemetry_health',
  'event/alarm': 'event_alarm',
  'state/online': 'state_online',
  'ota/status': 'ota_status',
  'ota/ack': 'ota_ack',
};
// Pesan keluar milik server OTA 5C sendiri (kontrak: penerbit = 5C). Bukan data masuk, jadi tidak divalidasi dan tidak disimpan.
const TOPIK_ABAIKAN = ['ota/offer', 'ota/chunk'];
const TIDAK_DIKETAHUI = '(tidak-diketahui)'; // kunci partisi untuk pesan tanpa device_id
const BATAS_BYTE = 1_000_000;                // dokumen Cosmos maksimal 2 MB
const BATAS_MUATAN = 4096;                   // Kontrak MQTT v1.0 aturan V6
const VERSI_SKEMA = '1.0';                   // Kontrak MQTT v1.0 aturan V2

// Pola topik kontrak: iot5/{tenant}/{device_id}/{kategori}/{subtopik}
function deviceDariTopik(topik) {
  const p = String(topik).split('/');
  return p[0] === 'iot5' && p.length >= 5 && p[2] ? p[2] : null;
}

// Mengubah galat Ajv menjadi kode alasan sesuai kontrak (V3 medan hilang, V5 tipe numerik tidak sah)
function klasifikasi(galat) {
  const hilang = galat.find((e) => e.keyword === 'required');
  if (hilang) return { kode: `medan_hilang:${hilang.params.missingProperty}`, alasan: `medan wajib hilang: ${hilang.params.missingProperty}` };
  const angka = galat.find((e) => e.keyword === 'type' && [].concat(e.params.type).some((t) => t === 'number' || t === 'integer'));
  if (angka) return { kode: 'tipe_numerik_tidak_sah', alasan: `${angka.instancePath || '/'} ${angka.message}` };
  return { kode: 'skema', alasan: galat.map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ').slice(0, 500) };
}

/**
 * wadah: { telemetri, kejadian, surat_mati, duplikat }, masing-masing container Cosmos
 *        (punya items.create(doc) dan items.query(sql).fetchAll())
 * schema: isi berkas skema JSON kontrak (tidak diubah)
 */
function buatPenerima({ wadah, schema, topikJenis = TOPIK_JENIS, cadangan = 'cadangan_pesan.jsonl' }) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(schema, 'enose');
  const sekarang = () => new Date().toISOString();
  const konflik = (e) => e && (e.code === 409 || e.statusCode === 409);
  const jenisDari = (topik) => {
    const k = Object.keys(topikJenis).find((x) => topik === x || topik.endsWith('/' + x));
    return k ? topikJenis[k] : null;
  };

  // Jaring pengaman terakhir: kalau Cosmos tidak terjangkau, pesan ditulis ke berkas, tidak dibuang.
  function cadangkan(topik, raw, alasan) {
    fs.appendFileSync(cadangan, JSON.stringify({ topik, alasan, payload_base64: raw.toString('base64') }) + '\n');
    return 'cadangan';
  }

  // Pesan ditolak disimpan UTUH (byte asli dalam base64) beserta alasannya
  async function tolak(topik, raw, kode, alasan, jenis = null, device = null) {
    try {
      await wadah.surat_mati.items.create({
        id: crypto.randomUUID(),
        device_id: device || TIDAK_DIKETAHUI,
        topik, kode_alasan: kode, alasan, jenis_skema: jenis,
        diterima_pada: sekarang(),
        terpotong: raw.length > BATAS_BYTE,
        payload_base64: raw.subarray(0, BATAS_BYTE).toString('base64'),
        payload_teks: raw.subarray(0, 2000).toString('utf8'),
      });
      return 'ditolak';
    } catch (e) {
      return cadangkan(topik, raw, 'surat_mati_gagal: ' + e.message);
    }
  }

  async function simpan(topik, jenis, d) {
    const tabel = jenis.startsWith('telemetry_') ? 'telemetri' : 'kejadian';
    // state/ota belum punya msg_id di skema; beri kunci otomatis agar tetap tersimpan
    const msgId = typeof d.msg_id === 'string' && d.msg_id ? d.msg_id : 'auto-' + crypto.randomUUID();
    const doc = { ...d, id: encodeURIComponent(msgId), msg_id: msgId, jenis_pesan: jenis, diterima_pada: sekarang() };
    try {
      await wadah[tabel].items.create(doc); // id + unique key (/msg_id) per partisi /device_id menolak duplikat
      return 'diterima';
    } catch (e) {
      if (!konflik(e)) throw e;
      await wadah.duplikat.items.create({
        id: crypto.randomUUID(), device_id: d.device_id, msg_id: msgId, topik,
        jenis_pesan: jenis, tabel, diterima_pada: sekarang(),
      });
      return 'duplikat';
    }
  }

  async function terima(topik, raw) {
    raw = Buffer.from(raw);
    if (TOPIK_ABAIKAN.some((x) => topik === x || topik.endsWith('/' + x))) return 'diabaikan';
    const jenis = jenisDari(topik);
    const deviceTopik = deviceDariTopik(topik);
    if (!jenis) return tolak(topik, raw, 'topik_tidak_dikenal', topik, null, deviceTopik);

    // V6: ukuran muatan
    if (raw.length > BATAS_MUATAN) return tolak(topik, raw, 'muatan_terlalu_besar', `${raw.length} byte melebihi batas ${BATAS_MUATAN} byte`, jenis, deviceTopik);

    // V1: JSON sah
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
    catch (e) { return tolak(topik, raw, 'json_tidak_sah', e.message, jenis, deviceTopik); }
    if (data === null || typeof data !== 'object' || Array.isArray(data))
      return tolak(topik, raw, 'json_tidak_sah', 'muatan harus berupa objek JSON', jenis, deviceTopik);

    const device = typeof data.device_id === 'string' && data.device_id ? data.device_id : null;
    const kunciPartisi = device || deviceTopik;

    // V2: versi skema
    if (data.schema_version !== undefined && data.schema_version !== VERSI_SKEMA)
      return tolak(topik, raw, 'versi_tidak_dikenal', `schema_version=${JSON.stringify(data.schema_version).slice(0, 40)}`, jenis, kunciPartisi);

    // V4: device_id muatan harus sama dengan device_id di topik
    if (device && deviceTopik && device !== deviceTopik)
      return tolak(topik, raw, 'device_id_tidak_cocok', `muatan=${device.slice(0, 60)} topik=${deviceTopik.slice(0, 60)}`, jenis, deviceTopik);

    // V3 dan V5: skema JSON
    const valid = ajv.getSchema('enose#/$defs/' + jenis);
    if (!valid(data)) { const { kode, alasan } = klasifikasi(valid.errors); return tolak(topik, raw, kode, alasan, jenis, kunciPartisi); }
    if (!device) return tolak(topik, raw, 'medan_hilang:device_id', 'device_id wajib untuk semua jenis pesan', jenis, kunciPartisi);

    try {
      return await simpan(topik, jenis, data);
    } catch (e) {
      return cadangkan(topik, raw, 'simpan_gagal: ' + e.message);
    }
  }

  // Putar ulang pesan yang sempat ditahan di berkas cadangan (panggil setelah Cosmos pulih)
  async function putarUlang() {
    if (!fs.existsSync(cadangan)) return 0;
    const baris = fs.readFileSync(cadangan, 'utf8').split('\n').filter(Boolean);
    fs.unlinkSync(cadangan);
    for (const b of baris) { const o = JSON.parse(b); await terima(o.topik, Buffer.from(o.payload_base64, 'base64')); }
    return baris.length;
  }

  // Tiga penghitung (diterima, ditolak, duplikat) dihitung dari isi database, bukan dari memori
  const hitung = async (n) => (await wadah[n].items.query('SELECT VALUE COUNT(1) FROM c').fetchAll()).resources[0];
  async function statistik() {
    const [t, k, s, d] = await Promise.all(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map(hitung));
    return { diterima: t + k, ditolak: s, duplikat: d };
  }

  return { terima, putarUlang, statistik };
}

module.exports = { buatPenerima, TOPIK_JENIS, TIDAK_DIKETAHUI, deviceDariTopik, klasifikasi };
