const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/round-data.js');

const hex = s => Buffer.from(s).toString('hex');
const PANO = 'Xk3dQ9vR2mPz_Ab-CdEfGh';

function classic(overrides = {}) {
  return {
    token: 'GameToken123',
    state: 'started',
    round: 2,
    rounds: [
      {lat: -33.86, lng: 151.21, panoId: hex(PANO), heading: 90, pitch: 2, zoom: 0, streakLocationCode: 'au'},
      {lat: 59.33, lng: 18.07, panoId: 'plainPanoId_0123456789', heading: 10, pitch: 0, zoom: 1, countryCode: 'se'}
    ],
    player: {guesses: [
      {lat: -34.9, lng: 138.6, roundScoreInPoints: 3912, distanceInMeters: 1163000, timedOut: false}
    ]},
    ...overrides
  };
}

test('decodePanoId decodes hex ids and keeps the rest', () => {
  assert.equal(R.decodePanoId(hex(PANO)), PANO);
  assert.equal(R.decodePanoId(PANO), PANO);
  assert.equal(R.decodePanoId('abcdef0123456789abcdef'), 'abcdef0123456789abcdef'); // hex-looking, decodes to junk
  assert.equal(R.decodePanoId('abc'), 'abc');
  assert.equal(R.decodePanoId(''), null);
  assert.equal(R.decodePanoId(null), null);
});

test('classic game: only guessed rounds, the next location is left out', () => {
  const set = R.fromGame(classic());
  assert.deepEqual(set, {
    key: 'GameToken123', kind: 'game', current: 0,
    rounds: [{
      n: 1,
      answer: {lat: -33.86, lng: 151.21, panoId: PANO, heading: 90, pitch: 2, zoom: 0, country: 'AU'},
      guess: {lat: -34.9, lng: 138.6},
      score: 3912, distance: 1163000
    }]
  });
});

test('challenge game on its summary: all rounds, current is null', () => {
  const game = classic({state: 'finished', type: 'challenge', player: {guesses: [
    {lat: -34.9, lng: 138.6, roundScore: {amount: '3912'}, distance: {meters: {amount: '1163000'}}},
    {lat: 60, lng: 18, roundScoreInPoints: 4800}
  ]}});
  const set = R.fromGame(game);
  assert.equal(set.current, null);
  assert.equal(set.rounds.length, 2);
  assert.equal(set.rounds[0].score, 3912);
  assert.equal(set.rounds[0].distance, 1163000);
  assert.equal(set.rounds[1].answer.country, 'SE');
  assert.equal(set.rounds[1].answer.panoId, 'plainPanoId_0123456789');
  // Distance computed from the points when the response leaves it out.
  assert.ok(Math.abs(set.rounds[1].distance - 74800) < 500, String(set.rounds[1].distance));
});

test('timeout without a pin has no guess and no distance', () => {
  const set = R.fromGame(classic({player: {guesses: [
    {lat: 0, lng: 0, timedOut: true, timedOutWithGuess: false, roundScoreInPoints: 0, distanceInMeters: 0}
  ]}}));
  assert.equal(set.rounds[0].guess, null);
  assert.equal(set.rounds[0].distance, null);
  assert.equal(set.rounds[0].score, 0);
  const withPin = R.fromGame(classic({player: {guesses: [
    {lat: -30, lng: 150, timedOut: true, timedOutWithGuess: true, roundScoreInPoints: 2000}
  ]}}));
  assert.deepEqual(withPin.rounds[0].guess, {lat: -30, lng: 150});
});

test('missing coordinates keep the round with null answer coordinates', () => {
  const set = R.fromGame({rounds: [{countryCode: 'au'}, {countryCode: 'DE'}], player: {guesses: [{}]}});
  assert.equal(set.rounds.length, 1);
  assert.deepEqual(set.rounds[0].answer, {lat: null, lng: null, panoId: null, heading: null, pitch: null, zoom: null, country: 'AU'});
  assert.equal(set.rounds[0].guess, null);
  assert.equal(set.rounds[0].score, null);
});

test('games without guesses or rounds give null', () => {
  assert.equal(R.fromGame({rounds: [{lat: 1, lng: 1}], player: {guesses: []}}), null);
  assert.equal(R.fromGame({player: {guesses: [{}]}}), null);
  assert.equal(R.fromGame(null), null);
  assert.equal(R.fromGame('x'), null);
});

function duel(overrides = {}) {
  const round = (n, lat, lng, code) => ({roundNumber: n, panorama: {lat, lng, panoId: hex(PANO), heading: 1, pitch: 0, zoom: 0, countryCode: code}});
  return {
    gameId: 'DuelId-abc',
    status: 'Finished',
    currentRoundNumber: 3,
    rounds: [round(1, 48.85, 2.35, 'fr'), round(2, 35.68, 139.69, 'jp'), round(3, -1.29, 36.82, 'ke'), round(4, 0, 0, 'xx')],
    teams: [
      {players: [{playerId: 'me', guesses: [
        {roundNumber: 1, lat: 48.0, lng: 2.0, score: 4500, distance: 95000},
        {roundNumber: 2, lat: 37.0, lng: 127.0, score: 1200, distance: 1150000}
      ]}]},
      {players: [{playerId: 'them', guesses: [
        {roundNumber: 1, lat: 50.0, lng: 4.0, score: 4000, distance: 180000},
        {roundNumber: 2, lat: 35.0, lng: 135.0, score: 4100, distance: 400000},
        {roundNumber: 3, lat: 0, lng: 37, score: 4900, distance: 140000}
      ]}]}
    ],
    ...overrides
  };
}

test('duel summary: your guesses; a round you missed has no guess; unplayed rounds left out', () => {
  const set = R.fromDuel(duel(), 'me');
  assert.equal(set.key, 'DuelId-abc');
  assert.equal(set.kind, 'duel');
  assert.equal(set.current, null);
  assert.deepEqual(set.rounds.map(r => r.n), [1, 2, 3]);
  assert.deepEqual(set.rounds[0].guess, {lat: 48, lng: 2});
  assert.equal(set.rounds[0].score, 4500);
  assert.equal(set.rounds[0].answer.panoId, PANO);
  assert.equal(set.rounds[1].answer.country, 'JP');
  assert.equal(set.rounds[2].guess, null);
  assert.equal(set.rounds[2].score, null);
  assert.equal(set.rounds[2].distance, null);
  const other = R.fromDuel(duel(), 'them');
  assert.equal(other.rounds[2].score, 4900);
});

test('a duel still running stops at the last guessed round', () => {
  const set = R.fromDuel(duel({status: 'Ongoing', currentRoundNumber: 4}), 'me');
  assert.deepEqual(set.rounds.map(r => r.n), [1, 2, 3]);
  assert.equal(set.current, 2);
});

test('duel: unknown or ambiguous player gives null', () => {
  assert.equal(R.fromDuel(duel(), 'nobody'), null);
  assert.equal(R.fromDuel(duel(), ''), null);
  assert.equal(R.fromDuel(duel(), null), null);
  const team = duel();
  team.teams[0].players.push({playerId: 'mate', guesses: []});
  assert.equal(R.fromDuel(team, 'me'), null);
  assert.equal(R.fromDuel(duel({options: {isTeamDuels: true}}), 'me'), null);
  const same = duel();
  same.teams[1].players[0].playerId = 'me';
  assert.equal(R.fromDuel(same, 'me'), null);
  assert.equal(R.fromDuel({gameId: 'x'}, 'me'), null);
});
