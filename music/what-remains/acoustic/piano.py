"""What Remains · V2. Sampled Yamaha C5 performance with sympathetic resonance.
Salamander Grand Piano v3, Alexander Holm, CC-BY 3.0 (FreePats v3+20200602).
Tuning, dynamics, damper model and layering are adapted for this arrangement.
https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html
https://creativecommons.org/licenses/by/3.0/
"""

import json
import os
from functools import lru_cache
from math import pi
from pathlib import Path

import numpy as np
import soundfile as sf
from part import performance, step
from scipy import ndimage, signal
from scipy.io.wavfile import write

from piece import B, N, U, Z, plan, sr

out = Path(__file__).resolve().parent


def find_bank():
    root = Path(os.environ.get("SALAMANDER", out / "sounds"))
    for p in [root, root / "samples", *root.glob("*/samples")]:
        if (p / "C4v6.flac").is_file():
            return p
    raise FileNotFoundError("Set SALAMANDER to the Salamander Grand Piano v3 samples directory")


bank = find_bank()
rng = np.random.default_rng(31740)


def db(x):
    return round(float(20 * np.log10(x.std() + 1e-12)), 1)


def stemname(m):
    return ["C", "D#", "F#", "A"][(m % 12) // 3] + str(m // 12 - 1)


def f0(m):
    return 440 * 2 ** ((m - 69) / 12)


@lru_cache(45)
def record(root, layer):
    f = bank / (stemname(root) + "v" + str(layer) + ".flac")
    x, fs = sf.read(f, dtype="float32", frames=round(5.05 * 48000), always_2d=True)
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
        i, j = [round(bound * h * i0) for bound in (0.983, 1.017)]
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
    left, right = y[:18522].T
    lag = np.arange(-132, 133)
    cross = signal.correlate(left, right, method="fft")[len(left) - 1 + lag] / np.sqrt(
        (left @ left) * (right @ right)
    )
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


def changes(notes):
    # Carry a chord through the bar line when both the harmony and the
    # speaker are the same. Lift briefly at the top of denser arpeggios.
    strikes = {t for t, *_ in notes}
    change = []
    for b in range(1, 224):
        if plan[b] != plan[b - 1] or b in (16, 18, 24, 65, 67, 69, 71, 149, 151, 193):
            change.append(16 * b)
        elif (b * 16 in strikes and b % 2 == 0) or b == 113:
            change.append(16 * b)
    return change


def dampers(t, m, gate, hand, changes, again):
    b = t // 16
    up = next((tick for tick in changes if tick > t), 16 * 225)
    hold = max(gate, (up - t) * step + 0.048 + 0.016 * np.sin(t * 0.163))
    # The unsupported tenor string sings past the wrist's release; less pedal
    # during the off-beat figures keeps the next arrival articulated.
    airy = b < 16 or 96 <= b < 136 or 183 <= b < 192 or b >= 208 or b in (71, 151)
    half = 0.142 if airy else 0.118
    if b == 223:
        return 3.64, 0.345, 0.0
    rel = half + max(0, m - 44) * 0.00134
    if m < 46:
        hold = min(hold, 2.43 if airy else 1.55)
    if m > 64:
        hold = min(hold, 1.738 if airy else 1.123)
    # In the four-bar tonic spans, the player half-clears the tenor after two bars.
    hold = max(gate, min(hold, 32 * step + 0.065))
    if (t, m) in again:
        hold = min(hold, again[t, m] * step - 0.025)
    return hold, rel, 0.23 if hand == "L" else (0.325 if airy else 0.437)


def hammer(notes, changes):
    detail = []
    again = {}
    last = {}
    for t, m, *_ in reversed(notes):
        if m in last:
            again[t, m] = last[m] - t
        last[m] = t
    y = np.zeros((N, 2), "f")
    for t, m, d, v, g, lag, hand in notes:
        vel = np.clip(v, 24, 88)
        layer = min(16, int(vel // 8) + 1)
        source, lead, ref, pitch = key(m, layer)
        stretch, rel, half = dampers(t, m, d, hand, changes, again)
        if (t, m) in again:
            d = min(d, again[t, m] * step - 0.025)
        assert stretch > 0 and d > 0 and d <= stretch + 0.02, (t, m, d, stretch)
        lag = np.clip(lag, -0.032, 0.022)
        frame = int(Z + t * U + round(sr * lag) - lead)
        cnt = min(N - frame, len(source), round((stretch + rel * 7) * sr) + lead)
        tm = (np.arange(cnt) - lead) / sr
        u = np.maximum(0, tm - stretch) / rel
        damp = 0.919 * np.exp(-u) + 0.081 * np.exp(-u * 0.52)
        # Releasing a played note into partial pedal removes energy gradually.
        damp *= 1 - half * (1 - np.exp(-np.maximum(0, tm - d) / 0.157))
        amp = (vel / ref) ** 1.05 * (vel / 72) ** 0.27 * g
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
    y = filt(y, 37)
    print("notes", len(notes), key.cache_info(), "peak", np.max(abs(y)), "overall", db(y), flush=True)
    return y, detail


def body(x, events, changes):
    rng = np.random.default_rng(74239)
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
    for tick in changes:
        b = tick // 16
        if not any(tick - 29 <= t < tick for t, *_ in events):
            continue
        i = Z + tick * U
        phase = np.arange(B) / sr
        pedal[i : i + B] = np.interp(
            phase, [0, 0.034, 0.10, 0.185, 0.395, 1.63], [1, 0.84, 0.153, 0.19, 0.969, 1]
        )
        if b < 16 or 98 <= b < 136 or 184 <= b < 190 or b >= 212:
            r = int(rng.integers(1, 3))
            put(noises, i + round(0.032 * sr), sample("pedalU" + str(r)), 0.069)
            put(noises, i + round(0.085 * sr), sample("pedalD" + str(r)), 0.042)
    for t, m, gate, held, layer, vel, lag, p in events:
        i = Z + U * t + round(lag * 0.001 * sr)
        put(noises, i + round(gate * sr), sample("rel" + str(m - 20)), 0.012 * (vel / 80))
        r = 3 * round(m / 3)
        if r > 87:
            continue
        name = "harm" + ("L" if vel >= 52 else "S") + stemname(r)
        if (bank / (name + ".flac")).is_file():
            put(noises, i + round(held * sr), sample(name, m - r), 1.25 * (vel / 67) * np.exp(-held * 0.69))
    pedal = ndimage.uniform_filter1d(pedal, 2800)
    y = wet * pedal[:, None] + filt(noises, 74)
    print("noise", db(noises), "resonant", db(y), flush=True)
    body = filt(x, [180, 2600], "bandpass")
    power = ndimage.uniform_filter1d(np.mean(x**2, axis=1), int(0.152 * sr))
    lift = np.clip((0.0193 / (np.maximum(power, 0) + 0.0012)) ** 0.24 - 0.88, 0, 0.67)
    x += 0.64 * body * lift[:, None] + y
    x[-sr:] *= np.linspace(1, 0, sr)[:, None]
    x[:sr] *= np.linspace(0, 1, sr)[:, None]
    return x


def sections(x):
    marks = [
        0,
        8,
        12,
        16,
        20,
        24,
        32,
        40,
        48,
        56,
        60,
        64,
        68,
        71,
        72,
        76,
        84,
        92,
        96,
        100,
        104,
        108,
        112,
        120,
        128,
        136,
        144,
        148,
        150,
        151,
        152,
        160,
        168,
        176,
        180,
        184,
        188,
        192,
        200,
        208,
        212,
        216,
        220,
        224,
    ]
    print("RMS / peak / stereo correlation")
    for a, b in zip(marks, marks[1:]):
        z = x[Z + a * B : Z + b * B]
        print(a, b, db(z), round(float(np.max(abs(z))), 2), round(float(np.corrcoef(z.T)[0, 1]), 2))


if __name__ == "__main__":
    notes = performance()
    lifts = changes(notes)
    piano, events = hammer(notes, lifts)
    data = body(piano, events, lifts)
    assert data.shape == (17192700, 2) and np.isfinite(data).all()
    gain = min(0.94 / np.max(abs(data)), 0.091 / np.std(data[Z + 112 * B : Z + 136 * B]))
    data *= gain
    sections(data)
    print("gain", gain, "peak", np.max(abs(data)), flush=True)
    (out / "performance.json").write_text(json.dumps(events))
    fresh = out / "piano-render.wav"
    write(fresh, sr, data)
    fresh.replace(out / "piano.wav")
