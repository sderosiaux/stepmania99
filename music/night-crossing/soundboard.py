"""Unison strings share a damper. Return their sympathetic response plus the recorded key releases."""

from functools import lru_cache
from math import pi
from pathlib import Path
import json
import numpy as np
import soundfile as sf
from scipy import signal, ndimage
from scipy.io.wavfile import write
from grand import f0, inst, stemname, db
from piece import sr, U, B, Z, N, gated, rolling
from scipy.io.wavfile import read

bank = inst("sounds")


@lru_cache(None)
def sample(name, shift=0):
    y, fs = sf.read(bank / (name + ".flac"), dtype="float32", always_2d=True)
    t = np.arange(0, len(y) - 2, fs / sr * 2 ** (shift / 12))
    return np.stack([ndimage.map_coordinates(ch, t[None], order=3) for ch in y.T], 1)


def put(x, start, src, g):
    i = max(0, start)
    j = min(N, start + len(src))
    if i < j:
        x[i:j] += src[i - start : j - start] * g


def filt(x, f, kind="highpass"):
    return signal.sosfilt(signal.butter(2, f, kind, fs=sr, output="sos"), x, axis=0).astype("f")


def instrument():
    rng = np.random.default_rng(74239)
    x = read("grand.wav")[1]
    events = json.loads(Path("performance.json").read_text())
    ir = np.zeros((round(sr * 2.65), 2))
    t = np.arange(len(ir)) / sr
    for m in range(34, 94):
        # Closely spaced, lightly stretched strings driven by the audio reaching the bridge.
        hz = f0(m)
        env = np.exp(-t / (0.55 - 0.0038 * (m - 34))) * np.minimum(1, t / 0.038)
        for cents in (-2.3, 2.3):
            for k in (1, 2):
                phase = rng.uniform(0, pi * 2)
                pan = rng.uniform(-0.76, 0.76)
                f = (
                    hz
                    * k
                    * 2 ** ((cents + (0.011 * (m - 54) if m > 54 else -0.8) + rng.uniform(-0.5, 0.5)) / 1200)
                )
                y = np.sin(2 * pi * t * f + phase) * env * (0.36 if k == 2 else 1) * (min(hz / 190, 1.0))
                ir[:, 0] += y * (1 + pan)
                ir[:, 1] += y * (1 - pan)
    wet = signal.oaconvolve(x, ir.astype("f"), axes=0)[:N]
    wet *= 0.155 * np.std(x) / np.std(wet)
    pedal = np.ones(N, "f")
    noises = np.zeros_like(x)
    for b in range(257):
        i = Z + b * B
        if b in [79, 119, 175, 215] or gated(b) or rolling(b):
            pedal[i : i + B] = 0.08
        elif b < 256:
            if 0 < b < 256:
                u = (np.arange(B) % B) / sr
                pedal[i : i + B] = np.interp(
                    u, [0, 0.047, 0.10, 0.22, 0.48, 1.6], [1, 0.80, 0.12, 0.24, 0.97, 1]
                )
            if 120 <= b < 152 or 248 <= b < 256 or b < 16:
                r = 1 + b % 2
                if b != 0:
                    put(noises, i + round(0.026 * sr), sample("pedalU" + str(r)), 0.104)
                if b != 255:
                    put(
                        noises,
                        i + round(0.075 * sr),
                        sample("pedalD" + str(r))[:40000]
                        * np.minimum(1, np.arange(40000)[::-1][:, None] / 7000),
                        0.057,
                    )
    for t, m, gate, held, layer, vel, lag, p in events:
        b = t // 16
        if gated(b) or vel < 32:
            continue
        i = Z + U * t + round(lag * 0.001 * sr)
        # Quiet hammer action releases on key-up. String resonances release with the pedal.
        put(noises, i + round(gate * sr), sample("rel" + str(m - 20)), 0.009 * (vel / 80))
        r = 3 * round(m / 3)
        if r > 87:
            continue
        name = "harm" + ("L" if vel >= 52 else "S") + stemname(r)
        if (bank / (name + ".flac")).is_file():
            put(noises, i + round(held * sr), sample(name, m - r), 1.4 * (vel / 67) * np.exp(-held * 0.69))
    pedal = ndimage.uniform_filter1d(pedal, 2800)
    y = wet * pedal[:, None] + filt(noises, 74)
    print("noise", db(noises), "resonant", db(y))
    # Subtle parallel body compression to reveal natural decays in the treble.
    body = filt(x, [180, 2600], "bandpass")
    power = ndimage.uniform_filter1d(np.mean(x**2, axis=1), int(0.152 * sr))
    lift = np.clip((0.0193 / (np.maximum(power, 0) + 0.0012)) ** 0.24 - 0.88, 0, 0.67)
    x += 0.64 * body * lift[:, None] + y
    x[-sr:] *= np.linspace(1, 0, sr)[:, None]
    write("piano.wav", sr, x)


if __name__ == "__main__":
    instrument()
