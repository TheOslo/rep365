// Fits a video frame inside the reel. The worker and the live preview both use this.
export const pad = (w, h) => { const c = new OffscreenCanvas(w, h).getContext('2d', { alpha: false }); c.imageSmoothingQuality = 'high'; return c; };

/** `frame` needs displayWidth, displayHeight and draw(context, x, y, w, h). */
export function painter(W, H, blur) {
  // Halving and doubling in steps gives a smooth blur in every browser without reading pixels back.
  const steps = blur ? [32, 16, 8, 5, 8, 16, 32].map(n => pad(Math.max(2, Math.round(W / Math.min(W, H) * n * 4.2)), Math.max(2, Math.round(H / Math.min(W, H) * n * 4.2)))) : [];
  return (c, frame) => {
    const fw = frame.displayWidth, fh = frame.displayHeight, k = Math.min(W / fw, H / fh), w = fw * k, h = fh * k;
    if (w < W - 2 || h < H - 2) {
      if (blur) {
        const [a, ...rest] = steps, aw = a.canvas.width, ah = a.canvas.height, z = Math.max(aw / fw, ah / fh);
        frame.draw(a, (aw - fw * z) / 2, (ah - fh * z) / 2, fw * z, fh * z);
        let from = a;
        for (const s of rest) { s.drawImage(from.canvas, 0, 0, s.canvas.width, s.canvas.height); from = s; }
        c.drawImage(from.canvas, 0, 0, W, H);
      }
      c.fillStyle = blur ? 'rgb(0 0 0/.16)' : '#000';
      c.fillRect(0, 0, W, H);
    }
    frame.draw(c, (W - w) / 2, (H - h) / 2, w, h);
  };
}
