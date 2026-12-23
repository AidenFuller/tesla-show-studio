# Tesla Show Studio

A timeline editor for Tesla light shows, with a 3D preview of the car. It opens and saves xLights
sequences (`.xsq`) and exports the `LightShow` folder the car plays from a USB drive.

    npm install
    npm run cars -- y_high     # the 2020-2024 Model Y (others: node tools/get-cars.mjs help)
    npm run dev                # http://127.0.0.1:5210

Shows live in `~/tesla-light-show`; set `SHOWS_DIR` to use another folder. Saving keeps the previous version
as `.xsq.bak`. The app only listens on this computer.

## What it edits

"On" effects, which are nearly all of a Tesla show. Other xLights effects (Curtain, Bars, Butterfly...) are
kept when you save and can be moved, copied or deleted, but not restyled. Colour Wash is previewed; the rest
aren't drawn, and **Export for USB leaves them out**: render those shows in xLights instead.

## Layout

- `src/show`: the show itself. `xsq.ts` reads and writes xLights files, `render.ts` turns them into light data,
  `fseq.ts` writes the car's file, `lanes.ts` lays out the timeline.
- `src/app/store.ts`: the open show, undo and every edit. `src/ui`: the interface.
- `src/viewer`, `src/engine`, `src/app/player.ts`, `src/app/models.ts`: from
  [Carreographer](https://github.com/MatthewHager/carreographer) by Matthew Hager (MIT, `LICENSE-carreographer`).
- `npm test` compares this app's light data with xLights' own renders, when they're in `tests/fixtures`.

The car models are Tesla's property. They're for previews on your own computer: `public/models` and `dist` are
ignored by git, and neither should be shared or hosted.
