// xLights sequences (.xsq): read into rows of effects, and written back. The original document is kept, so
// whatever this app doesn't edit (light bar strands, jukebox, settings...) survives a save untouched. The
// effect and palette tables are only ever added to, because the untouched parts refer to them by number.
import layout from './layout.json';

export interface Fx {
  id: number;
  name: string;            // "On", "Color Wash", "Curtain"... ('' on a timing track)
  start: number;           // ms
  end: number;
  settings: string;        // the effect's own settings, as xLights stores them
  palette: string;         // its colours and brightness, likewise
  label?: string;          // timing marks
  extra?: Record<string, string>;
}
/** Layers of a row, top one first; effects in a layer never overlap and are in time order. */
export type Layers = readonly (readonly Fx[])[];
/** An immutable snapshot of everything editable: undo keeps old ones. */
export interface Rows { readonly [element: string]: Layers }

export interface Sequence {
  doc: Document;
  timing: string[];        // timing track names
  models: string[];        // model and group rows, in the file's order (which decides who wins, see render.ts)
  rows: Rows;
  durationMs: number;
  media: string;           // the audio's path as the file has it
}

let nextId = 1;
export const newId = () => nextId++;
const KNOWN = new Set(['ref', 'name', 'startTime', 'endTime', 'palette', 'label', 'id', 'selected']);
const child = (e: Element | null | undefined, tag: string) => [...(e?.children ?? [])].find((c) => c.tagName === tag);
const kids = (e: Element | null | undefined, tag: string) => [...(e?.children ?? [])].filter((c) => c.tagName === tag);
const text = (e: Element | undefined) => e?.textContent ?? '';

export function parseXsq(source: string): Sequence {
  const doc = new DOMParser().parseFromString(source, 'text/xml');
  const root = doc.documentElement;
  if (root.tagName !== 'xsequence') throw new Error("This isn't an xLights sequence (.xsq) file.");
  const db = kids(child(root, 'EffectDB'), 'Effect').map(text);
  const palettes = kids(child(root, 'ColorPalettes'), 'ColorPalette').map(text);
  const head = child(root, 'head');
  const rows: Record<string, Layers> = {}, timing: string[] = [], models: string[] = [];
  const effects = new Map<string, Element>();
  for (const el of kids(child(root, 'ElementEffects'), 'Element')) effects.set(`${el.getAttribute('type')}:${el.getAttribute('name')}`, el);
  for (const el of kids(child(root, 'DisplayElements'), 'Element')) {
    const type = el.getAttribute('type')!, name = el.getAttribute('name')!, isTiming = type === 'timing';
    const key = isTiming ? timingKey(name) : name;
    if (rows[key]) continue;
    (isTiming ? timing : models).push(name);
    const layers = kids(effects.get(`${type}:${name}`), 'EffectLayer').map((layer) => kids(layer, 'Effect').map((e): Fx => {
      const extra: Record<string, string> = {};
      for (const a of e.attributes) if (!KNOWN.has(a.name)) extra[a.name] = a.value;
      return {
        id: newId(), name: e.getAttribute('name') ?? '', start: Number(e.getAttribute('startTime')), end: Number(e.getAttribute('endTime')),
        settings: isTiming ? '' : db[Number(e.getAttribute('ref') ?? 0)] ?? '', palette: isTiming ? '' : palettes[Number(e.getAttribute('palette') ?? 0)] ?? '',
        ...(e.hasAttribute('label') ? { label: e.getAttribute('label')! } : {}), ...(Object.keys(extra).length ? { extra } : {}),
      };
    }).sort((a, b) => a.start - b.start));
    rows[key] = layers.length ? layers : [[]];
  }
  return { doc, timing, models, rows, durationMs: Math.round(Number(text(child(head, 'sequenceDuration'))) * 1000), media: text(child(head, 'mediaFile')) };
}
export const timingKey = (name: string) => `timing:${name}`;

export function writeXsq(seq: Sequence, rows: Rows): string {
  const doc = seq.doc.cloneNode(true) as Document, root = doc.documentElement;
  const section = (tag: string) => child(root, tag) ?? root.appendChild(doc.createElement(tag));
  const table = (tag: string, item: string) => {
    const el = section(tag), index = new Map<string, number>(), have = kids(el, item);
    have.forEach((e, i) => { if (!index.has(text(e))) index.set(text(e), i); });
    let n = have.length;
    return (value: string) => {
      let i = index.get(value);
      if (i === undefined) {
        const e = doc.createElement(item); e.textContent = value; el.appendChild(e);
        index.set(value, (i = n++));
      }
      return i;
    };
  };
  const paletteOf = table('ColorPalettes', 'ColorPalette'), settingsOf = table('EffectDB', 'Effect');
  const display = section('DisplayElements'), all = section('ElementEffects');
  const find = (parent: Element, type: string, name: string) => kids(parent, 'Element').find((e) => e.getAttribute('type') === type && e.getAttribute('name') === name);
  for (const [key, layers] of Object.entries(rows)) {
    const isTiming = key.startsWith('timing:'), type = isTiming ? 'timing' : 'model', name = isTiming ? key.slice(7) : key;
    if (!find(display, type, name)) {
      const e = doc.createElement('Element');
      const attrs = { collapsed: '0', type, name, visible: '1', ...(isTiming ? { views: 'Master View,Group View,Old View', active: '1' } : {}) };
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      if (isTiming) display.insertBefore(e, display.firstChild); else display.appendChild(e);
    }
    let el = find(all, type, name);
    if (el && seq.rows[key] === layers) continue;          // not edited: leave its XML alone
    if (!el) { el = doc.createElement('Element'); el.setAttribute('type', type); el.setAttribute('name', name); all.appendChild(el); }
    const old = kids(el, 'EffectLayer'), anchor = [...el.children].find((c) => c.tagName !== 'EffectLayer') ?? null;
    for (const [i, layer] of layers.entries()) {
      const l = doc.createElement('EffectLayer');
      for (const a of old[i]?.attributes ?? []) l.setAttribute(a.name, a.value);
      for (const [n, fx] of layer.entries()) {
        const e = doc.createElement('Effect');
        if (isTiming) e.setAttribute('label', fx.label ?? '');
        else { e.setAttribute('ref', String(settingsOf(fx.settings))); e.setAttribute('name', fx.name); if (n) e.setAttribute('id', String(n)); }
        for (const [k, v] of Object.entries(fx.extra ?? {})) e.setAttribute(k, v);
        e.setAttribute('startTime', String(fx.start)); e.setAttribute('endTime', String(fx.end));
        if (!isTiming) e.setAttribute('palette', String(paletteOf(fx.palette)));
        l.appendChild(e);
      }
      el.insertBefore(l, anchor);
    }
    for (const o of old) o.remove();
  }
  const out = new XMLSerializer().serializeToString(doc);
  return out.startsWith('<?xml') ? out : `<?xml version="1.0" encoding="UTF-8"?>\n${out}`;
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
/** An empty show for a song, with every row Tesla's xLights project has. */
export function blankXsq(media: string, durationMs: number): string {
  const names = [...layout.view, ...Object.keys(layout.models).filter((m) => !layout.view.includes(m))];
  return `<?xml version="1.0" encoding="UTF-8"?>
<xsequence BaseChannel="0" ChanCtrlBasic="0" ChanCtrlColor="0" FixedPointTiming="1" ModelBlending="true">
<head><version>2024.15</version><author></author><author-email></author-email><author-website></author-website><song></song><artist></artist><album></album><MusicURL></MusicURL><comment></comment><sequenceTiming>20 ms</sequenceTiming><sequenceType>Media</sequenceType><mediaFile>${esc(media)}</mediaFile><sequenceDuration>${(Math.floor(durationMs / 20) * 20 / 1000).toFixed(3)}</sequenceDuration><imageDir></imageDir></head>
<nextid>1</nextid><Jukebox/><ColorPalettes></ColorPalettes><EffectDB><Effect></Effect></EffectDB>
<DisplayElements>${names.map((n) => `<Element collapsed="0" type="model" name="${esc(n)}" visible="1"/>`).join('\n')}</DisplayElements>
<ElementEffects>${names.map((n) => `<Element type="model" name="${esc(n)}"><EffectLayer/></Element>`).join('\n')}</ElementEffects>
</xsequence>
`;
}
