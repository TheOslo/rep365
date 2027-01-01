import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cadenceRate, combine, cycles, headCycles, scanRate, visualCycles } from '../src/motion.js';
import { counterMarks, moment, plan, sample, FPS } from '../src/plan.js';
import { RATE, Stretch, resample, soundtrack } from '../src/sound.js';
import { actions, blank, revive, signature } from '../src/reel.js';

const many = (value, n) => Array(n).fill(value);

test('chooses a faster rate only for fast reps', () => {
  for (const [period, expected] of [[60, 12], [24, 30], [10, 60]]) {
    const frames = Array.from({ length: 240 }, (_, i) => [i % period < Math.floor(period / 2) ? 255 : 0]);
    assert.equal(cadenceRate(frames), expected);
    assert.equal(scanRate(frames), expected);
  }
  assert.equal(cadenceRate(many([100], 240)), 12);
});

test('counts a rep only after a full return', () => {
  assert.equal(cycles([...many(170, 12), ...many(80, 60), ...many(170, 12)]).length, 1);
  assert.equal(cycles([...many(170, 12), ...many(80, 12), ...many(170, 12), ...many(80, 12), ...many(170, 12)]).length, 2);
  assert.deepEqual(cycles([...many(170, 12), ...many(80, 12)]), []);
});

test('counts repeated motion', () => {
  const trace = [...many(150, 8), ...Array(5).fill([...many(60, 6), ...many(150, 6)]).flat()];
  assert.equal(visualCycles(trace.map(v => [v, 255 - v]), trace, many(null, trace.length)).length, 5);
});

test('the head helps when the arms are hidden', () => {
  const trace = [...many(150, 8), ...Array(5).fill([...many(60, 6), ...many(150, 6)]).flat()];
  const frames = trace.map(v => [v, 255 - v]), none = many(null, trace.length);
  // Arms seen now and then, and no help in telling up from down.
  const arms = trace.map((_, i) => i % 24 < 6 ? (i % 2 ? 70 : 140) : null);
  assert.deepEqual(visualCycles(frames, arms, none), []);
  assert.equal(visualCycles(frames, arms, none, trace.map(v => v === 150 ? .3 : .5)).length, 5);
  assert.deepEqual(combine([], [1, 2, 3, 4], [2], [], .3), [1, 2, 3, 4]);
  assert.deepEqual(combine([], [1, 2, 3, 4], [2], [], .9), [2]);
});

test('ignores a head that leaves and comes back', () => {
  const top = many(.1, 6), bottom = many(.5, 6);
  assert.equal(headCycles([...top, ...bottom, ...top, ...bottom, ...bottom, ...bottom, ...bottom, ...top]).length, 2);
  assert.deepEqual(headCycles([...top, ...bottom, ...many(null, 10), ...top]), []);
});

test('the head fills gaps but not the setup', () => {
  const visual = [3, 4, 7, 8];
  assert.deepEqual(combine(visual, [1, 2, 3.1, 4.1, 5, 6, 7.1, 8.1, 9], [], []), [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(combine(visual, [1, 2, 5, 6], [], []), visual);
  assert.deepEqual(combine(visual, [], [], []), visual);
});

test('a corrected count keeps its rhythm', () => {
  for (const marks of [[], [2], [1, 3, 4], [1, 2, 3, 4, 5, 6]]) {
    const times = counterMarks({ duration: 8, marks, count: 5 });
    assert.equal(times.length, 5);
    assert.ok(times.every((t, i) => t > (times[i - 1] ?? 0) && t < 8));
  }
});

test('reels fit the chosen length and end on the total', () => {
  const clip = (duration, count) => ({ duration, count, marks: Array.from({ length: count }, (_, i) => (i + 1) * duration / (count + 1)) });
  for (const seconds of [30, 40, 50, 60]) for (const clips of [[clip(5, 3)], [clip(22, 20), clip(35, 24)], Array(9).fill(clip(40, 30))]) {
    const total = clips.reduce((s, c) => s + c.count, 0), cuts = plan(clips, seconds, 'highlights');
    assert.ok(cuts.reduce((s, c) => s + c.frames, 0) <= seconds * FPS);
    assert.equal(moment(cuts.at(-1), (cuts.at(-1).frames - 1) / FPS, total).reps, total);
    assert.equal(soundtrack(cuts, true)[1].length, Math.round(cuts.reduce((s, c) => s + c.frames, 0) / FPS * RATE));
  }
});

test('the preview shows real reps, or a made-up set', () => {
  const clips = [{ id: 'a', count: 20, marks: Array.from({ length: 20 }, (_, i) => i + 1), duration: 22, w: 1080, h: 1920 }, { id: 'b', count: 10, marks: Array.from({ length: 10 }, (_, i) => i + 1), duration: 12, w: 1920, h: 1080 }];
  const { cut, total } = sample(clips, 'vertical');
  assert.equal(cut.clip.id, 'b');
  assert.equal(total, 30);
  assert.equal(moment(cut, 0, total).reps, 25);
  assert.equal(moment(cut, 4.4, total).reps, 29);
  assert.equal(moment(sample([], 'landscape').cut, 0, 30).reps, 11);
});

const tone = (hz, rate, seconds) => Float32Array.from({ length: rate * seconds }, (_, i) => .5 * Math.sin(2 * Math.PI * hz * i / rate));
const crossings = x => x.reduce((n, v, i) => n + (i > 0 && x[i - 1] < 0 && v >= 0), 0);
const loud = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

test('faster sound keeps its pitch, loudness and timing', () => {
  for (const speed of [1, 1.3, 2.7, 8]) {
    const rate = 44100, input = tone(220, rate, 2 * speed), stretch = new Stretch(rate, speed, 2);
    for (let i = 0; i < input.length; i += 1024) stretch.feed(input.subarray(i, i + 1024));
    const [left, right] = stretch.finish(), body = left.subarray(rate * .1, rate * 1.9);
    assert.equal(left.length, 2 * rate);
    assert.deepEqual(left, right);
    assert.ok(Math.abs(crossings(body) / 1.8 - 220) < 3, `pitch at ${speed}`);
    assert.ok(Math.abs(loud(body) - .354) < .02, `loudness at ${speed}: ${loud(body)}`);
    // A burst two thirds of the way in should still be two thirds of the way in.
    const burst = new Float32Array(rate * 3 * speed), b = new Stretch(rate, speed, 3);
    burst.set(tone(900, rate, .2), Math.round(2 * speed * rate));
    b.feed(burst);
    assert.ok(Math.abs(b.finish()[0].findIndex(v => Math.abs(v) > .1) / rate - 2) < .04, `timing at ${speed}`);
  }
});

test('changing the sample rate keeps the sound', () => {
  for (const rate of [22050, 44100, 96000]) {
    const out = resample(tone(1000, rate, 1), rate, RATE);
    assert.equal(out.length, RATE);
    assert.ok(Math.abs(crossings(out) - 1000) <= 1);
    assert.ok(Math.abs(loud(out) - .354) < .01);
  }
});

const clipAt = (id, time) => ({ id, time, count: 5, marks: [1, 2, 3, 4, 5], counted: true, confirmed: false, duration: 6 });
const ids = reel => reel.clips.map(c => c.id).join('');

test('sets sort by filming time until they are dragged', () => {
  const reel = blank(), put = (id, time) => { actions.add(reel, { clip: clipAt(id, time) }); actions.decide(reel, { keep: { [id]: null } }); };
  put('b', 1.7e9 + 20); put('a', 1.7e9 + 10); put('c', 1.7e9 + 30);
  assert.equal(ids(reel), 'abc');
  actions.order(reel, { ids: ['c', 'a', 'b'] });
  put('d', 1.7e9 + 25);
  assert.equal(ids(reel), 'dcab');
  actions.sort(reel);
  assert.equal(ids(reel), 'abdc');
  actions.time(reel, { id: 'a', time: 1.7e9 + 99 });
  assert.equal(ids(reel), 'bdca');
  assert.throws(() => actions.time(reel, { id: 'a', time: Date.now() / 1000 + 9e6 }));
  assert.equal(reel.clips.length, 4);
});

test('a clip without a date gets the answer, and dropped ones go', () => {
  const reel = blank();
  for (const id of 'xyz') actions.add(reel, { clip: clipAt(id, null) });
  actions.add(reel, { clip: clipAt('x', null) });
  assert.equal(reel.pending.length, 3);
  actions.decide(reel, { keep: { x: 1.7e9 }, drop: ['y'] });
  assert.equal(reel.clips[0].time, 1.7e9);
  assert.deepEqual(reel.pending.map(c => c.id), ['z']);
});

test('counts, confirming, removing and undo', () => {
  const reel = blank();
  for (const id of 'ab') { actions.add(reel, { clip: { ...clipAt(id, 1.7e9), count: 0, counted: false } }); actions.decide(reel, { keep: { [id]: null } }); }
  actions.confirm(reel, { ids: ['a'] });
  assert.equal(reel.clips[0].confirmed, false);      // not counted yet
  actions.counted(reel, { id: 'a', marks: [1, 2], warning: '' });
  assert.equal(reel.clips[0].count, 2);
  actions.confirm(reel, { ids: ['a'] });
  const before = signature(reel);
  actions.count(reel, { id: 'a', count: 7 });
  assert.equal(reel.clips[0].confirmed, false);
  assert.notEqual(signature(reel), before);
  actions.count(reel, { id: 'a', count: -1 });
  assert.equal(reel.clips[0].count, 7);
  actions.remove(reel, { id: 'a' });
  assert.equal(ids(reel), 'b');
  actions.restore(reel, { id: 'a' });
  assert.equal(ids(reel), 'ab');
});

test('the shape alone does not make a finished reel old', () => {
  const reel = blank(), before = signature(reel);
  actions.set(reel, { orientation: 'landscape' });
  assert.equal(signature(reel), before);
  actions.set(reel, { style: 'ring' });
  assert.notEqual(signature(reel), before);
});

test('only what was really stored comes back after a refresh', () => {
  const saved = { ...blank(), clips: [clipAt('a', 1), clipAt('b', 2)], exports: { vertical: {}, landscape: {} }, settings: { style: 'ring' } };
  const { reel, lost } = revive(saved, new Set(['state', 'video:a', 'reel:vertical']));
  assert.equal(ids(reel), 'a');
  assert.equal(lost, 1);
  assert.deepEqual(Object.keys(reel.exports), ['vertical']);
  assert.equal(reel.settings.style, 'ring');
  assert.equal(reel.settings.seconds, 30);
  assert.equal(revive(undefined, new Set()).lost, 0);
});
