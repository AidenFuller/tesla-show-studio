// The app's window onto your shows folder (SHOWS_DIR, ~/tesla-light-show by default). Only this computer can
// reach it, only show files can be written, and a sequence's previous version is kept as .bak.
import { createReadStream, promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Plugin } from 'vite';
import { CAR_FILES, CARS_DIR, getCarFile } from './cars';

const ROOT = path.resolve(process.env.SHOWS_DIR ?? path.join(os.homedir(), 'tesla-light-show'));
const READ = /\.(xsq|fseq|wav|mp3)$/i, WRITE = /\.(xsq|fseq|wav|mp3)$/i, MAX = 512 * 1024 * 1024;
const TYPES: Record<string, string> = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.xsq': 'text/xml; charset=utf-8' };

class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** A path inside ROOT, symlinks included. */
async function inside(rel: string | null, allowed: RegExp): Promise<string> {
  if (!rel || !allowed.test(rel)) throw new Refused(400, 'Not a show file.');
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT + path.sep)) throw new Refused(403, 'Outside the shows folder.');
  let at = path.dirname(full);
  while (!(await fs.stat(at).catch(() => null))) at = path.dirname(at);
  const real = await fs.realpath(at), root = await fs.realpath(ROOT);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Refused(403, 'Outside the shows folder.');
  if ((await fs.lstat(full).catch(() => null))?.isSymbolicLink()) throw new Refused(403, 'That file is a link.');
  return full;
}
async function list(dir = ROOT, depth = 0): Promise<{ path: string; modified: number }[]> {
  const out: { path: string; modified: number }[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4 && !/^(Backup|node_modules|\..*)$/.test(e.name)) out.push(...await list(full, depth + 1));
    else if (e.isFile() && /\.xsq$/i.test(e.name)) out.push({ path: path.relative(ROOT, full), modified: (await fs.stat(full)).mtimeMs });
  }
  return out.sort((a, b) => b.modified - a.modified);
}
async function body(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []; let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > MAX) throw new Refused(413, 'File too large.'); parts.push(c as Buffer); }
  return Buffer.concat(parts);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '', 'http://x'), rel = url.searchParams.get('path');
  const json = (v: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); };
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) throw new Refused(403, 'Local use only.');
  if (req.method === 'GET' && url.pathname === '/api/shows') return json({ root: ROOT, shows: await list() });
  // from the folder itself: `vite preview` would only have the models there were at the last build
  const model = /^\/models\/tesla-app\/(\w+\.(?:glb|json))$/.exec(url.pathname)?.[1];
  if (model && req.method === 'GET') {
    if (model === 'paints.json') await getCarFile(model).catch(() => false);      // tiny, and every car's paints need it
    const file = path.join(CARS_DIR, model), stat = await fs.stat(file).catch(() => { throw new Refused(404, 'Not downloaded.'); });
    res.setHeader('content-type', model.endsWith('.json') ? 'application/json' : 'model/gltf-binary');
    res.setHeader('content-length', stat.size); res.setHeader('cache-control', 'no-store');
    createReadStream(file).pipe(res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/cars') {
    if (req.headers['x-show-studio'] !== '1') throw new Refused(403, 'Not from the app.');
    const id = url.searchParams.get('car') ?? '';
    if (!Object.hasOwn(CAR_FILES, id)) throw new Refused(400, 'No such car.');
    await getCarFile(CAR_FILES[id]!);
    return json({ ok: true });
  }
  if (url.pathname !== '/api/file') throw new Refused(404, 'Not found.');
  if (req.method === 'GET') {
    const file = await inside(rel, READ), stat = await fs.stat(file).catch(() => { throw new Refused(404, 'File not found.'); });
    res.setHeader('content-type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('content-length', stat.size); res.setHeader('cache-control', 'no-store'); res.setHeader('x-modified', String(stat.mtimeMs));
    createReadStream(file).pipe(res);
    return;
  }
  if (req.method === 'PUT') {
    // a page on another site can't send this header without permission it never gets
    if (req.headers['x-show-studio'] !== '1') throw new Refused(403, 'Not from the app.');
    const file = await inside(rel, WRITE), was = await fs.stat(file).catch(() => null);
    if (was && url.searchParams.has('new')) throw new Refused(409, 'A show with that name already exists.');
    const seen = Number(url.searchParams.get('seen') ?? 0);
    if (was && seen && Math.abs(was.mtimeMs - seen) > 1) throw new Refused(412, 'This file was changed by another program since you opened it.');
    const data = await body(req);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (was && /\.xsq$/i.test(file)) await fs.copyFile(file, file + '.bak');
    await fs.writeFile(file + '.part', data); await fs.rename(file + '.part', file);
    return json({ path: path.relative(ROOT, file), full: file, modified: (await fs.stat(file)).mtimeMs });
  }
  throw new Refused(405, 'Not allowed.');
}

export function showFiles(): Plugin {
  const use = (server: { middlewares: { use(fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): unknown } }) => {
    server.middlewares.use((req, res, next) => {
      if (!/^\/(api|models\/tesla-app)\//.test(req.url ?? '')) return next();
      handle(req, res).catch((e: unknown) => { res.statusCode = e instanceof Refused ? e.status : 500; res.end(e instanceof Error ? e.message : 'Failed'); });
    });
  };
  return { name: 'show-files', configureServer: use, configurePreviewServer: use };
}
