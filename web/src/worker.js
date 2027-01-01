// All the heavy work: reads videos, counts reps and writes the reel. Nothing here uses the network
// except to load our own files.
import {
  ALL_FORMATS, AudioSample, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat,
  Output, VideoSampleSink, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { FPS as POSE_FPS, decide, headHeight, scanRate, signals } from './motion.js';
import { FPS, SHAPES, moment, plan } from './plan.js';
import { Glass } from './counter.js';
import { RATE, repSounds } from './sound.js';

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

const pad = (w, h) => { const c = new OffscreenCanvas(w, h).getContext('2d', { alpha: false, willReadFrequently: false }); c.imageSmoothingQuality = 'high'; return c; };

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
    const tags = await input.getMetadataTags().catch(() => ({}));
    const when = tags.creationTime ?? tags.date;
    return {
      duration: await track.computeDuration() - first, codec: await track.getCodec(),
      w: await track.getDisplayWidth(), h: await track.getDisplayHeight(),
      hdr: await track.hasHighDynamicRange(), time: when && when.getFullYear() >= 2000 ? +when : file.lastModified,
    };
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
      if (held) { try { emit(t); } finally { held.close(); } }
      held = sample;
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

let detector, clock = 0;
/** One detector for the whole visit, with its memory of the previous clip cleared. */
async function startPose(wanted) {
  if (detector) await detector.landmarker.setOptions({ runningMode: 'VIDEO' });
  else {
    const files = await FilesetResolver.forVisionTasks(lib, true);
    await import(files.wasmLoaderPath);
    const factory = self.ModuleFactory;           // the library forgets it after one use
    for (const delegate of wanted ? [wanted] : ['GPU', 'CPU']) {
      self.ModuleFactory = factory;
      try {
        const landmarker = await PoseLandmarker.createFromOptions({ wasmBinaryPath: files.wasmBinaryPath }, {
          baseOptions: { modelAssetPath: lib + '/pose.task', delegate }, runningMode: 'VIDEO',
        });
        detector = { landmarker, delegate };
        break;
      } catch (error) { if (wanted || delegate === 'CPU') throw error; }
    }
  }
  return detector;
}

/** Fits a frame in a black square, like the pose model expects. */
function square(c, frame) {
  const k = SIDE / Math.max(frame.displayWidth, frame.displayHeight), w = frame.displayWidth * k, h = frame.displayHeight * k;
  c.fillStyle = '#000';
  c.fillRect(0, 0, SIDE, SIDE);
  frame.draw(c, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
}

async function count({ file, soft, delegate }, report) {
  const began = now(), info = await facts(file);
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
    await steady(file, soft, [...extra, tracker(landmarker, rate)], t => show(t / info.duration));
    // Some graphics chips don't crash but never see anybody. Worth a second look on the processor.
    if (name === 'GPU' && traces.heads.every(h => h === null) && traces.torso.every(h => h === null)) throw new Crash('Nobody was found in this video.', 'nobody');
    return now() - ready;
  };

  // Look for fast reps while counting at the normal rate, so most clips need only one pass.
  let work = await pass(POSE_FPS, [{ rate: SCAN, use(frame) {
    if (frame !== last) { seen = gray24((to, w, h) => frame.draw(to, 0, 0, w, h)); last = frame; }
    scan.push(seen);
  } }], p => report(p));
  const rate = scanRate(scan);
  if (rate !== POSE_FPS) work += await pass(rate, [], p => report(p, true));
  return { ...info, ...decide(traces, rate), delegate: used, soft, seconds: work / 1000, startup: (now() - began - work) / 1000, poseMs: poseTime / traces.arms.length };
}

// ---- making the reel -------------------------------------------------------

let fonts;
const loadFonts = () => fonts ??= Promise.all([['RepSans', 'inter', '100 900'], ['RepMono', 'mono', '100 800']].map(async ([name, file, weight]) => {
  const font = new FontFace(name, `url(${lib}/${file}.woff2)`, { weight });
  self.fonts.add(font);
  await font.load();
}));

/** Fits a frame inside the reel over a soft, darkened copy of itself. */
function painter(W, H) {
  // Halving and doubling in steps gives a smooth blur in every browser without reading pixels back.
  const steps = [32, 16, 8, 5, 8, 16, 32].map(n => pad(Math.max(2, Math.round(W / 1080 * n * 4.2)), Math.max(2, Math.round(H / 1080 * n * 4.2))));
  return (c, frame) => {
    const fw = frame.displayWidth, fh = frame.displayHeight, k = Math.min(W / fw, H / fh), w = fw * k, h = fh * k;
    if (w < W - 2 || h < H - 2) {
      const [a, ...rest] = steps, aw = a.canvas.width, ah = a.canvas.height, z = Math.max(aw / fw, ah / fh);
      frame.draw(a, (aw - fw * z) / 2, (ah - fh * z) / 2, fw * z, fh * z);
      let from = a;
      for (const s of rest) { s.drawImage(from.canvas, 0, 0, s.canvas.width, s.canvas.height); from = s; }
      c.drawImage(from.canvas, 0, 0, W, H);
      c.fillStyle = 'rgb(0 0 0/.16)';
      c.fillRect(0, 0, W, H);
    }
    frame.draw(c, (W - w) / 2, (H - h) / 2, w, h);
  };
}

async function make({ clips, shape, seconds, mode, sound, soft }, report) {
  const began = now();
  await loadFonts();
  const [W, H] = SHAPES[shape], total = clips.reduce((s, c) => s + c.count, 0), cuts = plan(clips, seconds, mode);
  const size = cuts.reduce((s, c) => s + c.frames, 0);
  if (!await canEncodeVideo('avc', { width: W, height: H, bitrate: BITRATE, frameRate: FPS }))
    throw new Error('This browser can’t write Full HD video.');
  let voice = null, aac = 'built in';
  if (sound) {
    if (!await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, bitrate: 192000 })) { registerAacEncoder(); aac = 'our own'; }
    voice = new AudioSampleSource({ codec: 'aac', bitrate: 192000 });
  }
  const c = pad(W, H), paint = painter(W, H), glass = new Glass(total, W, H);
  const picture = new CanvasSource(c.canvas, { codec: 'avc', bitrate: BITRATE, keyFrameInterval: 2 });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  output.addVideoTrack(picture, { frameRate: FPS });
  if (voice) output.addAudioTrack(voice);
  await output.start();
  try {
    if (voice) {
      const mono = repSounds(cuts);
      for (let i = 0; i < mono.length; i += RATE) {       // one second at a time
        const part = mono.subarray(i, i + RATE), data = new Float32Array(part.length * 2);
        data.set(part); data.set(part, part.length);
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
          glass.draw(c, moment(cut, f++, total));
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
  return { video: output.target.buffer, length: size / FPS, seconds: took, fps: size / took, aac: voice && aac, soft };
}

// ---- messages --------------------------------------------------------------

const jobs = { facts: ({ file }) => facts(file), count, make };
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
