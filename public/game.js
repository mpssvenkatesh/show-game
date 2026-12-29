// SHOW rules. Pure functions on a plain game object `g`.
// Picks and race taps are written straight to g.picks / g.taps by each player, so nobody waits for
// anyone else's write. Both carry the pass number, so one that lands late is ignored.
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;
export const ROUNDS = 10;
// One kind per player, so at least MAX_PLAYERS of them. Colours and shapes are in app.js, same order.
export const ITEMS = [
  ['🍓', 'Strawberry'], ['🦁', 'Lion'], ['🚂', 'Train'], ['🌙', 'Moon'], ['🪁', 'Kite'],
  ['🥥', 'Coconut'], ['🐘', 'Elephant'], ['🏏', 'Cricket'], ['🌻', 'Sunflower'], ['👑', 'Crown'],
  ['🦚', 'Peacock'], ['🚀', 'Rocket'], ['🍕', 'Pizza'], ['🐸', 'Frog'], ['🎸', 'Guitar'],
  ['🐟', 'Fish'], ['☂️', 'Umbrella'], ['🔔', 'Bell'], ['🍉', 'Melon'], ['🌵', 'Cactus'],
];

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export const hasFour = (hand) => hand.every((k) => k === hand[0]);

export function newGame(ids) {
  const g = { order: ids, round: 1, pass: 0, scores: Object.fromEntries(ids.map((id) => [id, 0])) };
  deal(g);
  return g;
}

function deal(g) {
  const kinds = shuffle([...ITEMS.keys()]).slice(0, g.order.length);
  do {
    const deck = shuffle(kinds.flatMap((k) => [k, k, k, k]));
    g.hands = Object.fromEntries(g.order.map((id, i) => [id, deck.slice(i * 4, i * 4 + 4)]));
  } while (Object.values(g.hands).some(hasFour));
  Object.assign(g, { phase: 'pass', pass: g.pass + 1, picks: {}, got: {}, taps: {}, shown: [], gained: {} });
}

// Firebase drops empty objects and arrays.
export function normalize(g) {
  g.picks ||= {};
  g.got ||= {};
  g.taps ||= {};
  g.shown ||= [];
  g.gained ||= {};
}

export const hasPicked = (g, id) => g.picks[id]?.pass === g.pass;

// Who is in, in order: the caller, then by the server's time of each tap. Settled once the race ends.
export function inOrder(g) {
  if (g.phase !== 'race') return g.shown;
  const [caller] = g.shown;
  const others = g.order.filter((id) => id !== caller && g.taps[id]?.pass === g.pass);
  return [caller, ...others.sort((a, b) => g.taps[a].t - g.taps[b].t)];
}

// Players the game is still waiting for.
export function waitingFor(g) {
  if (g.phase === 'pass') return g.order.filter((id) => !hasPicked(g, id));
  if (g.phase !== 'race') return [];
  const left = g.order.filter((id) => !inOrder(g).includes(id));
  return left.length > 1 ? left : []; // the last one is last, no need to wait
}

// Returns an error text or null. `now` is the time stored if someone else called a moment earlier.
export function show(g, id, now) {
  if (g.phase === 'pass') {
    if (!hasFour(g.hands[id])) return 'You need 4 of the same to call SHOW.';
    g.phase = 'race';
    g.shown = [id];
  } else if (g.phase === 'race' && !inOrder(g).includes(id)) g.taps[id] = { pass: g.pass, t: now };
  return null;
}

// Ends the pass or the race, because everyone is in or time is up. False if someone already did.
export function advance(g, phase, pass) {
  if (g.phase !== phase || g.pass !== pass) return false;
  if (phase === 'pass') moveChits(g); else finish(g);
  return null;
}

function moveChits(g) {
  const at = Object.fromEntries(g.order.map((id) => [id, hasPicked(g, id) ? g.picks[id].i : autoPick(g.hands[id])]));
  const sent = g.order.map((id) => g.hands[id][at[id]]);
  g.order.forEach((id, i) => { g.hands[id][at[id]] = sent[(i || g.order.length) - 1]; });
  g.got = at;
  g.picks = {};
  g.pass++;
}

// A chit the hand has fewest of, for players who ran out of time.
export function autoPick(hand) {
  const count = (k) => hand.filter((x) => x === k).length;
  const least = Math.min(...hand.map(count));
  return shuffle([0, 1, 2, 3].filter((i) => count(hand[i]) === least))[0];
}

// SHOW earns one point per player in the game, each tap after it one less, and the last player 0.
function finish(g) {
  g.shown = inOrder(g);
  for (const id of g.order) {
    const at = g.shown.indexOf(id);
    g.gained[id] = at < 0 || at === g.order.length - 1 ? 0 : g.order.length - at;
    g.scores[id] += g.gained[id];
  }
  g.phase = g.round >= ROUNDS ? 'over' : 'reveal';
}

export function nextRound(g, round) {
  if (g.phase !== 'reveal' || g.round !== round) return false; // someone else already tapped Next
  g.round++;
  deal(g);
  return null;
}

// Returns false when too few players are left to go on.
export function removePlayer(g, id) {
  g.order = g.order.filter((p) => p !== id);
  if (g.phase === 'over') return g.order.length > 0;
  if (g.order.length < MIN_PLAYERS) return false;
  delete g.scores[id];
  if (g.phase === 'pass' || (g.phase === 'race' && g.shown[0] === id)) deal(g); // their chits are gone, so start the round again
  return true;
}
