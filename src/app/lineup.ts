// The cars in the preview, crowd's left to right, each with its paint. This browser remembers them.
import { parseLineup } from '@/engine/vehicles';

export interface Lineup { cars: string; paints: string[] }      // cars: a letter each (engine/vehicles.ts)
export const DEFAULT_PAINT = 'PearlWhite';
const KEY = 'lineup';

/** A saved lineup, checked: the 2020-2024 Model Y when there's none, or it can't be read. */
export function readLineup(saved: string | null, oldPaint?: string | null): Lineup {
  try {
    const v = JSON.parse(saved ?? '') as { cars?: unknown; paints?: unknown }, cars = parseLineup(String(v.cars));
    const paints = Array.isArray(v.paints) ? v.paints : [];
    return { cars, paints: [...cars].map((_, i) => (typeof paints[i] === 'string' ? paints[i] : DEFAULT_PAINT)) };
  } catch { return { cars: 'y', paints: [oldPaint || DEFAULT_PAINT] }; }
}
// 'paint' is where the paint was kept when there was only one car
export const savedLineup = () => readLineup(localStorage.getItem(KEY), localStorage.getItem('paint'));
export const saveLineup = (l: Lineup) => localStorage.setItem(KEY, JSON.stringify(l));
