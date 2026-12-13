"""Measure each sung pitch, note-to-note level continuity, and boundaries."""

import numpy as np
from scipy.io import wavfile
from analyze import pitch
import json
from score import notes, groups
from piece import B, N, U, Z, sr, sec

fs, x = wavfile.read("voice.wav", mmap=True)
assert fs == sr and x.shape == (N, 2) and x.dtype == np.float32
assert np.isfinite(x).all() and np.max(np.abs(x)) < 1 and (x[:, 0] == x[:, 1]).all()
assert json.load(open("voice.json")) == notes
x = x[:, 0]


def db(y):
    return 10 * np.log10(1e-14 + np.mean(y**2))


def per(t, dt):
    return x[int(t * fs) : int((t + dt) * fs)]


errors = []
jumps = []
gaps = []
last = 0
for title, a, b, g, lines in groups:
    assert not x[last : Z + a * B].any()
    y = x[Z + a * B : Z + b * B]
    last = Z + b * B
    print(title, "section %.1f, peak %.1f, first-last %.6g %.6g" % (db(y), db(abs(y).max()), y[0], y[-1]))
    for ln in lines:
        for i, (t, p, d, v) in enumerate(ln):
            begin = sec(t)
            dur = d * U / fs
            samples = np.linspace(
                begin + min(0.135, dur * 0.44), begin + dur - min(0.134, dur * 0.39), max(2, int(dur / 0.05))
            )
            f = np.array([pitch(per(t0 - 0.030, 0.060), fs) for t0 in samples])
            err = 100 * (f - p)
            errors.append([t, p, np.median(err), np.std(err), np.max(abs(err))])
            if abs(np.median(err)) > 15 or np.max(abs(err)) > 42:
                print("  pitch?", t // 16, t % 16, p, np.round(err, 0))
            if i:
                r = [db(per(begin - 0.130 + j * 0.01, 0.014)) for j in range(24)]
                gaps.append([t, p, min(r) - np.median(r), max(r) - np.median(r)])
                if min(r) < np.median(r) - 6 or max(r) > np.median(r) + 6:
                    print("  transition?", t // 16, t % 16, p, np.round(r, 1))
            y = per(begin - 0.046, dur + 0.13)
            jumps.append([t, p, 20 * np.log10(np.max(abs(np.diff(y))))])
print(
    "Largest pitch deviations in cents (abs median, avg abs median, max SD, max instantaneous)",
    np.max(abs(np.array(errors)[:, 2])),
    np.mean(abs(np.array(errors)[:, 2])),
    np.max(np.array(errors)[:, 3]),
    np.max(np.array(errors)[:, 4]),
)
print(
    "Largest transition drop and rise dB in 14ms windows",
    np.min(np.array(gaps)[:, 2]),
    np.max(np.array(gaps)[:, 3]),
)
print("largest single sample step dBFS", max(jumps, key=lambda row: row[2]))
assert not x[last:].any()
