# Map Tools 2.0: shared contracts

Version 2.0 turns Map Tools into a full post-round review tool: map styles with Google terrain, a Street View coverage layer, pin peeks, a Street View panel, your history near the answer, the ruler and Plonkit. Three tracks build it in parallel. This file is the contract between them. Change it only with the integrator (main session).

## Rules for every track
- **Never during a round.** `MeridianMapLayersCore.layersAllowed()` is the only gate. Every visible thing and every listener checks it. Duels: final summary only.
- **No `@require`, no `@connect`, no outside libraries, no API keys.** Use only the Google Maps JS API the page has already loaded (`window.google.maps`): `Map`, `StreetViewPanorama`, `StreetViewService`, `StreetViewCoverageLayer`, `OverlayView`, `ImageMapType`, `geometry` if present (else our own `distance()`).
- **No React internals or `__reactFiber`.** Game data comes from intercepted responses (`src/results.js`). The map comes from `src/camera-probe.js`.
- **No new same-origin game API requests**, except one `/api/v3/profiles` read on a duel summary to know your own player id (Track A).
- **Escape all page text** (`esc()` pattern from map-layers.js). No `innerHTML` with unescaped data.
- **Keyboard shortcuts** work only while the Street View panel is open and focus is not in an input. One listener, removed on close.
- **Naming:** class, id and data attributes start with `meridian-`. Code is plain browser JS (functions/IIFEs as the current files), no modules, no build step beyond `scripts/build.js` concatenation.
- **Pure logic in `*-core` style functions** that load in Node, with tests under `tests/`. Use `node --test`, no dependencies.
- **Our own code.** Better Breakdown (MIT) is used for ideas only; copy no code from it.
- **Licence:** MIT. Terrain from Mapzen/Tilezen Terrarium on AWS.
- **Generated file:** `userscript/meridian-map-tools.user.js` is generated. Run `npm run build` before committing so the "matches source" test passes. The integrator resolves conflicts in it by rebuilding.
- **Bundle size:** the 64 KiB limit in `tests/userscript.test.js` is raised to 160 KiB, and in 2.1 to 200 KiB (the worker embeds the terrain code a second time).

## File ownership
| Track | Owns |
| --- | --- |
| A data | `src/round-data.js` (new, pure), `src/results.js`, `src/history-near.js` (new), `tests/round-data.test.js`, `tests/history-near.test.js` |
| B map style | `src/map-style.js` (new), `src/terrain.js`, `src/overlays.js`, `packages/terrain/index.js`, `tests/terrain-layer.test.js`, `tests/map-style.test.js` |
| C UI | `src/map-layers.js`, `src/sv.js` (new), `src/streetview-panel.js` (new), `src/pin-peek.js` (new), `src/round-focus.js` (new), `src/ruler.js`, `scripts/check-map.js`, `tests/userscript.test.js`, `tests/ui.test.js`, README/INSTALL, `docs/*.png` |
| Integrator | `scripts/build.js`, `package.json`, this file, `src/map-layers-core.js` (ask for changes in your report), CI |

If you need a change in a file you don't own, write it in your final report instead of making it.

## Round data (Track A → C)
`src/round-data.js` attaches `globalThis.MeridianRoundData` (and `module.exports`):
- `decodePanoId(id)`: GeoGuessr sends hex-encoded pano ids. Return a plain id. Keep the input if it isn't hex.
- `fromGame(json)`: parses `/api/v3/games/<token>` (classic and challenge game responses).
- `fromDuel(json, myPlayerId)`: parses `game-server.geoguessr.com/api/duels/<id>`.

Both return a **RoundSet** or `null`:

```js
{
  key: 'token or duel id',
  kind: 'game' | 'duel',
  current: 0-based index of the round just played, or null on a summary,
  rounds: [{
    n: 1,
    answer: {lat, lng, panoId|null, heading, pitch, zoom, country|null},
    guess: {lat, lng} | null,
    score: number|null,
    distance: metres|null
  }]
}
```

Rule: never include a round that hasn't been guessed yet. The next location can already be in the response (see the current `results.js`).

`src/results.js` keeps its interception approach but changes its signature to `observeResults(allowed, onRounds)` and returns `sync()`. It calls `onRounds(roundSet|null)` when results show or leave. Plonkit then reads `roundSet.rounds[current ?? last].answer.country`.

`src/history-near.js` attaches `globalThis.createHistoryNear()`, which returns:
- `available(): Promise<boolean>`: true only if Meridian Stats' IndexedDB `meridian-stats` exists with store `rows`.
  - **Never create it.** Check `indexedDB.databases()` when available. Otherwise open it and abort the transaction in `onupgradeneeded`, so Stats' own database is never created or broken.
  - Read-only transactions only.
- `near({lat, lng}, radiusKm = 300): Promise<Near|null>`, where:

```js
Near = {
  count,
  avgScore,
  rightCountryPct,
  topGuessed: [{code, n}],   // up to 3
  closest: [{playedAt, score, distance, actualCode, guessedCode}]   // up to 5
}
```

- Rows use the Stats format: `actualCoordinates`, `guessedCoordinates`, `actualCode`, `guessedCode`, `score`, `playedAt`.
- Cache the rows in memory after the first read. Refresh when the round key changes.
- 9,000+ rows must stay fast; filter with a bounding box before computing distances.
- Evidence only: numbers, no advice text.

## Map style (Track B → C)
`src/map-style.js` attaches `globalThis.createMapStyle(C, terrain)`, which returns:
- `setType(map, entry, type)` with `type` one of `'road' | 'satellite' | 'terrain'`.
  - Uses `map.setMapTypeId('roadmap' | 'hybrid' | 'terrain')`.
  - Remembers the original map type in `entry.style.originalType`.
  - If Google terrain is unavailable for this map, or the type doesn't stick (check `map.getMapTypeId()` after `idle`), it shows **our relief overlay** instead: hillshade plus soft tint, painted from Terrarium tiles. It reports this through `entry.style.relief = true`.
- `setCoverage(map, entry, on, opacity)`: the official `StreetViewCoverageLayer`. `opacity` is 0.2–1; if the layer can't take an opacity, keep the layer at full strength.
- `setRugged(map, entry, on, opacity)`: the existing ruggedness overlay, kept as an option.
- `release(map, entry)`: restores the original type and removes every overlay and layer. It is called on detach and when the gate closes.
- `label(type)`: a short UI label.

`packages/terrain/index.js` gains pure `hillshade(heights, size, metresPerPixel, {azimuth = 315, altitude = 45, exaggeration})`, which returns per-pixel shade 0–1, and `reliefColour(height, shade)`, which returns `[r, g, b, a]`. Both are tested on synthetic grids (flat, slope facing the light, slope facing away).

## UI (Track C)
- **Toolbar:** goes in `map.controls[google.maps.ControlPosition.LEFT_TOP]`, so Google lays it out without overlaps. If `controls` is missing (harness), it falls back to the absolute placement used now. One row of round buttons:
  - map style (cycles Road → Satellite → Terrain, with its icon and title showing the next style);
  - coverage;
  - ruler;
  - Plonkit;
  - settings.
- **Settings panel:**
  - tool switches (style, coverage, ruler, Plonkit, peek, history);
  - coverage opacity, ruler units;
  - ruggedness on/off;
  - reset.
- **Prefs:** stay under `meridianPublicLayers`. Migrate old `elevation` to `mapType: 'terrain'` and keep `rugged`.
- **`src/sv.js`:** `globalThis.MeridianSV`:
  - `nearest({lat, lng}, maxM = 250000)`: returns `Promise<Pano|null>`, where `Pano = {panoId, lat, lng, heading, pitch, distance, date}`. It grows the radius (50 m, 1 km, 10 km, 50 km, 250 km). Cache 100 entries.
  - `dates(panoId)`: other dates from the `time` list of `getPanorama({pano})`.
  - `mapsUrl(view)`: a plain `https://www.google.com/maps/@?api=1&map_action=pano&pano=...&heading=...&pitch=...&fov=...` link.
  - `thumbUrl(pano)`: Google's keyless thumbnail URL (`streetviewpixels-pa.googleapis.com/v1/thumbnail?panoid=...`). If the image errors, the card shows text only.
- **`src/streetview-panel.js`:** `createPanel()` returns `{open(map, pano, origin), close(), isOpen()}`.
  - A split view inside the map's container, resizable between 25% and 75%, with an official `StreetViewPanorama`.
  - Controls:
    - date picker;
    - −100 m / +100 m (keys 4/3);
    - north (N);
    - back to start;
    - Google Maps link, copy link (`navigator.clipboard`);
    - fullscreen;
    - close (Esc).
  - It closes when the gate closes.
- **`src/pin-peek.js`:** uses our own `OverlayView` hit targets at each round's answer and guess from the RoundSet; it does not depend on GeoGuessr's pin DOM.
  - Hover card: distance to the nearest coverage (guess), date, thumbnail, and "Click to open Street View".
  - Click opens the panel.
  - On the summary, all rounds; on a round result, the current round.
- **History section:** shown in the answer card and the panel header when `available()` is true, for example "14 of your rounds within 300 km · avg 2,914 · right country 64% · often guessed: BR 6, AR 3". The rest of the UI works without it.
- **Map click with coverage on:** opens the nearest panorama in the panel. While the ruler is active, clicks belong to the ruler.
- **`src/round-focus.js`:** on a game summary with several rounds, a small round chooser (1–5, All) in the toolbar's info area fits the map bounds to that round's guess and answer.
  - It uses only our data, with no scraping of GeoGuessr's result list.
  - It doesn't hide GeoGuessr's pins.
- **Harness:** `scripts/check-map.js` gets stubs for `StreetViewPanorama`, `StreetViewService`, `StreetViewCoverageLayer`, `OverlayView`, `setMapTypeId`/`getMapTypeId` and `controls`, plus a fake game response.

## Order in the bundle (`scripts/build.js`)
`packages/terrain/index.js`, `src/map-layers-core.js`, `src/round-data.js`, `src/camera-probe.js`, `src/results.js`, `src/history-near.js`, `src/terrain.js`, `src/overlays.js`, `src/map-style.js`, `src/sv.js`, `src/streetview-panel.js`, `src/pin-peek.js`, `src/round-focus.js`, `src/ruler.js`, `src/map-layers.js`.
