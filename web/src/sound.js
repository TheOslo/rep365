// Rep sounds and the clips' own audio, mixed like reel.py does.
import { FPS } from './plan.js';
export const RATE = 48000;

function tick() {
  const out = new Float32Array(.045 * RATE);
  let turn = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    turn += 1350 * (260 / 1350) ** Math.min(t / .032, 1) / RATE;
    out[i] = .42 * Math.sin(2 * Math.PI * turn) * Math.exp(-t / .0095);
  }
  return out;
}

function chime() {
  const out = new Float32Array(.75 * RATE);
  [587.33, 880].forEach((freq, k) => {
    for (let i = Math.floor(k * .09 * RATE), t = 0; i < out.length; i++, t += 1 / RATE)
      out[i] += .24 * 2 / Math.PI * Math.asin(Math.sin(2 * Math.PI * freq * t)) * Math.exp(-t / .16) * Math.min(1, t / .003);
  });
  return out;
}

/**
 * Speeds sound up without raising its pitch. It takes short overlapping pieces and slides each one
 * to where it lines up best with the piece before. Input can arrive in parts of any size.
 */
export class Stretch {
  constructor(rate, speed, seconds) {
    this.hop = Math.round(rate * .02);             // each piece is two hops long
    this.reach = Math.round(rate * .012);
    Object.assign(this, { speed, size: Math.round(seconds * rate), at: 0, piece: 0, last: 0, from: 0, have: 0 });
    this.out = [0, 1].map(() => new Float32Array(this.size + 2 * this.hop));
    this.held = [0, 1].map(() => new Float32Array(rate));
    this.fade = Float32Array.from({ length: this.hop }, (_, i) => .5 - .5 * Math.cos(Math.PI * (i + .5) / this.hop));
  }

  /** Adds stereo input, then produces whatever it now can. */
  feed(left, right = left) {
    if (this.at >= this.size) return;
    if (this.speed === 1) {
      const n = Math.min(left.length, this.size - this.at);
      [left, right].forEach((side, k) => this.out[k].set(side.subarray(0, n), this.at));
      this.at += n;
      return;
    }
    const need = this.have + left.length;
    [left, right].forEach((side, k) => {
      if (need > this.held[k].length) { const more = new Float32Array(need * 2); more.set(this.held[k].subarray(0, this.have)); this.held[k] = more; }
      this.held[k].set(side, this.have);
    });
    this.have = need;
    while (this.at < this.size && this.step());
    // Forget input that no later piece can reach.
    const spare = Math.min(this.have, Math.max(0, Math.min(this.last + this.hop, Math.floor(this.piece * this.hop * this.speed) - this.reach) - this.from));
    if (spare > this.held[0].length / 4) {
      for (const side of this.held) side.copyWithin(0, spare, this.have);
      this.from += spare; this.have -= spare;
    }
  }

  step() {
    const { hop, reach, held, out, fade, from } = this, [l, r] = held;
    const aim = Math.floor(this.piece * hop * this.speed), natural = this.last + hop - from;
    if (Math.max(aim + reach + 4 - from, natural) + 2 * hop > this.have) return false;
    let best = aim;
    if (this.piece) {
      const score = (at, skip) => {
        let same = 0, size = 1e-9;
        for (let i = 0; i < hop; i += skip) {
          const a = l[natural + i] + r[natural + i], b = l[at + i] + r[at + i];
          same += a * b; size += b * b;
        }
        return same / Math.sqrt(size);
      };
      let top = -Infinity;
      const look = (a, b, by, skip) => { for (let at = Math.max(from, a); at <= b; at += by) { const s = score(at - from, skip); if (s > top) { top = s; best = at; } } };
      look(aim - reach, aim + reach, 4, 4);
      top = -Infinity;
      look(best - 4, best + 4, 1, 1);
    }
    for (let k = 0; k < 2; k++) for (let i = 0, p = best - from; i < hop; i++) {
      const up = this.piece ? fade[i] : 1;
      out[k][this.at + i] += held[k][p + i] * up;
      out[k][this.at + hop + i] += held[k][p + hop + i] * (1 - fade[i]);
    }
    this.last = best;
    this.piece++;
    this.at += hop;
    return true;
  }

  finish() {
    // A little silence lets the last real sound through.
    if (this.speed !== 1) this.feed(new Float32Array(3 * this.hop + 2 * this.reach + Math.ceil(this.hop * this.speed)));
    return this.out.map(side => side.subarray(0, this.size));
  }
}

/** Changes the sample rate with a short smooth filter. */
export function resample(x, from, to) {
  if (from === to) return x;
  const out = new Float32Array(Math.round(x.length * to / from)), cut = Math.min(1, to / from) * .95, arms = Math.ceil(12 / cut);
  for (let i = 0; i < out.length; i++) {
    const at = i * from / to, mid = Math.floor(at);
    let sum = 0, all = 0;
    for (let k = mid - arms + 1; k <= mid + arms; k++) {
      const d = at - k, v = Math.PI * d * cut, w = (Math.abs(v) < 1e-6 ? 1 : Math.sin(v) / v) * (.5 + .5 * Math.cos(Math.PI * d / (arms + 1)));
      all += w;
      if (k >= 0 && k < x.length) sum += w * x[k];
    }
    out[i] = sum / all;
  }
  return out;
}

/** The whole stereo track. `own` holds each cut's original audio at RATE, or nothing. */
export function soundtrack(cuts, reps, own = []) {
  const size = Math.round(cuts.reduce((s, c) => s + c.frames, 0) / FPS * RATE), mix = [0, 1].map(() => new Float32Array(size));
  const sounds = [tick(), chime()], ramp = .02 * RATE;
  cuts.forEach((cut, i) => {
    const at = Math.round(cut.at * RATE);
    if (own[i]) mix.forEach((side, k) => {
      const piece = own[i][k], n = Math.min(piece.length, size - at);
      for (let j = 0; j < n; j++) side[at + j] += piece[j] * Math.min(1, j / ramp, (n - 1 - j) / ramp) * (reps ? .8 : 1);
    });
    if (reps) cut.events.forEach(([t], k) => {
      const sound = sounds[+(i === cuts.length - 1 && k === cut.events.length - 1)], from = at + Math.round(t * RATE);
      for (const side of mix) for (let j = 0; j < sound.length && from + j < size; j++) side[from + j] += sound[j];
    });
  });
  for (const side of mix) for (let j = 0; j < size; j++) side[j] = Math.max(-.98, Math.min(.98, side[j]));
  return mix;
}
