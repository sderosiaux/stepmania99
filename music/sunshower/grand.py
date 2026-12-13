"""Sunshower — piano performance. 48 kHz Salamander recordings by Alexander Holm (CC BY 3.0).
Hold the strings, release a shared pedal on a harmonic change, preserve acoustic stereo tails.
"""

import json
from collections import defaultdict
from functools import lru_cache
from math import pi
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import ndimage, signal
from scipy.io.wavfile import write

sr = 44100
U = 4725
B = 16 * U
Z = 4 * U
N = Z + B * 224 + sr * 4
step = U / sr
rng = np.random.default_rng(31740)


def db(x):
    return round(float(20 * np.log10(x.std() + 1e-12)), 1)


def gated(b):
    return 56 <= b < 60 or 136 <= b < 139 or 160 <= b < 164


def rolling(b):
    return b in (60, 61, 62, 139, 164, 165, 166)


def airy(b):
    return b < 8 or 88 <= b <= 131 or b >= 208


def score():
    v = []
    left = defaultdict(int)
    for b, k, m, d, vel, g, lag, rel in json.loads(Path("project/sun/keys.json").read_text()):
        # Chord tones emerge in a small roll below the accented right hand.
        low = g < 0.9 or m < 57
        if b == 223 and m == 42 and d < 12:
            continue
        delay = rng.normal(0.001, 0.0033)
        if low:
            j = left[b, k]
            left[b, k] += 1
            delay += -0.012 + j * 0.009 if b >= 216 else -0.007 + 0.0047 * j
        else:
            delay += 0.004 if airy(b) else 0.0015
        if b < 8 or b >= 208:
            vel -= 8 if b >= 216 else 5
            if not low:
                vel += 4 if k in (0, 6) else -2
        if 128 <= b < 132:
            vel -= 7
        if 132 <= b < 136 or 140 <= b < 144:
            vel -= 4
        if 32 <= b < 48 and not low:
            vel -= 4
        if 72 <= b < 88 or 144 <= b < 160 or 168 <= b < 192:
            if d < 1.55:
                g *= 0.81
        if low and airy(b):
            g *= 1.18
        if b >= 216 and low:
            g *= 1.23
        v.append((b * 16 + k, m, d * step, vel, g, delay))
    # The opening now has a quiet left hand. Let its fifth hang after the three treble notes.
    for b, (r, h) in enumerate([(38, 57), (40, 59), (42, 61), (37, 56), (38, 57), (45, 61), (35, 54), (37, 56)]):
        v.extend(
            [
                (b * 16, r, 1.43, 42 if b % 4 == 0 else 37, 0.72, -0.009),
                (b * 16 + (0 if b % 2 == 0 else 3), h, 0.84, 41, 0.65, 0.011),
            ]
        )
        if b in (0, 4):
            v.append((16 * b + 10, 64, 0.53, 35, 0.60, 0.014))
    for e in json.loads(Path("project/solo/events.json").read_text()):
        if e["part"] != "piano":
            continue
        k = e["tick"]
        b = k // 16 + 96
        # Delayed cadences breathe as a group. Don't randomise the beat or the chart.
        lag = (e["frame"] - k * U) / sr
        breath = 0.006 * np.sin(2 * pi * (k + 9) / 64) + (0.005 if k % 64 >= 57 else 0)
        low = e["voice"] == "left"
        vel = e["velocity"] - 2 + (2 if not low and k % 16 == 0 else 0)
        v.append((96 * 16 + k, e["midi"], e["gate"], vel, 0.82 if low else 1.06, lag + breath))
    merged = {}
    for t, m, d, vel, g, lag in v:
        if (t, m) in merged:
            _, _, od, ov, og, ol = merged[t, m]
            if ov * og > vel * g:
                vel, g, lag = ov, og, ol
            d = max(d, od)
        merged[t, m] = (t, m, d, vel, g, lag)
    return sorted(merged.values())


def release(t, m, gate):
    b = t // 16
    k = t % 16
    until = 16
    if b == 95 and m == 49:
        return 1.16, 0.205  # C-sharp through the change of room
    if b == 223:
        return 3.48, 0.48
    if b in (63, 95, 127, 167) or gated(b):
        return gate, 0.034 if b in (63, 167) or gated(b) else 0.16
    if rolling(b):
        lim = 2 if b in (62, 139, 166) else 4
        return max(gate, (lim - k % lim) * step), 0.068
    if b in (102, 110, 113, 119):
        if k < 8:
            until = 8
    if b in (7, 31, 47, 87, 135, 143, 159, 191, 207) and k < 12:
        until = 12
    # Re-pedal just after the next bass attack. The previously depressed keys decay together.
    catch = [0.058, 0.033, 0.047, 0.024, 0.053, 0.049, 0.038, 0.026][b % 8]
    hold = max(gate, (until - k) * step + catch)
    if airy(b):
        # Passing notes are partly cleared mid-phrase, the bass and held voices carry over it.
        if m >= 66 and gate < 0.28 and k <= 7:
            hold = min(hold, 0.71)
        return hold, 0.145 if m < 55 else 0.193
    return min(hold, 0.97 if m > 66 else 1.81), 0.127 if m < 66 else 0.102


def stemname(m):
    return ["C", "D#", "F#", "A"][(m % 12) // 3] + str(m // 12 - 1)


def inst(path):
    p = Path(path)
    return next(p.glob("*/samples"))


def f0(m):
    return 440 * 2 ** ((m - 69) / 12)


@lru_cache(None)
def record(root, layer):
    f = bank / (stemname(root) + "v" + str(layer) + ".flac")
    x, fs = sf.read(f, dtype="float32", frames=round(6.2 * 48000), always_2d=True)
    assert fs == 48000 and x.shape[1] == 2
    y = np.max(abs(x[:12000]), 1)
    base = np.max(y)
    pos = int(np.argmax(y > base * (0.113 if root > 47 else 0.081)))
    # Estimate the fundamental without removing the natural stretch of the instrument.
    n = 131072
    window = x[:42000] * np.hanning(min(42000, len(x)))[:, None]
    v = (abs(np.fft.rfft(window, n=n, axis=0)) ** 2).sum(1)
    i0 = f0(root) * n / fs
    estimates = []
    for h in range(1, 4):
        i, j = [round(factor * h * i0) for factor in (0.983, 1.017)]
        peak = i + np.argmax(v[i : j + 1])
        a, b, c = np.log(v[peak - 1 : peak + 2] + 1e-18)
        observed = (peak + 0.5 * (a - c) / (a - 2 * b + c)) / i0 / h
        estimates.append(1200 * np.log2(observed))
    cents = estimates[0] if abs(estimates[0] - estimates[1]) < 6 else np.median(estimates)
    return x, pos, float(cents)


@lru_cache(None)
def key(m, layer):
    r = 3 * round(m / 3)
    x, pos, cents = record(r, layer)
    lead = min(pos, round(0.011 * 48000))
    x = x[pos - lead :]
    retain = np.clip(cents, -4, 5)
    ratio = 48000 / sr * 2 ** ((m - r - (cents - retain) * 0.01) / 12)
    at = np.arange(0, len(x) - 2, ratio)
    y = np.stack([ndimage.map_coordinates(ch, at[None], order=3) for ch in x.T], 1)
    # Keep the two close microphone signals coherent when played back in mono.
    # Locate a nearby correlation maximum for each take without flipping a channel.
    left, r = y[:18522].T
    lag = np.arange(-132, 133)
    cross = signal.correlate(left, r, method="fft")[len(left) - 1 + lag] / np.sqrt((left @ left) * (r @ r))
    offset = int(lag[np.argmax(cross - 0.0017 * abs(lag))])
    if offset > 0:
        y[:-offset, 0] = y[offset:, 0].copy()
    elif offset < 0:
        y[:offset, 1] = y[-offset:, 1].copy()
    # A small slow gain correction between neighbouring recordings. Keep the natural attack.
    vel = (layer - 0.42) * 8
    ref = 0.154 * (vel / 72) ** 0.96
    y *= np.clip((ref / y[:7900].std()) ** 0.76, 0.47, 2.9)
    y[:66] *= np.sin(np.linspace(0, np.pi / 2, 66))[:, None] ** 2
    return y, round(lead / ratio), vel, retain


def render():
    notes = score()
    y = np.zeros((N, 2), "f")
    detail = []
    nextup = {}
    ends = {}
    for t, m, d, v, g, lag in reversed(notes):
        if m in nextup:
            ends[(t, m)] = nextup[m] - t
        nextup[m] = t
    for t, m, d, v, g, lag in notes:
        b = t // 16
        vel = np.clip(v + rng.normal(0, 2.2), 22, 104)
        layer = min(16, int(vel // 8) + 1)
        source, lead, ref, pitch = key(m, layer)
        stretch, rel = release(t, m, d)
        if (t, m) in ends:
            stretch = min(stretch, ends[t, m] * step - 0.012)
        assert stretch > 0, (t, m, stretch)
        if b == 223:
            stretch = max(stretch, 3.24)
        if b == 127:
            stretch = min(stretch, d + 0.08)
        # As the dampers land the vibrational energy dies gradually, with a quieter second slope.
        frame = int(Z + t * U + round(sr * np.clip(lag, -0.018, 0.019)) - lead)
        cnt = min(N - frame, len(source), round((stretch + rel * 7) * sr) + lead)
        tm = (np.arange(cnt) - lead) / sr
        u = np.maximum(0, tm - stretch) / rel
        damp = 0.919 * np.exp(-u) + 0.081 * np.exp(-u * 0.52)
        # Partial pedal for passages with several short neighbour notes.
        if m >= 65 and not gated(b) and not rolling(b) and b not in [63, 167, 223]:
            half = 0.22 if airy(b) else 0.37
            damp *= 1 - half * (1 - np.exp(-np.maximum(0, tm - d) / 0.109))
        amp = (vel / ref) ** 1.1 * (vel / 72) ** 0.135 * g
        if m < 43:
            amp *= 0.93
        tail = min(1450, cnt)
        damp[-tail:] *= np.linspace(1, 0, tail)
        y[frame : frame + cnt] += source[:cnt] * (amp * damp).astype("f")[:, None]
        detail.append(
            [
                int(t),
                m,
                round(d, 4),
                round(stretch, 4),
                layer,
                round(vel, 1),
                round((frame + lead - Z - t * U) * 1000 / sr, 2),
                round(float(pitch), 2),
            ]
        )
    y = signal.sosfilt(signal.butter(2, 32, "highpass", fs=sr, output="sos"), y, axis=0).astype("f")
    Path("performance.json").write_text(json.dumps(detail))
    write("grand.wav", sr, y)
    print("notes", len(notes), record.cache_info(), "peak", np.max(abs(y)), "overall", db(y))
    for b in [
        0,
        4,
        8,
        16,
        24,
        32,
        40,
        56,
        60,
        72,
        80,
        88,
        92,
        96,
        100,
        104,
        108,
        112,
        116,
        120,
        124,
        128,
        132,
        136,
        140,
        144,
        152,
        160,
        164,
        168,
        184,
        200,
        208,
        216,
        220,
    ]:
        x = y[Z + b * B : Z + (b + 4) * B]
        print(b, db(x), round(float(np.max(abs(x))), 2))


if __name__ == "__main__":
    bank = inst("sounds")
    render()
