// Kelime Çarkı — sınıf içi kelime bulma oyunu sunucusu
// Bağımlılık yok: sadece Node.js (18+) gerekir.  Çalıştır:  node server.js
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const SPIN_MS = 5200; // çark animasyon süresi (ekrandaki CSS süresiyle uyumlu)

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

// ---------------------------------------------------------------- oyun durumu
let S = freshState();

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
    spinValue: null, // seçilen puan dilimi
    spinIndex: null,
    spinId: 0,
    rotation: 0,
    settings: { iflasAll: true },
    message: '',
    lastEvent: null, // {kind, ...} ekranda efekt için
    eventId: 0,
  };
}

function event(kind, data = {}) {
  S.eventId += 1;
  S.lastEvent = { id: S.eventId, kind, ...data };
}

function wordComplete() {
  return [...S.word].every((ch, i) => !isLetter(ch) || S.revealed[i]);
}

function nextGroup(msg) {
  S.current = (S.current + 1) % S.groups.length;
  S.phase = 'waiting';
  S.spinValue = null;
  S.message = (msg ? msg + ' ' : '') + `Sıra: ${S.groups[S.current].name}`;
}

function startWord(index) {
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
  event('newWord');
}

function parseWords(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [word, ...rest] = line.split('|');
      return { word: up(word.trim()).replace(/\s+/g, ' '), hint: rest.join('|').trim() };
    })
    .filter((w) => [...w.word].some(isLetter));
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- eylemler
const actions = {
  // ---- öğretmen (ana bilgisayar)
  setup({ groups, words, iflasAll, shuffleWords }, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    const names = (groups || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 8);
    if (names.length < 2) throw new Error('En az 2 grup gerekli');
    let list = parseWords(words);
    if (!list.length) throw new Error('En az 1 kelime gerekli');
    if (shuffleWords) list = shuffle(list);
    const prev = S;
    S = freshState();
    S.rotation = prev.rotation;
    S.spinId = prev.spinId;
    S.eventId = prev.eventId;
    S.settings.iflasAll = !!iflasAll;
    S.groups = names.map((name, i) => ({ id: i, name, color: COLORS[i % COLORS.length], score: 0, wordScore: 0 }));
    S.words = list;
    S.current = 0;
    startWord(0);
  },

  nextWord(_, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    if (S.phase !== 'wordDone') throw new Error('Önce kelime bitmeli');
    if (S.wordIndex + 1 >= S.words.length) {
      S.phase = 'gameOver';
      S.message = 'Oyun bitti!';
      event('gameOver');
      return;
    }
    S.current = (S.current + 1) % S.groups.length;
    startWord(S.wordIndex + 1);
  },

  skip(_, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    if (!['waiting', 'choosing'].includes(S.phase)) throw new Error('Şu an sıra geçilemez');
    nextGroup('Sıra geçildi.');
  },

  reveal(_, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    if (!['waiting', 'choosing'].includes(S.phase)) throw new Error('Şu an açılamaz');
    S.revealed = S.revealed.map(() => true);
    S.phase = 'wordDone';
    S.message = 'Kelime açıldı.';
    event('reveal');
  },

  score({ groupId, delta }, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    const g = S.groups[groupId];
    if (!g) throw new Error('Grup yok');
    g.score = Math.max(0, g.score + Number(delta || 0));
  },

  endGame(_, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    if (S.phase === 'setup') return;
    S.phase = 'gameOver';
    S.message = 'Oyun bitti!';
    event('gameOver');
  },

  reset(_, { isHost }) {
    if (!isHost) throw new Error('Yetkisiz');
    const rot = S.rotation, sid = S.spinId, eid = S.eventId;
    S = freshState();
    S.rotation = rot; S.spinId = sid; S.eventId = eid;
  },

  // ---- grup bilgisayarları (öğretmen de grup adına yapabilir)
  spin({ groupId }, { isHost }) {
    if (S.phase !== 'waiting') throw new Error('Şu an çark çevrilemez');
    if (!isHost && Number(groupId) !== S.current) throw new Error('Sıra sizde değil');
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
    setTimeout(() => finishSpin(spinId), SPIN_MS);
  },

  letter({ groupId, letter }, { isHost }) {
    if (S.phase !== 'choosing') throw new Error('Şu an harf seçilemez');
    if (!isHost && Number(groupId) !== S.current) throw new Error('Sıra sizde değil');
    const L = up(letter);
    if (!isLetter(L)) throw new Error('Geçersiz harf');
    const g = S.groups[S.current];
    if (S.used.includes(L)) {
      nextGroup(`"${L}" daha önce söylenmişti!`);
      event('miss', { letter: L });
      return;
    }
    S.used.push(L);
    let count = 0;
    [...S.word].forEach((ch, i) => {
      if (ch === L) { count++; S.revealed[i] = true; }
    });
    if (!count) {
      nextGroup(`"${L}" harfi yok.`);
      event('miss', { letter: L });
      return;
    }
    const gained = S.spinValue * count;
    g.score += gained;
    g.wordScore += gained;
    S.spinValue = null;
    event('hit', { letter: L, count, gained, groupId: g.id });
    if (wordComplete()) {
      S.phase = 'wordDone';
      S.message = `${g.name} "${L}" ile kelimeyi tamamladı! +${gained}`;
      event('wordDone', { groupId: g.id });
      return;
    }
    S.phase = 'waiting';
    S.message = `${count} tane "${L}" var! ${g.name} +${gained} — tekrar çevirin!`;
  },
};

function finishSpin(spinId) {
  if (spinId !== S.spinId || S.phase !== 'spinning') return;
  const w = WHEEL[S.spinIndex];
  const g = S.groups[S.current];
  if (w.type === 'points') {
    S.spinValue = w.value;
    S.phase = 'choosing';
    S.message = `${g.name}: ${w.value} puan! Bir harf seçin.`;
    event('points', { value: w.value });
  } else if (w.type === 'pas') {
    event('pas');
    nextGroup(`${g.name}: PAS!`);
  } else {
    if (S.settings.iflasAll) g.score = 0;
    else g.score = Math.max(0, g.score - g.wordScore);
    g.wordScore = 0;
    event('iflas', { groupId: g.id });
    nextGroup(`${g.name}: İFLAS!`);
  }
  broadcast();
}

// ---------------------------------------------------------------- yayın (SSE)
const clients = new Set(); // {res, role, groupId}

function connectedCounts() {
  const c = {};
  for (const cl of clients) if (cl.role === 'group' && cl.groupId != null) c[cl.groupId] = (c[cl.groupId] || 0) + 1;
  return c;
}

function hostView() {
  return { ...S, wheel: WHEEL, alphabet: ALPHABET, connected: connectedCounts(), joinUrls: joinUrls(), spinMs: SPIN_MS };
}

function groupView() {
  // Gruplara kelime gönderilmez (sadece ana ekranda görünür)
  return {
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

function send(cl) {
  const data = cl.role === 'host' ? hostView() : groupView();
  cl.res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcast() {
  for (const cl of clients) send(cl);
}

setInterval(() => { for (const cl of clients) cl.res.write(': ping\n\n'); }, 20000);

// ---------------------------------------------------------------- yardımcılar
function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function joinUrls() {
  return localAddresses().map((ip) => `http://${ip}:${PORT}`);
}

function isHostReq(req) {
  if (process.env.HOST_HERYERDEN === '1') return true;
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1' || localAddresses().includes(ip);
}

function serveFile(res, file) {
  fs.readFile(path.join(__dirname, 'public', file), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Bulunamadı'); }
    const type = file.endsWith('.html') ? 'text/html; charset=utf-8'
      : file.endsWith('.css') ? 'text/css; charset=utf-8'
      : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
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

// ---------------------------------------------------------------- HTTP
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const isHost = isHostReq(req);

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveFile(res, isHost ? 'ekran.html' : 'grup.html');
  if (req.method === 'GET' && p === '/ekran') return isHost ? serveFile(res, 'ekran.html') : (res.writeHead(403), res.end('Ana ekran sadece öğretmen bilgisayarında açılabilir.'));
  if (req.method === 'GET' && p === '/grup') return serveFile(res, 'grup.html');

  if (req.method === 'GET' && p === '/events') {
    const role = url.searchParams.get('role') === 'host' && isHost ? 'host' : 'group';
    const gid = url.searchParams.get('group');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 1500\n\n');
    const cl = { res, role, groupId: gid === null || gid === '' ? null : Number(gid) };
    clients.add(cl);
    req.on('close', () => { clients.delete(cl); broadcast(); });
    broadcast(); // bağlı grup sayısı değişti
    return;
  }

  if (req.method === 'POST' && p.startsWith('/api/')) {
    const name = p.slice(5);
    const fn = Object.prototype.hasOwnProperty.call(actions, name) && actions[name];
    if (!fn) { res.writeHead(404); return res.end(); }
    const body = await readBody(req);
    try {
      fn(body, { isHost });
      broadcast();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end('Bulunamadı');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  KELİME ÇARKI çalışıyor!\n');
  console.log(`  Ana ekran (bu bilgisayar):  http://localhost:${PORT}`);
  const urls = joinUrls();
  if (urls.length) {
    console.log('  Grup bilgisayarları şu adresi açsın:');
    urls.forEach((u) => console.log('     ' + u));
  }
  console.log('\n  Kapatmak için Ctrl+C\n');
});
