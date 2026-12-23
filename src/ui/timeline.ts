// The timeline, drawn on one canvas: lanes down the side, the song along the top, effects as blocks.
import { store, PEAKS } from '@/app/store';
import { canRender, colourAt, isEditable, levelOf, levels, LIGHT, MOVE, nearest } from '@/show/effects';
import { visibleRows, type Row } from '@/show/lanes';
import { timingKey, type Fx, type Rows } from '@/show/xsq';

const SIDE = 196, RULER = 24, WAVE = 44, TRACK = 18, TOP = RULER + WAVE + TRACK, ROW = 26, HEAD = 26;
const INK = '#e9ebee', DIM = '#8c939e', FAINT = '#59606b', LINE = '#23272e', PANEL = '#14171c', BG = '#0e1014', HOT = '#6cb8ff';
const MOVE_COLOUR = ['#49b98a', '#c58af0', '#e09a4e', '#7d8592'];
/** Scrubbing this close to the right edge scrolls, px. */
const EDGE = 28;
const LAMP: Record<string, string> = { Rear: '#ff5a50', turn: '#ffb03a' };
type Hit = { row: Row; y: number; fx?: Fx; edge?: 'start' | 'end' };
type Drag = { kind: 'pan-time'; moved?: boolean } | { kind: 'move' | 'start' | 'end'; from: number; rows: Rows; anchor: number } | { kind: 'draw'; key: string; from: number; to: number } | { kind: 'box'; x: number; y: number; x2: number; y2: number; keep: ReadonlySet<number> };

export class Timeline {
  private readonly g: CanvasRenderingContext2D;
  private w = 0; private h = 0;
  private px = 60;                 // pixels a second
  private left = 0;                // seconds at the left edge
  private top = 0;                 // rows scrolled, px
  private rows: Row[] = [];
  private open: Record<string, boolean> = {};
  private drag: Drag | null = null;
  private preview: Rows | null = null;
  private hover: { x: number; y: number } | null = null;
  private raf = 0; private lastKey = ''; private fitted: unknown = null;
  private wasPlaying = false; private reveal = false; private readonly unsubscribe: () => void;
  private follow = true;           // keep the playhead in view while it plays
  private barGrab: number | null = null; // where on the scroll bar's thumb it's held, px
  private lastTick = performance.now();
  onHint: ((text: string) => void) | undefined;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly bar: HTMLElement) {
    this.g = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', this.down); canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up); canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.onHint?.(''); });
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    bar.addEventListener('pointerdown', this.barDown); bar.addEventListener('pointermove', this.barMove);
    bar.addEventListener('pointerup', this.barUp); bar.addEventListener('pointercancel', this.barUp);
    // a seek or the start of play brings the playhead into view; pausing doesn't
    this.unsubscribe = store.player.subscribe(() => { const p = store.player.playing; if (p || !this.wasPlaying) this.reveal = true; this.wasPlaying = p; });
    const tick = () => { this.raf = requestAnimationFrame(tick); this.draw(); };
    tick();
  }
  dispose() { cancelAnimationFrame(this.raf); this.unsubscribe(); }
  private x(ms: number) { return SIDE + (ms / 1000 - this.left) * this.px; }
  private ms(x: number) { return ((x - SIDE) / this.px + this.left) * 1000; }
  private get length() { return (store.state.seq?.durationMs ?? 0) / 1000; }
  private clamp() {
    const span = (this.w - SIDE) / this.px;
    this.left = Math.max(0, Math.min(this.left, Math.max(0, this.length + 0.5 - span)));
    this.top = Math.max(0, Math.min(this.top, Math.max(0, this.rows.reduce((s, r) => s + (r.type === 'section' ? HEAD : ROW), 0) - (this.h - TOP) + 20)));
  }
  /** Looks at another part of the song. The playhead stays where it is, and playback won't pull the view back. */
  private scrollTo(left: number) { this.left = left; this.follow = false; this.clamp(); }
  /** The scroll bar's measures: its width, the thumb's, and how many seconds can be scrolled. */
  private barSize() {
    const wide = this.bar.clientWidth, span = (this.w - SIDE) / this.px, total = this.length + 0.5;
    return { wide, thumb: Math.min(wide, Math.max(36, (wide * span) / total)), room: Math.max(0, total - span) };
  }
  private barDown = (e: PointerEvent) => {
    if (!store.state.seq || e.button) return;
    const x = e.clientX - this.bar.getBoundingClientRect().left, { wide, thumb, room } = this.barSize(), at = room ? ((wide - thumb) * this.left) / room : 0;
    this.barGrab = x >= at && x <= at + thumb ? x - at : thumb / 2;      // off the thumb: it comes to the pointer
    this.bar.setPointerCapture(e.pointerId); this.bar.classList.add('held'); this.barMove(e);
  };
  private barMove = (e: PointerEvent) => {
    if (this.barGrab === null) return;
    const { wide, thumb, room } = this.barSize();
    if (wide > thumb) this.scrollTo(((e.clientX - this.bar.getBoundingClientRect().left - this.barGrab) / (wide - thumb)) * room);
  };
  private barUp = () => { this.barGrab = null; this.bar.classList.remove('held'); };
  private drawBar(now: number) {
    const { wide, thumb, room } = this.barSize(), [i, b] = this.bar.children as unknown as [HTMLElement, HTMLElement], on = !!store.state.seq, part = room ? this.left / room : 0;
    i.style.display = b.style.display = on ? '' : 'none';
    i.style.width = `${thumb}px`; i.style.left = `${(wide - thumb) * part}px`; b.style.left = `${(wide * now) / (this.length + 0.5)}px`;
    this.bar.setAttribute('aria-valuenow', String(Math.round(part * 100)));
  }
  /** Scrubbing against either end of the ruler carries on through the song. */
  private scrubOn(dt: number) {
    if (this.drag?.kind !== 'pan-time' || !this.drag.moved || !this.hover) return;
    const x = this.hover.x, past = x > this.w - EDGE ? x - this.w + EDGE : x < SIDE ? x - SIDE : 0;
    if (!past) return;
    this.left += (Math.max(-1, Math.min(1, past / EDGE)) * 900 * dt) / this.px; this.clamp();
    store.player.seek(this.ms(Math.max(SIDE, Math.min(this.w, x))) / 1000);
  }
  zoom(by: number, at?: number) {
    if (at === undefined) { const x = this.x(store.player.now() * 1000); at = x >= SIDE && x <= this.w ? x : (SIDE + this.w) / 2; }
    at = Math.max(SIDE, Math.min(this.w, at));
    const t = this.ms(at) / 1000, least = (this.w - SIDE) / (this.length + 0.5);
    this.px = Math.max(least, Math.min(900, this.px * by)); this.left = t - (at - SIDE) / this.px; this.clamp();
  }
  fit() { this.px = (this.w - SIDE) / (this.length + 0.5); this.left = 0; }

  private rowAt(y: number): Hit | null {
    let at = TOP - this.top;
    if (y < TOP) return null;
    for (const row of this.rows) { const h = row.type === 'section' ? HEAD : ROW; if (y >= at && y < at + h) return { row, y: at }; at += h; }
    return null;
  }
  private hit(x: number, y: number): Hit | null {
    const r = this.rowAt(y);
    if (!r || r.row.type === 'section' || x < SIDE) return r;
    const layers = store.state.rows[r.row.key] ?? [], ms = this.ms(x), slack = 5 / this.px * 1000;
    const only = layers.length > 1 ? Math.min(layers.length - 1, Math.floor(((y - r.y) / ROW) * layers.length)) : 0;
    const l = layers[only] ?? [];
    let best: Fx | undefined;
    for (const fx of l) if (ms >= fx.start && ms < fx.end) best = fx;
    best ??= l.find((fx) => Math.abs(fx.end - ms) < slack || Math.abs(fx.start - ms) < slack);
    if (!best) return r;
    const wide = (best.end - best.start) / 1000 * this.px, grab = Math.min(6, wide / 3);
    const edge = (ms - best.start) / 1000 * this.px < grab ? 'start' : (best.end - ms) / 1000 * this.px < grab ? 'end' : undefined;
    return { ...r, fx: best, edge };
  }

  private pos(e: PointerEvent | WheelEvent) { const b = this.canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  private down = (e: PointerEvent) => {
    if (!store.state.seq || e.button) return;
    const { x, y } = this.pos(e);
    this.canvas.setPointerCapture(e.pointerId); this.canvas.focus();
    if (y < TOP) { if (x >= SIDE) { this.drag = { kind: 'pan-time' }; store.player.seek(this.ms(x) / 1000); } return; }
    const h = this.hit(x, y);
    if (!h) { store.select([]); return; }
    if (h.row.type === 'section') { this.open[h.row.key] = !h.row.open; this.changed(); return; }
    if (x < SIDE) { if (h.row.canOpen) { this.open[h.row.key] = !h.row.open; this.changed(); } return; }
    const sel = store.state.selected;
    if (h.fx) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { const n = new Set(sel); if (n.has(h.fx.id)) n.delete(h.fx.id); else n.add(h.fx.id); store.select(n); return; }
      if (!sel.has(h.fx.id)) store.select([h.fx.id]);
      this.drag = { kind: h.edge ?? 'move', from: this.ms(x), rows: store.state.rows, anchor: h.edge === 'end' ? h.fx.end : h.fx.start };
    } else if (e.shiftKey) this.drag = { kind: 'box', x, y, x2: x, y2: y, keep: sel };
    else if (h.row.kind === 'other') store.select([]);
    else { const at = this.cell(this.ms(x))[0]; store.select([]); this.drag = { kind: 'draw', key: h.row.key, from: at, to: at }; }
  };
  /** The grid cell around a time. */
  private cell(ms: number): [number, number] {
    let a = store.snapped(ms);
    const { snap, rows, track } = store.state, m = rows[timingKey(track)]?.[0]?.find((k) => k.start <= ms && k.end > ms);
    const len = snap && m ? (m.end - m.start) / snap : 100;
    if (a > ms) a = store.snapped(a - len);
    return [a, store.snapped(a + len) > a ? store.snapped(a + len) : a + 100];
  }
  private move = (e: PointerEvent) => {
    const { x, y } = this.pos(e), d = this.drag;
    this.hover = { x, y };
    if (!d) {
      const h = this.hit(x, y);
      this.canvas.style.cursor = y < TOP && x >= SIDE ? 'ew-resize' : h?.edge ? 'ew-resize' : h?.fx ? 'grab' : x < SIDE && (h?.row.canOpen) ? 'pointer' : h && h.row.type === 'row' && x >= SIDE && h.row.kind !== 'other' ? 'crosshair' : 'default';
      this.onHint?.(h?.row.type === 'row' ? (h.fx ? describe(h.fx, h.row) : h.row.hint ?? '') : '');
      return;
    }
    const ms = this.ms(x);
    if (d.kind === 'pan-time') { d.moved = true; store.player.seek(ms / 1000); }
    else if (d.kind === 'draw') d.to = ms;
    else if (d.kind === 'box') { d.x2 = x; d.y2 = y; store.select([...d.keep, ...this.inBox(d)]); }
    else { const moved = Math.abs(ms - d.from) * this.px / 1000 > 3; this.preview = moved ? store.shifted(store.snapped(d.anchor + ms - d.from) - d.anchor, d.kind) : null; }
  };
  private up = (e: PointerEvent) => {
    const d = this.drag; this.drag = null;
    if (!d) return;
    if (d.kind === 'draw') {
      const [a, b] = this.span(d);
      store.add(d.key, a, b);
    } else if (d.kind !== 'pan-time' && d.kind !== 'box' && this.preview) store.commit(this.preview);
    this.preview = null; void e;
  };
  private cancel = () => { this.drag = null; this.preview = null; };
  private span(d: { from: number; to: number }): [number, number] {
    const [a0, a1] = this.cell(d.from + 1), [b0, b1] = this.cell(Math.max(0, d.to));
    return d.to < d.from ? [b0, a1] : [a0, Math.max(a1, b1)];
  }
  private inBox(d: { x: number; y: number; x2: number; y2: number }): number[] {
    const a = this.ms(Math.min(d.x, d.x2)), b = this.ms(Math.max(d.x, d.x2)), t = Math.min(d.y, d.y2), u = Math.max(d.y, d.y2), out: number[] = [];
    let y = TOP - this.top;
    for (const r of this.rows) { const h = r.type === 'section' ? HEAD : ROW; if (r.type === 'row' && y + h > t && y < u) for (const l of store.state.rows[r.key] ?? []) for (const f of l) if (f.start < b && f.end > a) out.push(f.id); y += h; }
    return out;
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x } = this.pos(e), k = e.deltaMode === 1 ? 30 : 1;
    if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * k * 0.0022), x);
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.scrollTo(this.left + ((e.deltaX || e.deltaY) * k) / this.px);
    else { this.top += e.deltaY * k; this.clamp(); }
  };
  private changed() { this.lastKey = ''; }

  private draw() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight, s = store.state;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); this.lastKey = ''; }
    const resized = this.w !== W || this.h !== H, tick = performance.now(), dt = Math.min(0.1, (tick - this.lastTick) / 1000);
    this.w = W; this.h = H; this.lastTick = tick;
    if (s.seq && this.fitted !== s.seq) { this.fitted = s.seq; this.open = {}; this.px = Math.max(60, (W - SIDE) / (this.length + 0.5)); this.left = 0; this.top = 0; this.lastKey = ''; }
    if (resized && s.seq) this.clamp();
    this.scrubOn(dt);
    const now = store.player.now(), playing = store.player.playing;
    // follow the playhead, unless you've scrolled away: then once it's back in view, or play starts, or it jumps
    if (playing && this.drag?.kind !== 'pan-time' && this.barGrab === null) {
      const x = this.x(now * 1000);
      if ((x >= SIDE && x <= W - 60) || this.reveal) this.follow = true;
      if (this.follow && (x > W - 60 || x < SIDE)) { this.left = now - 60 / this.px; this.clamp(); }
    }
    // a jump to a time that's off screen brings it into view
    else if (!playing && this.reveal && !this.drag) { const x = this.x(now * 1000); if (x > W || x < SIDE) { this.left = now - (W - SIDE) / this.px / 3; this.clamp(); } }
    this.reveal = false;
    const d = this.drag, key = [now, this.left, this.px, this.top, W, H, this.hover?.x, this.hover?.y, d && 'to' in d ? d.to : 0, d && 'x2' in d ? d.x2 + d.y2 : 0].join();
    if (key === this.lastKey && this.drawn === s && this.drawnPreview === this.preview) return;
    this.lastKey = key; this.drawn = s; this.drawnPreview = this.preview;
    const g = this.g; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    this.drawBar(now);
    if (!s.seq) return;
    const data = this.preview ?? s.rows;
    this.rows = visibleRows(s.seq, data, this.open);
    this.lanes(data, now); this.header(now);
    const px = this.x(now * 1000);
    if (px >= SIDE) { g.fillStyle = '#fff'; g.fillRect(Math.round(px), 0, 1, H); g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 6, 0); g.lineTo(px + 0.5, 8); g.fill(); }
    if (d?.kind === 'box') { g.strokeStyle = HOT; g.fillStyle = 'rgba(108,184,255,.12)'; const r = [Math.min(d.x, d.x2), Math.min(d.y, d.y2), Math.abs(d.x2 - d.x), Math.abs(d.y2 - d.y)] as const; g.fillRect(...r); g.strokeRect(...r); }
  }
  private drawn: unknown; private drawnPreview: unknown;

  private grid(y: number, h: number) {
    const { rows, track, snap } = store.state, marks = rows[timingKey(track)]?.[0], g = this.g;
    if (!marks) return;
    for (const m of marks) {
      if (m.end < this.ms(SIDE) || m.start > this.ms(this.w)) continue;
      const w = (m.end - m.start) / 1000 * this.px, strong = m.label === '1';
      if (w > 7 || strong) { g.fillStyle = strong ? 'rgba(255,255,255,.13)' : 'rgba(255,255,255,.055)'; g.fillRect(Math.round(this.x(m.start)), y, 1, h); }
      if (snap > 1 && w / snap > 9) { g.fillStyle = 'rgba(255,255,255,.025)'; for (let i = 1; i < snap; i++) g.fillRect(Math.round(this.x(m.start + ((m.end - m.start) * i) / snap)), y, 1, h); }
    }
  }
  private header(now: number) {
    const g = this.g, { wave, rows, track } = store.state, W = this.w;
    g.fillStyle = PANEL; g.fillRect(0, 0, W, TOP);
    g.save(); g.beginPath(); g.rect(SIDE, 0, W - SIDE, TOP); g.clip();
    g.font = '11px system-ui'; g.textBaseline = 'middle';
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * this.px > 64) ?? 1800;
    for (let i = Math.floor(this.left / step); i * step < this.left + (W - SIDE) / this.px; i++) { const t = i * step, x = this.x(t * 1000); g.fillStyle = LINE; g.fillRect(x, 14, 1, 10); g.fillStyle = DIM; g.fillText(`${Math.floor(t / 60)}:${(t % 60).toFixed(step < 1 ? 1 : 0).padStart(step < 1 ? 4 : 2, '0')}`, x + 4, 12); }
    if (wave) {
      const mid = RULER + WAVE / 2;
      for (let x = SIDE; x < W; x++) {
        const a = Math.max(0, Math.floor((this.ms(x) / 1000) * PEAKS)), b = Math.min(wave.length, Math.max(a + 1, Math.ceil((this.ms(x + 1) / 1000) * PEAKS)));
        let m = 0; for (let i = a; i < b; i++) m = Math.max(m, wave[i]!);
        g.fillStyle = this.ms(x) / 1000 < now ? '#aeb6c2' : '#4d5561'; g.fillRect(x, mid - m * (WAVE / 2 - 3), 1, Math.max(1, m * (WAVE - 6)));
      }
    }
    this.grid(RULER + WAVE, TRACK);
    for (const m of rows[timingKey(track)]?.[0] ?? []) { const x = this.x(m.start), w = this.x(m.end) - x; if (x > W || x + w < SIDE || w < 16 || !m.label) continue; g.fillStyle = m.label === '1' ? INK : FAINT; g.fillText(m.label, x + 4, RULER + WAVE + TRACK / 2 + 1, w - 5); }
    g.restore();
    g.fillStyle = PANEL; g.fillRect(0, 0, SIDE, TOP); g.fillStyle = DIM; g.font = '12px system-ui'; g.textBaseline = 'middle';
    g.fillText(store.state.audioName || 'No song', 12, RULER + WAVE / 2, SIDE - 20); g.fillStyle = FAINT; g.fillText(track || 'No beat markers', 12, RULER + WAVE + TRACK / 2, SIDE - 20);
    g.fillStyle = LINE; g.fillRect(0, TOP - 1, W, 1); g.fillRect(SIDE - 1, 0, 1, TOP);
  }
  private lanes(data: Rows, now: number) {
    const g = this.g, W = this.w, H = this.h, s = store.state;
    let y = TOP - this.top, section = '';
    for (const r of this.rows) {
      const h = r.type === 'section' ? HEAD : ROW;
      if (r.type === 'section') section = r.key;
      if (y + h < TOP || y > H) { y += h; continue; }
      g.textBaseline = 'middle';
      if (r.type === 'section') {
        g.fillStyle = PANEL; g.fillRect(0, y, W, h); g.fillStyle = INK; g.font = '600 12px system-ui'; arrow(g, 14, y + h / 2, !!r.open); g.fillText(r.label, 26, y + h / 2 + 1);
        if (!r.open && r.count) { g.fillStyle = FAINT; g.font = '11px system-ui'; g.fillText(`${r.count} effects`, SIDE + 10, y + h / 2 + 1); }
        y += h; continue;
      }
      const over = this.hover && this.hover.y >= y && this.hover.y < y + h && this.hover.y >= TOP;
      if (over) { g.fillStyle = 'rgba(255,255,255,.03)'; g.fillRect(0, y, W, h); }
      this.grid(y, h);
      g.fillStyle = LINE; g.fillRect(0, y + h - 1, W, 1);
      g.save(); g.beginPath(); g.rect(SIDE, Math.max(TOP, y), W - SIDE, h); g.clip();
      const base = r.kind === 'light' ? (/turn/i.test(r.lane?.label ?? r.key) || /repeater/i.test(r.lane?.label ?? '') ? LAMP.turn! : section === 'Rear' && /tail|brake|fog/i.test(r.lane?.label ?? '') ? LAMP.Rear! : '#f3ecd9') : '#9aa2ad';
      const layers = data[r.key] ?? [];
      layers.forEach((l, i) => {
        const lh = (h - 5) / layers.length, ly = y + 2 + i * lh;
        for (const fx of l) { const x = this.x(fx.start), w = this.x(fx.end) - x; if (x + w < SIDE || x > W) continue; this.block(fx, r, x, ly, w, lh - (layers.length > 1 ? 1 : 0), base, s.selected.has(fx.id)); }
      });
      if (this.drag?.kind === 'draw' && this.drag.key === r.key) { const [a, b] = this.span(this.drag); g.globalAlpha = 0.65; this.block(store.make(r.key, a, b), r, this.x(a), y + 2, this.x(b) - this.x(a), h - 5, base, true); g.globalAlpha = 1; }
      g.restore();
      // the label, with a lamp that shows what the car is doing right now
      g.fillStyle = r.side ? DIM : INK; g.font = '12px system-ui'; const tx = r.side ? 44 : 26;
      if (r.canOpen) arrow(g, 14, y + h / 2, !!r.open);
      g.fillText(r.label, tx, y + h / 2 + 1, SIDE - tx - 24);
      const lit = layers.some((l) => l.some((f) => f.start <= now * 1000 && f.end > now * 1000));
      g.beginPath(); g.arc(SIDE - 13, y + h / 2, 3.5, 0, 7); g.fillStyle = lit ? (r.kind === 'move' ? MOVE_COLOUR[0]! : base) : '#262b33'; g.fill();
      y += h;
    }
    g.fillStyle = LINE; g.fillRect(SIDE - 1, TOP, 1, H);
  }
  private block(fx: Fx, r: Row, x: number, y: number, w: number, h: number, base: string, selected: boolean) {
    const g = this.g; let label = ''; w = Math.max(2, w - 1);
    g.save(); g.beginPath(); g.roundRect(x, y, w, h, Math.min(3, w / 2)); g.clip();
    if (!isEditable(fx)) {
      if (r.kind === 'colour' && canRender(fx)) { const gr = g.createLinearGradient(x, 0, x + w, 0); for (let i = 0; i <= 12; i++) gr.addColorStop(i / 12, `rgb(${colourAt(fx, Math.min(0.999, i / 12), 1000).join()})`); g.fillStyle = gr; g.fillRect(x, y, w, h); }
      else { g.fillStyle = '#2b3038'; g.fillRect(x, y, w, h); g.strokeStyle = '#434a55'; g.beginPath(); for (let i = -h; i < w; i += 7) { g.moveTo(x + i, y + h); g.lineTo(x + i + h, y); } g.stroke(); }
      label = fx.name;
    } else if (r.kind === 'colour') {
      const gr = g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, `rgb(${colourAt(fx, 0).join()})`); gr.addColorStop(1, `rgb(${colourAt(fx, 1).join()})`); g.fillStyle = '#1b1f25'; g.fillRect(x, y, w, h); g.fillStyle = gr; g.fillRect(x, y, w, h);
    } else if (r.kind === 'move') {
      const cmd = nearest(MOVE, levelOf(fx)); g.fillStyle = MOVE_COLOUR[MOVE.indexOf(cmd)]!; g.fillRect(x, y, w, h); label = cmd.label;
    } else {
      // the shape is the fade: height is brightness
      const cmd = nearest(LIGHT, levelOf(fx)), run = ((cmd.ms ?? 0) / 1000) * this.px;
      g.fillStyle = base; g.globalAlpha *= 0.22; g.fillRect(x, y, w, h); g.globalAlpha /= 0.22;
      g.beginPath();
      if (cmd.on) { g.moveTo(x, y + h); g.lineTo(x + run, y); g.lineTo(x + Math.max(w, run), y); g.lineTo(x + Math.max(w, run), y + h); }
      else { g.moveTo(x, y); g.lineTo(x + run, y + h); g.lineTo(x, y + h); }
      g.fill(); if (cmd.ms) label = cmd.on ? 'in' : 'out';
    }
    g.restore();
    if (label && w > 30) { g.font = '600 10.5px system-ui'; g.textBaseline = 'middle'; const dark = isEditable(fx) && r.kind !== 'colour' && !(r.kind === 'light' && !nearest(LIGHT, levelOf(fx)).on); g.fillStyle = dark ? '#15181d' : '#fff'; const t = g.measureText(label).width; if (t + 8 < w) g.fillText(label, r.kind === 'light' ? x + w - t - 4 : x + 5, y + h / 2 + 1); }
    if (selected) { g.strokeStyle = HOT; g.lineWidth = 2; g.beginPath(); g.roundRect(x, y, w, h, 3); g.stroke(); g.lineWidth = 1; }
  }
}
function arrow(g: CanvasRenderingContext2D, x: number, y: number, open: boolean) { g.beginPath(); if (open) { g.moveTo(x - 4, y - 2); g.lineTo(x + 4, y - 2); g.lineTo(x, y + 3); } else { g.moveTo(x - 2, y - 4); g.lineTo(x + 3, y); g.lineTo(x - 2, y + 4); } const f = g.fillStyle; g.fillStyle = DIM; g.fill(); g.fillStyle = f; }
export function describe(fx: Fx, row: { kind: string }): string {
  const span = `${(fx.start / 1000).toFixed(2)}–${(fx.end / 1000).toFixed(2)} s`;
  if (!isEditable(fx)) return `${fx.name}, ${span}. Made in xLights: you can move, copy or delete it here, not restyle it.`;
  if (row.kind === 'colour') return `Colour, ${span}, ${levels(fx).join('% to ')}%`;
  return `${nearest(row.kind === 'move' ? MOVE : LIGHT, levelOf(fx)).label}, ${span}`;
}
