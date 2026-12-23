// Penerima MQTT -> validasi -> Cosmos DB. Jalankan: node subscriber.js
//
// SESI PERSISTEN (untuk uji ketahanan I6): clientId TETAP dan clean:false, langganan QoS 1.
// Selama penerima mati, broker menahan pesan QoS 1 dan menyerahkannya saat penerima tersambung lagi.
// Dengan clientId acak dan clean:true (versi lama), pesan selama jeda hilang.
// PENTING: jangan menjalankan dua penerima dengan clientId yang sama. Broker akan memutus yang lama,
// lalu keduanya saling menendang terus. Satu penerima saja per clientId.
const mqtt = require('mqtt');

function opsiMqtt(env) {
  return {
    username: env.MQTT_USER,
    password: env.MQTT_PASS,
    clientId: env.MQTT_CLIENT_ID || 'penerima-5c-kel15',
    clean: false,            // pertahankan sesi dan antrean pesan di broker
    keepalive: 30,
    reconnectPeriod: 3000,
    resubscribe: true,
  };
}

function sambungkan({ env, penerima, mqttLib = mqtt, log = console.log, lapor = console.error }) {
  const topik = env.MQTT_TOPIK || 'iot5/kel15/#';
  const client = mqttLib.connect(env.MQTT_URL, opsiMqtt(env));
  client.on('connect', (connack) => {
    log(`Terhubung ke broker (${connack && connack.sessionPresent ? 'sesi lama dilanjutkan' : 'sesi baru'})`);
    client.subscribe(topik, { qos: 1 }, (err) =>
      log(err ? 'Gagal subscribe: ' + err.message : 'Mendengarkan topik: ' + topik));
  });
  client.on('error', (e) => lapor('MQTT error:', e.message));
  client.on('offline', () => lapor('MQTT offline, mencoba tersambung lagi...'));
  client.on('message', async (t, payload) => {
    try {
      const hasil = await penerima.terima(t, payload);
      log(new Date().toLocaleTimeString('id-ID'), String(hasil).padEnd(9), t);
    } catch (e) {
      lapor('Galat tak terduga:', e.message);
    }
  });
  return client;
}

if (require.main === module) {
  const { CosmosClient } = require('@azure/cosmos');
  const { muatEnv, butuh } = require('./konfig');
  const { buatPenerima } = require('./ingest');
  const schema = require('./schema.json');

  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE', 'MQTT_URL', 'MQTT_USER', 'MQTT_PASS']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const wadah = Object.fromEntries(['telemetri', 'kejadian', 'surat_mati', 'duplikat'].map((n) => [n, db.container(n)]));
  const penerima = buatPenerima({ wadah, schema });

  const client = sambungkan({ env, penerima });
  setInterval(() => penerima.putarUlang().then((n) => n && console.log('Diputar ulang:', n)).catch(() => {}), 30000);
  // Berhenti dengan rapi (Ctrl+C): kirim DISCONNECT tanpa menghapus sesi di broker
  process.on('SIGINT', () => { console.log('\nBerhenti...'); client.end(false, {}, () => process.exit(0)); });
}

module.exports = { sambungkan, opsiMqtt };
