// What an "On" or "Color Wash" effect puts out, and the Tesla meaning of an On effect's level.
import type { Fx } from './xsq';

const cache = new Map<string, Map<string, string>>();
/** "A=1,B=2" as a map (value curves hold no commas). */
export function settings(s: string): Map<string, string> {
  let m = cache.get(s);
  if (!m) cache.set(s, (m = new Map(s.split(',').filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }))));
  return m;
}
const num = (m: Map<string, string>, k: string, d: number) => { const v = Number(m.get(k)); return m.has(k) && Number.isFinite(v) ? v : d; };

export const isEditable = (fx: Fx) => fx.name === 'On';
export const canRender = (fx: Fx) => fx.name === 'On' || fx.name === 'Color Wash';

export type RGB = [number, number, number];
const hex = (c: string): RGB => /^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB : [255, 255, 255];
export function colours(fx: Fx): RGB[] {
  const p = settings(fx.palette), out: RGB[] = [];
  for (let i = 1; i <= 8; i++) if (p.get(`C_CHECKBOX_Palette${i}`) === '1') out.push(hex(p.get(`C_BUTTON_Palette${i}`) ?? '#FFFFFF'));
  return out.length ? out : [[255, 255, 255]];
}
export const colourHex = (fx: Fx) => '#' + colours(fx)[0]!.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

/** The colour window's brightness, 0..: a slider, or a curve over the effect (at = 0..1). */
function brightness(fx: Fx, at: number): number {
  const p = settings(fx.palette), curve = p.get('C_VALUECURVE_Brightness');
  if (curve?.includes('Active=TRUE')) {
    const c = new Map(curve.split('|').map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));
    const p1 = Number(c.get('P1') ?? 0), p2 = Number(c.get('P2') ?? 0), max = Number(c.get('Max') ?? 400);
    switch (c.get('Type')) {
      case 'Ramp': return (p1 + (p2 - p1) * at) / 100;
      case 'Ramp Up/Down': return (at < 0.5 ? p1 + (p2 - p1) * at * 2 : p2 + (Number(c.get('P3') ?? 0) - p2) * (at - 0.5) * 2) / 100;
      case 'Saw Tooth': return (p1 + (p2 - p1) * (1 - Math.abs(1 - ((at * Number(c.get('P3') ?? 1)) % 1) * 2))) / 100;   // up and down, P3 times
      case 'Flat': return p1 / 100;
      case 'Custom': {
        const pts = (c.get('Values') ?? '').split(';').map((v) => v.split(':').map(Number) as [number, number]).filter((v) => v.length === 2);
        for (let i = 1; i < pts.length; i++) if (at <= pts[i]![0]) {
          const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
          return ((x1 > x0 ? y0 + ((y1 - y0) * (at - x0)) / (x1 - x0) : y1) * max) / 100;
        }
        return ((pts.at(-1)?.[1] ?? 0.25) * max) / 100;
      }
    }
  }
  return num(p, 'C_SLIDER_Brightness', 100) / 100;
}

/** An effect's colour on a single light, `at` 0..1 through its `frames` frames. */
export function colourAt(fx: Fx, at: number, frames?: number): RGB {
  const s = settings(fx.settings), c = colours(fx);
  let base: RGB, k = brightness(fx, at);
  if (fx.name === 'Color Wash') {
    // xLights' own timing: each cycle runs from the first colour to the last over its frames
    const per = (frames ?? 100) / num(s, 'E_TEXTCTRL_ColorWash_Cycles', 1), frame = at * ((frames ?? 100) - 1);
    const t = Math.min(1, per > 1 ? (frame % per) / (per - 1) : 0) * (c.length - 1), i = Math.min(c.length - 1, Math.floor(t)), f = t - i;
    const a = c[i]!, b = c[Math.min(c.length - 1, i + 1)]!;
    base = [0, 1, 2].map((j) => a[j]! + (b[j]! - a[j]!) * f) as RGB;
  } else {
    const [a, b] = levels(fx), cycles = num(s, 'E_TEXTCTRL_On_Cycles', 1);
    base = c[0]!;
    k *= (a + (b - a) * (cycles === 1 ? at : (at * cycles) % 1)) / 100;
  }
  return base.map((v) => Math.max(0, Math.min(255, Math.floor(v * k)))) as RGB;
}
/** An On effect's level at its start and end, in %. */
export function levels(fx: Fx): [number, number] {
  const s = settings(fx.settings);
  return [num(s, 'E_TEXTCTRL_Eff_On_Start', 100), num(s, 'E_TEXTCTRL_Eff_On_End', 100)];
}
/** The level a car light or closure is sent at the effect's start, in %, slider included. */
export const levelOf = (fx: Fx) => Math.round(levels(fx)[0] * brightness(fx, 0));

const PALETTE_REST = 'C_BUTTON_Palette2=#FF0000,C_BUTTON_Palette3=#00FF00,C_BUTTON_Palette4=#0000FF,C_BUTTON_Palette5=#FFFF00,C_BUTTON_Palette6=#000000,C_BUTTON_Palette7=#00FFFF,C_BUTTON_Palette8=#FF00FF,C_CHECKBOX_Palette1=1';
export const paletteFor = (colour = '#FFFFFF') => `C_BUTTON_Palette1=${colour.toUpperCase()},${PALETTE_REST}`;
export const settingsFor = (a: number, b = a) => (a === 100 && b === 100 ? '' : `E_TEXTCTRL_Eff_On_End=${b},E_TEXTCTRL_Eff_On_Start=${a}`);

/** Tesla's commands: what a level means on a light, and on a moving part. Keys are Tesla's own xLights ones. */
export interface Command { key: string; label: string; level: number; ms?: number; on?: boolean }
export const LIGHT: Command[] = [
  { key: 'F', label: 'On', level: 100, on: true, ms: 0 },
  { key: 'E', label: 'Fade in ½s', level: 70, on: true, ms: 500 }, { key: 'D', label: 'Fade in 1s', level: 80, on: true, ms: 1000 }, { key: 'C', label: 'Fade in 2s', level: 90, on: true, ms: 2000 },
  { key: 'W', label: 'Fade out ½s', level: 10, on: false, ms: 500 }, { key: 'S', label: 'Fade out 1s', level: 20, on: false, ms: 1000 }, { key: 'X', label: 'Fade out 2s', level: 30, on: false, ms: 2000 },
];
export const MOVE: Command[] = [
  { key: 'Q', label: 'Open', level: 25 }, { key: 'A', label: 'Dance', level: 50 }, { key: 'Z', label: 'Close', level: 75 }, { key: 'F', label: 'Stop', level: 100 },
];
export const nearest = (list: Command[], level: number) => list.reduce((a, b) => (Math.abs(b.level - level) < Math.abs(a.level - level) ? b : a));
