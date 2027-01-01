// Plans the edit. A direct port of the planning half of reel.py.

export const FPS = 30;
export const TAIL = 1.5;          // hold on the final count
export const SHAPES = { vertical: [1080, 1920], landscape: [1920, 1080] };

function segment(clip, budget, mode) {
  const { duration, marks } = clip;
  let start = 0, end = duration;
  if (mode === 'highlights' && marks.length && duration > budget) {
    // Favor the last complete movement, including slow climbs.
    start = Math.max(0, marks.at(-1) - budget + .35);
    end = Math.min(duration, marks.at(-1) + .35);
    if (marks.length > 1) start = Math.min(start, marks.at(-2));
  }
  return [start, end, Math.max(1, (end - start) / budget)];
}

/** Resample the observed cadence only when the owner corrected the total. */
export function counterMarks({ marks, count: n, duration }) {
  if (marks.length === n || !n) return n ? marks : [];
  if (marks.length < 2) return Array.from({ length: n }, (_, i) => duration * (i + 1) / (n + 1));
  if (n === 1) return [marks.at(-1)];
  return Array.from({ length: n }, (_, i) => {
    const pos = i * (marks.length - 1) / (n - 1), k = Math.floor(pos);
    return marks[k] + (pos - k) * (marks[Math.min(k + 1, marks.length - 1)] - marks[k]);
  });
}

/** Seconds per rep between the first and last detected rep, or null. */
const pace = ({ marks }) => marks.length > 1 ? (marks.at(-1) - marks[0]) / (marks.length - 1) : null;

/** Split the room evenly, handing what short clips don't need to longer ones. */
function share(lengths, room) {
  const out = lengths.map(() => 0);
  const order = lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b]);
  order.forEach((i, k) => { out[i] = Math.min(lengths[i], room / (order.length - k)); room -= out[i]; });
  return out;
}

/** Cuts on the output timeline. The whole reel never runs past the chosen length. */
export function plan(clips, seconds, mode) {
  const n = clips.length, hold = Math.min(.35, .15 * seconds / n);
  const budgets = share(clips.map(c => c.duration), seconds - TAIL - hold * (n - 1));
  let base = 0, at = 0, before = 0;
  return clips.map((clip, i) => {
    const marks = counterMarks(clip);
    const [start, end, speed] = segment({ ...clip, marks }, Math.max(budgets[i], 1 / FPS), mode);
    const length = (end - start) / speed;
    const frames = Math.max(1, Math.floor((length + (i === n - 1 ? TAIL : hold)) * FPS));
    const events = [];            // [seconds into this cut, reps shown from then on]
    const shown = base + marks.filter(m => m < start).length;
    if (shown > base) events.push([0, shown]);
    marks.forEach((m, k) => { if (start <= m && m <= end) events.push([(m - start) / speed, base + k + 1]); });
    if (clip.count && (!events.length || events.at(-1)[1] !== base + clip.count)) events.push([length, base + clip.count]);
    // `before` is the footage ahead of this set, for the counters that show a clock.
    const cut = { clip, set: i + 1, start, end, speed, length, frames, base, events, at, before, pace: pace(clip) };
    base += clip.count;
    before += clip.duration;
    at += frames / FPS;
    return cut;
  });
}

/** What the counter shows at a moment of a cut, in seconds from its start. */
export function moment(cut, t, total) {
  const { events, base, clip } = cut;
  let k = -1;
  while (k + 1 < events.length && events[k + 1][0] <= t + 1e-6) k++;
  return {
    reps: k < 0 ? base : events[k][1], before: k > 0 ? events[k - 1][1] : base,
    since: k < 0 ? 9 : t - events[k][0], gap: k >= 0 && k < events.length - 1 ? Math.min(9, events[k + 1][0] - events[k][0]) : 9,
    total: Math.max(1, total), set: cut.set, pace: cut.pace, clock: cut.at + t,
    elapsed: cut.before + Math.min(cut.end, cut.start + t * cut.speed), info: clip,
  };
}

/** A few seconds of one set at normal speed for the live preview, or a made-up set when there are none. */
export function sample(clips, shape) {
  const [W, H] = SHAPES[shape], ready = clips.filter(c => c.count);
  const total = ready.reduce((s, c) => s + c.count, 0) || 30;
  if (!ready.length) {
    const clip = { w: 1920, h: 1080, fps: 30 };
    return { total, cut: { clip, set: 1, start: 16, end: 20.5, speed: 1, length: 4.5, base: 11, at: 0, before: 0, pace: 1.2, events: [0, 1, 2, 3].map(k => [.5 + 1.2 * k, 12 + k]) } };
  }
  // Prefer a clip that needs a background, so that setting is visible.
  const clip = ready.find(c => c.w > c.h !== W > H) ?? ready[0], marks = counterMarks(clip);
  const cut = plan(ready, 60, 'timelapse').find(c => c.clip === clip);
  const start = Math.max(0, Math.min(marks[marks.length >> 1] - .6, clip.duration - 4.5)), end = Math.min(clip.duration, start + 4.5);
  const events = marks.flatMap((m, k) => start < m && m <= end ? [[m - start, cut.base + k + 1]] : []);
  return { total, cut: { ...cut, start, end, speed: 1, length: end - start, base: cut.base + marks.filter(m => m <= start).length, events } };
}
