// Bukti: pesan yang dikirim SELAMA penerima mati tetap sampai setelah penerima menyala lagi.
// Memakai broker MQTT lokal (aedes), jadi tidak butuh internet, Cosmos, atau ESP32.
// Pasang sekali:  npm install aedes --no-save      Jalankan:  node uji_sesi_persisten.js
const net = require('net');
const assert = require('assert');
const mqtt = require('mqtt');
const { sambungkan } = require('./subscriber');

const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
const buka = (url, o) => new Promise((ok, no) => { const c = mqtt.connect(url, { reconnectPeriod: 0, ...o }); c.once('connect', () => ok(c)); c.once('error', no); });
const tutupPaksa = (c) => new Promise((ok) => { c.once('close', ok); c.end(true); }); // putus mendadak, seperti proses mati

async function jalankanSkenario({ url, clientId, clean }) {
  const diterima = [];
  const tiruan = { connect: (u, opsi) => mqtt.connect(u, { ...opsi, clientId, clean, reconnectPeriod: 0 }) };
  const penerima = { terima: async (t, p) => { diterima.push(JSON.parse(p).n); return 'diterima'; } };
  const env = { MQTT_URL: url, MQTT_USER: '', MQTT_PASS: '', MQTT_TOPIK: 'iot5/kel15/#' };
  const senyap = () => {};
  const klien = (u) => new Promise((ok) => { const c = sambungkan({ env, penerima, mqttLib: tiruan, log: senyap, lapor: senyap }); c.once('connect', () => setTimeout(() => ok(c), 150)); });

  const pub = await buka(url, { clientId: 'penerbit-uji-' + Math.random().toString(16).slice(2, 6) });
  const kirim = (n) => new Promise((ok, no) => pub.publish('iot5/kel15/esp32-enose-01/telemetry/inference', JSON.stringify({ n }), { qos: 1 }, (e) => (e ? no(e) : ok())));

  let rx = await klien(url);
  for (const n of [1, 2, 3]) await kirim(n);
  await tidur(200);
  await tutupPaksa(rx);                                  // penerima mati mendadak
  for (const n of [4, 5, 6, 7, 8]) await kirim(n);       // pesan selama jeda
  await tidur(100);
  rx = await klien(url);                                 // penerima menyala lagi
  await tidur(500);
  await tutupPaksa(rx); await tutupPaksa(pub);
  return [...new Set(diterima)].sort((a, b) => a - b);
}

(async () => {
  const { Aedes } = require('aedes');
  const broker = await Aedes.createBroker();
  const srv = net.createServer(broker.handle);
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `mqtt://127.0.0.1:${srv.address().port}`;

  const persisten = await jalankanSkenario({ url, clientId: 'penerima-uji-persisten', clean: false });
  const lama = await jalankanSkenario({ url, clientId: 'penerima-uji-lama', clean: true });
  console.log('Sesi persisten (clean:false, clientId tetap) menerima pesan nomor:', persisten.join(', '));
  console.log('Sesi lama      (clean:true)                  menerima pesan nomor:', lama.join(', '));
  assert.deepStrictEqual(persisten, [1, 2, 3, 4, 5, 6, 7, 8], 'sesi persisten kehilangan pesan');
  assert.deepStrictEqual(lama, [1, 2, 3], 'kontrol: sesi lama seharusnya kehilangan pesan 4 sampai 8');
  console.log('\nSEMUA ASERSI LULUS: pesan 4-8 yang dikirim saat penerima mati tidak hilang pada sesi persisten.');
  srv.close(); broker.close(); setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('GAGAL:', e.message); process.exit(1); });
