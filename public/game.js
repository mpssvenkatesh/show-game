// SHOW rules. Pure functions on a plain game object `g`.
// Race taps are written straight to g.taps by each player, so nobody waits for anyone else's write.
// They carry the pass number, so one that lands after its race is ignored.
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;
export const ROUNDS = [3, 5, 10]; // the host picks one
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
export const fourOf = (hand) => hand.find((k) => hand.filter((x) => x === k).length === 4);
export const hasFour = (hand) => fourOf(hand) !== undefined;

export function newGame(ids, rounds = 10) {
  const g = { order: ids, rounds: ROUNDS.includes(rounds) ? rounds : 10, round: 1, pass: 0, scores: Object.fromEntries(ids.map((id) => [id, 0])) };
  deal(g);
  return g;
}

function deal(g) {
  const kinds = shuffle([...ITEMS.keys()]).slice(0, g.order.length);
  do {
    const deck = shuffle(kinds.flatMap((k) => [k, k, k, k]));
    g.hands = Object.fromEntries(g.order.map((id, i) => [id, deck.slice(i * 4, i * 4 + 4)]));
  } while (Object.values(g.hands).some(hasFour));
  // The first turn moves round the table: whoever starts holds one chit fewer than the rest.
  const turn = g.order[(g.round - 1) % g.order.length];
  Object.assign(g, { phase: 'pass', pass: g.pass + 1, turn, last: null, taps: {}, shown: [], gained: {} });
}

// Firebase drops empty objects and arrays.
export function normalize(g) {
  g.rounds ||= 10; // games started before the host could choose
  g.taps ||= {};
  g.shown ||= [];
  g.gained ||= {};
}

export const nextTo = (g, id) => g.order[(g.order.indexOf(id) + 1) % g.order.length];

// On your turn, chit number i of your hand goes to the next player, who then has the turn.
export function passChit(g, id, pass, i) {
  if (g.phase !== 'pass' || g.pass !== pass || g.turn !== id || !(i in g.hands[id])) return false;
  const to = nextTo(g, id);
  g.hands[to].push(...g.hands[id].splice(i, 1));
  g.last = { from: id, to };
  g.turn = to;
  g.pass++;
  return null;
}

// Who is in, in order: the caller, then by the server's time of each tap. Settled once the race ends.
export function inOrder(g) {
  if (g.phase !== 'race') return g.shown;
  const [caller] = g.shown;
  const others = g.order.filter((id) => id !== caller && g.taps[id]?.pass === g.pass);
  return [caller, ...others.sort((a, b) => g.taps[a].t - g.taps[b].t)];
}

// Players the game is still waiting for.
export function waitingFor(g) {
  if (g.phase === 'pass') return [g.turn];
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

// Moves the game on without the players it waits for: passes for whoever has the turn, or ends the race.
// False if that already happened.
export function advance(g, phase, pass) {
  if (g.phase !== phase || g.pass !== pass) return false;
  if (phase === 'pass') return passChit(g, g.turn, pass, autoPick(g.hands[g.turn]));
  finish(g);
  return null;
}

// A chit the hand has fewest of, for players who are offline or skipped.
export function autoPick(hand) {
  const count = (k) => hand.filter((x) => x === k).length;
  const least = Math.min(...hand.map(count));
  return shuffle([...hand.keys()].filter((i) => count(hand[i]) === least))[0];
}

// SHOW earns one point per player in the game, each tap after it one less, and the last player 0.
function finish(g) {
  g.shown = inOrder(g);
  for (const id of g.order) {
    const at = g.shown.indexOf(id);
    g.gained[id] = at < 0 || at === g.order.length - 1 ? 0 : g.order.length - at;
    g.scores[id] += g.gained[id];
  }
  g.phase = g.round >= g.rounds ? 'over' : 'reveal';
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
