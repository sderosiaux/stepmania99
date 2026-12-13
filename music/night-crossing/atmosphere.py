"""Tempo-locked reprints of the performed voice and grand piano, dissolving into sea noise.
The two climbs and the last pickup each open a different register of the incoming theme.
"""

from synth import filt, norm, pi, rng, st, tau, time
from piece import B, N, U, Z, sr
import numpy as np
from scipy.io import wavfile


def read(path):
    return wavfile.read(path + ".wav", mmap=True)[1]


piano = read("piano")
voice = read("vocals/voice")
lead = read("lead")
bed = np.zeros((N, 2), "f")


def add(t, x):
    a = Z + round(t * U)
    i = max(0, a)
    j = min(N, a + len(x))
    if j > i:
        bed[i:j] += x[i - a : j - a]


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


def gust(tick, d, g, fall=False):
    s = time(round(U * d))
    r = s / s[-1]
    w = 1 - r if fall else r
    x = rng.standard_normal((len(s), 2)).astype("f")
    lo = filt(x, [590, 4400], "bandpass")
    hi = filt(x, [3500, 13900], "bandpass")
    e = w ** (3.35 if fall else 2.8) * np.clip(s / 0.018, 0, 1) * np.clip((s[-1] - s) / 0.03, 0, 1)
    woosh = lo * 0.73 + hi * (w**1.6)[:, None]
    add(tick, woosh * (e * g)[:, None])


def ghost(b, src, m, count, vol):
    n = round(U * count)
    x = src[Z + m * B : Z + m * B + n][::-1].copy()
    t = time(n)
    x = filt(x, [215, 5140], "bandpass")
    e = np.sin(0.5 * pi * t / t[-1]) ** 2 * np.clip((t[-1] - t) / 0.019, 0, 1)
    add(b * 16 - count, norm(x, vol) * e[:, None])


def bend(start, end, g, f0, octs=2.0, pan=0.3):
    n = round((end - start) * 16 * U)
    t = time(n)
    pos = t / t[-1]
    ph = tau * f0 * t[-1] / (np.log(2) * octs) * (2 ** (octs * pos) - 1)
    bend = np.sin(ph) + 0.24 * np.sin(2 * ph + 0.8) + 0.15 * np.sin(3 * ph + 0.36)
    w = pos**1.95 * np.minimum(1, t / 0.15) * np.minimum(1, (t[-1] - t) / 0.085)
    add(16 * start, st(g * w * bend, pan))


def tide(b, amp):
    t = time(3 * B)
    x = st(np.sin(tau * (37 * t + 0.75 * (1 - np.exp(-t / 0.055)))) + 0.18 * np.sin(tau * 74 * t), 0)
    add(16 * b, x * (amp * np.minimum(1, t / 0.104) * np.exp(-t / 0.74))[:, None])


# Residual outdoor sound limited to the edges of the record.
veil(-0.5, 23, 0.75)
veil(112, 32, 0.60)
veil(241, 17.2, 0.61)
for b, secs in [
    (0, 7),
    (16, 15),
    (32, 20),
    (40, 10),
    (48, 12),
    (56, 10),
    (64, 21),
    (72, 10),
    (80, 27),
    (88, 14),
    (96, 16),
    (104, 12),
    (112, 21),
    (120, 18),
    (136, 15),
    (144, 20),
    (152, 28),
    (160, 17),
    (168, 12),
    (176, 30),
    (184, 17),
    (192, 17),
    (200, 10),
    (208, 13),
    (216, 30),
    (224, 15),
    (232, 25),
    (240, 12),
    (248, 15),
]:
    strong = b in (32, 80, 112, 152, 176, 192, 216, 232)
    gust(b * 16, secs, 0.105 if strong else 0.05 if b != 120 else 0.021, True)
    if b > 0 and b not in (80, 176, 216, 120, 248):
        count = 29 if strong else 13
        gust(b * 16 - count, count, 0.074 if strong else 0.051)
for b in (64, 112, 208, 232):
    tide(b, 0.092)
for b, m, d, g in [
    (0, 0, 8, 0.033),
    (16, 8, 11, 0.029),
    (32, 56, 12, 0.047),
    (64, 144, 20, 0.041),
    (120, 120, 10, 0.019),
    (136, 144, 20, 0.021),
    (144, 145, 19, 0.045),
    (152, 144, 20, 0.051),
    (232, 0, 9, 0.043),
    (248, 248, 18, 0.034),
]:
    ghost(b, piano, m, d, g)
for b, m, d, g in [
    (8, 64, 29, 0.021),
    (48, 128, 24, 0.024),
    (64, 136, 18, 0.033),
    (128, 64, 26, 0.027),
    (152, 208, 19, 0.052),
    (168, 64, 26, 0.051),
    (208, 136, 18, 0.035),
    (248, 136, 21, 0.024),
]:
    ghost(b, voice, m, d, g)
for b in (80, 176, 216):
    second = b == 176
    end = b - 1 + (0.44 if second else 0.115)
    first = b - 7 if b != 216 else 212
    gust(first * 16, round((end - first) * 16), 0.16 if b != 80 else 0.13)
    bend(first, end, 0.064, 110, 3.0, -0.21)
    bend(b - 3, end, 0.038, 220, 3.0, 0.32)
    ghost(b, lead, b, 5.8 if second else 7.6, 0.046)
    # A short fall in the low-mid register glues the arrival to the kick without covering it.
    t = time(3 * U)
    x = np.sin(tau * (76 * t + 7.6 * (1 - np.exp(-t / 0.036))))
    add(b * 16, st(x * np.exp(-t / 0.095) * np.minimum(1, t / 0.005) * 0.095))
for b in (46, 54, 86, 94, 102, 110, 158, 166, 182, 190, 198, 206, 222, 230, 238):
    gust(16 * b + 12, 18, 0.049)
    if b in (110, 206, 230):
        bend(b + 0.5, b + 2, 0.052, 293.66, -2.0)
bed[: sr // 8] *= np.linspace(0, 1, sr // 8)[:, None]
bed[-2 * sr :] *= np.linspace(1, 0, sr * 2)[:, None]
wavfile.write("mist.wav", sr, bed)
print("Atmosphere peak", abs(bed).max())
