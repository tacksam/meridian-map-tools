# Greasy Fork listing

Copy from here when posting the script on Greasy Fork. Everything below the line is the listing text.

**How to post**

1. On greasyfork.org, sign in and choose **Post a script**.
2. Paste the contents of `userscript/meridian-map-tools.greasyfork.user.js` from the release, or upload that file.
3. Paste the "Additional info" section below and submit.
4. Optional, so new releases reach Greasy Fork without uploading by hand: in the script's admin page, set it to sync from this URL, if that option is shown:
   `https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.greasyfork.user.js`

Greasy Fork reads the name, short description, version and licence from the script header. That copy has no GitHub update URLs, so people who install from Greasy Fork get updates from Greasy Fork.

Greasy Fork's rules also forbid steering people to download elsewhere. So the listing links GitHub only for the source and issues, never as an install link.

**Check before submitting:** that Greasy Fork's current code rules still fit. As of 2.3.0 the script:
- is plain readable JavaScript, not minified;
- uses no `@require` and loads no remote code;
- only contacts the services listed under "Privacy" below.

---

## Additional info

**Review a finished GeoGuessr round on the result map.**

- **Map style:** Road, Satellite or Terrain, plus a ruggedness overlay that highlights slopes.
- **Street View coverage:** blue lines once you zoom in; click one to open Street View there.
- **Street View panel:** the answer or your guess opens in a split view beside the map. You can:
  - step ±100 m;
  - face north;
  - pick other coverage dates;
  - take a screenshot.
- **Pin peeks:** hover the answer or your guess for score, distance and coverage date.
- **Ruler:** measure distances on the map.
- **Movement path:** after your guess, a dashed line shows where you walked in Street View during the round.
- **Saved locations:** save any Street View spot and export them for Map Making App.
- **Plonkit:** opens the answer country's guide in a new tab.
- **Round chooser:** on a game summary, fit the map to one round.
- **Your history here:** with the Meridian Stats userscript, a line showing how you did near this spot before.

### Fair play

It **only works after the guess**. The toolbar appears on round results and game summaries. It disappears the moment guessing resumes, taking every layer, drawing and panel with it. While you play, it draws nothing and only notes your Street View position for the path afterwards. Duels show it only on the final summary.

It is meant for unranked study, and is independent of GeoGuessr.

### Privacy

It contacts only:
- Google Maps and Street View, through the API GeoGuessr's page already loaded. It adds no API key.
- Google's Street View thumbnails.
- Mapzen/Tilezen Terrarium elevation tiles on AWS (`s3.amazonaws.com`), for relief shading and ruggedness.
- Plonkit and Google Maps, only in a new tab when you click them.

It sends no game input. It stores settings and saved spots in your browser, and movement paths only in the current tab.

### Links

- Source, screenshots and issues: https://github.com/tacksam/meridian-map-tools
- MIT licence. Not affiliated with GeoGuessr. Ideas from Better Breakdown; no code is shared.
