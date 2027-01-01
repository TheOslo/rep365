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
  let base = 0, at = 0;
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
    const cut = { clip, start, end, speed, length, frames, base, events, at };
    base += clip.count;
    at += frames / FPS;
    return cut;
  });
}

/** What the counter shows at one output frame of a cut. */
export function moment(cut, frame, total) {
  const { events, base } = cut, t = frame / FPS;
  let k = -1;
  while (k + 1 < events.length && events[k + 1][0] <= t + 1e-6) k++;
  if (k < 0) return { reps: base, before: base, since: 9, gap: 9, total: Math.max(1, total) };
  return {
    reps: events[k][1], before: k ? events[k - 1][1] : base, since: t - events[k][0],
    gap: k < events.length - 1 ? Math.min(9, events[k + 1][0] - events[k][0]) : 9, total: Math.max(1, total),
  };
}
