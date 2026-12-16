# Add-on tools

Another userscript can add a button to the Map Tools toolbar on result pages. Load order does not matter:

```js
(window.MeridianMapToolsAddons ||= []).push({
  key: 'my-tool',                 // lowercase id
  label: 'My tool',               // tooltip and accessible name
  icon: '<svg viewBox="0 0 24 24">…</svg>',
  available: ctx => true,         // show the button on this result?
  isOn: ctx => on,
  toggle: ctx => { on = !on; },
  info: ctx => '<div>options shown under the toolbar while on</div>',
  onClick: (target, ctx) => {},   // clicks inside your info
  onChange: (target, ctx) => {},  // inputs and selects inside your info
  onMapClick: ({lat, lng}, ctx) => false, // return true when you handled it
  update: ctx => {},              // add or remove your own map layers
  detach: ({map}) => {}           // the result map is going away
});
```

`ctx` holds `map` (the result map), `maps` (`google.maps`), `answer` (`{lat, lng, country}` of the shown round, or null), `open(panoId, {lat, lng, label})` to open the Street View panel, and `redraw()` to redraw the toolbar after your state changes.

The script must run in the page (`@grant none`), like Map Tools. Tools follow the same rules as Map Tools: they only exist on results, never during a round.
