# Meridian Map Tools

**2.0**

Review a finished GeoGuessr round on the result map. Switch the map to satellite or terrain, see Street View coverage, peek at the answer and your guess in a split Street View panel, measure distances, open the answer country's Plonkit guide, and see how you did near this spot before (with the Meridian Stats userscript).

**It never shows during a round.** The toolbar appears on round results and game summaries and disappears the moment guessing resumes, taking every layer, drawing and panel with it. Duels show it only on the final summary. For unranked study. This project is independent of GeoGuessr.

## Install

1. Enable Tampermonkey or Violentmonkey in your browser.
2. Open the [install link](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js) and confirm installation. Updates then install through your manager. If you see code, copy the entire raw file into a new script in your manager, replacing the template, then save.
3. Keep only one copy enabled. Reload GeoGuessr and finish an unranked singleplayer round. The toolbar sits at the top left of the result map.

The installer is the only file you need. See [installation, permissions and removal](INSTALL.md).

![The toolbar on a synthetic game summary: terrain style, Street View coverage, the round chooser and a pin peek card](docs/map-tools.png)

The screenshots show the real userscript on a simulated result page in Chrome, with Google Maps stood in for by a local stand-in (the Street View image is painted). **Live GeoGuessr, Tampermonkey, Violentmonkey and Better Breakdown still need testing.**

## The toolbar

Hover or focus any button for a quick label. One menu (map style, saved locations or settings) is open at a time; Escape or its × closes it.

| Button | What it does |
| --- | --- |
| Map style | Shows the style you are on. Click it to pick Road, Satellite or Terrain, or switch the ruggedness overlay. Where Google has no terrain, Map Tools paints its own relief shading, with a Shading slider under the toolbar. |
| Coverage | Shows Google's Street View coverage (blue lines) once you zoom in to a region; Settings changes from which zoom. A slider under the toolbar sets its strength. Click a line, or anywhere near one, to open the nearest panorama. |
| Ruler | Click points to measure a path; double-click ends a line. While it is on, map clicks belong to the ruler. |
| Movement path | Shows where you walked in Street View during the round (dashed orange, a dot where you stopped). Only appears when there is a path. |
| Saved locations | Your saved views, with export for Map Making App. The badge shows how many. |
| Plonkit | Opens the answer country's Plonkit guide (on a summary: the round you chose). Grey when the answer country is unknown. |
| Settings | Grouped by tool: from which zoom coverage shows, ruler units, movement recording, and which toolbar buttons appear. Reset all is at the bottom. |

On a game summary a round chooser (1–5, All) appears under the toolbar and fits the map to that round's guess and answer. It never hides GeoGuessr's own pins.

### Pin peeks

Hover the answer or your guess (or tab to it) for a card: score, how far your guess was, the coverage date, and for your guess how far the nearest Street View is. Click to open Street View there. On a summary every round has peeks; on a round result, the current round.

### Street View panel

A split view inside the result map: beside it on wide screens, below it on narrow ones. Drag the handle (or focus it and use the arrow keys) to resize between 25% and 75%.

| Control | Key |
| --- | --- |
| Date picker: other coverage dates at this spot | |
| −100 m / +100 m along the way you are facing | 4 / 3 |
| Face north | N |
| Back to where you started | |
| Save this view to your locations | |
| Copy a screenshot (Shift-click saves a PNG) | |
| More (⋯): open in Google Maps, copy that link | |
| Fullscreen | |
| Close | Esc |

The keys work only while the panel is open and you are not typing in a field. The panel closes with everything else when the next round starts.

### Movement path

While you play a round, Map Tools notes where GeoGuessr's Street View moves to and draws nothing. After your guess the path appears on the result; on a summary, every round's path (or the chosen round's). The positions stay in this browser tab only. Turn it off in Settings → Movement path → Record during rounds, which also forgets recorded paths. No-move games have no path.

### Saved locations

Press the bookmark in the Street View panel to save the view on screen: position, panorama, direction and zoom, tagged answer, guess or explored. The Saved button lists the latest five and can export them all as `meridian-saved.json` in the GeoGuessr map format (`customCoordinates`), which Map Making App imports, or copy the same JSON. Saved locations stay in this browser.

### Your history near here

If the Meridian Stats userscript is installed in the same browser, the answer card and the panel header add one line such as "14 of your rounds within 300 km · avg 2,914 · right country 64% · often guessed: BR 6, AR 3". Map Tools only reads Stats' local database; it never creates or changes it. Without Stats, everything else works the same.

### Ruggedness

An optional overlay (Map style menu → Ruggedness overlay) that highlights slopes and leaves flat ground clear, painted from elevation tiles.

![Ruggedness on the simulated map](docs/ruggedness.png)

![The Street View panel opened from the answer, with the history line](docs/streetview-panel.png)

## Privacy: what it contacts

- **Google Maps and Street View**, through the Google Maps API that GeoGuessr's page has already loaded: map styles, the coverage layer, panorama lookups and the panorama itself. Map Tools adds no API key and no library.
- **Street View thumbnails** in pin peek cards, from `streetviewpixels-pa.googleapis.com` (Google). If one fails, the card shows text only.
- **Elevation tiles** for relief shading and ruggedness, from Mapzen/Tilezen Terrarium on AWS (`s3.amazonaws.com`). These requests share the tile coordinates you view.
- **Plonkit** only when you click its button; the guide opens in a new tab.
- **Google Maps** only when you click the Maps button or paste a copied link.

It reads GeoGuessr's own game response for the round you just finished (no extra game requests; on a Duels summary, one read of your own profile id). It stores your display preferences and saved locations in this browser, and recorded movement paths in the current tab.

## Troubleshooting

- **No toolbar?** Reload before starting a game. During a guess or a Duels intermission nothing should show.
- **Grey book?** The answer country is unknown on this screen.
- **No Street View on click?** There may be none within reach of that zoom level; zoom in and click a blue line.
- **Relief instead of terrain?** Google has no terrain style for this map or area, so Map Tools draws its own.

## Rebuild from source

Developers can run `npm run build` and `npm test` with Node.js 22 or later. No dependency installation is needed. The build writes `userscript/meridian-map-tools.user.js`. `npm run check:map` runs the bundle on a simulated result page in headless Chrome at phone, tablet and desktop sizes (`-- --screenshot` rewrites the pictures in `docs/`). Set `CHROME_BIN` to use another Chromium executable.

## Credits

The userscript is [MIT licensed](LICENSE). Ideas from the community script Better Breakdown (MIT); no code is shared. Elevation uses Mapzen/Tilezen Terrarium tiles from [AWS Open Data](https://registry.opendata.aws/terrain-tiles/). [Plonkit guides](https://www.plonkit.net/guide) open on their own site.
