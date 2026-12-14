// A submitted guess can return before the result UI mounts. Hold one short-lived
// clone of the page's own response and defer even decoding it until the page
// independently shows a result (allowed()). Calls onRounds(roundSet) when a
// result shows and onRounds(null) when it leaves. Returns sync(), which the
// caller runs whenever the page may have changed.
//
// Games and challenges: /api/v3/games/<token> (the guess POST, or a GET while a
// result shows) and /api/v3/challenges/<token>/game.
// Duels: the page's own game-server.geoguessr.com/api/duels/<id> reads. The
// latest one is kept (undecoded) for the duel on screen and decoded only once
// the gate opens, which for duels is the final summary. Your player id comes
// from one /api/v3/profiles read, made only then, and is cached.
//
// 1.x call site: observeResults(allowed, display, needsCountry) still works.
// With a third function argument, display gets {actual: 'AU'} or null.
function observeResults(allowed, onRounds, legacyNeeds) {
  const RD = globalThis.MeridianRoundData;
  const legacy = typeof legacyNeeds === 'function';
  const wanted = legacy ? legacyNeeds : () => true;
  const emit = !legacy ? onRounds : set => {
    if (!set) return onRounds(null);
    const round = set.rounds[set.current ?? set.rounds.length - 1];
    if (round?.answer.country) onRounds({actual: round.answer.country});
  };
  const original = window.fetch;
  const GAME_SERVER = 'https://game-server.geoguessr.com';
  let pending, sequence = 0, showing = null;

  // {kind, page, key, id} for the page on screen, or null.
  function route() {
    const path = location.pathname;
    let m = path.match(/^\/(?:[a-z]{2}\/)?(game|results|challenge)\/([^/]+)(?:\/summary)?\/?$/);
    if (m) return {kind: 'game', page: m[1], key: m[2], id: 'game:' + m[2]};
    m = path.match(/^\/(?:[a-z]{2}\/)?duels?\/([^/]+)(?:\/summary)?\/?$/);
    if (m) return {kind: 'duel', page: 'duels', key: m[1], id: 'duel:' + m[1]};
    return null;
  }
  function matches(url, r) {
    if (r.kind === 'duel') return url.origin === GAME_SERVER && url.pathname === '/api/duels/' + r.key;
    if (url.origin !== location.origin) return false;
    if (url.pathname === '/api/v3/games/' + r.key) return true;
    // A challenge page plays its own game, whose token differs from the challenge's.
    return r.page === 'challenge' && (url.pathname === '/api/v3/challenges/' + r.key + '/game' ||
      /^\/api\/v3\/games\/[A-Za-z0-9_-]+$/.test(url.pathname));
  }

  let myId = null, myIdAt = 0, myIdRead = null;
  function playerId() {
    if (myId) return Promise.resolve(myId);
    if (myIdRead) return myIdRead;
    if (Date.now() - myIdAt < 60000) return Promise.resolve(null); // one retry a minute after a failure
    myIdAt = Date.now();
    myIdRead = Promise.resolve()
      .then(() => original.call(window, '/api/v3/profiles', {credentials: 'same-origin', headers: {Accept: 'application/json'}}))
      .then(res => res?.ok ? res.json() : null)
      .then(me => {
        const id = me?.user?.id ?? me?.user?.userId ?? me?.id ?? me?.userId;
        if (typeof id === 'string' && id) myId = id;
        return myId;
      })
      .catch(() => null)
      .finally(() => { myIdRead = null; });
    return myIdRead;
  }

  function sync() {
    const r = route();
    if (showing && (!allowed() || r?.id !== showing)) {
      showing = null;
      sequence++;
      pending = null;
      emit(null);
    }
    if (!wanted()) { pending = null; return; }
    if (pending && pending.id !== r?.id) pending = null;
    if (!pending || !allowed()) return;
    const {copy, serial, kind} = pending;
    pending = null;
    showing = r.id;
    const fresh = () => serial === sequence && wanted() && route()?.id === r.id && allowed();
    const show = set => { if (set && fresh()) emit(set); };
    const read = copy.json();
    if (kind === 'duel') Promise.all([read, playerId()]).then(([json, me]) => { if (me) show(RD.fromDuel(json, me)); }).catch(() => {});
    else read.then(json => show(RD.fromGame(json))).catch(() => {});
  }

  window.fetch = function (input, init) {
    const response = original.apply(this, arguments);
    try {
      const r = route();
      if (!r || !wanted()) return response;
      const url = new URL(input?.url || input, location.href);
      if (!matches(url, r)) return response;
      const submitted = (init?.method || input?.method || 'GET').toUpperCase() === 'POST';
      // Games: a guess POST, or a read while a result shows. Duels: any read of
      // this duel, kept undecoded until its summary.
      if (r.kind === 'game' && !submitted && !allowed()) return response;
      const serial = ++sequence;
      pending = null;
      response.then(res => {
        if (!res.ok || !wanted() || serial !== sequence || route()?.id !== r.id) return;
        pending = {id: r.id, kind: r.kind, serial, copy: res.clone()};
        if (r.kind === 'game') setTimeout(() => { if (pending?.serial === serial) pending = null; }, 10000);
        sync();
      }).catch(() => {});
    } catch {}
    return response;
  };
  return sync;
}
