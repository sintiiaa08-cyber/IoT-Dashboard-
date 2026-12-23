const fs = require('fs');

// Membaca bridge.env (format KEY=value), sama seperti buat_container.py
function muatEnv(berkas = 'bridge.env') {
  const env = {};
  const teks = fs.readFileSync(berkas, 'utf8').replace(/^\uFEFF/, '');
  for (const baris of teks.split(/\r?\n/)) {
    const s = baris.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const i = s.indexOf('=');
    env[s.slice(0, i).trim()] = s.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  return env;
}

function butuh(env, kunci) {
  const hilang = kunci.filter((k) => !env[k]);
  if (hilang.length) {
    console.error('Isi dulu di bridge.env: ' + hilang.join(', '));
    process.exit(1);
  }
}

module.exports = { muatEnv, butuh };
