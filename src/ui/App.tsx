import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DEFAULT_PAINT } from '@/app/lineup';
import { loadModel, loadPaints } from '@/app/models';
import { store } from '@/app/store';
import { lineupCars } from '@/engine/vehicles';
import { colourHex, isEditable, levelOf, levels, LIGHT, MOVE, nearest, paletteFor, settingsFor, type Command } from '@/show/effects';
import { kindOf, moveCounts } from '@/show/lanes';
import type { Paint } from '@/viewer/paints';
import { CarRig } from '@/viewer/rig';
import { CAMERA_PRESETS, Viewer, type CameraPreset } from '@/viewer/viewer';
import { LineupEditor } from './Lineup';
import { Timeline } from './timeline';

const useStore = () => useSyncExternalStore(store.subscribe, store.get);
const run = (p: Promise<unknown>) => { p.catch((e: unknown) => store.say(e instanceof Error ? e.message : String(e), true)); };
/** One car, close up (the viewer's own presets frame a line of five). */
const VIEWS: CameraPreset[] = [
  { name: '3/4', position: [5.6, 1.9, 4.6], target: [0.2, 0.72, 0] }, { name: 'Front', position: [7.4, 1.3, 0], target: [0, 0.75, 0] },
  { name: 'Rear', position: [-7.2, 1.9, 0], target: [0, 0.85, 0] }, { name: 'Rear 3/4', position: [-5.6, 2.1, 4.4], target: [-0.2, 0.8, 0] }, { name: 'Side', position: [0.4, 1.3, 7.4], target: [0, 0.75, 0] },
];
const time = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export function App() {
  const s = useStore();
  const [dialog, setDialog] = useState<'open' | 'new' | 'beats' | 'keys' | null>('open');
  const [split, setSplit] = useState(() => Number(localStorage.getItem('split')) || 0.5);
  const [hint, setHint] = useState(''), [showCars, setShowCars] = useState(() => localStorage.getItem('showCars') !== 'no');
  const line = useRef<Timeline | null>(null);
  useEffect(() => { document.title = s.seq ? `${s.dirty ? '• ' : ''}${showName(s.path)} – Show Studio` : 'Show Studio'; }, [s.seq, s.dirty, s.path]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (store.state.dirty) e.preventDefault(); };
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (dialog || el.closest('input:not([type=range]):not([type=color]):not([type=radio]),select,textarea')) return;
      if (el.closest('[type=radio]') && e.key.startsWith('Arrow')) return;
      const k = e.key.toLowerCase(), cmd = e.ctrlKey || e.metaKey, p = store.player;
      const done = () => e.preventDefault();
      if (cmd && k === 's') { done(); run(store.save()); } else if (cmd && k === 'z') { done(); if (e.shiftKey) store.redo(); else store.undo(); } else if (cmd && k === 'y') { done(); store.redo(); }
      else if (cmd && k === 'c') { done(); store.copy(); } else if (cmd && k === 'x') { done(); store.copy(); store.remove(); } else if (cmd && k === 'v') { done(); store.paste(store.snapped(p.now() * 1000)); }
      else if (cmd || e.altKey) return;
      else if (k === ' ') { done(); (document.activeElement as HTMLElement | null)?.blur(); p.toggle(); } else if (k === 'delete' || k === 'backspace') { done(); store.remove(); } else if (k === 'escape') store.select([]);
      else if (k === 'home') { done(); p.seek(0); } else if (k === 'arrowleft' || k === 'arrowright') {
        done(); const by = (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 100 : 20);
        if (store.state.selected.size) store.commit(store.shifted(by, 'move')); else { p.pause(); p.seek(p.now() + by / 1000); }
      } else if (k === '=' || k === '+') line.current?.zoom(1.4); else if (k === '-') line.current?.zoom(1 / 1.4);
      else brushKey(k.toUpperCase());
    };
    window.addEventListener('keydown', key); window.addEventListener('beforeunload', leave);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('beforeunload', leave); };
  }, [dialog]);
  const resize = (e: React.PointerEvent) => {
    const move = (m: PointerEvent) => { const v = Math.max(0.2, Math.min(0.75, (m.clientY - 48) / (innerHeight - 48))); setSplit(v); localStorage.setItem('split', String(v)); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); e.preventDefault();
  };
  const leaveOk = () => !store.state.dirty || confirm('You have unsaved changes. Leave them behind?');
  return (
    <div className="app">
      <header>
        <button onClick={() => setDialog('open')}>Open</button><button onClick={() => setDialog('new')}>New</button>
        <strong className="title">{s.seq ? showName(s.path) : 'Show Studio'}{s.dirty && <i title="Unsaved changes"> edited</i>}</strong>
        <span className="grow" />
        <button disabled={!s.canUndo} onClick={() => store.undo()}>Undo</button><button disabled={!s.canRedo} onClick={() => store.redo()}>Redo</button>
        <button aria-pressed={showCars} title="Choose the cars in the preview" onClick={() => { setShowCars(!showCars); localStorage.setItem('showCars', showCars ? 'no' : 'yes'); }}>Cars</button>
        <button onClick={() => setDialog('keys')}>Shortcuts</button>
        <button disabled={!s.seq || !s.dirty} onClick={() => run(store.save())}>Save</button>
        <button className="main" disabled={!s.seq} onClick={() => run(store.exportUsb())}>Export for USB</button>
      </header>
      <div className="upper" style={{ flexBasis: `${split * 100}%` }}>{showCars && <LineupEditor lineup={s.lineup} />}<Stage /><Inspector /></div>
      <div className="split" onPointerDown={resize} role="separator" aria-label="Resize the preview" />
      <Transport line={line} onBeats={() => setDialog('beats')} />
      <Lines line={line} onHint={setHint} />
      <footer>{hint || (s.selected.size ? `${s.selected.size} selected` : s.seq ? 'Drag in a lane to add an effect. Shift-drag to select several.' : '')}</footer>
      {s.message && <div className={`toast${s.message.bad ? ' bad' : ''}`} role="status">{s.message.text}<button aria-label="Dismiss" onClick={() => store.set({ message: null })}>Close</button></div>}
      {dialog === 'open' && <OpenDialog close={() => setDialog(null)} ok={leaveOk} create={() => setDialog('new')} />}
      {dialog === 'new' && <NewDialog close={() => setDialog(null)} ok={leaveOk} />}
      {dialog === 'beats' && <BeatsDialog close={() => setDialog(null)} />}
      {dialog === 'keys' && <KeysDialog close={() => setDialog(null)} />}
    </div>
  );
}
const showName = (p: string) => p.split('/').pop()!.replace(/\.xsq$/i, '');

/** A Tesla key: restyles the selection, or picks what drawing makes. */
function brushKey(k: string) {
  const l = LIGHT.findIndex((c) => c.key === k), m = MOVE.findIndex((c) => c.key === k), kinds = new Set(store.chosen().map((c) => kindOf(c.key)));
  if (l < 0 && m < 0) return;
  if (kinds.size) { if (l >= 0 && kinds.has('light')) apply('light', LIGHT[l]!.level); if (m >= 0 && kinds.has('move')) apply('move', MOVE[m]!.level); }
  store.set({ brush: { ...store.state.brush, ...(l >= 0 ? { light: l } : {}), ...(m >= 0 ? { move: m } : {}) } });
}
const apply = (kind: string, level: number) => store.change((fx, k) => (k === kind && isEditable(fx) ? { ...fx, settings: settingsFor(level), palette: paletteFor(colourHex(fx)) } : fx));

function Stage() {
  const s = useStore(), box = useRef<HTMLDivElement>(null), rigs = useRef<CarRig[]>([]), viewer = useRef<Viewer | null>(null);
  const { cars, paints } = s.lineup, views = cars.length > 1 ? CAMERA_PRESETS : VIEWS;
  const [table, setTable] = useState<Paint[]>([]), [status, setStatus] = useState(''), [cam, setCam] = useState('3/4'), [no3d, setNo3d] = useState(false);
  const paintAll = () => rigs.current.forEach((r, i) => r.setPaint(cars[i] === 'C' ? null : table.find((p) => p.name === paints[i]) ?? table.find((p) => p.name === DEFAULT_PAINT) ?? null));
  const painter = useRef(paintAll); painter.current = paintAll;
  useEffect(() => {
    void loadPaints().then(setTable);
    try { viewer.current = new Viewer(box.current!); } catch { setNo3d(true); return; }
    const v = viewer.current;
    v.onTick = () => { const t = store.player.now(), f = Math.min(store.state.n - 1, Math.floor(t * 50)); for (const r of rigs.current) r.setFrame(f, t); };
    const off = store.player.subscribe(() => { if (store.player.playing) v.armPerfCheck(); });
    return () => { off(); v.dispose(); viewer.current = null; rigs.current = []; };
  }, []);
  useEffect(() => {
    let live = true;
    const line = lineupCars(cars), kinds = [...new Map(line.map(([, v]) => [v.body, v])).values()];
    // a car that's new here is downloaded first, which can take a while
    const slow = setTimeout(() => setStatus(`Getting the ${kinds.map((v) => v.label).join(', ')}…`), 400);
    void Promise.all(kinds.map((v) => loadModel(v.body))).then((gltfs) => {
      if (!live) return;
      clearTimeout(slow);
      const v = viewer.current, missing = kinds.filter((_, i) => !gltfs[i]);
      if (!v) return;
      if (missing.length) return setStatus(`Couldn't get the ${missing.map((m) => m.label).join(', ')}. Check your connection and pick it again, or run: npm run cars -- ${missing.map((m) => m.body).join(' ')}`);
      const resized = v.carCount !== cars.length, first = !v.hasCars, byId = new Map(kinds.map((k, i) => [k.body, gltfs[i]!]));
      rigs.current = line.map(([name, k]) => new CarRig(name, { id: k.body, gltf: byId.get(k.body)! }));
      v.setCars(rigs.current); setStatus('');
      if (resized) { const to = views.find((c) => c.name === cam) ?? views[0]!; setCam(to.name); v.flyTo(to, first); }
      for (const r of rigs.current) r.setShow(store.state.n ? store.state.frames : undefined, store.state.n);
      painter.current();
    });
    return () => { live = false; clearTimeout(slow); };
  }, [cars]);
  useEffect(() => { for (const r of rigs.current) r.setShow(s.n ? s.frames : undefined, s.n); }, [s.frames, s.n]);
  useEffect(() => { if (rigs.current.length === cars.length) painter.current(); }, [cars, paints, table]);
  const problem = no3d ? "This browser can't show 3D. Turn on WebGL or try another browser." : status;
  return (
    <section className="stage" aria-label="Preview">
      <div ref={box} className="canvas" />
      {problem && <p className="problem" role="status"><span>{problem}</span></p>}
      <div className="views">{views.map((c) => <button key={c.name} aria-pressed={cam === c.name} onClick={() => { setCam(c.name); viewer.current?.flyTo(c); }}>{c.name}</button>)}</div>
    </section>
  );
}

function Commands({ list, active, pick }: { list: Command[]; active: number; pick: (i: number) => void }) {
  return <div className="cmds">{list.map((c, i) => <button key={c.label} aria-pressed={active === i} onClick={() => pick(i)}><span>{c.label}</span><kbd>{c.key}</kbd></button>)}</div>;
}
function Inspector() {
  const s = useStore();
  if (!s.seq) return <aside />;
  const chosen = store.chosen(), kinds = [...new Set(chosen.map((c) => kindOf(c.key)))], only = kinds.length === 1 ? kinds[0] : undefined, first = chosen[0]?.fx, fixed = chosen.filter((c) => !isEditable(c.fx)).length;
  const same = (list: Command[]) => { const l = new Set(chosen.filter((c) => isEditable(c.fx)).map((c) => list.indexOf(nearest(list, levelOf(c.fx))))); return l.size === 1 ? [...l][0]! : -1; };
  const b = s.brush, setBrush = (p: Partial<typeof b>) => store.set({ brush: { ...b, ...p } });
  const colour = only === 'colour' && first && isEditable(first) ? { colour: colourHex(first), from: levels(first)[0], to: levels(first)[1] } : b;
  const setColour = (p: Partial<typeof b>) => { const n = { ...colour, ...p }; if (only === 'colour') store.change((fx) => (isEditable(fx) ? { ...fx, settings: settingsFor(n.from, n.to), palette: paletteFor(n.colour) } : fx)); setBrush(n); };
  const counts = moveCounts(s.frames, s.n);
  return (
    <aside aria-label="Effect settings">
      <h2>{chosen.length ? `${chosen.length} selected` : 'Drawing'}</h2>
      {chosen.length === 1 && <div className="times">
        <TimeField label="Start" ms={first!.start} set={(v) => store.commit(store.shifted(v - first!.start, 'start'))} /><TimeField label="End" ms={first!.end} set={(v) => store.commit(store.shifted(v - first!.end, 'end'))} />
      </div>}
      {fixed > 0 && <p className="note">{fixed === chosen.length ? 'Made with an xLights effect this app keeps but can\'t restyle.' : `${fixed} of these can't be restyled here.`}</p>}
      {(!only || only === 'light') && <><h3>Lights</h3><Commands list={LIGHT} active={only ? same(LIGHT) : b.light} pick={(i) => { if (only) apply('light', LIGHT[i]!.level); setBrush({ light: i }); }} /></>}
      {(!only || only === 'move') && <><h3>Moving parts</h3><Commands list={MOVE} active={only ? same(MOVE) : b.move} pick={(i) => { if (only) apply('move', MOVE[i]!.level); setBrush({ move: i }); }} /></>}
      {(!only || only === 'colour') && <><h3>Interior</h3><div className="colour">
        <input type="color" aria-label="Colour" value={colour.colour.toLowerCase()} onChange={(e) => setColour({ colour: e.target.value.toUpperCase() })} />
        <TimeField label="From %" ms={colour.from * 1000} whole set={(v) => setColour({ from: clampPct(v) })} /><TimeField label="To %" ms={colour.to * 1000} whole set={(v) => setColour({ to: clampPct(v) })} />
      </div></>}
      {chosen.length > 0 ? <div className="row"><button onClick={() => store.copy()}>Copy</button><button onClick={() => store.remove()}>Delete</button></div>
        : <><h3>Movement limits</h3><ul className="limits">{counts.map((c) => <li key={c.label} className={c.used > c.limit ? 'over' : ''}><span>{c.label}</span><b>{c.used} of {c.limit}</b></li>)}</ul>
          <button className="wide" title="Moves effects that are identical on both sides into the shared lane" onClick={() => store.join()}>Join matching left and right</button></>}
    </aside>
  );
}
const clampPct = (v: number) => Math.max(0, Math.min(100, Math.round(v / 1000)));
function TimeField({ label, ms, set, whole }: { label: string; ms: number; set: (ms: number) => void; whole?: boolean }) {
  const shown = (ms / 1000).toFixed(whole ? 0 : 2), [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const done = () => { const v = Number(text); if (text.trim() && Number.isFinite(v) && text !== shown) set(v * 1000); setText(shown); };
  return <label>{label}<input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
}

function Transport({ line, onBeats }: { line: React.RefObject<Timeline | null>; onBeats: () => void }) {
  const s = useStore(), clock = useRef<HTMLOutputElement>(null), [playing, setPlaying] = useState(false);
  useEffect(() => store.player.subscribe(() => setPlaying(store.player.playing)), []);
  useEffect(() => { let id = 0; const t = () => { id = requestAnimationFrame(t); if (clock.current) clock.current.textContent = `${time(store.player.now())} / ${time(store.player.duration)}`; }; t(); return () => cancelAnimationFrame(id); }, []);
  return (
    <div className="transport">
      <button className="play" disabled={!s.seq} onClick={() => store.player.toggle()}>{playing ? 'Pause' : 'Play'}</button><output ref={clock} />
      <span className="grow" />
      <label>Beats <select value={s.track} onChange={(e) => store.set({ track: e.target.value })}>{!store.tracks().length && <option value="">None</option>}{store.tracks().map((t) => <option key={t}>{t}</option>)}</select></label>
      <button disabled={!s.seq} onClick={onBeats}>Add beats</button>
      <label>Snap <select value={s.snap} onChange={(e) => store.set({ snap: Number(e.target.value) })}><option value={0}>Off</option><option value={1}>Beat</option><option value={2}>½ beat</option><option value={3}>⅓ beat</option><option value={4}>¼ beat</option></select></label>
      <button aria-label="Zoom out" onClick={() => line.current?.zoom(1 / 1.4)}>−</button><button aria-label="Zoom in" onClick={() => line.current?.zoom(1.4)}>+</button><button onClick={() => line.current?.fit()}>Fit</button>
    </div>
  );
}
function Lines({ line, onHint }: { line: React.RefObject<Timeline | null>; onHint: (t: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), bar = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = new Timeline(ref.current!, bar.current!); t.onHint = onHint; line.current = t; return () => t.dispose(); }, []);
  return <><canvas ref={ref} id="timeline" className="lines" tabIndex={0} aria-label="Timeline" /><div ref={bar} className="hbar" role="scrollbar" aria-label="Scroll through the song" aria-controls="timeline" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}><i /><b /></div></>;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={close} onPointerDown={(e) => { if (e.target === ref.current) ref.current.close(); }}><div className="body"><div className="dh"><h2>{title}</h2><button onClick={() => ref.current?.close()}>Close</button></div>{children}</div></dialog>;
}
function OpenDialog({ close, ok, create }: { close: () => void; ok: () => boolean; create: () => void }) {
  const [data, setData] = useState<{ root: string; shows: { path: string; modified: number }[] } | null>(null);
  useEffect(() => { run(fetch('/api/shows').then(async (r) => setData(await r.json()))); }, []);
  return <Dialog title="Open a show" close={close}>
    {data && (data.shows.length ? <ul className="files">{data.shows.map((f) => <li key={f.path}><button onClick={() => { if (ok()) { run(store.open(f.path)); close(); } }}><b>{showName(f.path)}</b><span>{f.path}</span><time>{new Date(f.modified).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></button></li>)}</ul>
      : <p>No xLights shows here yet. <button onClick={create}>Start a new one</button></p>)}
    {data && <p className="note">Shows .xsq files in {data.root}. Copy a show and its song there to open it.</p>}
  </Dialog>;
}
function NewDialog({ close, ok }: { close: () => void; ok: () => boolean }) {
  const [name, setName] = useState(''), [song, setSong] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <Dialog title="New show" close={close}><form onSubmit={(e) => { e.preventDefault(); if (!song || !ok()) return; setBusy(true); setError(''); store.create(name, song).then(close, (x: Error) => { setError(x.message); setBusy(false); }); }}>
    <label>Song<input type="file" required accept=".wav,.mp3" onChange={(e) => { const f = e.target.files?.[0] ?? null; setSong(f); if (f && !name) setName(f.name.replace(/\.\w+$/, '')); }} /></label>
    <label>Name<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
    {error && <p className="error">{error}</p>}<button className="main" disabled={!song || !name.trim() || busy}>{busy ? 'Creating' : 'Create show'}</button></form></Dialog>;
}
function BeatsDialog({ close }: { close: () => void }) {
  const [bpm, setBpm] = useState('120'), [first, setFirst] = useState(() => store.player.now().toFixed(2)), taps = useRef<number[]>([]);
  const tap = () => { const n = performance.now(), t = taps.current; if (t.length && n - t.at(-1)! > 2500) t.length = 0; t.push(n); if (t.length > 3) setBpm(((60000 * (t.length - 1)) / (n - t[0]!)).toFixed(1)); };
  const v = Number(bpm), f = Number(first);
  return <Dialog title="Add beats" close={close}><form onSubmit={(e) => { e.preventDefault(); store.addBeats(v, f * 1000); close(); }}>
    <p className="note">Beat markers are what effects snap to. Set the first beat to the playhead by moving it there before opening this.</p>
    <div className="two"><label>Beats per minute<input inputMode="decimal" value={bpm} onChange={(e) => setBpm(e.target.value)} /></label><button type="button" onClick={tap}>Tap the beat</button></div>
    <label>First beat, seconds<input inputMode="decimal" value={first} onChange={(e) => setFirst(e.target.value)} /></label>
    <button className="main" disabled={!(v >= 30 && v <= 300 && f >= 0)}>Add beats</button></form></Dialog>;
}
function KeysDialog({ close }: { close: () => void }) {
  const rows = [['Space', 'Play or pause'], ['Drag in a lane', 'Add an effect'], ['Drag an effect or its edge', 'Move or resize it'], ['Shift-drag', 'Select several'], ['Shift-click', 'Add to the selection'], ['Left and Right', 'Nudge by 20 ms, or 100 ms with Shift'], ['Ctrl+C, Ctrl+X, Ctrl+V', 'Copy, cut, paste at the playhead'], ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'], ['Ctrl+S', 'Save'], ['Delete', 'Remove the selection'], ['Scroll, Shift+scroll', 'Move through lanes, move through time'], ['Drag the bar under the timeline', 'Move through time without moving the playhead'], ['Drag along the time ruler', 'Scrub; hold at either end to keep going'], ['Ctrl+scroll', 'Zoom']];
  return <Dialog title="Shortcuts" close={close}><table><tbody>{rows.map(([k, d]) => <tr key={k}><th>{k}</th><td>{d}</td></tr>)}<tr><th>Tesla's xLights keys</th><td>{LIGHT.map((c) => `${c.key} ${c.label.toLowerCase()}`).join(', ')}. For moving parts: {MOVE.map((c) => `${c.key} ${c.label.toLowerCase()}`).join(', ')}.</td></tr></tbody></table></Dialog>;
}
