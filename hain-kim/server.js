// Hain Kim? — çok oyunculu sosyal çıkarım oyunu sunucusu
// Bağımlılık yok: sadece Node.js (18+).  Çalıştır:  node server.js
// Render'da (WebSocket destekli web servisi) ve okul ağında çalışır.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./public/shared.js');

const PORT = Number(process.env.PORT) || 3000;
const MIN_PLAYERS = Number(process.env.MIN_PLAYERS) || 4;
const MAX_PLAYERS = 10;
const TICK_MS = 50;              // saniyede 20 güncelleme
const ROLE_MS = 4000;            // rol gösterimi
const EJECT_MS = 6000;           // oylama sonucu gösterimi
const END_MS = 12000;            // oyun sonu ekranı
const SAB_COOLDOWN = 30000;
const HULL_MS = 45000;           // gövde çatlağı süresi
const LEAVE_GRACE_MS = 90000;    // bağlantısı kopan oyuncuyu bekleme süresi
const ROOM_EMPTY_MS = 10 * 60 * 1000;

const now = () => Date.now();
const rnd = (n) => Math.floor(Math.random() * n);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ================================================================ WebSocket (RFC 6455, en az gereken)
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsAccept(req, socket, head, onOpen) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);

  const conn = { open: true, alive: true, onmessage: null, onclose: null };
  let buf = Buffer.alloc(0), frag = [];

  function frame(op, payload) {
    const len = payload.length;
    let hdr;
    if (len < 126) { hdr = Buffer.from([0x80 | op, len]); }
    else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x80 | op; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
    else { hdr = Buffer.alloc(10); hdr[0] = 0x80 | op; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
    return Buffer.concat([hdr, payload]);
  }
  conn.send = (obj) => {
    if (!conn.open || socket.destroyed) return;
    socket.write(frame(1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj))));
  };
  conn.ping = () => { if (conn.open && !socket.destroyed) socket.write(frame(9, Buffer.alloc(0))); };
  conn.close = () => {
    if (!conn.open) return;
    conn.open = false;
    try { socket.end(frame(8, Buffer.alloc(0))); } catch { /* yoksay */ }
    setTimeout(() => socket.destroy(), 1000).unref();
    if (conn.onclose) conn.onclose();
  };

  function feed(chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f, fin = buf[0] & 0x80, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 65536) { socket.destroy(); return; }
      const total = off + (masked ? 4 : 0) + len;
      if (buf.length < total) return;
      let data = buf.subarray(off + (masked ? 4 : 0), total);
      if (masked) {
        const m = buf.subarray(off, off + 4);
        data = Buffer.from(data);
        for (let i = 0; i < data.length; i++) data[i] ^= m[i & 3];
      }
      buf = buf.subarray(total);

      if (op === 8) { conn.close(); return; }
      if (op === 9) { socket.write(frame(10, data)); continue; }
      if (op === 10) { conn.alive = true; continue; }
      if (op === 1 || op === 0) {
        frag.push(data);
        if (!fin) continue;
        const text = Buffer.concat(frag).toString('utf8');
        frag = [];
        let msg;
        try { msg = JSON.parse(text); } catch { continue; }
        if (msg && typeof msg === 'object' && conn.onmessage) {
          try { conn.onmessage(msg); } catch (e) { console.error('Mesaj hatası:', e); }
        }
      }
    }
  }

  socket.on('data', feed);
  socket.on('close', () => { if (conn.open) { conn.open = false; if (conn.onclose) conn.onclose(); } });
  socket.on('error', () => socket.destroy());
  onOpen(conn);
  if (head && head.length) feed(head);
}

// ================================================================ odalar
const rooms = new Map(); // kod -> oda

function newCode() {
  for (let i = 0; i < 1000; i++) {
    const c = String(1000 + rnd(9000));
    if (!rooms.has(c)) return c;
  }
  throw new Error('Oda açılamadı');
}

function createRoom() {
  const room = {
    code: newCode(),
    players: new Map(),
    hostId: null,
    phase: 'lobby',          // lobby | roles | play | meeting | eject | end
    phaseEnd: 0,
    settings: { traitors: 1, killCd: 25, tasks: 5, discuss: 30, vote: 45, confirm: true },
    bodies: [],
    sab: null,               // { k:'isik'|'govde', end?, fixed:{} }
    sabReadyAt: 0,
    meeting: null,
    eject: null,
    result: null,
    emptySince: now(),
    nextId: 1,
  };
  rooms.set(room.code, room);
  return room;
}

function freeColor(room) {
  const used = new Set([...room.players.values()].map((p) => p.color));
  for (let i = 0; i < S.COLORS.length; i++) if (!used.has(i)) return i;
  return 0;
}

function addPlayer(room, name) {
  const id = room.nextId++;
  const [x, y] = S.spawnPoint(room.players.size, 10);
  const p = {
    id, name, token: crypto.randomUUID(), color: freeColor(room), conn: null, connected: false, goneAt: 0,
    x, y, tp: 1, budget: 0, budgetAt: now(),
    dead: false, traitor: false, tasks: [], killReadyAt: 0, emergency: 1, voted: false,
    chatAt: 0,
  };
  room.players.set(id, p);
  if (room.hostId === null) room.hostId = id;
  return p;
}

const send = (p, msg) => { if (p.conn) p.conn.send(msg); };
function broadcast(room, msg, filter) {
  const s = JSON.stringify(msg);
  for (const p of room.players.values()) if (p.conn && (!filter || filter(p))) p.conn.send(s);
}
const toast = (room, text, filter) => broadcast(room, { t: 'msg', text }, filter);

function sendRoster(room) {
  broadcast(room, {
    t: 'roster', code: room.code, host: room.hostId, min: MIN_PLAYERS, settings: room.settings,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, on: p.connected })),
  });
}

function removePlayer(room, p, reason) {
  room.players.delete(p.id);
  if (p.conn) { p.conn.onclose = null; p.conn.close(); }
  if (room.hostId === p.id) {
    const next = [...room.players.values()].find((q) => q.connected) || room.players.values().next().value;
    room.hostId = next ? next.id : null;
  }
  if (reason) toast(room, p.name + ' ' + reason);
  if (room.meeting) delete room.meeting.votes[p.id];
  sendRoster(room);
  if (room.phase !== 'lobby' && room.phase !== 'end') checkWin(room);
}

// ================================================================ oyun akışı
function setPhase(room, phase, ms) {
  room.phase = phase;
  room.phaseEnd = ms ? now() + ms : 0;
}

function respawn(room) {
  const list = [...room.players.values()];
  list.forEach((p, i) => { [p.x, p.y] = S.spawnPoint(i, list.length); p.tp++; });
}

function startGame(room) {
  const list = [...room.players.values()];
  const st = room.settings;
  const tCount = Math.max(1, Math.min(st.traitors, Math.floor((list.length - 1) / 2)));
  const traitorIds = new Set(shuffle(list.map((p) => p.id)).slice(0, tCount));
  for (const p of list) {
    p.dead = false;
    p.traitor = traitorIds.has(p.id);
    p.emergency = 1;
    p.voted = false;
    p.tasks = shuffle(S.STATIONS.map((s) => s.id)).slice(0, st.tasks).map((s) => ({ s, done: false }));
  }
  room.bodies = [];
  room.sab = null;
  room.meeting = null;
  room.eject = null;
  room.result = null;
  respawn(room);
  setPhase(room, 'roles', ROLE_MS);
  for (const p of list) {
    send(p, {
      t: 'role', traitor: p.traitor,
      partners: p.traitor ? list.filter((q) => q.traitor && q !== p).map((q) => q.id) : [],
      traitorCount: tCount,
    });
  }
}

function beginPlay(room) {
  setPhase(room, 'play');
  const t = now();
  room.sabReadyAt = t + 15000;
  for (const p of room.players.values()) p.killReadyAt = t + Math.min(room.settings.killCd, 15) * 1000;
}

function taskProgress(room) {
  let total = 0, done = 0;
  for (const p of room.players.values()) {
    if (p.traitor) continue;
    total += p.tasks.length;
    done += p.tasks.filter((t) => t.done).length;
  }
  return { total, done };
}

function endGame(room, winner, reason) {
  room.result = {
    winner, reason,
    traitors: [...room.players.values()].filter((p) => p.traitor).map((p) => p.id),
  };
  room.sab = null;
  room.meeting = null;
  setPhase(room, 'end', END_MS);
  broadcast(room, { t: 'end', ...room.result });
}

function checkWin(room) {
  if (room.phase === 'lobby' || room.phase === 'end' || room.phase === 'roles') return false;
  const alive = [...room.players.values()].filter((p) => !p.dead);
  const tr = alive.filter((p) => p.traitor).length;
  const crew = alive.length - tr;
  if (tr === 0) { endGame(room, 'crew', 'Bütün hainler yakalandı!'); return true; }
  if (tr >= crew) { endGame(room, 'traitor', 'Hainler sayıca araştırmacılara yetişti.'); return true; }
  const pr = taskProgress(room);
  if (pr.total > 0 && pr.done >= pr.total) { endGame(room, 'crew', 'Bütün görevler tamamlandı!'); return true; }
  return false;
}

function startMeeting(room, caller, body) {
  const t = now();
  room.sab = null;
  room.meeting = {
    caller: caller.id,
    body: body ? body.id : null,
    voteAt: t + room.settings.discuss * 1000,
    votes: {}, // oyuncu id -> hedef id | 'skip'
  };
  for (const p of room.players.values()) p.voted = false;
  setPhase(room, 'meeting', (room.settings.discuss + room.settings.vote) * 1000);
  broadcast(room, { t: 'meeting', caller: caller.id, body: body ? body.id : null });
}

function endMeeting(room) {
  const m = room.meeting;
  const tally = {};
  for (const v of Object.values(m.votes)) tally[v] = (tally[v] || 0) + 1;
  let best = null, bestN = 0, tie = false;
  for (const [k, n] of Object.entries(tally)) {
    if (n > bestN) { best = k; bestN = n; tie = false; } else if (n === bestN) tie = true;
  }
  let ejected = null;
  if (best && best !== 'skip' && !tie) {
    const p = room.players.get(Number(best));
    if (p && !p.dead) { p.dead = true; ejected = p; }
  }
  const traitorsLeft = [...room.players.values()].filter((p) => p.traitor && !p.dead).length;
  room.eject = {
    id: ejected ? ejected.id : null,
    wasTraitor: ejected && room.settings.confirm ? ejected.traitor : null,
    tie,
    votes: m.votes,
    traitorsLeft: room.settings.confirm ? traitorsLeft : null,
  };
  room.meeting = null;
  setPhase(room, 'eject', EJECT_MS);
  broadcast(room, { t: 'eject', ...room.eject });
}

function afterEject(room) {
  room.bodies = [];
  room.eject = null;
  respawn(room);
  if (checkWin(room)) return;
  setPhase(room, 'play');
  const t = now();
  room.sabReadyAt = t + 10000;
  for (const p of room.players.values()) p.killReadyAt = t + room.settings.killCd * 1000;
}

function backToLobby(room) {
  for (const p of room.players.values()) {
    p.dead = false; p.traitor = false; p.tasks = []; p.voted = false;
  }
  room.bodies = [];
  room.sab = null;
  respawn(room);
  setPhase(room, 'lobby');
  sendRoster(room);
}

// ================================================================ oyuncu eylemleri
const near = (p, o, r) => S.dist(p.x, p.y, o.x, o.y) <= r + 4;

const actions = {
  pos(room, p, m) {
    if (room.phase !== 'play' && room.phase !== 'lobby') return;
    if (m.tp !== p.tp) return; // ışınlanmadan önceki eski konum
    const x = Number(m.x), y = Number(m.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // hareket bütçesi: istemci hızdan fazla ilerleyemez
    const t = now();
    p.budget = Math.min(p.budget + ((t - p.budgetAt) / 1000) * S.SPEED * 1.35, S.SPEED * 0.6);
    p.budgetAt = t;
    const d = S.dist(p.x, p.y, x, y);
    const ghost = p.dead && room.phase === 'play';
    const okArea = ghost ? (x >= 0 && y >= 0 && x <= S.W && y <= S.H) : S.walkable(x, y, S.R - 3);
    if (d <= p.budget + 2 && okArea) { p.x = x; p.y = y; p.budget -= d; }
    else p.tp++; // istemciyi sunucudaki konuma geri çek
  },

  kill(room, p) {
    if (room.phase !== 'play' || !p.traitor || p.dead || now() < p.killReadyAt) return;
    let target = null, best = Infinity;
    for (const q of room.players.values()) {
      if (q.dead || q.traitor) continue;
      const d = S.dist(p.x, p.y, q.x, q.y);
      if (d <= S.KILL_RANGE && d < best) { best = d; target = q; }
    }
    if (!target) return;
    target.dead = true;
    room.bodies.push({ id: target.id, x: target.x, y: target.y });
    p.x = target.x; p.y = target.y; p.tp++;
    p.killReadyAt = now() + room.settings.killCd * 1000;
    send(target, { t: 'killed' });
    checkWin(room);
  },

  report(room, p) {
    if (room.phase !== 'play' || p.dead) return;
    const body = room.bodies.find((b) => near(p, b, S.REPORT_RANGE));
    if (body) startMeeting(room, p, body);
  },

  emergency(room, p) {
    if (room.phase !== 'play' || p.dead || p.emergency <= 0) return;
    if (room.sab && room.sab.k === 'govde') return send(p, { t: 'msg', text: 'Acil durum varken toplantı çağrılamaz!' });
    if (!near(p, S.BUTTON, S.USE_RANGE)) return;
    p.emergency--;
    startMeeting(room, p, null);
  },

  task(room, p, m) {
    if (room.phase !== 'play') return;
    const task = p.tasks.find((t) => t.s === m.s && !t.done);
    const st = S.STATIONS.find((s) => s.id === m.s);
    if (!task || !st || !near(p, st, S.USE_RANGE)) return;
    task.done = true; // hainlerin görevleri sahte: ilerleme çubuğuna sayılmaz

    checkWin(room);
  },

  sabotage(room, p, m) {
    if (room.phase !== 'play' || !p.traitor || room.sab || now() < room.sabReadyAt) return;
    if (m.k === 'isik') room.sab = { k: 'isik', fixed: {} };
    else if (m.k === 'govde') room.sab = { k: 'govde', end: now() + HULL_MS, fixed: {} };
    else return;
    room.sabReadyAt = now() + SAB_COOLDOWN;
    toast(room, m.k === 'isik' ? '⚠ Işıklar kesildi! Sigorta kutusunu onarın (Makine Dairesi).'
      : '⚠ GÖVDE ÇATLADI! İki basınç vanasını da kapatın (İletişim + Su Arıtma)!');
  },

  fix(room, p, m) {
    if (room.phase !== 'play' || p.dead || !room.sab) return;
    const panel = S.PANELS.find((x) => x.id === m.id);
    if (!panel || panel.sab !== room.sab.k || !near(p, panel, S.USE_RANGE)) return;
    room.sab.fixed[panel.id] = true;
    const need = S.PANELS.filter((x) => x.sab === room.sab.k);
    if (need.every((x) => room.sab.fixed[x.id])) {
      toast(room, room.sab.k === 'isik' ? 'Işıklar geri geldi.' : 'Gövde basıncı dengelendi.');
      room.sab = null;
    }
  },

  vote(room, p, m) {
    const mt = room.meeting;
    if (room.phase !== 'meeting' || !mt || p.dead || p.voted || now() < mt.voteAt) return;
    let target = 'skip';
    if (m.target !== 'skip') {
      const q = room.players.get(Number(m.target));
      if (!q || q.dead) return;
      target = q.id;
    }
    mt.votes[p.id] = target;
    p.voted = true;
    const alive = [...room.players.values()].filter((q) => !q.dead);
    if (alive.every((q) => q.voted)) endMeeting(room);
  },

  chat(room, p, m) {
    const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!text) return;
    const t = now();
    if (t - p.chatAt < 600) return;
    p.chatAt = t;
    if (room.phase === 'lobby' || room.phase === 'end') return broadcast(room, { t: 'chat', from: p.id, text });
    if (room.phase === 'meeting' || room.phase === 'eject') {
      if (p.dead) return broadcast(room, { t: 'chat', from: p.id, text, ghost: true }, (q) => q.dead);
      if (room.phase === 'meeting') return broadcast(room, { t: 'chat', from: p.id, text });
    }
    if (p.dead) broadcast(room, { t: 'chat', from: p.id, text, ghost: true }, (q) => q.dead);
  },

  color(room, p, m) {
    if (room.phase !== 'lobby') return;
    const c = Number(m.c);
    if (!(c >= 0 && c < S.COLORS.length)) return;
    if ([...room.players.values()].some((q) => q.color === c)) return;
    p.color = c;
    sendRoster(room);
  },

  settings(room, p, m) {
    if (room.phase !== 'lobby' || room.hostId !== p.id) return;
    const st = room.settings, n = (v, a, b, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? S.clamp(v, a, b) : d; };
    st.traitors = n(m.traitors, 1, 3, st.traitors);
    st.killCd = n(m.killCd, 10, 60, st.killCd);
    st.tasks = n(m.tasks, 1, 10, st.tasks);
    st.discuss = n(m.discuss, 0, 120, st.discuss);
    st.vote = n(m.vote, 15, 180, st.vote);
    if (m.confirm !== undefined) st.confirm = !!m.confirm;
    sendRoster(room);
  },

  start(room, p) {
    if (room.phase !== 'lobby' || room.hostId !== p.id) return;
    if (room.players.size < MIN_PLAYERS) return send(p, { t: 'msg', text: `En az ${MIN_PLAYERS} oyuncu gerekli.` });
    startGame(room);
  },

  kick(room, p, m) {
    if (room.phase !== 'lobby' || room.hostId !== p.id) return;
    const q = room.players.get(Number(m.id));
    if (q && q !== p) { send(q, { t: 'kicked' }); removePlayer(room, q, 'odadan çıkarıldı.'); }
  },

  lobby(room, p) {
    if (room.phase === 'end' && room.hostId === p.id) backToLobby(room);
  },
};

// ================================================================ anlık durum
function snapshot(room, v, t) {
  const ph = room.phase;
  const playing = ph === 'play';
  const ghostView = v.dead || ph === 'lobby' || ph === 'end';
  let vis = Infinity;
  if (playing && !v.dead) {
    vis = v.traitor ? S.VISION.traitor : room.sab && room.sab.k === 'isik' ? S.VISION.dark : S.VISION.crew;
  }
  const pl = [];
  for (const p of room.players.values()) {
    if (p !== v && playing) {
      if (p.dead && !ghostView) continue; // hayaletleri sadece hayaletler görür
      if (S.dist(p.x, p.y, v.x, v.y) > vis + 60) continue;
    }
    pl.push([p.id, Math.round(p.x), Math.round(p.y), p.dead ? 1 : 0]);
  }
  const bodies = room.bodies.filter((b) => ghostView || S.dist(b.x, b.y, v.x, v.y) <= vis + 60)
    .map((b) => [b.id, Math.round(b.x), Math.round(b.y)]);

  const pr = taskProgress(room);
  const out = {
    t: 's', ph, tl: room.phaseEnd ? Math.max(0, room.phaseEnd - t) : 0,
    me: {
      x: Math.round(v.x), y: Math.round(v.y), tp: v.tp, dead: v.dead, traitor: v.traitor,
      tasks: v.tasks, em: v.emergency, vis,
      kill: v.traitor ? Math.max(0, v.killReadyAt - t) : 0,
      sab: v.traitor ? Math.max(0, room.sabReadyAt - t) : 0,
    },
    pl, bodies,
    bar: pr.total ? pr.done / pr.total : 0,
  };
  if (room.sab) out.sab = { k: room.sab.k, fixed: room.sab.fixed, tl: room.sab.end ? Math.max(0, room.sab.end - t) : 0 };
  if (room.meeting) {
    out.mt = {
      caller: room.meeting.caller, body: room.meeting.body,
      voteIn: Math.max(0, room.meeting.voteAt - t),
      voted: [...room.players.values()].filter((p) => p.voted).map((p) => p.id),
    };
  }
  return out;
}

function tick() {
  const t = now();
  for (const [code, room] of rooms) {
    // zamanlayıcılar
    if (room.phaseEnd && t >= room.phaseEnd) {
      if (room.phase === 'roles') beginPlay(room);
      else if (room.phase === 'meeting') endMeeting(room);
      else if (room.phase === 'eject') afterEject(room);
      else if (room.phase === 'end') backToLobby(room);
    }
    if (room.phase === 'play' && room.sab && room.sab.end && t >= room.sab.end) {
      endGame(room, 'traitor', 'Gövde çatladı, üs su aldı!');
    }
    // uzun süre bağlanmayan oyuncular
    for (const p of [...room.players.values()]) {
      if (!p.connected && t - p.goneAt > (room.phase === 'lobby' ? 20000 : LEAVE_GRACE_MS)) removePlayer(room, p, 'oyundan ayrıldı.');
    }
    if (room.players.size === 0) {
      if (t - room.emptySince > ROOM_EMPTY_MS) rooms.delete(code);
      continue;
    }
    room.emptySince = t;
    for (const p of room.players.values()) if (p.conn) p.conn.send(snapshot(room, p, t));
  }
}
setInterval(tick, TICK_MS);

// bağlantı canlılık kontrolü (Render boşta kalan bağlantıları kapatmasın)
const conns = new Set();
setInterval(() => {
  for (const c of conns) {
    if (!c.alive) { c.close(); continue; }
    c.alive = false;
    c.ping();
  }
}, 20000);

// ================================================================ bağlantı
function onConnection(conn) {
  conns.add(conn);
  let room = null, me = null;

  function attach(r, p) {
    if (p.conn && p.conn !== conn) { p.conn.onclose = null; p.conn.send({ t: 'replaced' }); p.conn.close(); }
    room = r; me = p;
    p.conn = conn; p.connected = true; p.tp++;
    conn.send({ t: 'welcome', id: p.id, token: p.token, code: r.code, phase: r.phase });
    if (r.phase !== 'lobby') {
      const list = [...r.players.values()];
      conn.send({ t: 'role', traitor: p.traitor, partners: p.traitor ? list.filter((q) => q.traitor && q !== p).map((q) => q.id) : [], quiet: true });
      if (r.result && r.phase === 'end') conn.send({ t: 'end', ...r.result });
      if (r.eject && r.phase === 'eject') conn.send({ t: 'eject', ...r.eject });
    }
    sendRoster(r);
  }

  conn.onmessage = (m) => {
    if (!me) {
      const name = String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, 14);
      if (m.t === 'create') {
        if (!name) return conn.send({ t: 'err', text: 'Bir isim yaz.' });
        const r = createRoom();
        return attach(r, addPlayer(r, name));
      }
      if (m.t === 'join') {
        const r = rooms.get(String(m.code || '').trim());
        if (!r) return conn.send({ t: 'err', text: 'Bu kodla bir oda yok.', noRoom: true });
        const old = m.token && [...r.players.values()].find((p) => p.token === m.token);
        if (old) return attach(r, old);
        if (!name) return conn.send({ t: 'err', text: 'Bir isim yaz.' });
        if (r.phase !== 'lobby') return conn.send({ t: 'err', text: 'Bu odada oyun sürüyor. Tur bitince tekrar dene.' });
        if (r.players.size >= MAX_PLAYERS) return conn.send({ t: 'err', text: 'Oda dolu (en fazla 10 kişi).' });
        return attach(r, addPlayer(r, name));
      }
      return;
    }
    if (m.t === 'leave') { removePlayer(room, me, 'oyundan ayrıldı.'); me = null; room = null; return; }
    const fn = Object.prototype.hasOwnProperty.call(actions, m.t) && actions[m.t];
    if (fn) fn(room, me, m);
  };

  conn.onclose = () => {
    conns.delete(conn);
    if (me && me.conn === conn) {
      me.conn = null; me.connected = false; me.goneAt = now();
      sendRoster(room);
    }
  };
}

// ================================================================ HTTP
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = url.pathname;
  if (p === '/saglik') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  }
  if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC, path.normalize(p).replace(/^([/\\])+/, ''));
  if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) { res.writeHead(404); return res.end('Bulunamadı'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Bulunamadı'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
  wsAccept(req, socket, head, onConnection);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  HAİN KİM? çalışıyor →  http://localhost:${PORT}\n`);
});
