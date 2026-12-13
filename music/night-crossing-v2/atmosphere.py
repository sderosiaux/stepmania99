"""Evolving harmonic tails made from the instruments about to enter.
One spectral halo grows out of the closing pitch, another anticipates the next downbeat."""

from instrument import bus, hz, level, pi, ramp, store, timed
from synth import time, norm
from piece import B, N, U, Z, chord, sr
from scipy import signal
from scipy.io import wavfile
import numpy as np

rng = np.random.default_rng(5238)


def filt(x, c, k, order=2):
    return signal.sosfilt(signal.butter(order, c, btype=k, output="sos", fs=sr), x, axis=0)


def read(path):
    return wavfile.read(path + ".wav", mmap=True)[1]


bows = read("strings/strings")
voice = read("vocals/voice")
piano = read("piano")
bed = bus()


def add(t, x):
    a = Z + round(t * U)
    i = max(0, a)
    j = min(N, a + len(x))
    if j > i:
        bed[i:j] += x[i - a : j - a]


def halo(source, original, arrive, before, after, g, bright):
    # Stretch a single bow or vowel in the spectral domain. Shared stereo phase
    # preserves the input's localisation. Propagate only harmonics of the source.
    loc = Z + round(B * original)
    start = arrive - before
    n = round((before + after) * B)
    fft = 16384
    hop = fft // 6
    window = np.hanning(fft)
    ret = np.zeros((n + fft, 2))
    for j in range(0, n, hop):
        k = loc + int(0.129 * sr * (np.sin(np.pi * j / n)))
        X = np.fft.rfft(source[k : k + fft] * window[:, None], axis=0)
        phase = rng.uniform(0, np.pi * 2, len(X))
        if bright:
            X[::2] *= 1.22
        ret[j : j + fft] += np.fft.irfft(X * np.exp(1j * phase)[:, None], axis=0) * window[:, None]
    ret = filt(ret[:n], [270 if bright else 189, 9850 if bright else 4120], "bandpass")
    env = ramp(np.arange(n) / (B * before)) * ramp(np.arange(n)[::-1] / (B * after))
    add(start * 16, g * ret / (level(ret) + 1e-7) * env[:, None])


def veil(start, bars, weight):
    n = round(bars * B)
    t = time(n)
    x = rng.standard_normal((n, 2)).astype("f")
    tone = filt(x, [325, 4950], "bandpass", 1)
    dark = filt(x, [105, 1090], "bandpass", 2)
    wash = 0.23 + 0.72 * (0.5 + 0.5 * np.sin(t * 1.1 + 0.64 * np.sin(t * 0.394))) ** 2
    e = np.minimum(1, t / 2.3) * np.minimum(1, (t[-1] - t) / 3.4)
    water = norm(tone * 0.41 + dark, 0.013)
    add(start * 16, water * (weight * wash * e)[:, None])


veil(-0.5, 25, 0.636)
veil(111, 33, 0.54)
veil(238, 20, 0.691)
# The next instrument enters as a diffuse reflection, then steps into focus.
# Preserve F and A across the two turns of the refrain.
for knot in [
    (piano, 0.11, 1.01, 1.47, 0.9, 0.013, 1),
    (voice, 9.34, 9.52, 2.34, 1.1, 0.017, 0),
    (bows, 15.64, 15.83, 1.1, 1.41, 0.024, 1),
    (piano, 28.16, 27.92, 0.78, 1.02, 0.013, 0),
    (bows, 32.32, 32, 0.81, 1.25, 0.027, 1),
    (piano, 48.03, 48, 0.848, 1.29, 0.024, 0),
    (voice, 64.07, 64.0, 2.67, 1.14, 0.036, 0),
    (voice, 70.68, 71.37, 1.29, 1.32, 0.034, 1),
    (piano, 79.14, 79.5, 1.18, 0.78, 0.035, 1),
    (bows, 80.05, 80.23, 0.78, 2.68, 0.042, 1),
    (piano, 96.11, 96.3, 0.83, 1.07, 0.024, 0),
    (voice, 113.34, 112.72, 1.26, 1.27, 0.026, 1),
    (piano, 120.15, 120.13, 0.84, 1.1, 0.012, 1),
    (voice, 128.23, 128.01, 1.16, 1.24, 0.017, 0),
    (voice, 136.11, 136.05, 1.3, 1.15, 0.021, 0),
    (voice, 142.98, 143.15, 1.34, 1.46, 0.026, 1),
    (piano, 144.1, 144.22, 1.07, 1.3, 0.025, 0),
    (bows, 152.22, 152.21, 1.21, 2.02, 0.032, 1),
    (bows, 160.82, 160.6, 1.61, 2.1, 0.018, 1),
    (piano, 168.03, 168.22, 1.52, 1.3, 0.032, 1),
    (bows, 174.46, 174.81, 1.89, 0.969, 0.039, 1),
    (piano, 175.49, 175.63, 1.16, 0.666, 0.032, 0),
    (bows, 176.14, 176.4, 1.01, 2.84, 0.046, 1),
    (voice, 193.5, 192.34, 1.09, 2.0, 0.038, 0),
    (voice, 208.09, 208.26, 1.87, 1.04, 0.031, 0),
    (voice, 211.38, 211.34, 1.13, 1.29, 0.019, 1),
    (piano, 215.39, 215.67, 1.0, 0.71, 0.032, 1),
    (bows, 216.22, 216.47, 1.09, 3.3, 0.045, 1),
    (voice, 228.28, 229.21, 1.41, 1.87, 0.023, 0),
    (piano, 240.12, 240.31, 1.84, 1.27, 0.02, 1),
    (voice, 248.01, 248.03, 1.81, 1.12, 0.023, 0),
    (piano, 255.31, 255.17, 0.75, 2.78, 0.016, 0),
]:
    halo(*knot)

for peak, before, after, g in [
    (24, 1.6, 1, 0.026),
    (32, 3, 2, 0.049),
    (48, 2.15, 1.26, 0.031),
    (63.91, 1.8, 1.65, 0.044),
    (72, 1.49, 1.71, 0.032),
    (79.91, 4.14, 3.16, 0.082),
    (95.96, 1.85, 2, 0.033),
    (111.88, 2.4, 3, 0.039),
    (151.84, 3.6, 3, 0.049),
    (168, 3.8, 2.23, 0.044),
    (175.96, 3.2, 3.16, 0.081),
    (192, 2.5, 2, 0.038),
    (207.86, 1.87, 2.14, 0.044),
    (215.85, 3.7, 3.51, 0.083),
    (232, 2.71, 2.2, 0.051),
    (240, 1.22, 2.52, 0.025),
]:
    n = round((before + after) * B)
    t = timed(n)
    a = ramp(t / (before * B / sr)) * ramp((t[-1] - t) / (after * B / sr))
    y = rng.standard_normal((n, 2))
    z = filt(y, [720, 4380], "bandpass") * 0.71 + filt(y, [5620, 14800], "bandpass") * a[:, None]
    add((peak - before) * 16, z * (a**2.65 * g)[:, None])
for b in (32, 64, 80, 112, 152, 176, 208, 216, 232):
    t = timed(2 * B)
    f = hz(chord(b)[0])
    y = np.sin(2 * pi * (f * t + 3.75 * (1 - np.exp(-t / 0.043))))
    add(b * 16, (0.119 * y * np.exp(-t / 0.33) * ramp(t / 0.02) * ramp((t[-1] - t) / 0.07))[:, None])
bed[-sr:] *= np.linspace(1.0, 0.0, sr)[:, None]
store("mist", bed)
