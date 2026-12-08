// Saatli Bomba — sınıf içi soru-cevap oyunu (sunucu tarafı)
// server.js içinden kullanılır:  const bomba = require('./bomba')({ originOf, localAddresses, port });
//                                 if (bomba.handle(req, res, url)) return;
// Öğretmen: /bomba/ekran  (projeksiyon)   Öğrenci: /bomba?oda=1234  (telefon / bilgisayar)
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BANK = require('./public/bomba-sorular.js');

const PTS_CORRECT = 10;      // bomba sendeyken doğru cevap
const PTS_BONUS = 5;         // bekleyenlerin bonus sorusu
const PTS_BOOM = -30;        // bomba elinde patlarsa
const PASS_MS = 10000;       // doğru cevaptan sonra atmak için süre (geçerse rastgele atılır)
const BONUS_LOCK_MS = 5000;  // bonusta yanlış cevaptan sonra bekleme
const BOOM_MS = 6000;        // patlama ekranı, sonra yeni tur
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;

const rnd = (n) => Math.floor(Math.random() * n);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

module.exports = function createBomba({ originOf, localAddresses, port }) {
  const rooms = new Map();

  // ------------------------------------------------------------ oda
  function newCode() {
    for (let i = 0; i < 1000; i++) { const c = String(1000 + rnd(9000)); if (!rooms.has(c)) return c; }
    throw new Error('Oda açılamadı');
  }
  function createRoom(origin) {
    const room = { code: newCode(), token: crypto.randomUUID(), origin, clients: new Set(), touched: Date.now(), S: fresh() };
    rooms.set(room.code, room);
    return room;
  }
  function fresh() {
    return {
      phase: 'setup',           // setup | lobby | playing | boom | over
      paused: false,
      students: [],             // {id, name, key, score, correct, wrong, booms, asked:Set, q, lockUntil, fb}
      pool: [],
      settings: { fuseMin: 30, fuseMax: 60, rounds: 10, showQ: true, bonus: true },
      round: 0,
      holder: null, from: null, stage: 'answer',
      fuseStart: 0, fuseEnd: 0, passEnd: 0, nextAt: 0, pausedAt: 0,
      holderLast: null,         // {ok, answer, at} projeksiyonda kısa geri bildirim
      lastBoom: null,           // {id, round}
      qSerial: 0,
    };
  }

  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) if (now - room.touched > ROOM_IDLE_MS && room.clients.size === 0) rooms.delete(code);
  }, 10 * 60 * 1000).unref();

  // ------------------------------------------------------------ sorular
  function buildPool(cats, custom) {
    const pool = [];
    for (const k of BANK.KATEGORILER) if (cats.includes(k.id)) for (const q of k.sorular) pool.push({ q: q[0], a: q.slice(1) });
    for (const line of String(custom || '').split(/\r?\n/)) {
      const parts = line.split('|').map((x) => clean(x, 160)).filter(Boolean);
      if (parts.length >= 3) pool.push({ q: parts[0], a: parts.slice(1, 5) });
    }
    return pool;
  }
  function newQuestion(S, st) {
    if (!S.pool.length) return null;
    if (st.asked.size >= S.pool.length) st.asked.clear();
    let i;
    do { i = rnd(S.pool.length); } while (st.asked.has(i));
    st.asked.add(i);
    const item = S.pool[i];
    const order = shuffle(item.a.map((_, j) => j));
    return { n: ++S.qSerial, text: item.q, choices: order.map((j) => item.a[j]), correct: order.indexOf(0) };
  }

  // ------------------------------------------------------------ oyun akışı
  const byId = (S, id) => S.students.find((s) => s.id === id);
  const joined = (S) => S.students.filter((s) => s.key);
  function onlineIds(room) {
    const set = new Set();
    for (const c of room.clients) if (c.sid != null) set.add(c.sid);
    return set;
  }
  const playable = (room) => { const on = onlineIds(room); return joined(room.S).filter((s) => on.has(s.id)); };

  function giveBomb(room, st, fromId) {
    const S = room.S;
    S.holder = st.id; S.from = fromId; S.stage = 'answer'; S.holderLast = null;
    st.q = newQuestion(S, st); st.lockUntil = 0; st.fb = null;
  }

  function startRound(room) {
    const S = room.S;
    let cand = playable(room);
    if (cand.length < 2) cand = joined(S);
    if (cand.length < 2) { S.phase = 'lobby'; return; }
    S.round++;
    S.phase = 'playing';
    const notLast = cand.filter((s) => !S.lastBoom || s.id !== S.lastBoom.id);
    const first = (notLast.length ? notLast : cand)[rnd(notLast.length || cand.length)];
    const now = Date.now();
    const min = S.settings.fuseMin, max = Math.max(S.settings.fuseMin, S.settings.fuseMax);
    S.fuseStart = now;
    S.fuseEnd = now + (min + Math.random() * (max - min)) * 1000;
    for (const s of S.students) { s.fb = null; if (s.key && S.settings.bonus) { s.q = newQuestion(S, s); s.lockUntil = 0; } else s.q = null; }
    giveBomb(room, first, null);
  }

  function passTargets(room, holderId) {
    const S = room.S;
    let list = playable(room).filter((s) => s.id !== holderId);
    const noBack = list.filter((s) => s.id !== S.from);
    if (noBack.length) list = noBack; // son atana geri atılamaz (başka kimse yoksa hariç)
    return list;
  }

  function doPass(room, holder, target) {
    const S = room.S;
    holder.q = S.settings.bonus ? newQuestion(S, holder) : null;
    holder.lockUntil = 0;
    giveBomb(room, target, holder.id);
  }

  function boom(room) {
    const S = room.S;
    const v = byId(S, S.holder);
    if (v) { v.score += PTS_BOOM; v.booms++; v.q = null; }
    S.lastBoom = { id: S.holder, round: S.round };
    S.phase = 'boom';
    S.nextAt = Date.now() + BOOM_MS;
  }

  function endGame(S) {
    S.phase = 'over'; S.paused = false; S.holder = null;
    for (const s of S.students) s.q = null;
  }

  // zamanlayıcı: fitil, atma süresi, tur arası
  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const S = room.S;
      if (S.paused) continue;
      let changed = false;
      if (S.phase === 'playing') {
        if (now >= S.fuseEnd) { boom(room); changed = true; }
        else if (S.stage === 'pass' && now >= S.passEnd) {
          const h = byId(S, S.holder), list = passTargets(room, S.holder);
          if (h && list.length) { doPass(room, h, list[rnd(list.length)]); changed = true; }
          else S.passEnd = now + 2000;
        }
      } else if (S.phase === 'boom' && now >= S.nextAt) {
        if (S.round >= S.settings.rounds) endGame(S); else startRound(room);
        changed = true;
      }
      if (changed) broadcast(room);
    }
  }, 200).unref();

  // ------------------------------------------------------------ eylemler
  const hostActions = {
    setup(room, b) {
      const S = room.S;
      const seen = new Map();
      const names = String(b.names || '').split(/\r?\n/).map((n) => clean(n, 30)).filter(Boolean).slice(0, 80).map((n) => {
        const c = (seen.get(n) || 0) + 1; seen.set(n, c);
        return c > 1 ? `${n} (${c})` : n;
      });
      if (names.length < 2) throw new Error('En az 2 öğrenci adı yazın');
      const cats = Array.isArray(b.cats) ? b.cats.map(String) : [];
      const pool = buildPool(cats, b.custom);
      if (pool.length < 5) throw new Error('En az 5 soru gerekli (kategori seçin ya da soru ekleyin)');
      const st = b.settings || {};
      const num = (v, a, z, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(z, Math.max(a, v)) : d; };
      const n = fresh();
      n.settings = {
        fuseMin: num(st.fuseMin, 10, 180, 30), fuseMax: num(st.fuseMax, 10, 240, 60),
        rounds: num(st.rounds, 1, 100, 10), showQ: st.showQ !== false, bonus: st.bonus !== false,
      };
      if (n.settings.fuseMax < n.settings.fuseMin) n.settings.fuseMax = n.settings.fuseMin;
      // Aynı isimle daha önce girmiş öğrencilerin girişini koru
      const oldByName = new Map(S.students.map((s) => [s.name, s]));
      n.students = names.map((name, i) => ({
        id: i + 1, name, key: oldByName.get(name) ? oldByName.get(name).key : null,
        score: 0, correct: 0, wrong: 0, booms: 0, asked: new Set(), q: null, lockUntil: 0, fb: null,
      }));
      n.pool = pool;
      n.phase = 'lobby';
      room.S = n;
      // eski kimliklerle bağlı istemcileri yeni kimliklere eşle
      for (const c of room.clients) if (c.sid != null) {
        const s = n.students.find((x) => x.key && x.key === c.key);
        c.sid = s ? s.id : null;
        if (!s) c.key = null;
      }
    },
    start(room) {
      const S = room.S;
      if (S.phase !== 'lobby') throw new Error('Oyun zaten başladı');
      if (playable(room).length < 2) throw new Error('En az 2 öğrencinin bağlanmış olması gerekli');
      startRound(room);
    },
    pause(room) {
      const S = room.S;
      if (S.paused || (S.phase !== 'playing' && S.phase !== 'boom')) return;
      S.paused = true; S.pausedAt = Date.now();
    },
    resume(room) {
      const S = room.S;
      if (!S.paused) return;
      const d = Date.now() - S.pausedAt;
      S.fuseStart += d; S.fuseEnd += d; S.passEnd += d; S.nextAt += d;
      for (const s of S.students) if (s.lockUntil) s.lockUntil += d;
      S.paused = false;
    },
    end(room) { if (room.S.phase === 'playing' || room.S.phase === 'boom') endGame(room.S); },
    restart(room) {
      const S = room.S;
      for (const s of S.students) { s.score = 0; s.correct = 0; s.wrong = 0; s.booms = 0; s.q = null; s.fb = null; s.lockUntil = 0; }
      Object.assign(S, { phase: 'lobby', paused: false, round: 0, holder: null, from: null, lastBoom: null, holderLast: null });
    },
    reset(room) {
      const S = room.S;
      const keep = S.students;
      room.S = fresh();
      room.S.students = keep; // ayar ekranında isim girişleri korunur (setup yeniden eşler)
      room.S.settings = S.settings;
    },
    release(room, b) {
      const s = byId(room.S, Number(b.id));
      if (!s) return;
      s.key = null;
      for (const c of room.clients) if (c.sid === s.id) { c.sid = null; c.key = null; }
    },
    toggleShow(room) { room.S.settings.showQ = !room.S.settings.showQ; },
  };

  const studentActions = {
    claim(room, b, ctx) {
      const S = room.S;
      if (S.phase === 'setup') throw new Error('Öğretmen henüz isim listesini girmedi');
      const s = byId(S, Number(b.id));
      if (!s) throw new Error('İsim bulunamadı');
      if (s.key && s.key !== b.key) throw new Error('Bu isim zaten seçilmiş. Yanlışlıksa öğretmenine söyle.');
      if (!s.key) s.key = crypto.randomUUID();
      if ((S.phase === 'playing' || S.phase === 'boom') && !s.q && S.settings.bonus && S.holder !== s.id) s.q = newQuestion(S, s);
      ctx.reply = { id: s.id, key: s.key };
    },
    answer(room, b, ctx) {
      const S = room.S, s = ctx.me;
      if (S.phase !== 'playing' || S.paused || !s.q || Number(b.n) !== s.q.n) return;
      const now = Date.now();
      const ok = Number(b.choice) === s.q.correct;
      const answerText = s.q.choices[s.q.correct];
      if (S.holder === s.id) {
        if (S.stage !== 'answer') return;
        S.holderLast = { ok, answer: answerText, at: now };
        if (ok) {
          s.score += PTS_CORRECT; s.correct++;
          s.fb = { ok: true, pts: PTS_CORRECT, at: now };
          s.q = null; S.stage = 'pass'; S.passEnd = now + PASS_MS;
        } else {
          s.wrong++;
          s.fb = { ok: false, answer: answerText, at: now };
          s.q = newQuestion(S, s);
        }
      } else {
        if (!S.settings.bonus || now < s.lockUntil) return;
        if (ok) { s.score += PTS_BONUS; s.correct++; s.fb = { ok: true, pts: PTS_BONUS, bonus: true, at: now }; }
        else { s.wrong++; s.lockUntil = now + BONUS_LOCK_MS; s.fb = { ok: false, answer: answerText, bonus: true, at: now }; }
        s.q = newQuestion(S, s);
      }
    },
    pass(room, b, ctx) {
      const S = room.S, s = ctx.me;
      if (S.phase !== 'playing' || S.paused || S.holder !== s.id || S.stage !== 'pass') return;
      const list = passTargets(room, s.id);
      if (!list.length) throw new Error('Atılacak kimse yok');
      const t = b.target === 'random' ? list[rnd(list.length)] : list.find((x) => x.id === Number(b.target));
      if (!t) throw new Error('Bu kişiye atamazsın');
      doPass(room, s, t);
    },
  };

  // ------------------------------------------------------------ görünümler
  function joinBases(room) {
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(room.origin);
    return local ? localAddresses().map((ip) => `http://${ip}:${port}`) : [room.origin];
  }

  function scoreboard(S) {
    return [...S.students].filter((s) => s.key || s.score).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'tr'))
      .map((s) => ({ id: s.id, name: s.name, score: s.score, booms: s.booms, correct: s.correct }));
  }

  function hostView(room) {
    const S = room.S, on = onlineIds(room), now = Date.now();
    const h = byId(S, S.holder);
    return {
      now, code: room.code, phase: S.phase, paused: S.paused,
      bases: joinBases(room),
      students: S.students.map((s) => ({ id: s.id, name: s.name, joined: !!s.key, online: on.has(s.id), score: s.score })),
      board: scoreboard(S),
      settings: S.settings, poolSize: S.pool.length, round: S.round,
      holder: h ? { id: h.id, name: h.name } : null,
      from: S.from ? (byId(S, S.from) || {}).name : null,
      stage: S.stage,
      holderQ: h && h.q && S.settings.showQ && S.stage === 'answer' ? { n: h.q.n, text: h.q.text, choices: h.q.choices } : null,
      holderLast: S.holderLast && now - S.holderLast.at < 2500 ? S.holderLast : null,
      fuseStart: S.fuseStart, fuseEnd: S.fuseEnd, passEnd: S.passEnd, nextAt: S.nextAt, pausedAt: S.pausedAt,
      lastBoom: S.lastBoom ? { name: (byId(S, S.lastBoom.id) || {}).name, round: S.lastBoom.round } : null,
    };
  }

  function studentView(room, sid) {
    const S = room.S, now = Date.now();
    const base = { now, code: room.code, phase: S.phase, paused: S.paused, round: S.round, rounds: S.settings.rounds };
    const s = sid != null ? byId(S, sid) : null;
    if (!s) return { ...base, names: S.students.map((x) => ({ id: x.id, name: x.name, taken: !!x.key })) };
    const board = scoreboard(S);
    const h = byId(S, S.holder);
    const v = {
      ...base,
      me: { id: s.id, name: s.name, score: s.score, rank: board.findIndex((x) => x.id === s.id) + 1, of: board.length },
      holder: h ? { id: h.id, name: h.name } : null,
      iHold: S.holder === s.id && (S.phase === 'playing'),
      stage: S.stage,
      q: s.q && S.phase === 'playing' ? { n: s.q.n, text: s.q.text, choices: s.q.choices } : null,
      lockUntil: s.lockUntil,
      fb: s.fb && now - s.fb.at < 2500 ? s.fb : null,
      bonus: S.settings.bonus,
      lastBoom: S.lastBoom && S.phase === 'boom' ? { name: (byId(S, S.lastBoom.id) || {}).name, me: S.lastBoom.id === s.id, pts: PTS_BOOM } : null,
    };
    if (v.iHold && S.stage === 'pass') { v.targets = passTargets(room, s.id).map((x) => ({ id: x.id, name: x.name })); v.passEnd = S.passEnd; }
    if (S.phase === 'over') v.top = board.slice(0, 10);
    return v;
  }

  function broadcast(room) {
    room.touched = Date.now();
    let host = null;
    for (const c of room.clients) {
      let data;
      if (c.role === 'host') data = host || (host = JSON.stringify(hostView(room)));
      else data = JSON.stringify(studentView(room, c.sid));
      c.res.write(`data: ${data}\n\n`);
    }
  }
  // geri bildirim balonlarının kaybolması ve bağlantı canlılığı için
  setInterval(() => {
    for (const room of rooms.values()) {
      if (room.S.phase === 'playing' || room.S.phase === 'boom') broadcast(room);
      else for (const c of room.clients) c.res.write(': ping\n\n');
    }
  }, 1500).unref();

  // ------------------------------------------------------------ HTTP
  const PUB = path.join(__dirname, 'public');
  function serve(res, file, type) {
    fs.readFile(path.join(PUB, file), (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Bulunamadı'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  }
  function json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }
  function readBody(req) {
    return new Promise((resolve) => {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2e5) req.destroy(); });
      req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
    });
  }

  async function handleApi(req, res, name) {
    const b = await readBody(req);
    if (name === 'create') {
      const room = createRoom(originOf(req));
      return json(res, 200, { ok: true, code: room.code, token: room.token });
    }
    const room = rooms.get(clean(b.oda, 8));
    if (!room) return json(res, 404, { ok: false, noRoom: true, error: 'Bu kodla açık bir oyun yok' });
    const isHost = !!b.token && b.token === room.token;
    if (name === 'check') { if (isHost) room.origin = originOf(req); return json(res, 200, { ok: true, isHost }); }
    try {
      if (Object.prototype.hasOwnProperty.call(hostActions, name)) {
        if (!isHost) throw new Error('Bu işlem sadece öğretmen ekranından yapılabilir');
        hostActions[name](room, b);
        broadcast(room);
        return json(res, 200, { ok: true });
      }
      if (Object.prototype.hasOwnProperty.call(studentActions, name)) {
        const ctx = {};
        if (name !== 'claim') {
          const me = byId(room.S, Number(b.sid));
          if (!me || !me.key || me.key !== b.key) return json(res, 403, { ok: false, lost: true, error: 'Girişin geçersiz, ismini tekrar seç' });
          ctx.me = me;
        }
        studentActions[name](room, b, ctx);
        broadcast(room);
        return json(res, 200, { ok: true, ...(ctx.reply || {}) });
      }
      return json(res, 404, { ok: false, error: 'Bilinmeyen işlem' });
    } catch (e) {
      return json(res, 400, { ok: false, error: e.message });
    }
  }

  function handle(req, res, url) {
    const p = url.pathname;
    if (p !== '/bomba' && !p.startsWith('/bomba/')) return false;
    if (req.method === 'GET' && (p === '/bomba' || p === '/bomba/')) { serve(res, 'bomba.html', 'text/html; charset=utf-8'); return true; }
    if (req.method === 'GET' && p === '/bomba/ekran') { serve(res, 'bomba-ekran.html', 'text/html; charset=utf-8'); return true; }
    if (req.method === 'GET' && p === '/bomba/qr.js') { serve(res, 'qr.js', 'text/javascript; charset=utf-8'); return true; }
    if (req.method === 'GET' && p === '/bomba/sorular.js') { serve(res, 'bomba-sorular.js', 'text/javascript; charset=utf-8'); return true; }
    if (req.method === 'GET' && p === '/bomba/events') {
      const room = rooms.get(url.searchParams.get('oda') || '');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      if (!room) { res.write('retry: 600000\n'); res.end('data: {"noRoom":true}\n\n'); return true; }
      res.write('retry: 1500\n\n');
      const c = { res, role: 'student', sid: null, key: null };
      if (url.searchParams.get('token') === room.token) c.role = 'host';
      else {
        const s = byId(room.S, Number(url.searchParams.get('sid')));
        const key = url.searchParams.get('key');
        if (s && s.key && s.key === key) { c.sid = s.id; c.key = key; }
      }
      room.clients.add(c);
      req.on('close', () => { room.clients.delete(c); broadcast(room); });
      broadcast(room);
      return true;
    }
    if (req.method === 'POST' && p.startsWith('/bomba/api/')) { handleApi(req, res, p.slice('/bomba/api/'.length)); return true; }
    res.writeHead(404); res.end('Bulunamadı');
    return true;
  }

  return { handle, rooms };
};
