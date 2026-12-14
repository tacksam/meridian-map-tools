# Meridian Map Tools

**Shareable beta · 1.2.0**

Review a finished GeoGuessr round. Compare the terrain at your guess and the answer, measure the distance between points, or open the answer country's Plonkit guide.

For unranked study only. Controls appear on results and disappear when guessing resumes. Duels are restricted to the final summary. This project is independent of GeoGuessr.

## Install

1. Enable Tampermonkey or Violentmonkey in your browser.
2. Open the [install link](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js) and confirm installation. Updates then install through your manager. If you see code, copy the entire raw file into a new script in your manager, replacing the template, then save.
3. Keep only one copy enabled. Reload GeoGuessr and finish an unranked singleplayer round. Look for the round buttons near the top left of the result map.

The installer is the only file you need. Terrain loads over the internet as you explore. See [installation, permissions and removal](INSTALL.md).

![Elevation on a synthetic result map with the three tools enabled in settings](docs/map-tools.png)

Both screenshots show the userscript running on simulated results in Chrome. **Live GeoGuessr, Tampermonkey, Violentmonkey and Better Breakdown still need testing.**

## Use the toolbar

| Button | Action |
| --- | --- |
| Mountain | Click for elevation, again for ruggedness and once more to turn terrain off. |
| Ruler | Click points to measure a path. Double-click to finish a line. Use **Clear lines** to remove drawings. |
| Book | Open the answer country's Plonkit guide or the guide list if there is no dedicated page. A grey book means the answer country is unknown. |
| Sliders | Show or hide each tool, select metric or imperial ruler labels and adjust terrain opacity. Escape closes settings. |

The sliders stay available if you hide all three tools. Hiding terrain turns it off. Hiding the ruler clears its drawings. Settings stay in this browser when storage is available. **Reset settings** restores the defaults.

## Read the terrain

Elevation goes from green lowlands through yellow and orange to purple and pale peaks. Ruggedness highlights slopes, leaving flat ground clear. Compare the ridge between the two markers in both views.

![Ruggedness highlighting the slopes on the same simulated map](docs/ruggedness.png)

Use **Auto** for different opacity levels on each view. Choose a lower percentage to make roads and labels easier to see. Zooming past the source resolution enlarges existing tiles. There is no separate water mask, so land at or below sea level is also transparent.

## Troubleshooting

- **Missing controls?** Reload before starting a game. With Better Breakdown, look beside or below its controls. An active guess screen or Duel intermission should show nothing.
- **Grey book?** Some summaries lack a confirmed answer. If you enable Plonkit after submitting a guess, try it on the next result.
- **Missing tiles?** Cycle terrain off and on to retry. The other tools work independently.

## Rebuild from source

Developers can run `npm run build` and `npm test` with Node.js 22 or later. No dependency installation is needed. The build writes `userscript/meridian-map-tools.user.js`. Run `npm run check:map` for simulated results in Chrome. Set `CHROME_BIN` to use another Chromium executable.

## Credits

The userscript is [MIT licensed](LICENSE). Elevation and ruggedness use Mapzen/Tilezen Terrarium tiles from [AWS Open Data](https://registry.opendata.aws/terrain-tiles/). [Plonkit guides](https://www.plonkit.net/guide) open on their own site.
