import assert from 'node:assert/strict';
import * as G from '../public/game.js';

const ids = (n) => Array.from({ length: n }, (_, i) => 'p' + i);
const total = (g) => Object.values(g.hands).flat().sort().join();
// Same trip Firebase makes: empty objects and arrays vanish.
const trip = (g) => { const c = JSON.parse(JSON.stringify(g, (k, v) => (v && typeof v === 'object' && !Object.keys(v).length ? undefined : v))); G.normalize(c); return c; };

let longest = 0;
for (let n = G.MIN_PLAYERS; n <= G.MAX_PLAYERS; n++) for (let t = 0; t < 100; t++) {
  let g = G.newGame(ids(n));
  while (g.phase !== 'over') {
    const start = total(g), first = g.pass;
    assert(!Object.values(g.hands).some(G.hasFour), 'nobody is dealt four');
    let who;
    while (!(who = g.order.find((id) => G.hasFour(g.hands[id])))) {
      for (const id of g.order) { const e = G.pick(g, id, g.pass, G.autoPick(g.hands[id])); assert.equal(e, null); g = trip(g); }
      assert.equal(total(g), start, 'no chit lost or copied');
      assert(g.pass - first < 5000, 'round ends');
    }
    longest = Math.max(longest, g.pass - first);
    const before = { ...g.scores };
    assert.equal(G.show(g, who), null);
    G.show(g, who); // double tap is harmless
    const rest = g.order.filter((id) => id !== who);
    for (const id of rest.slice(0, -1)) G.show(g, id);
    [who, ...rest].forEach((id, i, all) => assert.equal(g.scores[id] - before[id], i === all.length - 1 ? 0 : 10 - i));
    if (g.phase === 'reveal') { const r = g.round; G.nextRound(g, r); G.nextRound(g, r); assert.equal(g.round, r + 1); }
  }
  assert.equal(g.round, G.ROUNDS);
}

// Chits go to the next player, and the last player's goes to the first.
let g = G.newGame(ids(3));
g.hands = { p0: [0, 1, 1, 1], p1: [1, 2, 2, 2], p2: [2, 0, 0, 0] };
assert.match(G.show(g, 'p0'), /4 of the same/);
const pass = g.pass;
['p0', 'p1', 'p2'].forEach((id) => G.pick(g, id, pass, 0));
assert.deepEqual(g.hands, { p0: [2, 1, 1, 1], p1: [0, 2, 2, 2], p2: [1, 0, 0, 0] });
G.pick(g, 'p0', pass, 1); // late tap for the closed pass
assert.deepEqual(g.picks, {});
G.timeUp(g, 'pass', pass); // stale timer
assert.equal(g.pass, pass + 1);
G.timeUp(g, 'pass', g.pass);
assert.equal(g.pass, pass + 2);

// Everyone who misses the race gets nothing; leaving restarts or ends it.
g = G.newGame(ids(4));
g.hands.p1 = [5, 5, 5, 5];
G.show(g, 'p1'); G.timeUp(g, 'race', g.pass);
assert.deepEqual(g.scores, { p0: 0, p1: 10, p2: 0, p3: 0 });
G.nextRound(g, 1);
assert.equal(G.removePlayer(g, 'p0'), true);
assert.equal(new Set(Object.values(g.hands).flat()).size, 3);
assert.equal(G.removePlayer(g, 'p1'), false);
console.log('ok, longest round:', longest, 'passes');
