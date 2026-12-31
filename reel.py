"""Plan the edit and render the reel from the original videos."""
import math
import os
import subprocess
import threading
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from counter import Counter, Moment

FPS = 30
RATE = 48000
TAIL = 1.5           # hold on the final count
SHAPES = {'vertical': (1080, 1920), 'landscape': (1920, 1080)}
SECONDS = (30, 40, 50, 60)


class Cancelled(Exception):
    pass


def ff(*args, cwd=None):
    subprocess.run(['ffmpeg','-nostdin','-v','error','-y',*map(str, args)], check=True, cwd=cwd)


# ---- planning --------------------------------------------------------------

def segment(clip, budget, mode):
    length = clip['duration']
    marks = clip['marks']
    start, end = 0, length
    if mode == 'highlights' and marks and length > budget:
        # Favor the last complete movement, including slow climbs.
        start = max(0, marks[-1] - budget + .35)
        end = min(length, marks[-1] + .35)
        if len(marks) > 1:
            start = min(start, marks[-2])
    speed = max(1, (end-start)/budget)
    return start, end, speed


def counter_marks(clip):
    """Resample the observed cadence only when the owner corrected the total."""
    marks, n = clip['marks'], clip['count']
    if len(marks) == n or not n:
        return marks if n else []
    if len(marks) < 2:
        return [clip['duration'] * i / (n+1) for i in range(1,n+1)]
    if n == 1:
        return [marks[-1]]
    result = []
    for i in range(n):
        pos = i * (len(marks)-1) / (n-1)
        k = int(pos)
        result.append(marks[k] + (pos-k)*(marks[min(k+1,len(marks)-1)]-marks[k]))
    return result


def measured_pace(clip):
    """Seconds per rep between the first and last detected rep, or None."""
    marks = clip['marks']
    return (marks[-1]-marks[0])/(len(marks)-1) if len(marks) > 1 else None


def share(lengths, room):
    """Split the room evenly, handing what short clips don't need to longer ones."""
    out = [0]*len(lengths)
    order = sorted(range(len(lengths)), key=lengths.__getitem__)
    for k, i in enumerate(order):
        out[i] = min(lengths[i], room/(len(order)-k))
        room -= out[i]
    return out


def plan(clips, seconds, mode):
    """Cuts on the output timeline. The whole reel never runs past the chosen length."""
    n = len(clips)
    hold = min(.35, .15*seconds/n)
    budgets = share([c['duration'] for c in clips], seconds-TAIL-hold*(n-1))
    cuts, base, at, done = [], 0, 0, 0
    for i, (clip, budget) in enumerate(zip(clips, budgets)):
        marks = counter_marks(clip)
        start, end, speed = segment(dict(clip, marks=marks), max(budget, 1/FPS), mode)
        length = (end-start)/speed
        frames = max(1, math.floor((length+(TAIL if i == n-1 else hold))*FPS))
        events = []     # (seconds into this cut, reps shown from then on)
        shown = base + sum(m < start for m in marks)
        if shown > base:
            events.append((0, shown))
        for k, mark in enumerate(marks):
            if start <= mark <= end:
                events.append(((mark-start)/speed, base+k+1))
        if clip['count'] and (not events or events[-1][1] != base+clip['count']):
            events.append((length, base+clip['count']))
        cuts.append(dict(clip=clip, index=i, start=start, end=end, speed=speed, length=length, frames=frames,
                         base=base, events=events, at=at, before=done, pace=measured_pace(clip)))
        base += clip['count']
        at += frames/FPS
        done += clip['duration']
    return cuts


def moments(cut, total):
    """One Moment per output frame."""
    events, clip = cut['events'], cut['clip']
    k = -1
    for f in range(cut['frames']):
        t = f/FPS
        while k+1 < len(events) and events[k+1][0] <= t+1e-6:
            k += 1
        reps = events[k][1] if k >= 0 else cut['base']
        before = (events[k-1][1] if k > 0 else cut['base']) if k >= 0 else reps
        later = events[k+1][0] if 0 <= k < len(events)-1 else math.inf
        yield Moment(reps=reps, before=before, since=t-events[k][0] if k >= 0 else 9,
                     gap=min(9, later-events[k][0]) if k >= 0 else 9,
                     total=max(1, total), set_no=cut['index']+1, pace=cut['pace'],
                     elapsed=cut['before']+min(cut['end'], cut['start']+t*cut['speed']),
                     clock=cut['at']+t,
                     info={x: clip.get(x) for x in ('w','h','fps','time')})


# ---- picture ---------------------------------------------------------------

HDR = ('zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.7:desat=0,'
       'zscale=t=bt709:m=bt709:r=tv,format=yuv420p')


def picture(W, H, speed, blur, same_shape, hdr=False):
    """Filter that retimes one clip and fits all of it inside the frame."""
    chain = f'[0:v:0]setpts=(PTS-STARTPTS)/{speed:.6f},fps={FPS},'
    chain += HDR+',' if hdr else ''
    chain += 'scale=iw*sar:ih,setsar=1'
    fit = f'scale={W}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:out_color_matrix=bt709:out_range=tv'
    if blur and not same_shape:
        w, h = W//16*2, H//16*2
        return (f'{chain},split[near][far];'
                f'[far]scale={w}:{h}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,crop={w}:{h},'
                f'gblur=sigma={w/22:.2f},eq=brightness=-0.07:saturation=1.08,scale={W}:{H}:flags=bicubic,setsar=1[back];'
                f'[near]{fit},setsar=1[front];[back][front]overlay=(W-w)/2:(H-h)/2')
    return f'{chain},{fit},pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1'


def compose(cut, source, counter, total, blur, title, output, preset, crf, tick=lambda: None):
    """Render one cut, piping the counter in frame by frame."""
    W, H, clip = counter.W, counter.H, cut['clip']
    if source:
        feed = ['-ss',f"{cut['start']:.4f}",'-t',f"{max(cut['end']-cut['start'], .1):.4f}",'-i',source]
        same = abs(clip['w']/clip['h'] - W/H) < .02
        graph = picture(W, H, cut['speed'], blur, same, clip.get('hdr') and Path(source).name == 'original')
    else:
        feed = ['-f','lavfi','-i',f'gradients=s={W//4*2}x{H//4*2}:c0=0x2b4538:c1=0x0f1c16:x0=0:y0=0:x1={W//4}:y1={H//2}:speed=0.00001:r={FPS}']
        graph = f'[0:v]scale={W}:{H}:out_color_matrix=bt709:out_range=tv,setsar=1'
    graph += (',tpad=stop=-1:stop_mode=clone,format=yuv420p[base];'
              '[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[count];'
              f'[base][count]overlay={counter.x}:{counter.y}:eof_action=repeat')
    if title:
        graph += '[numbered];[2:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[title];[numbered][title]overlay=0:0:eof_action=repeat'
    graph += ',format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[out]'
    cmd = ['ffmpeg','-v','error','-y',*map(str, feed),
           '-f','rawvideo','-pix_fmt','rgba','-s',f'{counter.w}x{counter.h}','-r',str(FPS),'-i','pipe:0',
           *(['-i',str(title)] if title else []),
           '-filter_complex',graph,'-map','[out]','-frames:v',str(cut['frames']),'-an',
           '-c:v','libx264','-preset',preset,'-crf',str(crf),'-r',str(FPS),'-video_track_timescale','15360',
           '-movflags','+faststart',str(output)]
    with (Path(output).with_suffix('.log')).open('w+b') as log:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=log)
        try:
            for moment in moments(cut, total):
                tick()
                proc.stdin.write(counter.draw(moment).data)
        except (BrokenPipeError, OSError):
            pass            # FFmpeg stopped early. Its exit code below tells the story.
        except BaseException:
            proc.kill()
            proc.wait()
            raise
        finally:
            try:
                proc.stdin.close()
            except OSError:
                pass
        if proc.wait():
            log.seek(0)
            raise RuntimeError(log.read().decode('utf8', 'replace')[-1500:] or 'FFmpeg failed')


# ---- sound -----------------------------------------------------------------

def tick_sound():
    t = np.arange(int(.045*RATE))/RATE
    freq = 1350*(260/1350)**np.minimum(t/.032, 1)
    return .42*np.sin(2*np.pi*np.cumsum(freq)/RATE)*np.exp(-t/.0095)


def chime_sound():
    out = np.zeros(int(.75*RATE))
    for i, freq in enumerate((587.33, 880)):
        at = int(i*.09*RATE)
        t = np.arange(len(out)-at)/RATE
        out[at:] += .24*2/np.pi*np.arcsin(np.sin(2*np.pi*freq*t))*np.exp(-t/.16)*np.minimum(1, t/.003)
    return out


def tempo(speed):
    """atempo keeps the pitch. Steps of two or less keep it from skipping sound."""
    steps = []
    while speed > 2:
        steps.append('atempo=2')
        speed /= 2
    return ','.join([*steps, f'atempo={speed:.6f}'])


def soundtrack(cuts, root, path, reps, original):
    size = round(sum(c['frames'] for c in cuts)/FPS*RATE)
    mix = np.zeros((size, 2), np.float32)
    for cut in cuts:
        at = round(cut['at']*RATE)
        if original and cut['clip'].get('audio'):
            raw = subprocess.run(
                ['ffmpeg','-nostdin','-v','error','-ss',f"{cut['start']:.4f}",'-t',f"{cut['end']-cut['start']:.4f}",
                 '-i',str(root/cut['clip']['id']/'original'),'-map','0:a:0','-af',
                 f"aresample={RATE}:async=1:first_pts=0,{tempo(cut['speed'])}",'-f','f32le','-ac','2','-ar',str(RATE),'-'],
                stdout=subprocess.PIPE, check=True).stdout
            piece = np.frombuffer(raw, np.float32).reshape(-1, 2).copy()
            piece = piece[:min(round(cut['length']*RATE), size-at)]
            ramp = min(len(piece)//2, int(.02*RATE))
            if ramp:
                edge = np.linspace(0, 1, ramp, dtype=np.float32)[:,None]
                piece[:ramp] *= edge
                piece[-ramp:] *= edge[::-1]
            mix[at:at+len(piece)] += piece*(.8 if reps else 1)
        if reps:
            last = cut is cuts[-1]
            for k, (t, _) in enumerate(cut['events']):
                sound = chime_sound() if last and k == len(cut['events'])-1 else tick_sound()
                a = at+round(t*RATE)
                sound = sound[:max(0, size-a)]
                mix[a:a+len(sound)] += sound[:,None].astype(np.float32)
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(mix, -.98, .98)*32767).astype('<i2').tobytes())


# ---- whole reels -----------------------------------------------------------

def render(root, clips, look, output, shape='vertical', seconds=30, mode='highlights', blur=True,
           rep_sounds=False, original_audio=False, report=lambda done: None):
    """Full HD export. report gets 0..1 and may raise Cancelled."""
    W, H = SHAPES[shape]
    clips = [c for c in clips if c['count']]
    total = sum(c['count'] for c in clips)
    cuts = plan(clips, seconds, mode)
    frames, done = sum(c['frames'] for c in cuts), 0
    guard, failed = threading.Lock(), threading.Event()

    def tick():
        nonlocal done
        if failed.is_set():
            raise Cancelled()
        with guard:
            done += 1
            if done % 6 == 0:
                report(.97*done/frames)
    with TemporaryDirectory(dir=root) as folder:
        folder = Path(folder)
        title = folder/'title.png'
        title = title if Counter(look, total, W, H).title_png(title) else None

        def one(job):
            i, cut = job
            try:
                compose(cut, root/cut['clip']['id']/'original', Counter(look, total, W, H), total, blur, title,
                        folder/f'{i}.mp4', 'veryfast', 19, tick)
            except BaseException:
                failed.set()    # stop the other sets too
                raise
        # Sets are independent, so a few render side by side without swamping the machine.
        with ThreadPoolExecutor(max(1, min(3, (os.cpu_count() or 1)//4))) as pool:
            results = [pool.submit(one, job) for job in enumerate(cuts)]
        errors = [r.exception() for r in results if r.exception()]
        if errors:
            raise next((e for e in errors if not isinstance(e, Cancelled)), errors[0])
        (folder/'parts.txt').write_text('\n'.join(f"file '{i}.mp4'" for i in range(len(cuts))), encoding='ascii')
        sound = []
        if rep_sounds or original_audio:
            soundtrack(cuts, root, folder/'sound.wav', rep_sounds, original_audio)
            sound = ['-i','sound.wav','-map','0:v','-map','1:a','-c:a','aac','-b:a','192k']
        ff('-f','concat','-i','parts.txt',*sound,'-c:v','copy','-movflags','+faststart','done.mp4',cwd=folder)
        report(.99)
        (folder/'done.mp4').replace(output)


def preview(root, clips, look, output, shape='vertical', blur=True):
    """A few seconds of the real look at half size, over the owner's own footage."""
    W, H = (n//2 for n in SHAPES[shape])
    ready = [c for c in clips if c['count'] and (root/c['id']/'preview.mp4').exists()]
    total = sum(c['count'] for c in ready) or 30
    counter = Counter(look, total, W, H)
    if ready:
        # Prefer a clip that needs the background, so that setting is visible.
        clip = next((c for c in ready if (c['w'] > c['h']) != (W > H)), ready[0])
        marks = counter_marks(clip)
        cut = next(c for c in plan(ready, 60, 'timelapse') if c['clip'] is clip)
        first = marks[len(marks)//2]
        start = max(0, min(first-.6, clip['duration']-4.5))
        end = min(clip['duration'], start+4.5)
        events = [(m-start, cut['base']+k+1) for k, m in enumerate(marks) if start < m <= end]
        cut.update(start=start, end=end, speed=1, length=end-start, frames=max(1, int((end-start)*FPS)),
                   base=cut['base']+sum(m <= start for m in marks), events=events)
        source = root/clip['id']/'preview.mp4'
    else:
        clip = dict(id='', duration=30, marks=[], count=30, w=1920, h=1080, fps=30, time=None)
        cut = dict(clip=clip, index=0, start=16, end=20.5, speed=1, length=4.5, frames=135, base=11, at=0, before=0,
                   pace=1.2, events=[(.5+1.2*k, 12+k) for k in range(4)])
        source = None
    with TemporaryDirectory(dir=output.parent) as folder:
        title = Path(folder)/'title.png'
        title = title if counter.title_png(title) else None
        part = Path(folder)/'preview.mp4'
        compose(cut, source, counter, total, blur, title, part, 'ultrafast', 24)
        part.replace(output)
