// Which cars the preview shows: 1 to 5 of them, crowd's left to right, each with its paint (after Carreographer's
// lineup editor).
import { useEffect, useState } from 'react';
import { DEFAULT_PAINT } from '@/app/lineup';
import { loadPaints, paintLabel } from '@/app/models';
import { store } from '@/app/store';
import { MAX_CARS, PLACES, VEHICLES } from '@/engine/vehicles';
import { paintColor, type Paint } from '@/viewer/paints';

const swatch = (p: Paint) => `#${paintColor(p).getHexString()}`;
const spaced = (place: string) => place.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);

export function LineupEditor({ lineup }: { lineup: { cars: string; paints: string[] } }) {
  const [table, setTable] = useState<Paint[]>([]), [picking, setPicking] = useState<number | null>(null);
  useEffect(() => void loadPaints().then(setTable), []);
  const cars = [...lineup.cars].map((l, i): [string, string] => [l, lineup.paints[i] ?? DEFAULT_PAINT]);
  const change = (next: [string, string][]) => store.setLineup({ cars: next.map(([l]) => l).join(''), paints: next.map(([, p]) => p) });
  const set = (i: number, car: [string, string]) => change(cars.map((c, k) => (k === i ? car : c)));
  return (
    <aside className="cars" aria-label="Cars">
      <h2>Cars</h2>
      <ol>{cars.map(([l, paint], i) => {
        const name = `Car ${i + 1}`, own = l === 'C' || !table.length, open = picking === i && !own;
        const now = table.find((p) => p.name === paint) ?? table.find((p) => p.name === DEFAULT_PAINT);
        return <li key={i}>
          <div className="car"><select aria-label={`${name}, ${spaced(PLACES[cars.length]![i]!)}`} value={l} onChange={(e) => set(i, [e.target.value, paint])}>{Object.values(VEHICLES).map((v) => <option key={v.letter} value={v.letter}>{v.label}</option>)}</select>
            <button aria-label={`Remove ${name.toLowerCase()}`} title="Remove" disabled={cars.length === 1} onClick={() => { setPicking(null); change(cars.filter((_, k) => k !== i)); }}>×</button></div>
          <div className="place"><span>{spaced(PLACES[cars.length]![i]!)}</span>
            {own ? <span className="paint"><i style={{ background: '#a5a7aa' }} />{l === 'C' ? 'Stainless' : 'Its own paint'}</span>
              : <button className="paint" aria-expanded={open} aria-label={`${name} paint: ${now ? paintLabel(now.name) : 'none'}`} onClick={() => setPicking(open ? null : i)}><i style={{ background: now && swatch(now) }} />{now ? paintLabel(now.name) : 'Paint'}</button>}</div>
          {open && <div className="swatches" role="radiogroup" aria-label={`${name} paint`}>{table.map((p) => <input key={p.name} type="radio" name="paint" title={paintLabel(p.name)} aria-label={paintLabel(p.name)} style={{ background: swatch(p) }} checked={p === now} onChange={() => set(i, [l, p.name])} />)}</div>}
        </li>;
      })}</ol>
      {cars.length < MAX_CARS && <button className="wide" onClick={() => change([...cars, cars.at(-1)!])}>Add a car</button>}
      <p className="note">{cars.length > 1 ? "From the crowd's left to right. Every car plays this same show." : 'Add cars to see the show on up to five.'}</p>
    </aside>
  );
}
