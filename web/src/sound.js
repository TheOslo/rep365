// The rep sounds from reel.py, mixed into one stereo track.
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

/** One channel. Both sides of the stereo track are the same. */
export function repSounds(cuts) {
  const mix = new Float32Array(Math.round(cuts.reduce((s, c) => s + c.frames, 0) / FPS * RATE));
  const sounds = [tick(), chime()];
  cuts.forEach((cut, i) => cut.events.forEach(([t], k) => {
    const sound = sounds[+(i === cuts.length - 1 && k === cut.events.length - 1)], at = Math.round((cut.at + t) * RATE);
    for (let j = 0; j < sound.length && at + j < mix.length; j++) mix[at + j] += sound[j];
  }));
  return mix.map(v => Math.max(-.98, Math.min(.98, v)));
}
