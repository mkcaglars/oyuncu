// Hain Kim? — tarayıcı istemcisi
'use strict';
(function () {
  const S = window.HK;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const colorOf = (i) => (S.COLORS[i] || S.COLORS[0]).hex;
  const fmt = (ms) => Math.ceil(ms / 1000);

  // ------------------------------------------------------------ durum
  const G = {
    ws: null, id: null, token: null, code: null, joined: false, wantName: '',
    roster: { players: [], host: null, settings: {}, min: 4 },
    snap: null, phase: null,
    me: { x: 0, y: 0, tp: -1, fx: 1 },
    others: new Map(),   // id -> {x,y,tx,ty,dead,fx}
    role: { traitor: false, partners: [] },
    chat: [],
    mg: null,            // açık mini görev
    voteSel: null,
  };
  const playerById = (id) => G.roster.players.find((p) => p.id === id);
  const nameOf = (id) => (playerById(id) || { name: '?' }).name;

  // ------------------------------------------------------------ giriş
  const qs = new URLSearchParams(location.search);
  $('adIn').value = localStorage.getItem('hk_ad') || '';
  if (qs.get('oda')) $('kodIn').value = qs.get('oda');

  function girisHata(t) { $('girisHata').textContent = t || ''; }
  $('kurBtn').onclick = () => begin('create');
  $('katilBtn').onclick = () => begin('join');
  $('kodIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') begin('join'); });
  $('adIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') begin($('kodIn').value ? 'join' : 'create'); });

  function begin(kind) {
    const name = $('adIn').value.trim();
    if (!name) return girisHata('Önce adını yaz.');
    localStorage.setItem('hk_ad', name);
    G.wantName = name;
    const code = $('kodIn').value.trim();
    if (kind === 'join' && !/^\d{4}$/.test(code)) return girisHata('4 haneli oda kodunu yaz.');
    connect(kind === 'create' ? { t: 'create', name } : { t: 'join', code, name, token: localStorage.getItem('hk_tok_' + code) });
  }

  // Sayfa yenilenirse aynı oyuncu olarak geri dön
  if (qs.get('oda') && localStorage.getItem('hk_tok_' + qs.get('oda'))) {
    const code = qs.get('oda');
    connect({ t: 'join', code, name: $('adIn').value, token: localStorage.getItem('hk_tok_' + code) });
  }

  // ------------------------------------------------------------ bağlantı
  let firstMsg = null, retry = 0;
  function connect(hello) {
    firstMsg = hello;
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    G.ws = ws;
    ws.onopen = () => { retry = 0; ws.send(JSON.stringify(firstMsg)); };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
    ws.onclose = () => {
      if (G.ws !== ws) return;
      if (!G.joined) { girisHata('Sunucuya bağlanılamadı. Sunucu uyanıyor olabilir, birkaç saniye sonra tekrar dene.'); return; }
      $('baglanti').classList.remove('hidden');
      retry++;
      setTimeout(() => { if (G.ws === ws) connect({ t: 'join', code: G.code, token: G.token, name: G.wantName }); }, Math.min(500 * retry, 4000));
    };
  }
  const sendMsg = (m) => { if (G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify(m)); };

  function handle(m) {
    switch (m.t) {
      case 'welcome':
        G.joined = true; G.id = m.id; G.token = m.token; G.code = m.code;
        localStorage.setItem('hk_tok_' + m.code, m.token);
        history.replaceState(null, '', '?oda=' + m.code);
        $('giris').classList.add('hidden'); $('oyun').classList.remove('hidden'); $('baglanti').classList.add('hidden');
        $('kodYazi').textContent = m.code; $('lobiKod').textContent = m.code;
        $('paylas').textContent = 'Arkadaşların bu adresi açsın: ' + location.origin + '/?oda=' + m.code;
        G.me.tp = -1;
        resize();
        break;
      case 'err':
        if (m.noRoom && G.code) { localStorage.removeItem('hk_tok_' + G.code); }
        G.joined = false; G.ws = null;
        $('oyun').classList.add('hidden'); $('giris').classList.remove('hidden');
        girisHata(m.text);
        break;
      case 'roster': G.roster = m; renderLobby(); break;
      case 's': onSnap(m); break;
      case 'role':
        G.role = { traitor: m.traitor, partners: m.partners || [] };
        if (!m.quiet) showRole(m);
        break;
      case 'killed':
        closeMg();
        $('olumEkran').classList.remove('hidden');
        setTimeout(() => $('olumEkran').classList.add('hidden'), 3500);
        break;
      case 'meeting':
        closeMg(); G.voteSel = null;
        G.chat = []; G.mtSig = '';
        renderChats();
        break;
      case 'eject': showEject(m); break;
      case 'end': showEnd(m); break;
      case 'chat': G.chat.push(m); if (G.chat.length > 100) G.chat.shift(); renderChats(); break;
      case 'msg': toast(m.text); break;
      case 'kicked': case 'replaced':
        G.joined = false; G.ws = null;
        if (m.t === 'kicked') localStorage.removeItem('hk_tok_' + G.code);
        $('oyun').classList.add('hidden'); $('giris').classList.remove('hidden');
        girisHata(m.t === 'kicked' ? 'Oda kurucusu seni odadan çıkardı.' : 'Bu oyuncuyla başka bir sekmeden bağlanıldı.');
        break;
    }
  }

  function toast(text) {
    const t = el('div', 'toast', text);
    $('toastlar').appendChild(t);
    setTimeout(() => t.remove(), 4600);
  }

  // ------------------------------------------------------------ anlık durum
  function onSnap(s) {
    const prev = G.phase;
    G.snap = s; G.phase = s.ph;
    if (s.me.tp !== G.me.tp) { G.me.x = s.me.x; G.me.y = s.me.y; G.me.tp = s.me.tp; }
    const seen = new Set();
    for (const [id, x, y, dead] of s.pl) {
      if (id === G.id) continue;
      seen.add(id);
      let o = G.others.get(id);
      if (!o || Math.hypot(o.tx - x, o.ty - y) > 300) { o = { x, y, tx: x, ty: y, fx: 1 }; G.others.set(id, o); }
      if (x !== o.tx) o.fx = x > o.tx ? 1 : -1;
      o.tx = x; o.ty = y; o.dead = !!dead;
    }
    for (const id of [...G.others.keys()]) if (!seen.has(id)) G.others.delete(id);

    if (prev !== s.ph) onPhase(prev, s.ph);
    updateHud();
    if (s.ph === 'meeting') renderMeeting();
  }

  function onPhase(prev, ph) {
    $('lobi').classList.toggle('hidden', ph !== 'lobby');
    $('toplanti').classList.toggle('hidden', ph !== 'meeting');
    if (ph !== 'eject' && ph !== 'end') $('sonuc').classList.add('hidden'); // sonuç ekranı 'eject'/'end' olaylarıyla açılır
    if (ph === 'lobby') { G.role = { traitor: false, partners: [] }; G.chat = []; renderChats(); }
    if (ph !== 'play') closeMg();
    if (ph !== 'roles') $('rolEkran').classList.add('hidden');
    renderLobby();
  }

  // ------------------------------------------------------------ HUD
  function updateHud() {
    const s = G.snap, me = s.me, ph = s.ph;
    const inGame = ph === 'play' || ph === 'meeting' || ph === 'eject' || ph === 'roles';
    $('ust').classList.toggle('hidden', !inGame);
    $('barDolu').style.width = Math.round(s.bar * 100) + '%';
    $('gorevler').classList.toggle('hidden', !inGame);
    $('eylemler').classList.toggle('hidden', ph !== 'play');

    // görev listesi
    const g = $('gorevler');
    g.textContent = '';
    if (inGame) {
      if (me.traitor) {
        g.appendChild(el('div', 'hain', 'Sen bir HAİNSİN.'));
        if (G.role.partners.length) g.appendChild(el('div', 'hain', 'Ortakların: ' + G.role.partners.map(nameOf).join(', ')));
        g.appendChild(el('h3', null, 'Sahte görevler'));
      } else g.appendChild(el('h3', null, me.dead ? 'Görevler (hayalet)' : 'Görevler'));
      for (const t of me.tasks) {
        const st = S.STATIONS.find((x) => x.id === t.s);
        const r = S.roomAt(st.x, st.y);
        g.appendChild(el('div', 'g' + (t.done ? ' bitti' : ''), (r ? r.name + ': ' : '') + st.name));
      }
    }

    // sabotaj bandı
    const b = $('sabBant');
    if (s.sab && ph === 'play') {
      b.classList.remove('hidden');
      if (s.sab.k === 'isik') b.textContent = '⚡ IŞIKLAR KESİK — Makine Dairesindeki sigorta kutusunu onarın';
      else {
        const v = (id) => (s.sab.fixed[id] ? '✓' : '✗');
        b.textContent = `⚠ GÖVDE ÇATLAĞI ${fmt(s.sab.tl)} sn — Üst vana ${v('g1')} · Alt vana ${v('g2')}`;
      }
    } else b.classList.add('hidden');

    // eylem düğmeleri
    if (ph === 'play') {
      const use = findUsable();
      $('kullanBtn').classList.toggle('aktif', !!use);
      $('kullanBtn').disabled = !use;
      const canReport = !me.dead && nearestBody();
      $('raporBtn').classList.toggle('hidden', me.dead);
      $('raporBtn').disabled = !canReport;
      $('raporBtn').classList.toggle('aktif', !!canReport);
      const tr = me.traitor;
      $('olBtn').classList.toggle('hidden', !tr || me.dead);
      $('isikBtn').classList.toggle('hidden', !tr);
      $('govdeBtn').classList.toggle('hidden', !tr);
      if (tr) {
        const target = !me.dead && me.kill === 0 && killTarget();
        setCd($('olBtn'), me.kill); $('olBtn').disabled = !target; $('olBtn').classList.toggle('aktif', !!target);
        const sabOk = !s.sab && me.sab === 0;
        setCd($('isikBtn'), s.sab ? 0 : me.sab); setCd($('govdeBtn'), s.sab ? 0 : me.sab);
        $('isikBtn').disabled = !sabOk; $('govdeBtn').disabled = !sabOk;
      }
    }
  }
  function setCd(btn, ms) {
    let c = btn.querySelector('.sayac');
    if (ms > 0) { if (!c) { c = el('span', 'sayac'); btn.appendChild(c); } c.textContent = fmt(ms); }
    else if (c) c.remove();
  }

  function findUsable() {
    const s = G.snap; if (!s || s.ph !== 'play') return null;
    const me = s.me, x = G.me.x, y = G.me.y;
    let best = null, bd = S.USE_RANGE;
    const consider = (o, kind) => { const d = S.dist(x, y, o.x, o.y); if (d <= bd) { bd = d; best = { kind, o }; } };
    for (const t of me.tasks) if (!t.done) consider(S.STATIONS.find((st) => st.id === t.s), 'task');
    if (s.sab && !me.dead) for (const p of S.PANELS) if (p.sab === s.sab.k && !s.sab.fixed[p.id]) consider(p, 'fix');
    if (!me.dead && me.em > 0) consider(S.BUTTON, 'button');
    return best;
  }
  function nearestBody() {
    const s = G.snap; if (!s) return null;
    return s.bodies.find(([, bx, by]) => S.dist(G.me.x, G.me.y, bx, by) <= S.REPORT_RANGE);
  }
  function killTarget() {
    for (const [id, o] of G.others) {
      if (o.dead || G.role.partners.includes(id)) continue;
      if (S.dist(G.me.x, G.me.y, o.tx, o.ty) <= S.KILL_RANGE - 5) return id;
    }
    return null;
  }

  // ------------------------------------------------------------ eylemler
  function doUse() {
    const u = findUsable(); if (!u) return;
    if (u.kind === 'button') { sendMsg({ t: 'emergency' }); return; }
    if (u.kind === 'task') openTask(u.o);
    if (u.kind === 'fix') openFix(u.o);
  }
  const doReport = () => sendMsg({ t: 'report' });
  const doKill = () => sendMsg({ t: 'kill' });
  $('kullanBtn').onclick = doUse;
  $('raporBtn').onclick = doReport;
  $('olBtn').onclick = doKill;
  $('isikBtn').onclick = () => sendMsg({ t: 'sabotage', k: 'isik' });
  $('govdeBtn').onclick = () => sendMsg({ t: 'sabotage', k: 'govde' });

  // ------------------------------------------------------------ mini görevler
  function openTask(st) { openMg(st.name, st.kind, () => sendMsg({ t: 'task', s: st.id }), st); }
  function openFix(p) { openMg(p.name, 'tut', () => sendMsg({ t: 'fix', id: p.id }), p, 1800); }

  function closeMg() {
    if (!G.mg) return;
    if (G.mg.cleanup) G.mg.cleanup();
    G.mg = null;
    $('gorevModal').classList.add('hidden');
  }
  $('mgKapat').onclick = closeMg;

  function openMg(title, kind, onDone, at, holdMs) {
    closeMg();
    const box = $('mg'); box.textContent = '';
    $('mgBaslik').textContent = title;
    $('gorevModal').classList.remove('hidden');
    G.mg = { at, cleanup: null };
    const finish = () => {
      onDone();
      box.textContent = ''; box.appendChild(el('div', 'tamam', '✓'));
      setTimeout(closeMg, 600);
    };
    MINI[kind](box, finish, holdMs);
  }

  const MINI = {
    kod(box, finish) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      let typed = '';
      box.appendChild(el('div', null, 'Ekrandaki kodu gir:'));
      box.appendChild(el('div', 'ekranKod', code));
      const out = el('div', 'girilen', '');
      box.appendChild(out);
      const pad = el('div', 'tus');
      for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓']) {
        const b = el('button', null, k);
        b.onclick = () => {
          if (k === '⌫') typed = typed.slice(0, -1);
          else if (k === '✓') { if (typed === code) return finish(); out.classList.remove('salla'); void out.offsetWidth; out.classList.add('salla'); typed = ''; }
          else if (typed.length < 4) typed += k;
          out.textContent = typed;
          if (typed === code) finish();
        };
        pad.appendChild(b);
      }
      box.appendChild(pad);
    },
    tut(box, finish, ms) {
      ms = ms || 3000;
      const b = el('button', 'tutBtn'); const fill = el('div', 'dolum'); b.appendChild(fill); b.appendChild(el('span', null, 'BASILI TUT'));
      box.appendChild(b);
      let start = 0, raf = 0, done = false;
      const step = () => {
        const p = Math.min(1, (performance.now() - start) / ms);
        fill.style.height = p * 100 + '%';
        if (p >= 1) { done = true; finish(); return; }
        raf = requestAnimationFrame(step);
      };
      const down = (e) => { e.preventDefault(); if (done) return; start = performance.now(); raf = requestAnimationFrame(step); };
      const up = () => { cancelAnimationFrame(raf); if (!done) fill.style.height = '0'; };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up); b.addEventListener('pointercancel', up);
      G.mg.cleanup = () => cancelAnimationFrame(raf);
    },
    ayar(box, finish) {
      const target = 10 + Math.floor(Math.random() * 80);
      let start = Math.floor(Math.random() * 100);
      while (Math.abs(start - target) < 25) start = Math.floor(Math.random() * 100);
      const wrap = el('div', 'ayarKutu');
      wrap.appendChild(el('div', null, 'Kaydırıcıyı sarı çizgiye getir ve bırak'));
      const bar = el('div', 'hedefCubuk'); const mark = el('i'); mark.style.left = `calc(${target}% - 2px)`; bar.appendChild(mark);
      const inp = el('input'); inp.type = 'range'; inp.min = 0; inp.max = 100; inp.value = start;
      const val = el('div', null, '');
      wrap.appendChild(bar); wrap.appendChild(inp); wrap.appendChild(val);
      box.appendChild(wrap);
      const check = () => { val.textContent = Math.abs(inp.value - target) <= 3 ? 'Tam isabet!' : ''; };
      inp.oninput = check;
      inp.onchange = () => { if (Math.abs(inp.value - target) <= 3) finish(); };
    },
    sira(box, finish) {
      const n = 6; let next = 1;
      box.appendChild(el('div', null, 'Sayılara küçükten büyüğe sırayla bas'));
      const grid = el('div', 'sira');
      const nums = Array.from({ length: n }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
      for (const k of nums) {
        const b = el('button', null, String(k));
        b.onclick = () => {
          if (k === next) { b.classList.add('ok'); b.disabled = true; next++; if (next > n) finish(); }
          else {
            next = 1;
            grid.querySelectorAll('button').forEach((x) => { x.classList.remove('ok'); x.disabled = false; });
            grid.classList.remove('salla'); void grid.offsetWidth; grid.classList.add('salla');
          }
        };
        grid.appendChild(b);
      }
      box.appendChild(grid);
    },
  };

  // ------------------------------------------------------------ lobi
  const selIds = { aHain: 'traitors', aGorev: 'tasks', aKill: 'killCd', aTart: 'discuss', aOy: 'vote', aOnay: 'confirm' };
  for (const [elId, key] of Object.entries(selIds)) {
    $(elId).onchange = () => {
      const v = $(elId).value;
      sendMsg({ t: 'settings', [key]: key === 'confirm' ? v === '1' : Number(v) });
    };
  }
  $('baslaBtn').onclick = () => sendMsg({ t: 'start' });
  $('cikBtn').onclick = () => {
    sendMsg({ t: 'leave' });
    localStorage.removeItem('hk_tok_' + G.code);
    G.joined = false; const ws = G.ws; G.ws = null; if (ws) ws.close();
    history.replaceState(null, '', location.pathname);
    $('oyun').classList.add('hidden'); $('giris').classList.remove('hidden'); girisHata('');
  };
  $('lobiyeBtn').onclick = () => sendMsg({ t: 'lobby' });

  function renderLobby() {
    const r = G.roster, host = r.host === G.id;
    const ul = $('oyuncular'); ul.textContent = '';
    for (const p of r.players) {
      const li = el('li', p.on ? '' : 'kapali');
      const d = el('span', 'nokta'); d.style.background = colorOf(p.color); li.appendChild(d);
      li.appendChild(el('span', null, p.name + (p.id === G.id ? ' (sen)' : '') + (p.id === r.host ? ' 👑' : '')));
      if (host && p.id !== G.id) { const k = el('button', 'cik', '✕'); k.title = 'Odadan çıkar'; k.onclick = () => sendMsg({ t: 'kick', id: p.id }); li.appendChild(k); }
      ul.appendChild(li);
    }
    const rk = $('renkler'); rk.textContent = '';
    const used = new Map(r.players.map((p) => [p.color, p.id]));
    S.COLORS.forEach((c, i) => {
      const b = el('button'); b.style.background = c.hex; b.title = c.name;
      if (used.get(i) === G.id) b.classList.add('sec');
      else if (used.has(i)) b.disabled = true;
      b.onclick = () => sendMsg({ t: 'color', c: i });
      rk.appendChild(b);
    });
    const st = r.settings || {};
    const setSel = (id, v) => {
      const s = $(id); const sv = String(v);
      if (![...s.options].some((o) => o.value === sv)) s.appendChild(el('option', null, sv));
      s.value = sv; s.disabled = !host;
    };
    setSel('aHain', st.traitors); setSel('aGorev', st.tasks); setSel('aKill', st.killCd);
    setSel('aTart', st.discuss); setSel('aOy', st.vote); setSel('aOnay', st.confirm ? 1 : 0);
    $('baslaBtn').classList.toggle('hidden', !host);
    $('baslaBtn').disabled = r.players.length < r.min;
    $('lobiNot').textContent = r.players.length < r.min
      ? `Başlamak için en az ${r.min} oyuncu gerekli (şu an ${r.players.length}).`
      : host ? 'Hazır olduğunuzda oyunu başlat.' : 'Oda kurucusunun oyunu başlatması bekleniyor…';
    $('lobiyeBtn').classList.toggle('hidden', !host);
  }

  // ------------------------------------------------------------ sohbet
  for (const id of ['lobiSohbet', 'mtSohbet']) {
    const f = $(id).querySelector('form'), inp = f.querySelector('input');
    f.onsubmit = (e) => { e.preventDefault(); if (inp.value.trim()) sendMsg({ t: 'chat', text: inp.value }); inp.value = ''; };
  }
  function renderChats() {
    for (const id of ['lobiSohbet', 'mtSohbet']) {
      const box = $(id).querySelector('.mesajlar'); box.textContent = '';
      for (const m of G.chat) {
        const p = playerById(m.from) || { name: '?', color: 0 };
        const d = el('div', 'm' + (m.ghost ? ' hayalet' : ''));
        const n = el('b', null, (m.ghost ? '👻 ' : '') + p.name + ': '); n.style.color = colorOf(p.color);
        d.appendChild(n); d.appendChild(document.createTextNode(m.text));
        box.appendChild(d);
      }
      box.scrollTop = box.scrollHeight;
    }
  }

  // ------------------------------------------------------------ rol, toplantı, sonuç
  function showRole(m) {
    const r = $('rolEkran');
    r.querySelector('.rol').textContent = m.traitor ? 'HAİN' : 'ARAŞTIRMACI';
    r.querySelector('.rol').style.color = m.traitor ? 'var(--red)' : 'var(--accent)';
    r.querySelector('p').textContent = m.traitor
      ? 'Fark edilmeden araştırmacıları ele geçir, sabotaj yap ve şüpheyi başkasına at.' +
        (m.partners && m.partners.length ? ' Ortakların: ' + m.partners.map(nameOf).join(', ') : '')
      : `Görevlerini tamamla ve aranızdaki ${m.traitorCount > 1 ? m.traitorCount + ' haini' : 'haini'} bul.`;
    r.classList.remove('hidden');
  }

  $('pasBtn').onclick = () => sendMsg({ t: 'vote', target: 'skip' });
  $('oylaBtn').onclick = () => { if (G.voteSel !== null) sendMsg({ t: 'vote', target: G.voteSel }); };

  function renderMeeting() {
    const s = G.snap, mt = s.mt; if (!mt) return;
    $('mtBaslik').textContent = mt.body !== null ? '☠ CESET BULUNDU' : '🚨 ACİL TOPLANTI';
    const voting = mt.voteIn === 0;
    const sureYazi = voting ? `Oylama: ${fmt(s.tl)} sn` : `Tartışma: ${fmt(mt.voteIn)} sn (sonra oylama)`;
    // DOM'u yalnızca bir şey değişince yeniden kur (yoksa tıklamalar kaybolur)
    const sig = [voting, s.me.dead, G.voteSel, mt.voted.join(), s.pl.map((p) => p[0] + ':' + p[3]).join(), G.roster.players.length].join('|');
    if (sig === G.mtSig) { const su = $('mtSure'); if (su) su.textContent = sureYazi; return; }
    G.mtSig = sig;
    $('mtBilgi').textContent = '';
    $('mtBilgi').appendChild(document.createTextNode(
      nameOf(mt.caller) + (mt.body !== null ? ` toplantı çağırdı: ${nameOf(mt.body)} ölü bulundu. ` : ' acil toplantı çağırdı. ')));
    const sure = el('span', null, sureYazi);
    sure.id = 'mtSure'; $('mtBilgi').appendChild(sure);

    const iAlive = !s.me.dead, iVoted = mt.voted.includes(G.id);
    const alive = new Set(s.pl.filter((p) => !p[3]).map((p) => p[0]));
    const box = $('kartlar'); box.textContent = '';
    for (const p of G.roster.players) {
      const isAlive = alive.has(p.id);
      const c = el('button', 'okart' + (isAlive ? '' : ' olu') + (G.voteSel === p.id ? ' secili' : ''));
      const d = el('span', 'nokta'); d.style.cssText = `width:28px;height:28px;background:${colorOf(p.color)}`;
      c.appendChild(d);
      const nm = el('span', null, p.name + (p.id === G.id ? ' (sen)' : ''));
      if (G.role.traitor && G.role.partners.includes(p.id)) nm.style.color = 'var(--red)';
      c.appendChild(nm);
      if (mt.voted.includes(p.id)) c.appendChild(el('span', 'rozet', 'oyladı'));
      c.disabled = !(voting && iAlive && !iVoted && isAlive);
      c.onclick = () => { G.voteSel = p.id; renderMeeting(); };
      box.appendChild(c);
    }
    $('oylaBtn').disabled = !(voting && iAlive && !iVoted && G.voteSel !== null);
    $('pasBtn').disabled = !(voting && iAlive && !iVoted);
    $('oylaBtn').textContent = iVoted ? 'Oyunu verdin' : G.voteSel !== null ? nameOf(G.voteSel) + ' için oy ver' : 'Bir oyuncu seç';
  }

  function showEject(m) {
    const o = $('sonuc');
    o.querySelector('h1').style.color = '';
    let title, sub = '';
    if (m.id === null) { title = m.tie ? 'Oylar eşit — kimse atılmadı.' : 'Kimse atılmadı.'; }
    else {
      title = nameOf(m.id) + ' üsten atıldı.';
      if (m.wasTraitor === true) sub = nameOf(m.id) + ' bir HAİNDİ.';
      else if (m.wasTraitor === false) sub = nameOf(m.id) + ' hain DEĞİLDİ.';
    }
    if (m.traitorsLeft !== null && m.traitorsLeft !== undefined) sub += ` Geriye ${m.traitorsLeft} hain kaldı.`;
    o.querySelector('h1').textContent = title;
    o.querySelector('p').textContent = sub;
    const ek = $('sonucEk'); ek.textContent = '';
    const by = {};
    for (const [voter, target] of Object.entries(m.votes || {})) (by[target] = by[target] || []).push(Number(voter));
    for (const [target, voters] of Object.entries(by)) {
      const row = el('div', null, (target === 'skip' ? 'Pas' : nameOf(Number(target))) + ': ');
      row.style.margin = '4px';
      for (const v of voters) { const d = el('span', 'nokta'); d.style.cssText = `display:inline-block;margin:0 2px;vertical-align:middle;background:${colorOf((playerById(v) || {}).color)}`; d.title = nameOf(v); row.appendChild(d); }
      ek.appendChild(row);
    }
    $('lobiyeBtn').classList.add('hidden');
    o.classList.remove('hidden');
  }

  function showEnd(m) {
    const o = $('sonuc');
    const crew = m.winner === 'crew';
    const won = crew !== G.role.traitor;
    o.querySelector('h1').textContent = (crew ? 'ARAŞTIRMACILAR' : 'HAİNLER') + ' KAZANDI' + (won ? ' 🎉' : '');
    o.querySelector('h1').style.color = crew ? 'var(--accent)' : 'var(--red)';
    o.querySelector('p').textContent = m.reason;
    const ek = $('sonucEk'); ek.textContent = '';
    ek.appendChild(el('div', null, (m.traitors.length > 1 ? 'Hainler: ' : 'Hain: ') + m.traitors.map(nameOf).join(', ')));
    $('lobiyeBtn').classList.toggle('hidden', G.roster.host !== G.id);
    o.classList.remove('hidden');
  }

  // ------------------------------------------------------------ giriş aygıtları
  const keys = new Set();
  const typing = () => document.activeElement && document.activeElement.tagName === 'INPUT';
  addEventListener('keydown', (e) => {
    if (typing()) return;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') closeMg();
    if (G.mg) return;
    keys.add(k);
    if (G.phase === 'play') {
      if (k === 'e' || k === ' ') { e.preventDefault(); doUse(); }
      if (k === 'r') doReport();
      if (k === 'q') doKill();
    }
    if (k.startsWith('arrow')) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());

  // dokunmatik sanal kol (ekranın sol yarısı)
  const joy = { id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
  const cv = $('cv');
  cv.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || joy.id !== null) return;
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.dx = joy.dy = 0;
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joy.id) return;
    const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, d = Math.hypot(dx, dy);
    if (d < 8) { joy.dx = joy.dy = 0; return; }
    const k = Math.min(1, d / 60);
    joy.dx = (dx / d) * k; joy.dy = (dy / d) * k;
  });
  const joyEnd = (e) => { if (e.pointerId === joy.id) { joy.id = null; joy.dx = joy.dy = 0; } };
  cv.addEventListener('pointerup', joyEnd); cv.addEventListener('pointercancel', joyEnd);

  function inputDir() {
    let dx = 0, dy = 0;
    if (keys.has('a') || keys.has('arrowleft')) dx--;
    if (keys.has('d') || keys.has('arrowright')) dx++;
    if (keys.has('w') || keys.has('arrowup')) dy--;
    if (keys.has('s') || keys.has('arrowdown')) dy++;
    if (joy.id !== null) { dx = joy.dx; dy = joy.dy; }
    const d = Math.hypot(dx, dy);
    if (d > 1) { dx /= d; dy /= d; }
    return [dx, dy];
  }

  // ------------------------------------------------------------ çizim
  const ctx = cv.getContext('2d');
  const dark = document.createElement('canvas'), dctx = dark.getContext('2d');
  let VW = 0, VH = 0, DPR = 1, zoom = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    VW = innerWidth; VH = innerHeight;
    cv.width = VW * DPR; cv.height = VH * DPR;
    dark.width = cv.width; dark.height = cv.height;
    zoom = Math.max(0.55, Math.min(1.25, Math.min(VW, VH) / 820));
  }
  addEventListener('resize', resize);
  resize();

  // statik harita bir kez çizilir
  const mapCv = document.createElement('canvas');
  mapCv.width = S.W; mapCv.height = S.H;
  (function drawMap() {
    const m = mapCv.getContext('2d');
    m.fillStyle = '#060a14'; m.fillRect(0, 0, S.W, S.H);
    m.fillStyle = '#34446b';
    for (const a of S.AREAS) m.fillRect(a.x - 12, a.y - 12, a.w + 24, a.h + 24);
    for (const a of S.CORRIDORS) { m.fillStyle = '#141c2e'; m.fillRect(a.x, a.y, a.w, a.h); }
    for (const r of S.ROOMS) { m.fillStyle = '#1a2440'; m.fillRect(r.x, r.y, r.w, r.h); }
    // zemin karoları
    m.strokeStyle = 'rgba(255,255,255,.035)'; m.lineWidth = 2;
    for (const a of S.AREAS) {
      m.save(); m.beginPath(); m.rect(a.x, a.y, a.w, a.h); m.clip();
      for (let x = Math.floor(a.x / 60) * 60; x < a.x + a.w; x += 60) { m.beginPath(); m.moveTo(x, a.y); m.lineTo(x, a.y + a.h); m.stroke(); }
      for (let y = Math.floor(a.y / 60) * 60; y < a.y + a.h; y += 60) { m.beginPath(); m.moveTo(a.x, y); m.lineTo(a.x + a.w, y); m.stroke(); }
      m.restore();
    }
    // lumbozlar (deniz manzarası)
    for (const r of S.ROOMS) {
      m.fillStyle = '#0d3a5c';
      for (let x = r.x + 60; x < r.x + r.w - 40; x += 140) { m.beginPath(); m.arc(x, r.y - 6, 14, 0, Math.PI * 2); m.fill(); }
    }
    // oda adları
    m.font = '800 26px Segoe UI, sans-serif'; m.fillStyle = 'rgba(200,215,255,.22)'; m.textAlign = 'center';
    for (const r of S.ROOMS) m.fillText(r.name.toLocaleUpperCase('tr-TR'), r.x + r.w / 2, r.y + r.h / 2 + 9);
    // toplantı masası
    m.fillStyle = '#2a3a63'; m.beginPath(); m.arc(S.BUTTON.x, S.BUTTON.y, 70, 0, Math.PI * 2); m.fill();
    m.strokeStyle = '#41578e'; m.lineWidth = 4; m.stroke();
  })();

  const ICON = { kod: '⌨', tut: '✋', ayar: '🎚', sira: '🔢' };

  function drawPlayer(x, y, color, name, opts) {
    const ghost = opts.ghost;
    ctx.save();
    ctx.globalAlpha = ghost ? 0.45 : 1;
    // gölge
    if (!ghost) { ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(x, y + S.R - 2, S.R, 7, 0, 0, Math.PI * 2); ctx.fill(); }
    // gövde: dalgıç kaskı
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, S.R, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.stroke();
    // cam pencere
    const fx = opts.fx || 1;
    ctx.fillStyle = '#bfe9ff'; ctx.beginPath(); ctx.arc(x + fx * 6, y - 3, 10, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#7a8a99'; ctx.lineWidth = 3; ctx.stroke();
    // gözler
    ctx.fillStyle = '#10202c';
    ctx.beginPath(); ctx.arc(x + fx * 3, y - 4, 2.2, 0, Math.PI * 2); ctx.arc(x + fx * 10, y - 4, 2.2, 0, Math.PI * 2); ctx.fill();
    // isim
    ctx.font = '700 14px Segoe UI, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(name, x, y - S.R - 8);
    ctx.fillStyle = opts.red ? '#ff6b7a' : '#fff'; ctx.fillText(name, x, y - S.R - 8);
    ctx.restore();
  }

  function drawBody(x, y, color) {
    ctx.save();
    ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x, y + 6, S.R + 4, S.R - 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(x - 8, y - 2); ctx.lineTo(x + 8, y + 12); ctx.moveTo(x + 8, y - 2); ctx.lineTo(x - 8, y + 12); ctx.stroke();
    ctx.restore();
  }

  let last = performance.now(), sendAt = 0, lastSent = '';
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    const s = G.snap;
    if (!G.joined || !s) return;
    const me = s.me;
    const canMove = (s.ph === 'play' || s.ph === 'lobby') && !G.mg;
    const ghost = me.dead && s.ph === 'play';

    if (canMove) {
      const [dx, dy] = inputDir();
      if (dx || dy) {
        const d = Math.hypot(dx, dy);
        const [nx, ny] = S.move(G.me.x, G.me.y, dx / d, dy / d, S.SPEED * d * dt, ghost);
        if (nx !== G.me.x) G.me.fx = nx > G.me.x ? 1 : -1;
        G.me.x = nx; G.me.y = ny;
      }
      if (t - sendAt > 66) {
        const key = Math.round(G.me.x) + ',' + Math.round(G.me.y) + ',' + G.me.tp;
        if (key !== lastSent) { sendMsg({ t: 'pos', x: Math.round(G.me.x * 10) / 10, y: Math.round(G.me.y * 10) / 10, tp: G.me.tp }); lastSent = key; }
        sendAt = t;
      }
    }
    // görev ekranından uzaklaşınca kapat
    if (G.mg && G.mg.at && S.dist(G.me.x, G.me.y, G.mg.at.x, G.mg.at.y) > S.USE_RANGE + 10) closeMg();

    for (const o of G.others.values()) {
      const k = Math.min(1, dt * 12);
      o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k;
    }

    // --- dünya
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#04070e'; ctx.fillRect(0, 0, VW, VH);
    const camX = G.me.x - VW / 2 / zoom, camY = G.me.y - VH / 2 / zoom;
    ctx.setTransform(DPR * zoom, 0, 0, DPR * zoom, -camX * DPR * zoom, -camY * DPR * zoom);
    ctx.drawImage(mapCv, 0, 0);

    const blink = Math.floor(t / 400) % 2 === 0;
    // acil düğme
    ctx.fillStyle = me.em > 0 ? '#e0283c' : '#5a2a33';
    ctx.beginPath(); ctx.arc(S.BUTTON.x, S.BUTTON.y, 20, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffb3bb'; ctx.lineWidth = 3; ctx.stroke();
    // görev istasyonları
    const mine = new Map(me.tasks.map((x) => [x.s, x.done]));
    ctx.textAlign = 'center'; ctx.font = '20px Segoe UI Emoji, sans-serif';
    for (const st of S.STATIONS) {
      const has = mine.has(st.id), done = mine.get(st.id);
      ctx.fillStyle = has && !done ? '#7a5a10' : '#24405a';
      if (has && !done) { ctx.shadowColor = '#ffd166'; ctx.shadowBlur = 16; }
      ctx.fillRect(st.x - 20, st.y - 20, 40, 40);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = has && !done ? '#ffd166' : '#3d6688'; ctx.lineWidth = 3; ctx.strokeRect(st.x - 20, st.y - 20, 40, 40);
      ctx.fillStyle = '#fff'; ctx.fillText(done ? '✔' : ICON[st.kind], st.x, st.y + 7);
    }
    // sabotaj panelleri
    for (const p of S.PANELS) {
      const active = s.sab && s.sab.k === p.sab && !s.sab.fixed[p.id];
      ctx.fillStyle = active ? (blink ? '#ff2d45' : '#7a1020') : '#3a4256';
      ctx.fillRect(p.x - 16, p.y - 22, 32, 44);
      ctx.strokeStyle = '#9aa4bd'; ctx.lineWidth = 2; ctx.strokeRect(p.x - 16, p.y - 22, 32, 44);
      ctx.fillStyle = '#fff'; ctx.font = '18px Segoe UI Emoji, sans-serif'; ctx.fillText(p.sab === 'isik' ? '⚡' : '⛭', p.x, p.y + 6);
    }
    // cesetler
    for (const [id, bx, by] of s.bodies) drawBody(bx, by, colorOf((playerById(id) || {}).color));
    // oyuncular
    const list = [];
    for (const [id, o] of G.others) list.push([id, o.x, o.y, o.dead, o.fx]);
    list.push([G.id, G.me.x, G.me.y, me.dead && s.ph !== 'lobby', G.me.fx]);
    list.sort((a, b) => a[2] - b[2]);
    for (const [id, x, y, dead, fx] of list) {
      const p = playerById(id); if (!p) continue;
      drawPlayer(x, y, colorOf(p.color), p.name, { ghost: dead, fx, red: G.role.traitor && (G.role.partners.includes(id) || id === G.id) });
    }

    // --- görüş (karanlık)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (s.ph === 'play' && Number.isFinite(me.vis) && !me.dead) {
      dctx.setTransform(1, 0, 0, 1, 0, 0);
      dctx.globalCompositeOperation = 'source-over';
      dctx.clearRect(0, 0, dark.width, dark.height);
      dctx.fillStyle = 'rgba(2,4,10,.94)'; dctx.fillRect(0, 0, dark.width, dark.height);
      dctx.globalCompositeOperation = 'destination-out';
      const cx = (VW / 2) * DPR, cy = (VH / 2) * DPR, rad = me.vis * zoom * DPR;
      const gr = dctx.createRadialGradient(cx, cy, rad * 0.55, cx, cy, rad);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      dctx.fillStyle = gr; dctx.beginPath(); dctx.arc(cx, cy, rad, 0, Math.PI * 2); dctx.fill();
      ctx.drawImage(dark, 0, 0);
    }
    drawMini(s, blink);
  }
  requestAnimationFrame(frame);

  // ------------------------------------------------------------ küçük harita
  const mini = $('mini'), mctx = mini.getContext('2d');
  function drawMini(s, blink) {
    const k = mini.width / S.W;
    mctx.clearRect(0, 0, mini.width, mini.height);
    mctx.fillStyle = '#2a3a63';
    for (const a of S.AREAS) mctx.fillRect(a.x * k, a.y * k, a.w * k, a.h * k);
    for (const t of s.me.tasks) {
      if (t.done) continue;
      const st = S.STATIONS.find((x) => x.id === t.s);
      mctx.fillStyle = '#ffd166'; mctx.fillRect(st.x * k - 3, st.y * k - 3, 6, 6);
    }
    if (s.sab && blink) for (const p of S.PANELS) if (p.sab === s.sab.k && !s.sab.fixed[p.id]) { mctx.fillStyle = '#ff2d45'; mctx.fillRect(p.x * k - 4, p.y * k - 4, 8, 8); }
    const p = playerById(G.id);
    mctx.fillStyle = p ? colorOf(p.color) : '#fff';
    mctx.beginPath(); mctx.arc(G.me.x * k, G.me.y * k, 4, 0, Math.PI * 2); mctx.fill();
    mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.5; mctx.stroke();
  }
})();
