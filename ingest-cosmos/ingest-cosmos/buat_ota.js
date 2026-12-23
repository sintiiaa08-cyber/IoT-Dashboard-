// Membuat 2 container baru untuk OTA: firmware dan kampanye_ota. Container lain TIDAK disentuh.
const { CosmosClient } = require('@azure/cosmos');
const { muatEnv, butuh } = require('./konfig');

(async () => {
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  await db.containers.createIfNotExists({ id: 'firmware', partitionKey: { paths: ['/versi'] } });
  console.log('OK: firmware');
  await db.containers.createIfNotExists({ id: 'kampanye_ota', partitionKey: { paths: ['/device_id'] } });
  console.log('OK: kampanye_ota');
})().catch((e) => { console.error('GAGAL:', e.message); process.exit(1); });
