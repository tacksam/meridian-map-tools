# Meridian Map Tools · 2.0

For unranked study after a guess. Tested on simulated results in Chrome. Live GeoGuessr and userscript-manager compatibility remain unverified.

## Install one file

1. Enable either Tampermonkey or Violentmonkey.
2. Open the [install link](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js). Review the script and confirm installation. For a local file, open it in a text editor, copy everything into a new script in the manager, replace the template and save.
3. Disable older copies (1.x updates in place: your settings carry over), reload GeoGuessr and finish an unranked singleplayer round. The toolbar sits at the top left of the result map, beside Better Breakdown's buttons if you use it.

No developer tools, source ZIP, API keys or extra files are required.

## Try it

- Click the map button to cycle Road, Satellite and Terrain. Your choice is remembered for the next result.
- Turn on coverage and click a blue line: a Street View panel opens beside the map. Try 3 and 4 to step 100 m, N to face north, the date picker, and Esc to close.
- Hover the answer pin for its card, then click it to open Street View at the answer.
- On a game summary, use the 1–5 / All chooser under the toolbar to fit the map to one round.
- Click the ruler and select points. Double-click to finish a line.
- Open the book for the answer country's Plonkit guide. The book stays grey without a confirmed country.
- Start the next round. The toolbar, panel, peeks, coverage, map style and drawings should all disappear, and the map should go back to GeoGuessr's own style. Duels should show tools only on the final summary. If you see anything during play, disable the script and report the screen type and browser without sharing game links or account information.

## Permissions and privacy

The script runs on https://www.geoguessr.com/ and requests only `unsafeWindow`, to use the page's own Google Maps objects and observe matching game responses. It has no `@connect` or `@require`, adds no API key and loads no library.

It contacts:

- Google Maps and Street View, through the API GeoGuessr's page already loaded (map styles, coverage, panorama lookups and panoramas).
- `streetviewpixels-pa.googleapis.com` for thumbnails in pin peek cards.
- `s3.amazonaws.com` (Mapzen/Tilezen Terrarium) for elevation tiles, only for relief shading or the ruggedness overlay. These requests share the tile coordinates you view.
- plonkit.net and google.com/maps, only in a new tab when you click those buttons.

It waits for results before reading a copy of GeoGuessr's own game response, makes no extra game requests (one read of your own profile id on a Duels summary), sends no game input, reads Meridian Stats' local history read-only when it is there, and stores only display preferences.

## Update or remove

Your manager checks this repository's latest release for updates. To update by hand, open the install link again and reload. To remove it, disable or delete the script in the manager and reload. Use **Reset settings** first to restore the saved defaults.

The script includes its MIT licence. Elevation uses Mapzen/Tilezen Terrarium tiles.
