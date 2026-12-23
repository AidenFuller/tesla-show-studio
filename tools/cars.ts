// Tesla's car models, from Carreographer's "car-models" release. They are Tesla's property: for use on this
// computer only, never committed (see .gitignore).
import { createWriteStream, existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

export const CARS_DIR = path.resolve(import.meta.dirname, '../public/models/tesla-app');
export const CAR_FILES: Record<string, string> = { s_palladium: 'S_Palladium.glb', model3_high: '3_High.glb', poppyseed: 'Poppyseed.glb', x_palladium: 'X_Palladium.glb',
  y_high: 'Y_High.glb', bayberry: 'Bayberry.glb', bayberry_e41: 'BayberryE41.glb', bayberry_e80: 'BayberryE80.glb', cybertruck: 'Cybertruck.glb' };

const coming = new Map<string, Promise<boolean>>();
/** Downloads a file unless it's here already; true if it had to. Asking twice at once downloads once. */
export function getCarFile(name: string): Promise<boolean> {
  const to = path.join(CARS_DIR, name);
  if (existsSync(to)) return Promise.resolve(false);
  let p = coming.get(name);
  if (!p) coming.set(name, (p = download(name, to).finally(() => coming.delete(name))));
  return p;
}
async function download(name: string, to: string): Promise<boolean> {
  await fs.mkdir(CARS_DIR, { recursive: true });
  const r = await fetch(`https://github.com/MatthewHager/carreographer/releases/download/car-models/${name}`);
  if (!r.ok || !r.body) throw new Error(`${name}: ${r.status}`);
  await pipeline(r.body, createWriteStream(to + '.part'));
  await fs.rename(to + '.part', to);
  return true;
}
