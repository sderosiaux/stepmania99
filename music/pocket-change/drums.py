"""Pocket Change acoustic drums. Local Logic instruments and original score only.
Each note selects a single EXS zone. Only the four full-length stems are written.
"""

import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile
from scipy.ndimage import uniform_filter1d

SR = 44100
N = round(32.4 * SR)
HERE = Path(__file__).resolve().parent
score = Path("events.json")
events = json.loads(score.read_text())
base = Path("/Library/Application Support/Logic")
samples = base / "EXS Factory Samples" / "Drum Kit Designer Consolidated"
inst = base / "Sampler Instruments" / "03 Drums & Percussion" / "04 Drum Kit Designer"
zones = defaultdict(list)


def load(folder, patch):
    data = (inst / folder / "Stereo" / (patch + ".exs")).read_bytes()
    i = 0
    waves = []
    hits = []
    while i < len(data):
        size = struct.unpack_from("<I", data, i + 4)[0] + 84
        kind = data[i + 3]
        assert data[i + 16 : i + 20] == b"TBOS"
        if kind == 67:
            name = data[i + 20 : i + 84].split(b"\0")[0].decode()
            caf = next((samples / folder).rglob(name))
            with caf.open("rb") as f:
                header = f.read(4096)
            fmt = struct.unpack_from(">d4sIIIII", header, 20)
            assert fmt == (44100.0, b"lpcm", 0, 4, 1, 2, 16) and header[4080:4084] == b"data", fmt
            waves.append(np.memmap(caf, mode="r", dtype=">i2", offset=4096).reshape(-1, 2))
        elif kind == 65:
            hits.append(data[i + 84 : i + size])
        i += size
    for hit in hits:
        note = hit[1]
        group, wave = struct.unpack_from("<II", hit, 88)
        a, b = struct.unpack_from("<II", hit, 12)
        assert 0 <= a < b <= len(waves[wave])
        zones[note, group].append(((hit[9] + hit[10]) * 0.5, a, waves[wave][a:b]))


load("Drum Kit Designer", "SoCal Kit")
load("Drum Kit Designer Shaker", "AP v1 Shaker")
rng = np.random.default_rng(93547)
pick = rng.choice
rand = rng.uniform


def rms(x):
    return np.mean(x * x) ** 0.5


def db(x):
    return round(float(20 * np.log10(max(1e-10, x))), 2)


def eq(x, f, q, d):
    a = 10 ** (d / 40)
    w = 2 * np.pi * f / SR
    s = np.sin(w) / (2 * q)
    c = -2 * np.cos(w)
    return signal.lfilter([1 + s * a, c, 1 - s * a], [1 + s / a, c, 1 - s / a], x, axis=0)


def hp(x, f):
    return signal.sosfilt(signal.butter(2, f, fs=SR, btype="highpass", output="sos"), x, axis=0)


def tune(x, semitones):
    return signal.resample_poly(x, 100, round(100 * 2 ** (semitones / 12)), axis=0)


def width(x, k):
    return k * x + (1 - k) * x.mean(axis=1, keepdims=True)


def damp(x, start, release):
    return x * np.exp(np.minimum(0, start - np.arange(len(x)) / SR)[:, None] / release)


def ceiling(x, limit):
    return np.tanh(x / limit) * limit


stems = {key: np.zeros((N, 2)) for key in ["kick", "snare", "cymbals", "percussion"]}
recent = defaultdict(list)
attacks = defaultdict(list)
choices = defaultdict(set)


def strike(note, group, velocity):
    # Pick a nearby velocity layer without repeating a take.
    options = zones[note, group]
    pool = sorted(options, key=lambda t: abs(t[0] - velocity))
    prev = recent[note, group]
    level, a, y = next(t for t in pool if t[1] not in prev)
    prev.append(a)
    if len(prev) > min(2, len(pool) - 1):
        prev.pop(0)
    choices[role].add((note, group, a))
    y = y.astype(np.float64) / 32768
    # Remove the measured pre-roll. For shakers the score already anticipates
    # the pulse by 16 ms. Place the start of the swish here, not its peak.
    mono = np.max(abs(y), axis=1)
    if role == "shaker":
        energy = uniform_filter1d(mono**2, round(0.002 * SR))
        onset = np.argmax(energy > energy.max() * 0.018)
        lead = round(0.001 * SR)
    else:
        onset = np.argmax(mono > mono.max() * 0.05)
        lead = 7
    cut = max(0, onset - lead)
    attacks[role].append(cut * 1000 / SR)
    x = y[cut:]
    x[:lead] *= np.linspace(0, 1, lead)[:, None]
    return x


def place(x, level, knee, pan=0):
    x = x * (level / rms(x[:4410]))
    x = ceiling(x, knee)
    x *= np.sqrt([1 - pan, 1 + pan])
    start = round(hit["at"] * SR)
    x = x[: N - start]
    fade = min(len(x), round((0.215 if start + len(x) == N else 0.022) * SR))
    x[-fade:] *= np.linspace(1, 0, fade)[:, None]
    stems[hit["track"]][start : start + len(x)] += x


for hit in events:
    if hit["track"] not in stems:
        continue
    role = hit["role"]
    bar, k, v = hit["bar"], hit["tick"], hit["velocity"]
    stop = bar in (8, 9, 15)
    if role == "kick":
        velocity = rand(94, 115) if v == 1 else rand(73, 94)
        if k == 0 or bar == 16:
            velocity += 6
        x = width(strike(36, 0, velocity), 0.47)
        x = eq(eq(hp(x, 29), 335, 0.8, -3.0), 3300, 0.79, 3.2)
        x = damp(x, 0.067 if stop else 0.12, 0.044 if stop else 0.095)
        place(x, 0.154 * v * rand(0.97, 1.03), 0.67)
    elif role == "snare":
        # Backbeats alternate centre hits, off-centre hits and rimshots.
        rim = (k == 12 and bar in (1, 3, 5, 7, 9, 11, 13, 14)) or (stop and k in (6, 8)) or bar == 16
        note = 40 if rim else pick([14, 38, 86])
        velocity = rand(102, 123) if v >= 0.93 else rand(78, 94)
        x = tune(strike(note, 1, velocity), rand(1.13, 1.47))
        x = eq(eq(hp(x, 103), 194, 0.93, -2.6), 4350, 0.75, 3.8 if not rim else 1.9)
        x = damp(x, 0.075 if stop else 0.136, 0.06 if stop else 0.12)
        place(x, (0.142 if rim else 0.133) * v * rand(0.97, 1.04), 0.57, -0.035)
    elif role == "ghost":
        x = tune(strike(pick([14, 86, 82]), 1, v * 111 + rand(-9, 11)), 1.32)
        x = eq(eq(hp(x, 142), 198, 0.9, -4.5), 4400, 0.9, 3.1)
        x = damp(x, 0.038, 0.059)
        place(x, 0.109 * v * (0.86 if k == 5 else 1), 0.31, -0.05)
    elif role == "hat":
        if bar in (4, 5, 6, 7) and k % 2 == 0 and k <= 12 and (k != 0 or bar != 4):
            # Move the right hand to the ride for the bridge. Keep the
            # left-foot chick under the phrase and lift before the breaks.
            bell = (bar, k) in [(4, 8), (5, 0), (5, 8), (6, 8), (7, 0), (7, 8)]
            x = strike(pick([53, 101] if bell else [51, 99, 107]), 7, 56 + 57 * v + rand(-12, 8))
            x = width(hp(x, 490), 0.78)
            x = damp(x, 0.11, 0.155 if bar < 7 else 0.082)
            place(x, (0.036 if bell else 0.031) * v, 0.215, 0.08)
        else:
            if k % 2 and not stop:
                note = pick([18, 90, 44, 92])
                group = pick([8, 8, 9])
            elif v < 0.65 and not stop:
                note = pick([42, 18, 90])
                group = pick([8, 9, 9])
            else:
                note = pick([46, 22, 94, 42, 18])
                group = pick([9, 10, 10, 11]) if not stop else pick([8, 9])
            x = width(hp(strike(note, group, 40 + 74 * v + rand(-11, 11)), 530), 0.83)
            x = eq(x, 10700, 0.86, -2.3)
            x = damp(x, hit["gateSec"], 0.028 if k % 2 else 0.047)
            place(x, 0.031 * v**1.16 * rand(0.93, 1.06), 0.185, -0.065)
    elif role == "open":
        x = strike(pick([22, 46, 94]), pick([12, 13, 14]), rand(83, 115))
        x = width(eq(hp(x, 438), 9600, 0.95, -2.4), 0.86)
        x = damp(x, hit["gateSec"] - 0.016, 0.023)
        place(x, 0.0295 * v, 0.22, -0.068)
    elif role == "crash":
        note, group = (57, 6) if bar == 4 else (49, 5)
        x = width(hp(strike(note, group, 61 + 51 * v), 395), 0.82)
        x = damp(x, 0.19, 0.54 if bar == 16 else 0.293)
        place(x, 0.043 * v, 0.218, -0.11 if bar == 4 else 0.105)
    elif role == "shaker":
        # Alternate forward and reverse strokes. Group selects direction,
        # playing speed and accent in the sampler's shaker bank.
        group = (8 if k in (3, 11) else 2) if k % 4 == 3 else (5 if k > 1 else 11)
        x = width(hp(strike(70, group, 34 + v * 69 + rand(-10, 10)), 1550), 0.72)
        x = eq(x, 8950, 0.8, -2.1)
        place(x, 0.0145 * v * (1.1 if k % 4 == 3 else 0.8), 0.11, -0.4)
    elif role == "tom":
        # The acoustic kit has four toms. Keep the descending contour and
        # stereo sweep, tuning up slightly to stay out of the bass register.
        if bar == 9:
            note, group, shift = {13: (48, 4, 5.22), 14: (47, 3, 5.58), 15: (43, 2, 5.7)}[k]
        else:
            note, group, shift = (48, 4, 4.6) if k == 13 else (47, 3, 3.47)
        x = tune(strike(note, group, 39 + v * 79 + rand(-6, 7)), shift)
        x = eq(hp(width(x, 0.78), 55), 3210, 1, 3.5)
        x = damp(x, 0.042, 0.079)
        place(x, 0.131 * v, 0.47)
    else:
        raise ValueError(role)

assert sum(map(len, attacks.values())) == 380
for name, delays in attacks.items():
    print(
        name,
        "hits",
        len(delays),
        "takes",
        len(choices[name]),
        "trim ms",
        np.round(np.percentile(delays, [0, 50, 100]), 3),
    )
for name, stem in stems.items():
    stem *= 0.81
    wavfile.write(HERE / (name + ".wav"), SR, stem.astype(np.float32))
    sr, y = wavfile.read(HERE / (name + ".wav"))
    assert y.shape == (1428840, 2) and sr == SR and y.dtype == np.float32 and np.isfinite(y).all()
    assert (y[: round(0.1199 * SR)] == 0).all() and np.max(abs(y)) < 1
    print(name, "rms", db(rms(y)), "peak", db(np.max(abs(y))))
mix = sum(stems.values())
assert np.max(abs(mix)) < 0.91
print("kit", "rms", db(rms(mix)), "peak", db(np.max(abs(mix))), "correlation", np.corrcoef(mix.T)[0, 1])
for bar, first, end in [(8, 9.5, 11.8), (9, 9.7, 10.9), (15, 11.8, 13.9)]:
    section = mix[round((1 + bar * 16 + first) * 0.12 * SR) : round((1 + bar * 16 + end) * 0.12 * SR)]
    print("stop", bar, db(rms(section)))
    assert db(rms(section)) < -56
