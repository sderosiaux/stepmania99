"""What Remains V2. Interpret the drum score with stick choices, damping and swells."""

import struct
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

import numpy as np
from part import score, write_hits
from scipy import signal
from scipy.io import wavfile

from piece import B, N, U, Z
from piece import sr as SR

HERE = Path(__file__).resolve().parent
write_hits()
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

rng = np.random.default_rng(100083)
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


def club():
    # A sharp attack, then a sustained G1. The last sample is 14.29 ms
    # ahead of the offbeat, giving the bass its own low-frequency window.
    t = window(round(0.2 * SR))
    phase = tau * (
        48.99943 * t
        + 2.46 * (1 - np.exp(-t / 0.0167))
        + 0.97 * (1 - np.exp(-t / 0.00235))
        + 0.63 * (1 - np.exp(-t / 0.00035))
    )
    dark = np.sin(phase) + 0.142 * np.sin(2 * phase - 0.4) * np.exp(-t / 0.145)
    dark += 0.162 * np.sin(3 * phase + 0.27) * np.exp(-t / 0.091)
    dark += 0.066 * np.sin(5 * phase - 0.13) * np.exp(-t / 0.051)
    body = np.tanh(dark * (1.46 + 0.52 * np.exp(-t / 0.056)))
    body *= np.exp(-np.maximum(t - 0.055, 0) / 0.148 - np.maximum(t - 0.128, 0) / 0.035)
    x = fade(body, 0.00013, 0.029) * np.ones((1, 2))
    snap = tilt(center(take(36, 0, 125, 4.65)), [1700, 13000], "bandpass")
    add(x, gain(decay(snap, 0.0015, 0.0048), 0.36, 0.009))
    knock = tilt(center(take(36, 0, 112, 1.65)), [375, 3100], "bandpass")
    add(x, gain(decay(knock, 0.0033, 0.0086), 0.208, 0.013))
    x = fade(sat(tilt(x, 20) * 1.45, 1.1), attack=0.000075, release=0.018)
    return gain(np.pad(x, ((0, 4 * U - len(x)), (0, 0))), 0.31623, 0.45)


full = club()


@lru_cache(None)
def pulse(cut):
    if cut <= 0:
        return full
    y = tilt(full, 23 + 161 * cut**1.9)
    y = tilt(y, 17400 * 0.058**cut, "lowpass")
    return fade(decay(y, 0.038, 0.92 - 0.84 * cut)) * min(1, 0.918 / abs(y).max())


@lru_cache(None)
def plate(t60):
    # Diffuse late field following a few non-mirrored early reflections.
    t = window(round(t60 * SR))
    ir = rng.normal(size=(len(t), 2))
    ir *= np.clip((t - 0.022) / 0.032, 0, 1) * np.exp(-6.9078 * t / t60)
    for j, d in enumerate((0.014, 0.018, 0.022, 0.025, 0.028, 0.031, 0.039, 0.042)):
        ir[round(d * SR), j % 2] += 5.8 * (1 - 0.08 * j) * (-1 if j % 3 else 1)
    return tilt(ir, [325, 7500], "bandpass")


def room(x, t60, amount):
    # Normalize the return by energy, preserving the dynamic shape.
    y = signal.fftconvolve(x, plate(t60), axes=0)
    y *= amount * np.sqrt(np.sum(x * x) / np.sum(y * y))
    y[: len(x)] += x
    return fade(y)


@lru_cache(None)
def backbeat(i):
    x = np.zeros((int(0.34 * SR), 2))
    for j, (kind, g, pitch, p, d, v) in enumerate(
        (
            ("hand", 1, 0.32, -0.51, 0, 0.106),
            ("wide", 0, 2.05, 0.65, 0.0081, 0.105),
            ("wide", 0, 1.31, -0.19, 0.0169, 0.127),
        )
    ):
        y = take(39, g, 100 + (i * 5 + 7 * j) % 25, pitch, kind)
        y = eq(eq(tilt(y, 580), 1860, 1.15, -2.9), 5400, 0.78, 1.65)
        add(x, gain(pan(center(decay(y, 0.026, 0.074), 0.74), p), v), d)
    # Short, compressed centre in front of three wide claps.
    y = tilt(center(take(40, 1, 114 + 5 * (i % 3), 1.24), 0.32), 156)
    y = eq(eq(y, 205, 1.8, -2.5), 3470, 0.93, 4.8)
    add(x, gain(decay(y, 0.018, 0.069), 0.201))
    t = window(len(x))
    grain = tilt(center(rng.normal(size=x.shape), 0.62), [880, 9200], "bandpass")
    env = 0
    for d in (0, 0.008, 0.016, 0.024):
        env = env + (t >= d) * np.exp((d - t) / (0.004 if d < 0.024 else 0.046))
    add(x, gain(grain * env, 0.071))
    y = 0.61 * x + 0.54 * sat(3.15 * x, 0.41)
    return room(gain(fade(sat(y, 0.82)), 0.209), 0.86, 0.43)


@lru_cache(None)
def snare_roll(i, drag, velocity):
    # Alternate the two sticks and add short double strokes on the accents.
    x = take((14, 86, 38, 10, 14, 86)[i % 6], 1, velocity + (i * 5) % 13, 0.38)
    x = eq(eq(tilt(center(x, 0.42), 137), 192, 1.4, -2.2), 3970, 0.75, 4.2)
    x = gain(decay(x, 0.026, 0.086), 0.269)
    wire = tilt(take(40, 1, velocity + 5 + (i * 5) % 9, 0.72), 680)
    add(x, gain(decay(wire, 0.014, 0.052), 0.138), 0.0013)
    hand = tilt(take(39, 1, 108 + (i % 3) * 5, 1.12, "hand"), 1460)
    add(x, gain(decay(hand, 0.012, 0.024), 0.041), 0.004)
    if drag:
        y = tilt(center(take([38, 14, 86, 10][(i + 1) % 4], 1, 62 + (i * 5) % 17, 1.84), 0.42), 230)
        add(x, pan(gain(decay(y, 0.007, 0.025), 0.125), -0.43), 0.026)
        add(x, pan(gain(decay(wire, 0.011, 0.022), 0.077), 0.37), 0.046)
    return room(gain(fade(sat(x * 1.28, 1.05)), 0.254 if not drag else 0.266), 0.69, 0.33)


@lru_cache(None)
def offbeat(i):
    y = take((46, 94, 22, 18)[i % 4], (12, 13, 12, 13)[i % 4], 76 + ((i * 7) % 39), 0.17, length=0.51)
    y = eq(eq(tilt(y, 1880), 5050, 1.84, -2.25), 10750, 0.81, 2.35)
    y = gain(decay(center(y, 0.89), 0.048, 0.16), 0.070)
    # Alternate the opening angle of two pairs and let the brass ring.
    bite = tilt(take((42, 18)[i % 2], 8, 81 + i % 6 * 7, 0.5), 3800)
    add(y, gain(decay(center(bite, 0.66), 0.006, 0.020), 0.042, 0.026))
    return fade(gain(sat(y, 0.297), 0.072))


@lru_cache(None)
def top(i):
    v = 45 + (i * 13) % 66
    y = take((42, 18, 90, 44)[i % 4], 8 + (i % 3 == 1), v, 1.45, length=0.145)
    y = eq(tilt(center(y, 0.77), 2650), 12000, 0.87, -1.1)
    y = gain(decay(y, 0.006, 0.032), 0.0202)
    return fade(gain(sat(y, 0.19), 0.021))


@lru_cache(None)
def tom(i, large, damp, dynamic):
    # Centre notes C3, G2, C2. Two distant players flank a closer stroke,
    # reinforced by a decaying resonant membrane on orchestral accents.
    j = i % 3
    pitch = (2.57, 2.79, 0.57)[j] - 0.32 * dynamic
    skins = ((24, 96, 48), (23, 95, 47), (19, 91, 43))[j]

    def skin(v, q):
        return take(skins[i // 3], 4 - j, v, pitch + q, length=1.04)

    y = eq(tilt(skin(36 + dynamic * 22 + i * 2, 0.0), 48), 2760, 0.8, 3.2)
    y = pan(center(y, 0.48), (-0.34, 0.29, 0.012)[j])
    if large:
        x = gain(y, 0.195)
        for d, p, v, q in ((0.013, -0.59, 89, -0.85), (0.021, 0.60, 107, 0.36)):
            far = tilt(skin(v, q), [119, 3600], "bandpass")
            add(x, pan(gain(center(far, 0.36), 0.092), p), d)
        t = window(len(x))
        phase = tau * ((130.81, 98, 65.406)[j] * t + 0.85 * (1 - np.exp(-t / 0.047)))
        deep = (np.sin(phase) + 0.33 * np.sin(1.514 * phase) + 0.14 * np.sin(2.052 * phase)) * np.exp(-t / 0.205)
        add(x, gain(fade(deep, 0.004), 0.124))
        x = decay(x, 0.075, 0.39)
        if damp:
            x = decay(tilt(x, 2440, "lowpass"), 0.054, 0.185)
        x = gain(sat(x, 0.83), 0.225)
        return room(x, 1.64 if damp else 1.22, 0.5 if damp else 0.41)
    y = tilt(y, 85)
    return room(gain(sat(gain(decay(y, 0.032, 0.057 if damp else 0.091), 0.21), 0.66), 0.181), 0.63, 0.25)


@lru_cache(None)
def other(role, i):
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
    if role == "crash":
        y = take((49, 57)[i % 2], 5 + i % 2, 90 + 3 * i, -1.1, length=1.48)
        y = eq(tilt(y, 750), 4350, 0.9, -2.4)
        return gain(decay(y, 0.19, 0.87), 0.049)
    if role == "ride":
        y = take(53 if i == 0 else [51, 99, 107][i % 3], 7, 68 + 4 * i, 1.75, length=0.66)
        y = eq(tilt(y, 1130), 2870, 1, -1.8)
        return pan(gain(decay(y, 0.035, 0.249), 0.031), -0.25)
    raise ValueError(role)


# One breathing tempo around a locked dance kick. Drift is per player and
# phrase, so a weak stroke follows the same motion as its accidental.
touch_rng = np.random.default_rng(471)


def gesture(tick, role, i, roll):
    b, k = divmod(tick, 16)
    if role == "kick":
        return 0.0, 1.0
    if role == "reverse":
        return 0.0, 0.81
    if role in ("ride", "hat", "open", "shaker", "tamb"):
        hand = 0.65 if role in ("hat", "shaker") else -0.48
        slip = 0.0032 * np.sin(b * 0.79 + hand) + 0.0014 * np.sin(tick * 0.176 + hand)
        velocity = 1 + 0.068 * np.sin(b * 0.799 + hand) + touch_rng.normal(0, 0.051)
        if k % 2:
            slip += 0.0033 + 0.0015 * np.cos(b * 1.7)
        if role == "ride":
            slip -= 0.0021
        if role == "tamb":
            slip += 0.0029
        return slip + touch_rng.normal(0, 0.00119), velocity
    if role == "snare" and not roll:
        return 0.00085 + 0.0015 * np.cos(1.8 * b + 0.36 * k) + touch_rng.normal(0, 0.00055), 1 + touch_rng.normal(
            0, 0.019
        )
    if role in ("tom", "snare", "ghost"):
        feel = 0.0004 if k % 4 == 0 else 0.00117
        slip = feel * ((-0.59 if i % 2 else 0.77) + touch_rng.normal(0, 0.66))
        return slip, 1 + touch_rng.normal(0, 0.024)
    return touch_rng.normal(0, 0.0016), 1 + touch_rng.normal(0, 0.037)


kick = np.zeros((N, 2), np.float32)
kit = np.zeros_like(kick)


def render():
    count = Counter()
    for tick, role, v, p in score:
        b, k = divmod(tick, 16)
        i = count[role]
        count[role] += 1
        d = 0.0
        if role == "kick":
            y = pulse(round(p.get("cut", 0), 3))
        elif role == "snare":
            if p.get("roll"):
                # Crescendo through actual velocity layers. Less upward
                # transposition keeps the drum's shell and stick recognizable.
                touch = int(np.clip(round(v * 6), 1, 6))
                stroke = snare_roll(i % 12, p.get("drag", False), 28 + 14 * touch)
                y = pan(shift(stroke, 0.56 * p.get("pitch", 0.0)), 0.11 * (-1) ** i)
                if 68 <= b <= 70 or 144 <= b <= 149 or 190 <= b <= 191:
                    y = tilt(y, 3700 + 9000 * min(v, 1), "lowpass")
                d = 0.0005 + (0.0008 if k % 2 else 0)
            else:
                y = backbeat(i % 9) / 0.84
                if p.get("dark"):
                    y = tilt(y, 13000 - 11600 * p["dark"], "lowpass")
                d = 0.0011
        elif role == "open":
            y = pan(decay(offbeat(i % 19), 0.166 * p["length"], 0.046), p["pan"]) / 0.147
            d = 0.0005 + rng.uniform(0, 0.0011)
        elif role == "hat":
            y = pan(top(i % 15), p["pan"]) / 0.068
            d = (0.0036 if k % 2 else 0) + rng.uniform(0, 0.0017)
        elif role == "reverse":
            n = p["span"] * U
            y = tilt(other("crash", i % 8)[:n][::-1], 1760)
            y = fade(y * np.linspace(0, 1, n)[:, None] ** 1.5, 0.004, 0.003)
            y = y * (0.073 / rms(y[-U:]))
        elif role == "tom":
            y = tom(
                p["size"] + 3 * (i % 3),
                p.get("large", False),
                p.get("damp", False),
                int(np.clip(round(v * 3.45), 0, 3)),
            )
        elif role == "ride":
            y = other(role, 0 if p["bell"] else 1 + i % 10)
            d = 0.0014
        elif role == "crash":
            y = other(role, i % 8)
            if p.get("short"):
                y = decay(y, 0.064, 0.138)
            elif b in (103, 150, 184):
                y = tilt(y, 7250, "lowpass") * 0.81
        else:
            y = other(role, i % 12)
            if role == "rim":
                y = pan(y, p["pan"])
            if role in ("shaker", "tamb"):
                d = -0.007 if k % 2 else -0.011
            else:
                d = 0.0039 if k % 2 else 0.0006
            d += rng.uniform(-0.001, 0.002)
        offset, g = gesture(tick, role, i, p.get("roll", False))
        d += offset
        v *= g
        dest = kick if role == "kick" else kit
        n = Z + tick * U + round(d * SR)
        if b in (72, 152, 192) and k == 0:
            n = max(n, Z + tick * U)
        dest[n : n + len(y)] += v * y


render()
# Sustained gestures only. The charted accents stay in part.py.
# Two felt mallets alternate at independently drifting speed. Excite
# actual velocity layers at each pass and let the previous one ring.
mallet_rng = np.random.default_rng(1821)


@lru_cache(None)
def skin_tuning(note, group, velocity):
    # The pitch of the struck skin rises with force. Measure each layer
    # instead of pulling the roll almost a semitone sharp as it grows.
    x = take(note, group, velocity, length=1.04).mean(axis=1)[:16000]
    mag = abs(np.fft.rfft(x * np.hanning(len(x)), SR * 4))
    base = (np.argmax(mag[200:390]) + 200) / 4
    return 12 * np.log2(97.6 / base)


@lru_cache(80)
def mallet(material, hand, colour, layer):
    v = 19 + layer * 14 + hand * 5
    if material == "bronze":
        n = (97, 105)[hand]
        x = take(n, 5 + hand, v, -1.88 + 0.31 * colour, length=1.53)
        x = tilt(x, [745, 3800 + layer * 1360], "bandpass")
        # A soft mallet picks up the body, not the brittle stick transient.
        x = fade(x, 0.073, 0.38)
        y = decay(x, 0.14, 0.52)
    else:
        # Rack tom recorded in dynamics from p to mf, moved into the G
        # below middle C. Low-passed floor tom supplies the lower partial.
        rack, floor = (23, 95)[hand], (19, 91)[hand]
        x = take(rack, 3, v, skin_tuning(rack, 3, v) + 0.065 * colour, length=1.05)
        x = tilt(x, [72, 402 + 132 * layer], "bandpass")
        z = take(floor, 2, v, skin_tuning(floor, 2, v) - 0.08 * colour, length=1.0)
        z = tilt(z, [88, 540 + 98 * layer], "bandpass")
        add(x, z * 0.51, 0.017)
        y = decay(fade(x, 0.026, 0.16), 0.093, 0.224)
    return pan(center(gain(y, 0.065, 0.29), 0.90 if material == "bronze" else 0.47), (-0.41, 0.32)[hand])


def bow(material, start, apex, db_peak, side=0, open_end=0.07):
    # Crescendi are continuous below the rests. Their actual maximum
    # precedes the landing slightly so a struck crash can take over.
    n = round(B * (apex - start))
    offset = Z + round(start * B)
    t = 0.0
    i = 0
    dur = n / SR
    x = np.zeros((n + 2 * SR, 2))
    while t < dur - open_end:
        hand = i % 2
        r = t / dur
        weight = np.sin(np.clip(r * 0.5, 0, 0.5) * np.pi) ** 1.72
        v = weight * (0.84 + 0.15 * hand) * mallet_rng.uniform(0.84, 1.17)
        layer = int(np.clip(round(1.1 + v * 4 + mallet_rng.uniform(-1, 1)), 0, 5))
        y = mallet(material, hand, int(mallet_rng.integers(-2, 3)), layer)
        add(x, pan(y, side) * v, t)
        period = 0.095 - 0.033 * r if material == "bronze" else 0.123 - 0.041 * r
        t += period * (0.927 if hand else 1.073) * mallet_rng.uniform(0.935, 1.065)
        i += 1
    # Keep a slow dynamic arc in the roll and smooth out low-mode beating.
    knots = np.arange(0, len(x), U)
    level = np.array([rms(x[max(0, k - 2 * U) : k + 2 * U]) for k in knots])
    g = max(level) * 0.185
    contour = (g / (level + g)) ** 0.56
    x *= np.interp(np.arange(len(x)), knots, contour)[:, None]
    x = room(fade(x, 0.104, 0.21), 2.15, 0.51)
    scale = max(rms(x[k : k + U * 2]) for k in range(0, n + 3 * U, U))
    kit[offset : offset + len(x)] += x * (10 ** (db_peak / 20) / scale)


# Each exit has a different shape. Earlier rejoins get a shell roll,
# others only a light suspended cymbal. The three main lifts overlap
# their landings, instead of stopping the noise floor at the bar line.
for start, apex, level, side in [
    (13.6, 16.14, -37, -0.23),
    (22.6, 23.94, -39, 0.24),
    (29.8, 32.13, -32, 0.21),
    (46.6, 48.01, -36, -0.18),
    (61.6, 64.11, -31, 0.13),
    (66.4, 68.12, -35, -0.19),
    (69.25, 71.10, -31, 0.21),
    (71.04, 72.02, -28, -0.34),
    (86.25, 88.11, -34, 0.18),
    (93.75, 96.17, -34, 0.18),
    (101.63, 103.28, -37, -0.24),
    (126.43, 128.0, -43, 0.24),
    (133.65, 136.26, -40, -0.16),
    (141.7, 144.31, -33, 0.27),
    (146.43, 149.98, -31, 0.11),
    (150.18, 152.08, -27, -0.25),
    (165.5, 168.07, -32, 0.31),
    (181.45, 184.03, -35, 0.16),
    (187.4, 190.12, -35, -0.13),
    (189.75, 192.09, -29, 0.37),
    (198.5, 200.11, -32, -0.26),
    (205.63, 208.18, -33, 0.29),
    (213.25, 215.30, -40, -0.29),
]:
    bow("bronze", start, apex, level, side)
for start, apex, level in [
    (14.93, 15.99, -32),
    (30.81, 31.93, -34),
    (62.67, 63.95, -30),
    (71.12, 71.99, -29),
    (101.16, 102.81, -37),
    (134.8, 136.01, -35),
    (139.86, 140.93, -35),
    (142.79, 143.97, -32),
    (147.35, 149.99, -30),
    (150.48, 151.95, -29),
    (166.76, 167.91, -32),
    (188, 189.93, -32),
    (191.24, 191.96, -29),
    (214.08, 215.14, -39),
]:
    bow("skin", start, apex, level, -0.09, 0.137)

# Let the final crash dissolve underneath the next voice, with genuine
# decays of two sizes of cymbal instead of a trailing white-noise ramp.
for b, level, side in [(103, -36, -0.34), (150, -32, 0.26), (184, -34, -0.19), (215, -43, 0.33)]:
    src = take(105, 6, 96, -6.7, length=2.22)
    body = fade(tilt(src, [385, 8200], "bandpass"), 0.146, 0.39)
    body = room(gain(body, 10 ** (level / 20), 0.38), 2.55, 0.75)
    i = Z + b * B
    kit[i : i + len(body)] += pan(body, side)
mask = abs(kit) > 0.735
kit[mask] = np.sign(kit[mask]) * (0.735 + 0.233 * np.tanh((abs(kit[mask]) - 0.735) / 0.233))
for name, y in (("kick", kick), ("kit", kit)):
    assert np.isfinite(y).all() and abs(y).max() < 1
    assert not y[: Z + 12 * B].any() and not y[Z + 219 * B :].any()
    if name == "kick":
        assert not y[: Z + 20 * B].any() and not y[Z + 216 * B :].any()
        assert not y[Z + 151 * B : Z + 152 * B].any()
    else:
        for b in (16, 32, 64, 72, 96, 104, 136, 150, 152, 184, 190, 192, 208, 216):
            ticks = np.split(y[Z + b * B - 8 * U : Z + b * B + 4 * U], 12)
            print("bridge", b, *[round(db(rms(t))) for t in ticks])
            assert min(rms(t) for t in ticks) > 0.00005
    print(name, "RMS", db(rms(y)), "peak", db(abs(y).max()))
    for a, b in [
        (16, 20),
        (20, 24),
        (24, 32),
        (32, 48),
        (48, 62),
        (62, 64),
        (64, 68),
        (68, 71),
        (72, 88),
        (88, 96),
        (96, 104),
        (136, 144),
        (144, 150),
        (152, 168),
        (168, 184),
        (190, 192),
        (192, 208),
        (208, 216),
    ]:
        x = y[Z + B * a : Z + B * b]
        print(a, b, "RMS", db(rms(x)), "peak", db(abs(x).max()))
    wavfile.write(HERE / (name + ".wav"), SR, y)
