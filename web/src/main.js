// The test page. It owns the screen; worker.js does the work.
const $ = id => document.getElementById(id);
const waiting = new Map();
let worker, next = 0, clips = [], busy = false, reel = null, lock = null;
let soft = false, delegate = new URLSearchParams(location.search).has('cpu') ? 'CPU' : undefined;

function begin() {
  worker?.terminate();
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    if (!job) return;
    if ('part' in data) return job.show?.(data.part, data.again);
    waiting.delete(data.id);
    data.error ? job.fail(Object.assign(new Error(data.error), { crash: data.crash })) : job.done(data.result);
  };
  worker.onerror = event => {
    for (const job of waiting.values()) job.fail(new Error(event.message || 'The video engine could not start in this browser.'));
    waiting.clear();
  };
}
begin();
const run = (job, args, show) => new Promise((done, fail) => {
  waiting.set(++next, { done, fail, show });
  worker.postMessage({ id: next, job, ...args });
});

/** Graphics chips can fail at reading video or at the pose model. Then start afresh without them. */
async function sturdy(job, args, show) {
  for (;;) {
    try { return await run(job, { ...args, soft, delegate }, show); } catch (error) {
      // A decoder crash often surfaces as a pose crash, so rule that out first.
      if (['decoder', 'pose'].includes(error.crash) && !soft) soft = true;
      else if (['pose', 'nobody'].includes(error.crash) && delegate !== 'CPU') { delegate = 'CPU'; soft = true; }
      else throw error;
      begin();
    }
  }
}

// The screen going dark pauses the page, so keep it on while working.
async function awake(on) {
  if (on) lock = await navigator.wakeLock?.request('screen').catch(() => null);
  else { lock?.release(); lock = null; }
}
document.addEventListener('visibilitychange', () => { if (busy && !document.hidden) awake(true); });

const secs = s => s < 10 ? s.toFixed(1) + ' s' : Math.round(s) + ' s';
const total = () => clips.reduce((s, c) => s + (c.count || 0), 0);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function draw() {
  $('sets').replaceChildren(...clips.map(clip => {
    const name = el('b', { textContent: clip.name });
    if (clip.error) return el('li', {}, el('div', {}, name, el('small', { className: 'bad', textContent: clip.error })));
    if (clip.count == null) {
      const bar = el('progress', { max: 1, value: clip.part || 0 });
      bar.setAttribute('aria-label', 'Counting ' + clip.name);
      clip.bar = bar;
      return el('li', {}, el('div', {}, name, el('small', { textContent: clip.again ? 'Fast reps found, looking closer' : clip.part ? 'Counting' : 'Waiting' }), bar));
    }
    const step = by => el('button', {
      className: 'step', textContent: by < 0 ? '−' : '+', disabled: busy, ariaLabel: `${by < 0 ? 'One fewer' : 'One more'} for ${clip.name}`,
      onclick() { clip.count = Math.max(0, clip.count + by); draw(); },
    });
    const found = clip.marks.length === clip.count ? `${secs(clip.duration)} video, counted in ${secs(clip.seconds)}` : `Found ${clip.marks.length}, you changed it`;
    return el('li', {}, el('div', {}, name, el('small', { textContent: found })), step(-1), el('span', { className: 'num', textContent: clip.count }), step(1));
  }));
  const ready = clips.length && !busy && total() > 0;
  $('make').disabled = !ready;
  $('pick').classList.toggle('off', busy);
  $('files').disabled = busy;
  $('options').hidden = !clips.some(c => c.count != null);
  $('total').textContent = total();
  $('report').hidden = !clips.some(c => c.count != null || c.error);
  $('facts').textContent = report();
}

function report() {
  const ua = navigator.userAgent, lines = [
    'Rep365 phone test', `Browser: ${ua}`,
    `Cores: ${navigator.hardwareConcurrency || '?'}, memory: ${navigator.deviceMemory ? navigator.deviceMemory + ' GB or more' : 'not shared'}`,
  ];
  clips.forEach((c, i) => lines.push(c.error ? `Set ${i + 1}: failed, ${c.error}` : c.count == null ? `Set ${i + 1}: not counted` :
    `Set ${i + 1}: ${c.w}×${c.h} ${c.codec}${c.hdr ? ' HDR' : ''}, ${c.duration.toFixed(1)} s. Found ${c.marks.length}, set to ${c.count}. ` +
    `Counted in ${c.seconds.toFixed(1)} s + ${c.startup.toFixed(1)} s loading (${c.delegate}, ${c.poseMs.toFixed(0)} ms a pose, ${c.rate} fps${c.soft ? ', software decoding' : ''}). ` +
    `Motion ${c.visual}, head ${c.head}, elbows ${c.elbows}, shoulders ${c.shoulders}. Arms seen ${Math.round(c.seen * 100)}%, head ${Math.round(c.headSeen * 100)}%.`));
  if (reel?.error) lines.push(`Reel: failed, ${reel.error}`);
  else if (reel) lines.push(`Reel: ${reel.shape}, ${reel.length.toFixed(1)} s long, made in ${reel.seconds.toFixed(1)} s (${reel.fps.toFixed(0)} frames a second), ${(reel.size / 1e6).toFixed(1)} MB${reel.aac ? ', sound ' + reel.aac : ''}${reel.soft ? ', software decoding' : ''}.`);
  return lines.join('\n');
}

async function work(task) {
  busy = true;
  awake(true);
  draw();
  try { await task(); } finally { busy = false; awake(false); draw(); }
}

$('files').onchange = () => {
  const added = [...$('files').files].map(file => ({ file, name: file.name }));
  $('files').value = '';
  if (!added.length) return;
  work(async () => {
    clips.push(...added);
    draw();
    for (const clip of added) {
      try { Object.assign(clip, await run('facts', { file: clip.file })); } catch (error) { clip.error = error.message; }
    }
    clips.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    draw();
    for (const clip of clips.filter(c => added.includes(c) && !c.error)) {
      try {
        const result = await sturdy('count', { file: clip.file }, (part, again) => {
          const first = !clip.part || again !== clip.again;
          Object.assign(clip, { part, again });
          if (first) draw(); else clip.bar.value = part;
        });
        Object.assign(clip, result, { count: result.marks.length });
      } catch (error) { clip.error = error.message; }
      draw();
    }
  });
};

$('make').onclick = () => work(async () => {
  const chosen = name => document.querySelector(`[name=${name}]:checked`).value;
  const shape = chosen('shape'), seconds = +chosen('seconds');
  $('making').hidden = false;
  $('done').hidden = true;
  $('making').scrollIntoView({ block: 'nearest' });
  const show = part => { $('bar').value = part; $('percent').textContent = Math.floor(part * 100) + '%'; };
  show(0);
  try {
    const used = clips.filter(c => c.count).map(({ file, duration, marks, count }) => ({ file, duration, marks, count }));
    const { video, ...result } = await sturdy('make', { clips: used, shape, seconds, mode: 'highlights', sound: $('sound').checked }, show);
    const file = new File([video], `Rep365-${shape}.mp4`, { type: 'video/mp4' });
    if (reel?.url) URL.revokeObjectURL(reel.url);
    reel = { ...result, shape, size: file.size, file, url: URL.createObjectURL(file) };
    $('save').href = reel.url;
    $('video').src = reel.url + '#t=0.1';        // shows a picture before play is pressed
    $('save').download = file.name;
    $('share').hidden = !navigator.canShare?.({ files: [file] });
    $('speed').textContent = `${secs(reel.length)} reel made in ${secs(reel.seconds)}, ${(reel.size / 1e6).toFixed(0)} MB`;
    $('done').hidden = false;
    $('problem').textContent = '';
  } catch (error) {
    if (error.message !== 'stopped') { reel = { error: error.message }; $('problem').textContent = error.message; }
  }
  $('making').hidden = true;
  if (!$('done').hidden) $('done').scrollIntoView({ block: 'start' });
});
$('stop').onclick = () => worker.postMessage({ job: 'stop' });
$('share').onclick = () => navigator.share({ files: [reel.file] }).catch(() => {});
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(report()); $('copy').textContent = 'Copied'; } catch { getSelection().selectAllChildren($('facts')); }
  setTimeout(() => { $('copy').textContent = 'Copy results'; }, 2000);
};

const missing = [['VideoDecoder', 'read'], ['VideoEncoder', 'write']].filter(([name]) => !(name in self)).map(([, what]) => what);
if (missing.length) {
  $('problem').textContent = isSecureContext ? `This browser can’t ${missing.join(' or ')} video. Update it, or try Chrome or Safari.` : 'Video tools only work on a secure (https) address.';
  $('files').disabled = true;
  $('pick').classList.add('off');
}
