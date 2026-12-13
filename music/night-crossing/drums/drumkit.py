"""Night Crossing drum score and instruments shared by both arrangements.

The grid spans 256 bars at 135 BPM. Each renderer interprets the same hits
with its own dynamics, microphone balance and release lengths. Use drums.py
with --score to export the onsets without opening Logic's sample libraries.
"""

import argparse
import json
import struct
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
SR, U = 44100, 4900
Z, B = 8 * U, 16 * U
N = Z + 256 * B + 5 * SR
assert N == 20330100
BEAT = range(0, 16, 4)
score = []


def hit(b, k, r, v, **p):
    assert 0 <= k < 16 and 0 <= b < 256 and v > 0
    score.append((16 * b + k, r, round(float(v), 5), p))


def roll(b, steps, lo, hi, key=0, rise=0):
    for k, w in zip(steps, np.linspace(0, 1, len(steps))):
        a = (1, 0.81, 0.94, 0.85)[k % 4]
        hit(b, k, "snare", (lo + (hi - lo) * w) * a, roll=True, pitch=key + rise * w)


def fill(b, line):
    for k, s, v in line:
        if s == "s":
            hit(b, k, "snare", v, roll=True)
        elif s == "g":
            hit(b, k, "ghost", v)
        else:
            hit(b, k, "tom", v, size=s)


def sweep(b, k, d, v):
    hit(b, k, "reverse", v, span=d)


def floor(b, amount=1, back=0.82, hat=0.151, drive=1, cut=0, until=16):
    # Swung ticks in the closed hats and a straight, firm pulse under them.
    for j, k in enumerate(BEAT):
        if k >= until:
            break
        hit(b, k, "kick", amount, cut=cut)
        if j % 2 and back:
            hit(b, k, "snare", back * (0.976 if j == 1 else 1))
        if hat:
            variation = (j + b) % 4
            hit(
                b,
                k + 2,
                "open",
                hat * (1, 0.955, 1.055, 0.94)[variation],
                length=(0.94, 1.12, 1.08, 0.79)[variation],
                pan=0.10,
            )
        if drive >= 3 or (drive >= 1 and (b + j) % 2 == 1):
            hit(b, k + 3, "hat", (0.073, 0.056, 0.068, 0.086)[j], pan=-0.35)
        if drive >= 4 or (drive >= 2 and (b + j) % 2 == 0):
            hit(b, k + 1, "hat", (0.049, 0.067, 0.052, 0.066)[j], pan=0.35)
        if drive >= 5:
            hit(b, k, "hat", 0.068 if j % 2 == 0 else 0.046, pan=0.22)


def train(b, v):
    # Two hands, one pushing 3+3+2 against the quarters.
    pattern = (0.86, 0.53, 0.38, 1, 0.52, 0.66, 0.90, 0.48, 0.88, 0.54, 0.45, 0.94, 0.58, 0.63, 0.97, 0.48)
    for k, a in enumerate(pattern):
        hit(b, k, "shaker", a * v)


def rim(b, v, rot=0):
    line = (
        ((3, 0.97), (9, 0.59), (11, 0.93)),
        ((1, 0.67), (6, 0.91), (13, 0.73)),
        ((3, 0.91), (7, 0.6), (10, 0.86), (15, 0.63)),
        ((2, 0.76), (5, 0.47), (9, 0.85)),
    )
    for k, a in line[(b + rot) % 4]:
        hit(b, k, "rim", a * v, pan=(-0.52 if k < 8 else 0.41))


def cym(b, v, double=False):
    for k in range(0, 16, 2):
        if k % 4 and not (double or (k == 14 and b % 2)):
            continue
        hit(b, k, "ride", v * (1.04, 0.44, 0.86, 0.60)[k // 2 % 4], bell=(k == 0 and b % 4 == 0))


def jingle(b, v):
    for k in (3, 7, 10, 13) if b % 2 == 0 else (1, 6, 9, 15):
        hit(b, k, "tamb", v * (0.76 if k % 4 == 1 else 1))


def stop(b, k, v):
    hit(b, k, "kick", v)
    hit(b, k, "snare", v * 0.92)
    hit(b, k, "tom", v * 0.74, size=2)
    hit(b, k, "crash", v, short=True)


def chords(start, power):
    # Two wide accents followed by short answering hits.
    for i in range(4):
        b = start + i
        for k, v in [(0, 0.95), (7, 0.88), (12, 0.71), (14, 0.78)]:
            a = v * power * (0.91 + 0.03 * i)
            hit(b, k, "kick", a, cut=0.18 if k >= 12 else 0.05)
            hit(b, k, "snare", a, roll=k >= 12, pitch=(i - 2) * 0.62 if k >= 12 else 0)
            if k < 12:
                hit(b, k, "crash", a * 0.71, short=True)
                hit(b, k, "tom", a * 0.55, size=int(k == 0) + 1)
            else:
                hit(b, k, "tom", a * 0.54, size=int(k == 14))


def arrange():
    for b in range(16, 32):
        w = (b - 16) / 15
        floor(
            b,
            0.73 + 0.27 * w,
            0 if b < 20 else 0.34 + 0.435 * w,
            0 if b < 24 else 0.062 + 0.08 * w,
            0 if b < 28 else 1,
            (1 - w) ** 1.45,
        )
        if b in range(18, 24):
            for k in (6, 14) if b < 20 else (2, 6, 10, 14):
                hit(b, k, "hat", 0.055 + 0.032 * w, pan=0.22)
    hit(24, 0, "crash", 0.45)
    sweep(23, 12, 4, 0.27)
    fill(27, [(11, "g", 0.21), (14, 0, 0.34), (15, 1, 0.42)])
    sweep(31, 8, 4, 0.42)
    roll(31, [10, 13, 14, 15], 0.31, 0.56, -1, 1.75)

    for b in range(32, 48):
        floor(b, drive=1 + (b - 32) // 6)
        if b >= 36:
            rim(b, 0.39)
        if b >= 40 and b < 44:
            train(b, 0.74)
    hit(32, 0, "crash", 0.92)
    fill(35, [(7, "g", 0.24), (13, "g", 0.21), (15, "s", 0.38)])
    fill(39, [(9, 0, 0.42), (11, 1, 0.47), (14, 2, 0.58)])
    hit(40, 0, "crash", 0.64)
    sweep(43, 12, 4, 0.4)
    fill(47, [(7, "g", 0.27), (10, "s", 0.41), (11, "s", 0.31), (13, 0, 0.48), (14, 1, 0.57), (15, 2, 0.68)])
    for b in range(48, 62):
        floor(b, drive=3 + (b >= 56))
        train(b, 0.88)
        if b < 56:
            cym(b, 0.76)
        else:
            jingle(b, 0.8)
    for b in (48, 56):
        hit(b, 0, "crash", 0.89)
    fill(51, [(11, "g", 0.21), (14, "s", 0.43)])
    roll(55, [9, 10, 13, 14, 15], 0.38, 0.62, 0, 2.1)
    sweep(59, 12, 4, 0.49)
    floor(62, 0.91, 0.62, 0.114, 0, 0.23)
    floor(63, 0.77, 0.52, 0.082, 0, 0.47, 8)
    fill(63, [(8, 0, 0.42), (11, 1, 0.35), (14, 2, 0.29)])

    # Clear the floor, then a pair of soft pickups to the chord stabs.
    hit(67, 12, "ghost", 0.33)
    hit(68, 2, "ghost", 0.14)
    sweep(71, 8, 8, 0.39)
    chords(72, 0.89)
    roll(76, BEAT, 0.38, 0.50, -2, 1.1)
    roll(77, range(0, 16, 2), 0.53, 0.69, -0.86, 1.4)
    roll(78, range(16), 0.69, 0.99, 0.6, 4.05)
    stop(79, 0, 1.0)
    for b in range(80, 112):
        j = b - 80
        floor(b, drive=2 + j // 8)
        if 4 <= j < 16 or 24 <= j < 32:
            rim(b, 0.46, 2)
        if 8 <= j < 20 or j >= 28:
            train(b, 1.0)
        if j >= 16:
            cym(b, 0.93, j >= 24)
        if 20 <= j < 28:
            jingle(b, 0.88)
        if j % 8 == 0:
            hit(b, 0, "crash", 1.0 if j % 16 == 0 else 0.71)
    fill(83, [(9, "g", 0.26), (11, 0, 0.38), (14, 1, 0.49)])
    fill(87, [(7, "g", 0.23), (10, "s", 0.42), (13, "s", 0.52), (15, "s", 0.58)])
    sweep(91, 14, 2, 0.56)
    sweep(95, 8, 4, 0.67)
    fill(95, [(9, 0, 0.52), (10, 1, 0.61), (11, 2, 0.65), (13, "s", 0.52), (14, "s", 0.63), (15, "s", 0.71)])
    fill(99, [(7, "g", 0.23), (15, "g", 0.27)])
    roll(103, [10, 11, 13, 14, 15], 0.39, 0.71, 0, 2.6)
    fill(107, [(11, 0, 0.44), (13, 1, 0.49), (14, 2, 0.61)])
    sweep(111, 12, 4, 0.59)
    hit(112, 0, "crash", 0.83)
    for b in range(112, 119):
        w = (b - 112) / 7
        floor(b, 1 - 0.25 * w, 0.77 - 0.36 * w, 0.14 - 0.10 * w, int(b < 116) * 2, w * 0.87)
        if b < 116:
            rim(b, 0.41 - 0.18 * w)
    hit(119, 0, "kick", 0.61, cut=0.66)
    hit(119, 0, "crash", 0.53, short=True)

    for b in range(160, 168):
        for k in (4,) if b < 164 else (4, 12):
            a = 0.35 + 0.05 * (b - 160)
            hit(b, k, "snare", a, dark=0.8 - 0.09 * (b - 160))
            # Dotted eighths in alternating channels.
            for d in (3, 6):
                bar = b + (k + d) // 16
                if bar < 168:
                    hit(
                        bar,
                        (k + d) % 16,
                        "ghost",
                        a * (0.61 if d == 3 else 0.36),
                        echo=0.57 if d == 3 else -0.5,
                    )
        if b in (163, 165, 167):
            sweep(b, 8, 4, 0.30 + 0.06 * (b - 163))
    chords(168, 1.0)
    roll(172, range(0, 16, 2), 0.49, 0.59, -2.0, 1.3)
    roll(173, [0, 2, 4, 6, 8, 10, 12, 13, 14, 15], 0.58, 0.76, -0.6, 1.9)
    roll(174, range(16), 0.74, 1.01, 1.4, 4.1)
    for k, v in ((0, 1.0), (3, 0.91), (6, 1.0)):
        stop(175, k, v)
    for b in range(176, 208):
        j = b - 176
        floor(b, drive=3 + j // 12)
        if j < 8 or 16 <= j < 24:
            train(b, 0.98)
        if 4 <= j < 16 or j >= 24:
            rim(b, 0.48, 1)
        if 8 <= j < 16 or j >= 20:
            jingle(b, 0.92)
        if j >= 8:
            cym(b, 0.96, j >= 16)
        if j % 8 == 0:
            hit(b, 0, "crash", 1.07 if j % 16 == 0 else 0.82)
    fill(179, [(10, "s", 0.39), (13, 0, 0.47), (15, 1, 0.56)])
    sweep(183, 8, 4, 0.57)
    roll(183, [11, 13, 14, 15], 0.46, 0.75, 0, 1.4)
    fill(187, [(7, "g", 0.26), (9, "g", 0.21), (14, "s", 0.53)])
    fill(191, [(7, 0, 0.36), (9, 0, 0.49), (11, 1, 0.62), (13, 1, 0.56), (14, "s", 0.56), (15, 2, 0.76)])
    sweep(195, 12, 4, 0.64)
    fill(199, [(9, "s", 0.44), (10, "s", 0.56), (13, 0, 0.57), (15, 2, 0.74)])
    fill(203, [(11, "g", 0.24), (13, "s", 0.39), (14, "s", 0.49), (15, "s", 0.62)])
    sweep(207, 8, 8, 0.76)
    roll(207, [7, 10, 11, 13, 14, 15], 0.48, 0.81, 0.3, 2.5)
    roll(212, [0, 4, 7, 10, 12, 14], 0.46, 0.64, -1.93, 1.2)
    for k in (0, 7):
        hit(212, k, "tom", 0.67, size=2 if k == 0 else 1)
    roll(213, [0, 2, 4, 6, 8, 9, 10, 12, 13, 14, 15], 0.64, 0.81, -0.6, 1.8)
    roll(214, range(16), 0.76, 1.03, 1.3, 4.1)
    sweep(214, 8, 8, 0.92)
    stop(215, 0, 1.0)

    for b in range(216, 232):
        floor(b, drive=5)
        cym(b, 1.0, b >= 224)
        if b < 224 or b >= 228:
            train(b, 1.02)
        if b >= 220:
            rim(b, 0.49, 3)
        if b >= 224:
            jingle(b, 0.91)
        if b % 8 == 0:
            hit(b, 0, "crash", 1.11)
    fill(219, [(7, "g", 0.28), (11, 0, 0.44), (14, 1, 0.61)])
    sweep(223, 8, 4, 0.69)
    roll(223, [9, 10, 11, 13, 14, 15], 0.41, 0.81, 0, 2.4)
    fill(227, [(10, "s", 0.53), (13, "s", 0.43), (15, "s", 0.63)])
    fill(231, [(7, "g", 0.27), (9, 0, 0.48), (10, 1, 0.54), (13, "s", 0.56), (14, "s", 0.61), (15, 2, 0.79)])
    hit(232, 0, "crash", 0.92)
    for b in range(232, 247):
        w = max(0, (b - 237) / 10)
        floor(b, 1 - 0.29 * w, 0.79 - 0.48 * w, 0.144 - 0.078 * w, max(0, 3 - (b - 232) // 3), 0.73 * w)
        if b < 236:
            train(b, 0.86)
        if b < 240:
            rim(b, 0.42)
    sweep(239, 12, 4, 0.45)
    hit(247, 0, "kick", 0.69, cut=0.73)
    hit(247, 0, "crash", 0.39)


def write_score():
    """Export the sorted sixteenth, instrument and velocity of each attack."""
    score.clear()
    arrange()
    score.sort(key=lambda h: h[0])
    hits = [h[:3] for h in score]
    assert not [p for p, n in Counter((a, r) for a, r, v in hits).items() if n > 1]
    (HERE / "hits.json").write_text("[\n" + ",\n".join(map(json.dumps, hits)) + "\n]\n")
    # The three landings stay on the original 135 BPM grid.
    for drop in (80, 176, 216):
        assert [t % 16 for t, r, v in hits if t // 16 == drop and r == "kick"] == list(BEAT)
    assert len(hits) == 4662
    print(len(score), "events", Counter(r for a, r, v in hits))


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


def load_banks():
    zones.clear()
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


@lru_cache(None)
def club():
    # Tune the body to F1. The pitch dives in 3 distinct stages, the first
    # overlapping a live beater, then a short punch, then a sustained floor.
    t = window(int(0.4 * SR))
    phase = tau * (
        43.65353 * t
        + 3.24 * (1 - np.exp(-t / 0.024))
        + 1.08 * (1 - np.exp(-t / 0.0036))
        + 0.68 * (1 - np.exp(-t / 0.00036))
    )
    core = np.sin(phase) + 0.235 * np.sin(2 * phase - 0.28) * np.exp(-t / 0.123)
    core += 0.135 * np.sin(3 * phase + 0.4) * np.exp(-t / 0.09)
    core += 0.052 * np.sin(5 * phase) * np.exp(-t / 0.062)
    core = np.tanh(core * (1.43 + 0.54 * np.exp(-t / 0.072)))
    env = np.exp(-np.maximum(t - 0.042, 0) / 0.148 - np.maximum(t - 0.14, 0) / 0.083)
    x = fade(core * env, 0.00021, 0.08) * np.ones((1, 2))
    beater = tilt(center(take(36, 0, 125, 3.08)), [1280, 10500], "bandpass")
    add(x, gain(decay(beater, 0.0009, 0.0062), 0.28, 0.009))
    knock = tilt(center(take(36, 0, 118, 0.53)), [288, 2400], "bandpass")
    add(x, gain(decay(knock, 0.002, 0.0078), 0.146, 0.014))
    x = tilt(x, 21)
    x = fade(sat(x * 1.32, 1.04), release=0.066)
    return gain(np.pad(x, ((0, 4 * U - len(x)), (0, 0))), 0.31623, 0.45)


@lru_cache(None)
def pulse(cut):
    full = club()
    if cut <= 0:
        return full
    y = tilt(full, 23 + 173 * cut**1.9)
    y = tilt(y, 17400 * 0.051**cut, "lowpass")
    return fade(decay(y, 0.038, 0.92 - 0.84 * cut)) * min(1, 0.918 / abs(y).max())


@lru_cache(None)
def percussion(role, i):
    if role == "ghost":
        y = tilt(take([14, 86, 38][i % 3], 1, 38 + (i * 5) % 30, 1.47), 253)
        return gain(decay(y, 0.012, 0.039), 0.15)
    if role == "shaker":
        group = (2, 5, 8, 11)[i % 4]
        y = take(70, group, 64 + i * 3, 0.5, "seed")
        y = eq(tilt(y, 4300), 8900, 1, -2.1)
        return pan(gain(y, 0.015), -0.44)
    if role == "tamb":
        y = take(54, (2, 5, 8)[i % 3], 73 + i * 3, 1.12, "ring")
        return pan(gain(tilt(y, 3800), 0.02), 0.45)
    if role == "rim":
        # Timbale-like shell click made from side stick and pitched rack tom.
        y = tilt(take(37, 1, 78 + i * 3, 1.26), 445)
        y = gain(decay(y, 0.005, 0.034), 0.089)
        shell = tilt(take(48, 4, 77 + i * 3, 6.12), 180)
        add(y, decay(gain(shell, 0.062), 0, 0.043))
        return gain(sat(y, 0.44), 0.090)
    raise ValueError(role)


def soften_peaks(kit):
    mask = abs(kit) > 0.735
    kit[mask] = np.sign(kit[mask]) * (0.735 + 0.233 * np.tanh((abs(kit[mask]) - 0.735) / 0.233))


def run(render):
    """Load the kit only for audio renders and write the two stereo stems."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--score", action="store_true", help="Only write hits.json")
    args = parser.parse_args()
    write_score()
    if args.score:
        return
    load_banks()
    kick = np.zeros((N, 2), np.float32)
    kit = np.zeros_like(kick)
    render(score, kick, kit)
    for name, y in (("kick", kick), ("kit", kit)):
        assert y.shape == (20330100, 2) and np.isfinite(y).all() and abs(y).max() < 1
        print(name, "RMS", db(rms(y)), "peak", db(abs(y).max()))
        for a, b in [
            (16, 24),
            (24, 32),
            (32, 48),
            (48, 62),
            (72, 76),
            (76, 79),
            (80, 96),
            (96, 112),
            (112, 120),
            (160, 168),
            (168, 172),
            (172, 176),
            (176, 192),
            (192, 208),
            (212, 216),
            (216, 232),
            (232, 248),
        ]:
            x = y[Z + B * a : Z + B * b]
            print(a, b, "RMS", db(rms(x)), "peak", db(abs(x).max()))
        wavfile.write(HERE / (name + ".wav"), SR, y)
