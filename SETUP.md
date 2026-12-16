# The simple setup

Two userscripts, one script manager. Works the same in Firefox and Chrome.

| Script | What it does | When |
| --- | --- | --- |
| **Meridian Map Tools** | Review a round on the result map: map styles, coverage, Street View of the answer and your guess, ruler, saved spots, movement path, Plonkit. | After each guess and on game summaries |
| **Meridian Stats** | Loads your past games from GeoGuessr and shows where and why you lose points. | When you open it (the Meridian button, bottom left) |

## Install (Firefox)

1. Install [Tampermonkey for Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/).
2. Open [Meridian Map Tools](https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js) and click **Install**.
3. Open [Meridian Stats](https://github.com/tacksam/meridian-stats/releases/latest/download/meridian-stats.user.js) and click **Install**.
4. Reload geoguessr.com. Click the **Meridian** button in the bottom-left corner, then **Load my history**.

Both update themselves from their GitHub releases.

## What is recorded

- **Nothing has to record while you play.** Meridian Stats reads your finished games from GeoGuessr when you choose **Load my history**, including games played on another computer or the app. Later loads only read new games. The rounds stay in this browser.
- Map Tools keeps the movement path of the current tab only, and saved spots in this browser.
- Neither script shows anything during a round.
- Neither sends your data anywhere.

## On another computer

Install the same two scripts and choose **Load my history** again. Saved spots stay on the computer where you saved them; export them from Saved if you want them in a map.
