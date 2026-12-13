"""Regression checks for sustain, unison merges, articulation gaps and final playback files."""

import json
import subprocess as sp
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io.wavfile import read

sr = 44100
U = 4725
B = U * 16
Z = 4 * U


def rms(x):
    return np.sqrt(np.mean(x * x))


def check(name, master, bars, tail, tests):
    pcm = sp.check_output(["ffmpeg", "-v", "error", "-i", name, "-f", "f32le", "-"])
    x = np.frombuffer(pcm, "<f4").reshape(-1, 2)
    assert x.shape == (Z + bars * B + tail * sr, 2)
    fs, y = read(master, mmap=True)
    assert x.shape == y.shape and fs == sr and abs(x).max() < 0.95 and np.isfinite(x).all()
    for b in tests:
        i = Z + B * b
        a = x[i : i + sr, 0]
        v = y[i : i + sr, 0]
        lag = np.argmax(signal.correlate(a, v, mode="full")) - len(v) + 1
        assert lag == 0 and np.corrcoef(a, v)[0, 1] > 0.97, (b, lag)
    assert rms(x[-1000:]) < 0.0002
    print(name, len(x) / sr, "seconds, peak", 20 * np.log10(np.max(abs(x))), "dBFS, sync matches WAV")
    return x


x = check(
    "music.ogg",
    "master.wav",
    224,
    4,
    [0, 8, 16, 32, 40, 56, 63, 64, 88, 96, 120, 128, 139, 140, 144, 160, 167, 168, 184, 192, 216, 223],
)


def section(b, n):
    return rms(x[Z + b * B : Z + (b + n) * B])


for m, a, b in [(63, 5, 12), (95, 10, 15), (127, 9, 14), (167, 10, 15)]:
    sound = rms(x[Z + B * m + a * U : Z + B * m + b * U])
    print(m, round(float(20 * np.log10(sound / section(m + 1, 1))), 1), "dB before entrance")
    assert sound < section(m + 1, 1) * 0.5
assert section(96, 8) < section(64, 8) * 0.47 and section(168, 8) > section(64, 8) * 1.025
data = np.array(json.loads(Path("performance.json").read_text()))
assert min(data[:, 3]) > 0 and max(abs(data[:, 6])) <= 20
assert len(set(map(tuple, data[:, :2]))) == len(data)
s = data[(data[:, 0] >= 96 * 16) & (data[:, 0] < 128 * 16)]
print("Piano", len(data), "Solo", len(s), "median key and pedal", np.median(s[:, 2:4], axis=0))
assert len(s) == 289 and np.median(s[:, 3]) > 1
p = read("piano.wav", mmap=True)[1]
for b in [0, 4, 32, 96, 100, 104, 112, 120, 128, 140, 208, 212, 216, 220]:
    assert np.corrcoef(p[Z + b * B : Z + (b + 4) * B].T)[0, 1] > 0.2
for b in [56, 57, 58, 59, 136, 137, 138, 160, 161, 162, 163]:
    for k in [0, 6]:
        j = Z + B * b + k * U
        assert rms(x[j + 4 * U + U // 2 : j + 6 * U]) < 0.68 * rms(x[j : j + 3 * U])
print("Sync, dynamics, dampers, mono, and gates checked")
