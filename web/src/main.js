// The page. reel.js holds the reel, store.js keeps it, and worker.js does the heavy work.
import { ACCENTS, FULL_FRAME, STYLES, loadFonts, tile } from './counter.js';
import { heavy, quick } from './engine.js';
import { Preview } from './preview.js';
import * as R from './reel.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const main = $('main'), list = $('list');
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const ic = (name, more = '') => `<svg class="i ${more}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const wideNow = matchMedia('(min-width:1000px)');
// Redraws a button only when it really changes, so focus and hover stay put.
function face(el, icon, text, after) {
  const key = icon + '|' + text + '|' + !!after;
  if (el.dataset.face === key) return;
  el.dataset.face = key;
  el.textContent = text;
  if (icon) el.insertAdjacentHTML(after ? 'beforeend' : 'afterbegin', ic(icon));
}

let toastTimer;
function toast(text, undo) {
  $('say').textContent = text;
  $('undo').hidden = !undo;
  $('toast').hidden = false;
  $('undo').onclick = () => { $('toast').hidden = true; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, undo ? 9000 : 12000);
}
$('shut').onclick = () => { $('toast').hidden = true; };

// ---- the reel and its files ------------------------------------------------

let reel = R.blank(), job = null, blocked = null, saving, gone = false;
const files = new Map(), urls = new Map();         // 'video:id', 'thumb:id' and 'reel:shape'
const S = key => reel.settings[key];

function hold(key, file) {
  if (urls.has(key)) { URL.revokeObjectURL(urls.get(key)); urls.delete(key); }
  file ? files.set(key, file) : files.delete(key);
}
function urlOf(key) {
  if (!urls.has(key) && files.has(key)) urls.set(key, URL.createObjectURL(files.get(key)));
  return urls.get(key) ?? '';
}
const keep = async (key, file) => { if (!gone) await store.put(key, file); };

function save() {
  clearTimeout(saving);
  saving = setTimeout(() => keep('state', { ...reel, removed: [] }).catch(() => {}), 150);
}
/** Changes the reel, shows it and saves it. */
function act(name, fields = {}) {
  try { R.actions[name](reel, fields); } catch (error) { toast(error.message); return false; }
  save();
  draw();
  return true;
}
/** Forgets stored videos that nothing refers to any more. */
async function tidy() {
  const used = new Set(['state', ...Object.keys(reel.exports).map(s => 'reel:' + s), ...[...reel.clips, ...reel.pending].map(c => 'video:' + c.id)]);
  const old = (await store.keys()).filter(key => !used.has(key));
  if (old.length) await store.drop(old);
}

// The screen going dark pauses the page, so keep it on while working.
let lamp = null;
async function awake() {
  const need = !document.hidden && (job || counting);
  if (need && !lamp) lamp = await navigator.wakeLock?.request('screen').catch(() => null);
  else if (!need) { lamp?.release(); lamp = null; }
}
document.addEventListener('visibilitychange', () => { lamp = null; awake(); });
addEventListener('beforeunload', e => { if (job) e.preventDefault(); });

// ---- dates -----------------------------------------------------------------

const isToday = t => t && new Date(t * 1000).toDateString() === new Date().toDateString();
const day = (t, long) => {
  const d = new Date(t * 1000);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(long || d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};
const clock = t => new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const toField = t => { const d = new Date(t * 1000); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };
const fromField = v => v ? new Date(v).getTime() / 1000 : null;
function guess(c) {
  // Many phones and chat apps put the date in the file name.
  const m = c.name.match(/(20\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)(?:[-_ .T]*([0-2]\d)[-_.:]?([0-5]\d)[-_.:]?([0-5]\d))?/);
  const t = m && new Date(+m[1], m[2] - 1, +m[3], +(m[4] ?? 12), +(m[5] ?? 0), +(m[6] ?? 0)).getTime() / 1000;
  return t && t < Date.now() / 1000 + 86400 ? t : c.guess;
}

// ---- adding videos ---------------------------------------------------------

let arriving = [], reading = false;
function drawArriving() {
  $('uploads').replaceChildren(...arriving.map((file, i) =>
    make('div', { className: 'set up' }, make('b', { textContent: file.name }), make('small', { textContent: i ? 'Waiting' : 'Reading the video…' }))));
}
/** The same video gets the same id, without reading all of it. */
async function fingerprint(file) {
  const end = 1 << 20, parts = [file.slice(0, end), file.slice(Math.max(end, file.size - end)), String(file.size)];
  const sum = await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer());
  return [...new Uint8Array(sum)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
async function takeIn(file) {
  const id = await fingerprint(file);
  if (R.has(reel, id)) throw new Error('Already in this reel.');
  const facts = await quick.run('facts', { file });
  const thumb = await quick.run('thumb', { file }).catch(() => null);
  hold('video:' + id, file);
  if (thumb) hold('thumb:' + id, thumb);
  act('add', { clip: { id, name: file.name || 'Video', marks: [], count: 0, confirmed: false, counted: false, warning: '', guess: file.lastModified / 1000 || null, thumb, ...facts } });
  // Copy it into the browser's storage meanwhile, and use that copy: a picked file can stop being readable.
  keep('video:' + id, file).then(() => store.get('video:' + id)).then(copy => { if (copy && files.get('video:' + id) === file) files.set('video:' + id, copy); })
    .catch(() => toast('There isn’t enough free space to keep this reel after you close the page. Finish it in one go.'));
}
async function addFiles(picked) {
  arriving.push(...picked);
  drawArriving();
  show('sets');
  draw();
  if (reading) return;
  reading = true;
  navigator.storage?.persist?.().catch(() => {});
  const failed = [];
  while (arriving.length) {
    try { await takeIn(arriving[0]); } catch (error) { failed.push(arriving[0].name + ': ' + error.message); }
    arriving.shift();
    drawArriving();
  }
  reading = false;
  draw();
  if (failed.length) toast(failed.join('\n'));
  settle();
}

/** Clips filmed today go straight in. Everything else is asked about once, together, before counting. */
function settle() {
  if (reading || $('dates').open) return;
  const fine = reel.pending.filter(c => isToday(c.time)), odd = reel.pending.filter(c => !isToday(c.time));
  if (!odd.length) { if (fine.length) act('decide', { keep: Object.fromEntries(fine.map(c => [c.id, null])) }); return count(); }
  const choice = new Map(odd.map(c => [c.id, true])), fields = new Map(), missing = odd.every(c => !c.time), one = odd.length === 1;
  $('dates-h').textContent = missing ? 'When were these filmed?' : one ? 'This clip is from another day' : 'These clips are from another day';
  $('dates-p').textContent = missing ? 'The videos don’t say. Your answer decides their place in the reel.' : `Today is ${day(Date.now() / 1000)}. Do you want ${one ? 'it' : 'them'} in this reel?`;
  const label = () => {
    const n = [...choice.values()].filter(Boolean).length;
    face($('keep'), n ? 'check' : 'x', n === odd.length ? (one ? 'Keep it' : 'Keep all ' + n) : n ? `Keep ${n}, leave out ${odd.length - n}` : `Leave ${one ? 'it' : 'all'} out`);
    $('none').hidden = !n;
  };
  $('asks').replaceChildren(...odd.map((c, i) => {
    const about = make('small', { className: 'other', textContent: c.time ? `Filmed ${day(c.time, true)}, ${clock(c.time)}` : 'No filming time in the file' });
    const li = make('li', {}, make('div', { className: 'who' }, make('img', { src: urlOf('thumb:' + c.id), alt: '' }), make('div', {}, make('b', { textContent: c.name }), about)));
    if (!c.time) {
      const input = make('input', { type: 'datetime-local', step: 1, required: true, value: guess(c) ? toField(guess(c)) : '' });
      fields.set(c.id, input);
      li.append(make('label', { className: 'field' }, make('span', { textContent: 'Filming time' }), input));
    }
    const pick = segment('keep' + i, [[true, 'Keep', 'check'], [false, 'Leave out', 'x']], on => { choice.set(c.id, on); if (fields.has(c.id)) fields.get(c.id).required = on; label(); });
    pick.set(true);
    li.append(pick.el);
    return li;
  }));
  label();
  const done = none => {
    const kept = Object.fromEntries(fine.map(c => [c.id, null])), dropped = [];
    for (const c of odd) if (!none && choice.get(c.id)) kept[c.id] = fields.has(c.id) ? fromField(fields.get(c.id).value) : null; else dropped.push(c.id);
    if (!act('decide', { keep: kept, drop: dropped })) return;
    for (const id of dropped) { hold('video:' + id); hold('thumb:' + id); store.drop(['video:' + id]).catch(() => {}); }
    $('dates').close();
    settle();
  };
  $('dates').querySelector('form').onsubmit = e => { e.preventDefault(); done(false); };
  $('none').onclick = () => done(true);
  $('dates').showModal();
}
$('dates').oncancel = e => e.preventDefault();

// ---- counting --------------------------------------------------------------

let counting = false;
const progress = new Map();
async function countOne(c) {
  const file = files.get('video:' + c.id);
  progress.set(c.id, 'Getting ready…');
  cards.get(c.id)?.tick();
  try {
    const found = await heavy.run('count', { file, duration: c.duration }, (part, again) => {
      progress.set(c.id, (again ? 'Fast reps, looking closer… ' : 'Counting… ') + Math.floor(part * 100) + '%');
      cards.get(c.id)?.tick();
    });
    delete sessionStorage.reloaded;
    act('counted', { id: c.id, ...found });
  } catch (error) {
    if (error.crash === 'graphics') {
      const tried = sessionStorage.reloaded;
      sessionStorage.reloaded = 1;
      blocked = { title: tried ? 'Restart your browser' : 'One reload needed', label: 'Reload', press: () => location.reload(),
        text: `This browser switched its graphics off after a crash. ${tried ? 'Close it completely and open it again' : 'Reload'} to carry on counting. Your sets are kept.` };
      main.dataset.view = 'sets';
      return draw();
    }
    act('counted', { id: c.id, marks: [], warning: 'Counting failed. Enter the number yourself.', stats: { error: error.message } });
  }
  progress.delete(c.id);
}
async function count() {
  if (counting) return;
  counting = true;
  awake();
  for (let c; !blocked && (c = reel.clips.find(c => !c.counted));) { draw(); await countOne(c); }
  counting = false;
  awake();
  draw();
}

// ---- the list of sets ------------------------------------------------------

const cards = new Map();
let opened = null;
function toggle(id) {
  opened = opened === id ? null : id;
  for (const [key, card] of cards) {
    const on = key === opened, box = card.q('.more');
    if (box.hidden === on) { box.fresh = null; box.replaceChildren(...(on ? details(key, box) : [])); box.hidden = !on; }
  }
  draw();
  if (opened) requestAnimationFrame(() => cards.get(id)?.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}
function buildCard(id) {
  const el = make('li', { className: 'set' });
  el.innerHTML = `<div class="row"><img alt=""><button class="t"><span></span><small></small></button><button class="n num"></button><button class="tick sq"></button><button class="grip" title="Drag to reorder">${ic('dots-six-vertical')}</button></div><div class="more" hidden></div>`;
  const q = s => el.querySelector(s), get = () => R.find(reel, id);
  if (urlOf('thumb:' + id)) q('img').src = urlOf('thumb:' + id);
  q('.t').onclick = q('.n').onclick = () => toggle(id);
  q('.tick').onclick = () => { const c = get(); c.confirmed ? act('count', { id, count: c.count }) : act('confirm', { ids: [id] }); };
  q('.grip').onpointerdown = e => drag(e, el);
  q('.grip').onkeydown = e => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const ids = reel.clips.map(c => c.id), i = ids.indexOf(id), j = i + by;
    if (j < 0 || j >= ids.length) return;
    ids.splice(i, 1); ids.splice(j, 0, id);
    reorder(ids, j);
    q('.grip').focus();
  };
  let seen;
  return {
    el, q, tick() { const line = q('.t small span'); if (line && !get()?.counted) line.textContent = progress.get(id) ?? 'Waiting to be counted'; },
    update(c, i) {
      const sure = c.confirmed, name = 'Set ' + (i + 1), check = c.warning && !sure, open = opened === id;
      const key = [c.count, sure, i, c.time, c.counted, open, check].join();
      if (key !== seen) {
        seen = key;
        q('.t > span').textContent = name;
        q('.t small').innerHTML = check && c.counted ? ic('warning-circle-fill', 'amb') : '';
        q('.t small').append(make('span', { className: isToday(c.time) ? '' : 'other', textContent: c.time ? (isToday(c.time) ? 'Today' : day(c.time)) + ', ' + clock(c.time) : 'No filming time' }));
        q('.t').setAttribute('aria-label', name + (check ? ', worth checking' : '') + '. Watch the reps.');
        for (const b of [q('.t'), q('.n')]) { b.setAttribute('aria-expanded', open); b.disabled = !c.counted; }
        if (c.counted) q('.n').textContent = c.count; else q('.n').innerHTML = ic('circle-notch', 'spin');
        q('.n').setAttribute('aria-label', c.count + ' push-ups. Change the number.');
        const tick = q('.tick');
        tick.hidden = !c.counted;
        tick.innerHTML = ic(sure ? 'check-circle-fill' : 'check-circle', sure ? 'okd' : '');
        tick.title = sure ? 'Confirmed' : 'Confirm';
        tick.setAttribute('aria-label', 'Confirm ' + name);
        tick.setAttribute('aria-pressed', sure);
        q('.grip').setAttribute('aria-label', 'Move ' + name + '. Use the up and down arrow keys.');
        q('.more').fresh?.(c);
      }
      this.tick();
    },
  };
}
function details(id, box) {
  const c = R.find(reel, id), { marks } = c, out = [], now = () => R.find(reel, id);
  const setCount = n => act('count', { id, count: Math.max(0, Math.min(10000, n)) });
  const icon = (name, label, onclick) => { const b = make('button', { className: 'sq', title: label, onclick }); b.setAttribute('aria-label', label); b.innerHTML = ic(name); return b; };
  const video = make('video', { src: urlOf('video:' + id), controls: true, playsInline: true, muted: true, preload: 'metadata', poster: urlOf('thumb:' + id) });
  const input = make('input', { type: 'number', inputMode: 'numeric', min: 0, max: 10000, step: 1, value: c.count });
  input.setAttribute('aria-label', 'Push-ups in this set');
  input.onfocus = () => input.select();
  input.oninput = () => { if (input.value !== '' && input.validity.valid) setCount(+input.value); };
  input.onblur = () => { input.value = now()?.count; };
  input.onkeydown = e => { if (e.key === 'Enter') input.blur(); };
  const less = icon('minus', 'One fewer', () => setCount(now().count - 1)), more = icon('plus', 'One more', () => setCount(now().count + 1));
  const line = make('div', { className: 'line' }, make('div', { className: 'step' }, less, input, more));
  out.push(video);
  if (marks.length) {
    const strip = make('div', { className: 'strip', title: 'Tap a line to replay that rep' }), head = make('b');
    const ticks = marks.map(t => { const i = make('i'); i.style.left = 100 * t / c.duration + '%'; return i; });
    strip.append(...ticks, head);
    const label = make('small', { textContent: 'Replay reps', ariaLive: 'polite' });
    let at = -1;
    const jump = k => {
      at = Math.max(0, Math.min(marks.length - 1, k));
      const gap = at ? marks[at] - marks[at - 1] : (marks[1] ?? marks[0] + 1) - marks[0];
      video.currentTime = Math.max(0, marks[at] - Math.min(1.5, gap));
      video.playbackRate = gap < .55 ? .25 : .65;
      video.play().catch(() => {});
      ticks.forEach((t, i) => t.classList.toggle('on', i === at));
      label.textContent = `Rep ${at + 1} of ${marks.length}`;
    };
    strip.onclick = e => {
      const r = strip.getBoundingClientRect(), t = (e.clientX - r.left) / r.width * c.duration;
      jump(marks.reduce((b, m, i) => Math.abs(m - t) < Math.abs(marks[b] - t) ? i : b, 0));
    };
    video.ontimeupdate = () => { head.style.left = 100 * video.currentTime / c.duration + '%'; };
    out.push(strip);
    line.append(icon('caret-left', 'Previous rep', () => jump(at < 0 ? 0 : at - 1)), label, icon('caret-right', 'Next rep', () => jump(at + 1)));
  }
  out.push(line);
  if (c.warning) out.push(make('p', { className: 'note', textContent: c.warning }));
  const differs = make('p', { className: 'small', textContent: `Your number differs from the ${marks.length} detected, so the counter’s timing is estimated for this set.` });
  const field = make('input', { type: 'datetime-local', step: 1, value: c.time ? toField(c.time) : '' }), keepTime = make('button', { textContent: 'Save' });
  field.setAttribute('aria-label', 'Filming time');
  const when = make('div', { className: 'when', hidden: true }, field, keepTime);
  keepTime.onclick = () => { if (field.value) act('time', { id, time: fromField(field.value) }); when.hidden = true; };
  const again = icon('arrow-counter-clockwise', 'Count again', async () => {
    again.disabled = true;
    again.innerHTML = ic('circle-notch', 'spin');
    await countOne(now());
    if (opened === id) box.replaceChildren(...details(id, box));
  });
  const ok = make('button', { className: 'go' });
  ok.onclick = () => { if (!now().confirmed) act('confirm', { ids: [id] }); toggle(id); };
  out.push(differs, when, make('div', { className: 'line' }, again,
    icon('clock', 'Change filming time', () => { when.hidden = !when.hidden; if (!when.hidden) field.focus(); }),
    icon('trash', 'Remove set', () => { opened = null; act('remove', { id }); toast('Set removed.', () => act('restore', { id })); }), ok));
  box.fresh = c => {
    if (document.activeElement !== input) input.value = c.count;
    less.disabled = !c.count;
    differs.hidden = c.count === marks.length;
    face(ok, 'check', c.confirmed ? 'Done' : 'Confirm ' + c.count);
  };
  box.fresh(c);
  return out;
}
function reorder(ids, to) {
  act('order', { ids });
  $('live').textContent = `Moved to position ${to + 1} of ${ids.length}`;
}
/** Drag by the handle, with touch or mouse. Cards only shift visually until the drop. */
function drag(e, el) {
  if (e.button || reel.clips.length < 2 || job) return;
  e.preventDefault();
  const handle = e.currentTarget, id = e.pointerId;
  if (opened) toggle(opened);
  const box = $('box'), own = getComputedStyle(box).overflowY === 'auto', view = own ? box : document.scrollingElement;
  handle.setPointerCapture(id);
  const els = [...list.children], from = els.indexOf(el);
  const boxes = els.map(x => { const r = x.getBoundingClientRect(); return { top: r.top + view.scrollTop, h: r.height }; });
  const gap = 7, grab = e.clientY + view.scrollTop - boxes[from].top, mid = boxes[from].h / 2;
  let y = e.clientY, to = from, frame;
  el.classList.add('held');
  list.classList.add('moving');
  const step = () => {
    const area = box.getBoundingClientRect(), high = own ? area.top : 0, low = own ? area.bottom : innerHeight - 110, edge = 50;
    if (y < high + edge) view.scrollTop -= Math.ceil((high + edge - y) / 6);
    else if (y > low - edge) view.scrollTop += Math.ceil((y - low + edge) / 6);
    const top = y + view.scrollTop - grab, centre = top + mid;
    el.style.transform = `translateY(${top - boxes[from].top}px)`;
    to = boxes.filter((b, i) => i !== from && centre > b.top + b.h / 2).length;
    els.forEach((x, i) => {
      if (i === from) return;
      const by = i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
      x.style.transform = by ? `translateY(${by * (boxes[from].h + gap)}px)` : '';
    });
    frame = requestAnimationFrame(step);
  };
  const end = drop => {
    cancelAnimationFrame(frame);
    handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
    list.classList.remove('moving');
    el.classList.remove('held');
    for (const x of els) x.style.transform = '';
    if (!drop || to === from) return;
    const ids = reel.clips.map(c => c.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    reorder(ids, to);
  };
  handle.onpointermove = e => { if (e.pointerId === id) y = e.clientY; };
  handle.onpointerup = () => end(true);
  handle.onpointercancel = () => end(false);
  step();
}

// ---- choices about the reel ------------------------------------------------

const set = (key, value) => { if (S(key) !== value) act('set', { [key]: value }); };
function choice(kind, name, value, text, icon, change, shrink) {
  const input = make('input', { type: kind, name, value }), span = make('span');
  if (icon) span.innerHTML = ic(icon);
  if (shrink) span.firstChild.style.transform = `scale(${shrink})`;
  span.append(text);
  input.onchange = () => change(input.checked);
  return make('label', {}, input, span);
}
function segment(name, pairs, change) {
  const el = make('div', { className: 'opts pick' });
  el.append(...pairs.map(([v, text, icon, shrink]) => choice('radio', name, v, text, icon, () => change(v), shrink)));
  return { el, set(v) { for (const i of el.querySelectorAll('input')) i.checked = i.value === String(v); } };
}
const LOOK = { style: ['Design', 'magic-wand'], accent: ['Colour', 'palette'], size: ['Size', 'resize'], position: ['Place', 'align-bottom'], title: ['Title', 'text-t'], blur: ['Edges', 'drop-half'] };
const VIEWS = { sets: ['Sets', 'stack'], look: ['Look', 'magic-wand'], reel: ['Reel', 'film-slate'] };
let tool = 'style';
function toolbar(el, items, press) {
  el.append(...Object.entries(items).map(([key, [text]]) => { const b = make('button', { className: 'tool', onclick: () => press(key) }, text); b.dataset.go = key; return b; }));
  return on => {
    for (const b of el.children) {
      const [text, icon] = items[b.dataset.go], chosen = b.dataset.go === on;
      b.classList.toggle('on', chosen);
      b.setAttribute(el.id === 'views' ? 'aria-current' : 'aria-pressed', chosen);
      face(b, chosen ? icon + '-fill' : icon, text);
    }
  };
}
const add = (key, pairs) => { const s = segment(key, pairs, v => set(key, v)); $(key).append(s.el); return [key, s]; };
const segments = Object.fromEntries([
  add('orientation', [['vertical', 'Vertical', 'device-mobile'], ['landscape', 'Landscape', 'monitor']]),
  add('size', [['small', 'Small', 'resize', .65], ['medium', 'Medium', 'resize', .9], ['large', 'Large', 'resize', 1.15]]),
  add('position', [['top', 'Top', 'align-top'], ['middle', 'Middle', 'align-center-vertical'], ['bottom', 'Bottom', 'align-bottom']]),
  add('blur', [[true, 'Blurred', 'drop-half-fill'], [false, 'Black', 'selection-background']]),
  add('seconds', R.SECONDS.map(n => [n, n + ' s'])),
  add('mode', [['highlights', 'Highlights', 'star'], ['timelapse', 'Timelapse', 'fast-forward']]),
]);
for (const [key, text, icon] of [['rep_sounds', 'Rep ticks', 'metronome'], ['original_audio', 'Original audio', 'waveform']]) {
  const label = choice('checkbox', key, 1, text, icon, on => set(key, on));
  label.firstChild.id = key;
  $('sound').append(label);
}
const markTools = toolbar($('looktools'), LOOK, key => { tool = key; draw(); }), markViews = toolbar($('views'), VIEWS, show);
$('designs').append(...Object.entries(STYLES).map(([id, name]) =>
  make('label', {}, make('input', { type: 'radio', name: 'style', value: id, onchange: () => set('style', id) }), make('canvas', { width: 336, height: 252 }), name)));
$('accents').append(...Object.entries(ACCENTS).map(([name, value]) => {
  const input = make('input', { type: 'radio', name: 'accent', value, onchange: () => set('accent', value) }), dot = make('span', { title: name });
  input.setAttribute('aria-label', name);
  dot.style.setProperty('--c', value);
  return make('label', {}, input, dot);
}));
$('title').oninput = () => set('title', $('title').value);
let painted;
async function drawTiles() {
  const accent = S('accent');
  if (painted === accent) return;
  painted = accent;
  await loadFonts();
  for (const label of $('designs').children) tile(label.children[1].getContext('2d'), label.firstChild.value, accent);
}
const preview = new Preview($('live-view'));

// ---- drawing everything from the current state -----------------------------

let outsKey = '', watchKey = '', viewing = null;    // viewing: the finished reel on the stage, or null
const stale = x => x.signature !== R.signature(reel);
function draw() {
  const clips = reel.clips, n = clips.length, total = clips.reduce((t, c) => t + c.count, 0), wide = wideNow.matches, view = main.dataset.view;
  if (blocked) {
    main.classList.add('empty');
    $('total').textContent = blocked.title;
    $('sum').textContent = blocked.text;
    $('add').hidden = !blocked.label;
    face($('add'), '', blocked.label ?? '');
    for (const id of ['next', 'new', 'sort', 'views', 'info']) $(id).hidden = true;
    return preview.run(false);
  }
  const open = clips.filter(c => c.counted && !c.confirmed), busy = clips.some(c => !c.counted) || reel.pending.length || arriving.length;
  const ready = n && !busy && !open.length && total, making = !!job, made = Object.entries(reel.exports), empty = !n && !arriving.length && !reel.pending.length;
  if (viewing && !reel.exports[viewing]) viewing = null;
  main.classList.toggle('empty', empty && (wide || view === 'sets'));
  if (empty) $('total').innerHTML = 'Turn <span style="white-space:nowrap">push-ups</span> into a reel'; else $('total').textContent = total;
  $('sum').textContent = empty ? 'Add one video per set, in any order. Rep365 counts the reps and puts the sets in the order you filmed them. Your videos never leave this device.'
    : (total === 1 ? 'push-up in ' : 'push-ups in ') + plural(n, 'set') + (open.length ? `, ${open.length} to check` : ready ? ', all confirmed' : '');
  face($('add'), 'plus', empty ? 'Add videos' : 'Add');
  $('new').hidden = empty && !made.length;
  $('sort').hidden = !reel.dragged;
  clips.forEach((c, i) => {
    if (!cards.has(c.id)) cards.set(c.id, buildCard(c.id));
    const card = cards.get(c.id);
    if (list.children[i] !== card.el) list.insertBefore(card.el, list.children[i] ?? null);
    card.update(c, i);
  });
  for (const [id, card] of cards) if (!R.find(reel, id)) { card.el.remove(); cards.delete(id); if (opened === id) opened = null; }

  // Tools sit by the thumb on a phone and above their options on a laptop.
  if (wide === ($('lookctl').firstElementChild !== $('looktools'))) $('lookctl')[wide ? 'prepend' : 'append']($('looktools'));
  for (const key in segments) segments[key].set(S(key));
  for (const i of document.querySelectorAll('[name=style],[name=accent]')) i.checked = i.value === S(i.name);
  const full = FULL_FRAME.includes(S('style'));
  $('position').hidden = full;
  $('posnote').hidden = !full;
  $('posnote').textContent = STYLES[S('style')] + ' fills the whole frame, so there is no place to choose.';
  if (document.activeElement !== $('title')) $('title').value = S('title');
  for (const key of ['rep_sounds', 'original_audio']) $(key).checked = S(key);
  for (const el of document.querySelectorAll('[data-tray]')) el.hidden = el.dataset.tray !== tool;
  const length = R.length(reel), deaf = S('original_audio') && clips.some(c => c.audio && !c.heard);
  $('length').textContent = (S('mode') === 'highlights' ? 'The last reps of each set.' : 'Every second of every set, sped up to fit.')
    + (length ? ` Runs about ${Math.round(length)} s` + (length + 1 < S('seconds') ? ', because your clips are short.' : '.') : '')
    + (deaf ? ' This browser can’t read the sound of some clips, so those stay silent.' : '');

  const showing = (wide || view === 'reel') && viewing && !making ? reel.exports[viewing] : null;
  $('making').hidden = !making;
  drawProgress();
  const src = showing ? urlOf('reel:' + viewing) : '';
  if (src !== watchKey) { watchKey = src; $('watch').pause(); if (src) $('watch').src = src + '#t=0.1'; else $('watch').removeAttribute('src'); }
  $('watch').hidden = $('after').hidden = !showing;
  $('lookctl').hidden = $('reelctl').hidden = !!showing;
  drawOuts(made, making, showing);
  for (const el of [$('box'), $('score'), document.querySelector('.ctl'), document.querySelector('header')]) el.inert = making;

  const next = $('next'), again = made.some(([, x]) => !stale(x)) ? 'Make another version' : 'Make reel';
  face($('makewide'), ready && !making ? 'export' : '', making ? 'Making your reel…' : ready ? again : open.length ? 'Confirm every set first' : busy ? 'Counting reps…' : n ? 'Enter your push-ups first' : 'Add videos first');
  $('makewide').disabled = making || !ready;
  next.hidden = (empty && (wide || view === 'sets')) || (wide && !open.length) || (!wide && view === 'reel' && !!showing);
  const go = (icon, text, press, after) => { face(next, icon, text, after); next.onclick = press; next.disabled = !press; };
  if (making && !wide) go('', 'Making your reel…');
  else if (wide || view === 'sets') {
    if (open.length) go('check', open.length === 1 ? 'Confirm the last set' : 'Confirm all ' + plural(open.length, 'set'), () => { if (opened) toggle(opened); act('confirm', { ids: open.map(c => c.id) }); });
    else if (busy) go('', 'Counting reps…');
    else go('arrow-right', 'Choose the look', () => show('look'), true);
  } else if (view === 'look') go('arrow-right', 'Length and sound', () => show('reel'), true);
  else if (ready) go('export', again, () => start(S('orientation')));
  else if (busy && !open.length) go('', 'Counting reps…');
  else go('stack', open.length ? `Confirm ${plural(open.length, 'set')} first` : n ? 'Enter your push-ups first' : 'Add videos first', () => show('sets'));
  markViews(view);
  markTools(tool);

  const visible = (wide || view !== 'sets') && !showing && !making;
  $('screen').classList.toggle('wide', S('orientation') === 'landscape');
  if (visible || (n && !busy && !making)) {          // also ahead of time, so it is ready when opened
    drawTiles();
    preview.show({ clips, settings: reel.settings, urlOf: c => urlOf('video:' + c.id) });
  }
  preview.run(visible);
}
function drawProgress() {
  const part = Math.floor(100 * (job?.progress ?? 0)) + '%';
  $('pct').textContent = part;
  $('pctbar').style.width = part;
}
const facts = x => `${x.w} × ${x.h}, ${Math.round(x.duration)} s, ${(x.size / 1e6).toFixed(0)} MB`;
function drawOuts(made, making, showing) {
  const key = JSON.stringify([made.map(([shape, x]) => [shape, x.at, stale(x)]), making, viewing, !!showing]);
  if (key === outsKey) return;
  outsKey = key;
  const download = (shape, cls, text) => {
    const a = make('a', { className: cls, href: urlOf('reel:' + shape), download: reel.exports[shape].name, title: 'Download' });
    a.innerHTML = ic('download-simple');
    a.append(text);
    if (!text) a.setAttribute('aria-label', `Download the ${shape} reel`);
    return a;
  };
  $('outs').replaceChildren(...made.map(([shape, x]) => {
    const watch = make('button', { className: 'sq', title: 'Watch', onclick: () => { viewing = shape; draw(); } });
    watch.innerHTML = ic('play-fill');
    watch.setAttribute('aria-label', `Watch the ${shape} reel`);
    return make('div', { className: 'made' }, make('span', { textContent: (shape === 'vertical' ? 'Vertical' : 'Landscape') + ' reel' }, make('small', { textContent: stale(x) ? 'Before your latest changes' : facts(x) })), watch, download(shape, 'btn sq', ''));
  }));
  if (!showing) return $('after').replaceChildren();
  const shape = viewing, other = shape === 'vertical' ? 'landscape' : 'vertical', two = make('div', { className: 'two' }), get = make('div', { className: 'get' });
  const change = make('button', { onclick: () => { viewing = null; draw(); } });
  face(change, 'sliders-horizontal', 'Change settings');
  two.append(change);
  if (!reel.exports[other]) { const b = make('button', { onclick: () => start(other) }); face(b, other === 'vertical' ? 'device-mobile' : 'monitor', `Make ${other} too`); two.append(b); }
  const file = new File([files.get('reel:' + shape)], showing.name, { type: 'video/mp4' });
  if (navigator.canShare?.({ files: [file] })) {
    const share = make('button', { className: 'go', onclick: () => navigator.share({ files: [file] }).catch(error => { if (error.name !== 'AbortError') toast('Sharing did not work. Use the download button instead.'); }) });
    face(share, 'share-network', 'Save or share');
    get.append(share, download(shape, 'btn sq', ''));
  } else get.append(download(shape, 'btn go', 'Download'));
  const head = make('div', {}, make('h2', { textContent: stale(showing) ? `Earlier ${shape} reel` : 'Your reel is ready' }), make('p', { className: 'small', textContent: facts(showing) }));
  if (showing.silent?.length) head.append(make('p', { className: 'small', textContent: `The original sound of set ${showing.silent.join(', ')} could not be read, so it is silent there.` }));
  $('after').replaceChildren(head, get, two);
}
function show(view) {
  if (main.dataset.view === view) return;
  main.dataset.view = view;
  if (view !== 'reel') viewing = null;
  scrollTo(0, 0);
  draw();
}

// ---- making it -------------------------------------------------------------

async function start(orientation) {
  if (job) return;
  act('set', { orientation });
  const mark = R.signature(reel), shape = orientation;
  job = { progress: 0 };
  viewing = null;
  show('reel');
  draw();
  awake();
  try {
    const clips = reel.clips.filter(c => c.count).map(({ thumb, stats, ...c }) => ({ ...c, file: files.get('video:' + c.id) }));
    const { video, ...result } = await heavy.run('make', { clips, settings: reel.settings }, part => { job.progress = part; drawProgress(); });
    const file = new Blob([video], { type: 'video/mp4' }), at = Date.now(), date = new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    hold('reel:' + shape, file);
    act('made', { shape, ...result, at, duration: result.length, size: file.size, name: `Rep365-${date}-${shape}.mp4`, signature: mark });
    viewing = shape;
    $('live').textContent = 'Your reel is ready.';
    keep('reel:' + shape, file).catch(() => toast('There isn’t enough free space to keep the reel here. Save it before you close the page.'));
  } catch (error) {
    if (error.message !== 'stopped') { failure = error.message; toast('The reel could not be made. ' + error.message); }
  }
  job = null;
  awake();
  draw();
}
$('makewide').onclick = () => start(S('orientation'));
$('cancel').onclick = () => heavy.stop();

// ---- everything else on the page -------------------------------------------

let failure = '';
/** What a tester can send back when a count or a reel goes wrong. Nothing is sent by itself. */
function report() {
  const lines = ['Rep365', 'Browser: ' + navigator.userAgent, `Cores: ${navigator.hardwareConcurrency || '?'}, memory: ${navigator.deviceMemory ? navigator.deviceMemory + ' GB or more' : 'not shared'}`];
  reel.clips.forEach((c, i) => {
    const s = c.stats, start = `Set ${i + 1}: ${c.w}×${c.h} ${c.codec}${c.hdr ? ' HDR' : ''}, ${c.fps} fps, ${c.duration.toFixed(1)} s. `;
    lines.push(start + (!s ? 'Not counted yet.' : s.error ? 'Counting failed: ' + s.error : `Found ${c.marks.length}, set to ${c.count}. Counted in ${s.seconds.toFixed(1)} s + ${s.startup.toFixed(1)} s loading `
      + `(${s.delegate}, ${s.poseMs.toFixed(0)} ms a pose, ${s.rate} fps${s.soft ? ', software decoding' : ''}). Motion ${s.visual}, head ${s.head}, elbows ${s.elbows}, shoulders ${s.shoulders}. `
      + `Arms seen ${Math.round(s.seen * 100)}%, head ${Math.round(s.headSeen * 100)}%.`));
  });
  for (const [shape, x] of Object.entries(reel.exports)) lines.push(`Reel: ${shape}, ${S('style')}, ${x.duration.toFixed(1)} s long, made in ${x.seconds.toFixed(1)} s (${x.fps.toFixed(0)} frames a second), ${(x.size / 1e6).toFixed(1)} MB${x.aac ? ', sound ' + x.aac : ''}${x.soft ? ', software decoding' : ''}.`);
  if (failure) lines.push('Reel failed: ' + failure);
  return lines.join('\n');
}
$('info').onclick = () => { $('facts').textContent = report(); $('about').showModal(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(report()); face($('copy'), 'check', 'Copied'); } catch { getSelection().selectAllChildren($('facts')); }
  setTimeout(() => face($('copy'), 'copy', 'Copy the details'), 2000);
};
$('new').onclick = () => {
  const made = Object.keys(reel.exports).length;
  $('fresh-p').textContent = `This deletes Rep365’s own copies of these videos${made ? ' and your finished reel' + (made > 1 ? 's' : '') : ''}. The originals in your gallery stay. ${made ? 'Save your reel first if you haven’t.' : 'You haven’t made a reel from them yet.'}`;
  $('fresh').showModal();
};
$('fresh').querySelector('form').onsubmit = e => {
  e.preventDefault();
  $('fresh').close();
  opened = viewing = null;
  failure = '';
  act('fresh');
  for (const key of [...files.keys()]) hold(key);
  tidy().catch(() => {});
  show('sets');
};
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const el of document.querySelectorAll('[data-ic]')) el.insertAdjacentHTML('afterbegin', ic(el.dataset.ic));
$('add').onclick = () => blocked ? blocked.press() : $('files').click();
$('files').onchange = e => { const picked = [...e.target.files]; e.target.value = ''; if (picked.length) addFiles(picked); };
$('sort').onclick = () => act('sort');
let over = 0;
const hasFiles = e => e.dataTransfer?.types.includes('Files');
const hover = on => document.body.classList.toggle('over', on);
addEventListener('dragenter', e => { if (hasFiles(e)) { over++; hover(true); } });
addEventListener('dragleave', e => { if (hasFiles(e) && --over <= 0) { over = 0; hover(false); } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  over = 0;
  hover(false);
  const picked = [...e.dataTransfer.files];
  if (picked.length && !job && !blocked) addFiles(picked);
});
addEventListener('resize', () => draw());

// ---- starting --------------------------------------------------------------

async function boot() {
  blocked = null;
  $('add').hidden = $('views').hidden = $('info').hidden = false;
  try {
    const stored = new Set(await store.keys()), { reel: saved, lost } = R.revive(await store.get('state'), stored);
    reel = saved;
    for (const c of [...reel.clips, ...reel.pending]) { files.set('video:' + c.id, await store.get('video:' + c.id)); if (c.thumb) files.set('thumb:' + c.id, c.thumb); }
    for (const shape in reel.exports) files.set('reel:' + shape, await store.get('reel:' + shape));
    if (lost) toast(`${plural(lost, 'video')} had not been saved yet when the page closed. Add ${lost === 1 ? 'it' : 'them'} again.`);
    await tidy();
  } catch { toast('This browser won’t let Rep365 save your reel, so finish it before you close the page.'); }
  draw();
  settle();
}
/** Two open tabs would overwrite each other, so only one works at a time. */
function claim(options) {
  let mine = false;
  navigator.locks.request('rep365', options, () => { mine = true; boot(); return new Promise(() => {}); }).catch(() => {
    if (mine) {
      gone = true;
      heavy.stop();
      job = null;
      blocked = { title: 'Open in another tab', text: 'You moved Rep365 to another tab. Reload this one to use it here.', label: 'Reload', press: () => location.reload() };
    } else blocked = { title: 'Open in another tab', text: 'Your reel is open in another tab or window.', label: 'Use it here', press: () => claim({ steal: true }) };
    main.dataset.view = 'sets';
    draw();
  });
}
const missing = [['VideoDecoder', 'read'], ['VideoEncoder', 'write']].filter(([name]) => !(name in self)).map(([, what]) => what);
if (missing.length) {
  blocked = { title: 'This browser can’t do it', text: isSecureContext ? `It can’t ${missing.join(' or ')} video. Update it, or open this page in Chrome or Safari.` : 'Video tools only work on a secure (https) address.' };
  draw();
} else claim({ signal: AbortSignal.timeout(1500) });
