import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cadenceRate, combine, cycles, headCycles, scanRate, visualCycles } from '../src/motion.js';
import { counterMarks, moment, plan, FPS } from '../src/plan.js';
import { RATE, repSounds } from '../src/sound.js';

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
    assert.equal(moment(cuts.at(-1), cuts.at(-1).frames - 1, total).reps, total);
    assert.equal(repSounds(cuts).length, Math.round(cuts.reduce((s, c) => s + c.frames, 0) / FPS * RATE));
  }
});
