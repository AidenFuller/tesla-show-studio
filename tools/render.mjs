// Renders an .xsq to the .fseq the car plays, without opening xLights:  node tools/render.mjs show.xsq out.fseq
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const [from, to] = process.argv.slice(2);
if (!from || !to) { console.error('Usage: node tools/render.mjs show.xsq out.fseq'); process.exit(1); }
const { window } = new JSDOM('');
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });
const vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } }, server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const load = (f) => vite.ssrLoadModule(`/src/show/${f}.ts`);
  const [{ parseXsq }, { render }, { canRender }, { writeFseq }] = await Promise.all(['xsq', 'render', 'effects', 'fseq'].map(load));
  const seq = parseXsq(await readFile(from, 'utf8'));
  const lost = Object.entries(seq.rows).filter(([k]) => !k.startsWith('timing:')).flatMap(([, l]) => l.flat()).filter((f) => !canRender(f)).length;
  if (lost) throw new Error(`${lost} effects can't be drawn here. Render this show in xLights instead.`);
  const { frames, n } = render(seq.models, seq.rows, seq.durationMs);
  await writeFile(to, writeFseq(frames, n, seq.media.split(/[\\/]/).pop()));
  console.log(`${to}: ${n} frames`);
} finally { await vite.close(); }
