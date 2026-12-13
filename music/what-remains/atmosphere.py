"""Evolving harmonic tails made from the instruments about to enter.
One spectral halo grows out of the closing pitch, another anticipates the next downbeat."""

import numpy as np
from instrument import bus, level, ramp, store, timed
from numpy import pi
from scipy import signal
from scipy.io import wavfile

from piece import B, N, U, Z, sr

rng = np.random.default_rng(5238)


def filt(x, c, k, order=2):
    return signal.sosfilt(signal.butter(order, c, btype=k, output="sos", fs=sr), x, axis=0)


def read(path):
    return wavfile.read(path + ".wav", mmap=True)[1]


bows = read("strings/strings")
voice = read("choir")
piano = read("acoustic/piano")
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


for knot in [
    (bows, 15.35, 15.9, 1.62, 1.1, 0.016, 0),
    (piano, 28.12, 28.0, 1.23, 0.87, 0.017, 1),
    (bows, 32.31, 32, 0.86, 1.75, 0.022, 1),
    (piano, 48.14, 48.0, 0.91, 1.79, 0.022, 0),
    (voice, 62.42, 63.72, 2.29, 0.94, 0.042, 0),
    (bows, 71.22, 71.51, 1.72, 0.8, 0.042, 1),
    (piano, 72.03, 72.42, 0.69, 2.4, 0.039, 1),
    (voice, 94.31, 95.16, 1.67, 1.56, 0.02, 0),
    (bows, 103.09, 103, 1.06, 2.28, 0.017, 0),
    (piano, 112.28, 112.18, 1.5, 1.71, 0.016, 1),
    (voice, 127.46, 127.23, 1.16, 1.89, 0.024, 0),
    (bows, 135.13, 135.0, 0.86, 1.82, 0.026, 0),
    (bows, 142.82, 143.6, 0.89, 0.74, 0.031, 1),
    (voice, 149.26, 149.55, 2.7, 1.06, 0.031, 1),
    (bows, 151.07, 151.49, 1.46, 1.12, 0.037, 1),
    (piano, 152.12, 152.51, 0.78, 2.35, 0.052, 1),
    (voice, 167.28, 167.58, 1.08, 1.11, 0.037, 1),
    (bows, 175.11, 175.5, 0.88, 1.41, 0.031, 1),
    (voice, 183.18, 183.52, 1.32, 1.09, 0.027, 0),
    (piano, 184.25, 184.34, 1.11, 1.71, 0.021, 1),
    (voice, 191.27, 191.64, 1.84, 0.94, 0.049, 1),
    (bows, 192.11, 192.34, 0.76, 2.4, 0.047, 1),
    (bows, 207.18, 207.61, 1.18, 1.1, 0.031, 1),
    (voice, 208.43, 208.17, 0.77, 2.05, 0.022, 0),
    (piano, 214.18, 214.0, 0.91, 2.61, 0.014, 0),
    (bows, 223.02, 223.18, 1.28, 2.24, 0.013, 0),
]:
    halo(*knot)
# Broadband movement through a swell, rather than identical white-noise accents on each eighth bar.
for peak, before, after, g in [
    (24, 2, 1, 0.027),
    (32, 4, 2, 0.051),
    (48, 2.3, 1.3, 0.032),
    (64, 1.8, 0.85, 0.039),
    (71.92, 4.2, 3, 0.079),
    (87.97, 1.67, 2, 0.034),
    (96, 2, 3, 0.041),
    (147.9, 6, 1.8, 0.039),
    (151.97, 1.7, 3.76, 0.078),
    (168, 2, 3, 0.044),
    (183.94, 2.4, 1.94, 0.03),
    (191.98, 2.8, 3.5, 0.084),
    (208, 2, 3, 0.041),
]:
    n = round((before + after) * B)
    t = timed(n)
    a = ramp(t / (before * B / sr)) * ramp((t[-1] - t) / (after * B / sr))
    y = rng.standard_normal((n, 2))
    z = filt(y, [900, 4090], "bandpass") * 0.71 + filt(y, [5600, 14100], "bandpass") * a[:, None]
    add((peak - before) * 16, z * (a**2.65 * g)[:, None])
for b in (32, 72, 152, 192):
    t = timed(B)
    freq = 65.406
    y = np.sin(2 * pi * (freq * t + 2.68 * (1 - np.exp(-t / 0.021))))
    add(b * 16, (0.108 * y * np.exp(-t / 0.271) * ramp(t / 0.016) * ramp((t[-1] - t) / 0.05))[:, None])
store("mist", bed)
