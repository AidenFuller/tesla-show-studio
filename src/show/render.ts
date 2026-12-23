// A show's rows as the car's light data: 200 bytes a frame, 50 frames a second, as xLights renders them.
import layout from './layout.json';
import { canRender, colourAt } from './effects';
import type { Rows } from './xsq';

export const CHANNELS = 200, STEP = 20;
interface Model { ch: number; n: number; rgb?: boolean }
const MODELS = layout.models as Record<string, Model>, GROUPS = layout.groups as Record<string, string[]>;

const memo = new Map<string, string[]>();
/** The lights a row drives: itself, or everything in the group (groups can hold groups). */
export function lightsOf(name: string): string[] {
  let out = memo.get(name);
  if (!out) memo.set(name, (out = MODELS[name] ? [name] : [...new Set((GROUPS[name] ?? []).flatMap(lightsOf))]));
  return out;
}
export const channelOf = (light: string) => MODELS[light]?.ch;

export function render(models: string[], rows: Rows, durationMs: number): { frames: Uint8Array; n: number } {
  const n = Math.max(1, Math.floor(durationMs / STEP)), frames = new Uint8Array(n * CHANNELS);
  // Later rows draw over earlier ones, and within a row the top layer draws last. Black never covers.
  for (const name of models) {
    const layers = rows[name];
    if (!layers) continue;
    const targets = lightsOf(name).map((l) => MODELS[l]!);
    for (let l = layers.length - 1; l >= 0; l--) for (const fx of layers[l]!) {
      if (!canRender(fx)) continue;
      const a = Math.round(fx.start / STEP), b = Math.min(n, Math.round(fx.end / STEP));
      for (let f = Math.max(0, a); f < b; f++) {
        const c = colourAt(fx, b - 1 > a ? (f - a) / (b - 1 - a) : 0, b - a);
        if (!c[0] && !c[1] && !c[2]) continue;
        for (const m of targets) {
          const at = f * CHANNELS + m.ch;
          if (m.rgb) for (let i = 0; i < m.n; i++) frames.set(c, at + i * 3);
          else frames.fill(Math.max(...c), at, at + m.n);
        }
      }
    }
  }
  return { frames, n };
}
