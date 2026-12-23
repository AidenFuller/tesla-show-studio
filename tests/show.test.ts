// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blankXsq, parseXsq, writeXsq } from '@/show/xsq';
import { readLineup } from '@/app/lineup';
import { lightsOf, render } from '@/show/render';
import { canRender } from '@/show/effects';
import { readFseq, writeFseq } from '@/show/fseq';

const dir = 'tests/fixtures/';
const LIT = [...Array(46).keys()], RGB = [...Array(18).keys()].map((i) => 175 + i);
// Fixtures are Tesla's example shows and xLights' own renders of them (not in git).
describe.each(['ex1', 'ex2', 'ex6', 'ex7', 'wii-sports'].filter((n) => existsSync(dir + n + '.fseq')))('%s', (name) => {
  const seq = parseXsq(readFileSync(`${dir}${name}.xsq`, 'utf8')), ref = readFseq(readFileSync(`${dir}${name}.fseq`));
  const mine = render(seq.models, seq.rows, seq.durationMs);
  // the few interior effects this app shows but can't draw (Butterfly)
  const undrawn = seq.models.filter((m) => lightsOf(m).some((l) => / (RGB|Display)$/.test(l))).flatMap((m) => seq.rows[m]!.flat()).filter((fx) => !canRender(fx));
  const diff = (chs: number[], off = 5, f = mine.frames) => {
    let bad = 0, total = 0; const where: Record<number, number> = {}; const eg: string[] = [];
    for (let i = 0; i < Math.min(ref.n, mine.n); i++) for (const c of chs) {
      if (c >= 175 && undrawn.some((u) => u.start <= i * 20 && u.end > i * 20)) continue;
      const a = ref.frames[i * 200 + c]!, b = f[i * 200 + c]!;
      if (a || b) total++;
      if (Math.abs(a - b) > off) { bad++; where[c + 1] = (where[c + 1] ?? 0) + 1; if (eg.length < 6) eg.push(`f${i} ch${c + 1} xLights ${a} mine ${b}`); }
    }
    return { bad, total, where, eg };
  };
  it('has the same length', () => expect(Math.abs(ref.n - mine.n)).toBeLessThanOrEqual(1));
  it('lights and closures match xLights', () => { const d = diff(LIT); if (d.bad) console.log(name, 'lights', d); expect(d.bad).toBe(0); });
  it('interior colours match xLights', () => { const d = diff(RGB, 16); /* xLights steps its brightness curves coarsely */ if (d.bad) console.log(name, 'rgb', d); expect(d.bad / Math.max(1, d.total)).toBeLessThan(0.01); });
  it('survives a save unchanged', () => {
    const again = parseXsq(writeXsq(seq, seq.rows));
    expect(render(again.models, again.rows, again.durationMs).frames).toEqual(mine.frames);
    // and when every row is rewritten
    const copy = Object.fromEntries(Object.entries(seq.rows).map(([k, v]) => [k, v.map((l) => [...l])]));
    const full = writeXsq(seq, copy), third = parseXsq(full);
    expect(render(third.models, third.rows, third.durationMs).frames).toEqual(mine.frames);
    const strands = (s: string) => (s.match(/<(Strand|Node|SubModelEffectLayer)\b/g) ?? []).length;
    expect(strands(full)).toBe(strands(readFileSync(`${dir}${name}.xsq`, 'utf8')));
  });
  it('writes a readable fseq', () => expect(readFseq(writeFseq(mine.frames, mine.n, 'a.wav')).frames).toEqual(mine.frames));
});
it('makes a blank show', () => { const s = parseXsq(blankXsq('/a & b.wav', 10_010)); expect(s.durationMs).toBe(10_000); expect(s.media).toBe('/a & b.wav'); expect(s.models.length).toBeGreaterThan(100); });
describe('the saved lineup', () => {
  it('comes back as it was', () => { const l = { cars: 'YCy', paints: ['DeepBlue', 'PearlWhite', 'Red'] }; expect(readLineup(JSON.stringify(l))).toEqual(l); });
  it('fills in missing paints', () => expect(readLineup('{"cars":"XS","paints":["Red",4]}')).toEqual({ cars: 'XS', paints: ['Red', 'PearlWhite'] }));
  it('falls back to one Model Y, in the paint it had', () => {
    for (const bad of [null, '', 'null', '{"cars":"YYYYYY"}', '{"cars":"Q"}']) expect(readLineup(bad)).toEqual({ cars: 'y', paints: ['PearlWhite'] });
    expect(readLineup(null, 'DeepBlue').paints).toEqual(['DeepBlue']);
  });
});
