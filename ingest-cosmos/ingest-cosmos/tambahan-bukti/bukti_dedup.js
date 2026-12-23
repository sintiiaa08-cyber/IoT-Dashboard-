// Bukti deduplikasi dengan sesi yang sengaja diputus. Hasil: bukti_dedup.log
// Syarat: subscriber.js sedang berjalan. Jalankan: node bukti_dedup.js
//
// Skenario (at-least-once): perangkat mengirim pesan 1-10, koneksinya diputus paksa (seperti crash/WiFi mati),
// lalu tersambung lagi dan mengirim ulang pesan 5-10 karena tidak yakin sudah diterima, ditambah pesan baru 11-15.
// Harapan: 15 msg_id unik tersimpan, 6 kiriman ulang (5-10) tercatat sebagai duplikat, tidak ada data ganda.
const fs = require('fs');
const mqtt = require('mqtt');

const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
const buka = (url, opsi) => new Promise((res, rej) => { const c = mqtt.connect(url, opsi); c.once('connect', () => res(c)); c.once('error', rej); });
const kirim = (c, topik, obj) => new Promise((res, rej) => c.publish(topik, JSON.stringify(obj), { qos: 1 }, (e) => (e ? rej(e) : res())));
const tutupPaksa = (c) => new Promise((res) => { c.once('close', res); c.end(true); });

async function jalankan({ mqttUrl, user, pass, hitung, berkasLog = 'bukti_dedup.log', jedaPutus = 2000, batas = 40000 }) {
  const runId = Date.now().toString(36);
  const device = 'uji-dedup-01';
  const topik = `iot5/uji/${device}/telemetry/inference`;
  const id = (n) => `${runId}-${String(n).padStart(3, '0')}`;
  const pesan = (n) => ({ schema_version: '1.0', device_id: device, msg_id: id(n), ts: new Date().toISOString(), ts_sync: true,
    uptime_ms: n * 1000, fw_version: 'uji', mode: 'replay', synthetic: true, model_id: 'uji', tugas: 'P3',
    label: 'etilena_metana', skor: [1, 2], latensi_inferensi_us: 1 });
  const log = [];
  const catat = (s) => { const b = `${new Date().toISOString()}  ${s}`; log.push(b); console.log(b); };
  const opsi = { username: user, password: pass, clientId: 'uji-dedup-' + runId };

  catat(`BUKTI DEDUPLIKASI  run=${runId}  device=${device}  (synthetic=true, mode=replay)`);
  catat('Tahap 1: sesi A tersambung, kirim pesan 1-10');
  let c = await buka(mqttUrl, opsi);
  for (let n = 1; n <= 10; n++) await kirim(c, topik, pesan(n));
  catat(`  terkirim: ${id(1)} .. ${id(10)}`);

  catat('Tahap 2: sesi A DIPUTUS PAKSA (tanpa DISCONNECT, seperti WiFi mati atau crash)');
  await tutupPaksa(c);
  await tidur(jedaPutus);

  catat('Tahap 3: sesi B tersambung lagi, kirim ULANG pesan 5-10 dan pesan baru 11-15');
  c = await buka(mqttUrl, { ...opsi, clientId: opsi.clientId + '-b' });
  for (let n = 5; n <= 15; n++) await kirim(c, topik, pesan(n));
  await tutupPaksa(c);
  catat(`  terkirim: ${id(5)} .. ${id(15)} (11 pesan, 6 di antaranya kiriman ulang)`);

  catat('Tahap 4: menunggu penerima selesai memproses…');
  let akhir = null, sama = 0;
  const mulai = Date.now();
  while (Date.now() - mulai < batas) {
    await tidur(1000);
    const h = await hitung(device, runId);
    sama = akhir && h.unik === akhir.unik && h.duplikat === akhir.duplikat ? sama + 1 : 0;
    akhir = h;
    if (h.unik + h.duplikat >= 21 || (sama >= 4 && h.unik > 0)) break;
  }
  const h = akhir || { unik: 0, duplikat: 0, msg_ids: [] };

  const tanpaGanda = new Set(h.msg_ids).size === h.msg_ids.length;
  const ok = h.unik === 15 && h.duplikat === 6 && tanpaGanda;
  catat('HASIL');
  catat(`  dikirim total          : 21 pesan (10 + 11)`);
  catat(`  tersimpan di telemetri : ${h.unik} msg_id unik   (harapan 15)`);
  catat(`  tercatat duplikat      : ${h.duplikat}           (harapan 6)`);
  catat(`  ada msg_id ganda di telemetri: ${tanpaGanda ? 'tidak' : 'YA'}`);
  catat(`  msg_id tersimpan: ${h.msg_ids.join(', ')}`);
  if (h.unik === 0) catat('  CATATAN: tidak ada data masuk. Pastikan subscriber.js sedang berjalan.');
  catat(ok ? 'KESIMPULAN: LULUS, deduplikasi bekerja' : 'KESIMPULAN: GAGAL, periksa angka di atas');
  fs.writeFileSync(berkasLog, log.join('\n') + '\n');
  return { ok, ...h };
}

if (require.main === module) {
  const { CosmosClient } = require('@azure/cosmos');
  const { muatEnv, butuh } = require('./konfig');
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE', 'MQTT_URL', 'MQTT_USER', 'MQTT_PASS']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const tel = db.container('telemetri'), dup = db.container('duplikat');
  const hitung = async (d, awalan) => {
    const p = [{ name: '@d', value: d }, { name: '@p', value: awalan }];
    const ids = (await tel.items.query({ query: 'SELECT VALUE c.msg_id FROM c WHERE c.device_id = @d AND STARTSWITH(c.msg_id, @p)', parameters: p }).fetchAll()).resources;
    const nd = (await dup.items.query({ query: 'SELECT VALUE COUNT(1) FROM c WHERE c.device_id = @d AND STARTSWITH(c.msg_id, @p)', parameters: p }).fetchAll()).resources[0];
    return { unik: ids.length, msg_ids: ids.sort(), duplikat: nd };
  };
  jalankan({ mqttUrl: env.MQTT_URL, user: env.MQTT_USER, pass: env.MQTT_PASS, hitung })
    .then((r) => process.exit(r.ok ? 0 : 1))
    .catch((e) => { console.error('GAGAL:', e.message); process.exit(1); });
}

module.exports = { jalankan };
