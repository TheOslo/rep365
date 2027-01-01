// The reel being made: its sets, their order and every choice. Ported from app.py, without the server.
import { FPS, plan } from './plan.js';

export const SECONDS = [30, 40, 50, 60];
const SETTINGS = {
  style: 'dark-glass', accent: '#c2fa61', size: 'medium', position: 'bottom', title: '', orientation: 'vertical',
  seconds: 30, mode: 'highlights', blur: true, rep_sounds: false, original_audio: false,
};
export const blank = () => ({ clips: [], pending: [], removed: [], dragged: false, exports: {}, settings: { ...SETTINGS } });
/** A reel saved by an earlier version or cut short. Only sets whose video is really stored come back. */
export function revive(saved, stored) {
  const reel = { ...blank(), ...saved, removed: [], settings: { ...SETTINGS, ...saved?.settings } }, here = c => stored.has('video:' + c.id);
  const lost = [...reel.clips, ...reel.pending].filter(c => !here(c)).length;
  reel.clips = reel.clips.filter(here);
  reel.pending = reel.pending.filter(here);
  reel.exports = Object.fromEntries(Object.entries(reel.exports).filter(([shape]) => stored.has('reel:' + shape)));
  return { reel, lost };
}

const byTime = (a, b) => (a.time ?? 0) - (b.time ?? 0);
export const find = (reel, id) => reel.clips.find(c => c.id === id);
export const has = (reel, id) => [...reel.clips, ...reel.pending].some(c => c.id === id);
const validCount = n => Number.isInteger(n) && n >= 0 && n <= 10000;
export const validTime = t => t >= 946684800 && t <= Date.now() / 1000 + 2 * 86400;

/** Slots a clip in by filming time. Without a drag the whole list is in time order. */
function place(reel, clip) {
  const at = reel.clips.findIndex(c => (c.time ?? 0) > (clip.time ?? 0));
  reel.clips.splice(at < 0 ? reel.clips.length : at, 0, clip);
  if (!reel.dragged) reel.clips.sort(byTime);
}

/** Changes whenever a finished reel would come out different. */
export function signature({ settings, clips }) {
  const { orientation, ...look } = settings;
  return JSON.stringify([Object.entries(look).sort(), clips.map(c => [c.id, c.count, c.marks, c.time])]);
}
export function length({ clips, settings }) {
  const used = clips.filter(c => c.count);
  return used.length ? plan(used, settings.seconds, settings.mode).reduce((s, c) => s + c.frames, 0) / FPS : 0;
}

/** Every way the reel can change. Each takes the reel and edits it in place. */
export const actions = {
  add(reel, { clip }) { if (!has(reel, clip.id)) { reel.removed = reel.removed.filter(c => c.id !== clip.id); reel.pending.push(clip); } },
  /** keep: {id: filming time, or null to use the video's own}. drop: ids to forget. */
  decide(reel, { keep, drop = [] }) {
    for (const [id, time] of Object.entries(keep)) {
      const clip = reel.pending.find(c => c.id === id);
      if (!clip) continue;
      if (time !== null && !validTime(time)) throw new Error('Pick a date and time that has already happened.');
      reel.pending = reel.pending.filter(c => c !== clip);
      place(reel, { ...clip, time: time ?? clip.time });
    }
    reel.pending = reel.pending.filter(c => !drop.includes(c.id));
  },
  counted(reel, { id, marks, warning, stats }) {
    const clip = find(reel, id);
    if (!clip) return;
    Object.assign(clip, { marks, warning, stats, counted: true });
    if (!clip.confirmed) clip.count = marks.length;
  },
  count(reel, { id, count }) { if (validCount(count)) Object.assign(find(reel, id), { count, confirmed: false }); },
  confirm(reel, { ids }) { for (const c of reel.clips) if (ids.includes(c.id) && c.counted) c.confirmed = true; },
  order(reel, { ids }) { reel.clips = ids.map(id => find(reel, id)); reel.dragged = true; },
  sort(reel) { reel.clips.sort(byTime); reel.dragged = false; },
  time(reel, { id, time }) {
    if (!validTime(time)) throw new Error('Pick a date and time that has already happened.');
    const clip = find(reel, id);
    reel.clips = reel.clips.filter(c => c !== clip);
    place(reel, { ...clip, time });
  },
  remove(reel, { id }) {
    const was = reel.clips.findIndex(c => c.id === id);
    if (was >= 0) reel.removed.push({ ...reel.clips.splice(was, 1)[0], was });
  },
  restore(reel, { id }) {
    const clip = reel.removed.find(c => c.id === id);
    if (!clip) throw new Error('That set is gone. Add the video again.');
    const { was, ...rest } = clip;
    reel.removed = reel.removed.filter(c => c !== clip);
    reel.clips.splice(Math.min(was, reel.clips.length), 0, rest);
  },
  set(reel, values) { Object.assign(reel.settings, values); },
  made(reel, { shape, ...facts }) { reel.exports[shape] = facts; },
  fresh(reel) { Object.assign(reel, blank(), { settings: { ...reel.settings, title: '' } }); },
};
