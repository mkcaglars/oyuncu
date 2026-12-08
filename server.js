// Kelime Çarkı — sınıf içi kelime bulma oyunu sunucusu
// Bağımlılık yok: sadece Node.js (18+) gerekir.  Çalıştır:  node server.js
// Hem okul ağında (yerel) hem de Render gibi bir sunucuda çalışır.
// Her öğretmen kendi "oda"sını açar; gruplar 4 haneli oda koduyla katılır.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const SPIN_MS = 5200; // çark animasyon süresi (ekrandaki CSS süresiyle uyumlu)
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000; // 6 saat işlem olmayan oda silinir

const ALPHABET = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ'.split('');
const COLORS = ['#e63946', '#1d7bd8', '#2a9d4b', '#f4a100', '#8e44ad', '#e8590c', '#0f9b9b', '#d6336c'];

// Çark dilimleri (saat yönünde, en üstten başlayarak)
const WHEEL = [
  { type: 'points', value: 500 },
  { type: 'points', value: 200 },
  { type: 'points', value: 800 },
  { type: 'pas' },
  { type: 'points', value: 300 },
  { type: 'points', value: 1000 },
  { type: 'points', value: 150 },
  { type: 'iflas' },
  { type: 'points', value: 400 },
  { type: 'points', value: 250 },
  { type: 'points', value: 600 },
  { type: 'pas' },
  { type: 'points', value: 350 },
  { type: 'points', value: 700 },
  { type: 'points', value: 100 },
  { type: 'points', value: 450 },
];

const up = (s) => String(s).toLocaleUpperCase('tr-TR');
const isLetter = (ch) => ALPHABET.includes(ch);

// ---------------------------------------------------------------- odalar
const rooms = new Map(); // kod -> { code, token, origin, S, clients:Set, touched }

function newCode() {
  for (let i = 0; i < 1000; i++) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(c)) return c;
  }
  throw new Error('Oda oluşturulamadı');
}

function createRoom(origin) {
  const room = { code: newCode(), token: crypto.randomUUID(), origin, S: freshState(), clients: new Set(), touched: Date.now() };
  rooms.set(room.code, room);
  return room;
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.touched > ROOM_IDLE_MS && room.clients.size === 0) rooms.delete(code);
  }
}, 10 * 60 * 1000);

// ---------------------------------------------------------------- oyun durumu
function freshState() {
  return {
    phase: 'setup', // setup | waiting | spinning | choosing | wordDone | gameOver
    groups: [],
    words: [],
    wordIndex: -1,
    word: '',
    hint: '',
    revealed: [],
    used: [],
    current: 0,
    spinValue: null,
    spinIndex: null,
    spinId: 0,
    rotation: 0,
    settings: { iflasAll: true },
    message: '',
    lastEvent: null, // {id, kind, ...} ekranda efekt için
    eventId: 0,
  };
}

function event(S, kind, data = {}) {
  S.eventId += 1;
  S.lastEvent = { id: S.eventId, kind, ...data };
}

function wordComplete(S) {
  return [...S.word].every((ch, i) => !isLetter(ch) || S.revealed[i]);
}

function nextGroup(S, msg) {
  S.current = (S.current + 1) % S.groups.length;
  S.phase = 'waiting';
  S.spinValue = null;
  S.message = (msg ? msg + ' ' : '') + `Sıra: ${S.groups[S.current].name}`;
}

function startWord(S, index) {
  const w = S.words[index];
  S.wordIndex = index;
  S.word = w.word;
  S.hint = w.hint;
  S.revealed = [...w.word].map((ch) => !isLetter(ch));
  S.used = [];
  S.spinValue = null;
  S.groups.forEach((g) => (g.wordScore = 0));
  S.phase = 'waiting';
  S.message = `Yeni kelime! Sıra: ${S.groups[S.current].name}`;
  event(S, 'newWord');
}

function parseWords(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [word, ...rest] = line.split('|');
      return { word: up(word.trim()).replace(/\s+/g, ' ').slice(0, 60), hint: rest.join('|').trim().slice(0, 80) };
    })
    .filter((w) => [...w.word].some(isLetter))
    .slice(0, 200);
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Yeni durum oluştururken çarkın konumunu ve sayaçları koru (ekranlar zıplamasın)
function carry(prev) {
  const S = freshState();
  S.rotation = prev.rotation;
  S.spinId = prev.spinId;
  S.eventId = prev.eventId;
  return S;
}

function needHost(ctx) {
  if (!ctx.isHost) throw new Error('Bu işlem sadece ana ekrandan yapılabilir');
}

// ---------------------------------------------------------------- eylemler
const actions = {
  // ---- öğretmen (ana ekran)
  setup(room, { groups, words, iflasAll, shuffleWords }, ctx) {
    needHost(ctx);
    const names = (Array.isArray(groups) ? groups : []).map((n) => String(n).trim().slice(0, 30)).filter(Boolean).slice(0, 8);
    if (names.length < 2) throw new Error('En az 2 grup gerekli');
    let list = parseWords(words);
    if (!list.length) throw new Error('En az 1 kelime gerekli');
    if (shuffleWords) list = shuffle(list);
    const S = (room.S = carry(room.S));
    S.settings.iflasAll = !!iflasAll;
    S.groups = names.map((name, i) => ({ id: i, name, color: COLORS[i % COLORS.length], score: 0, wordScore: 0 }));
    S.words = list;
    S.current = 0;
    startWord(S, 0);
  },

  nextWord(room, _, ctx) {
    needHost(ctx);
    const S = room.S;
    if (S.phase !== 'wordDone') throw new Error('Önce kelime bitmeli');
    if (S.wordIndex + 1 >= S.words.length) {
      S.phase = 'gameOver';
      S.message = 'Oyun bitti!';
      event(S, 'gameOver');
      return;
    }
    S.current = (S.current + 1) % S.groups.length;
    startWord(S, S.wordIndex + 1);
  },

  skip(room, _, ctx) {
    needHost(ctx);
    if (!['waiting', 'choosing'].includes(room.S.phase)) throw new Error('Şu an sıra geçilemez');
    nextGroup(room.S, 'Sıra geçildi.');
  },

  reveal(room, _, ctx) {
    needHost(ctx);
    const S = room.S;
    if (!['waiting', 'choosing'].includes(S.phase)) throw new Error('Şu an açılamaz');
    S.revealed = S.revealed.map(() => true);
    S.phase = 'wordDone';
    S.message = 'Kelime açıldı.';
    event(S, 'reveal');
  },

  score(room, { groupId, delta }, ctx) {
    needHost(ctx);
    const g = room.S.groups[groupId];
    if (!g) throw new Error('Grup yok');
    g.score = Math.max(0, g.score + (Number(delta) || 0));
  },

  endGame(room, _, ctx) {
    needHost(ctx);
    const S = room.S;
    if (S.phase === 'setup') return;
    S.phase = 'gameOver';
    S.message = 'Oyun bitti!';
    event(S, 'gameOver');
  },

  reset(room, _, ctx) {
    needHost(ctx);
    room.S = carry(room.S);
  },

  // ---- grup bilgisayarları (öğretmen de grup adına yapabilir)
  spin(room, { groupId }, ctx) {
    const S = room.S;
    if (S.phase !== 'waiting') throw new Error('Şu an çark çevrilemez');
    if (!ctx.isHost && Number(groupId) !== S.current) throw new Error('Sıra sizde değil');
    const seg = 360 / WHEEL.length;
    const idx = Math.floor(Math.random() * WHEEL.length);
    const center = idx * seg + seg / 2;
    const jitter = (Math.random() - 0.5) * seg * 0.7;
    const desired = (((360 - center + jitter) % 360) + 360) % 360;
    const cur = ((S.rotation % 360) + 360) % 360;
    S.rotation += ((desired - cur + 360) % 360) + 360 * (5 + Math.floor(Math.random() * 2));
    S.spinIndex = idx;
    S.spinId += 1;
    S.phase = 'spinning';
    S.message = `${S.groups[S.current].name} çarkı çeviriyor...`;
    const spinId = S.spinId;
    setTimeout(() => finishSpin(room, S, spinId), SPIN_MS);
  },

  letter(room, { groupId, letter }, ctx) {
    const S = room.S;
    if (S.phase !== 'choosing') throw new Error('Şu an harf seçilemez');
    if (!ctx.isHost && Number(groupId) !== S.current) throw new Error('Sıra sizde değil');
    const L = up(letter);
    if (!isLetter(L)) throw new Error('Geçersiz harf');
    const g = S.groups[S.current];
    if (S.used.includes(L)) {
      nextGroup(S, `"${L}" daha önce söylenmişti!`);
      event(S, 'miss', { letter: L });
      return;
    }
    S.used.push(L);
    let count = 0;
    [...S.word].forEach((ch, i) => {
      if (ch === L) { count++; S.revealed[i] = true; }
    });
    if (!count) {
      nextGroup(S, `"${L}" harfi yok.`);
      event(S, 'miss', { letter: L });
      return;
    }
    const gained = S.spinValue * count;
    g.score += gained;
    g.wordScore += gained;
    S.spinValue = null;
    event(S, 'hit', { letter: L, count, gained, groupId: g.id });
    if (wordComplete(S)) {
      S.phase = 'wordDone';
      S.message = `${g.name} "${L}" ile kelimeyi tamamladı! +${gained}`;
      event(S, 'wordDone', { groupId: g.id });
      return;
    }
    S.phase = 'waiting';
    S.message = `${count} tane "${L}" var! ${g.name} +${gained} — tekrar çevirin!`;
  },
};

function finishSpin(room, S, spinId) {
  // Bu arada oyun sıfırlandıysa ya da başka bir çevirme olduysa hiçbir şey yapma
  if (room.S !== S || spinId !== S.spinId || S.phase !== 'spinning') return;
  const w = WHEEL[S.spinIndex];
  const g = S.groups[S.current];
  if (w.type === 'points') {
    S.spinValue = w.value;
    S.phase = 'choosing';
    S.message = `${g.name}: ${w.value} puan! Bir harf seçin.`;
    event(S, 'points', { value: w.value });
  } else if (w.type === 'pas') {
    event(S, 'pas');
    nextGroup(S, `${g.name}: PAS!`);
  } else {
    if (S.settings.iflasAll) g.score = 0;
    else g.score = Math.max(0, g.score - g.wordScore);
    g.wordScore = 0;
    event(S, 'iflas', { groupId: g.id });
    nextGroup(S, `${g.name}: İFLAS!`);
  }
  broadcast(room);
}

// ---------------------------------------------------------------- yayın (SSE)
function connectedCounts(room) {
  const c = {};
  for (const cl of room.clients) if (cl.role === 'group' && cl.groupId != null) c[cl.groupId] = (c[cl.groupId] || 0) + 1;
  return c;
}

function hostView(room) {
  return { ...room.S, code: room.code, wheel: WHEEL, alphabet: ALPHABET, connected: connectedCounts(room), joinUrls: joinUrls(room), spinMs: SPIN_MS };
}

function groupView(room) {
  // Gruplara kelime gönderilmez (sadece ana ekranda görünür)
  const S = room.S;
  return {
    code: room.code,
    phase: S.phase,
    groups: S.groups,
    current: S.current,
    used: S.used,
    spinValue: S.spinValue,
    message: S.message,
    alphabet: ALPHABET,
    wordIndex: S.wordIndex,
    totalWords: S.words.length,
    lastEvent: S.lastEvent,
  };
}

function broadcast(room) {
  room.touched = Date.now();
  let host, group;
  for (const cl of room.clients) {
    const data = cl.role === 'host' ? (host ??= JSON.stringify(hostView(room))) : (group ??= JSON.stringify(groupView(room)));
    cl.res.write(`data: ${data}\n\n`);
  }
}

// Bağlantıları canlı tut (Render gibi proxy'ler boşta kalan bağlantıyı keser)
setInterval(() => {
  for (const room of rooms.values()) for (const cl of room.clients) cl.res.write(': ping\n\n');
}, 20000);

// ---------------------------------------------------------------- yardımcılar
function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function originOf(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return `${proto}://${host}`;
}

function joinUrls(room) {
  // Ana ekran localhost'tan açıldıysa (okul ağında) bilgisayarın ağ adreslerini göster
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(room.origin);
  const bases = local ? localAddresses().map((ip) => `http://${ip}:${PORT}`) : [room.origin];
  return bases.map((b) => `${b}/?oda=${room.code}`);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
function serveFile(res, file) {
  fs.readFile(path.join(__dirname, 'public', file), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Bulunamadı'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// ---------------------------------------------------------------- HTTP
// Saatli Bomba oyunu aynı sunucuda /bomba altında çalışır (bkz. bomba.js)
const bomba = require('./bomba')({ originOf, localAddresses, port: PORT });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (bomba.handle(req, res, url)) return;

  if (req.method === 'GET' && (p === '/' || p === '/index.html' || p === '/grup')) return serveFile(res, 'grup.html');
  if (req.method === 'GET' && p === '/ekran') return serveFile(res, 'ekran.html');
  if (req.method === 'GET' && p === '/kelime-setleri.js') return serveFile(res, 'kelime-setleri.js');
  if (req.method === 'GET' && p === '/saglik') return json(res, 200, { ok: true, rooms: rooms.size, bombaRooms: bomba.rooms.size });

  if (req.method === 'GET' && p === '/events') {
    const room = rooms.get(url.searchParams.get('oda') || '');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    if (!room) { res.write('retry: 600000\n'); res.end('data: {"noRoom":true}\n\n'); return; }
    res.write('retry: 1500\n\n');
    const isHost = url.searchParams.get('token') === room.token;
    const gid = url.searchParams.get('group');
    const cl = { res, role: isHost && url.searchParams.get('role') === 'host' ? 'host' : 'group', groupId: gid === null || gid === '' ? null : Number(gid) };
    room.clients.add(cl);
    req.on('close', () => { room.clients.delete(cl); broadcast(room); });
    broadcast(room); // bağlı grup sayısı değişti
    return;
  }

  if (req.method === 'POST' && p.startsWith('/api/')) {
    const name = p.slice(5);
    const body = await readBody(req);

    if (name === 'create') {
      try {
        const room = createRoom(originOf(req));
        return json(res, 200, { ok: true, code: room.code, token: room.token });
      } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
    }

    const room = rooms.get(String(body.oda || ''));
    if (!room) return json(res, 404, { ok: false, error: 'Oda bulunamadı', noRoom: true });
    const isHost = !!body.token && body.token === room.token;

    if (name === 'check') {
      if (isHost) room.origin = originOf(req);
      return json(res, 200, { ok: true, isHost });
    }

    const fn = Object.prototype.hasOwnProperty.call(actions, name) && actions[name];
    if (!fn) return json(res, 404, { ok: false, error: 'Bilinmeyen işlem' });
    try {
      fn(room, body, { isHost });
      broadcast(room);
      json(res, 200, { ok: true });
    } catch (e) {
      json(res, 400, { ok: false, error: e.message });
    }
    return;
  }

  res.writeHead(404);
  res.end('Bulunamadı');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  KELİME ÇARKI çalışıyor!\n');
  console.log(`  Ana ekran (öğretmen):  http://localhost:${PORT}/ekran`);
  console.log(`  Saatli Bomba (öğretmen): http://localhost:${PORT}/bomba/ekran`);
  const ips = localAddresses();
  if (ips.length) console.log(`  Grup bilgisayarları:   http://${ips[0]}:${PORT}  (oda kodu ana ekranda yazar)`);
  console.log('\n  Kapatmak için Ctrl+C\n');
});
