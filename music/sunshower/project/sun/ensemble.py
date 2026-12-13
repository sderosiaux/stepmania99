"""Sunshower • phase-spread synthesis and shared filters."""

from functools import lru_cache

import numpy as np
from scipy import signal

sr = 44100
U = 4725
B = 16 * U
q = U / sr
pi = np.pi


def hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def filt(x, c, k="lowpass", order=2):
    return signal.sosfilt(signal.butter(order, c, btype=k, fs=sr, output="sos"), x, axis=0).astype("f")


def st(v, p=0):
    return v[:, None] * np.sqrt([1 - p, 1 + p])


def rms(x):
    return np.sqrt(np.mean(x**2) + 1e-13)


def vol(x, ref=0.2, attack=0.22):
    a = x[: int(attack * sr)]
    return (x * (ref / rms(a))).astype("f")


def release(t, d, dec):
    return np.exp(-np.maximum(0, t - d) / dec) * np.clip((t[-1] - t) / 0.01, 0, 1)


def osc(t, f, ph, side):
    # PolyBLEP edges prevent foldback on the high octave.
    dt = f / sr
    p = (t * f + ph + 0.012 * np.sin(t * side + ph * 15)) % 1
    return 1 - 2 * p - np.maximum(1 - p / dt, 0) ** 2 + np.maximum(1 - (1 - p) / dt, 0) ** 2


@lru_cache(None)
def snapshot(m, token):
    t = np.arange(round(sr * 1.98)) / sr
    rng = np.random.default_rng(m + token * 86359)
    z = np.zeros((len(t), 2))
    for i, (offset, pan) in enumerate(
        zip([0, -3, 4, -8, 9, -14, 15, -20, 22], [0, 0.43, -0.32, -0.91, 0.84, 0.97, -0.96, -0.77, 0.78])
    ):
        f = hz(m) * 2 ** ((offset + rng.uniform(-0.65, 0.65)) / 1200)
        y = osc(t, f, rng.uniform(), rng.uniform(13, 30))
        z += st(y, pan) * (1.13 - 0.045 * i)
    return vol(z, 0.235, 0.75)


@lru_cache(None)
def synth(m, d, preset, token):
    length = d * q
    a, r, low, high, fall, base = {
        "wash": (0.088, 0.215, 480, 2100, 0.69, 0.36),
        "prism": (0.003, 0.055, 1080, 8200, 0.095, 0.23),
        "light": (0.003, 0.078, 1360, 8900, 0.112, 0.46),
        "veil": (0.012, 0.154, 730, 3600, 0.27, 0.22),
        "gate": (0.005, 0.027, 970, 6100, 0.155, 0.47),
    }[preset]
    t = np.arange(min(int(1.97 * sr), round((length + r * 5) * sr))) / sr
    saw = snapshot(m, token)[: len(t)].copy()
    if preset in ("prism", "light"):
        saw += 0.5 * snapshot(m - 12, token)[: len(t)]
        saw += st(np.sin(2 * pi * hz(m) * t + 0.042 * np.sin(t * 33)) * 0.104)
    lower = filt(saw, low)
    upper = filt(saw, high)
    env = (1 - np.exp(-t / a)) * release(t, length - 0.01, r)
    if preset == "prism":
        env *= 0.40 + 0.60 * np.exp(-t / 0.084)
    s = (base + (1 - base) * np.exp(-t / fall))[:, None]
    tone = (lower + (upper - lower) * s) * env[:, None]
    return (np.tanh(tone * 1.4) * 0.8).astype("f")


@lru_cache(None)
def pulse(m, token):
    # Solid mono fundamental. A quieter, wider, harmonically rich layer moves above it.
    t = np.arange(round(0.119 * sr)) / sr
    f = hz(m)
    phase = 2 * pi * (t * f + 0.089 * (1 - np.exp(-t / 0.004)))
    sine = np.sin(phase)
    body = sine + 0.35 * np.sin(2 * phase) * np.exp(-t / 0.086) + 0.16 * np.sin(3 * phase) * np.exp(-t / 0.063)
    env = np.minimum(1, t / 0.0022) * release(t, 0.074, 0.010)
    sub = st(np.tanh(body * 1.2) * 0.47)
    top = filt(snapshot(m + 12, token)[: len(t)], 180, "highpass")
    top = filt(top, 1820) * (0.18 + 0.77 * np.exp(-t / 0.026))[:, None]
    return ((sub + top) * env[:, None]).astype("f")
