// The open show, what's selected, undo, and every edit. Views subscribe; snapshots are immutable.
import { writeFseq } from '@/show/fseq';
import { joinSides, kindOf, type Kind } from '@/show/lanes';
import { render } from '@/show/render';
import { canRender, LIGHT, MOVE, paletteFor, settingsFor } from '@/show/effects';
import { blankXsq, newId, parseXsq, timingKey, writeXsq, type Fx, type Rows, type Sequence } from '@/show/xsq';
import { savedLineup, saveLineup, type Lineup } from './lineup';
import { Player } from './player';

export interface Brush { light: number; move: number; colour: string; from: number; to: number }
export interface State {
  seq: Sequence | null; path: string; rows: Rows; selected: ReadonlySet<number>; dirty: boolean; lineup: Lineup;
  brush: Brush; snap: number; track: string; wave: Float32Array | null; audioRate: number | null; audioName: string; message: { text: string; bad?: boolean } | null;
  frames: Uint8Array; n: number; canUndo: boolean; canRedo: boolean;
}
type Edit = (layer: readonly Fx[], key: string, index: number) => readonly Fx[];
const FRAME = 20, frame = (ms: number) => Math.round(ms / FRAME) * FRAME;
const sorted = (l: Fx[]) => l.sort((a, b) => a.start - b.start);
export const PEAKS = 200;       // waveform points a second

class Store {
  readonly player = new Player();
  state: State = { seq: null, path: '', rows: {}, selected: new Set(), dirty: false, lineup: savedLineup(), brush: { light: 0, move: 0, colour: '#34BEED', from: 100, to: 100 },
    snap: 4, track: '', wave: null, audioRate: null, audioName: '', message: null, frames: new Uint8Array(0), n: 0, canUndo: false, canRedo: false };
  private audio: ArrayBuffer | null = null;
  private seen = 0;
  private past: Rows[] = [];
  private future: Rows[] = [];
  private clipboard: { key: string; layer: number; fx: Fx }[] = [];
  private savedRows: Rows = {};
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.state;
  set(patch: Partial<State>) { this.state = { ...this.state, ...patch }; for (const fn of this.listeners) fn(); }
  say(text: string, bad = false) { clearTimeout(this.timer); this.set({ message: { text, bad } }); if (!bad) this.timer = setTimeout(() => this.set({ message: null }), 5000); }

  // ---- files ----
  async open(path: string) {
    const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`);
    if (!res.ok) throw new Error(await res.text());
    const seq = parseXsq(await res.text());
    this.seen = Number(res.headers.get('x-modified'));
    this.load(seq, path);
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '', name = seq.media.split(/[\\/]/).pop();
    const audio = name ? await fetch(`/api/file?path=${encodeURIComponent(dir + name)}`).catch(() => null) : null;
    if (this.state.path !== path) return;
    if (audio?.ok) await this.setAudio(await audio.arrayBuffer(), name!);
    else this.say(`Couldn't find the song "${name || 'none set'}" next to this show, so it plays silently.`, true);
  }
  private load(seq: Sequence, path: string) {
    this.past = []; this.future = []; this.savedRows = seq.rows; this.audio = null;
    this.player.load(undefined, seq.durationMs / 1000);
    this.set({ seq, path, rows: seq.rows, selected: new Set(), track: seq.timing[0] ?? '', wave: null, audioRate: null, audioName: '', message: null });
    this.refresh();
  }
  private async setAudio(bytes: ArrayBuffer, name: string) {
    this.audio = bytes;
    this.player.load(new Blob([bytes], { type: /\.mp3$/i.test(name) ? 'audio/mpeg' : 'audio/wav' }), this.state.seq!.durationMs / 1000);
    this.set({ audioName: name, audioRate: sampleRate(bytes) });
    const { wave } = await decode(bytes);
    if (this.audio === bytes) this.set({ wave });
  }
  async create(name: string, song: File) {
    const clean = name.trim().replace(/[^\w -]+/g, '').replace(/\s+/g, '-');
    if (!clean) throw new Error('Give the show a name using letters or numbers.');
    const bytes = await song.arrayBuffer(), { duration } = await decode(bytes);
    const audio = `shows/${clean}/${clean}${/\.mp3$/i.test(song.name) ? '.mp3' : '.wav'}`, path = `shows/${clean}/${clean}.xsq`;
    const saved = await put(audio, bytes, '&new');
    await put(path, blankXsq(saved.full, duration * 1000), '&new');
    await this.open(path);
  }
  async save() {
    const { seq, path, rows } = this.state;
    if (!seq) return;
    const xml = writeXsq(seq, rows);
    this.seen = (await put(path, xml, `&seen=${this.seen}`)).modified;
    this.savedRows = rows; this.set({ dirty: this.state.rows !== rows });
    this.say('Saved. The previous version is kept next to it as .bak.');
  }
  async exportUsb() {
    const { path, frames, n, audioName, audioRate } = this.state;
    if (!this.audio) throw new Error('This show has no song, and the car needs one.');
    const lost = Object.entries(this.state.rows).filter(([k]) => !k.startsWith('timing:')).flatMap(([, l]) => l.flat()).filter((f) => !canRender(f)).length;
    if (lost && !confirm(`${lost} effects in this show were made with xLights effects this app can't draw (mostly Cybertruck light bars). They'd be missing from the export. To include them, render the show in xLights instead.\n\nExport without them?`)) return;
    const name = path.split('/').pop()!.replace(/\.xsq$/i, ''), ext = /\.mp3$/i.test(audioName) ? '.mp3' : '.wav';
    await put(`LightShow/${name}.fseq`, writeFseq(frames, n, name + ext));
    const at = await put(`LightShow/${name}${ext}`, this.audio);
    const where = at.full.slice(0, at.full.lastIndexOf('/'));
    if (audioRate && audioRate !== 44100) this.say(`Exported to ${where}, but the song is ${audioRate / 1000} kHz. Tesla needs 44.1 kHz or it drifts out of sync.`, true);
    else this.say(this.state.lineup.cars.length > 1 ? `Exported to ${where}. Copy that whole folder to a USB drive for each car, then schedule the same start time on each in the Tesla app.` : `Exported to ${where}. Copy that whole folder to your USB drive.`);
  }

  // ---- edits ----
  private refresh() {
    const { seq, rows } = this.state;
    if (!seq) return;
    const { frames, n } = render([...seq.models, ...Object.keys(rows).filter((k) => !k.startsWith('timing:') && !seq.rows[k])], rows, seq.durationMs);
    this.set({ frames, n, dirty: rows !== this.savedRows, canUndo: this.past.length > 0, canRedo: this.future.length > 0 });
  }
  commit(rows: Rows, selected?: Iterable<number>) {
    if (rows === this.state.rows) return;
    this.past.push(this.state.rows); if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.set({ rows, ...(selected ? { selected: new Set(selected) } : {}) });
    this.refresh();
  }
  undo() { const r = this.past.pop(); if (r) { this.future.push(this.state.rows); this.set({ rows: r, selected: new Set() }); this.refresh(); } }
  redo() { const r = this.future.pop(); if (r) { this.past.push(this.state.rows); this.set({ rows: r, selected: new Set() }); this.refresh(); } }
  setLineup(lineup: Lineup) { this.set({ lineup }); saveLineup(lineup); }
  select(ids: Iterable<number>) { this.set({ selected: new Set(ids) }); }

  private each(edit: Edit): Rows {
    const { rows } = this.state, out: Record<string, readonly (readonly Fx[])[]> = { ...rows };
    let any = false;
    for (const [k, layers] of Object.entries(rows)) {
      const next = layers.map((l, i) => edit(l, k, i));
      if (next.some((l, i) => l !== layers[i])) { out[k] = next; any = true; }
    }
    return any ? out : rows;
  }
  chosen(): { key: string; layer: number; fx: Fx }[] {
    const { rows, selected } = this.state, out: { key: string; layer: number; fx: Fx }[] = [];
    if (selected.size) for (const [key, layers] of Object.entries(rows)) layers.forEach((l, layer) => { for (const fx of l) if (selected.has(fx.id)) out.push({ key, layer, fx }); });
    return out;
  }
  remove() { const s = this.state.selected; if (s.size) this.commit(this.each((l) => (l.some((f) => s.has(f.id)) ? l.filter((f) => !s.has(f.id)) : l)), []); }
  change(fn: (fx: Fx, kind: Kind) => Fx) {
    const s = this.state.selected;
    this.commit(this.each((l, k) => (l.some((f) => s.has(f.id)) ? l.map((f) => (s.has(f.id) ? fn(f, kindOf(k)) : f)) : l)));
  }
  /** The effect the current brush paints in a row. */
  make(key: string, start: number, end: number): Fx {
    const b = this.state.brush, kind = kindOf(key);
    const [settings, palette] = kind === 'colour' ? [settingsFor(b.from, b.to), paletteFor(b.colour)]
      : [settingsFor(kind === 'move' ? MOVE[b.move]!.level : LIGHT[b.light]!.level), paletteFor()];
    return { id: newId(), name: 'On', start: frame(start), end: frame(end), settings, palette };
  }
  /** Adds an effect if there's room (it's cut short at the next one). */
  add(key: string, start: number, end: number) {
    const layers = this.state.rows[key] ?? [[]], layer = layers[0] ?? [], limit = this.state.seq!.durationMs;
    start = Math.max(0, start); end = Math.min(limit, end);
    if (layer.some((f) => f.start <= start && f.end > start)) return;
    const next = layer.find((f) => f.start > start);
    if (next) end = Math.min(end, next.start);
    if (end - start < FRAME) return;
    const fx = this.make(key, start, end);
    this.commit({ ...this.state.rows, [key]: [sorted([...layer, fx]), ...layers.slice(1)] }, [fx.id]);
  }
  /** Moves or resizes the selection by `by` ms, as far as its neighbours allow. */
  shifted(by: number, part: 'move' | 'start' | 'end'): Rows {
    const { selected: s, seq } = this.state, max = seq!.durationMs;
    by = frame(by);
    let lo = -Infinity, hi = Infinity;
    for (const layers of Object.values(this.state.rows)) for (const l of layers) l.forEach((f, i) => {
      if (!s.has(f.id)) return;
      const before = l[i - 1], after = l[i + 1], left = before ? (s.has(before.id) && part === 'move' ? -Infinity : before.end - f.start) : -f.start, right = after ? (s.has(after.id) && part === 'move' ? Infinity : after.start - f.end) : max - f.end;
      if (part !== 'end') lo = Math.max(lo, left); else lo = Math.max(lo, FRAME - (f.end - f.start));
      if (part !== 'start') hi = Math.min(hi, right); else hi = Math.min(hi, f.end - f.start - FRAME);
    });
    by = Math.max(lo, Math.min(hi, by));
    if (!by) return this.state.rows;
    return this.each((l) => (l.some((f) => s.has(f.id)) ? l.map((f) => (s.has(f.id) ? { ...f, start: part === 'end' ? f.start : f.start + by, end: part === 'start' ? f.end : f.end + by } : f)) : l));
  }
  copy() { this.clipboard = this.chosen().filter((c) => !c.key.startsWith('timing:')); if (this.clipboard.length) this.say(`Copied ${this.clipboard.length} effect${this.clipboard.length > 1 ? 's' : ''}. Paste puts them at the playhead.`); }
  paste(at: number) {
    if (!this.clipboard.length) return;
    const first = Math.min(...this.clipboard.map((c) => c.fx.start)), by = frame(at) - first, out: Record<string, readonly (readonly Fx[])[]> = { ...this.state.rows }, ids: number[] = [];
    let skipped = 0;
    for (const c of this.clipboard) {
      const layers = out[c.key] ?? [[]], l = layers[c.layer] ?? [], fx = { ...c.fx, id: newId(), start: c.fx.start + by, end: c.fx.end + by };
      if (fx.end > this.state.seq!.durationMs || l.some((f) => f.start < fx.end && f.end > fx.start)) { skipped++; continue; }
      out[c.key] = layers.map((x, i) => (i === c.layer ? sorted([...l, fx]) : x)); ids.push(fx.id);
    }
    if (ids.length) this.commit(out, ids);
    if (skipped) this.say(`${skipped} of ${this.clipboard.length} didn't fit, because something is already there.`, true);
  }
  join() {
    const { seq, rows, frames } = this.state, next = joinSides(rows);
    const same = render(seq!.models, next, seq!.durationMs).frames.every((v, i) => v === frames[i]);
    if (!same) return this.say('Joining would change how this show looks, so nothing was changed.', true);
    const moved = Object.keys(next).filter((k) => next[k] !== rows[k]).length;
    if (!moved) return this.say('No matching left and right effects to join.');
    this.commit(next, []); this.say('Joined matching left and right effects. The show looks exactly the same.');
  }
  addBeats(bpm: number, first: number) {
    const { seq, rows } = this.state, len = 60000 / bpm, marks: Fx[] = [];
    let name = `${bpm} BPM`; for (let i = 2; rows[timingKey(name)]; i++) name = `${bpm} BPM ${i}`;
    for (let i = 0; first + i * len < seq!.durationMs - 1; i++) marks.push({ id: newId(), name: '', start: frame(first + i * len), end: Math.min(seq!.durationMs, frame(first + (i + 1) * len)), settings: '', palette: '', label: String((i % 4) + 1) });
    this.commit({ ...rows, [timingKey(name)]: [marks] }); this.set({ track: name });
  }
  tracks() { return Object.keys(this.state.rows).filter((k) => k.startsWith('timing:')).map((k) => k.slice(7)); }
  /** Times to snap to near `ms`: the chosen track's marks, divided. */
  snapped(ms: number): number {
    const { snap, rows, track } = this.state, marks = rows[timingKey(track)]?.[0];
    if (snap && marks?.length) {
      let lo = 0, hi = marks.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (marks[mid]!.start <= ms) lo = mid; else hi = mid - 1; }
      const m = marks[lo]!, step = (m.end - m.start) / snap;
      if (ms >= m.start - step && ms <= m.end + step) return frame(m.start + Math.round((ms - m.start) / step) * step);
    }
    return Math.max(0, frame(ms));
  }
}
export const store = new Store();

async function put(path: string, data: BodyInit | ArrayBuffer | Uint8Array<ArrayBuffer>, query = ''): Promise<{ path: string; full: string; modified: number }> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}${query}`, { method: 'PUT', headers: { 'x-show-studio': '1' }, body: data as BodyInit });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<{ path: string; full: string; modified: number }>;
}
async function decode(bytes: ArrayBuffer): Promise<{ wave: Float32Array; duration: number }> {
  const buf = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(bytes.slice(0)).catch(() => { throw new Error("That song couldn't be read. Use a WAV or MP3 file."); });
  const d = buf.getChannelData(0), step = buf.sampleRate / PEAKS, wave = new Float32Array(Math.ceil(d.length / step));
  for (let i = 0; i < wave.length; i++) { let m = 0; for (let j = Math.floor(i * step); j < Math.min(d.length, (i + 1) * step); j++) m = Math.max(m, Math.abs(d[j]!)); wave[i] = m; }
  return { wave, duration: buf.duration };
}
/** The file's own sample rate (WAV header or first MP3 frame); null if it can't be told. */
function sampleRate(b: ArrayBuffer): number | null {
  const v = new DataView(b), u = new Uint8Array(b), tag = (i: number) => String.fromCharCode(...u.subarray(i, i + 4));
  if (tag(0) === 'RIFF') { for (let i = 12; i + 16 < u.length; i += 8 + v.getUint32(i + 4, true) + (v.getUint32(i + 4, true) & 1)) if (tag(i) === 'fmt ') return v.getUint32(i + 12, true); return null; }
  let i = tag(0).startsWith('ID3') ? 10 + ((u[6]! << 21) | (u[7]! << 14) | (u[8]! << 7) | u[9]!) : 0;
  for (; i + 4 < Math.min(u.length, 1e6); i++) if (u[i] === 255 && (u[i + 1]! & 0xe0) === 0xe0) { const ver = (u[i + 1]! >> 3) & 3, r = (u[i + 2]! >> 2) & 3; if (ver !== 1 && r !== 3) return [44100, 48000, 32000][r]! / (ver === 3 ? 1 : ver === 2 ? 2 : 4); }
  return null;
}
