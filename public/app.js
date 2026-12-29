import * as G from './game.js';
import { firebaseConfig } from './firebase-config.js';

const RACE_MS = 10000, OFFLINE_MS = 5000;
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
    // 'set': our own tap was written meanwhile. 'maxretry': many players at once.
    if (retries && /^(set|maxretry)$/.test(e.message)) return transact(ref, fn, retries - 1);
    console.error(e);
    err = 'Connection problem. Try again.';
  }
  if (err) toast(err);
  return err;
}
const act = (fn) => conn && transact(conn.ref, fn);
// Our own race tap, written without waiting for anyone else's.
const putTap = (value) => fb.set(fb.ref(fb.db, `rooms/${conn.code}/game/taps/${me}`), value).catch(() => toast('Connection problem. Try again.'));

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
      r ? undefined : { host: me, created: fb.serverTimestamp(), players: { [me]: { name, joined: Date.now() } }, presence: { [me]: true } });
    if (!res.committed) continue;
    await fb.remove(fb.ref(fb.db, `chat/${code}`)); // left over from an older room with this code
    clearOldRooms().catch(console.error);
    return enter(code);
  }
  toast('Could not create a room, try again.');
}

// People mostly just close the tab, so whoever creates a room also deletes the ones that nobody is in
// and that last started a game (or opened) over a day ago. The rules list only rooms that old, 20 at a time.
async function clearOldRooms() {
  // A little over a day, in case this clock is off. The half matters: Firebase rules refuse to compare
  // query.endAt with now when it is a whole number.
  const dayAgo = Math.floor(Date.now() - 24.2 * 3600e3) + 0.5;
  const old = await fb.get(fb.query(fb.ref(fb.db, 'rooms'), fb.orderByChild('created'), fb.endAt(dayAgo), fb.limitToFirst(20)));
  for (const [code, r] of Object.entries(old.val() || {})) {
    if (r.presence) continue;
    // Checked again on the server's copy: someone may have come back meanwhile.
    const res = await fb.runTransaction(fb.ref(fb.db, `rooms/${code}`), (now) => (!now ? now : now.presence || now.created > dayAgo ? undefined : null));
    if (res.committed) await fb.remove(fb.ref(fb.db, `chat/${code}`));
  }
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
    if (!room?.players[me]) return goHome(room ? 'You are no longer in that room.' : 'The room was closed.');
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

// Ends the room for everyone: their screens go home when it disappears. The first tap only asks.
function closeRoom(b) {
  if (!b.dataset.sure) {
    b.dataset.sure = b.textContent;
    b.textContent = 'Tap again to close it for everyone';
    return setTimeout(() => { b.textContent = b.dataset.sure; delete b.dataset.sure; }, 4000);
  }
  const { code } = conn;
  goHome('Room closed.');
  for (const k of ['chat', 'rooms']) fb.remove(fb.ref(fb.db, `${k}/${code}`)).catch(() => toast('Connection problem. The room is still open.'));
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
  el.style.left = row && row.width < 120 ? `${Math.max(50, Math.min(innerWidth - 50, row.left + row.width / 2))}px` : `${30 + Math.random() * 40}%`;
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
let drawnPass = null; // so the pass animation runs once
let flown = null; // the pass our own tap has already animated
for (let i = 0; i < 5; i++) { // five on your turn: your four and the one you were passed
  const b = document.createElement('button');
  b.className = 'chit';
  b.onclick = () => {
    const { pass } = room.game;
    fly(b, seat(G.nextTo(room.game, me)));
    flown = pass;
    act((r) => (r.game ? G.passChit(r.game, me, pass, i) : false));
  };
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
  document.querySelectorAll('.close').forEach((b) => (b.hidden = !isHost(room)));
  if (g) renderGame(g); else renderLobby();
}

const avatar = (id) => `<span class="ava" aria-hidden="true" style="--c:${AVATARS[Math.max(0, byJoined(room).indexOf(id)) % 10]}">${esc([...(room.players[id]?.name ?? '?')][0].toUpperCase())}</span>`;
const kickHTML = (id) => (id !== me && isHost(room) ? `<button data-kick="${esc(id)}" aria-label="Remove ${esc(room.players[id].name)}">Remove</button>` : '');

// Without a pass timer, one player who wandered off would stop the game.
const skipHTML = (g, id) => (g.phase === 'pass' && id === g.turn && id !== me && isHost(room) ? `<button data-skip="${g.pass}" aria-label="Pass a chit for ${esc(room.players[id]?.name)}">Skip ${esc(room.players[id]?.name)}</button>` : '');

function renderLobby() {
  const ids = byJoined(room), missing = G.MIN_PLAYERS - ids.length;
  $('roomcode').textContent = conn?.code ?? sessionStorage.getItem('show-room');
  $('lobbyplayers').innerHTML = ids.map((id) => `<li data-id="${esc(id)}" class="${id === me ? 'me' : ''} ${room.presence[id] ? '' : 'off'}">
    ${avatar(id)}<span class="who">${esc(room.players[id].name)}</span><span class="note">${id === room.host ? 'Host' : room.presence[id] ? '' : 'Offline'}</span>${kickHTML(id)}</li>`).join('');
  $('lobbyhint').textContent = missing > 0 ? `Share the code with friends. You need ${missing} more to start.`
    : isHost(room) ? 'Start when everyone is in.' : `Waiting for ${room.players[room.host].name} to start.`;
  $('start').hidden = $('roundsrow').hidden = !isHost(room);
  $('start').disabled = missing > 0;
}

// Where a player sits on the edge of a square from -1 to 1: you in the middle of the bottom side,
// then clockwise in passing order, evenly spaced. t is the distance walked along the edge.
function seatAt(g, id) {
  const n = g.order.length, t = (8 * ((g.order.indexOf(id) - g.order.indexOf(me) + n) % n)) / n;
  return t < 1 ? [-t, 1] : t < 3 ? [-1, 2 - t] : t < 5 ? [t - 4, -1] : t < 7 ? [1, t - 6] : [8 - t, 1];
}
let pointerAngle = 90;

function drawTable(g, tapped, note) {
  const playing = g.phase === 'pass' || g.phase === 'race', target = g.phase === 'race' ? g.shown[0] : g.turn;
  $('pointer').hidden = !playing;
  $('seats').classList.toggle('many', g.order.length > 10);
  $('seats').innerHTML = !playing ? '' : g.order.map((id) => {
    const [x, y] = seatAt(g, id), place = tapped.indexOf(id) + 1;
    return `<li data-id="${esc(id)}" style="--x:${x};--y:${y}" class="${id === target ? 'turn' : ''} ${place ? 'in' : ''} ${room.presence[id] ? '' : 'off'}">
      ${avatar(id)}${place ? `<span class="place" aria-hidden="true">${place}</span>` : ''}<span class="minis" aria-hidden="true">${'<i></i>'.repeat(g.hands[id].length)}</span>
      <span class="nm">${id === me ? 'You' : esc(room.players[id]?.name)}</span><b>${g.scores[id]}<span class="note"> points. ${note(id)}</span></b></li>`;
  }).join('');
  $('host').innerHTML = !playing ? '' : skipHTML(g, g.turn) + g.order.filter((id) => !room.presence[id]).map(kickHTML).join('');
  if (!playing) return;
  // Turn the short way round instead of spinning back through zero.
  const [x, y] = seatAt(g, target), angle = (Math.atan2(y, x) * 180) / Math.PI;
  pointerAngle += ((angle - pointerAngle + 540) % 360 + 360) % 360 - 180;
  $('pointer').style.cssText = `--x:${x};--y:${y};rotate:${pointerAngle}deg`;
}
const seat = (id) => [...$('seats').children].find((li) => li.dataset.id === id)?.firstElementChild;

function renderGame(g) {
  const nameOf = (id) => room.players[id]?.name ?? 'Someone';
  const mine = g.hands[me], four = G.hasFour(mine), ended = g.phase === 'reveal' || g.phase === 'over';
  const ids = ended ? [...g.order].sort((a, b) => g.scores[b] - g.scores[a]) : g.order;
  const tapped = G.inOrder(g), isIn = (id) => g.phase === 'race' && tapped.includes(id);
  const myTurn = g.phase === 'pass' && g.turn === me;
  const note = (id) => {
    const at = tapped.indexOf(id);
    if (ended) return `${at === 0 ? 'Called SHOW' : g.gained[id] ? `Tapped ${at + 1}` : 'Too late'}, +${g.gained[id] ?? 0}`;
    if (g.phase !== 'pass') return at === 0 ? 'Called SHOW' : at > 0 ? `Tapped ${at + 1}` : 'Not yet';
    return !room.presence[id] ? 'Offline' : id === g.turn ? 'Passing' : '';
  };
  const over = g.phase === 'over';
  const rank = (id) => 1 + g.order.filter((p) => g.scores[p] > g.scores[id]).length; // equal scores share a place
  $('round').textContent = over ? 'Game over' : `Round ${g.round} of ${g.rounds}`;
  if (over && !$('game').classList.contains('over')) confetti();
  $('game').classList.toggle('over', over);
  $('podium').hidden = !over;
  if (over) $('podium').innerHTML = [ids[1], ids[0], ids[2]].filter(Boolean).map((id) =>
    `<div class="pod">${avatar(id)}<div>${esc(nameOf(id))}</div><small>${g.scores[id]} points</small><div class="block r${rank(id)}">${rank(id)}</div></div>`).join('');
  $('game').classList.toggle('ended', ended);
  $('players').innerHTML = !ended ? '' : ids.map((id) => `<li data-id="${esc(id)}" class="${id === me ? 'me' : ''} ${room.presence[id] ? '' : 'off'}">
    <span class="rank">${rank(id)}</span>${avatar(id)}<span class="who">${esc(nameOf(id))}</span><span class="note">${note(id)}</span>${room.presence[id] ? '' : kickHTML(id)}<b>${g.scores[id]}</b></li>`).join('');
  drawTable(g, tapped, note);

  const [caller] = g.shown, set = caller && G.ITEMS[G.fourOf(g.hands[caller])];
  let status;
  if (g.phase === 'pass') status = four ? 'You have four! Tap SHOW!' : myTurn ? `Your turn! Pass to ${nameOf(G.nextTo(g, me))}.` : `${nameOf(g.turn)} is passing to ${G.nextTo(g, g.turn) === me ? 'you' : nameOf(G.nextTo(g, g.turn))}.`;
  else if (g.phase === 'race') status = tapped.includes(me) ? 'You are in! Waiting for the last hand.' : `${nameOf(caller)} called SHOW! Tap now!`;
  else if (g.phase === 'reveal') status = `${nameOf(caller)} had four ${set[0]} ${set[1]}.`;
  else {
    const best = ids.filter((id) => g.scores[id] === g.scores[ids[0]]);
    status = best.length > 1 ? `It's a tie: ${best.map(nameOf).join(' and ')}!` : `${nameOf(best[0])} wins the game!`;
  }
  if ($('status').textContent !== status) $('status').textContent = status;

  // The buttons stay in place across updates, so a tap is never lost to a redraw.
  const moved = drawnPass !== g.pass;
  drawnPass = g.pass;
  $('hand').style.setProperty('--n', mine.length);
  [...$('hand').children].forEach((b, i) => {
    b.hidden = i >= mine.length;
    b.disabled = !myTurn;
    if (b.hidden) return;
    const [emoji, word] = G.ITEMS[mine[i]], [color, shape] = LOOKS[mine[i]];
    b.style.cssText = `--c:${color};--s:${shape}`;
    if (b.dataset.word !== word) b.innerHTML = `<span class="shape">${emoji}</span><small>${word}</small>`;
    b.dataset.word = word;
    if (!moved) return;
    b.classList.remove('new', 'deal');
    void b.offsetWidth;
    if (!g.last) b.classList.add('deal'); // no pass yet, so this is a fresh hand
    else if (g.last.to === me && i === mine.length - 1) b.classList.add('new');
  });
  $('hand').classList.toggle('turn', myTurn);
  if (moved && g.last && flown !== g.pass - 1 && g.phase === 'pass') fly(seat(g.last.from), g.last.to === me ? $('hand').children[mine.length - 1] : seat(g.last.to));
  if (moved && myTurn) navigator.vibrate?.(60);

  const mustTap = g.phase === 'race' && !tapped.includes(me);
  if (mustTap && !$('chat').hidden) { openChat(false); $('chatin').blur(); } // the panel can cover TAP!
  $('game').classList.toggle('race', mustTap);
  $('hand').classList.toggle('four', g.phase === 'pass' && four);
  $('show').hidden = ended;
  $('show').disabled = g.phase === 'race' && !mustTap;
  $('show').textContent = g.phase === 'race' ? 'TAP!' : 'SHOW';
  $('show').classList.toggle('go', mustTap || (g.phase === 'pass' && four));
  $('next').hidden = !ended || (g.phase === 'over' && !isHost(room));
  $('next').textContent = over ? 'Play again' : g.round === g.rounds - 1 ? 'Last round' : 'Next round';
}

// A folded slip travels across the table. It is face up only at our own hand: it folds as it
// leaves and opens as it lands. With reduced motion it slides straight, without turning.
const SLIP_MS = 750;
function fly(from, to) {
  if (!from?.offsetWidth || !to?.offsetWidth) return;
  const middle = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const [ax, ay] = middle(from), [bx, by] = middle(to), [cx, cy] = middle(document.querySelector('.table'));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const chit = [from, to].find((e) => e.classList.contains('chit')), w = chit?.offsetWidth ?? 46;
  const size = (e) => (e === chit ? 1 : 46 / w), side = (e, open) => (e === chit && !calm ? open : 180);
  const el = document.createElement('div');
  el.className = 'slip';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `width:${w}px;left:${ax - w / 2}px;top:${ay - (w * 2) / 3}px`;
  el.innerHTML = `<div class="paper"><div class="back"></div>${chit ? `<div class="chit" style="${chit.style.cssText}">${chit.innerHTML}</div>` : ''}</div>`;
  document.body.append(el);
  // A curve that bends towards the middle of the table.
  const bend = calm ? 0 : 0.6, kx = (ax + bx) / 2 * (1 - bend) + cx * bend, ky = (ay + by) / 2 * (1 - bend) + cy * bend;
  const path = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12, u = 1 - t, up = calm ? 0 : Math.sin(Math.PI * t);
    return { transform: `translate(${u * u * ax + 2 * u * t * kx + t * t * bx - ax}px, ${u * u * ay + 2 * u * t * ky + t * t * by - ay}px) rotate(${up * 20}deg) scale(${size(from) * u + size(to) * t + up * 0.35})` };
  });
  const timing = { duration: SLIP_MS, easing: 'ease-in-out', fill: 'forwards' };
  el.animate(path, timing);
  el.firstElementChild.animate([{ transform: `rotateY(${side(from, 0)}deg)` }, { transform: `rotateY(${side(to, 360)}deg)` }], timing);
  if (to !== chit && !calm) to.animate([{ scale: 1 }, { scale: 1.4 }, { scale: 1 }], { delay: SLIP_MS - 80, duration: 320, easing: 'ease-out' });
  setTimeout(() => el.remove(), SLIP_MS);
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

// The clock: only the race is timed. Passing waits, except for a player who has lost connection.
// Every player's screen runs it; advance ignores all but the first to report.
function runTimer(g) {
  const running = g && (g.phase === 'pass' || g.phase === 'race');
  const waiting = running ? G.waitingFor(g) : [];
  const offline = waiting.length > 0 && waiting.every((id) => !room.presence[id]);
  const key = running ? `${g.phase}/${g.round}/${g.pass}/${offline}/${!waiting.length}` : '';
  if (runTimer.key === key) return;
  runTimer.key = key;
  clearTimeout(runTimer.t);
  $('timer').style.visibility = running && g.phase === 'race' ? 'visible' : 'hidden';
  if (!running || (g.phase === 'pass' && !offline)) return;
  const { phase, pass } = g;
  // Everyone is in: the first player online moves the game on, the others only if that fails.
  const first = g.order.find((id) => room.presence[id]) === me;
  const ms = !waiting.length ? (first ? 0 : 1500) : offline ? OFFLINE_MS : RACE_MS;
  runTimer.t = setTimeout(() => act((r) => (r.game ? G.advance(r.game, phase, pass) : false)), ms);
  if (!waiting.length || phase === 'pass') return;
  if (!G.inOrder(g).includes(me)) navigator.vibrate?.(200);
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
  r.game = G.newGame(ids, +$('rounds').value);
  r.created = fb.serverTimestamp(); // a room still in use is not an old one
  return null;
});
$('show').onclick = () => {
  const g = room.game;
  if (g.phase === 'race') putTap({ pass: g.pass, t: fb.serverTimestamp() });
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
document.querySelectorAll('.close').forEach((b) => (b.onclick = () => closeRoom(b)));
document.addEventListener('click', (e) => {
  const { kick: id, skip } = e.target.dataset ?? {};
  if (skip) act((r) => (isHost(r) && r.game ? G.advance(r.game, 'pass', +skip) : false));
  if (id) act((r) => (isHost(r) ? removeFrom(r, id) : 'Only the host can remove players.'));
});

const invited = new URLSearchParams(location.search).get('room');
if (invited) {
  $('code').value = invited.slice(0, 4).toUpperCase();
  if (sessionStorage.getItem('show-room') === invited) join();
}
