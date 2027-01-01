// Draws the push-up counter. The same ten designs, sizes and timing as counter.py.
// Every design is laid out in small units and scaled, so one drawing serves thumbnails and Full HD.

export const STYLES = {
  'dark-glass': 'Dark Glass', odometer: 'Odometer', ring: 'Telemetry Ring', ticker: 'Broadcast Ticker', cinema: 'Cinema REC',
  'split-flap': 'Split-Flap', 'dot-matrix': 'Dot Matrix', brutalist: 'Brutalist', spine: 'Progress Spine', chronograph: 'Chronograph',
};
export const FULL_FRAME = ['cinema', 'spine'];
export const ACCENTS = { Lime: '#c2fa61', Amber: '#ffb900', Red: '#ff3b30', Cyan: '#00f0ff', Acid: '#ccff00', White: '#ffffff', Violet: '#a855f7' };
export const SIZES = { small: .76, medium: 1, large: 1.24 };
const LIVE = ['cinema', 'chronograph'];            // these show a running clock
const DOTS = [
  '01110 10001 10011 10101 11001 10001 01110', '00100 01100 00100 00100 00100 00100 01110', '01110 10001 00001 00110 01000 10000 11111',
  '11110 00001 00001 01110 00001 00001 11110', '00010 00110 01010 10010 11111 00010 00010', '11111 10000 11110 00001 00001 10001 01110',
  '01110 10000 10000 11110 10001 10001 01110', '11111 00001 00010 00100 01000 01000 01000', '01110 10001 10001 01110 10001 10001 01110',
  '01110 10001 10001 01111 00001 00001 01110',
];

/** Both the page and the worker draw counters, and each needs the fonts for itself. */
export async function loadFonts(title = '') {
  const set = globalThis.document?.fonts ?? self.fonts, lib = new URL('lib/', self.location.href).href;
  if (!loadFonts.added) {
    loadFonts.added = true;
    for (const [name, file, weight, range] of [
      ['RepSans', 'inter', '100 900', 'U+0000-00FF,U+2000-206F,U+20AC,U+2122'], ['RepSans', 'inter-ext', '100 900', 'U+0100-02BA,U+1E00-1E9F,U+1EF2-1EFF'],
      ['RepMono', 'mono', '100 800', 'U+0000-00FF,U+2000-206F'],
    ]) set.add(new FontFace(name, `url(${lib}${file}.woff2)`, { weight, unicodeRange: range }));
  }
  await Promise.all([set.load('800 20px RepSans', '0A' + title), set.load('800 20px RepMono', '0A')]);
}

// ---- drawing helpers -------------------------------------------------------

const hex = (color, a = 1) => `rgb(${[1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).join(' ')}/${a})`;
const white = (a = 1) => `rgb(255 255 255/${a})`, black = (a = 1) => `rgb(0 0 0/${a})`;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const canvas = (w, h) => new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
const scaleOf = c => { const t = c.getTransform(); return Math.hypot(t.a, t.b); };

/** Paints only the blurred shadow of what `draw` paints, by drawing the shape itself far outside. */
function soft(c, color, sigma, draw, dy = 0) {
  const t = c.getTransform(), k = Math.hypot(t.a, t.b), far = 5000;
  c.save();
  c.setTransform(t.a, t.b, t.c, t.d, t.e - far, t.f);
  c.shadowColor = color; c.shadowBlur = 2 * sigma * k; c.shadowOffsetX = far; c.shadowOffsetY = dy * k;
  c.fillStyle = c.strokeStyle = '#000';
  draw();
  c.restore();
}
function rect(c, x, y, w, h, color) { c.fillStyle = color; c.fillRect(x, y, w, h); }
const path = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };
function rounded(c, x, y, w, h, r, color) { c.fillStyle = color; path(c, x, y, w, h, r); c.fill(); }
function glowing(c, x, y, w, h, r, color, a, sigma) { soft(c, hex(color, a), sigma, () => { path(c, x, y, w, h, r); c.fill(); }); }
function dot(c, x, y, r, color) { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
function glowDot(c, x, y, r, color, a, sigma) { soft(c, hex(color, a), sigma, () => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }); }
function ringLine(c, x, y, r, sweep, width, color, a = 1, sigma = 0) {
  const draw = () => { c.lineWidth = width; c.lineCap = sweep < 360 ? 'round' : 'butt'; c.beginPath(); c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + sweep * Math.PI / 180); c.stroke(); };
  if (sigma) soft(c, hex(color, a), sigma, draw); else { c.strokeStyle = hex(color, a); draw(); }
}
function fade(c, y0, y1, ...stops) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
}

const widths = new Map(), probe = () => probe.c ??= canvas(1, 1).getContext('2d');
// Inter changes shape with its size, so all text is set at one size and scaled from there.
const PX = 28;
function setFont(c, weight, mono) {
  c.font = `${weight} ${PX}px ${mono ? 'RepMono' : 'RepSans'}`;
  if ('textRendering' in c) c.textRendering = 'geometricPrecision';
  return c;
}
/** Glyph positions with equal-width digits, so numbers never jitter. */
function layout(s, size, weight, mono, track) {
  const out = [], measure = ch => {
    const key = weight + mono + ch;
    if (!widths.has(key)) widths.set(key, setFont(probe(), weight, mono).measureText(ch).width / PX);
    return widths.get(key) * size;
  };
  let x = 0;
  for (const ch of String(s)) {
    const w = measure(ch), wide = ch >= '0' && ch <= '9' ? measure('0') : w;
    out.push([ch, x + (wide - w) / 2]);
    x += wide + track * size;
  }
  return [out, Math.max(0, x - track * size)];
}
const width = (s, size, weight = 700, { mono = false, track = 0 } = {}) => layout(s, size, weight, mono, track)[1];
/** Draws on baseline y and returns the width. */
function text(c, s, x, y, size, weight, color, { mono = false, track = 0, align = 'left', blur = 0 } = {}) {
  const [glyphs, w] = layout(s, size, weight, mono, track);
  x -= { left: 0, center: w / 2, right: w }[align];
  const k = size / PX, draw = () => { setFont(c, weight, mono).translate(x, y); c.scale(k, k); for (const [ch, dx] of glyphs) c.fillText(ch, dx / k, 0); };
  c.save();
  if (blur) soft(c, color, blur, draw); else { c.fillStyle = color; draw(); }
  c.restore();
  return w;
}

function panel(c, x, y, w, h, r, { color = '#0a0a0c', alpha = .78, edge = .14, shadow = .5 } = {}) {
  if (shadow) {
    c.save();                                      // the shadow falls outside the box only
    c.beginPath(); c.rect(x - 60, y - 60, w + 120, h + 120); c.roundRect(x, y, w, h, r); c.clip('evenodd');
    soft(c, black(shadow), 11, () => { path(c, x, y, w, h, r); c.fill(); }, 7);
    c.restore();
  }
  rounded(c, x, y, w, h, r, hex(color, alpha));
  if (edge) { c.strokeStyle = white(edge); c.lineWidth = 1; path(c, x + .5, y + .5, w - 1, h - 1, r - .5); c.stroke(); }
}

// ---- motion ----------------------------------------------------------------

function bezier(x1, y1, x2, y2) {
  return x => {
    if (x <= 0 || x >= 1) return clamp(x);
    let lo = 0, hi = 1, t;
    for (let i = 0; i < 18; i++) {
      t = (lo + hi) / 2;
      if (3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 < x) lo = t; else hi = t;
    }
    return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
  };
}
const OUT = bezier(.22, 1, .36, 1), DRUM = bezier(.19, 1, .22, 1), IN_OUT = bezier(.45, .05, .55, .95);

/** Progress of an animation after a rep. Fast reps shorten it so it always lands. */
function phase(m, seconds, start = 0) {
  const squeeze = Math.min(1, m.gap / .42);
  return squeeze > 0 ? clamp((m.since - start * squeeze) / (seconds * squeeze)) : 1;
}
const progress = m => { const a = m.before / m.total; return clamp(a + (m.reps / m.total - a) * OUT(phase(m, .3))); };
const percent = m => `${Math.round(100 * Math.min(1, m.reps / m.total))}%`;
const pace = (m, unit = 's') => m.pace ? m.pace.toFixed(1) + unit : '–';
const places = m => Math.max(2, String(m.total).length);
const digits = (n, m) => String(n).padStart(places(m), '0');

/** The number's little jump around its centre. `draw` gets its opacity. */
function pop(c, m, cx, cy, draw) {
  const p = phase(m, .24), first = p < .55, k = OUT(first ? p / .55 : (p - .55) / .45);
  const scale = first ? .92 + .14 * k : 1.06 - .06 * k;
  c.save();
  c.translate(cx, cy + (first ? 3 - 4 * k : -1 + k));
  c.scale(scale, scale);
  c.translate(-cx, -cy);
  draw(first ? .6 + .4 * k : 1);
  c.restore();
}

// ---- the ten designs -------------------------------------------------------
// Boxed designs: the first function gives the box, the second fills it.

function glass(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, 16);
  glowDot(c, 24, 22, 6, accent, .5, 4);
  dot(c, 24, 22, 4, accent);
  text(c, 'PUSHUPS', 36, 25.6, 10, 700, white(.78), { track: .2 });
  text(c, percent(m), w - 20, 25.6, 10, 600, white(.6), { mono: true, align: 'right' });
  const nw = width(m.reps, 48, 800, { track: -.03 });
  pop(c, m, 20 + nw / 2, 56, a => text(c, m.reps, 20, 73, 48, 800, white(a), { track: -.03 }));
  text(c, `/ ${m.total}`, 20 + nw + 8, 73, 16, 600, white(.55));
  rounded(c, 20, 84, w - 40, 6, 3, white(.14));
  if (!m.reps) return;
  const lit = Math.max(6, (w - 40) * progress(m));
  glowing(c, 20, 84, lit, 6, 3, accent, .5, 4);
  rounded(c, 20, 84, lit, 6, 3, accent);
  rounded(c, 20, 84, lit, 6, 3, white(.6 * (1 - phase(m, .35))));
}

function odometer(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, 16, { color: '#17181b', alpha: .97 });
  rounded(c, 1, 1, w - 2, h - 2, 15, fade(c, 0, h, [0, '#222327'], [1, '#101114']));
  const old = digits(m.before, m), now = digits(m.reps, m), k = DRUM(phase(m, .42));
  const shade = fade(c, 14, 82, [0, black(.8)], [.26, black(0)], [.74, black(0)], [1, black(.8)]);
  for (let i = 0; i < now.length; i++) {
    const x = 14 + i * 56, a = +old[i], at = a + ((+now[i] - a + 10) % 10) * k, low = Math.floor(at);
    rounded(c, x, 14, 48, 68, 8, '#08080a');
    c.save();
    path(c, x, 14, 48, 68, 8); c.clip();
    for (const d of [low, low + 1]) text(c, d % 10, x + 24, 64.6 + (d - at) * 68, 46, 900, white(), { align: 'center' });
    rect(c, x, 14, 48, 68, shade);
    c.restore();
    c.strokeStyle = white(.1); c.lineWidth = 1; path(c, x, 14, 48, 68, 8); c.stroke();
  }
  text(c, 'REPS', 17, 102.5, 10, 700, white(.7), { mono: true, track: .18 });
  text(c, `/ ${m.total}`, w - 17, 102.5, 11, 700, accent, { mono: true, align: 'right' });
}

function ring(c, m, accent) {
  const cx = 72, cy = 72, r = 60, sweep = 360 * progress(m);
  dot(c, cx, cy, r, hex('#08080a', .68));
  ringLine(c, cx, cy, r, 360, 8, '#ffffff', .16);
  if (sweep) { ringLine(c, cx, cy, r, sweep, 9, accent, .55, 5); ringLine(c, cx, cy, r, sweep, 8, accent); }
  pop(c, m, cx, 68, a => text(c, m.reps, cx, 81, places(m) < 4 ? 40 : 32, 900, white(a), { align: 'center', track: -.02 }));
  text(c, `/ ${m.total}`, cx, 99, 12, 600, white(.65), { mono: true, align: 'center' });
  const left = percent(m), right = pace(m, 's/rep'), lw = width(left, 11, 800, { mono: true }), pw = lw + width(right, 11, 600, { mono: true }) + 42;
  panel(c, cx - pw / 2, 150, pw, 25, 12.5, { alpha: .74, shadow: 0 });
  text(c, left, cx - pw / 2 + 12, 166.5, 11, 800, accent, { mono: true });
  dot(c, cx - pw / 2 + 12 + lw + 9, 162.5, 1.5, white(.4));
  text(c, right, cx + pw / 2 - 12, 166.5, 11, 600, white(.85), { mono: true, align: 'right' });
}

function ticker(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, 12, { color: '#08080a', alpha: .88, edge: .16 });
  c.save();
  path(c, 0, 0, w, h, 12); c.clip();
  rect(c, 0, 0, 88, 54, accent);
  rect(c, 0, 54, w, 26, white(.05));
  rect(c, 0, 54, w, 1, white(.12));
  c.restore();
  text(c, `SET ${String(m.set).padStart(2, '0')}`, 12, 23, 10, 800, '#0b120e', { mono: true, track: .08 });
  text(c, 'PUSHUPS', 12, 39, 13.5, 900, '#0b120e', { track: -.01 });
  for (const [x, name] of [[102, 'REPS'], [174, 'TOTAL'], [244, 'PACE']]) text(c, name, x, 19, 9, 600, white(.62), { mono: true });
  pop(c, m, 102 + width(m.reps, 25, 900, { track: -.02 }) / 2, 34, a => text(c, m.reps, 102, 43, 25, 900, white(a), { track: -.02 }));
  text(c, m.total, 174, 42, 17, 700, white(.85), { mono: true });
  text(c, pace(m), 244, 42, 17, 700, white(.85), { mono: true });
  const n = 12, gap = 4, bw = (w - 24 - gap * (n - 1)) / n, lit = n * progress(m);
  for (let i = 0; i < n; i++) {
    const x = 12 + i * (bw + gap), on = clamp(lit - i);
    rounded(c, x, 64, bw, 7, 2, white(.16));
    if (on) { glowing(c, x, 64, bw * on, 7, 2, accent, .45, 3); rounded(c, x, 64, bw * on, 7, 2, accent); }
  }
}

const TW = 60, TH = 82;
/** One half of a tile, lying flat. */
function flapFace(c, digit, top, dim) {
  c.save();
  c.beginPath(); c.rect(0, top ? 0 : TH / 2, TW, TH / 2); c.clip();
  rounded(c, 0, 0, TW, TH, 9, top ? fade(c, 0, TH / 2, [0, '#26262b'], [1, '#18181b']) : fade(c, TH / 2, TH, [0, '#121214'], [1, '#1e1e22']));
  text(c, digit, TW / 2, TH / 2 + 19, 53, 800, '#f8fafc', { align: 'center' });
  if (dim) rect(c, 0, 0, TW, TH, black(dim));
  c.restore();
}
let scratch;
/** The same half swung on the seam, leaning toward the viewer. squash is the cosine of the angle. */
function flapHalf(c, digit, top, squash = 1, dim = 0) {
  if (squash >= 1) return flapFace(c, digit, top, dim);
  if (squash < .02) return;
  const s = scaleOf(c), w = Math.ceil(TW * s), h = Math.ceil(TH * s);
  if (!scratch || scratch.width < w || scratch.height < h) scratch = canvas(w, h);
  const f = scratch.getContext('2d');
  f.setTransform(1, 0, 0, 1, 0, 0); f.clearRect(0, 0, scratch.width, scratch.height); f.scale(s, s);
  flapFace(f, digit, top, dim);
  // Canvas has no perspective, so lay it down in thin rows, each a little wider than the last.
  const lean = 7 * Math.sqrt(1 - squash * squash), near = TW / (TW + 2 * lean), half = TH / 2, tall = half * squash, rows = Math.ceil(tall * s);
  const from = v => v / (near + v * (1 - near)), way = top ? -1 : 1;
  for (let i = 0; i < rows; i++) {
    const v0 = i / rows, v1 = (i + 1) / rows, u0 = from(v0), u1 = from(v1), wide = lean * (v0 + v1) / 2;
    const y = half + way * tall * (top ? v1 : v0), sy = half + way * half * (top ? u1 : u0);
    c.drawImage(scratch, 0, sy * s, TW * s, Math.max(.01, (u1 - u0) * half * s), -wide, y, TW + 2 * wide, tall / rows + .25 / s);
  }
}
function splitFlap(c, m, accent, w) {
  panel(c, 0, 0, w, 102, 16, { color: '#0b0b0d', alpha: .9 });
  const old = digits(m.before, m), now = digits(m.reps, m), down = IN_OUT(phase(m, .21)), up = OUT(phase(m, .21, .135));
  for (let i = 0; i < now.length; i++) {
    const a = old[i], b = now[i];
    c.save();
    c.translate(10 + i * (TW + 8), 10);
    flapHalf(c, b, true);
    flapHalf(c, a !== b && up < 1 ? a : b, false);
    if (a !== b && down < 1) flapHalf(c, a, true, Math.cos(down * Math.PI / 2), .6 * down);
    if (a !== b && up > 0 && up < 1) flapHalf(c, b, false, Math.sin(up * Math.PI / 2), .55 * (1 - up));
    rect(c, 0, TH / 2 - 1, TW, 2, black(.9));
    for (const x of [0, TW - 4]) rect(c, x, TH / 2 - 4, 4, 8, '#3a3a40');
    c.restore();
  }
  panel(c, 0, 110, w, 30, 9, { color: '#111113', alpha: .9, shadow: 0 });
  text(c, w > 170 ? 'PUSHUPS' : 'REPS', 13, 129, 10, 700, white(.8), { mono: true, track: .1 });
  text(c, `${m.reps}/${m.total}`, w - 13, 129, 11.5, 700, accent, { mono: true, align: 'right' });
}

const STEP = 9.5;
function dotMatrix(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, 24, { alpha: .88, edge: .16 });
  text(c, 'REPS', 22, 26, 10, 700, white(.7), { mono: true, track: .16 });
  text(c, `/ ${m.total}`, w - 22, 26, 11, 700, white(.65), { mono: true, align: 'right' });
  const on = new Path2D(), off = new Path2D(), flash = 1 - phase(m, .24);
  [...digits(m.reps, m)].forEach((ch, i) => DOTS[ch].split(' ').forEach((row, r) => [...row].forEach((bit, k) => {
    const x = 26.7 + i * (5 * STEP + 11) + k * STEP, y = 42.7 + r * STEP, lit = bit === '1', to = lit ? on : off;
    to.moveTo(x + (lit ? 3.5 : 2.7), y); to.arc(x, y, lit ? 3.5 : 2.7, 0, 7);
  })));
  c.fillStyle = white(.1); c.fill(off);
  soft(c, hex(accent, .6), 3.4 + 3 * flash, () => c.fill(on));
  c.fillStyle = accent; c.fill(on);
  c.fillStyle = white(.55 * flash); c.fill(on);
  rect(c, 22, 113, w - 44, 1, white(.14));
  const n = 15, lit = Math.round(n * progress(m));
  for (let i = 0; i < n; i++) {
    const x = 25 + i * (w - 50) / (n - 1);
    if (i < lit) glowDot(c, x, 126, 4, accent, .45, 2.5);
    dot(c, x, 126, 3, i < lit ? accent : white(.18));
  }
}

function brutalist(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, .5, { color: '#000000', alpha: .84, edge: .42 });
  text(c, 'PUSHUPS', 13, 19.5, 11, 700, white(), { mono: true, track: .1 });
  rect(c, w - 22, 11, 9, 9, accent);
  for (const box of [[0, 30, w, 1], [0, 105, w, 1], [w / 2, 105, 1, h - 105]]) rect(c, ...box, white(.34));
  text(c, m.reps, 9, 95, 74, 900, white(), { track: -.05 });
  text(c, `/${m.total}`, w - 13, 95, 17, 700, white(.62), { mono: true, align: 'right' });
  for (const [x, name, value, color] of [[13, 'PROGRESS', percent(m), accent], [w / 2 + 13, 'PACE', pace(m, 's/rep'), white()]]) {
    text(c, name, x, 121, 9, 600, white(.62), { mono: true });
    text(c, value, x, 138, 13, 800, color, { mono: true });
  }
}

const two = n => String(Math.floor(n)).padStart(2, '0');
const stopwatch = (t, frames) => `${two(t / 60)}:${two(t % 60)}${frames ? ':' + two(t % 1 * 30) : '.' + Math.floor(t * 10) % 10}`;
function chronograph(c, m, accent, w, h) {
  panel(c, 0, 0, w, h, 36, { color: '#09090b', alpha: .9, edge: .17 });
  c.save();
  c.translate(78, 78);
  c.lineCap = 'butt';
  for (let i = 0; i < 60; i++) {
    const big = i % 5 === 0;
    c.strokeStyle = white(big ? .78 : .3); c.lineWidth = big ? 1.7 : 1;
    c.beginPath(); c.moveTo(0, -70); c.lineTo(0, big ? -62 : -65.5); c.stroke();
    c.rotate(Math.PI / 30);
  }
  ringLine(c, 0, 0, 56, 360, 4.5, '#ffffff', .12);
  const sweep = 360 * progress(m);
  if (sweep) { ringLine(c, 0, 0, 56, sweep, 5, accent, .5, 4); ringLine(c, 0, 0, 56, sweep, 4.5, accent); }
  c.save();
  c.rotate(m.elapsed % 60 * Math.PI / 30);
  dot(c, 0, -56, 4.4, '#09090b');
  dot(c, 0, -56, 3.1, white());
  c.restore();
  text(c, 'REPS', 0, -23, 9.5, 600, white(.65), { mono: true, align: 'center', track: .16 });
  text(c, digits(m.reps, m), 0, 13, places(m) < 4 ? 40 : 32, 800, white(), { mono: true, align: 'center', track: -.03 });
  const label = stopwatch(m.elapsed), lw = width(label, 11.5, 600, { mono: true }) + 16;
  rounded(c, -lw / 2, 20, lw, 19, 4, white(.1));
  text(c, label, 0, 33.8, 11.5, 600, white(.9), { mono: true, align: 'center' });
  c.restore();
}

const BOXED = {
  'dark-glass': [m => [Math.max(215, width(m.total, 48, 800, { track: -.03 }) + 48 + width(`/ ${m.total}`, 16, 600)), 104], glass],
  odometer: [m => [20 + places(m) * 56, 118], odometer],
  ring: [() => [144, 178], ring],
  ticker: [() => [300, 80], ticker],
  'split-flap': [m => [12 + places(m) * (TW + 8), 142], splitFlap],
  'dot-matrix': [m => [places(m) * (5 * STEP + 11) + 33, 144], dotMatrix],
  brutalist: [m => [Math.max(224, width(m.total, 74, 900, { track: -.05 }) + 42 + width(`/${m.total}`, 17, 700, { mono: true })), 148], brutalist],
  chronograph: [() => [156, 156], chronograph],
};

// Full-frame designs draw straight onto the frame. u is the frame's unit scale.

function cinema(c, m, accent, W, H, u, size, safe) {
  const L = safe.side, T = safe.top, R = W - safe.side, B = H - safe.bottom, k = u * size, arm = 24 * u;
  c.lineCap = 'butt'; c.lineJoin = 'miter';
  for (const [x, y, dx, dy] of [[L, T, 1, 1], [R, T, -1, 1], [L, B, 1, -1], [R, B, -1, -1]]) {
    const corner = () => { c.beginPath(); c.moveTo(x, y + dy * arm); c.lineTo(x, y); c.lineTo(x + dx * arm, y); c.stroke(); };
    soft(c, black(.45), 3 * u, () => { c.lineWidth = 5 * u; corner(); });
    c.strokeStyle = white(.9); c.lineWidth = 2.2 * u; corner();
  }
  const say = (s, x, y, px, weight = 700, align = 'left') => {
    text(c, s, x, y, px * u, weight, black(.75), { mono: true, align, track: .04, blur: 2.4 * u });
    text(c, s, x, y, px * u, weight, white(), { mono: true, align, track: .04 });
  };
  const blink = m.clock % 1.05 < .52 ? 1 : .2;
  glowDot(c, L + 18 * u, T + 22 * u, 8 * u, accent, .45 * blink, 4 * u);
  dot(c, L + 18 * u, T + 22 * u, 5.2 * u, hex(accent, blink));
  say('REC', L + 30 * u, T + 26.4 * u, 13, 800);
  say(stopwatch(m.elapsed, true), R - 13 * u, T + 26.4 * u, 13, 700, 'right');
  const { w: vw, h: vh, fps, time } = m.info;
  say([vw ? Math.min(vw, vh) + 'P' : '', fps ? fps + 'FPS' : ''].filter(Boolean).join(' '), L + 13 * u, B - 15 * u, 11.5);
  if (time) {
    const d = new Date(time * 1000);
    say(`${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} ${d.getFullYear()}`.toUpperCase(), R - 13 * u, B - 15 * u, 11.5, 700, 'right');
  }
  const n = digits(m.reps, m), rest = `/ ${m.total}`, mono = { mono: true };
  const w1 = width('REP', 25, 800, mono), w2 = width(n, 34, 800, mono), w = w1 + w2 + width(rest, 18, 700, mono) + 54;
  c.save();
  c.translate(W / 2 - w * k / 2, B - 46 * u - 54 * k);
  c.scale(k, k);
  panel(c, 0, 0, w, 52, 9, { color: '#000000', alpha: .6, edge: .2, shadow: .3 });
  text(c, 'REP', 16, 36.5, 25, 800, white(), mono);
  pop(c, m, 27 + w1 + w2 / 2, 26, a => text(c, n, 27 + w1, 38, 34, 800, hex(accent, a), mono));
  text(c, rest, w - 16, 36.5, 18, 700, white(.65), { mono: true, align: 'right' });
  c.restore();
}

function spine(c, m, accent, W, H, u, size, safe) {
  const k = u * size, tall = Math.min(330 * k, H - safe.top - safe.bottom - 60 * u) / k, lit = tall * progress(m);
  c.save();
  c.translate(safe.side + 4 * u, (safe.top + H - safe.bottom) / 2 - tall * k / 2);
  c.scale(k, k);
  soft(c, black(.4), 4, () => { path(c, -2, -2, 14, tall + 4, 7); c.fill(); });
  rounded(c, 0, 0, 10, tall, 5, white(.3));
  rounded(c, 1.5, 1.5, 7, tall - 3, 3.5, hex('#0a0a0c', .6));
  if (lit > 1) {
    c.save();
    path(c, 0, 0, 10, tall, 5); c.clip();
    rect(c, 0, tall - lit, 10, lit, accent);
    c.restore();
    glowing(c, 0, tall - lit, 10, lit, 5, accent, .35, 6);
  }
  const marks = new Path2D();
  for (let i = 0; i < 21; i++) marks.rect(16, i * (tall - 1) / 20, i % 5 ? 8 : 15, 1.3);
  soft(c, black(.6), 1.5, () => c.fill(marks));
  c.fillStyle = white(.8); c.fill(marks);
  for (const [s, y] of [[m.total, -9], [0, tall + 18]]) {
    text(c, s, 0, y, 12, 700, black(.8), { mono: true, blur: 2 });
    text(c, s, 0, y, 12, 700, white(), { mono: true });
  }
  const nw = width(m.reps, 27, 800), w = nw + width(`/${m.total}`, 13, 600, { mono: true }) + 42;
  c.translate(36, tall - lit - 20);
  panel(c, 0, 0, w, 40, 20, { alpha: .9, edge: .24 });
  dot(c, 16, 20, 4, accent);
  pop(c, m, 26 + nw / 2, 20, a => text(c, m.reps, 26, 29.6, 27, 800, white(a)));
  text(c, `/${m.total}`, w - 14, 28.6, 13, 600, white(.65), { mono: true, align: 'right' });
  c.restore();
}

// ---- placing it on the frame -----------------------------------------------

/** Unit scale and safe margins. Vertical keeps clear of the buttons and caption apps draw on top. */
function frame(W, H) {
  const k = H > W ? W / 1080 : Math.min(W / 1920, H / 1080);
  return H > W ? [2.95 * k, { side: 56 * k, top: 230 * k, bottom: 390 * k }] : [2.35 * k, { side: 64 * k, top: 60 * k, bottom: 64 * k }];
}

/** The title on its own small canvas, or null. Letters Inter lacks come from the phone's own fonts. */
function titleArt(title, W, H, style) {
  title = title.trim().replace(/\s+/g, ' ');
  if (!title) return null;
  const [u, safe] = frame(W, H), size = ([...title].length <= 34 ? 23 : 18) * u, pad = 20 * u;
  const wide = W - 2 * safe.side - (style === 'cinema' ? 40 * u : 0), set = c => {
    c.font = `800 ${size}px RepSans, system-ui, Arial, "Noto Sans", sans-serif`;
    if ('letterSpacing' in c) c.letterSpacing = `${-.3 * u}px`;
  };
  const p = canvas(1, 1).getContext('2d'), lines = [''];
  set(p);
  const fits = s => p.measureText(s).width <= wide;
  for (const word of title.split(' ')) {
    const longer = (lines.at(-1) + ' ' + word).trim();
    if (fits(longer)) { lines[lines.length - 1] = longer; continue; }
    if (lines.at(-1)) lines.push('');
    for (const ch of word) fits(lines.at(-1) + ch) ? lines[lines.length - 1] += ch : lines.push(ch);   // breaks very long words
  }
  const box = p.measureText(title), up = box.fontBoundingBoxAscent, line = up + box.fontBoundingBoxDescent, height = line * lines.length;
  const art = canvas(wide + 2 * pad, height + 2 * pad), c = art.getContext('2d');
  set(c);
  c.textAlign = 'center'; c.fillStyle = '#fff';
  c.shadowColor = black(.8); c.shadowBlur = 8 * u; c.shadowOffsetY = 1.5 * u;
  lines.forEach((s, i) => c.fillText(s, art.width / 2, pad + up + i * line));
  const top = safe.top + (style === 'cinema' ? 42 * u : 0);
  return { art, x: (W - art.width) / 2, y: top - pad, end: top + height };
}

/** Draws one reel's counter and title onto the video, frame by frame. */
export class Counter {
  constructor({ style, accent, size, position, title }, total, W, H) {
    Object.assign(this, { style, accent, W, H, shown: '' });
    [this.u, this.safe] = frame(W, H);
    this.scale = SIZES[size];
    this.title = titleArt(title, W, H, style);
    if (FULL_FRAME.includes(style)) return;
    const [bw, bh] = BOXED[style][0]({ total }), k = Math.min(this.u * this.scale, .9 * W / bw, .8 * H / bh), pad = 34 * k;
    const top = this.title ? this.title.end + 14 * this.u : this.safe.top, bottom = H - this.safe.bottom;
    const x = (W - bw * k) / 2, y = { top, middle: (H - bh * k) / 2, bottom: bottom - bh * k }[position];
    this.x = Math.floor(x - pad); this.y = Math.floor(y - pad);
    this.box = [x - this.x, y - this.y, k, bw, bh];
    this.canvas = canvas(bw * k + 2 * pad + 1, bh * k + 2 * pad + 1);
  }

  draw(target, m) {
    if (!this.box) (this.style === 'cinema' ? cinema : spine)(target, m, this.accent, this.W, this.H, this.u, this.scale, this.safe);
    else {
      // Redraw only when something changed, so still moments cost nothing.
      const key = [m.reps, m.before, m.set, m.pace, m.since < .5 && m.since, LIVE.includes(this.style) && m.elapsed].join();
      if (key !== this.shown) {
        const c = this.canvas.getContext('2d'), [x, y, k, bw, bh] = this.box;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, this.canvas.width, this.canvas.height);
        c.setTransform(k, 0, 0, k, x, y);
        BOXED[this.style][1](c, m, this.accent, bw, bh);
        this.shown = key;
      }
      target.drawImage(this.canvas, this.x, this.y);
    }
    if (this.title) target.drawImage(this.title.art, this.title.x, this.title.y);
  }
}

/** A still of one design for the picker, fitted to a small tile. */
export function tile(c, style, accent, W = 336, H = 252) {
  const m = { reps: 40, before: 40, total: 64, since: 9, gap: 9, set: 1, pace: 1.4, elapsed: 72.4, clock: 0, info: { w: 1920, h: 1080, fps: 30 } };
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  const u = W / 300;
  if (style === 'cinema') return cinema(c, m, accent, W, H, u, .92, { side: 14 * u, top: 14 * u, bottom: 14 * u });
  if (style === 'spine') { c.translate(W * .28, 0); return spine(c, m, accent, W, H, u, .98, { side: 8 * u, top: 0, bottom: 0 }); }
  const [size, draw] = BOXED[style], [w, h] = size(m), k = Math.min(W * .84 / w, H * .78 / h);
  c.translate((W - w * k) / 2, (H - h * k) / 2);
  c.scale(k, k);
  draw(c, m, accent, w, h);
}
