import hashlib
import json
import os
import subprocess
import threading
import uuid
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from flask import Flask, abort, request, send_file
from motion import analyze
from reel import ff, render

app = Flask(__name__, static_folder=None)
ROOT = Path(os.environ.get('REP365_HOME', Path.home() / 'Rep365Private')).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
MODEL = Path(os.environ.get('LOCALAPPDATA', Path.home())) / 'Rep365' / 'pose.task'
lock = threading.Lock()


@app.before_request
def local_only():
    if request.host.split(':')[0] not in ('localhost','127.0.0.1'):
        abort(403)
    if request.method == 'POST' and request.headers.get('X-Rep365') != '1':
        abort(403)


@app.get('/')
def index():
    return send_file(Path(__file__).with_name('index.html'))


def read_day(day):
    try:
        d = date.fromisoformat(day)
    except ValueError:
        abort(400)
    path = ROOT / (d.isoformat()+'.json')
    data = json.loads(path.read_text('utf8')) if path.exists() else {
        'date':d.isoformat(),'day':max(1,(d-date(2026,12,31)).days+1),
        'clips':[], 'revision':0, 'mode':'highlights','export':None}
    return path, data


def save(path, data):
    data['revision'] += 1
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, indent=2), encoding='utf8')
    tmp.replace(path)
    return data


@app.get('/day/<day>')
def get_day(day):
    return read_day(day)[1]


def probe(path):
    info = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_format',
        '-show_streams','-of','json',path]))
    tags = info['format'].get('tags',{})
    return float(info['format']['duration']), tags.get('creation_time')


@app.post('/day/<day>/import')
def import_clip(day):
    video = request.files['video']
    with lock, TemporaryDirectory(dir=ROOT) as tmp:
        path, data = read_day(day)
        src = Path(tmp)/'original'
        video.save(src)
        with src.open('rb') as stream:
            key = hashlib.file_digest(stream,'sha256').hexdigest()
        if any(c['id']==key for c in data['clips']):
            return {'error':'Already imported for this day.'},409
        dest = ROOT/key
        try:
            _, captured = probe(src)
            if not dest.exists():
                dest.mkdir()
                src.replace(dest/'original')
            preview = dest/'preview.mp4'
            if not preview.exists():
                partial = Path(tmp)/'preview.mp4'
                ff('-i',dest/'original','-map','0:v:0','-an','-vf',
                   'scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30',
                   '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',partial)
                partial.replace(preview)
            duration,_ = probe(preview)
            if duration < .1:
                raise ValueError()
        except (ValueError, KeyError, subprocess.CalledProcessError):
            return {'error':'Unreadable video. Check the original and retry.'},422
        try:
            marks, warning = analyze(preview, MODEL, dest/'original')
        except Exception:
            app.logger.exception('Pose processing failed')
            marks, warning = [], 'Analysis unavailable. Review manually.'
        try:
            timestamp = datetime.fromisoformat(captured).timestamp()
        except (ValueError, TypeError):
            timestamp = request.form.get('modified',0,type=float)/1000
            warning += ' Capture time missing. Check order.'
        clip = dict(id=key,name=video.filename,duration=duration,marks=marks,count=len(marks),
                    confirmed=False,warning=warning,time=timestamp)
        clips = data['clips']
        pos = next((i for i,c in enumerate(clips) if c['time']>timestamp),len(clips))
        clips.insert(pos,clip)
        data['export'] = None
        return save(path,data)


@app.post('/day/<day>/update')
def update(day):
    with lock:
        path, data = read_day(day)
        body = request.get_json()
        if data['revision'] != body['revision']:
            return {'error':'Day changed. Reload before editing.'},409
        clips = data['clips']
        action = body['action']
        if action == 'settings':
            if body['mode'] not in ('highlights','timelapse') or not 1 <= int(body['day']) <= 365:
                abort(400)
            data.update(day=int(body['day']), mode=body['mode'])
        elif action == 'export':
            if not clips or not all(c['confirmed'] for c in clips) or not sum(c['count'] for c in clips):
                return {'error':'Confirm every set and check the total first.'},400
            name = f"Rep365-{data['date']}-{uuid.uuid4().hex[:8]}.mp4"
            render(ROOT,clips,data['day'],data['mode'],ROOT/name)
            data['export'] = name
            return save(path,data)
        else:
            i = next((i for i,c in enumerate(clips) if c['id']==body['id']),None)
            if i is None:
                abort(400)
            if action == 'confirm':
                n = body['count']
                if type(n) is not int or not 0 <= n <= 10000:
                    abort(400)
                clips[i].update(count=n,confirmed=True)
            elif action == 'reanalyze':
                clip = clips[i]
                folder = ROOT/clip['id']
                marks, warning = analyze(folder/'preview.mp4', MODEL, folder/'original')
                clip.update(marks=marks, warning=warning)
                if not clip['confirmed']:
                    clip['count'] = len(marks)
            elif action == 'remove':
                clips.pop(i)
            elif action in ('up','down'):
                j = i + (1 if action=='down' else -1)
                if 0 <= j < len(clips):
                    clips[i],clips[j] = clips[j],clips[i]
            else:
                abort(400)
        data['export'] = None
        return save(path,data)


@app.get('/day/<day>/video/<key>')
def media(day,key):
    data = read_day(day)[1]
    if key == data['export']:
        return send_file(ROOT/key)
    if any(c['id']==key for c in data['clips']):
        return send_file(ROOT/key/'preview.mp4')
    abort(404)


if __name__ == '__main__':
    app.run(host='127.0.0.1',port=5368)
