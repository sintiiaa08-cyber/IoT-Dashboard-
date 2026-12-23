// Membuat 4 container baru. Container lama (events, dead_letter) TIDAK disentuh.
const { CosmosClient } = require('@azure/cosmos');
const { muatEnv, butuh } = require('./konfig');

(async () => {
  const env = muatEnv();
  butuh(env, ['COSMOS_ENDPOINT', 'COSMOS_KEY', 'COSMOS_DATABASE']);
  const db = new CosmosClient({ endpoint: env.COSMOS_ENDPOINT, key: env.COSMOS_KEY }).database(env.COSMOS_DATABASE);
  const daftar = [['telemetri', true], ['kejadian', true], ['surat_mati', false], ['duplikat', false]];
  for (const [id, unik] of daftar) {
    const def = { id, partitionKey: { paths: ['/device_id'] } };
    if (unik) def.uniqueKeyPolicy = { uniqueKeys: [{ paths: ['/msg_id'] }] }; // keunikan device_id + msg_id di DB
    await db.containers.createIfNotExists(def);
    console.log('OK:', id);
  }
})().catch((e) => { console.error('GAGAL:', e.message); process.exit(1); });
