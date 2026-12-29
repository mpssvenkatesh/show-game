import assert from 'node:assert/strict';
import * as G from '../public/game.js';

const ids = (n) => Array.from({ length: n }, (_, i) => 'p' + i);
const total = (g) => Object.values(g.hands).flat().sort().join();
// Same trip Firebase makes: empty objects and arrays vanish.
const trip = (g) => { const c = JSON.parse(JSON.stringify(g, (k, v) => (v && typeof v === 'object' && !Object.keys(v).length ? undefined : v))); G.normalize(c); return c; };
const pick = (g, id, i, pass = g.pass) => { g.picks[id] = { pass, i }; };
const tap = (g, id, t, pass = g.pass) => { g.taps[id] = { pass, t }; };

assert(G.ITEMS.length >= G.MAX_PLAYERS);
let longest = 0;
for (let n = G.MIN_PLAYERS; n <= G.MAX_PLAYERS; n++) for (let t = 0; t < 30; t++) {
  let g = G.newGame(ids(n));
  while (g.phase !== 'over') {
    const start = total(g), first = g.pass;
    assert(!Object.values(g.hands).some(G.hasFour), 'nobody is dealt four');
    let who;
    while (!(who = g.order.find((id) => G.hasFour(g.hands[id])))) {
      for (const id of g.order) pick(g, id, G.autoPick(g.hands[id]));
      assert.deepEqual(G.waitingFor(g), []);
      G.advance(g, 'pass', g.pass);
      g = trip(g);
      assert.equal(total(g), start, 'no chit lost or copied');
      assert(g.pass - first < 5000, 'round ends');
    }
    longest = Math.max(longest, g.pass - first);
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
  assert.equal(g.round, G.ROUNDS);
}

// Chits go to the next player, and the last player's goes to the first.
let g = G.newGame(ids(3));
g.hands = { p0: [0, 1, 1, 1], p1: [1, 2, 2, 2], p2: [2, 0, 0, 0] };
assert.match(G.show(g, 'p0'), /4 of the same/);
const pass = g.pass;
['p0', 'p1'].forEach((id) => pick(g, id, 0));
assert.deepEqual(G.waitingFor(g), ['p2']);
pick(g, 'p2', 0);
G.advance(g, 'pass', pass);
assert.deepEqual(g.hands, { p0: [2, 1, 1, 1], p1: [0, 2, 2, 2], p2: [1, 0, 0, 0] });
pick(g, 'p0', 1, pass); // a pick that lands after its pass closed
assert.equal(G.waitingFor(g).length, 3);
assert.equal(G.advance(g, 'pass', pass), false); // stale timer
assert.equal(g.pass, pass + 1);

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
assert.equal(G.removePlayer(g, 'p0'), true);
assert.equal(new Set(Object.values(g.hands).flat()).size, 4);
g.hands.p1 = [5, 5, 5, 5]; G.show(g, 'p1');
G.removePlayer(g, 'p4');
assert.equal(g.phase, 'race');
G.removePlayer(g, 'p1'); // two left
assert.equal(G.removePlayer(G.newGame(ids(3)), 'p1'), false);
console.log('ok, longest round:', longest, 'passes');
