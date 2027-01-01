// Finds rep completion times. A direct port of motion.py, so both versions agree.

export const FPS = 12;
const round3 = x => Math.round(x * 1000) / 1000;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const std = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); };

export function percentile(values, q) {
  const a = Float64Array.from(values).sort();
  const at = (a.length - 1) * q / 100, k = Math.floor(at);
  return a[k] + (at - k) * (a[Math.min(k + 1, a.length - 1)] - a[k]);
}
const median = values => percentile(values, 50);

/** Each value measures extension. Wait for a descent and a full return. */
export function cycles(samples) {
  const valid = samples.filter(x => x !== null);
  if (valid.length < 5) return [];
  const low = percentile(valid, 8), high = percentile(valid, 92);
  if (high - low < 27) return [];
  const bottom = low + .32 * (high - low), top = low + .74 * (high - low);
  let state = 'start', last = -100;
  const marks = [];
  samples.forEach((raw, i) => {
    if (raw === null) return;
    if (i - last > FPS) state = 'start';
    last = i;
    const x = i === samples.length - 1 ? raw : median(samples.slice(Math.max(0, i - 2), i + 1).filter(v => v !== null));
    if (x >= top) {
      if (state === 'down') marks.push(round3(i / FPS));
      state = 'up';
    } else if (x <= bottom && state === 'up') state = 'down';
  });
  return marks;
}

/** Elbow angle and shoulder height from one pose, each null when not visible. */
export function signals(points) {
  const angles = [], heights = [];
  for (const side of [0, 1]) {
    const [s, e, w] = [11, 13, 15].map(j => points[j + side]);
    if (Math.min(s.visibility, w.visibility) < .45) continue;
    heights.push((w.y - s.y) * 480);
    if (e.visibility < .45) continue;
    const a = Math.atan2(s.y - e.y, s.x - e.x), b = Math.atan2(w.y - e.y, w.x - e.x);
    angles.push(Math.acos(Math.cos(a - b)) * 180 / Math.PI);
  }
  return [angles, heights].map(v => v.length ? mean(v) : null);
}

/** Project small grayscale frames onto their dominant motion direction. */
export function dominantMotion(frames) {
  const n = frames.length, size = frames[0].length;
  const avg = new Float64Array(size);
  for (const f of frames) for (let j = 0; j < size; j++) avg[j] += f[j] / n;
  const x = frames.map(f => Float64Array.from(f, (v, j) => v - avg[j]));
  const project = axis => x.map(row => { let s = 0; for (let j = 0; j < size; j++) s += row[j] * axis[j]; return s; });
  let best = 0, most = -1;
  x.forEach((row, i) => { const e = row.reduce((s, v) => s + v * v, 0); if (e > most) { most = e; best = i; } });
  let axis = x[best];
  for (let k = 0; k < 10; k++) {
    const weights = project(axis), next = new Float64Array(size);
    x.forEach((row, i) => { for (let j = 0; j < size; j++) next[j] += row[j] * weights[i]; });
    const norm = Math.max(Math.sqrt(next.reduce((s, v) => s + v * v, 0)), 1e-8);
    axis = next.map(v => v / norm);
  }
  const signal = project(axis);
  return std(signal) / Math.sqrt(size) < 3 ? null : signal;
}

function smooth(a) {
  return a.map((v, i) => .25 * a[Math.max(0, i - 1)] + .5 * v + .25 * a[Math.min(a.length - 1, i + 1)]);
}

function correlation(a, b) {
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((v, i) => { ab += (v - ma) * (b[i] - mb); aa += (v - ma) ** 2; bb += (b[i] - mb) ** 2; });
  return ab / Math.sqrt(aa * bb);
}

export function visualCycles(frames, arms, torso, heads = []) {
  if (frames.length < FPS) return [];
  let signal = dominantMotion(frames);
  if (!signal) return [];
  // Pose tells us which end of this oscillation is the extended position.
  const agreement = trace => {
    const at = trace.flatMap((v, i) => v === null ? [] : [i]);
    const s = at.map(i => signal[i]), y = at.map(i => trace[i]);
    return at.length >= 8 && std(y) > 5 && std(s) > 0 ? [[correlation(s, y), at.length]] : [];
  };
  const limbs = [arms, torso].flatMap(agreement);
  let lean = limbs.length ? mean(limbs.map(([r]) => r)) : 0;
  if (Math.abs(lean) < .32) {
    // The arms are often hidden. Ask the head too, and trust each trace by how often it was seen.
    const all = [...limbs, ...agreement(heads.map(y => y === null ? null : -480 * y))];
    lean = all.length ? all.reduce((s, [r, n]) => s + r * n, 0) / all.reduce((s, [, n]) => s + n, 0) : 0;
  }
  if (Math.abs(lean) < .32) return [];
  const sign = Math.sign(lean);
  signal = signal.map(v => v * sign);
  const lo = percentile(signal, 8), hi = percentile(signal, 92);
  if (hi <= lo) return [];
  let state = 'start';
  const marks = [];
  smooth(signal.map(v => (v - lo) / (hi - lo))).forEach((v, i) => {
    if (v >= .58) {
      if (state === 'down') marks.push(round3(i / FPS));
      state = 'up';
    } else if (v <= .28 && state === 'up') state = 'down';
  });
  return marks;
}

/** The median keeps one drifting eye or ear from moving the entire head. */
export function headHeight(points) {
  const visible = points.slice(0, 9).filter(p => p.visibility >= .45).map(p => p.y);
  return visible.length >= 3 ? median(visible) : null;
}

/** Local descents and rebounds of the head, on the original timeline. */
export function headCycles(heights) {
  const indices = heights.flatMap((y, i) => y === null ? [] : [i]);
  if (indices.length < 6) return [];
  const y = indices.map(i => heights[i]);
  const travel = Math.max(.045, .5 * (percentile(y, 85) - percentile(y, 15)));
  const marks = [];
  // Do not count a disappearance and a later reappearance as a push-up.
  let from = 0;
  for (let end = 1; end <= y.length; end++) {
    if (end < y.length && indices[end] - indices[end - 1] <= FPS / 2) continue;
    const part = smooth(y.slice(from, end));
    let down = false, top = part[0], bottom = 0;
    part.forEach((value, k) => {
      if (!down) {
        top = Math.min(value, top);
        if (value - top >= travel) { bottom = value; down = true; }
      } else {
        bottom = Math.max(value, bottom);
        if (bottom - value >= travel) {
          marks.push(round3(indices[from + k] / FPS));
          top = value; down = false;
        }
      }
    });
    from = end;
  }
  return marks;
}

const nearest = (t, times) => Math.min(...times.map(h => Math.abs(t - h)));

/** Keep the visual timeline and fill gaps only with corroborated head motion. `seen` is how often the arms were visible. */
export function combine(visual, head, arms, torso, seen = 1) {
  if (visual.length < 3 && seen < .5 && head.length >= 3) return head;
  if (visual.length < 3) return [arms, torso, visual].find(m => m.length) || head;
  const matched = head.length ? visual.filter(t => nearest(t, head) <= .3).length : 0;
  if (matched < Math.max(3, visual.length * .6)) return visual;
  const active = head.filter(h => visual[0] - .3 <= h && h <= visual.at(-1) + .3);
  if (active.length < 3) return visual;
  const separation = Math.max(.36, .52 * median(active.slice(1).map((h, i) => h - active[i])));
  const result = [...visual];
  for (const h of active) if (nearest(h, result) >= separation) result.push(h);
  return result.sort((a, b) => a - b);
}

/** Choose a sampling rate from repeated swings, independent of video metadata. */
export function cadenceRate(frames, rate = 60) {
  if (frames.length < rate) return FPS;
  const signal = dominantMotion(frames);
  if (!signal) return FPS;
  const low = percentile(signal, 8), high = percentile(signal, 92);
  if (high <= low) return FPS;
  let phase = null;
  const turns = [];
  signal.forEach((s, i) => {
    const v = (s - low) / (high - low);
    if (.28 < v && v < .72) return;
    if (phase !== v >= .72) { turns.push(i); phase = v >= .72; }
  });
  if (turns.length < 9) return FPS;
  const typical = median(turns.slice(2).map((t, i) => (t - turns[i]) / rate));
  if (typical >= .55 || typical < .075) return FPS;
  return typical < .3 ? 60 : 30;
}

/** Overlap windows so a set that starts between two blocks is still seen whole. */
export function scanRate(frames) {
  let rate = FPS;
  for (let i = 0; i < frames.length; i += 240) rate = Math.max(rate, cadenceRate(frames.slice(Math.max(0, i - 120), i + 240)));
  return rate;
}

/** Final answer from every trace. Times come back on the real clip timeline. */
export function decide({ arms, torso, heads, frames }, rate = FPS) {
  const main = cycles(arms), alt = cycles(torso), visual = visualCycles(frames, arms, torso, heads), head = headCycles(heads);
  const seen = arms.filter(a => a !== null).length / arms.length, chosen = combine(visual, head, main, alt, seen);
  const notes = [
    rate !== FPS && `Fast motion detected. Analyzed at ${rate} fps.`,
    main.length !== alt.length && `Elbows suggest ${main.length}, shoulder movement ${alt.length}.`,
    visual.length >= 3 && `Repeated motion suggests ${visual.length}.`,
    visual.length >= 3 && chosen.length > visual.length && `Head movement recovered ${chosen.length - visual.length} additional reps. Check the markers.`,
    chosen.length && head.some(t => t < chosen[0] - .35 || t > chosen.at(-1) + .35) && 'Head movement outside the set. Check the first and last reps.',
    !chosen.length && 'No complete cycle detected. Enter your count.',
    arms.includes(null) && 'Tracking gaps. Check for missed reps.',
  ];
  return {
    marks: chosen.map(t => round3(t * FPS / rate)), warning: notes.filter(Boolean).join(' '),
    stats: { rate, elbows: main.length, shoulders: alt.length, visual: visual.length, head: head.length, seen, headSeen: heads.filter(h => h !== null).length / heads.length },
  };
}
