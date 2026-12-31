"""Rep365 studio: one reel at a time, kept in REP365_HOME/reel.json."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from flask import Flask, abort, request, send_file

import counter
from counter import ACCENTS, FULL_FRAME, SIZES, STYLES, Look
from motion import analyze
from reel import FPS, HDR, SECONDS, SHAPES, Cancelled, ff, plan, preview, render

HERE = Path(__file__).parent
app = Flask(__name__, static_folder=None)
ROOT = Path(os.environ.get('REP365_HOME', Path.home() / 'Rep365Private')).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
MODEL = Path(os.environ.get('LOCALAPPDATA', Path.home())) / 'Rep365' / 'pose.task'
SETTINGS = dict(style='dark-glass', accent='#c2fa61', size='medium', position='bottom', title='',
                orientation='vertical', seconds=30, mode='highlights', blur=True,
                rep_sounds=False, original_audio=False)
lock = threading.RLock()        # guards reel.json
counting = threading.Lock()     # one pose analysis at a time
drawing = threading.Lock()      # one preview at a time
job = {}                        # the current or last export


@app.before_request
def local_only():
    if request.host.split(':')[0] not in ('localhost','127.0.0.1'):
        abort(403)
    if request.method == 'POST' and request.headers.get('X-Rep365') != '1':
        abort(403)


def problem(message, status=400):
    return {'error':message}, status


# ---- the reel on disk ------------------------------------------------------

def load():
    path = ROOT/'reel.json'
    if path.exists():
        data = json.loads(path.read_text('utf8'))
        data['settings'] = {**SETTINGS, **data['settings']}
        return data
    data = dict(revision=0, clips=[], pending=[], removed=[], dragged=False, exports={}, source_day=None,
                settings=dict(SETTINGS))
    adopt(data)
    return save(data)


def save(data):
    data['revision'] += 1
    tmp = ROOT/'reel.tmp'
    tmp.write_text(json.dumps(data, indent=2), encoding='utf8')
    tmp.replace(ROOT/'reel.json')
    return data


def day_files():
    return sorted(ROOT.glob('[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].json'))


def adopt(data):
    """Open the latest day made by the older, date-based version as the first reel."""
    for path in reversed(day_files()):
        old = json.loads(path.read_text('utf8'))
        clips = []
        for c in old['clips']:
            try:
                facts = probe(ROOT/c['id']/'original')
            except (OSError, ValueError, KeyError, subprocess.CalledProcessError):
                continue
            clips.append({**c, **{k: facts[k] for k in ('w','h','fps','audio','hdr')},
                          'time':c['time'] or None, 'counted':True})
        if clips:
            data.update(clips=clips, source_day=path.name)
            data['settings']['mode'] = old.get('mode', 'highlights')
            return


def signature(data):
    """Changes whenever a finished reel would come out different."""
    s = {k: v for k, v in data['settings'].items() if k != 'orientation'}
    return hashlib.sha256(json.dumps([s, [[c['id'],c['count'],c['marks'],c['time']] for c in data['clips']]],
                                     sort_keys=True).encode()).hexdigest()[:16]


def show(data):
    """What the page needs: the reel plus values worked out from it."""
    now = signature(data)
    s = data['settings']
    look = [s[k] for k in ('style','accent','size','position','title','orientation','blur')]
    ready = [[c['id'],c['count'],c['marks'],c['time']] for c in data['clips'] if c.get('counted') and c['count']]
    counted = [c for c in data['clips'] if c['count']]
    length = sum(c['frames'] for c in plan(counted, s['seconds'], s['mode']))/FPS if counted else 0
    return {**{k: data[k] for k in ('revision','clips','pending','dragged','settings')},
            'removed':[c['id'] for c in data['removed']],
            'exports':{k: {**v,'stale':v['signature'] != now} for k, v in data['exports'].items()},
            'preview':hashlib.sha256(json.dumps([look,ready]).encode()).hexdigest()[:20],
            'length':round(length, 1), 'folder':str(ROOT),
            'job':{k: job[k] for k in ('state','progress','error','orientation') if k in job}}


def find(items, key):
    return next((i for i, c in enumerate(items) if c['id'] == key), None)


def place(data, clip):
    """Slot a clip in by filming time. Without a drag the whole list is in time order."""
    clips = data['clips']
    pos = next((i for i, c in enumerate(clips) if (c['time'] or 0) > (clip['time'] or 0)), len(clips))
    clips.insert(pos, clip)
    if not data['dragged']:
        clips.sort(key=lambda c: c['time'] or 0)


def discard(data, keys):
    """Delete the app's own copies, unless an older day record still lists them."""
    used = {c['id'] for name in ('clips','pending','removed') for c in data[name]}
    for path in day_files():
        if path.name != data['source_day']:
            used |= {c['id'] for c in json.loads(path.read_text('utf8'))['clips']}
    for key in set(keys) - used:
        if re.fullmatch('[0-9a-f]{64}', key):
            shutil.rmtree(ROOT/key, ignore_errors=True)


# ---- reading videos --------------------------------------------------------

def moment(text):
    """Seconds since 1970, or None. Phones without a date write 1904 or 1970."""
    try:
        when = datetime.fromisoformat(text)
    except (TypeError, ValueError):
        return None
    when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
    return when.timestamp() if when.year >= 2000 else None


def probe(path):
    info = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_format',
        '-show_streams','-of','json',str(path)]))
    video = next((s for s in info['streams'] if s['codec_type'] == 'video'), None)
    if not video:
        raise ValueError('No video stream')
    tags = {k.lower(): v for k, v in {**video.get('tags',{}), **info['format'].get('tags',{})}.items()}
    turn = next((abs(int(x['rotation'])) for x in video.get('side_data_list',[]) if 'rotation' in x), 0)
    w, h = video['width'], video['height']
    if turn % 180 == 90:
        w, h = h, w
    top, _, bottom = video.get('avg_frame_rate','0/1').partition('/')
    fps = float(top)/float(bottom or 1) if float(bottom or 1) else 0
    return dict(duration=float(info['format'].get('duration') or video.get('duration') or 0),
                time=moment(tags.get('com.apple.quicktime.creationdate')) or moment(tags.get('creation_time')),
                w=w, h=h, fps=round(fps), audio=any(s['codec_type'] == 'audio' for s in info['streams']),
                hdr=video.get('color_transfer') in ('arib-std-b67','smpte2084'))


def shrink(src, out, hdr):
    ff('-i',src,'-map','0:v:0','-an','-vf',
       (HDR+',' if hdr else '')+'scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30',
       '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',out)


@app.post('/reel/clips')
def add_clip():
    """Store one upload. It waits in pending until the owner has settled its date."""
    video = request.files['video']
    with TemporaryDirectory(dir=ROOT) as tmp:
        src = Path(tmp)/'original'
        video.save(src)
        with src.open('rb') as stream:
            key = hashlib.file_digest(stream,'sha256').hexdigest()
        with lock:
            data = load()
            if any(find(data[name], key) is not None for name in ('clips','pending')):
                return problem('Already in this reel.', 409)
        dest = ROOT/key
        try:
            facts = probe(src)
            if not (dest/'preview.mp4').exists():
                shrink(src, Path(tmp)/'preview.mp4', facts['hdr'])
                dest.mkdir(exist_ok=True)
                if not (dest/'original').exists():
                    src.replace(dest/'original')
                (Path(tmp)/'preview.mp4').replace(dest/'preview.mp4')
            # Rep markers follow the review copy, so its length is the one that counts.
            facts['duration'] = probe(dest/'preview.mp4')['duration']
            if facts['duration'] < .1:
                raise ValueError()
        except (ValueError, KeyError, subprocess.CalledProcessError):
            return problem('Unreadable video. Check the original and retry.', 422)
        clip = dict(id=key, name=video.filename or 'Video', marks=[], count=0, confirmed=False, counted=False,
                    warning='', guess=request.form.get('modified',0,type=float)/1000 or None, **facts)
        with lock:
            data = load()
            if any(find(data[name], key) is not None for name in ('clips','pending')):
                return problem('Already in this reel.', 409)
            data['removed'] = [c for c in data['removed'] if c['id'] != key]
            data['pending'].append(clip)
            return show(save(data))


def count_clip(key):
    """Slow, so it runs without holding the reel. Edits made meanwhile are kept."""
    folder = ROOT/key
    with counting:
        try:
            marks, warning = analyze(folder/'preview.mp4', MODEL, folder/'original')
        except Exception:
            app.logger.exception('Pose processing failed')
            marks, warning = [], 'Counting failed. Enter the number yourself.'
    with lock:
        data = load()
        i = find(data['clips'], key)
        if i is not None:
            clip = data['clips'][i]
            clip.update(marks=marks, warning=warning, counted=True)
            if not clip['confirmed']:
                clip['count'] = len(marks)
            save(data)
        return show(data)


# ---- editing ---------------------------------------------------------------

def valid_count(n):
    return type(n) is int and 0 <= n <= 10000


def valid_time(t):
    return type(t) in (int, float) and 946684800 <= t <= time.time()+2*86400


CHECKS = dict(
    style=lambda v: v in STYLES, accent=lambda v: v in ACCENTS.values(), size=lambda v: v in SIZES,
    position=lambda v: v in ('top','middle','bottom'), title=lambda v: isinstance(v, str) and len(v) <= 60,
    orientation=lambda v: v in SHAPES, seconds=lambda v: v in SECONDS, mode=lambda v: v in ('highlights','timelapse'),
    **{k: (lambda v: isinstance(v, bool)) for k in ('blur','rep_sounds','original_audio')})


@app.get('/reel')
def get_reel():
    with lock:
        return show(load())


@app.post('/reel/update')
def update():
    body = request.get_json()
    action, key = body.get('action'), body.get('id')
    if action == 'analyze':
        with lock:
            if find(load()['clips'], key) is None:
                return problem('That set is no longer in the reel.', 404)
        return count_clip(key)
    with lock:
        if job.get('state') == 'running':
            return problem('Your reel is being made. Wait for it or cancel it first.', 409)
        data = load()
        clips = data['clips']
        if action == 'settings':
            for k, v in body['values'].items():
                if k not in CHECKS or not CHECKS[k](v):
                    abort(400)
                data['settings'][k] = v
        elif action == 'confirm':
            # The page sends the numbers it is showing, so a stale tab can't approve unseen ones.
            for k, n in body['counts'].items():
                i = find(clips, k)
                if i is None or not valid_count(n):
                    abort(400)
                if clips[i]['counted']:
                    clips[i].update(count=n, confirmed=True)
        elif action == 'order':
            by_id = {c['id']: c for c in clips}
            if sorted(body['ids']) != sorted(by_id):
                return problem('The sets changed. Try that again.', 409)
            data['clips'] = [by_id[k] for k in body['ids']]
            data['dragged'] = True
        elif action == 'sort':
            clips.sort(key=lambda c: c['time'] or 0)
            data['dragged'] = False
        elif action == 'decide':
            for k, t in body['keep'].items():
                i = find(data['pending'], k)
                if i is None:
                    continue
                clip = data['pending'].pop(i)
                if t is not None and not valid_time(t):
                    abort(400)
                clip['time'] = t if t is not None else clip['time']
                if clip['time'] is None:
                    abort(400)
                place(data, clip)
            dropped = [k for k in body['drop'] if find(data['pending'], k) is not None]
            data['pending'] = [c for c in data['pending'] if c['id'] not in dropped]
            discard(data, dropped)
        elif action == 'new':
            keys = [c['id'] for name in ('clips','pending','removed') for c in data[name]]
            data.update(clips=[], pending=[], removed=[], dragged=False, exports={})
            data['settings']['title'] = ''
            save(data)      # forget the clips before deleting them
            discard(data, keys)
            data['source_day'] = None
            job.clear()
        elif action == 'restore':
            i = find(data['removed'], key)
            if i is None:
                return problem('That set is gone. Add the video again.', 404)
            clip = data['removed'].pop(i)
            clips.insert(max(0, min(len(clips), clip.pop('was', len(clips)))), clip)
        else:
            i = find(clips, key)
            if i is None:
                return problem('That set is no longer in the reel.', 404)
            if action == 'count':
                if not valid_count(body['count']):
                    abort(400)
                clips[i].update(count=body['count'], confirmed=False)
            elif action == 'time':
                if not valid_time(body['time']):
                    return problem('Pick a date and time that has already happened.')
                clip = clips.pop(i)
                clip['time'] = body['time']
                place(data, clip)
            elif action == 'remove':
                data['removed'].append({**clips.pop(i), 'was':i})
            else:
                abort(400)
        return show(save(data))


# ---- making the reel -------------------------------------------------------

def look_of(settings):
    return Look(**{k: settings[k] for k in ('style','accent','size','position','title')})


def make(data, mine):
    s, shape = data['settings'], data['settings']['orientation']
    name = f"Rep365-{date.today()}-{shape}-{uuid.uuid4().hex[:6]}.mp4"

    def report(done):
        if mine['cancel']:
            raise Cancelled()
        mine['progress'] = round(done, 3)
    try:
        render(ROOT, data['clips'], look_of(s), ROOT/name, shape, s['seconds'], s['mode'], s['blur'],
               s['rep_sounds'], s['original_audio'], report)
        facts = probe(ROOT/name)
        with lock:
            now = load()
            now['exports'][shape] = dict(name=name, w=facts['w'], h=facts['h'], duration=facts['duration'],
                                         size=(ROOT/name).stat().st_size, signature=signature(data))
            save(now)
            mine['state'] = 'done'
    except Cancelled:
        mine['state'] = 'cancelled'
    except Exception:
        app.logger.exception('Reel failed')
        mine.update(state='failed', error='The reel could not be made. The console window has the details.')


@app.post('/reel/render')
def start_render():
    global job
    body = request.get_json()
    with lock:
        data = load()
        if job.get('state') == 'running':
            return problem('A reel is already being made.', 409)
        if body.get('orientation') not in SHAPES:
            abort(400)
        if data['revision'] != body['revision']:
            return problem('The reel changed in another tab. Check it, then try again.', 409)
        clips = data['clips']
        if data['pending'] or not clips or not all(c['confirmed'] for c in clips) or not sum(c['count'] for c in clips):
            return problem('Confirm every set first.')
        data['settings']['orientation'] = body['orientation']
        save(data)
        job = dict(state='running', progress=0, cancel=False, orientation=body['orientation'])
        threading.Thread(target=make, args=(data, job), daemon=True).start()
        return show(data)


@app.post('/reel/cancel')
def cancel():
    job['cancel'] = True
    return {'ok':True}


# ---- files -----------------------------------------------------------------

@app.get('/')
def index():
    return send_file(HERE/'index.html')


@app.get('/fonts/<name>.ttf')
def fonts(name):
    if name not in ('Archivo','Inter','JetBrainsMono'):
        abort(404)
    return send_file(HERE/'fonts'/f'{name}.ttf', max_age=86400*30)


@app.get('/designs')
def designs():
    return {'styles':[dict(id=k, name=v, full=k in FULL_FRAME) for k, v in STYLES.items()],
            'accents':[dict(name=k, hex=v) for k, v in ACCENTS.items()]}


@app.get('/designs/<style>.png')
def design(style):
    accent = '#'+request.args.get('accent','c2fa61')
    if style not in STYLES or accent not in ACCENTS.values():
        abort(404)
    return app.response_class(counter.tile(style, accent), mimetype='image/png',
                              headers={'Cache-Control':'max-age=3600'})


@app.get('/clips/<key>/<kind>')
def media(key, kind):
    with lock:
        data = load()
    if not any(find(data[name], key) is not None for name in ('clips','pending')):
        abort(404)
    if kind == 'video':
        return send_file(ROOT/key/'preview.mp4', max_age=86400)
    if kind == 'thumb':
        thumb = ROOT/key/'thumb.jpg'
        if not thumb.exists():
            with drawing:
                part = ROOT/key/'part.jpg'
                ff('-i',ROOT/key/'preview.mp4','-vf','thumbnail=60,scale=240:240:force_original_aspect_ratio=increase,crop=240:240',
                   '-frames:v','1','-q:v','4','-update','1',part)
                part.replace(thumb)
        return send_file(thumb, max_age=86400)
    abort(404)


@app.get('/preview/<key>.mp4')
def preview_video(key):
    """A short moving sample drawn by the same code as the export."""
    folder = ROOT/'previews'
    folder.mkdir(exist_ok=True)
    path = folder/f'{key}.mp4'
    with drawing:
        if not path.exists():
            with lock:
                data = load()
                if show(data)['preview'] != key:
                    abort(404)
            s = data['settings']
            preview(ROOT, [c for c in data['clips'] if c['counted']], look_of(s), path, s['orientation'], s['blur'])
            for old in sorted(folder.glob('*.mp4'), key=lambda p: p.stat().st_mtime)[:-24]:
                try:
                    old.unlink(missing_ok=True)
                except OSError:
                    pass        # Windows keeps a file that is still being watched
    return send_file(path, max_age=86400)


@app.get('/exports/<name>')
def exported(name):
    with lock:
        if name not in [e['name'] for e in load()['exports'].values()]:
            abort(404)
    return send_file(ROOT/name, as_attachment='download' in request.args)


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=5368, threaded=True)
