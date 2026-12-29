import assert from 'node:assert/strict';
import * as G from '../public/game.js';

const ids = (n) => Array.from({ length: n }, (_, i) => 'p' + i);
const total = (g) => Object.values(g.hands).flat().sort().join();
// Same trip Firebase makes: empty objects and arrays vanish.
const trip = (g) => { const c = JSON.parse(JSON.stringify(g, (k, v) => (v && typeof v === 'object' && !Object.keys(v).length ? undefined : v))); G.normalize(c); return c; };
const tap = (g, id, t, pass = g.pass) => { g.taps[id] = { pass, t }; };

assert(G.ITEMS.length >= G.MAX_PLAYERS);
const turns = {};
for (let n = G.MIN_PLAYERS; n <= G.MAX_PLAYERS; n++) for (let t = 0; t < 30; t++) {
  const rounds = G.ROUNDS[t % 3];
  let g = G.newGame(ids(n), rounds);
  while (g.phase !== 'over') {
    const start = total(g), first = g.pass;
    assert(!Object.values(g.hands).some(G.hasFour), 'nobody is dealt four');
    let who;
    while (!(who = g.order.find((id) => G.hasFour(g.hands[id])))) {
      const id = g.turn;
      assert.equal(G.passChit(g, id, g.pass, G.autoPick(g.hands[id])), null);
      assert.equal(g.turn, G.nextTo(g, id));
      g = trip(g);
      assert.equal(total(g), start, 'no chit lost or copied');
      assert(g.pass - first < 20000, 'round ends');
    }
    (turns[n] ||= []).push(g.pass - first);
    const before = { ...g.scores };
    assert.equal(G.show(g, who, 0), null);
    G.show(g, who, 1); // double tap is harmless
    const rest = g.order.filter((id) => id !== who).reverse();
    rest.slice(0, -1).forEach((id, i) => tap(g, id, 100 + i));
    assert.deepEqual(G.waitingFor(g), []);
    G.advance(g, 'race', g.pass);
    [who, ...rest].forEach((id, i, all) => assert.equal(g.scores[id] - before[id], i === all.length - 1 ? 0 : n - i));
    if (g.phase === 'reveal') { const r = g.round; G.nextRound(g, r); G.nextRound(g, r); assert.equal(g.round, r + 1); }
  }
  assert.equal(g.round, rounds);
}

// One at a time: the chit goes to the next player, then it is their turn. The last player passes to the first.
let g = G.newGame(ids(3));
g.hands = { p0: [0, 1, 1, 1], p1: [1, 2, 2, 2], p2: [2, 0, 0, 0] };
assert.match(G.show(g, 'p0'), /4 of the same/);
const pass = g.pass;
assert.equal(G.passChit(g, 'p1', pass, 0), false); // not their turn
assert.equal(G.passChit(g, 'p0', pass, 4), false); // no such chit
G.passChit(g, 'p0', pass, 0);
assert.equal(G.passChit(g, 'p0', pass, 0), false); // double tap
assert.deepEqual(g.hands, { p0: [1, 1, 1], p1: [1, 2, 2, 2, 0], p2: [2, 0, 0, 0] });
G.passChit(g, 'p1', g.pass, 0);
assert.equal(G.fourOf([2, 0, 0, 0, 0]), 0); // the odd chit can come first
assert(!G.hasFour(g.hands.p0) && G.hasFour([2, 1, 1, 1, 1]));
assert.equal(G.advance(g, 'pass', pass), false); // skip pressed for an older turn
G.passChit(g, 'p2', g.pass, 4);
assert.equal(g.turn, 'p0');
assert.equal(G.show(g, 'p0'), null); // four in hand on their own turn
assert.deepEqual(g.shown, ['p0']);
g = G.newGame(ids(3)); G.advance(g, 'pass', g.pass); assert.equal(g.turn, 'p1'); // skipped

// The race: server time decides, late taps from an older round and missing taps earn nothing.
g = G.newGame(ids(5));
g.hands.p1 = [5, 5, 5, 5];
G.show(g, 'p1');
tap(g, 'p3', 20); tap(g, 'p0', 30); tap(g, 'p2', 10, g.pass - 1);
assert.deepEqual(G.waitingFor(g), ['p2', 'p4']);
G.advance(g, 'race', g.pass);
assert.deepEqual(g.scores, { p0: 3, p1: 5, p2: 0, p3: 4, p4: 0 });

// Leaving restarts the round, or ends the game below three players.
G.nextRound(g, 1);
assert.equal(g.turn, 'p1'); // the first turn moves on each round
assert.equal(G.removePlayer(g, 'p0'), true);
assert.equal(new Set(Object.values(g.hands).flat()).size, 4);
g.hands.p1 = [5, 5, 5, 5]; G.show(g, 'p1');
G.removePlayer(g, 'p4');
assert.equal(g.phase, 'race');
G.removePlayer(g, 'p1'); // two left
assert.equal(G.removePlayer(G.newGame(ids(3)), 'p1'), false);
assert.equal(G.newGame(ids(3), 999).rounds, 10);
const old = G.newGame(ids(3)); delete old.rounds; G.normalize(old); assert.equal(old.rounds, 10); // started before this version
console.log('ok, usual turns per round:', Object.entries(turns).map(([n, t]) => `${n}p ${t.sort((a, b) => a - b)[t.length >> 1]}`).join(', '));
