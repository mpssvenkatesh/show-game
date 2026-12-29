import * as G from './game.js';
import { firebaseConfig } from './firebase-config.js';

const PASS_MS = 30000, RACE_MS = 10000, OFFLINE_MS = 2000;
// Shapes behind the picture on a chit.
const LEAF = 'inset(3% round 50% 12%)';
const HEXAGON = 'polygon(25% 4%, 75% 4%, 100% 50%, 75% 96%, 25% 96%, 0 50%)';
const SQUARE = 'inset(6% round 20%)';
const CIRCLE = 'circle(48%)';
const DIAMOND = 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)';
const OCTAGON = 'polygon(30% 3%, 70% 3%, 97% 30%, 97% 70%, 70% 97%, 30% 97%, 3% 70%, 3% 30%)';
const ARCH = 'inset(3% 6% round 50% 50% 12% 12%)';
const SHIELD = 'polygon(4% 4%, 96% 4%, 96% 60%, 50% 100%, 4% 60%)';
const BURST = 'polygon(50% 0, 62% 14%, 80% 7%, 84% 25%, 100% 34%, 91% 50%, 100% 66%, 84% 75%, 80% 93%, 62% 86%, 50% 100%, 38% 86%, 20% 93%, 16% 75%, 0 66%, 9% 50%, 0 34%, 16% 25%, 20% 7%, 38% 14%)';
const PENTAGON = 'polygon(50% 0, 100% 38%, 82% 98%, 18% 98%, 0 38%)';
// Colour and shape for each kind of chit, in the order of G.ITEMS.
const LOOKS = [
  ['#e3263f', SHIELD], // Strawberry
  ['#ff7f45', HEXAGON], // Lion
  ['#f0506e', SQUARE], // Train
  ['#7d6bf0', CIRCLE], // Moon
  ['#23b9d3', DIAMOND], // Kite
  ['#b27b52', OCTAGON], // Coconut
  ['#7e9bc0', ARCH], // Elephant
  ['#2fb574', SHIELD], // Cricket
  ['#f5d020', BURST], // Sunflower
  ['#e05cc0', PENTAGON], // Crown
  ['#1591a8', BURST], // Peacock
  ['#5a6ae0', SHIELD], // Rocket
  ['#f09a3e', DIAMOND], // Pizza
  ['#8cc63f', CIRCLE], // Frog
  ['#c0512f', LEAF], // Guitar
  ['#58b7f0', HEXAGON], // Fish
  ['#a05ad6', ARCH], // Umbrella
  ['#d9a520', OCTAGON], // Bell
  ['#fb7c8c', CIRCLE], // Melon
  ['#4b8f5a', SQUARE], // Cactus
];
const AVATARS = ['#dc2360', '#5b3fd6', '#0f7f4e', '#c25200', '#0b7391', '#a8329a', '#8a5a00', '#3b64c4', '#b3372a', '#4d6b1f'];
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
async function transact(ref, fn, retries = 3) {
  let err = null;
  try {
    await fb.runTransaction(ref, (r) => {
      err = null;
      if (!r) return r; // empty local cache: Firebase retries with the server value
      err = fn(normalize(r));
      if (err || err === false) return undefined; // false: nothing left to do
      return Object.keys(r.players).length ? r : null;
    });
  } catch (e) {
    // 'set': our own pick or tap was written meanwhile. 'maxretry': many players at once.
    if (retries && /^(set|maxretry)$/.test(e.message)) return transact(ref, fn, retries - 1);
    console.error(e);
    err = 'Connection problem. Try again.';
  }
  if (err) toast(err);
  return err;
}
const act = (fn) => conn && transact(conn.ref, fn);
// Our own pick or tap, written without waiting for anyone else's.
const put = (what, value) => fb.set(fb.ref(fb.db, `rooms/${conn.code}/game/${what}/${me}`), value).catch(() => toast('Connection problem. Try again.'));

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
    if (!res.committed) continue;
    await fb.remove(fb.ref(fb.db, `chat/${code}`)); // left over from an older room with this code
    return enter(code);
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
  const stopChat = listenChat(code);
  conn = { code, ref, stop() { stopRoom(); stopInfo(); stopChat(); fb.onDisconnect(presence).cancel(); } };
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
  const { ref, code } = conn, alone = Object.keys(room.players).length === 1;
  goHome();
  transact(ref, (r) => removeFrom(r, me));
  if (alone) fb.remove(fb.ref(fb.db, `chat/${code}`)).catch(console.error);
}

/* ---------- Chat and emojis ---------- */
// Kept outside the room: a write inside it would cancel a tap that is still being saved.
const EMOJIS = ['😂', '🔥', '😱', '👏', '😭', '😡'];
const QUICK = ['Hurry up 😴', 'Nice one!', 'Noooo 😭', 'So close!', 'Too slow 😏', 'One more game?'];
let unread = 0, lastSent = 0;

function listenChat(code) {
  let seen = null, shown = {}; // what was there before you joined counts as read
  return fb.onValue(fb.ref(fb.db, `chat/${code}`), (snap) => {
    const { messages = {}, emoji = {} } = snap.val() || {};
    const keys = Object.keys(messages).sort();
    const fresh = seen ? keys.filter((k) => !seen.has(k) && messages[k].by !== me) : [];
    if (seen) for (const [id, r] of Object.entries(emoji)) if (r.t !== shown[id]?.t && EMOJIS.includes(r.e)) floatEmoji(id, r.e);
    seen = new Set(keys);
    shown = emoji;
    $('chatlist').innerHTML = keys.map((k) => {
      const m = messages[k];
      return m.by === me ? `<div class="msg mine">${esc(m.text)}</div>` : `<div class="msg"><b>${esc(m.name)}</b>${esc(m.text)}</div>`;
    }).join('') || '<p>No messages yet. Say hi!</p>';
    $('chatlist').scrollTop = $('chatlist').scrollHeight;
    if (fresh.length && $('chat').hidden) {
      const m = messages[fresh.at(-1)];
      unread += fresh.length;
      toast(`${m.name}: ${m.text.length > 40 ? m.text.slice(0, 38) + '…' : m.text}`);
    }
    showUnread();
    if (keys.length > 60) fb.update(fb.ref(fb.db, `chat/${code}/messages`), Object.fromEntries(keys.slice(0, -50).map((k) => [k, null]))).catch(console.error);
  });
}
function showUnread() {
  $('unread').hidden = !unread;
  $('unread').textContent = unread > 9 ? '9+' : unread;
}
function openChat(open) {
  $('chat').hidden = !open;
  $('chatbtn').setAttribute('aria-expanded', open);
  if (!open) return;
  unread = 0;
  showUnread();
  $('toast').hidden = true; // a message preview would sit on top of the text box
  $('chatlist').scrollTop = $('chatlist').scrollHeight;
  if (matchMedia('(hover: hover)').matches) $('chatin').focus(); // on phones this would pop the keyboard up
}
function tooFast() {
  if (Date.now() - lastSent < 500) return true;
  lastSent = Date.now();
  return false;
}
function send(text) {
  text = text.replace(/\s+/g, ' ').trim();
  if (!text || !conn) return false;
  if (tooFast()) { toast('Slow down a little.'); return false; }
  fb.push(fb.ref(fb.db, `chat/${conn.code}/messages`), { by: me, name: room.players[me].name, text }).catch(() => toast('Message not sent.'));
  return true;
}
function floatEmoji(id, e) {
  const row = document.querySelector(`main section:not([hidden]) li[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'float';
  el.innerHTML = `${e}<small>${esc(room?.players[id]?.name)}</small>`;
  el.style.left = `${30 + Math.random() * 40}%`;
  el.style.top = `${Math.min(row ? row.bottom : Infinity, innerHeight - 90)}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
}
$('emojis').innerHTML = EMOJIS.map((e) => `<button>${e}</button>`).join('');
$('emojis').onclick = (ev) => {
  const e = ev.target.textContent;
  if (!conn || !EMOJIS.includes(e) || tooFast()) return;
  fb.set(fb.ref(fb.db, `chat/${conn.code}/emoji/${me}`), { e, t: Date.now() }).catch(() => toast('Emoji not sent.'));
};
$('quick').innerHTML = QUICK.map((q) => `<button>${q}</button>`).join('');
$('quick').onclick = (ev) => { if (QUICK.includes(ev.target.textContent)) send(ev.target.textContent); };
$('chatform').onsubmit = (ev) => { ev.preventDefault(); if (send($('chatin').value)) $('chatin').value = ''; };
$('chatbtn').onclick = () => openChat($('chat').hidden);
$('chatclose').onclick = () => openChat(false);
addEventListener('keydown', (e) => { if (e.key === 'Escape') openChat(false); });

/* ---------- Screen ---------- */
for (let i = 0; i < 4; i++) {
  const b = document.createElement('button');
  b.className = 'chit';
  b.onclick = () => { if (room.game.phase === 'pass') put('picks', { pass: room.game.pass, i }); };
  $('hand').append(b);
}

function render() {
  const g = room?.game;
  $('home').hidden = !!room;
  $('lobby').hidden = !room || !!g;
  $('game').hidden = !g;
  $('bar').hidden = !room;
  if (!room) { openChat(false); unread = 0; showUnread(); }
  runTimer(g);
  if (!room) return;
  if (g) renderGame(g); else renderLobby();
}

const avatar = (id) => `<span class="ava" aria-hidden="true" style="--c:${AVATARS[Math.max(0, byJoined(room).indexOf(id)) % 10]}">${esc([...(room.players[id]?.name ?? '?')][0].toUpperCase())}</span>`;
const kickHTML = (id) => (id !== me && isHost(room) ? `<button data-kick="${esc(id)}" aria-label="Remove ${esc(room.players[id].name)}">Remove</button>` : '');

function renderLobby() {
  const ids = byJoined(room), missing = G.MIN_PLAYERS - ids.length;
  $('roomcode').textContent = conn?.code ?? sessionStorage.getItem('show-room');
  $('lobbyplayers').innerHTML = ids.map((id) => `<li data-id="${esc(id)}" class="${id === me ? 'me' : ''} ${room.presence[id] ? '' : 'off'}">
    ${avatar(id)}<span class="who">${esc(room.players[id].name)}</span><span class="note">${id === room.host ? 'Host' : room.presence[id] ? '' : 'Offline'}</span>${kickHTML(id)}</li>`).join('');
  $('lobbyhint').textContent = missing > 0 ? `Share the code with friends. You need ${missing} more to start.`
    : isHost(room) ? 'Start when everyone is in.' : `Waiting for ${room.players[room.host].name} to start.`;
  $('start').hidden = !isHost(room);
  $('start').disabled = missing > 0;
}

function renderGame(g) {
  const nameOf = (id) => room.players[id]?.name ?? 'Someone';
  const mine = g.hands[me], four = G.hasFour(mine), ended = g.phase === 'reveal' || g.phase === 'over';
  const ids = ended ? [...g.order].sort((a, b) => g.scores[b] - g.scores[a]) : g.order;
  const tapped = G.inOrder(g), isIn = (id) => (g.phase === 'race' ? tapped.includes(id) : G.hasPicked(g, id));
  const note = (id) => {
    const at = tapped.indexOf(id);
    if (ended) return `${at === 0 ? 'Called SHOW' : g.gained[id] ? `Tapped ${at + 1}` : 'Too late'}, +${g.gained[id] ?? 0}`;
    if (g.phase !== 'pass') return at === 0 ? 'Called SHOW' : at > 0 ? `Tapped ${at + 1}` : 'Not yet';
    return G.hasPicked(g, id) ? 'Ready' : room.presence[id] ? 'Choosing' : 'Offline';
  };
  const over = g.phase === 'over';
  const rank = (id) => 1 + g.order.filter((p) => g.scores[p] > g.scores[id]).length; // equal scores share a place
  $('round').textContent = over ? 'Game over' : `Round ${g.round} of ${G.ROUNDS}`;
  if (over && !$('game').classList.contains('over')) confetti();
  $('game').classList.toggle('over', over);
  $('podium').hidden = !over;
  if (over) $('podium').innerHTML = [ids[1], ids[0], ids[2]].filter(Boolean).map((id) =>
    `<div class="pod">${avatar(id)}<div>${esc(nameOf(id))}</div><small>${g.scores[id]} points</small><div class="block r${rank(id)}">${rank(id)}</div></div>`).join('');
  $('players').classList.toggle('many', !ended && ids.length > 8);
  $('players').innerHTML = ids.map((id) => `<li data-id="${esc(id)}" class="${id === me ? 'me' : ''} ${!ended && isIn(id) ? 'in' : ''} ${room.presence[id] ? '' : 'off'}">
    ${ended ? `<span class="rank">${rank(id)}</span>` : ''}${avatar(id)}<span class="who">${esc(nameOf(id))}</span><span class="note ${!ended && isIn(id) ? 'done' : ''}">${note(id)}</span>${room.presence[id] ? '' : kickHTML(id)}<b>${g.scores[id]}</b></li>`).join('');

  const to = nameOf(g.order[(g.order.indexOf(me) + 1) % g.order.length]);
  const [caller] = g.shown, set = caller && G.ITEMS[g.hands[caller][0]];
  let status;
  if (g.phase === 'pass') status = four ? 'You have four! Tap SHOW!' : G.hasPicked(g, me) ? `Waiting for the others. You can still change your chit.` : `Choose a chit to pass to ${to}.`;
  else if (g.phase === 'race') status = tapped.includes(me) ? 'You are in! Waiting for the last hand.' : `${nameOf(caller)} called SHOW! Tap now!`;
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
      if (isNew) flyAway(b);
      b.style.cssText = `--c:${LOOKS[mine[i]][0]};--s:${LOOKS[mine[i]][1]}`;
      b.innerHTML = `<span class="shape">${emoji}</span><small>${word}</small>`;
      b.classList.remove('new', 'deal');
      void b.offsetWidth;
      if (isNew) b.classList.add('new');
      else if (!(me in g.got)) b.classList.add('deal'); // no pass yet, so this is a fresh hand
    }
    b.setAttribute('aria-pressed', g.phase === 'pass' && G.hasPicked(g, me) && g.picks[me].i === i);
    b.disabled = g.phase !== 'pass';
  });

  const mustTap = g.phase === 'race' && !tapped.includes(me);
  if (mustTap && !$('chat').hidden) { openChat(false); $('chatin').blur(); } // the panel can cover TAP!
  $('game').classList.toggle('race', mustTap);
  $('hand').classList.toggle('four', g.phase === 'pass' && four);
  $('show').hidden = ended;
  $('show').disabled = g.phase === 'race' && !mustTap;
  $('show').textContent = g.phase === 'race' ? 'TAP!' : 'SHOW';
  $('show').classList.toggle('go', mustTap || (g.phase === 'pass' && four));
  $('next').hidden = !ended || (g.phase === 'over' && !isHost(room));
  $('next').textContent = over ? 'Play again' : g.round === G.ROUNDS - 1 ? 'Last round' : 'Next round';
}

// The passed chit leaves to the right as the new one comes in from the left.
function flyAway(b) {
  const r = b.getBoundingClientRect(), el = document.createElement('div');
  if (!r.width) return;
  el.className = 'chit fly';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `${b.style.cssText};left:${r.left}px;top:${r.top}px;width:${r.width}px`;
  el.innerHTML = b.innerHTML;
  document.body.append(el);
  setTimeout(() => el.remove(), 400);
}

function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = LOOKS.map(([c]) => c);
  for (let i = 0; i < 80; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};animation-duration:${2 + Math.random() * 2.5}s;animation-delay:${Math.random() * 0.8}s`;
    setTimeout(() => c.remove(), 5500);
    document.body.append(c);
  }
}

// Every player's screen runs the clock; advance ignores all but the first to report.
function runTimer(g) {
  const running = g && (g.phase === 'pass' || g.phase === 'race');
  const waiting = running ? G.waitingFor(g) : [];
  const offline = waiting.length > 0 && waiting.every((id) => !room.presence[id]);
  const key = running ? `${g.phase}/${g.round}/${g.pass}/${offline}/${!waiting.length}` : '';
  if (runTimer.key === key) return;
  runTimer.key = key;
  clearTimeout(runTimer.t);
  $('timer').style.visibility = running ? 'visible' : 'hidden';
  if (!running) return;
  const { phase, pass } = g;
  // Everyone is in: the first player online moves the game on, the others only if that fails.
  const first = g.order.find((id) => room.presence[id]) === me;
  const ms = !waiting.length ? (first ? 0 : 1500) : offline ? OFFLINE_MS : phase === 'pass' ? PASS_MS : RACE_MS;
  runTimer.t = setTimeout(() => act((r) => (r.game ? G.advance(r.game, phase, pass) : false)), ms);
  if (!waiting.length) return;
  if (phase === 'race' && !G.inOrder(g).includes(me)) navigator.vibrate?.(200);
  const bar = $('timer').firstElementChild;
  bar.style.animation = 'none';
  void bar.offsetWidth;
  bar.style.animation = `drain ${ms}ms linear forwards`;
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
$('show').onclick = () => {
  const g = room.game;
  if (g.phase === 'race') put('taps', { pass: g.pass, t: fb.serverTimestamp() });
  else act((r) => (r.game ? G.show(r.game, me, fb.serverTimestamp()) : false));
};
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
