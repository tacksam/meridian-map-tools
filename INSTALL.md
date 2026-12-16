# Installing Meridian Map Tools

For unranked study after a guess. See the README's "Tested" list for what has been checked.

## Install one file

1. Enable either Tampermonkey or Violentmonkey.
2. Open the [install link](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js). Review the script and confirm installation. For a local file, open it in a text editor, copy everything into a new script in the manager, replace the template and save.
3. Disable older copies (1.x updates in place: your settings carry over), reload GeoGuessr and finish an unranked singleplayer round. The toolbar sits at the top left of the result map, beside Better Breakdown's buttons if you use it.

No developer tools, source ZIP, API keys or extra files are required.

## Try it

- Open the map style menu (the first button) and pick Road, Satellite or Terrain. Your choice is remembered for the next result.
- Turn on coverage and click a blue line: a Street View panel opens beside the map. Try 3 and 4 to step 100 m, N to face north, the date picker, and Esc to close.
- Hover the answer pin for its card, then click it to open Street View at the answer.
- On a game summary, use the 1–5 / All chooser under the toolbar to fit the map to one round.
- Click the ruler and select points. Double-click to finish a line.
- Open the book for the answer country's Plonkit guide. The book stays grey without a confirmed country.
- In the Street View panel, press the bookmark to save the view, then open Saved locations on the toolbar to export it.
- Start the next round. The toolbar, panel, peeks, coverage, map style and drawings should all disappear, and the map should go back to GeoGuessr's own style. Duels should show tools only on the final summary. If you see anything during play, disable the script and report the screen type and browser without sharing game links or account information.

## Permissions and privacy

The script runs on https://www.geoguessr.com/ and asks for no special permissions (`@grant none`). It runs in the page itself (`@inject-into page`), so it can use the page's own Google Maps objects and observe matching game responses; this is what makes it work the same in Firefox and Chrome. It has no `@connect` or `@require`, adds no API key and loads no library.

It contacts:

- Google Maps and Street View, through the API GeoGuessr's page already loaded (map styles, coverage, panorama lookups and panoramas).
- `streetviewpixels-pa.googleapis.com` for thumbnails in pin peek cards.
- `s3.amazonaws.com` (Mapzen/Tilezen Terrarium) for elevation tiles, only for relief shading or the ruggedness overlay. These requests share the tile coordinates you view.
- plonkit.net and google.com/maps, only in a new tab when you click those buttons.

It waits for results before reading a copy of GeoGuessr's own game response, makes no extra game requests (one read of your own profile id on a Duels summary), sends no game input, and reads Meridian Stats' local history read-only when it is there. It stores display preferences (`meridianPublicLayers`) and saved locations (`meridianMapToolsSaved`) in this browser, and movement paths (`meridianMapToolsPaths`) in the current tab only.

## Update or remove

Installs from GitHub update from this repository's latest release; installs from Greasy Fork update from Greasy Fork. To update by hand, open the install link again and reload. To remove it, disable or delete the script in the manager and reload. Use **Settings → Reset all** first to restore the defaults, and **Saved locations → Clear all** to delete saved spots; movement paths go when the tab closes.

The script includes its MIT licence. Elevation uses Mapzen/Tilezen Terrarium tiles.
