// The timeline's lanes: Tesla's lights and moving parts by where they are, each a pair with a left and a right.
import * as C from '@/engine/channels';
import { settings } from './effects';
import { channelOf, lightsOf } from './render';
import type { Layers, Rows, Sequence } from './xsq';

export type Kind = 'light' | 'move' | 'colour' | 'timing' | 'other';
export interface Lane { label: string; kind: Kind; both?: string; left?: string; right?: string; hint?: string }
export interface Section { name: string; lanes: Lane[] }
const pair = (label: string, group: string, part: string, kind: Kind = 'light', hint?: string): Lane => ({ label, kind, both: group, left: `Left ${part}`, right: `Right ${part}`, hint });
const one = (label: string, name: string, kind: Kind = 'light', hint?: string): Lane => ({ label, kind, both: name, hint });
const TOP = 'On a Model 3/Y, channels 4, 5 and 6 are one light. Channel 4 sets its fade.';

export const SECTIONS: Section[] = [
  { name: 'Headlights', lanes: [
    pair('Outer beams', 'GRP Outer Main Beams', 'Outer Main Beam'), pair('Inner beams', 'GRP Inner Main Beams', 'Inner Main Beam'),
    pair('Signature', 'GRP Signatures', 'Signature'), pair('Top lamp · ch 4', 'GRP Channel 4', 'Channel 4', 'light', TOP),
    pair('Top lamp · ch 5', 'GRP Channel 5', 'Channel 5', 'light', TOP), pair('Top lamp · ch 6', 'GRP Channel 6', 'Channel 6', 'light', TOP) ] },
  { name: 'Front & sides', lanes: [
    pair('Front turn signals', 'GRP Turns (Front)', 'Front Turn'), pair('Fog lights', 'GRP Fogs (Front)', 'Front Fog'),
    pair('Bumper lights', 'GRP Aux Park', 'Aux Park', 'light', 'On a Model 3/Y, bumper lights and side markers all light together.'),
    pair('Side markers', 'GRP Side Markers', 'Side Marker', 'light', 'On a Model 3/Y, bumper lights and side markers all light together.'),
    pair('Side repeaters', 'GRP Side Repeaters', 'Side Repeater') ] },
  { name: 'Rear', lanes: [
    pair('Tail lights', 'GRP Tail Lights', 'Tail'), one('Brake lights', 'Brake Lights'), pair('Rear turn signals', 'GRP Turns (Rear)', 'Rear Turn'),
    one('Reverse lights', 'Reverse Lights'), one('Licence plate', 'License Plate'), one('Rear fog', 'Rear Fog Lights', 'light', 'Not fitted to North American Model Ys.') ] },
  { name: 'Moving parts', lanes: [
    one('Liftgate', 'Liftgate', 'move', 'Takes about 14 s to open, and only dances once fully open.'), pair('Mirrors', 'GRP Mirrors', 'Mirror', 'move'),
    pair('Front windows', 'GRP Windows (Front)', 'Front Window', 'move'), pair('Rear windows', 'GRP Windows (Rear)', 'Rear Window', 'move'),
    one('Charge port', 'Charge Port', 'move', 'Dance flashes its light in rainbow colours.') ] },
  { name: 'Interior', lanes: [ one('All interior', 'All Interior RGB', 'colour'), one('Centre screen', 'Center Front Display', 'colour') ] },
];
const COVERED = new Set(SECTIONS.flatMap((s) => s.lanes.flatMap((l) => [l.both, l.left, l.right])));

export interface Row { type: 'section' | 'row'; key: string; label: string; kind: Kind; lane?: Lane; side?: 'L' | 'R'; open?: boolean; canOpen?: boolean; hint?: string; count?: number }
const count = (rows: Rows, name?: string) => (name ? (rows[name] ?? []).reduce((n, l) => n + l.length, 0) : 0);

/** Everything in the file that has effects but no lane of its own (other cars' parts, bigger groups). */
export const leftovers = (seq: Sequence, rows: Rows) => seq.models.filter((m) => !COVERED.has(m) && count(rows, m));

export function visibleRows(seq: Sequence, rows: Rows, open: Record<string, boolean>): Row[] {
  const out: Row[] = [];
  for (const s of SECTIONS) {
    const shut = open[s.name] === false;
    out.push({ type: 'section', key: s.name, label: s.name, kind: 'light', open: !shut, canOpen: true, count: s.lanes.reduce((n, l) => n + count(rows, l.both) + count(rows, l.left) + count(rows, l.right), 0) });
    if (shut) continue;
    for (const lane of s.lanes) {
      const key = lane.both!, wide = !!lane.left && (open[key] ?? count(rows, lane.left) + count(rows, lane.right) > 0);
      out.push({ type: 'row', key, label: lane.label, kind: lane.kind, lane, open: wide, canOpen: !!lane.left, hint: lane.hint });
      if (wide) for (const [side, k] of [['L', lane.left!], ['R', lane.right!]] as const) out.push({ type: 'row', key: k, label: side === 'L' ? 'Left' : 'Right', side, kind: lane.kind, lane });
    }
  }
  const rest = leftovers(seq, rows);
  if (rest.length) {
    const isOpen = open['Other'] === true;
    out.push({ type: 'section', key: 'Other', label: 'Other rows in this file', kind: 'other', open: isOpen, canOpen: true, count: rest.reduce((n, r) => n + count(rows, r), 0) });
    if (isOpen) for (const key of rest) out.push({ type: 'row', key, label: key, kind: kindOf(key) });
  }
  return out;
}
export function kindOf(name: string): Kind {
  const chs = lightsOf(name).map((l) => channelOf(l)!);
  if (chs.length && chs.every((c) => c >= C.L_FALCON && c <= C.CHARGE_PORT)) return 'move';
  if (chs.length && chs.every((c) => c >= C.CENTER_DISPLAY)) return 'colour';
  return chs.length && chs.every((c) => c < C.L_FALCON) ? 'light' : 'other';
}

/** Joins left and right effects that match exactly into the pair's row, where there's room. */
export function joinSides(rows: Rows): Rows {
  const out: Record<string, Layers> = { ...rows };
  for (const lane of SECTIONS.flatMap((s) => s.lanes)) {
    if (!lane.left || rows[lane.left]?.length !== 1 || rows[lane.right!]?.length !== 1 || (rows[lane.both!]?.length ?? 1) !== 1) continue;
    const L = [...rows[lane.left]![0]!], R = [...rows[lane.right!]![0]!], B = [...(rows[lane.both!]?.[0] ?? [])];
    const sig = (f: (typeof L)[number]) => [f.start, f.end, f.name, ...[f.settings, f.palette].map((s) => JSON.stringify([...settings(s)].sort()))].join('|');
    const right = new Map(R.map((f) => [sig(f), f]));
    const joined = L.filter((f) => right.has(sig(f)) && !B.some((b) => b.start < f.end && b.end > f.start));
    if (!joined.length) continue;
    const gone = new Set([...joined, ...joined.map((f) => right.get(sig(f))!)]);
    out[lane.left] = [L.filter((f) => !gone.has(f))]; out[lane.right!] = [R.filter((f) => !gone.has(f))];
    out[lane.both!] = [[...B, ...joined].sort((a, b) => a.start - b.start)];
  }
  return out;
}

/** Tesla's per-show limits: how many commands each moving part gets. Changes of command count, not frames. */
export function moveCounts(frames: Uint8Array, n: number): { label: string; used: number; limit: number }[] {
  const parts: [string, number][] = [['Liftgate', C.LIFTGATE], ['Left mirror', C.L_MIRROR], ['Right mirror', C.R_MIRROR], ['Front left window', C.L_FRONT_WINDOW], ['Front right window', C.R_FRONT_WINDOW],
    ['Rear left window', C.L_REAR_WINDOW], ['Rear right window', C.R_REAR_WINDOW], ['Charge port', C.CHARGE_PORT]];
  return parts.map(([label, ch]) => {
    let used = 0, last = 0;
    for (let f = 0; f < n; f++) {
      const cmd = Math.min(4, (frames[f * 200 + ch]! + 32) >> 6);
      if (cmd !== last && cmd > 0 && cmd < 4) used++;
      last = cmd;
    }
    return { label, used, limit: C.CLOSURE_LIMITS[ch]! };
  });
}
