// All the heavy work: reads videos, counts reps and writes the reel. Nothing here uses the network
// except to load our own files.
import {
  ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat,
  Output, VideoSampleSink, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { FPS as POSE_FPS, decide, headHeight, scanRate, signals } from './motion.js';
import { FPS, SHAPES, moment, plan } from './plan.js';
import { Counter, loadFonts } from './counter.js';
import { pad, painter } from './picture.js';
import { RATE, Stretch, resample, soundtrack } from './sound.js';

globalThis[Symbol.for('@mediabunny/aac-encoder:workerUrl')] = new URL('lib/aac.js', self.location).href;
const lib = new URL('lib', self.location).href;
const SIDE = 480, SCAN = 60, BITRATE = 10e6;
const now = () => performance.now();

class Stop extends Error {}
/** `part` says what to avoid on the next try. */
class Crash extends Error { constructor(message, part) { super(message); this.part = part; } }
let stopped = false;
/** Lets a cancel message in, then acts on it. */
async function breathe() {
  await new Promise(done => setTimeout(done));
  if (stopped) throw new Stop();
}

/** Shrinks what `draw` paints to a w × h grayscale picture, averaging 4 × 4 blocks. */
function shrinker(w, h) {
  const c = pad(w * 4, h * 4);
  return draw => {
    draw(c, w * 4, h * 4);
    const { data } = c.getImageData(0, 0, w * 4, h * 4), out = new Float32Array(w * h);
    for (let y = 0, p = 0; y < h * 4; y++) for (let x = 0; x < w * 4; x++, p += 4)
      out[(y >> 2) * w + (x >> 2)] += (.299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2]) / 16;
    return out;
  };
}

// ---- reading ---------------------------------------------------------------

async function open(file) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  if (!await input.canRead()) throw new Error('This isn’t a video file the app can read.');
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('This file has no video in it.');
  if (!await track.canDecode()) throw new Error(`This browser can’t play this video format (${await track.getCodec() || 'unknown'}).`);
  return { input, track, first: await track.getFirstTimestamp() };
}

async function facts(file) {
  const { input, track, first } = await open(file);
  try {
    const tags = await input.getMetadataTags().catch(() => ({})), duration = await track.computeDuration() - first;
    if (!(duration >= .1)) throw new Error('This video is empty or damaged.');
    // Cameras without a clock write 1904 or 1970. iPhones keep the true time in their own tag.
    const when = [tags.raw?.['com.apple.quicktime.creationdate'], tags.creationTime].map(t => t && new Date(t)).find(t => t?.getFullYear() >= 2000);
    const sound = await input.getPrimaryAudioTrack();
    return {
      duration, codec: await track.getCodec(), w: await track.getDisplayWidth(), h: await track.getDisplayHeight(),
      hdr: await track.hasHighDynamicRange(), time: when ? when / 1000 : null,
      fps: Math.round((await track.computePacketStats(120)).averagePacketRate), audio: !!sound, heard: !!sound && await sound.canDecode(),
    };
  } finally { input.dispose(); }
}

/** A small square picture for the list. */
async function thumb({ file, soft }) {
  const { input, track, first } = await open(file);
  try {
    const at = first + Math.min(1, (await track.computeDuration() - first) / 2), c = pad(200, 200);
    for await (const sample of frames(track, soft, [at])) {
      if (!sample) break;
      const k = 200 / Math.min(sample.displayWidth, sample.displayHeight), w = sample.displayWidth * k, h = sample.displayHeight * k;
      sample.draw(c, (200 - w) / 2, (200 - h) / 2, w, h);
      sample.close();
    }
    return c.canvas.convertToBlob({ type: 'image/jpeg', quality: .8 });
  } finally { input.dispose(); }
}

/**
 * Frames in order: all of them, or the ones showing at the given times. When a graphics-chip decoder
 * crashes it can take the canvases and the pose model with it, so the page starts the job afresh.
 */
async function* frames(track, soft, times) {
  const sink = new VideoSampleSink(track, { hardwareAcceleration: soft ? 'prefer-software' : 'no-preference' });
  try { yield* times ? sink.samplesAtTimestamps(times) : sink.samples(); } catch (error) {
    throw error instanceof DOMException ? new Crash('This video could not be read all the way through.', 'decoder') : error;
  }
}

/**
 * Calls each tap with (frame, slot) at its own steady rate, repeating or skipping source frames
 * the way FFmpeg's fps filter does.
 */
async function steady(file, soft, taps, tick) {
  const { input, track, first } = await open(file);
  let held = null, end = 0;
  const emit = next => {
    for (const tap of taps) {
      const until = next === null ? Math.max(tap.at + 1, Math.round(end * tap.rate)) : Math.round(next * tap.rate);
      for (; tap.at < until; tap.at++) tap.use(held, tap.at);
    }
  };
  for (const tap of taps) tap.at = 0;
  try {
    let n = 0;
    for await (const sample of frames(track, soft)) {
      const t = sample.timestamp - first;
      const old = held;
      try { if (old) emit(t); } finally { old?.close(); held = sample; }
      end = t + sample.duration;
      if (++n % 8 === 0) { tick(t); await breathe(); }
    }
    if (!held) throw new Error('No frames could be read from this video.');
    emit(null);
  } finally {
    held?.close();
    input.dispose();
  }
}

// ---- counting --------------------------------------------------------------

/** The pose model needs WebGL even on the processor. After a graphics crash browsers take it away, often only briefly. */
async function graphics() {
  for (let i = 0; i < 16; i++) {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    if (gl && !gl.isContextLost()) return gl.getExtension('WEBGL_lose_context')?.loseContext();
    await new Promise(done => setTimeout(done, 500));
  }
  throw new Crash('The browser switched its graphics off after a crash.', 'graphics');
}

let detector, clock = 0;
/** One detector for the whole visit, with its memory of the previous clip cleared. */
async function startPose(delegate = 'GPU') {
  if (!detector) await graphics();
  try {
    if (detector) await detector.landmarker.setOptions({ runningMode: 'VIDEO' });
    else detector = { delegate, landmarker: await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(lib, true), {
      baseOptions: { modelAssetPath: lib + '/pose.task', delegate }, runningMode: 'VIDEO',
    }) };
    return detector;
  } catch (error) {
    // Half a start can't be repaired in place, so the page starts a new worker on the processor.
    throw new Crash(`The pose model could not start: ${error?.message || error}`, 'chip');
  }
}

/** Fits a frame in a black square, like the pose model expects. */
function square(c, frame) {
  const k = SIDE / Math.max(frame.displayWidth, frame.displayHeight), w = frame.displayWidth * k, h = frame.displayHeight * k;
  c.fillStyle = '#000';
  c.fillRect(0, 0, SIDE, SIDE);
  frame.draw(c, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
}

async function count({ file, duration, soft, delegate }, report) {
  const began = now();
  const c = pad(SIDE, SIDE), gray32 = shrinker(32, 32), gray24 = shrinker(24, 32);
  const scan = [];
  let seen, last, traces, used, poseTime = 0;

  const tracker = (landmarker, rate) => {
    const start = clock + 1000;                   // its clock may only move forward
    traces = { arms: [], torso: [], heads: [], frames: [] };
    return { rate, use(frame, slot) {
      square(c, frame);
      traces.frames.push(gray32((to, w, h) => to.drawImage(c.canvas, 0, 0, w, h)));
      const from = now();
      let people;
      try { people = landmarker.detectForVideo(c.canvas, clock = start + Math.round(slot * 1000 / POSE_FPS)).landmarks; }
      catch (error) { throw new Crash(`The pose model stopped: ${error?.message || error}`, 'pose'); }
      poseTime += now() - from;
      const [arm, body] = people.length ? signals(people[0]) : [null, null];
      traces.arms.push(arm);
      traces.torso.push(body);
      traces.heads.push(people.length ? headHeight(people[0]) : null);
    } };
  };
  const pass = async (rate, extra, show) => {
    const { landmarker, delegate: name } = await startPose(delegate);
    used = name;
    const ready = now();
    await steady(file, soft, [...extra, tracker(landmarker, rate)], t => show(t / duration));
    // Some graphics chips don't crash but never see anybody. Worth a second look on the processor.
    if (name === 'GPU' && traces.heads.every(h => h === null) && traces.torso.every(h => h === null)) throw new Crash('Nobody was found in this video.', 'chip');
    return now() - ready;
  };

  // Look for fast reps while counting at the normal rate, so most clips need only one pass.
  let work = await pass(POSE_FPS, [{ rate: SCAN, use(frame) {
    if (frame !== last) { seen = gray24((to, w, h) => frame.draw(to, 0, 0, w, h)); last = frame; }
    scan.push(seen);
  } }], p => report(p));
  const rate = scanRate(scan);
  if (rate !== POSE_FPS) work += await pass(rate, [], p => report(p, true));
  const { stats, ...found } = decide(traces, rate);
  return { ...found, stats: { ...stats, delegate: used, soft, seconds: work / 1000, startup: (now() - began - work) / 1000, poseMs: poseTime / traces.arms.length } };
}

// ---- making the reel -------------------------------------------------------

/** One set's own sound, sped up like its picture. Returns nothing when the browser can't read it. */
async function ownSound(cut) {
  const { input, first } = await open(cut.clip.file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !await track.canDecode()) return null;
    let stretch, rate, at = 0;                      // at: input samples handed over so far
    for await (const sample of new AudioSampleSink(track).samples(first + cut.start, first + cut.end)) {
      const n = sample.numberOfFrames, many = sample.numberOfChannels;
      if (!stretch) { rate = sample.sampleRate; stretch = new Stretch(rate, cut.speed, cut.length); }
      const planes = Array.from({ length: Math.min(many, 6) }, (_, planeIndex) => {
        const plane = new Float32Array(n);
        sample.copyTo(plane, { planeIndex, format: 'f32-planar' });
        return plane;
      });
      const due = Math.round((sample.timestamp - first - cut.start) * rate);
      sample.close();
      // Surround sound: fold the centre and back speakers into left and right.
      if (many > 2) for (const [k, side] of [[2, 0], [2, 1], [4, 0], [5, 1]]) if (planes[k]) planes[k].forEach((v, x) => { planes[side][x] = planes[side][x] * .8 + v * .5; });
      // Fill gaps and drop overlaps over 10 ms, so the sound stays with the picture.
      if (due > at + rate * .01) { stretch.feed(new Float32Array(due - at)); at = due; }
      const skip = at - due > rate * .01 ? Math.min(n, at - due) : 0;
      stretch.feed(...planes.slice(0, 2).map(p => p.subarray(skip)));
      at += n - skip;
      if (stopped) await breathe();
    }
    return stretch && stretch.finish().map(side => resample(side, rate, RATE));
  } finally { input.dispose(); }
}

async function make({ clips, settings, soft }, report) {
  const began = now(), { orientation: shape, seconds, mode, blur, rep_sounds: reps, original_audio: original } = settings;
  await loadFonts(settings.title);
  const [W, H] = SHAPES[shape], total = clips.reduce((s, c) => s + c.count, 0), cuts = plan(clips, seconds, mode);
  const size = cuts.reduce((s, c) => s + c.frames, 0);
  if (!await canEncodeVideo('avc', { width: W, height: H, bitrate: BITRATE, frameRate: FPS }))
    throw new Error('This browser can’t write Full HD video.');
  let voice = null, aac = 'built in';
  if (reps || original) {
    if (!await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, bitrate: 192000 })) { registerAacEncoder(); aac = 'our own'; }
    voice = new AudioSampleSource({ codec: 'aac', bitrate: 192000 });
  }
  const c = pad(W, H), paint = painter(W, H, blur), counter = new Counter(settings, total, W, H), silent = [];
  const picture = new CanvasSource(c.canvas, { codec: 'avc', bitrate: BITRATE, keyFrameInterval: 2 });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  output.addVideoTrack(picture, { frameRate: FPS });
  if (voice) output.addAudioTrack(voice);
  await output.start();
  try {
    if (voice) {
      const own = [];
      if (original) for (const cut of cuts) {
        const heard = await ownSound(cut);
        if (!heard && cut.clip.audio) silent.push(cut.set);
        own.push(heard);
        await breathe();
      }
      const [left, right] = soundtrack(cuts, reps, own);
      for (let i = 0; i < left.length; i += RATE) {       // one second at a time
        const n = Math.min(RATE, left.length - i), data = new Float32Array(n * 2);
        data.set(left.subarray(i, i + n)); data.set(right.subarray(i, i + n), n);
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: i / RATE });
        await voice.add(sample);
        sample.close();
      }
      voice.close();
    }
    let done = 0;
    for (const cut of cuts) {
      const { input, track, first } = await open(cut.clip.file);
      try {
        const times = Array.from({ length: cut.frames }, (_, f) => first + Math.min(cut.end - .001, cut.start + f / FPS * cut.speed));
        let f = 0;
        for await (const sample of frames(track, soft, times)) {
          if (sample) { paint(c, sample); sample.close(); }
          counter.draw(c, moment(cut, f++ / FPS, total));
          await picture.add(done++ / FPS, 1 / FPS);
          if (done % 6 === 0) { report(done / size); await breathe(); }
        }
      } finally { input.dispose(); }
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  const took = (now() - began) / 1000;
  return { video: output.target.buffer, length: size / FPS, seconds: took, fps: size / took, aac: voice && aac, soft, silent, w: W, h: H };
}

// ---- messages --------------------------------------------------------------

const jobs = { facts: ({ file }) => facts(file), thumb, count, make };
self.onmessage = async ({ data: { id, job, ...args } }) => {
  if (job === 'stop') { stopped = true; return; }
  stopped = false;
  try {
    const result = await jobs[job](args, (part, again) => self.postMessage({ id, part: Math.min(1, part), again }));
    self.postMessage({ id, result }, result.video ? [result.video] : []);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Stop ? 'stopped' : error?.message || String(error), crash: error.part });
  }
};
