"""Night Crossing — piano performance. 48 kHz Salamander recordings by Alexander Holm (CC BY 3.0).
Hold the strings, release a shared pedal on a harmonic change, preserve acoustic stereo tails.
"""

from pathlib import Path
from functools import lru_cache
import json
import numpy as np
import soundfile as sf
from scipy import signal, ndimage
from scipy.io.wavfile import write
from piece import B, N, U, Z, airy, gated, rolling, sr
from keys import score, release

step = U / sr
rng = np.random.default_rng(31740)


def db(x):
    return round(float(20 * np.log10(x.std() + 1e-12)), 1)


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
        if b == 255:
            stretch = max(stretch, 3.24)
        # As the dampers land the vibrational energy dies gradually, with a quieter second slope.
        frame = int(Z + t * U + round(sr * np.clip(lag, -0.018, 0.019)) - lead)
        cnt = min(N - frame, len(source), round((stretch + rel * 7) * sr) + lead)
        tm = (np.arange(cnt) - lead) / sr
        u = np.maximum(0, tm - stretch) / rel
        damp = 0.919 * np.exp(-u) + 0.081 * np.exp(-u * 0.52)
        # Partial pedal for passages with several short neighbour notes.
        if m >= 65 and not gated(b) and not rolling(b) and b not in [79, 175, 215, 255]:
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
