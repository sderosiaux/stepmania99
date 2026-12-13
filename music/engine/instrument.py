"""Analog ensemble. Slow shared voice motion, continuously flowing lead and harmonic expression."""

import ctypes
import subprocess as sp
import numpy as np
from pathlib import Path
from scipy.io import wavfile
from functools import lru_cache
from tempfile import TemporaryDirectory
from piece import B, N, U, Z, sr

pi = np.pi


def level(x):
    return np.sqrt(np.mean(x * x) + 1e-14)


def timed(n):
    return np.arange(n) / sr


A = Path("/Library/Application Support/Logic/Alchemy Samples")


def extract(name):
    # Align the fundamental of 28 cycles before morphing between the original partials.
    s, v = wavfile.read(A / "Synth/Analog" / name / (name + " C3.wav"))
    if v.ndim == 2:
        v = v.mean(axis=1)
    y = v.astype(float)[int(0.43 * s) : int(0.97 * s)]
    freq = np.argmax(np.abs(np.fft.rfft(np.hanning(len(y)) * y, s * 8))[: 8 * 186]) / 8
    assert 128 < freq < 134
    p = np.arange(1024 * 28) * s / freq / 1024
    cycle = np.interp(p, np.arange(len(y)), y).reshape(28, 1024).mean(0)
    spec = np.fft.rfft(cycle - cycle.mean())
    spec *= np.exp(-1j * np.angle(spec[1]) * np.arange(len(spec)))
    print(name, freq, "partials", (abs(spec[1:8]) / abs(spec[1])).round(2))
    out = []
    for band in range(6):
        window = np.clip(2.3 - 1.3 * np.arange(len(spec)) * (122 * 2**band) / 9300, 0, 1) ** 1.35
        y = np.fft.irfft(spec * window)
        out.append(y / level(y))
    return out


@lru_cache(None)
def waves():
    return np.array([extract("1974 " + s) for s in ("Sawtooth", "Square", "Triangle")], "f")


@lru_cache(None)
def engine():
    with TemporaryDirectory() as d:
        lib = d + "/voice.dylib"
        sp.run(
            ["clang++", "-dynamiclib", "-std=c++17", "-O3", "-ffast-math", "reeds.cpp", "-o", lib], check=True
        )
        fn = ctypes.CDLL(lib).reeds
        fn.restype = None
        ptr = np.ctypeslib.ndpointer(dtype="f", flags="C_CONTIGUOUS")
        fn.argtypes = [ctypes.c_int, ptr, ptr, ptr, ctypes.c_int, ctypes.c_double]
    return fn


def bank(ctrl, mode, seed):
    n = len(ctrl)
    y = np.zeros((n, 2), "f")
    engine()(n, np.ascontiguousarray(ctrl, dtype="f"), waves(), y, mode, seed)
    assert np.isfinite(y).all()
    return y


def curve(times, pairs):
    x, y = zip(*pairs)
    return np.interp(times, x, y)


def ramp(x):
    t = np.clip(x, 0, 1)
    return t * t * (3 - 2 * t)


def bus():
    return np.zeros((N, 2), "f")


def store(name, x):
    assert np.isfinite(x).all()
    print(name, "max", np.max(abs(x)), "RMS", level(x), flush=True)
    wavfile.write(name + ".wav", sr, x)


def hz(p):
    return 440 * 2 ** ((p - 69) / 12)


def line(events, y, shape, seed, pan=0, amp=1.0, vel=0.5):
    # Portamento begins just before the finger change, and settles after the attack.
    # Each held connection keeps phase and filter memory. Only real breaths open a gap.
    rng = np.random.default_rng(seed)
    start = events[0][0]
    end = max(e[0] + e[2] for e in events)
    n = (end - start) * U + round(0.84 * sr)
    pos = Z + start * U
    ctrl = np.empty((n, 6), "f")
    ctrl[:] = [200.0, 0.0, 1200.0, 1.0, 0.3, 1.1]
    for j, (t, p, d) in enumerate(events):
        i = (t - start) * U
        stop = (events[j + 1][0] - start) * U if j + 1 < len(events) else n
        u = timed(stop - i)
        joined = j > 0 and sum(events[j - 1][::2]) == t
        tied = j + 1 < len(events) and events[j + 1][0] == t + d
        exciting = curve(u * sr / B + t / 16, shape)
        atr = 0.008 if joined else 0.017
        onset = (0.94 + 0.06 * ramp(u / atr)) if joined else (0.02 + 0.98 * ramp(u / atr))
        swell = (
            0.86
            + 0.095 * np.sin(2 * pi * (u * 0.55 + rng.random()))
            + 0.158 * np.exp(-u / 0.065)
            + 0.14 * ramp((u - 0.07) / 0.46)
        )
        amp1 = onset * swell * exciting**0.84 * amp * rng.uniform(0.921, 1.019)
        if not tied:
            amp1 *= np.exp(-np.maximum(u - d * U / sr, 0) / 0.171) * ramp((u[-1] - u) / 0.047)
        # Vibrato emerges out of long notes instead of running at full strength from the attack.
        tune = (
            p
            + (0.047 + 0.065 * vel)
            * ramp((u - 0.1) / 0.42)
            * np.sin(u * (32.3 + rng.uniform(-1.4, 1.76)) + j)
            + rng.uniform(-0.016, 0.016)
        )
        tune += 0.026 * np.sin(u * 7.52 + 0.78 * j) - 0.11 * np.exp(-u / 0.017)
        if joined:
            delta = events[j - 1][1] - p
            amt = min(1.0, 1.12 / (abs(delta) + 1e-6))
            tune += delta * amt * (1 - ramp(u / (0.021 + 0.013 * rng.random())))
        if tied:
            delta = events[j + 1][1] - p
            tune += np.clip(delta, -0.9, 0.9) * 0.42 * ramp((u - u[-1] + 0.021) / 0.021)
        filterhz = (450 + hz(p) * 1.128 + (6700 * vel + 920) * exciting**1.65) * (
            0.866 + 0.103 * np.sin(u * 6.04 + 0.35 * j) + 0.26 * np.exp(-u / 0.063)
        )
        ctrl[i:stop, 0] = hz(tune)
        ctrl[i:stop, 1] = amp1
        ctrl[i:stop, 2] = np.clip(filterhz, 360, 12900)
        ctrl[i:stop, 3] = 0.52 + 0.6 * exciting + 0.097 * np.sin(u * 7.21 + j)
        ctrl[i:stop, 4] = 0.57 - 0.37 * exciting + 0.109 * np.cos(u * 5.31 + j * 0.74)
        ctrl[i:stop, 5] = 1.17 + 0.16 * np.sin(u * 4.56 + j)
    # Keep automation continuous when the oscillator doesn't retrigger. A short
    # Hermite ramp at the join avoids amplitude/filter steps without smearing the attack.
    for j, (t, m, d) in enumerate(events[1:], 1):
        i = (t - start) * U
        if events[j - 1][0] + events[j - 1][2] == t:
            w = round(sr * 0.00166)
            a = ctrl[i - w - 1].copy()
            b = ctrl[i + w].copy()
            ctrl[i - w : i + w] = a + (b - a) * ramp(np.arange(1, 2 * w + 1)[:, None] / (2 * w + 1))
    x = bank(ctrl, 0, seed)
    x *= np.array([1 - pan, 1 + pan], "f") ** 0.5
    y[pos : pos + n] += x[: len(y) - pos]


if __name__ == "__main__":
    print(waves().shape)
    print(engine())
