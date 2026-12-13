"""SUNSHOWER — extended arrangement, 224 bars, 140 BPM. Tick = a sixteenth note."""

import json
from pathlib import Path

import numpy as np
from ensemble import B, U, filt, hz, pi, pulse, q, release, rms, sr, st, synth
from scipy.io import wavfile
from steinway import note

from themes import answer, flight, hook

rng = np.random.default_rng(4458)
Z = 4 * U
N = Z + B * 224 + 4 * sr
keys = []
BUS = {n: np.zeros((N, 2), "f") for n in ["bass", "chords", "arp", "lead", "shimmer", "fx"]}


def put(bus, b, k, arr, g, p=0):
    start = Z + b * B + round(k * U)
    n = min(N - start, len(arr))
    if n <= 0 or start < 0:
        raise ValueError((b, k, n, start))
    mag = np.sqrt([1 - p, 1 + p]) * g
    BUS[bus][start : start + n] += arr[:n] * mag


def pno(b, k, m, d, v, g=1, lag=0, rel=0.064):
    keys.append([b, k, m, d, v, g, lag, rel])


def syn(b, k, m, d, g, patch, track="lead", pan=0):
    put(track, b, k, synth(m, d, patch, (b * 3 + m + int(k)) % 3), g, pan)


D = (38, [50, 57, 61, 64, 69])
E = (40, [52, 59, 64, 68, 73])
F = (30, [49, 54, 57, 61, 64, 68])
A = (33, [52, 57, 61, 64, 71])
Bm = (35, [50, 54, 59, 61, 66])
C = (37, [49, 56, 59, 64, 68])
Cs = (37, [49, 56, 61, 66, 68])
G = (32, [52, 56, 59, 64, 71])
DA = (33, [50, 57, 62, 64, 66])
# Keep central pitches distinct. Changes in the bass reframe the returning melody.
intro = [D, E, F, C, D, A, Bm, Cs]
night = [F, F, D, D, A, A, E, Cs]
drive = [F, D, A, E, F, D, Bm, Cs]
day = [D, E, F, C, D, A, Bm, E]
resolve = [F, D, A, G, Bm, D, E, Cs]
uplift = [D, E, F, C, D, E, A, E]


def phrase(b):
    if b < 8:
        return intro[b % 8]
    if b < 16:
        return night[b % 8]
    if b < 32:
        return drive[b % 8]
    if b < 56:
        return day[b % 8]
    if b < 64:
        return [D, D, E, E, F, D, E, Cs][b % 8]
    if b < 88:
        return day[b % 8]
    if b < 96:
        return resolve[b % 8]
    if b < 144:
        return [D, E, F, C][b % 4]
    if b < 160:
        return resolve[b % 8]
    if b < 168:
        return [D, D, E, E, F, D, E, Cs][b % 8]
    if b < 184:
        return uplift[b % 8]
    if b < 192:
        return day[b % 8]
    if b < 208:
        return drive[b % 8]
    return [D, E, F, C, D, A, Bm, Cs, F, D, A, E, Bm, D, Cs, F][b - 208]


def pad(b, g, patch="wash", end=15.6):
    r, ch = phrase(b)
    for j, m in enumerate(ch):
        syn(b, 0, m, end, g / np.sqrt(len(ch)) * (1.2 if j <= 1 else 0.98), patch, "chords", (-1) ** j * 0.38)


def floor(b, r, amp, pattern="roll"):
    if pattern == "long":
        t = np.arange(round(1.8 * sr)) / sr
        fund = np.sin(2 * pi * hz(r) * t) + 0.21 * np.sin(4 * pi * hz(r) * t)
        y = fund * (1 - np.exp(-t / 0.060)) * release(t, 1.51, 0.11)
        put("bass", b, 0, st(y), amp)
        return
    for a in range(0, 16, 4):
        if pattern == "start" and a == 12:
            continue
        for i in [2] if pattern in ("bounce", "start") else [1, 2, 3]:
            if b % 8 == 7 and a == 12 and i in (1, 3):
                continue
            m = r + (12 if i == 3 and (a == 4 or a == 12) else 0)
            g = amp * {1: 0.47, 2: 1.0, 3: 0.62}[i]
            if m > 44:
                g *= 0.77
            put("bass", b, a + i, pulse(m, (a + b + i) % 3), g)


def keybed(b, g, wide=False):
    r, ch = phrase(b)
    if b != 223:
        pno(b, 0, r + 12, 10.6, 57, g * 0.84)  # dedicated long final note
    for i, m in enumerate(ch[:4]):
        if m == r + 12:
            continue  # the left hand already holds this key
        pno(b, 0, m, 7.4 if wide else 4, 56 + i * 3, g * 0.63, lag=0.004 + i * 0.005, rel=0.119)
    if wide:
        for k, m in [(7, ch[2]), (10, ch[3]), (14, ch[2])]:
            pno(b, k, m, 3, 48, g * 0.43, 0.012)


def arp(b, g, mode=0):
    r, ch = phrase(b)
    # Four recognisable pulses. Change the answer, then bring back the opening.
    idx = [0, 2, 3, 2, 0, 2, 3, 4, 1, 2, 3, 2, 1, 0, 2, 3]
    if b % 4 == 3:
        idx[-6:] = [4, 3, 2, 3, 2, 1]
    if b % 4 == 1:
        idx[4:8] = [1, 2, 4, 3]
    for k, h in enumerate(idx):
        if mode == 0 and k not in (0, 3, 6, 10, 14):
            continue
        if mode == 1 and k not in (0, 2, 3, 5, 6, 9, 10, 12, 14):
            continue
        if mode == 3 and k % 2 == 0:
            continue
        m = ch[h] + (12 if h < 2 or mode == 3 else 0)
        if mode == 3 and k % 8 == 3:
            m += 0 if m > 78 else 7
        accent = 1 if k in (0, 3, 6, 10, 14) else 0.64
        syn(b, k, m, 1.28 if mode == 0 else 0.8, g * accent, "prism", "arp", (-1 if k % 4 < 2 else 1) * 0.53)


# Theme B floats across the starts of bars. Its tail changes in the second half.
def melody(b, phrase_, morph, octave=0, line=None):
    if line is None:
        line = phrase_[b % len(phrase_)]
    for k, m, d in line:
        m += octave
        vel = (77 if k in (0, 6, 11) else 67) + rng.integers(-4, 4)
        if morph in ("piano", "both", "final", "close"):
            pno(
                b,
                k,
                m,
                d + 0.28,
                int(vel if morph != "close" else vel - 15),
                1.29 if morph == "piano" else 1.02,
                lag=0.001,
                rel=0.115 if d >= 3 else 0.073,
            )
        if morph != "piano" and morph != "close":
            g = {"both": 0.67, "glass": 0.90, "full": 1.22, "final": 1.24}[morph]
            syn(b, k, m, d, g, "prism" if morph in ("glass", "both") else "light")
            if morph in ("final", "full"):
                syn(b, k, m - 12, d, 0.56, "light", "shimmer", -0.15)
                syn(b, k, m + 12, d, 0.127, "light", "shimmer", 0.27)


def gate(b):
    lo, ch = phrase(b)
    for ix, k in enumerate([0, 6]):
        dur = 4 if not ix else 5
        for j, m in enumerate(ch):
            syn(b, k, m, dur, 0.575, "gate", "chords", (-1) ** j * 0.46)
        pno(b, k, lo + 12, dur, 83, 1.13, rel=0.027)
        pno(b, k, ch[-1] + (0 if ix == 0 else 12), dur, 83, 1.0, rel=0.029)
        t = np.arange(dur * U) / sr
        put(
            "bass",
            b,
            k,
            st(np.sin(2 * pi * hz(lo) * t) * np.clip(t / 0.007, 0, 1) * np.clip((t[-1] - t) / 0.024, 0, 1)),
            0.26,
        )
    for k, m in zip([12, 14], ([78, 76] if b % 2 == 0 else [73, 71])):
        pno(b, k, m, 1.1, 77, 1.1)
        syn(b, k, m, 1.2, 0.6, "prism")


# Phrase map. The six-note signature is deliberately withheld until the second half.
def play(b):
    r, ch = phrase(b)
    j = b % 8
    if b < 8:
        pad(b, 0.31 + 0.047 * b)
        if b in [0, 2, 4, 6]:
            floor(b, r, 0.135, "long")
        if b % 4 == 0:
            melody(b, hook, "close", line=hook[0][:3])
        elif b % 4 == 1:
            melody(b, hook, "close", line=hook[1][-3:])
        elif b % 4 == 2:
            melody(b, hook, "close", line=[(0, 69, 7.6), (10, 73, 4.6)])
        else:
            melody(b, hook, "close", line=[(3, 68, 5.7), (10, 64 if b == 3 else 66, 3)])
        if b >= 6:
            arp(b, 0.27, 0)
    elif b < 16:
        pad(b, 0.52)
        floor(b, r, 0.59, "bounce")
        arp(b, 0.435 + 0.046 * j, 0)
        if j in (0, 2, 4, 6):
            keybed(b, 0.78)
        if j >= 4:
            syn(b, 6, ch[-1], 3, 0.48, "veil")
            syn(b, 10, ch[3], 2, 0.56, "veil")
    elif b < 32:
        pad(b, 0.53 if b < 24 else 0.79)
        floor(b, r, 0.91 if b < 24 else 1.02)
        arp(b, 0.71 if b < 24 else 0.79, 1 if b < 24 else 2)
        for k, m in zip((0, 6, 10), [ch[2], ch[3], ch[-1]]):
            syn(b, k, m, 2.7, 0.73, "prism")
        if b >= 24:
            keybed(b, 0.62)
        if j == 7:
            pno(b, 12, 68, 1.6, 74)
            pno(b, 14, 71, 1.7, 72)
    elif b < 48:
        floor(b, r, 0.91 if b >= 40 else 0.74, "roll" if b >= 40 else "bounce")
        pad(b, 0.66)
        keybed(b, 0.67)
        melody(b, answer, "piano" if b < 40 else "both")
        arp(b, 0.34 if b < 40 else 0.45, 0 if b < 40 else 1)
    elif b < 56:
        pad(b, 0.71)
        floor(b, r, 0.92 if j < 4 else 0.78, "roll" if j < 4 else "bounce")
        arp(b, 0.76, 2)
        for k, d, m in [(0, 6, ch[-1]), (6, 4, ch[3]), (10, 5, ch[2])]:
            syn(b, k, m, d, 0.83, "veil")
    elif b < 60 or 160 <= b < 164:
        gate(b)
    elif 60 <= b < 64 or 164 <= b < 168:
        i = b - 60 if b < 64 else b - 164
        if i < 3:
            pad(b, 0.76)
            seq = [61, 64, 66, 68, 69, 71, 73, 76, 78, 80, 81, 83, 85, 88, 90, 92]
            starts = range(0, 16, 4 if i == 0 and b < 64 else 2 if i <= 1 else 1)
            for k in starts:
                m = seq[k // 2] if i == 0 else seq[4 + k // 2] if i == 1 else seq[5 + (k % 8)]
                if i == 2 and k >= 8:
                    m += 5
                syn(b, k, m, 1.18, 0.67 if i < 2 else 0.56, "prism")
                if k % 2 == 0:
                    pno(b, k, m, 1.55, 68, 1.0)
        else:
            for i, k in enumerate([0] if b < 64 else [0, 3, 6, 8]):
                for v in [49, 56, 61, 68]:
                    syn(b, k, v, 3 if b < 64 else 1.33, 0.69, "gate", "chords")
                pno(b, k, [80, 78, 76, 73][i], 3 if b < 64 else 1.3, 90, 1.3, 0.001, 0.028)
    elif 64 <= b < 88 or 184 <= b < 192:
        strong = b >= 184
        pad(b, 0.925, "wash" if not strong else "veil")
        floor(b, r, 1.09)
        melody(b, answer, "full" if b < 72 else "final")
        arp(b, 0.48 if b < 72 else 0.63, 1 if b < 72 else 2)
        if b >= 80:
            for k, m in zip([2, 5, 8, 13], [ch[1], ch[3], ch[2], ch[4]]):
                pno(b, k, m, 1.46, 74, 0.91, 0.004)
            for k in (2, 6, 10, 14):
                for m in ch[:3]:
                    syn(b, k, m, 1.45, 0.36, "gate", "shimmer")
    elif 88 <= b < 96:
        if b < 95:
            pad(b, 0.61)
            floor(b, r, 0.84 if b < 92 else 0.62, "roll" if b < 92 else "bounce")
            arp(b, 0.63 - 0.05 * j, 1 if b < 92 else 0)
            keybed(b, 0.83, True)
            if j % 2 == 0:
                pno(b, 6, ch[-1] + 12, 6, 67, 0.91)
        else:
            pno(b, 0, 61, 7, 67)
            pno(b, 0, 49, 7, 66)
            syn(b, 0, 68, 6, 0.74, "veil")
    elif 128 <= b < 144:
        bar_index = b - 128
        if bar_index < 4:
            pno(b, 0, r + 12, 13.5, 57, 0.98)
            pno(b, 0, ch[1], 7, 53, 0.76, 0.011)
        if bar_index >= 12:
            for k in [2, 6, 10, 14]:
                for m in ch[0:3]:
                    syn(b, k, m, 1.54, 0.32, "gate", "shimmer", -0.21)
        if bar_index in (8, 9, 10):
            for k, d in [(0, 4), (6, 5)]:
                pno(b, k, r + 12, d - 0.14, 80, 1.19, 0, 0.021)
    elif 144 <= b < 160:
        pad(b, 1.03, "wash")
        floor(b, r, 1.11)
        arp(b, 0.49 if b < 152 else 0.69, 1 if b < 152 else 2)
        melody(b, flight, "final")
        if b >= 152:
            for k, m in [(2, ch[2]), (5, ch[3]), (9, ch[4]), (13, ch[2])]:
                pno(b, k, m, 1.33, 73, 0.86, 0.009)
            for k in (2, 6, 10, 14):
                for m in ch[0:3]:
                    syn(b, k, m, 1.41, 0.35, "gate", "shimmer")
    elif 168 <= b < 184:
        pad(b, 1.00, "wash")
        floor(b, r, 1.12)
        arp(b, 0.57, 2 if b >= 176 else 3)
        melody(b, hook, "final")
        for k in [2, 6, 10, 14]:
            for m in ch[:3]:
                syn(b, k, m, 1.54, 0.37, "gate", "shimmer", 0.24)
        if b >= 176:
            answer_notes = (
                [(0, 69, 5), (6, 73, 3.4), (10, 76, 5.4)]
                if j in [0, 2, 4, 6]
                else [(0, 76, 5), (6, 71, 3.4), (10, 68, 5)]
            )
            for k, m, d in answer_notes:
                syn(b, k, m - 12, d, 0.72, "light", "shimmer", -0.41)
    elif 192 <= b < 208:
        floor(b, r, 0.93 if b < 200 else 0.77, "roll" if b < 200 else "bounce")
        pad(b, 0.68)
        arp(b, 0.65, 2 if b < 200 else 1)
        if b < 200:
            for k, m in zip([0, 6, 10], [ch[2], ch[3], ch[4]]):
                syn(b, k, m, 2.9, 0.66, "prism")
        else:
            keybed(b, 0.87)
    elif b >= 208:
        if b < 216:
            pad(b, 0.52, end=14.0)
            if b < 212:
                floor(b, r, 0.64, "bounce")
            arp(b, 0.45 * (1 - j * 0.075), 0)
            melody(b, hook, "close", line=hook[j % 4][:3])
        else:
            # Coda answers the very first three notes and settles onto an open F-sharp.
            lines = [
                [(0, 73, 2.7), (3, 76, 2.65), (6, 78, 7.5)],
                [(2, 81, 3.1), (6, 78, 4.5), (12, 76, 3.5)],
                [(0, 73, 8), (10, 69, 5.7)],
                [(0, 71, 5.5), (6, 68, 7.5)],
                [(0, 66, 5.7), (6, 69, 3.3), (10, 71, 4.5)],
                [(0, 73, 10.7)],
                [(0, 68, 5), (6, 71, 2.6), (10, 73, 4.9)],
                [(0, 66, 12.5)],
            ]
            melody(b, None, "close", line=lines[j])
            keybed(b, 0.71 if j < 7 else 1.0, False)
            if b == 223:
                for m in [42, 49, 57, 61, 66, 73]:
                    syn(b, 0, m, 15, 0.17, "wash", "chords")
                pno(b, 0, 42, 15, 54, 1.1, rel=0.33)
                pno(b, 0, 73, 14, 53, 0.72, 0.009, 0.28)


for b in range(224):
    if not 96 <= b < 128:
        play(b)
for ev in json.loads((Path("proto") / "events.json").read_text()):
    k = ev["tick"]
    d = ev["duration_ticks"]
    if ev["part"] != "chime" or not 0 <= k < 256 or d < 1:
        continue
    m = ev["note"]
    g = 1.15 if k < 64 else 0.90 if k < 128 else 1.17 if k < 192 else 1.04
    pno(128 + k // 16, k % 16, m, d, 80 if k % 8 in (0, 6) else 72, g, rel=0.038 if 128 <= k < 192 else 0.094)
for part, bus, g in [
    ("pads", "chords", 0.79),
    ("bass", "bass", 1.14),
    ("chime", "shimmer", 0.60),
    ("theme", "lead", 0.92),
]:
    x = wavfile.read("proto/" + part + ".wav")[1][Z : Z + 16 * B].copy()
    x[-500:] *= np.linspace(1, 0, 500)[:, None]
    if part == "chime":
        x[: 4 * B] *= 0.53
    if part == "pads":
        x[: 4 * B] *= 0.66
    if part == "theme":
        x[12 * B :] *= 1.13
    put(bus, 128, 0, x, g)


# Long-band transition effects, derived from bends in the actual harmonies.
def gust(a, length, g, fall=False):
    t = np.arange(int(U * length)) / sr
    u = t / t[-1]
    z = rng.standard_normal((len(t), 2)).astype("f")
    z = filt(z, [1700, 11600], "bandpass")
    env = np.exp(-u * 4.6) if fall else u**2.4
    z *= ((np.minimum(1, t / 0.01) * np.minimum(1, (t[-1] - t) / 0.018)) * env)[:, None]
    put("fx", 0, a, z, g)


for b in (
    0,
    8,
    16,
    24,
    32,
    40,
    48,
    56,
    64,
    72,
    80,
    88,
    96,
    128,
    132,
    140,
    144,
    152,
    160,
    168,
    176,
    184,
    192,
    208,
    216,
):
    main = b in (16, 32, 64, 96, 140, 168, 192)
    gust(b * 16, 24 if main else 14, 0.109 if main else 0.058, True)
    if b:
        length = 29 if main else 12
        end = b * 16 - (12 if b == 64 else 7 if b == 168 else 4 if b in (96, 128) else 0)
        gust(end - length, length, 0.103 if main else 0.063)
for b in (0, 8, 32, 64, 96, 128, 140, 160, 168, 192, 216):
    dur = 4 if not b else 12
    # A reversed Steinway attack leads into the new phrase.
    y = note(73, dur * q, 73, 0.06)[: dur * U][::-1]
    y *= np.linspace(0.03, 0.53, len(y))[:, None]
    put("fx", b, -dur, y, 0.91)
for b in (60, 164):
    t = np.arange(44 * U) / sr
    phase = 2 * pi * hz(49) * len(t) / sr * (np.exp2(2 * t / t[-1]) - 1) / (2 * np.log(2))
    rise = st(np.sin(phase) + 0.41 * np.sin(phase * 2) + 0.25 * np.sin(phase * 3))
    rise *= (np.linspace(0, 1, len(t)) ** 2 * np.minimum(1, (t[-1] - t) / 0.08))[:, None]
    put("fx", b, 0, rise, 0.065)
for key, a in BUS.items():
    wavfile.write(key + ".wav", sr, a)
    print(key, round(20 * np.log10(rms(a)), 1), round(np.max(abs(a)), 2))

Path("keys.json").write_text(json.dumps(keys, default=float))
