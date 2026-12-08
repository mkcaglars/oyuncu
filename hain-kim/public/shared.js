// Hain Kim? — sunucu ve tarayıcının ortak kullandığı harita ve hareket kodu.
// Tarayıcıda window.HK olarak, Node'da require() ile yüklenir.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HK = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 2600, H = 1800;
  const R = 22;           // oyuncu yarıçapı
  const SPEED = 260;      // piksel / saniye
  const USE_RANGE = 95;   // görev / panel / düğme kullanma mesafesi
  const KILL_RANGE = 105;
  const REPORT_RANGE = 150;
  const VISION = { crew: 340, traitor: 480, dark: 130 };

  // Odalar (isimli) ve koridorlar. Yürünebilir alan = bunların birleşimi.
  const ROOMS = [
    { id: 'komuta',  name: 'Komuta',          x: 1000, y: 700,  w: 600, h: 400 },
    { id: 'iletisim', name: 'İletişim',       x: 1100, y: 150,  w: 400, h: 300 },
    { id: 'aritma',  name: 'Su Arıtma',       x: 1100, y: 1350, w: 400, h: 300 },
    { id: 'lab',     name: 'Laboratuvar',     x: 200,  y: 150,  w: 500, h: 400 },
    { id: 'makine',  name: 'Makine Dairesi',  x: 200,  y: 1250, w: 500, h: 400 },
    { id: 'revir',   name: 'Revir',           x: 1900, y: 150,  w: 500, h: 400 },
    { id: 'depo',    name: 'Depo',            x: 1900, y: 1250, w: 500, h: 400 },
  ];
  const CORRIDORS = [
    { x: 1240, y: 400,  w: 120, h: 350 },  // komuta ↕ iletişim
    { x: 1240, y: 1050, w: 120, h: 350 },  // komuta ↕ arıtma
    { x: 400,  y: 840,  w: 650, h: 120 },  // batı koridoru
    { x: 390,  y: 450,  w: 120, h: 900 },  // batı omurga
    { x: 1550, y: 840,  w: 650, h: 120 },  // doğu koridoru
    { x: 2090, y: 450,  w: 120, h: 900 },  // doğu omurga
    { x: 650,  y: 290,  w: 500, h: 120 },  // lab ↔ iletişim
    { x: 1450, y: 290,  w: 500, h: 120 },  // iletişim ↔ revir
    { x: 650,  y: 1440, w: 500, h: 120 },  // makine ↔ arıtma
    { x: 1450, y: 1440, w: 500, h: 120 },  // arıtma ↔ depo
  ];
  const AREAS = ROOMS.concat(CORRIDORS);

  // Görev istasyonları. kind: kod | tut | ayar | sira
  const STATIONS = [
    { id: 'L1', x: 260,  y: 220,  kind: 'kod',  name: 'Deney verisini yükle' },
    { id: 'L2', x: 640,  y: 490,  kind: 'tut',  name: 'Numune analizi' },
    { id: 'I1', x: 1160, y: 210,  kind: 'ayar', name: 'Anteni ayarla' },
    { id: 'I2', x: 1440, y: 390,  kind: 'sira', name: 'Sinyali düzelt' },
    { id: 'R1', x: 1960, y: 210,  kind: 'tut',  name: 'Vücut taraması' },
    { id: 'R2', x: 2340, y: 490,  kind: 'sira', name: 'İlaç dolabını düzenle' },
    { id: 'K1', x: 1060, y: 760,  kind: 'kod',  name: 'Rota gir' },
    { id: 'K2', x: 1540, y: 1040, kind: 'ayar', name: 'Güç dağıtımı' },
    { id: 'M1', x: 260,  y: 1590, kind: 'ayar', name: 'Motoru ayarla' },
    { id: 'M2', x: 640,  y: 1590, kind: 'sira', name: 'Sigortaları değiştir' },
    { id: 'A1', x: 1160, y: 1590, kind: 'tut',  name: 'Filtreyi temizle' },
    { id: 'A2', x: 1440, y: 1410, kind: 'kod',  name: 'Pompa basıncı' },
    { id: 'D1', x: 1960, y: 1310, kind: 'sira', name: 'Kargoyu say' },
    { id: 'D2', x: 2340, y: 1590, kind: 'kod',  name: 'Kilit kodunu gir' },
  ];

  // Sabotaj tamir panelleri
  const PANELS = [
    { id: 'isik', x: 640,  y: 1310, sab: 'isik', name: 'Sigorta kutusu' },
    { id: 'g1',   x: 1300, y: 190,  sab: 'govde', name: 'Basınç vanası (üst)' },
    { id: 'g2',   x: 1300, y: 1610, sab: 'govde', name: 'Basınç vanası (alt)' },
  ];

  const BUTTON = { x: 1300, y: 900 }; // acil toplantı düğmesi
  const COLORS = [
    { name: 'Kırmızı', hex: '#e53935' }, { name: 'Mavi', hex: '#1e88e5' },
    { name: 'Yeşil', hex: '#43a047' },   { name: 'Sarı', hex: '#fdd835' },
    { name: 'Turuncu', hex: '#fb8c00' }, { name: 'Mor', hex: '#8e24aa' },
    { name: 'Pembe', hex: '#f06292' },   { name: 'Turkuaz', hex: '#00acc1' },
    { name: 'Beyaz', hex: '#eceff1' },   { name: 'Kahve', hex: '#8d6e63' },
  ];

  function inRect(x, y, a, pad) {
    return x >= a.x + pad && x <= a.x + a.w - pad && y >= a.y + pad && y <= a.y + a.h - pad;
  }
  function walkable(x, y, r) {
    const pad = r === undefined ? R : r;
    for (const a of AREAS) if (inRect(x, y, a, pad)) return true;
    return false;
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // (dx,dy) birim vektör; duvarlarda kayarak ilerler. Hayaletler duvardan geçer.
  function move(x, y, dx, dy, dist, ghost) {
    const nx = x + dx * dist, ny = y + dy * dist;
    if (ghost) return [clamp(nx, R, W - R), clamp(ny, R, H - R)];
    let rx = x, ry = y;
    if (walkable(nx, ry)) rx = nx;
    if (walkable(rx, ny)) ry = ny;
    return [rx, ry];
  }

  function roomAt(x, y) {
    for (const r of ROOMS) if (inRect(x, y, r, 0)) return r;
    return null;
  }

  function spawnPoint(i, n) {
    const a = (i / Math.max(n, 1)) * Math.PI * 2;
    return [Math.round(BUTTON.x + Math.cos(a) * 140), Math.round(BUTTON.y + Math.sin(a) * 120)];
  }

  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

  return { W, H, R, SPEED, USE_RANGE, KILL_RANGE, REPORT_RANGE, VISION, ROOMS, CORRIDORS, AREAS,
    STATIONS, PANELS, BUTTON, COLORS, walkable, move, roomAt, spawnPoint, dist, clamp };
});
