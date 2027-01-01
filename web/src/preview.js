// The live preview: a few seconds of a real set with the real counter on top, drawn as it will be exported.
import { Counter, loadFonts } from './counter.js';
import { painter } from './picture.js';
import { SHAPES, moment, sample } from './plan.js';

export class Preview {
  constructor(canvas) {
    this.c = canvas.getContext('2d', { alpha: false });
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
    this.video.onerror = () => { this.stuck = true; };
    this.source = { draw: (c, x, y, w, h) => c.drawImage(this.video, x, y, w, h) };
    this.on = false;
  }

  /** `urlOf` gives a playable address for a clip. Call this after every change: it only redoes what changed. */
  async show({ clips, settings, urlOf }) {
    const { style, accent, size, position, title, orientation, blur } = settings;
    const counted = clips.filter(c => c.counted);
    const cutKey = JSON.stringify([orientation, counted.map(c => [c.id, c.count, c.marks])]), lookKey = JSON.stringify([style, accent, size, position, title, orientation, blur]);
    if (this.key === cutKey + lookKey) return;
    this.key = cutKey + lookKey;
    const mine = this.key;
    await loadFonts(title);
    if (mine !== this.key) return;                 // something changed while the fonts loaded
    const [W, H] = SHAPES[orientation].map(n => n / 2), { canvas } = this.c;
    if (canvas.width !== W || canvas.height !== H) Object.assign(canvas, { width: W, height: H });
    if (cutKey !== this.cutKey) {
      Object.assign(this, sample(counted, orientation), { cutKey });
      const url = this.cut.clip.id ? urlOf(this.cut.clip) : '';
      if (url !== this.url) {
        this.url = url; this.stuck = !url; this.last = false;
        if (url) this.video.src = url; else this.video.removeAttribute('src');
      }
      this.from = performance.now();
      this.seek();
    }
    this.paint = painter(W, H, blur);
    this.counter = new Counter(settings, this.total, W, H);
  }

  seek() { if (this.url) { this.video.currentTime = this.cut.start; if (this.on) this.video.play().catch(error => { if (error.name === 'NotAllowedError') this.stuck = true; }); } }

  run(on) {
    if (on === this.on) return;
    this.on = on;
    if (!on) { this.video.pause(); return cancelAnimationFrame(this.timer); }
    this.from = performance.now();
    if (this.cut) this.seek();
    const step = () => { this.timer = requestAnimationFrame(step); if (this.counter) this.draw(); };
    step();
  }

  draw() {
    const { video, cut, c } = this, { width: W, height: H } = c.canvas;
    let t = video.currentTime - cut.start;
    // Low power mode can refuse to play. Then the counter still moves over a still picture.
    if (this.stuck) t = (performance.now() - this.from) / 1000 % cut.length;
    else if (t >= cut.length || video.ended) { if (!video.seeking) this.seek(); t = cut.length; }
    if (this.url && video.readyState >= 2 && video.videoWidth) {
      Object.assign(this.source, { displayWidth: video.videoWidth, displayHeight: video.videoHeight });
      this.paint(c, this.source);
      this.last = true;
    } else if (this.stuck || !this.last) {
      const g = c.createLinearGradient(0, 0, W / 2, H);
      g.addColorStop(0, '#2b4538'); g.addColorStop(1, '#0f1c16');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    } else return;                                 // between loops: keep the last frame
    this.counter.draw(c, moment(cut, Math.max(0, t), this.total));
  }
}
