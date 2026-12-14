# Meridian Map Tools · beta 1.2.0

For unranked study after a guess. Tested on simulated results in Chrome. Live GeoGuessr and userscript-manager compatibility remain unverified.

## Install one file

1. Enable either Tampermonkey or Violentmonkey.
2. Open the [install link](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js). Review the script and confirm installation. For a local file, open it in a text editor, copy everything into a new script in the manager, replace the template and save.
3. Disable older copies, reload GeoGuessr and finish an unranked singleplayer round. Look near the top left of the result map, beside or below Better Breakdown if present.

No developer tools, source ZIP, API keys or extra files are required.

## Try it

- Click the mountain to cycle through elevation, ruggedness and off. Use the sliders to adjust opacity, change ruler units or hide individual tools.
- Click the ruler and select points. Double-click to finish a line.
- Open the book for the answer country's Plonkit guide. The book stays grey without a confirmed country.
- Start the next round. All controls, drawings and overlays should disappear. Duels should show controls only on the final summary. If you see tools during play, disable the script and report the screen type and browser without sharing game links or account information.

## Permissions and privacy

The script runs on https://www.geoguessr.com/ and requests only `unsafeWindow` to access the page's Google Maps objects and observe matching game responses. It waits for results before reading a response copy. It makes no extra game requests, sends no game input and stores only display preferences. Terrain requests share viewed tile coordinates with AWS. The book opens Plonkit in a new tab.

## Update or remove

Your manager checks this repository's latest release for updates. To update by hand, open the install link again and reload. To remove it, disable or delete the script in the manager and reload. Use **Reset settings** first to restore the saved defaults.

The script includes its MIT licence. Terrain uses Mapzen/Tilezen Terrarium tiles.
