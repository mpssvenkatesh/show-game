import * as G from './game.js';
import { firebaseConfig } from './firebase-config.js';

const PASS_MS = 15000, RACE_MS = 6000, OFFLINE_MS = 2000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Kept per tab, so a reload keeps your seat.
const me = sessionStorage.getItem('show-id') || 'p' + Math.random().toString(36).slice(2, 10);
sessionStorage.setItem('show-id', me);
$('name').value = localStorage.getItem('show-name') || '';

let fb = null; // Firebase functions once loaded
let conn = null; // { code, ref, stop } while in a room
let room = null; // latest room snapshot

function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($('toast').hidden = true), 2600);
}

/* ---------- Rooms ---------- */
async function loadFirebase() {
  if (fb) return fb;
  if (!firebaseConfig.apiKey) throw new Error('The game is not connected to its database yet.');
  const [app, db] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js'),
  ]);
  return (fb = { ...db, db: db.getDatabase(app.initializeApp(firebaseConfig)) });
}
function normalize(r) {
  if (!r) return r;
  r.players ||= {};
  r.presence ||= {};
  if (r.game) G.normalize(r.game);
  return r;
}
const byJoined = (r) => Object.keys(r.players).sort((a, b) => r.players[a].joined - r.players[b].joined);
// If the host drops out, anyone still here can run the room.
const isHost = (r) => r.host === me || !r.presence[r.host];

// fn edits the room and returns an error text, or null to save.
async function transact(ref, fn) {
  let err = null;
  try {
    await fb.runTransaction(ref, (r) => {
      err = null;
      if (!r) return r; // empty local cache: Firebase retries with the server value
      err = fn(normalize(r));
      if (err) return undefined;
      return Object.keys(r.players).length ? r : null;
    });
  } catch (e) {
    console.error(e);
    err = 'Connection problem. Try again.';
  }
  if (err) toast(err);
  return err;
}
const act = (fn) => conn && transact(conn.ref, fn);

function readName() {
  const name = $('name').value.trim();
  if (!name) { toast('Enter your name first.'); $('name').focus(); return null; }
  localStorage.setItem('show-name', name);
  return name;
}

async function createRoom() {
  const name = readName();
  if (!name) return;
  await loadFirebase();
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let tries = 0; tries < 5; tries++) {
    const code = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join('');
    const res = await fb.runTransaction(fb.ref(fb.db, `rooms/${code}`), (r) =>
      r ? undefined : { host: me, created: Date.now(), players: { [me]: { name, joined: Date.now() } }, presence: { [me]: true } });
    if (res.committed) return enter(code);
  }
  toast('Could not create a room, try again.');
}

async function joinRoom(code) {
  const name = readName();
  if (!name) return;
  code = code.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return toast('Room codes are 4 letters.');
  await loadFirebase();
  const ref = fb.ref(fb.db, `rooms/${code}`);
  const err = await transact(ref, (r) => {
    if (!r.players[me]) {
      if (r.game) return 'That game has already started. Ask them to let you in after it ends.';
      if (Object.keys(r.players).length >= G.MAX_PLAYERS) return `Room is full (${G.MAX_PLAYERS} players).`;
      r.players[me] = { name, joined: Date.now() };
    }
    r.presence[me] = true;
    return null;
  });
  if (err) return;
  if (!(await fb.get(fb.ref(fb.db, `rooms/${code}/players/${me}`))).exists()) return toast('No room with that code.');
  enter(code);
}

function enter(code) {
  const ref = fb.ref(fb.db, `rooms/${code}`);
  const presence = fb.ref(fb.db, `rooms/${code}/presence/${me}`);
  history.replaceState(null, '', `?room=${code}`);
  sessionStorage.setItem('show-room', code);
  const stopRoom = fb.onValue(ref, (snap) => {
    room = normalize(snap.val());
    if (!room?.players[me]) return goHome('You are no longer in that room.');
    render();
  });
  const stopInfo = fb.onValue(fb.ref(fb.db, '.info/connected'), (s) => {
    if (!s.val()) return;
    fb.onDisconnect(presence).remove();
    fb.set(presence, true).catch(console.error);
  });
  conn = { code, ref, stop() { stopRoom(); stopInfo(); fb.onDisconnect(presence).cancel(); } };
}

function goHome(msg) {
  conn?.stop();
  conn = room = null;
  sessionStorage.removeItem('show-room');
  history.replaceState(null, '', location.pathname);
  render();
  if (msg) toast(msg);
}

function removeFrom(r, id) {
  if (!r.players[id]) return null;
  delete r.players[id];
  delete r.presence[id];
  if (r.game?.order.includes(id) && !G.removePlayer(r.game, id)) r.game = null;
  if (r.host === id) r.host = byJoined(r)[0] || null;
  return null;
}
function leave() {
  const { ref } = conn;
  goHome();
  transact(ref, (r) => removeFrom(r, me));
}

/* ---------- Screen ---------- */
for (let i = 0; i < 4; i++) {
  const b = document.createElement('button');
  b.className = 'chit';
  b.onclick = () => { const { pass } = room.game; act((r) => (r.game ? G.pick(r.game, me, pass, i) : null)); };
  $('hand').append(b);
}

function render() {
  const g = room?.game;
  $('home').hidden = !!room;
  $('lobby').hidden = !room || !!g;
  $('game').hidden = !g;
  runTimer(g);
  if (!room) return;
  if (g) renderGame(g); else renderLobby();
}

const kickHTML = (id) => (id !== me && isHost(room) ? `<button data-kick="${id}" aria-label="Remove ${esc(room.players[id].name)}">Remove</button>` : '');

function renderLobby() {
  const ids = byJoined(room), missing = G.MIN_PLAYERS - ids.length;
  $('roomcode').textContent = conn?.code ?? sessionStorage.getItem('show-room');
  $('lobbyplayers').innerHTML = ids.map((id) => `<li class="${id === me ? 'me' : ''} ${room.presence[id] ? '' : 'off'}">
    <span class="who">${esc(room.players[id].name)}</span><span class="note">${id === room.host ? 'Host' : room.presence[id] ? '' : 'Offline'}</span>${kickHTML(id)}</li>`).join('');
  $('lobbyhint').textContent = missing > 0 ? `Share the code with friends. You need ${missing} more to start.`
    : isHost(room) ? 'Start when everyone is in.' : `Waiting for ${room.players[room.host].name} to start.`;
  $('start').hidden = !isHost(room);
  $('start').disabled = missing > 0;
}

function renderGame(g) {
  const nameOf = (id) => room.players[id]?.name ?? 'Someone';
  const mine = g.hands[me], four = G.hasFour(mine), ended = g.phase === 'reveal' || g.phase === 'over';
  const ids = ended ? [...g.order].sort((a, b) => g.scores[b] - g.scores[a]) : g.order;
  const note = (id) => {
    const at = g.shown.indexOf(id);
    if (ended) return `${at === 0 ? 'Called SHOW' : at > 0 ? `Tapped ${at + 1}` : 'Last'}, +${G.points(g, id)}`;
    if (g.phase !== 'pass') return at === 0 ? 'Called SHOW' : at > 0 ? `Tapped ${at + 1}` : 'Not yet';
    return id in g.picks ? 'Ready' : room.presence[id] ? 'Choosing' : 'Offline';
  };
  const over = g.phase === 'over';
  const rank = (id) => 1 + g.order.filter((p) => g.scores[p] > g.scores[id]).length; // equal scores share a place
  $('round').textContent = over ? 'Game over' : `Round ${g.round} of ${G.ROUNDS}`;
  if (over && !$('game').classList.contains('over')) confetti();
  $('game').classList.toggle('over', over);
  $('podium').hidden = !over;
  if (over) $('podium').innerHTML = [ids[1], ids[0], ids[2]].filter(Boolean).map((id) =>
    `<div class="pod"><div>${esc(nameOf(id))}</div><small>${g.scores[id]} points</small><div class="block r${rank(id)}">${rank(id)}</div></div>`).join('');
  $('players').innerHTML = ids.map((id) => `<li class="${id === me ? 'me' : ''} ${room.presence[id] ? '' : 'off'}">
    ${ended ? `<span class="rank">${rank(id)}</span>` : ''}<span class="who">${esc(nameOf(id))}</span><span class="note">${note(id)}</span>${room.presence[id] ? '' : kickHTML(id)}<b>${g.scores[id]}</b></li>`).join('');

  const to = nameOf(g.order[(g.order.indexOf(me) + 1) % g.order.length]);
  const [caller] = g.shown, set = caller && G.ITEMS[g.hands[caller][0]];
  let status;
  if (g.phase === 'pass') status = four ? 'You have four! Tap SHOW!' : me in g.picks ? `Waiting for the others. You can still change your chit.` : `Choose a chit to pass to ${to}.`;
  else if (g.phase === 'race') status = g.shown.includes(me) ? 'You are in! Waiting for the last hand.' : `${nameOf(caller)} called SHOW! Tap now!`;
  else if (g.phase === 'reveal') status = `${nameOf(caller)} had four ${set[0]} ${set[1]}.`;
  else {
    const best = ids.filter((id) => g.scores[id] === g.scores[ids[0]]);
    status = best.length > 1 ? `It's a tie: ${best.map(nameOf).join(' and ')}!` : `${nameOf(best[0])} wins the game!`;
  }
  if ($('status').textContent !== status) $('status').textContent = status;

  // The buttons stay in place across updates, so a tap is never lost to a redraw.
  [...$('hand').children].forEach((b, i) => {
    const [emoji, word] = G.ITEMS[mine[i]];
    const isNew = g.got[me] === i, key = `${g.round}/${g.pass}/${mine[i]}`;
    if (b.dataset.key !== key) {
      b.dataset.key = key;
      b.innerHTML = `<span>${emoji}</span><small>${word}</small>`;
      b.classList.remove('new');
      if (isNew) { void b.offsetWidth; b.classList.add('new'); }
    }
    b.setAttribute('aria-pressed', g.phase === 'pass' && g.picks[me] === i);
    b.disabled = g.phase !== 'pass';
  });

  const mustTap = g.phase === 'race' && !g.shown.includes(me);
  $('show').hidden = ended;
  $('show').disabled = g.phase === 'race' && !mustTap;
  $('show').textContent = g.phase === 'race' ? 'TAP!' : 'SHOW';
  $('show').classList.toggle('go', mustTap || (g.phase === 'pass' && four));
  $('next').hidden = !ended || (g.phase === 'over' && !isHost(room));
  $('next').textContent = over ? 'Play again' : g.round === G.ROUNDS - 1 ? 'Last round' : 'Next round';
}

function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#ff5a3c', '#ffd23f', '#fff6df', '#4fc3a1', '#6bb8ff'];
  for (let i = 0; i < 80; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};animation-duration:${2 + Math.random() * 2.5}s;animation-delay:${Math.random() * 0.8}s`;
    setTimeout(() => c.remove(), 5500);
    document.body.append(c);
  }
}

// Every player's screen runs the clock; timeUp ignores all but the first to report.
function runTimer(g) {
  const running = g && (g.phase === 'pass' || g.phase === 'race');
  const waiting = running ? g.order.filter((id) => (g.phase === 'pass' ? !(id in g.picks) : !g.shown.includes(id))) : [];
  const offline = waiting.length > 0 && waiting.every((id) => !room.presence[id]);
  const key = running ? `${g.phase}/${g.round}/${g.pass}/${offline}` : '';
  if (runTimer.key === key) return;
  runTimer.key = key;
  clearTimeout(runTimer.t);
  $('timer').style.visibility = running ? 'visible' : 'hidden';
  if (!running) return;
  const ms = offline ? OFFLINE_MS : g.phase === 'pass' ? PASS_MS : RACE_MS, { phase, pass } = g;
  const bar = $('timer').firstElementChild;
  bar.style.animation = 'none';
  void bar.offsetWidth;
  bar.style.animation = `drain ${ms}ms linear forwards`;
  if (phase === 'race' && !g.shown.includes(me)) navigator.vibrate?.(200);
  runTimer.t = setTimeout(() => act((r) => (r.game ? G.timeUp(r.game, phase, pass) : null)), ms);
}

/* ---------- Buttons ---------- */
// Loading Firebase or the network can fail; say so instead of doing nothing.
const guard = (fn) => async (e) => {
  try { await fn(e); } catch (err) { console.error(err); toast(firebaseConfig.apiKey ? 'Connection problem. Try again.' : err.message); }
};
const once = (btn, fn) => guard(async () => { btn.disabled = true; try { await fn(); } finally { btn.disabled = false; } });
const joinBtn = $('joinform').querySelector('.row .btn');
const join = once(joinBtn, () => joinRoom($('code').value));
$('create').onclick = once($('create'), createRoom);
$('joinform').onsubmit = (e) => { e.preventDefault(); if (!joinBtn.disabled) join(); };
$('share').onclick = async () => {
  try {
    if (navigator.share) await navigator.share({ title: 'SHOW', text: `Join my SHOW room: ${conn.code}`, url: location.href });
    else { await navigator.clipboard.writeText(location.href); toast('Link copied.'); }
  } catch (e) { if (e.name !== 'AbortError') toast(`Send your friends the code ${conn.code}.`); }
};
$('start').onclick = () => act((r) => {
  if (r.game) return null;
  if (!isHost(r)) return 'Only the host can start.';
  const ids = byJoined(r);
  if (ids.length < G.MIN_PLAYERS) return `You need at least ${G.MIN_PLAYERS} players.`;
  r.game = G.newGame(ids);
  return null;
});
$('show').onclick = () => act((r) => (r.game ? G.show(r.game, me) : null));
$('next').onclick = () => {
  const { round, phase } = room.game;
  act((r) => {
    if (r.game?.phase !== phase) return null;
    if (phase === 'over') r.game = null; // back to the lobby, where new friends can join
    else G.nextRound(r.game, round);
    return null;
  });
};
document.querySelectorAll('.leave').forEach((b) => (b.onclick = leave));
document.addEventListener('click', (e) => {
  const id = e.target.dataset?.kick;
  if (id) act((r) => (isHost(r) ? removeFrom(r, id) : 'Only the host can remove players.'));
});

const invited = new URLSearchParams(location.search).get('room');
if (invited) {
  $('code').value = invited.slice(0, 4).toUpperCase();
  if (sessionStorage.getItem('show-room') === invited) join();
}
