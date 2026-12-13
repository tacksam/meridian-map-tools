// A submitted guess can return before the result UI mounts. Hold one short-lived
// clone and defer even decoding it until the page independently shows a result.
function observeResults(allowed, display, needsCountry) {
  const original = window.fetch;
  let pending, sequence = 0, showing = false;
  function route() {
    return location.pathname.match(/^\/(?:[a-z]{2}\/)?(?:game|results|challenge)\/([^/]+)\/?$/)?.[1];
  }

  function sync() {
    const key = route();
    if (showing && (!allowed() || key !== showing)) {
      showing = false;
      sequence++;
      pending = null;
      display(null);
    }
    if (!needsCountry()) { pending = null; return; }
    if (!pending || !allowed() || pending.key !== key) return;
    const {copy, serial} = pending;
    pending = null;
    showing = key;
    copy.json().then(game => {
      if (serial !== sequence || !needsCountry() || route() !== key || !allowed()) return;
      const guesses = game?.player?.guesses;
      if (!Array.isArray(guesses) || !guesses.length || !Array.isArray(game.rounds)) return;
      // The next location may already be included. Never use rounds.at(-1).
      const answer = game.rounds[guesses.length - 1];
      const code = answer?.streakLocationCode || answer?.countryCode;
      if (typeof code === 'string' && /^[a-z]{2}$/i.test(code)) display({actual: code.toUpperCase()});
    }).catch(() => {});
  }

  window.fetch = function (input, init) {
    const response = original.apply(this, arguments);
    try {
      const url = new URL(input?.url || input, location.href);
      const key = route();
      if (!needsCountry() || !key || url.origin !== location.origin || url.pathname !== '/api/v3/games/' + key) return response;
      const submitted = (init?.method || input?.method || 'GET').toUpperCase() === 'POST';
      if (!submitted && !allowed()) return response;
      const serial = ++sequence;
      pending = null;
      response.then(res => {
        if (!res.ok || !needsCountry() || serial !== sequence || key !== route()) return;
        pending = {key, serial, copy: res.clone()};
        setTimeout(() => { if (pending?.serial === serial) pending = null; }, 10000);
        sync();
      }).catch(() => {});
    } catch {}
    return response;
  };
  return sync;
}
