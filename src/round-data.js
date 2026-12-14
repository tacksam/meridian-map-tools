// Map Tools 2.0: round data. Pure parsers that turn GeoGuessr game and duel
// responses into one RoundSet shape (docs/CONTRACTS-2.0.md). Loads in Node
// (module.exports) and in the page (globalThis.MeridianRoundData).
// Rule: a round that has not been guessed yet is never returned. The next
// location can already be in `rounds` while the current result is showing.
(() => {
  "use strict";
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const numeric = value => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') { const n = Number(value); return Number.isFinite(n) ? n : null; }
    return null;
  };
  const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
  const country = value => {
    const c = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return /^[A-Z]{2}$/.test(c) ? c : null;
  };

  // GeoGuessr sends pano ids hex-encoded (each byte of the plain id as two hex
  // digits). Decode only when the result is a plausible pano id; otherwise the
  // input already was one.
  function decodePanoId(id) {
    if (typeof id !== 'string' || !id) return null;
    if (id.length % 2 || !/^[0-9a-f]+$/i.test(id)) return id;
    let out = '';
    for (let i = 0; i < id.length; i += 2) out += String.fromCharCode(parseInt(id.slice(i, i + 2), 16));
    return /^[A-Za-z0-9_-]{10,}$/.test(out) ? out : id;
  }

  function point(source) {
    if (!isObject(source)) return null;
    const lat = numeric(source.lat), lng = numeric(source.lng);
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return {lat, lng};
  }

  // Timeouts without a pin can still carry placeholder coordinates.
  function guessPoint(guess) {
    if (!isObject(guess)) return null;
    if (guess.noGuess === true || guess.skippedRound === true || (guess.timedOut === true && guess.timedOutWithGuess !== true)) return null;
    return point(guess);
  }

  const EARTH_M = 6371008.8;
  function metres(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Coordinates are null when the response leaves them out; country can still help.
  function answerOf(source, code) {
    const p = point(source);
    return {
      lat: p ? p.lat : null,
      lng: p ? p.lng : null,
      panoId: decodePanoId(text(source?.panoId) ?? text(source?.panoramaId)),
      heading: numeric(source?.heading),
      pitch: numeric(source?.pitch),
      zoom: numeric(source?.zoom),
      country: code
    };
  }

  function roundOf(n, answer, guess, score, reported) {
    const scoreValue = numeric(score);
    let distance = guess ? numeric(reported) : null;
    if (guess && distance === null && answer.lat !== null) distance = metres(answer, guess);
    return {n, answer, guess, score: scoreValue, distance};
  }

  // GET or POST /api/v3/games/<token>, or GET /api/v3/challenges/<token>/game.
  function fromGame(json) {
    if (!isObject(json) || !Array.isArray(json.rounds)) return null;
    const guesses = Array.isArray(json.player?.guesses) ? json.player.guesses : [];
    const played = Math.min(guesses.length, json.rounds.length);
    if (!played) return null;
    const rounds = [];
    for (let i = 0; i < played; i++) {
      const round = isObject(json.rounds[i]) ? json.rounds[i] : {};
      const guess = guesses[i];
      const answer = answerOf(round, country(round.streakLocationCode) ?? country(round.countryCode));
      rounds.push(roundOf(i + 1, answer, guessPoint(guess),
        guess?.roundScoreInPoints ?? guess?.roundScore?.amount,
        guess?.distanceInMeters ?? guess?.distance?.meters?.amount));
    }
    const finished = String(json.state ?? '').toLowerCase() === 'finished';
    return {
      key: text(json.token) ?? '',
      kind: 'game',
      current: finished ? null : played - 1,
      rounds
    };
  }

  // The one guess a player made in round n, or null.
  function guessFor(player, n) {
    const list = (Array.isArray(player?.guesses) ? player.guesses : []).filter(g => g?.roundNumber === n);
    return list.length === 1 ? list[0] : null;
  }

  // GET game-server.geoguessr.com/api/duels/<id>. myPlayerId picks your own
  // guesses. Returns null when that is ambiguous (team duels, unknown id).
  function fromDuel(json, myPlayerId) {
    if (!isObject(json) || !Array.isArray(json.rounds) || !Array.isArray(json.teams) || !text(myPlayerId)) return null;
    if ([json, json.options, json.gameOptions].some(o => o?.isTeamDuels === true || o?.gameMode === 'TeamDuels')) return null;
    if (json.teams.some(team => !Array.isArray(team?.players) || team.players.length !== 1)) return null;
    const mine = json.teams.filter(team => team.players[0]?.playerId === myPlayerId);
    if (mine.length !== 1) return null;
    const me = mine[0].players[0];
    const players = json.teams.map(team => team.players[0]);
    const finished = String(json.status ?? '').toLowerCase() === 'finished';
    const reached = numeric(json.currentRoundNumber);

    const rounds = [];
    const seen = new Set();
    for (const round of json.rounds) {
      const n = round?.roundNumber;
      if (!Number.isInteger(n) || n < 1 || seen.has(n)) continue;
      seen.add(n);
      const guess = guessFor(me, n);
      // Played: someone guessed, or the game is over and the round was reached
      // (a round both players let time out has no guesses).
      const played = guess || players.some(p => guessFor(p, n)) || (finished && reached !== null && n <= reached);
      if (!played) continue;
      const panorama = isObject(round.panorama) ? round.panorama : {};
      const answer = answerOf(panorama, country(panorama.countryCode));
      rounds.push(roundOf(n, answer, guessPoint(guess), guess?.score, guess?.distance));
    }
    if (!rounds.length) return null;
    rounds.sort((a, b) => a.n - b.n);
    return {
      key: text(json.gameId) ?? '',
      kind: 'duel',
      current: finished ? null : rounds.length - 1,
      rounds
    };
  }

  const api = {decodePanoId, fromGame, fromDuel};
  globalThis.MeridianRoundData = api;
  if (typeof module !== 'undefined' && module?.exports) module.exports = api;
})();
