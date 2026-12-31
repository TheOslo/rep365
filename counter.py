"""Draw the reel's push-up counter. The picker, the preview and the export all use this file.

Every design is laid out in small units (roughly CSS pixels on a phone-sized frame)
and scaled to the output, so one drawing serves thumbnails and Full HD alike.
"""
import math
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from pathlib import Path

import numpy as np
import skia

FONTS = Path(__file__).with_name('fonts')
STYLES = {
    'dark-glass': 'Dark Glass',
    'odometer': 'Odometer',
    'ring': 'Telemetry Ring',
    'ticker': 'Broadcast Ticker',
    'cinema': 'Cinema REC',
    'split-flap': 'Split-Flap',
    'dot-matrix': 'Dot Matrix',
    'brutalist': 'Brutalist',
    'spine': 'Progress Spine',
    'chronograph': 'Chronograph',
}
FULL_FRAME = {'cinema', 'spine'}
ACCENTS = {
    'Lime': '#c2fa61',
    'Amber': '#ffb900',
    'Red': '#ff3b30',
    'Cyan': '#00f0ff',
    'Acid': '#ccff00',
    'White': '#ffffff',
    'Violet': '#a855f7',
}
SIZES = {'small': .76, 'medium': 1, 'large': 1.24}
WHITE = 0xFFFFFF
DOTS = {
    '0': '01110 10001 10011 10101 11001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
    '2': '01110 10001 00001 00110 01000 10000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
    '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
    '6': '01110 10000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
    '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00001 01110',
}


@dataclass
class Look:
    style: str = 'dark-glass'
    accent: str = '#c2fa61'
    size: str = 'medium'
    position: str = 'bottom'
    title: str = ''


@dataclass
class Moment:
    """What the counter knows at one output frame."""
    reps: int = 0
    before: int = 0          # reps shown before the latest change
    since: float = 9         # seconds since that change
    gap: float = 9           # seconds from that change to the next one
    total: int = 1
    set_no: int = 1
    pace: float | None = None  # measured seconds per rep, None when unknown
    elapsed: float = 0       # workout footage time, not reel time
    clock: float = 0         # reel time
    info: dict = field(default_factory=dict)


# ---- drawing helpers -------------------------------------------------------

def rgba(color, alpha=1.0):
    if isinstance(color, str):
        color = int(color.lstrip('#'), 16)
    return skia.Color(color >> 16 & 255, color >> 8 & 255, color & 255, round(255*max(0, min(1, alpha))))


def fill(color, alpha=1.0, blur=0):
    p = skia.Paint(AntiAlias=True, Color=rgba(color, alpha))
    if blur:
        p.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, blur))
    return p


def line(color, alpha=1.0, width=1.0, blur=0, cap=False):
    p = fill(color, alpha, blur)
    p.setStyle(skia.Paint.kStroke_Style)
    p.setStrokeWidth(width)
    if cap:
        p.setStrokeCap(skia.Paint.kRound_Cap)
    return p


def fade(y0, y1, top, bottom, alpha=1.0):
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeLinear(
        [skia.Point(0, y0), skia.Point(0, y1)], [rgba(top, alpha), rgba(bottom, alpha)]))
    return p


@lru_cache(None)
def face(family, weight):
    base = skia.FontMgr.New_Custom_Empty().makeFromFile(str(FONTS/f'{family}.ttf'))
    if base is None:
        raise FileNotFoundError(f'Font missing: {family}')
    pos = skia.FontArguments.VariationPosition
    axis = lambda tag, value: pos.Coordinate(int.from_bytes(tag, 'big'), float(value))
    # Skia keeps only a pointer to these, so hold each one until the clone exists.
    coords = pos.Coordinates([axis(b'wght', weight), axis(b'opsz', 28)])
    where = pos(coords)
    args = skia.FontArguments()
    args.setVariationDesignPosition(where)
    return base.makeClone(args)


@lru_cache(512)
def font(family, weight, size):
    f = skia.Font(face(family, weight), size)
    f.setSubpixel(True)
    f.setEdging(skia.Font.Edging.kAntiAlias)
    f.setHinting(skia.FontHinting.kNone)
    return f


def layout(s, f, track):
    """Glyph positions with equal-width digits, so numbers never jitter."""
    cell = f.measureText('0')
    x, out = 0, []
    for ch in s:
        w = f.measureText(ch)
        wide = cell if ch.isdigit() else w
        out.append((ch, x+(wide-w)/2))
        x += wide + track
    return out, max(0, x-track)


def text(c, s, x, y, size, weight=700, color=WHITE, alpha=1.0, mono=False, align='left', track=0, paint=None):
    """Draw on baseline y and return the width."""
    f = font('JetBrainsMono' if mono else 'Inter', weight, size)
    glyphs, w = layout(str(s), f, track*size)
    x -= {'left': 0, 'center': w/2, 'right': w}[align]
    paint = paint or fill(color, alpha)
    for ch, dx in glyphs:
        c.drawString(ch, x+dx, y, f, paint)
    return w


def width(s, size, weight=700, mono=False, track=0):
    return layout(str(s), font('JetBrainsMono' if mono else 'Inter', weight, size), track*size)[1]


def panel(c, x, y, w, h, r, color=0x0A0A0C, alpha=.78, edge=.14, shadow=.5):
    box = skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x, y, w, h), r, r)
    if shadow:
        c.save()
        c.clipRRect(box, skia.ClipOp.kDifference, True)
        c.drawRRect(box.makeOffset(0, 7), fill(0, shadow, 11))
        c.restore()
    c.drawRRect(box, fill(color, alpha))
    if edge:
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x+.5, y+.5, w-1, h-1), r-.5, r-.5), line(WHITE, edge))


def rounded(c, x, y, w, h, r, paint):
    c.drawRoundRect(skia.Rect.MakeXYWH(x, y, w, h), r, r, paint)


# ---- motion ----------------------------------------------------------------

def bezier(x1, y1, x2, y2):
    def ease(x):
        if x <= 0 or x >= 1:
            return max(0, min(1, x))
        lo, hi = 0, 1
        for _ in range(18):
            t = (lo+hi)/2
            if 3*(1-t)**2*t*x1 + 3*(1-t)*t*t*x2 + t**3 < x:
                lo = t
            else:
                hi = t
        return 3*(1-t)**2*t*y1 + 3*(1-t)*t*t*y2 + t**3
    return ease


OUT = bezier(.22, 1, .36, 1)
DRUM = bezier(.19, 1, .22, 1)
IN_OUT = bezier(.45, .05, .55, .95)


def phase(m, seconds, start=0):
    """Progress of an animation after a rep. Fast reps shorten it so it always lands."""
    squeeze = min(1, m.gap/.42)
    return max(0, min(1, (m.since-start*squeeze)/(seconds*squeeze))) if squeeze > 0 else 1


def progress(m):
    a, b = m.before/m.total, m.reps/m.total
    return max(0, min(1, a+(b-a)*OUT(phase(m, .3))))


def percent(m):
    return f'{round(100*min(1, m.reps/m.total))}%'


def pace(m, unit='s'):
    return f'{m.pace:.1f}{unit}' if m.pace else '–'


def pop(c, m, cx, cy):
    """Context for the number's little jump. Returns its opacity."""
    p = phase(m, .24)
    if p < .55:
        k = OUT(p/.55)
        scale, dy, a = .92+.14*k, 3-4*k, .6+.4*k
    else:
        k = OUT((p-.55)/.45)
        scale, dy, a = 1.06-.06*k, -1+k, 1
    c.translate(cx, cy+dy)
    c.scale(scale, scale)
    c.translate(-cx, -cy)
    return a


def places(m):
    return max(2, len(str(m.total)))


def digits(n, m):
    return str(n).zfill(places(m))


# ---- the ten designs -------------------------------------------------------
# Boxed designs: size(m) gives the box, draw(c, m, accent, w, h) fills it.

def glass_size(m):
    num = width(m.total, 48, 800, track=-.03) + 8 + width(f'/ {m.total}', 16, 600)
    return max(215, num+40), 104


def glass(c, m, accent, w, h):
    panel(c, 0, 0, w, h, 16)
    c.drawCircle(24, 22, 6, fill(accent, .5, 4))
    c.drawCircle(24, 22, 4, fill(accent))
    text(c, 'PUSHUPS', 36, 25.6, 10, 700, alpha=.78, track=.2)
    text(c, percent(m), w-20, 25.6, 10, 600, alpha=.6, mono=True, align='right')
    nw = width(m.reps, 48, 800, track=-.03)
    c.save()
    a = pop(c, m, 20+nw/2, 56)
    text(c, m.reps, 20, 73, 48, 800, alpha=a, track=-.03)
    c.restore()
    text(c, f'/ {m.total}', 20+nw+8, 73, 16, 600, alpha=.55)
    bar = w-40
    rounded(c, 20, 84, bar, 6, 3, fill(WHITE, .14))
    lit = max(6, bar*progress(m)) if m.reps else 0
    if lit:
        rounded(c, 20, 84, lit, 6, 3, fill(accent, .5, 4))
        rounded(c, 20, 84, lit, 6, 3, fill(accent))
        flash = 1-phase(m, .35)
        rounded(c, 20, 84, lit, 6, 3, fill(WHITE, .6*flash))


def odometer_size(m):
    n = places(m)
    return 28+n*48+(n-1)*8, 118


def odometer(c, m, accent, w, h):
    panel(c, 0, 0, w, h, 16, 0x17181B, .97)
    rounded(c, 1, 1, w-2, h-2, 15, fade(0, h, 0x222327, 0x101114))
    old, new = digits(m.before, m), digits(m.reps, m)
    k = DRUM(phase(m, .42))
    for i, (a, b) in enumerate(zip(old, new)):
        x, a, b = 14+i*56, int(a), int(b)
        drum = skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x, 14, 48, 68), 8, 8)
        c.drawRRect(drum, fill(0x08080A))
        c.save()
        c.clipRRect(drum, True)
        at = a+((b-a) % 10)*k
        low = math.floor(at)
        for d in (low, low+1):
            text(c, d % 10, x+24, 14+34+16.6+(d-at)*68, 46, 900, align='center')
        shade = fade(14, 32, 0, 0)
        shade.setShader(skia.GradientShader.MakeLinear(
            [skia.Point(0, 14), skia.Point(0, 82)],
            [rgba(0, .8), rgba(0, 0), rgba(0, 0), rgba(0, .8)], [0, .26, .74, 1]))
        c.drawRRect(drum, shade)
        c.restore()
        c.drawRRect(drum, line(WHITE, .1))
    text(c, 'REPS', 17, 102.5, 10, 700, alpha=.7, mono=True, track=.18)
    text(c, f'/ {m.total}', w-17, 102.5, 11, 700, accent, mono=True, align='right')


def ring_size(m):
    return 144, 178


def ring(c, m, accent, w, h):
    cx, cy, r = 72, 72, 60
    c.drawCircle(cx, cy, r, fill(0x08080A, .68))
    c.drawCircle(cx, cy, r, line(WHITE, .16, 8))
    box = skia.Rect.MakeXYWH(cx-r, cy-r, 2*r, 2*r)
    sweep = 360*progress(m)
    if sweep:
        c.drawArc(box, -90, sweep, False, line(accent, .55, 9, 5, True))
        c.drawArc(box, -90, sweep, False, line(accent, 1, 8, 0, True))
    size = 40 if places(m) < 4 else 32
    c.save()
    a = pop(c, m, cx, 68)
    text(c, m.reps, cx, 81, size, 900, alpha=a, align='center', track=-.02)
    c.restore()
    text(c, f'/ {m.total}', cx, 99, 12, 600, alpha=.65, mono=True, align='center')
    left, right = percent(m), pace(m, 's/rep')
    lw, rw = width(left, 11, 800, True), width(right, 11, 600, True)
    pw = lw+rw+42
    panel(c, cx-pw/2, 150, pw, 25, 12.5, alpha=.74, shadow=0)
    text(c, left, cx-pw/2+12, 166.5, 11, 800, accent, mono=True)
    c.drawCircle(cx-pw/2+12+lw+9, 162.5, 1.5, fill(WHITE, .4))
    text(c, right, cx+pw/2-12, 166.5, 11, 600, alpha=.85, mono=True, align='right')


def ticker_size(m):
    return 300, 80


def ticker(c, m, accent, w, h):
    panel(c, 0, 0, w, h, 12, 0x08080A, .88, .16)
    c.save()
    c.clipRRect(skia.RRect.MakeRectXY(skia.Rect.MakeWH(w, h), 12, 12), True)
    c.drawRect(skia.Rect.MakeWH(88, 54), fill(accent))
    c.drawRect(skia.Rect.MakeXYWH(0, 54, w, 26), fill(WHITE, .05))
    c.drawRect(skia.Rect.MakeXYWH(0, 54, w, 1), fill(WHITE, .12))
    c.restore()
    text(c, f'SET {m.set_no:02}', 12, 23, 10, 800, 0x0B120E, mono=True, track=.08)
    text(c, 'PUSHUPS', 12, 39, 13.5, 900, 0x0B120E, track=-.01)
    cols = ((102, 'REPS'), (174, 'TOTAL'), (244, 'PACE'))
    for x, name in cols:
        text(c, name, x, 19, 9, 600, alpha=.62, mono=True)
    c.save()
    nw = width(m.reps, 25, 900, track=-.02)
    a = pop(c, m, 102+nw/2, 34)
    text(c, m.reps, 102, 43, 25, 900, alpha=a, track=-.02)
    c.restore()
    text(c, m.total, 174, 42, 17, 700, alpha=.85, mono=True)
    text(c, pace(m), 244, 42, 17, 700, alpha=.85, mono=True)
    n, gap = 12, 4
    bw = (w-24-gap*(n-1))/n
    lit = n*progress(m)
    for i in range(n):
        x, on = 12+i*(bw+gap), max(0, min(1, lit-i))
        rounded(c, x, 64, bw, 7, 2, fill(WHITE, .16))
        if on:
            rounded(c, x, 64, bw*on, 7, 2, fill(accent, .45, 3))
            rounded(c, x, 64, bw*on, 7, 2, fill(accent))


TILE_W, TILE_H = 60, 82


def flap_size(m):
    n = places(m)
    return 20+n*TILE_W+(n-1)*8, 142


def flap_half(c, digit, top, squash=1.0, dim=0.0):
    """One half of a tile, hinged on the seam. squash is the cosine of the hinge angle."""
    c.save()
    if squash < 1:
        # Lean the free edge toward the viewer a little, like a real hinge.
        lean = 7*math.sqrt(max(0, 1-squash*squash))
        far, mid = (0 if top else TILE_H), TILE_H/2
        src = [skia.Point(0, far), skia.Point(TILE_W, far), skia.Point(0, mid), skia.Point(TILE_W, mid)]
        edge = mid+(far-mid)*squash
        dst = [skia.Point(-lean, edge), skia.Point(TILE_W+lean, edge), src[2], src[3]]
        mat = skia.Matrix()
        if squash < .02 or not mat.setPolyToPoly(src, dst):
            c.restore()
            return
        c.concat(mat)
    c.clipRect(skia.Rect.MakeXYWH(0, 0 if top else TILE_H/2, TILE_W, TILE_H/2), True)
    shades = (0, TILE_H/2, 0x26262B, 0x18181B) if top else (TILE_H/2, TILE_H, 0x121214, 0x1E1E22)
    rounded(c, 0, 0, TILE_W, TILE_H, 9, fade(*shades))
    text(c, digit, TILE_W/2, TILE_H/2+19, 53, 800, 0xF8FAFC, align='center')
    if dim:
        c.drawRect(skia.Rect.MakeWH(TILE_W, TILE_H), fill(0, dim))
    c.restore()


def split_flap(c, m, accent, w, h):
    panel(c, 0, 0, w, 102, 16, 0x0B0B0D, .9)
    old, new = digits(m.before, m), digits(m.reps, m)
    down = IN_OUT(phase(m, .21))
    up = OUT(phase(m, .21, .135))
    for i, (a, b) in enumerate(zip(old, new)):
        c.save()
        c.translate(10+i*(TILE_W+8), 10)
        if a == b:
            flap_half(c, b, True)
            flap_half(c, b, False)
        else:
            flap_half(c, b, True)
            flap_half(c, a if up < 1 else b, False)
            if down < 1:
                flap_half(c, a, True, math.cos(down*math.pi/2), .6*down)
            if 0 < up < 1:
                flap_half(c, b, False, math.sin(up*math.pi/2), .55*(1-up))
        c.drawRect(skia.Rect.MakeXYWH(0, TILE_H/2-1, TILE_W, 2), fill(0, .9))
        for x in (0, TILE_W-4):
            c.drawRect(skia.Rect.MakeXYWH(x, TILE_H/2-4, 4, 8), fill(0x3A3A40))
        c.restore()
    panel(c, 0, 110, w, 30, 9, 0x111113, .9, shadow=0)
    text(c, 'PUSHUPS' if w > 170 else 'REPS', 13, 129, 10, 700, alpha=.8, mono=True, track=.1)
    text(c, f'{m.reps}/{m.total}', w-13, 129, 11.5, 700, accent, mono=True, align='right')


STEP = 9.5


def dots_size(m):
    n = places(m)
    return n*5*STEP+(n-1)*11+44, 144


def dot_matrix(c, m, accent, w, h):
    panel(c, 0, 0, w, h, 24, alpha=.88, edge=.16)
    text(c, 'REPS', 22, 26, 10, 700, alpha=.7, mono=True, track=.16)
    text(c, f'/ {m.total}', w-22, 26, 11, 700, alpha=.65, mono=True, align='right')
    on, off = skia.Path(), skia.Path()
    for i, ch in enumerate(digits(m.reps, m)):
        for r, row in enumerate(DOTS[ch].split()):
            for k, bit in enumerate(row):
                x, y = 22+i*(5*STEP+11)+k*STEP+4.7, 38+r*STEP+4.7
                (on if bit == '1' else off).addCircle(x, y, 3.5 if bit == '1' else 2.7)
    c.drawPath(off, fill(WHITE, .1))
    flash = 1-phase(m, .24)
    c.drawPath(on, fill(accent, .6, 3.4+3*flash))
    c.drawPath(on, fill(accent))
    c.drawPath(on, fill(WHITE, .55*flash))
    c.drawRect(skia.Rect.MakeXYWH(22, 113, w-44, 1), fill(WHITE, .14))
    n = 15
    lit = round(n*progress(m))
    for i in range(n):
        x = 25+i*(w-50)/(n-1)
        if i < lit:
            c.drawCircle(x, 126, 4, fill(accent, .45, 2.5))
        c.drawCircle(x, 126, 3, fill(accent) if i < lit else fill(WHITE, .18))


def brutalist_size(m):
    num = width(m.total, 74, 900, track=-.05) + 14 + width(f'/{m.total}', 17, 700, True)
    return max(224, num+28), 148


def brutalist(c, m, accent, w, h):
    panel(c, 0, 0, w, h, .5, 0, .84, .42)
    rule = fill(WHITE, .34)
    text(c, 'PUSHUPS', 13, 19.5, 11, 700, mono=True, track=.1)
    c.drawRect(skia.Rect.MakeXYWH(w-22, 11, 9, 9), fill(accent))
    c.drawRect(skia.Rect.MakeXYWH(0, 30, w, 1), rule)
    c.drawRect(skia.Rect.MakeXYWH(0, 105, w, 1), rule)
    c.drawRect(skia.Rect.MakeXYWH(w/2, 105, 1, h-105), rule)
    text(c, m.reps, 9, 95, 74, 900, track=-.05)
    text(c, f'/{m.total}', w-13, 95, 17, 700, alpha=.62, mono=True, align='right')
    for x, name, value, color in ((13, 'PROGRESS', percent(m), accent), (w/2+13, 'PACE', pace(m, 's/rep'), WHITE)):
        text(c, name, x, 121, 9, 600, alpha=.62, mono=True)
        text(c, value, x, 138, 13, 800, color, mono=True)


def chrono_size(m):
    return 156, 156


def stopwatch(t, frames=False):
    whole = int(t)
    if frames:
        return f'{whole//60:02}:{whole % 60:02}:{int(t % 1*30):02}'
    return f'{whole//60:02}:{whole % 60:02}.{int(t*10) % 10}'


def chronograph(c, m, accent, w, h):
    panel(c, 0, 0, w, h, 36, 0x09090B, .9, .17)
    c.save()
    c.translate(78, 78)
    for i in range(60):
        big = i % 5 == 0
        c.drawLine(0, -70, 0, -62 if big else -65.5, line(WHITE, .78 if big else .3, 1.7 if big else 1))
        c.rotate(6)
    box = skia.Rect.MakeXYWH(-56, -56, 112, 112)
    c.drawCircle(0, 0, 56, line(WHITE, .12, 4.5))
    sweep = 360*progress(m)
    if sweep:
        c.drawArc(box, -90, sweep, False, line(accent, .5, 5, 4, True))
        c.drawArc(box, -90, sweep, False, line(accent, 1, 4.5, 0, True))
    c.save()
    c.rotate(m.elapsed % 60*6)
    c.drawCircle(0, -56, 4.4, fill(0x09090B))
    c.drawCircle(0, -56, 3.1, fill(WHITE))
    c.restore()
    text(c, 'REPS', 0, -23, 9.5, 600, alpha=.65, mono=True, align='center', track=.16)
    text(c, digits(m.reps, m), 0, 13, 40 if places(m) < 4 else 32, 800, mono=True, align='center', track=-.03)
    label = stopwatch(m.elapsed)
    lw = width(label, 11.5, 600, True)+16
    rounded(c, -lw/2, 20, lw, 19, 4, fill(WHITE, .1))
    text(c, label, 0, 33.8, 11.5, 600, alpha=.9, mono=True, align='center')
    c.restore()


BOXED = {
    'dark-glass': (glass_size, glass), 'odometer': (odometer_size, odometer), 'ring': (ring_size, ring),
    'ticker': (ticker_size, ticker), 'split-flap': (flap_size, split_flap), 'dot-matrix': (dots_size, dot_matrix),
    'brutalist': (brutalist_size, brutalist), 'chronograph': (chrono_size, chronograph),
}


# Full-frame designs draw straight onto the frame. u is the frame's unit scale.

def cinema(c, m, accent, W, H, u, size, safe):
    L, T, R, B = safe['side'], safe['top'], W-safe['side'], H-safe['bottom']
    k = u*size
    arm = 24*u
    # One path per corner: a single path would blur a frame-sized area every frame.
    for x, y, dx, dy in ((L, T, 1, 1), (R, T, -1, 1), (L, B, 1, -1), (R, B, -1, -1)):
        path = skia.Path()
        path.moveTo(x, y+dy*arm)
        path.lineTo(x, y)
        path.lineTo(x+dx*arm, y)
        c.drawPath(path, line(0, .45, 5*u, 3*u))
        c.drawPath(path, line(WHITE, .9, 2.2*u))

    def say(s, x, y, px, weight=700, color=WHITE, align='left', scale=u):
        for paint in (fill(0, .75, 2.4*scale), fill(color)):
            text(c, s, x, y, px*scale, weight, mono=True, align=align, track=.04, paint=paint)
    blink = 1 if m.clock % 1.05 < .52 else .2
    c.drawCircle(L+18*u, T+22*u, 8*u, fill(accent, .45*blink, 4*u))
    c.drawCircle(L+18*u, T+22*u, 5.2*u, fill(accent, blink))
    say('REC', L+30*u, T+26.4*u, 13, 800)
    say(stopwatch(m.elapsed, True), R-13*u, T+26.4*u, 13, align='right')
    info = m.info
    shot = ' '.join(x for x in (
        f"{min(info['w'], info['h'])}P" if info.get('w') else '',
        f"{info['fps']:g}FPS" if info.get('fps') else '') if x)
    say(shot, L+13*u, B-15*u, 11.5)
    if info.get('time'):
        when = datetime.fromtimestamp(info['time'])
        say(f'{when.day} {when:%b %Y}'.upper(), R-13*u, B-15*u, 11.5, align='right')
    n, rest = digits(m.reps, m), f'/ {m.total}'
    w1, w2, w3 = width('REP', 25, 800, True), width(n, 34, 800, True), width(rest, 18, 700, True)
    w = w1+w2+w3+22+32
    c.save()
    c.translate(W/2-w*k/2, B-46*u-54*k)
    c.scale(k, k)
    panel(c, 0, 0, w, 52, 9, 0, .6, .2, .3)
    text(c, 'REP', 16, 36.5, 25, 800, mono=True)
    c.save()
    a = pop(c, m, 16+w1+11+w2/2, 26)
    text(c, n, 16+w1+11, 38, 34, 800, accent, a, mono=True)
    c.restore()
    text(c, rest, w-16, 36.5, 18, 700, alpha=.65, mono=True, align='right')
    c.restore()


def spine(c, m, accent, W, H, u, size, safe):
    k = u*size
    tall = min(330*k, H-safe['top']-safe['bottom']-60*u)/k
    c.save()
    c.translate(safe['side']+4*u, (safe['top']+H-safe['bottom'])/2-tall*k/2)
    c.scale(k, k)
    p = progress(m)
    rounded(c, -2, -2, 14, tall+4, 7, fill(0, .4, 4))
    rounded(c, 0, 0, 10, tall, 5, fill(WHITE, .3))
    rounded(c, 1.5, 1.5, 7, tall-3, 3.5, fill(0x0A0A0C, .6))
    lit = tall*p
    if lit > 1:
        c.save()
        c.clipRRect(skia.RRect.MakeRectXY(skia.Rect.MakeWH(10, tall), 5, 5), True)
        c.drawRect(skia.Rect.MakeXYWH(0, tall-lit, 10, lit), fill(accent))
        c.restore()
        rounded(c, 0, tall-lit, 10, lit, 5, fill(accent, .35, 6))
    marks = skia.Path()
    for i in range(21):
        marks.addRect(skia.Rect.MakeXYWH(16, i*(tall-1)/20, 15 if i % 5 == 0 else 8, 1.3))
    c.drawPath(marks, fill(0, .6, 1.5))
    c.drawPath(marks, fill(WHITE, .8))
    for s, y in ((m.total, -9), ('0', tall+18)):
        for paint in (fill(0, .8, 2), fill(WHITE)):
            text(c, s, 0, y, 12, 700, mono=True, paint=paint)
    y = tall-lit
    nw, tw = width(m.reps, 27, 800), width(f'/{m.total}', 13, 600, True)
    w = nw+tw+42
    c.translate(36, y-20)
    panel(c, 0, 0, w, 40, 20, alpha=.9, edge=.24)
    c.drawCircle(16, 20, 4, fill(accent))
    c.save()
    a = pop(c, m, 26+nw/2, 20)
    text(c, m.reps, 26, 29.6, 27, 800, alpha=a)
    c.restore()
    text(c, f'/{m.total}', w-14, 28.6, 13, 600, alpha=.65, mono=True, align='right')
    c.restore()


# ---- placing it on the frame -----------------------------------------------

def frame(W, H):
    """Unit scale and safe margins. Vertical keeps clear of the buttons and caption apps draw on top."""
    if H > W:
        k = W/1080
        return 2.95*k, dict(side=56*k, top=230*k, bottom=390*k)
    k = min(W/1920, H/1080)
    return 2.35*k, dict(side=64*k, top=60*k, bottom=64*k)


def title_layout(title, W, H, style='dark-glass'):
    """Paragraph and its top edge, or None. Uses system fonts for scripts Inter lacks."""
    title = ' '.join(title.split())
    if not title:
        return None
    tl = skia.textlayout
    u, safe = frame(W, H)
    provider = tl.TypefaceFontProvider()
    inter = face('Inter', 800)
    provider.registerTypeface(inter, 'Title')
    fonts = tl.FontCollection()
    fonts.setAssetFontManager(provider) if hasattr(fonts, 'setAssetFontManager') else None
    covered = all(inter.unicharToGlyph(ord(ch)) for ch in title if not ch.isspace())
    fonts.setDefaultFontManager(provider if covered else skia.FontMgr.RefDefault())
    ps, ts = tl.ParagraphStyle(), tl.TextStyle()
    ps.setTextAlign(tl.TextAlign.kCenter)
    ts.setFontFamilies(['Title', 'Inter', 'Arial', 'Noto Sans'])
    ts.setFontStyle(skia.FontStyle(800, 5, skia.FontStyle.kUpright_Slant))
    ts.setFontSize((23 if len(title) <= 34 else 18)*u)
    ts.setLetterSpacing(-.3*u)
    ts.setColor(rgba(WHITE))
    ps.setTextStyle(ts)
    b = tl.ParagraphBuilder.make(ps, fonts, skia.Unicodes.ICU.Make())
    b.pushStyle(ts)
    b.addText(title)
    para = b.Build()
    wide = W-2*safe['side']-(40*u if style == 'cinema' else 0)
    para.layout(wide)
    return para, (W-wide)/2, safe['top']+(42*u if style == 'cinema' else 0)


class Counter:
    """Draws one reel's counter frame by frame into a fixed rectangle of the video."""

    def __init__(self, look, total, W, H):
        self.look, self.W, self.H = look, W, H
        self.u, self.safe = frame(W, H)
        self.scale = SIZES[look.size]
        probe = Moment(total=total)
        self.title = title_layout(look.title, W, H, look.style)
        if look.style in FULL_FRAME:
            self.x = self.y = 0
            self.w, self.h = W, H
            self.box = None
        else:
            bw, bh = BOXED[look.style][0](probe)
            k = min(self.u*self.scale, .9*W/bw, .8*H/bh)
            top, bottom = self.safe['top'], H-self.safe['bottom']
            if self.title:
                top = self.title[2]+self.title[0].Height+14*self.u
            y = {'top': top, 'middle': (H-bh*k)/2, 'bottom': bottom-bh*k}[look.position]
            x = (W-bw*k)/2
            pad = 34*k
            left, up = max(0, math.floor(x-pad)), max(0, math.floor(y-pad))
            self.x, self.y = left//2*2, up//2*2
            self.w = min(W-self.x, math.ceil(x+bw*k+pad)-self.x+1)//2*2
            self.h = min(H-self.y, math.ceil(y+bh*k+pad)-self.y+1)//2*2
            self.box = (x-self.x, y-self.y, k, bw, bh)
        self.pixels = np.zeros((self.h, self.w, 4), np.uint8)
        self.surface = skia.Surface.MakeRasterN32Premul(self.w, self.h)
        self.info = skia.ImageInfo.Make(self.w, self.h, skia.kRGBA_8888_ColorType, skia.kUnpremul_AlphaType)

    def draw(self, moment):
        c = self.surface.getCanvas()
        c.clear(skia.ColorTRANSPARENT)
        accent = self.look.accent
        if self.box is None:
            fn = cinema if self.look.style == 'cinema' else spine
            fn(c, moment, accent, self.W, self.H, self.u, self.scale, self.safe)
        else:
            x, y, k, bw, bh = self.box
            c.save()
            c.translate(x, y)
            c.scale(k, k)
            BOXED[self.look.style][1](c, moment, accent, bw, bh)
            c.restore()
        self.surface.readPixels(self.info, self.pixels, self.w*4, 0, 0)
        return self.pixels

    def title_png(self, path):
        """Write the title as a frame-sized transparent image. False when there is none."""
        if not self.title:
            return False
        para, x, y = self.title
        surface = skia.Surface.MakeRasterN32Premul(self.W, self.H)
        c = surface.getCanvas()
        c.clear(skia.ColorTRANSPARENT)
        shadow = skia.Paint(ImageFilter=skia.ImageFilters.DropShadow(0, 1.5*self.u, 4*self.u, 4*self.u, rgba(0, .8)))
        c.saveLayer(None, shadow)
        para.paint(c, x, y)
        c.restore()
        surface.makeImageSnapshot().save(str(path), skia.kPNG)
        return True


def tile(style, accent, total=64, W=336, H=252):
    """A still of one design for the picker, fitted to a small tile."""
    m = Moment(reps=round(total*.62), before=round(total*.62), total=total, pace=1.4, elapsed=72.4,
               info=dict(w=1920, h=1080, fps=30))
    surface = skia.Surface.MakeRasterN32Premul(W, H)
    c = surface.getCanvas()
    c.clear(skia.ColorTRANSPARENT)
    if style in FULL_FRAME:
        u = W/300
        safe = dict(side=14*u, top=14*u, bottom=14*u)
        if style == 'cinema':
            cinema(c, m, accent, W, H, u, .92, safe)
        else:
            c.translate(W*.28, 0)
            spine(c, m, accent, W, H, u, .98, dict(side=8*u, top=0, bottom=0))
    else:
        size, draw = BOXED[style]
        w, h = size(m)
        k = min(W*.84/w, H*.78/h)
        c.translate((W-w*k)/2, (H-h*k)/2)
        c.scale(k, k)
        draw(c, m, accent, w, h)
    return bytes(surface.makeImageSnapshot().encodeToData(skia.kPNG, 100))
