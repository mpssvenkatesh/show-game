// SHOW rules. Pure functions on a plain game object `g`; each returns an error text or null.
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 10;
export const ROUNDS = 10;
export const WIN_POINTS = 10;
export const ITEMS = [
  ['🥭', 'Mango'], ['🦁', 'Lion'], ['🚂', 'Train'], ['🌙', 'Moon'], ['🪁', 'Kite'],
  ['🥥', 'Coconut'], ['🐘', 'Elephant'], ['🏏', 'Cricket'], ['🌻', 'Sunflower'], ['👑', 'Crown'],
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
  Object.assign(g, { phase: 'pass', pass: g.pass + 1, picks: {}, got: {}, shown: [] });
}

// Firebase drops empty objects and arrays.
export function normalize(g) {
  g.picks ||= {};
  g.got ||= {};
  g.shown ||= [];
}

export function pick(g, id, pass, i) {
  if (g.phase !== 'pass' || g.pass !== pass) return null; // the pass closed just before this tap
  if (!g.hands[id] || ![0, 1, 2, 3].includes(i)) return 'Pick one of your chits.';
  g.picks[id] = i;
  if (g.order.every((p) => p in g.picks)) moveChits(g);
  return null;
}

function moveChits(g) {
  const sent = g.order.map((id) => g.hands[id][g.picks[id]]);
  g.got = {};
  g.order.forEach((id, i) => {
    g.hands[id][g.picks[id]] = sent[(i || g.order.length) - 1];
    g.got[id] = g.picks[id];
  });
  g.picks = {};
  g.pass++;
}

// A chit the hand has fewest of, for players who ran out of time.
export function autoPick(hand) {
  const count = (k) => hand.filter((x) => x === k).length;
  const least = Math.min(...hand.map(count));
  return shuffle([0, 1, 2, 3].filter((i) => count(hand[i]) === least))[0];
}

export function show(g, id) {
  if (g.phase === 'pass') {
    if (!hasFour(g.hands[id])) return 'You need 4 of the same to call SHOW.';
    g.phase = 'race';
    g.shown = [id];
  } else if (g.phase === 'race' && !g.shown.includes(id)) {
    g.shown.push(id);
    if (g.shown.length >= g.order.length - 1) finish(g);
  }
  return null;
}

// 10 for SHOW, then 9, 8, 7... in tapping order; 0 for anyone who did not make it.
export const points = (g, id) => (g.shown.includes(id) ? WIN_POINTS - g.shown.indexOf(id) : 0);

function finish(g) {
  for (const id of g.order) g.scores[id] += points(g, id);
  g.phase = g.round >= ROUNDS ? 'over' : 'reveal';
}

export function timeUp(g, phase, pass) {
  if (g.phase !== phase || g.pass !== pass) return null;
  if (phase === 'pass') {
    for (const id of g.order) if (!(id in g.picks)) g.picks[id] = autoPick(g.hands[id]);
    moveChits(g);
  } else if (phase === 'race') finish(g);
  return null;
}

export function nextRound(g, round) {
  if (g.phase !== 'reveal' || g.round !== round) return null; // someone else already tapped Next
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
  else if (g.phase === 'race') {
    g.shown = g.shown.filter((p) => p !== id);
    if (g.shown.length >= g.order.length - 1) finish(g);
  }
  return true;
}
