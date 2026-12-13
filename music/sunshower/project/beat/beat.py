"""Sunshower, long version at 140 BPM. Acoustic layers from the local Logic library.
hits.json uses sixteenth notes relative to the start of measure zero. Values
describe score velocities before filtering, room and dynamics.
"""

import json
import struct
import sys
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
SR, U = 44100, 4725
ZERO = 4 * U
N = ZERO + 224 * 16 * U + 4 * SR
BEATS = (0, 4, 8, 12)
score = []


def hit(b, k, role, v, **params):
    assert 0 <= k < 16 and 0 <= b < 224
    score.append((b * 16 + k, role, round(v, 5), params))


def roll(b, points, low, high, up=0):
    for k, w in zip(points, np.linspace(0, 1, len(points))):
        hit(b, k, "snare", low + w * (high - low), style="roll", pitch=up * w)


def pickup(b, phrase):
    """A short turnaround, leaving the next downbeat clear."""
    for k, h, v in phrase:
        if h == "s":
            hit(b, k, "snare", v, style="roll")
        elif h == "g":
            hit(b, k, "ghost", v)
        else:
            hit(b, k, "tom", v, size=h)


def sketch():
    """Original Sunshower percussion score. Keep all notes and velocities,
    including the missing beat at bar 7 and the two silent starting bars."""
    for i in range(2, 16):
        b = 128 + i
        if i in (2, 3):
            hit(b, 0, "kick", 0.65)
            for k in BEATS:
                hit(b, k + 2, "hat", 0.052, pan=0.46)
            if i == 3:
                for k in (8, 10, 12, 13, 14, 15):
                    hit(b, k, "snare", 0.28 + (k - 8) * 0.063, style="roll")
        elif i in (8, 9, 10):
            for k in (0, 6):
                hit(b, k, "kick", 0.67)
            if i == 10:
                for k in (8, 10, 12, 14):
                    hit(b, k, "snare", 0.30 + (k - 8) * 0.04, style="roll")
        elif i == 11:
            for k in (0, 2, 4, 6, 8, 9, 10, 11, 12, 13):
                hit(b, k, "snare", 0.57 + 0.029 * k, style="roll")
        else:
            for k in BEATS:
                if i == 7 and k == 12:
                    continue
                hit(b, k, "kick", 1.0)
                if k in (4, 12):
                    hit(b, k, "snare", 0.76)
                hit(b, k + 2, "open", 0.145, pan=0.22)
                if i >= 12:
                    hit(b, k + 1, "hat", 0.065, pan=-0.52)
                    hit(b, k + 3, "hat", 0.081, pan=0.60)
            if i in (5, 13):
                for k in (13, 14, 15):
                    hit(b, k, "snare", 0.42 + 0.084 * (k - 13), style="roll")


def groove(b, kick=1.0, clap=0.76, open_=0.145, drive=0, light=0.0, far=0.0, until=16):
    # Alternating lifts. The main four remain locked to the grid.
    for beat, k in enumerate(BEATS):
        if k >= until:
            break
        hit(b, k, "kick", kick, light=light)
        if beat % 2:
            hit(b, k, "snare", clap * (1.0 if k == 12 else 0.97), far=far)
        if open_:
            long = (beat + b) % 4 in (1, 2)
            hit(b, k + 2, "open", open_ * (1.03 if long else 0.96), length=1.07 if long else 0.90, pan=0.14)
        if drive > 0 and (beat % 2 or drive >= 2):
            hit(b, k + 3, "hat", (0.055, 0.071, 0.062, 0.079)[beat], pan=-0.38)
        if drive > 2 or (drive == 2 and (b + beat) % 2):
            hit(b, k + 1, "hat", (0.054, 0.058, 0.060, 0.052)[beat], pan=0.48)
        if drive >= 4:
            hit(b, k, "hat", 0.050 if beat % 2 else 0.068, pan=-0.1)
    if drive >= 2 and b % 4 in (1, 3):
        hit(b, 7 if b % 4 == 1 else 9, "ghost", 0.18 if drive == 2 else 0.245)
    if drive >= 3 and b % 4 == 2:
        hit(b, 15, "ghost", 0.24)


def shaker(b, strength):
    # Forward and backward grains and a left-hand accent across the bar-line.
    levels = (0.36, 0.75, 0.44, 0.94, 0.43, 0.64, 0.91, 0.37, 0.62, 0.78, 0.35, 0.96, 0.45, 0.80, 0.60, 0.71)
    for k, g in enumerate(levels):
        hit(b, k, "shaker", strength * g)


def rims(b, strength):
    line = (
        ((3, 1), (6, 0.68), (11, 0.82)),
        ((3, 0.68), (9, 0.57), (14, 1)),
        ((3, 0.94), (7, 0.72), (11, 1), (14, 0.58)),
        ((1, 0.56), (6, 0.97), (11, 0.85)),
    )
    for k, g in line[b % 4]:
        hit(b, k, "rim", strength * g, pan=(0.45 if k > 7 else -0.49))


def ride(b, strength):
    for k in range(0, 16, 2):
        if k % 4 == 0 or (b + k) % 3 == 0:
            hit(b, k, "ride", strength * (0.92 if k % 4 == 0 else 0.57), bell=(k == 0 and b % 2 == 0))


def accent(b, k, v, withkick=False):
    if withkick:
        hit(b, k, "kick", v)
    hit(b, k, "tom", 0.72 * v, size=1 if k == 0 else 2)
    hit(b, k, "snare", 0.67 * v, style="slam")
    hit(b, k, "crash", 0.67 * v, short=True)


def arrange():
    for b in (4, 6):
        hit(b, 0, "kick", 0.52 if b == 4 else 0.63, light=0.96)
    hit(6, 12, "reverse", 0.27, span=4)
    hit(7, 12, "reverse", 0.41, span=4)
    for b in range(8, 16):
        w = (b - 8) / 7
        groove(b, 0.8 + 0.2 * w, 0.32 + 0.27 * w, 0, light=0.55 * (1 - w), far=0.96 - 0.45 * w)
        for k in BEATS:
            if b < 10 and k not in (4, 12):
                continue
            if b < 12:
                hit(b, k + 2, "hat", 0.052 + 0.045 * w, pan=0.17)
            else:
                hit(b, k + 2, "open", 0.08 + 0.05 * w, length=0.66 + 0.25 * w, pan=0.17)
    hit(11, 14, "reverse", 0.39, span=2)
    roll(15, [10, 13, 14, 15], 0.25, 0.53, 1.4)
    for b in range(16, 32):
        groove(b, drive=0 if b < 20 else 1 if b < 24 else 2)
        if b >= 24:
            rims(b, 0.37)
    hit(16, 0, "crash", 0.74)
    hit(23, 8, "reverse", 0.6, span=4)
    pickup(23, [(11, "g", 0.27), (13, 0, 0.50), (14, 1, 0.58), (15, 2, 0.68)])
    pickup(31, [(9, 0, 0.39), (10, "s", 0.45), (13, "s", 0.55), (14, "s", 0.63), (15, "s", 0.72)])
    for b in range(32, 48):
        groove(b, drive=2 if b % 8 < 4 else 3)
        if b % 8 >= 4:
            shaker(b, 0.8)
        else:
            rims(b, 0.39)
        if b in (32, 40):
            hit(b, 0, "crash", 0.82)
        if b % 8 == 3:
            pickup(b, [(11, "g", 0.22), (14, 0, 0.44), (15, 1, 0.59)])
    pickup(39, [(7, 0, 0.32), (9, 1, 0.48), (11, "s", 0.37), (13, 0, 0.61), (15, 2, 0.71)])
    hit(47, 8, "reverse", 0.58, span=4)
    roll(47, [10, 13, 14, 15], 0.4, 0.69, 1.9)
    for b in range(48, 56):
        w = (b - 48) / 7.0
        groove(b, 1 - 0.52 * w, 0.74 - 0.33 * w, 0.14 - 0.06 * w, int(b < 52), light=w * 0.85, far=0.74 * w)
    hit(55, 12, "reverse", 0.7, span=4)
    for b in range(56, 60):
        for k in (0, 6):
            accent(b, k, 0.9 - 0.045 * (b - 56))
    roll(60, BEATS, 0.31, 0.45, 0.4)
    roll(61, range(0, 16, 2), 0.46, 0.60, 1.1)
    roll(62, range(16), 0.61, 0.91, 3.7)
    accent(63, 0, 1.0, True)
    for b in range(64, 88):
        groove(b, drive=2 if b < 68 else 3 if b < 80 else 4)
        if 68 <= b < 80:
            rims(b, 0.43)
        if 72 <= b < 80 or 84 <= b < 88:
            shaker(b, 0.96)
        if b >= 80:
            ride(b, 0.9)
        if b % 8 == 0:
            hit(b, 0, "crash", 1 if b == 64 else 0.76)
    pickup(67, [(13, "s", 0.35), (14, "s", 0.42), (15, "s", 0.55)])
    pickup(71, [(9, 0, 0.42), (11, 1, 0.54), (13, "s", 0.42), (14, 1, 0.55), (15, 2, 0.69)])
    hit(75, 14, "reverse", 0.53, span=2)
    roll(79, [10, 11, 13, 14, 15], 0.39, 0.74, 2.3)
    pickup(83, [(11, 0, 0.47), (14, 1, 0.56), (15, 2, 0.64)])
    pickup(87, [(7, "s", 0.32), (10, 0, 0.59), (11, 1, 0.63), (14, 2, 0.72)])
    for b in range(88, 96):
        w = (b - 88) / 7.0
        groove(
            b,
            1 - 0.43 * w,
            0.76 - 0.39 * w,
            0.143 - 0.07 * w,
            max(0, 90 - b),
            light=0.75 * w,
            far=0.9 * w,
            until=8 if b == 95 else 16,
        )
    hit(88, 0, "crash", 0.8)
    hit(91, 12, "reverse", 0.6, span=4)

    sketch()
    for b in range(144, 160):
        groove(b, drive=3 if b < 152 else 4)
        if b < 152:
            shaker(b, 0.91)
        else:
            ride(b, 0.89)
            rims(b, 0.48)
            for k in (1, 7, 11) if b % 2 else (3, 9, 13):
                hit(b, k, "tamb", 0.69)
        if b % 8 == 0:
            hit(b, 0, "crash", 0.98)
    pickup(147, [(13, 0, 0.41), (14, 1, 0.52), (15, 2, 0.68)])
    hit(151, 8, "reverse", 0.73, span=4)
    roll(151, [10, 11, 13, 14, 15], 0.41, 0.70, 1.9)
    pickup(155, [(9, 0, 0.44), (11, 1, 0.59), (14, 2, 0.64)])
    pickup(159, [(10, "s", 0.45), (11, "s", 0.52), (13, 0, 0.6), (14, 1, 0.64), (15, 2, 0.69)])
    for b in range(160, 164):
        for k in (0, 6):
            accent(b, k, 0.91 - 0.05 * (b - 160), True)
    roll(164, range(0, 16, 2), 0.35, 0.46, 0.4)
    roll(165, range(0, 16, 2), 0.49, 0.66, 1.3)
    roll(166, range(16), 0.64, 0.92, 3.0)
    for k in (0, 3, 6, 8):
        accent(167, k, 1 if k in (0, 8) else 0.81)
    for b in range(168, 192):
        groove(b, drive=3 if b < 176 else 4)
        if b < 176 or b >= 184:
            shaker(b, 0.96)
        if b >= 176:
            ride(b, 0.96)
        if 172 <= b < 184:
            rims(b, 0.48)
        if b >= 184:
            for k in (3, 7, 11, 15) if b % 2 else (1, 6, 9, 14):
                hit(b, k, "tamb", 0.85)
        if b % 8 == 0:
            hit(b, 0, "crash", 1)
    pickup(171, [(10, 0, 0.48), (13, 1, 0.51), (15, 2, 0.67)])
    roll(175, [10, 13, 14, 15], 0.38, 0.70, 1.5)
    hit(179, 12, "reverse", 0.55, span=4)
    pickup(183, [(9, 0, 0.42), (10, 1, 0.56), (11, 2, 0.59), (13, "s", 0.49), (14, "s", 0.54), (15, "s", 0.72)])
    pickup(187, [(11, "s", 0.35), (14, "s", 0.50), (15, "s", 0.68)])
    pickup(191, [(7, 0, 0.42), (9, 1, 0.54), (10, 2, 0.65), (13, "s", 0.64), (14, "s", 0.69), (15, "s", 0.82)])

    hit(192, 0, "crash", 0.79)
    for b in range(192, 207):
        w = (b - 192) / 14
        groove(
            b,
            1 - 0.19 * w,
            0.76 - 0.20 * w,
            0.145 - 0.05 * w,
            max(0, 3 - (b - 192) // 4),
            light=0.36 * w,
            far=0.6 * w,
        )
        if b < 196:
            rims(b, 0.35)
        elif b < 200:
            shaker(b, 0.69)
    pickup(199, [(11, "g", 0.24), (13, 0, 0.43), (15, 1, 0.51)])
    hit(207, 0, "kick", 0.73, light=0.4)
    hit(207, 4, "snare", 0.43, far=0.7)
    hit(207, 8, "reverse", 0.4, span=8)
    for b in range(208, 216):
        w = (b - 208) / 7.0
        if b <= 211:
            hit(b, 0, "kick", 0.68 - 0.38 * w, light=0.64 + 0.47 * w)
        if b in (208, 210, 212):
            hit(b, 4, "snare", 0.28 - 0.17 * w, far=0.98)
        if b % 2 == 0:
            rims(b, 0.32 - 0.26 * w)
        for k in (2, 6, 10, 14):
            if b < 212 or (k in (2, 10) and b < 215):
                hit(b, k, "hat", 0.065 - 0.04 * w, pan=0.28)
    hit(208, 0, "crash", 0.31)
    hit(215, 0, "ride", 0.21, bell=False)


arrange()
score.sort(key=lambda h: h[0])
hits = [h[:3] for h in score]
assert not [it for it, count in Counter((a, r) for a, r, v in hits).items() if count > 1]
(HERE / "hits.json").write_text("[\n" + ",\n".join(map(json.dumps, hits)) + "\n]\n")
print(len(score), "events", Counter(r for a, r, v in hits))
if "--score" in sys.argv:
    sys.exit()

# Read the velocity layers directly from Logic's factory sampler instruments.
root = Path("/Library/Application Support/Logic")
samples = root / "EXS Factory Samples" / "Drum Kit Designer Consolidated"
patches = root / "Sampler Instruments" / "03 Drums & Percussion" / "04 Drum Kit Designer"
zones = defaultdict(list)


def bank(label, section="", patch="SoCal Kit"):
    folder = ("Drum Kit Designer " + section).strip()
    data = (patches / folder / "Stereo" / (patch + ".exs")).read_bytes()
    waves, regions = [], []
    start = 0
    while start < len(data):
        size = struct.unpack_from("<I", data, start + 4)[0] + 84
        h = data[start : start + size]
        assert h[16:20] == b"TBOS"
        if h[3] == 67:
            name = h[20:84].split(b"\0")[0].decode()
            path = next((samples / folder).rglob(name))
            with path.open("rb") as f:
                header = f.read(4096)
            assert struct.unpack_from(">d4sIIIII", header, 20) == (44100.0, b"lpcm", 0, 4, 1, 2, 16)
            assert header[4080:4084] == b"data"
            waves.append(np.memmap(path, dtype=">i2", offset=4096, mode="r").reshape(-1, 2))
        if h[3] == 65:
            regions.append(h[84:])
        start += size
    for h in regions:
        group, wave = struct.unpack_from("<II", h, 88)
        a, b = struct.unpack_from("<II", h, 12)
        zones[label, h[1], group].append(((h[9] + h[10]) * 0.5, waves[wave][a:b]))


bank("kit")
bank("hand", "Claps", "AP v1 Claps")
bank("wide", "Claps", "AP v3 Claps")
bank("seed", "Shaker", "AP v1 Shaker")
bank("ring", "Tambourine", "AP v1 Tambourine")

rng = np.random.default_rng(91847)
tau = 2 * np.pi


def rms(x):
    return np.sqrt(np.mean(x**2))


def db(x):
    return round(float(20 * np.log10(max(1e-12, x))), 2)


def gain(x, level, d=0.107):
    return x * (level / rms(x[: round(d * SR)]))


def pan(x, p):
    return x * np.sqrt([1 - p, 1 + p])


def center(x, w=0.0):
    return x * w + x.mean(axis=1, keepdims=True) * (1 - w)


def tilt(x, cut, mode="highpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, fs=SR, btype=mode, output="sos"), x, axis=0)


def eq(x, f, q, d):
    a = 10 ** (d / 40)
    w = tau * f / SR
    s = np.sin(w) / (2 * q)
    c = -2 * np.cos(w)
    return signal.lfilter([1 + s * a, c, 1 - s * a], [1 + s / a, c, 1 - s / a], x, axis=0)


def sat(x, level):
    return level * np.tanh(x / level)


def window(n):
    return np.arange(n)[:, None] / SR


def fade(x, attack=0.00013, release=0.013):
    t = window(len(x))
    return x * np.clip(t / attack, 0, 1) * np.clip((t[-1] - t) / release, 0, 1)


def decay(x, hold, d):
    return x * np.exp(np.minimum(0, hold - window(len(x))) / d)


def add(x, y, delay=0):
    i = round(delay * SR)
    overlap = min(len(x) - i, len(y))
    x[i : i + overlap] += y[:overlap]


def shift(x, semitones):
    if semitones == 0:
        return x
    return signal.resample_poly(x, 100, round(100 * 2 ** (semitones / 12)), axis=0)


@lru_cache(None)
def take(n, g, v, pitch=0, label="kit", length=0.45):
    y = min(zones[label, n, g], key=lambda pair: abs(pair[0] - v))[1].astype(float) / 32768.0
    m = np.max(abs(y), axis=1)
    cut = max(0, np.argmax(m > 0.043 * m.max()) - 7)
    y = y[cut : cut + round((length + 0.02) * SR * 2 ** (pitch / 12))]
    return fade(shift(y, pitch)[: round(length * SR)])


def room(duration, seed):
    # Diffuse reflections only. Attacks and hats come entirely from the instruments.
    n = round(duration * SR)
    t = window(n)
    rand = np.random.default_rng(seed)
    ir = rand.normal(size=(n, 2)) * np.exp(-6.2 * t / duration) * np.clip((t - 0.016) / 0.026, 0, 1)
    ir = tilt(ir, [550, 8100], "bandpass")
    return ir / np.sqrt((ir**2).sum(axis=0))


short_room = room(0.52, 1742)
distant_room = room(1.31, 7732)


def reflect(x, ir):
    return signal.fftconvolve(x, ir, axes=0)


def build_kick():
    # Pitch locks to F#1 after the pitch dive. The acoustic beater and the
    # short asymmetric knock sit on top of a mono, phase-coherent low end.
    t = window(round(SR * 0.379))[:, 0]
    phase = tau * (
        46.2493 * t
        + 2.86 * (1 - np.exp(-t / 0.0225))
        + 1.31 * (1 - np.exp(-t / 0.00255))
        + 0.54 * (1 - np.exp(-t / 0.00042))
    )
    core = np.sin(phase) + 0.21 * np.sin(2 * phase - 0.31) * np.exp(-t / 0.087)
    core += 0.13 * np.sin(3 * phase + 0.27) * np.exp(-t / 0.065)
    core = np.tanh(core * (1.36 + 0.65 * np.exp(-t / 0.058)))
    env = np.exp(-np.maximum(t - 0.036, 0) / 0.15 - np.maximum(t - 0.149, 0) / 0.111)
    env *= np.clip(t / 0.00032, 0, 1) * np.clip((0.344 - t) / 0.060, 0, 1)
    x = (core * env)[:, None] * np.ones((1, 2))
    beater = tilt(center(take(36, 0, 121, 2.35)), [1020, 11200], "bandpass")
    add(x, gain(decay(beater, 0.0016, 0.0069), 0.212, 0.009))
    hammer = tilt(center(take(36, 0, 114, -0.83)), [217, 2100], "bandpass")
    add(x, gain(decay(hammer, 0.003, 0.009), 0.126, 0.014))
    x = tilt(x, 22)
    x = fade(sat(x * 1.29, 1.06), release=0.036)
    return x * (0.868 / np.max(abs(x)))


full_kick = build_kick()
soft_kick = tilt(full_kick, 426, "lowpass")


@lru_cache(None)
def clap(i):
    # Three independent hand strikes behind a dry centre rimshot.
    x = np.zeros((round(SR * 0.38), 2))
    for j, (kind, pitch, p, drift, target) in enumerate(
        (
            ("hand", 1.45, -0.44, 0.0003, 0.109),
            ("wide", -0.86, 0.49, 0.009, 0.092),
            ("hand", 2.04, 0.09, 0.018, 0.103),
        )
    ):
        hand = take(39, 1 if j != 1 else 0, 99 + (i * 7 + 5 * j) % 25, pitch, kind)
        hand = eq(tilt(hand, 570), 1560, 1.45, -3.9)
        hand = eq(hand, 5350, 0.72, 4.4)
        hand = pan(center(decay(hand, 0.025, 0.065), 0.74), p)
        add(x, gain(hand, target), drift)
    sna = take(40, 1, 113 + (i % 3) * 5, 0.93)
    sna = tilt(center(sna, 0.54), 145)
    sna = eq(eq(sna, 195, 1.8, -2.9), 4100, 0.83, 3.2)
    add(x, gain(decay(sna, 0.019, 0.052), 0.159))
    # Tight parallel compression with an early reflection tail.
    x = 0.67 * x + sat(x * 2.8, 0.43) * 0.47
    x = gain(sat(x, 0.784), 0.205)
    direct = fade(x)
    wet = reflect(direct, short_room)
    add(wet, direct / 0.158)
    return fade(0.158 * wet), reflect(direct, distant_room)


@lru_cache(None)
def snare_roll(i):
    # Consistent strike envelope at alternate stick positions.
    x = take([38, 14, 86, 10][i % 4], 1, 96 + (i * 3) % 24, 1.33)
    x = tilt(center(x, 0.44), 145)
    x = eq(eq(x, 191, 1.4, -5.4), 4600, 0.75, 6.1)
    x = gain(decay(x, 0.009, 0.042), 0.233)
    wire = tilt(take(40, 1, 95 + (i * 5) % 30, 2.2), 770)
    add(x, gain(decay(wire, 0.016, 0.032), 0.177), 0.001)
    hand = tilt(take(39, 1, 110 + (i % 3) * 5, 1.74, "hand"), 1320)
    add(x, gain(decay(hand, 0.012, 0.021), 0.086), 0.003)
    return gain(fade(sat(x * 1.27, 1.05)), 0.304)


@lru_cache(None)
def offbeat(i):
    # Half-open top with a pitched closed hat underneath the attack.
    y = take((46, 94, 22, 18)[i % 4], (12, 13, 12, 13)[i % 4], 95 + ((i * 5) % 23), 0.38, length=0.34)
    y = eq(eq(tilt(y, 2950), 7750, 3, -2.4), 11900, 0.82, 1.2)
    y = gain(decay(center(y, 0.78), 0.021, 0.103), 0.067)
    bite = tilt(take(42, 8, 109 + i % 4 * 5, 1.2), 4450)
    add(y, gain(decay(center(bite, 0.54), 0.006, 0.018), 0.067, 0.024))
    return fade(gain(sat(y, 0.308), 0.071))


@lru_cache(None)
def top(i):
    v = 75 + (i * 13) % 43
    y = take((42, 18, 90, 44)[i % 4], 8 + (i % 3 == 1), v, 1.95, length=0.145)
    y = eq(tilt(center(y, 0.74), 3980), 11000, 0.87, -1.8)
    y = gain(decay(y, 0.006, 0.025), 0.0202)
    return fade(gain(sat(y, 0.19), 0.020))


@lru_cache(None)
def other(role, i):
    if role == "ghost":
        y = tilt(take([14, 86, 38][i % 3], 1, 38 + (i * 5) % 30, 1.47), 253)
        return gain(decay(y, 0.012, 0.039), 0.15)
    if role == "shaker":
        group = (2, 5, 8, 11)[i % 4]
        y = take(70, group, 64 + i * 3, 0.5, "seed")
        y = eq(tilt(y, 4300), 8900, 1, -2.1)
        return pan(gain(y, 0.014), -0.40)
    if role == "tamb":
        y = take(54, (2, 5, 8)[i % 3], 73 + i * 3, 1.12, "ring")
        return pan(gain(tilt(y, 3800), 0.02), 0.45)
    if role == "rim":
        # Timbale-like shell click made from side stick and pitched rack tom.
        y = tilt(take(37, 1, 78 + i * 3, 3.35), 445)
        y = gain(decay(y, 0.005, 0.034), 0.089)
        shell = tilt(take(48, 4, 77 + i * 3, 8.07), 180)
        add(y, decay(gain(shell, 0.062), 0, 0.043))
        return gain(sat(y, 0.44), 0.090)
    if role == "tom":
        j = i % 3
        y = take((48, 47, 43)[j], 4 - j, 95 + 3 * i, (5.18, 7.44, 8.55)[j])
        y = eq(tilt(y, 71), 3210, 0.84, 4.4)
        y = pan(center(y, 0.6), (-0.35, 0.09, 0.38)[j])
        return gain(sat(gain(decay(y, 0.031, 0.053), 0.197), 0.59), 0.18)
    if role == "crash":
        y = take((49, 57)[i % 2], 5 + i % 2, 90 + 3 * i, -0.54, length=1.48)
        y = eq(tilt(y, 1190), 4350, 0.9, -2.2)
        return gain(decay(y, 0.13, 0.44), 0.049)
    if role == "ride":
        y = take(53 if i == 0 else [51, 99, 107][i % 3], 7, 68 + 4 * i, 0.44, length=0.66)
        y = eq(tilt(y, 1830), 2870, 1, -1.8)
        return pan(gain(decay(y, 0.027, 0.136), 0.031), -0.25)
    raise ValueError(role)


kick = np.zeros((N, 2), np.float32)
kit = np.zeros_like(kick)


def render():
    counters = Counter()
    for a, role, v, p in score:
        b, k = divmod(a, 16)
        old = 128 <= b < 144
        idx = counters[role]
        counters[role] += 1
        delay = 0
        if role == "kick":
            light = p.get("light", 0.0)
            y = full_kick
            if light > 0:
                y = (1 - light) * y + light * soft_kick
                y = decay(y, 0.044, 0.22 - 0.13 * light)
        elif role == "snare":
            style = p.get("style")
            if style == "roll":
                y = shift(snare_roll(idx % 8), p.get("pitch", 0))
                if not old:
                    delay = 0.0005 + (0.0007 if k % 2 else 0)
            else:
                direct, wet = clap(idx % 8)
                f = p.get("far", 0.0)
                y = direct
                if f:
                    y = 0.67 * f * wet
                    add(y, tilt(direct, 13900 - 9400 * f, "lowpass") * (1 - 0.24 * f))
                if style == "slam":
                    y = decay(y, 0.034, 0.062)
                y = y / 0.76
                delay = 0 if old else 0.0015
        elif role == "open":
            y = offbeat(idx % 12)
            length = p.get("length", 1)
            y = pan(decay(y, 0.139 * length, 0.024), p["pan"]) / 0.145
            if not old:
                delay = 0.0005 + rng.uniform(0, 0.0016)
        elif role == "hat":
            y = pan(top(idx % 15), p["pan"]) / 0.065
            if b in (130, 131):
                y = y * 0.851
            if not old:
                delay = (0.0044 if k % 2 else 0.0001) + rng.uniform(0, 0.0025)
        elif role == "reverse":
            n = p["span"] * U
            y = other("crash", idx % 8)[:n][::-1]
            y = tilt(y, 1820)
            y = fade(y * np.linspace(0, 1, n)[:, None] ** 1.8, 0.004, 0.005)
            y = y * (0.07 / rms(y[-U:]))
        elif role == "tom":
            y = other(role, p["size"] + 3 * (idx % 3))
        elif role == "ride":
            y = other(role, 0 if p["bell"] else 1 + idx % 10)
            delay = 0.001
        elif role == "crash":
            y = other(role, idx % 8)
            if p.get("short"):
                y = decay(y, 0.042, 0.076)
        else:
            y = other(role, idx % 12)
            if role == "rim":
                y = pan(y, p["pan"])
            if role in ("shaker", "tamb"):
                delay = -0.009 if k % 2 else -0.012
            else:
                delay = 0.003 if k % 2 else 0.0007
            delay += rng.uniform(-0.001, 0.002)
        stem = kick if role == "kick" else kit
        i = ZERO + a * U + round(delay * SR)
        stem[i : i + len(y)] += v * y


def gate(b, k, end):
    i = ZERO + (16 * b + k) * U
    for stem in (kick, kit):
        stem[i - 822 : i] *= np.linspace(1, 0, 822)[:, None]
        stem[i : ZERO + 16 * end * U] = 0


render()
gate(63, 2, 64)
gate(95, 8, 130)
gate(139, 14, 140)
gate(167, 10, 168)
gate(216, 0, 224)

# Round off the very loudest peaks of the snare builds. Leave the body intact.
mask = abs(kit) > 0.72
kit[mask] = np.sign(kit[mask]) * (0.72 + 0.237 * np.tanh((abs(kit[mask]) - 0.72) / 0.237))

if __name__ == "__main__":
    for role, y in [("kick", kick), ("kit", kit)]:
        print(role, "peak", db(np.max(abs(y))), "RMS", db(rms(y)))
        for a, b in [
            (4, 8),
            (8, 16),
            (16, 32),
            (32, 48),
            (48, 56),
            (56, 60),
            (60, 64),
            (64, 88),
            (88, 96),
            (130, 131),
            (132, 133),
            (136, 139),
            (139, 140),
            (140, 141),
            (144, 160),
            (160, 164),
            (164, 168),
            (168, 192),
            (192, 208),
            (208, 216),
        ]:
            x = y[ZERO + 16 * a * U : ZERO + 16 * b * U]
            print(a, b, "RMS", db(rms(x)), "peak", db(np.max(abs(x))))
        assert np.isfinite(y).all()
        assert (y[ZERO + (16 * 95 + 8) * U : ZERO + 16 * 130 * U] == 0).all()
        assert (y[ZERO + 16 * 216 * U :] == 0).all()
        wavfile.write(HERE / (role + ".wav"), SR, y)
