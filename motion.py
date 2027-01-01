"""Propose rep completion times. The user confirms the result."""
import math
import subprocess
import numpy as np

FPS = 12


def cycles(samples):
    # Each value measures extension. Wait for a descent and a full return.
    valid = [x for x in samples if x is not None]
    if len(valid) < 5:
        return []
    low, high = np.percentile(valid, [8, 92])
    if high - low < 27:
        return []
    bottom, top = low + .32 * (high-low), low + .74 * (high-low)
    state, marks, last = 'start', [], -100
    for i, x in enumerate(samples):
        if x is None:
            continue
        if i - last > FPS:
            state = 'start'
        last = i
        window = [v for v in samples[max(0, i-2):i+1] if v is not None]
        x = np.median(window) if i != len(samples)-1 else x
        if x >= top:
            if state == 'down':
                marks.append(round(i / FPS, 3))
            state = 'up'
        elif x <= bottom and state == 'up':
            state = 'down'
    return marks


def signals(points):
    angles, heights = [], []
    for side in (0, 1):
        s, e, w = [points[j + side] for j in (11, 13, 15)]
        if min(s.visibility, w.visibility) < .45:
            continue
        heights.append((w.y - s.y) * 480)
        if e.visibility < .45:
            continue
        a = math.atan2(s.y-e.y, s.x-e.x)
        b = math.atan2(w.y-e.y, w.x-e.x)
        angles.append(math.degrees(math.acos(math.cos(a-b))))
    return tuple(float(np.mean(vals)) if vals else None for vals in (angles, heights))


def dominant_motion(frames):
    """Project small grayscale frames onto their dominant motion direction."""
    x = np.array(frames, dtype=np.float32).reshape(len(frames), -1)
    x -= x.mean(axis=0)
    # Power iteration avoids building a quadratic frame-by-frame matrix.
    axis = x[np.argmax(np.sum(x*x, axis=1))]
    for _ in range(10):
        axis = x.T @ (x @ axis)
        axis = axis / max(float(np.linalg.norm(axis)), 1e-8)
    signal = x @ axis
    if np.std(signal) / np.sqrt(x.shape[1]) < 3:
        return None
    return signal


def visual_cycles(frames, arms, torso, heads=()):
    if len(frames) < FPS:
        return []
    signal = dominant_motion(frames)
    if signal is None:
        return []
    # Pose tells us which end of this oscillation is the extended position.
    def agreement(trace):
        y = np.asarray(trace, dtype=float)
        valid = np.isfinite(y)
        if valid.sum() >= 8 and np.std(y[valid]) > 5 and np.std(signal[valid]) > 0:
            return [(np.corrcoef(signal[valid], y[valid])[0,1], valid.sum())]
        return []
    limbs = agreement(arms) + agreement(torso)
    lean = np.mean([r for r, _ in limbs]) if limbs else 0
    if abs(lean) < .32:
        # The arms are often hidden. Ask the head too, and trust each trace by how often it was seen.
        seen = limbs + (agreement([None if y is None else -480*y for y in heads]) if len(heads) else [])
        lean = sum(r*n for r, n in seen)/sum(n for _, n in seen) if seen else 0
    if abs(lean) < .32:
        return []
    signal *= np.sign(lean)
    lo, hi = np.percentile(signal, [8,92])
    if hi <= lo:
        return []
    smooth = np.convolve(np.pad((signal-lo)/(hi-lo),1,mode='edge'), [.25,.5,.25], 'valid')
    state, marks = 'start', []
    for i,v in enumerate(smooth):
        if v >= .58:
            if state == 'down':
                marks.append(round(i/FPS,3))
            state = 'up'
        elif v <= .28 and state == 'up':
            state = 'down'
    return marks


def head_height(points):
    # The median keeps one drifting eye or ear from moving the entire head.
    visible = [pt.y for pt in points[:9] if pt.visibility >= .45]
    return float(np.median(visible)) if len(visible) >= 3 else None


def head_cycles(heights):
    """Find local descents and rebounds, retaining original video timestamps."""
    indices = [i for i, y in enumerate(heights) if y is not None]
    if len(indices) < 6:
        return []
    y = np.array([heights[i] for i in indices])
    low, high = np.percentile(y, [15, 85])
    travel = max(.045, .5 * (high-low))
    marks = []
    # Do not count a disappearance and a later reappearance as a push-up.
    for part in np.split(np.arange(len(y)), np.flatnonzero(np.diff(indices) > FPS/2)+1):
        smooth = np.convolve(np.pad(y[part], 1, mode='edge'), [.25,.5,.25], 'valid')
        down = False
        top = smooth[0]
        for j, value in zip(part, smooth):
            if not down:
                top = min(value, top)
                if value-top >= travel:
                    bottom, down = value, True
            else:
                bottom = max(value, bottom)
                if bottom-value >= travel:
                    marks.append(round(indices[j]/FPS, 3))
                    top, down = value, False
    return marks


def combine(visual, head, arms, torso, seen=1):
    """Keep the visual timeline and fill gaps only with corroborated head motion.

    seen is how often the arms were visible."""
    if len(visual) < 3 and seen < .5 and len(head) >= 3:
        return head
    if len(visual) < 3:
        return arms or torso or visual or head
    matched = [min(abs(t-h) for h in head) <= .3 for t in visual] if head else []
    if sum(matched) < max(3, len(visual)*.6):
        return visual
    # Estimate typical spacing from head motion inside the active set.
    active = [h for h in head if visual[0]-.3 <= h <= visual[-1]+.3]
    if len(active) < 3:
        return visual
    separation = max(.36, .52 * float(np.median(np.diff(active))))
    result = list(visual)
    for h in active:
        if min(abs(t-h) for t in result) >= separation:
            result.append(h)
    return sorted(result)


def cadence_rate(frames, rate=60):
    """Choose a sampling rate from repeated swings, independent of video metadata."""
    if len(frames) < rate:
        return FPS
    signal = dominant_motion(frames)
    if signal is None:
        return FPS
    low, high = np.percentile(signal, [8, 92])
    if high <= low:
        return FPS
    phase = None
    turns = []
    for i, v in enumerate((signal-low)/(high-low)):
        if .28 < v < .72:
            continue
        new = v >= .72
        if phase != new:
            turns.append(i)
            phase = new
    if len(turns) < 9:
        return FPS
    periods = np.subtract(turns[2:], turns[:-2]) / rate
    typical = float(np.median(periods))
    if typical >= .55 or typical < .075:
        return FPS
    return 60 if typical < .30 else 30


def scan_rate(path):
    # Bound memory even for long recordings. Overlap windows across set starts.
    cmd = ['ffmpeg','-v','error','-i',str(path),'-an','-vf','fps=60,scale=24:32',
           '-pix_fmt','gray','-f','rawvideo','-']
    size = 24*32
    rate = FPS
    previous = b''
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        while block := proc.stdout.read(60*4*size):
            frames = np.frombuffer(previous+block, np.uint8).reshape(-1, size)
            rate = max(rate, cadence_rate(frames))
            previous = block[-60*2*size:]
        if proc.wait():
            raise ValueError('Source motion scan failed')
    return rate


def analyze(path, model, original=None):
    source = original or path
    try:
        rate = scan_rate(source)
    except (ValueError, OSError):
        marks, warning = analyze_frames(path, model, FPS)
        return marks, 'Speed check unavailable. Review fast reps. ' + warning
    if rate == FPS:
        return analyze_frames(path, model, FPS)
    # Run the detector on a virtual 12 Hz clock as if playing in slow motion.
    # Convert every completion back to the real clip timeline before saving.
    marks, warning = analyze_frames(source, model, rate)
    marks = [round(t*FPS/rate, 3) for t in marks]
    return marks, f'Fast motion detected. Analyzed at {rate} fps. ' + warning


def analyze_frames(path, model, rate):
    import cv2
    import mediapipe as mp
    vision = mp.tasks.vision
    opts = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
        running_mode=vision.RunningMode.VIDEO)
    cmd = ['ffmpeg','-loglevel','error','-i',str(path),'-vf',
           f'fps={rate},scale=480:480:force_original_aspect_ratio=decrease,pad=480:480:(ow-iw)/2:(oh-ih)/2',
           '-pix_fmt','rgb24','-f','rawvideo','-']
    arms, torso, frames, heads = [], [], [], []
    with vision.PoseLandmarker.create_from_options(opts) as pose, subprocess.Popen(
            cmd, stdout=subprocess.PIPE) as proc:
        try:
            while buf := proc.stdout.read(480*480*3):
                frame = np.frombuffer(buf, np.uint8).reshape(480,480,3)
                frames.append(cv2.cvtColor(cv2.resize(frame, (32,32), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY))
                img = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame)
                people = pose.detect_for_video(img, round(len(arms)*1000/FPS)).pose_landmarks
                a, h = signals(people[0]) if people else (None, None)
                heads.append(head_height(people[0]) if people else None)
                arms.append(a)
                torso.append(h)
        finally:
            proc.stdout.close()
        if proc.wait() or not arms:
            raise ValueError('Could not decode video')
    main, alt = cycles(arms), cycles(torso)
    visual = visual_cycles(frames, arms, torso, heads)
    head = head_cycles(heads)
    chosen = combine(visual, head, main, alt, sum(a is not None for a in arms)/len(arms))
    warnings = []
    if len(main) != len(alt):
        warnings.append(f'Elbows suggest {len(main)}, shoulder movement {len(alt)}.')
    if len(visual) >= 3:
        warnings.append(f'Repeated motion suggests {len(visual)}.')
    if len(chosen) > len(visual) and len(visual) >= 3:
        warnings.append(f'Head movement recovered {len(chosen)-len(visual)} additional reps. Check the markers.')
    if chosen and any(t < chosen[0]-.35 or t > chosen[-1]+.35 for t in head):
        warnings.append('Head movement outside the set. Check the first and last reps.')
    if not chosen:
        warnings.append('No complete cycle detected. Enter your count.')
    if None in arms:
        warnings.append('Tracking gaps. Check for missed reps.')
    return chosen, ' '.join(warnings)
