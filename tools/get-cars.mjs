// npm run cars -- y_high [cybertruck ...]   Downloads car models for the preview ahead of time. The app also
// fetches a car the first time you pick it.
import { CAR_FILES, getCarFile } from './cars.ts';
const want = process.argv.slice(2).length ? process.argv.slice(2) : ['y_high'];
const bad = want.filter((w) => !CAR_FILES[w]); if (bad.length) { console.error(`Unknown: ${bad}. Choose from ${Object.keys(CAR_FILES).join(', ')}`); process.exit(1); }
for (const f of ['paints.json', ...want.map((w) => CAR_FILES[w])]) console.log(await getCarFile(f) ? 'got' : 'have', f);
