// Draws the Dark Glass counter. Same layout and timing as counter.py.

function bezier(x1, y1, x2, y2) {
  return x => {
    if (x <= 0 || x >= 1) return Math.max(0, Math.min(1, x));
    let lo = 0, hi = 1, t;
    for (let i = 0; i < 18; i++) {
      t = (lo + hi) / 2;
      if (3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 < x) lo = t; else hi = t;
    }
    return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
  };
}
const OUT = bezier(.22, 1, .36, 1);

// Fast reps shorten the animation so it always lands.
function phase(m, seconds) {
  const squeeze = Math.min(1, m.gap / .42);
  return squeeze > 0 ? Math.max(0, Math.min(1, m.since / (seconds * squeeze))) : 1;
}

const white = a => `rgb(255 255 255/${a})`;

/** Glyph positions with equal-width digits, so numbers never jitter. */
function layout(c, s, size, weight, mono, track) {
  c.font = `${weight} ${size}px ${mono ? 'RepMono' : 'RepSans'}`;
  const cell = c.measureText('0').width, out = [];
  let x = 0;
  for (const ch of String(s)) {
    const w = c.measureText(ch).width, wide = ch >= '0' && ch <= '9' ? cell : w;
    out.push([ch, x + (wide - w) / 2]);
    x += wide + track * size;
  }
  return [out, Math.max(0, x - track * size)];
}

function text(c, s, x, y, size, weight, color, { mono = false, right = false, track = 0 } = {}) {
  const [glyphs, w] = layout(c, s, size, weight, mono, track);
  c.fillStyle = color;
  for (const [ch, dx] of glyphs) c.fillText(ch, x - (right ? w : 0) + dx, y);
  return w;
}

function round(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }

export class Glass {
  constructor(total, W, H, accent = '#c2fa61') {
    const k = H > W ? W / 1080 : Math.min(W / 1920, H / 1080);
    this.k = (H > W ? 2.95 : 2.35) * k;
    this.total = total;
    this.accent = accent;
    const c = new OffscreenCanvas(8, 8).getContext('2d');
    const num = layout(c, total, 48, 800, false, -.03)[1] + 8 + layout(c, `/ ${total}`, 16, 600, false, 0)[1];
    this.w = Math.max(215, num + 40);
    this.h = 104;
    this.pad = 34;
    this.x = (W - this.w * this.k) / 2;
    this.y = H - (H > W ? 390 : 64) * k - this.h * this.k;
    this.canvas = new OffscreenCanvas(Math.ceil((this.w + 2 * this.pad) * this.k), Math.ceil((this.h + 2 * this.pad) * this.k));
    this.c = this.canvas.getContext('2d');
    this.shown = '';
  }

  /** Redraws only when something changed, so still moments cost nothing. */
  draw(target, m) {
    const grow = phase(m, .3), jump = phase(m, .24), key = [m.reps, m.before, grow, jump].join();
    if (key !== this.shown) { this.paint(m, grow, jump); this.shown = key; }
    target.drawImage(this.canvas, this.x - this.pad * this.k, this.y - this.pad * this.k);
  }

  paint(m, grow, jump) {
    const { c, k, w, h, pad, accent, total } = this;
    // Shadow sizes ignore the scale below, so they carry it themselves.
    const glow = (blur, color, y = 0) => { c.shadowBlur = 2 * blur * k; c.shadowColor = color; c.shadowOffsetY = y * k; };
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(k, 0, 0, k, pad * k, pad * k);
    c.save();                                     // the shadow falls outside the glass only
    c.beginPath(); c.rect(-pad, -pad, w + 2 * pad, h + 2 * pad); c.roundRect(0, 0, w, h, 16); c.clip('evenodd');
    glow(11, 'rgb(0 0 0/.5)', 7); c.fillStyle = '#000'; round(c, 0, 0, w, h, 16); c.fill();
    c.restore();
    c.fillStyle = 'rgb(10 10 12/.78)'; round(c, 0, 0, w, h, 16); c.fill();
    c.strokeStyle = white(.14); c.lineWidth = 1; round(c, .5, .5, w - 1, h - 1, 15.5); c.stroke();

    c.fillStyle = accent;
    c.save(); glow(4, accent); c.beginPath(); c.arc(24, 22, 4, 0, 7); c.fill(); c.restore();
    text(c, 'PUSHUPS', 36, 25.6, 10, 700, white(.78), { track: .2 });
    text(c, `${Math.round(100 * Math.min(1, m.reps / total))}%`, w - 20, 25.6, 10, 600, white(.6), { mono: true, right: true });

    const nw = layout(c, m.reps, 48, 800, false, -.03)[1];
    const first = jump < .55, e = OUT(first ? jump / .55 : (jump - .55) / .45);
    const scale = first ? .92 + .14 * e : 1.06 - .06 * e, dy = first ? 3 - 4 * e : -1 + e;
    c.save();
    c.translate(20 + nw / 2, 56 + dy); c.scale(scale, scale); c.translate(-20 - nw / 2, -56);
    text(c, m.reps, 20, 73, 48, 800, white(first ? .6 + .4 * e : 1), { track: -.03 });
    c.restore();
    text(c, `/ ${total}`, 20 + nw + 8, 73, 16, 600, white(.55));

    const bar = w - 40, a = m.before / total, b = m.reps / total;
    c.fillStyle = white(.14); round(c, 20, 84, bar, 6, 3); c.fill();
    if (!m.reps) return;
    c.save(); glow(4, accent); c.fillStyle = accent;
    round(c, 20, 84, Math.max(6, bar * Math.max(0, Math.min(1, a + (b - a) * OUT(grow)))), 6, 3); c.fill();
    c.restore();
  }
}
