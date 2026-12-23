// npm run cars -- y_high [cybertruck ...]   Downloads car models for the preview. They are Tesla's property:
// for use on this computer only, never committed (see .gitignore).
import { createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
const FILES = { s_palladium: 'S_Palladium.glb', model3_high: '3_High.glb', poppyseed: 'Poppyseed.glb', x_palladium: 'X_Palladium.glb',
  y_high: 'Y_High.glb', bayberry: 'Bayberry.glb', bayberry_e41: 'BayberryE41.glb', bayberry_e80: 'BayberryE80.glb', cybertruck: 'Cybertruck.glb' };
const out = path.join(import.meta.dirname, '../public/models/tesla-app'); mkdirSync(out, { recursive: true });
const want = process.argv.slice(2).length ? process.argv.slice(2) : ['y_high'];
const bad = want.filter((w) => !FILES[w]); if (bad.length) { console.error(`Unknown: ${bad}. Choose from ${Object.keys(FILES).join(', ')}`); process.exit(1); }
for (const f of ['paints.json', ...want.map((w) => FILES[w])]) {
  const to = path.join(out, f); if (existsSync(to)) { console.log('have', f); continue; }
  const r = await fetch(`https://github.com/MatthewHager/carreographer/releases/download/car-models/${f}`);
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  await pipeline(r.body, createWriteStream(to + '.part')); renameSync(to + '.part', to); console.log('got', f);
}
