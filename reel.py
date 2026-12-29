"""Render private review proxies into a muted portrait reel."""
import subprocess
import shutil
import os
from pathlib import Path
from tempfile import TemporaryDirectory


def ff(*args, cwd=None):
    subprocess.run(['ffmpeg','-nostdin','-v','error','-y',*args], check=True, cwd=cwd)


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


def render(root, clips, day, mode, output):
    total = sum(c['count'] for c in clips)
    budget = max(.5, 28 / len(clips))
    base = 0
    with TemporaryDirectory(dir=root) as folder:
        font = Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'/'arialbd.ttf'
        face = 'font=Arial'
        if font.exists():
            shutil.copyfile(font, Path(folder)/'bold.ttf')
            face = 'fontfile=bold.ttf'
        manifest = []
        for i, c in enumerate(clips):
            marks = counter_marks(c)
            start, end, speed = segment(dict(c,marks=marks), budget, mode)
            length = (end-start)/speed
            filters = [f'trim=start={start}:end={end}', f'setpts=(PTS-STARTPTS)/{speed}',
                       'fps=30:round=up','scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2',
                       'pad=720:1280:(ow-iw)/2:(oh-ih)/2:0x101715','setsar=1',
                       'drawbox=x=0:y=0:w=iw:h=158:color=black@0.65:t=fill',
                       'drawbox=x=0:y=1040:w=iw:h=240:color=black@0.65:t=fill']
            def label(text, y, size, timing=''):
                filters.append(f"drawtext={face}:text='{text}':fontsize={size}:fontcolor=0xD4FF67:x=(w-tw)/2:y={y}{timing}")
            label(f'REP365   /   DAY {day}   /   {mode.upper()}', 85, 29)
            label(f'SET {i+1} OF {len(clips)}', 1160, 25)
            if c['count'] != len(c['marks']):
                label('ESTIMATED TIMING', 1204, 20)
            events = [(0, base)]
            for k, mark in enumerate(marks):
                if mark <= end:
                    events.append((max(0,(mark-start)/speed), base+k+1))
            base += c['count']
            events.append((length,base))
            filters.append(f'tpad=stop_mode=clone:stop_duration={1.5 if i==len(clips)-1 else .35}')
            for (t,n),(stop,_) in zip(events,events[1:]):
                if stop > t:
                    label(f'{n} / {total}',1065,72,f":enable='gte(t,{t})*lt(t,{stop})'")
            label(f'{base} / {total}',1065,72,f":enable='gte(t,{length})'")
            Path(folder,'filters.txt').write_text(','.join(filters), encoding='ascii')
            name = f'{i}.mp4'
            ff('-i',root/c['id']/'preview.mp4','-filter_script:v','filters.txt','-an',
               '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p',name,cwd=folder)
            manifest.append(f"file '{name}'")
        Path(folder,'parts.txt').write_text('\n'.join(manifest), encoding='ascii')
        ff('-f','concat','-i','parts.txt','-c','copy','-movflags','+faststart',output,cwd=folder)
