"""Render the interlude strings and pass real key timings to the Salamander piano."""

import json
import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import ndimage, signal
from scipy.io import wavfile

from solo_score import bows, midi, piano

here = Path(__file__).resolve().parent
SR = 44100
u = 4725
dt = u / SR
size = 32 * 16 * u + 2 * SR
# Nudge GarageBand's sustained samples to concert pitch. Corrections in cents
# were measured over five successive 0.9-second windows, using five harmonics.
library = Path("/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/String Ensemble")
takes = {
    40: ("05n7aE2", -16.8),
    43: ("08n7aG2", -0.8),
    45: ("10n7aA2", -1.3),
    48: ("13n7aC3", -9.7),
    51: ("16n7aD#3", -7.4),
    54: ("19n7aF#3", -8.3),
    57: ("22n7aA3 M", 1.2),
    60: ("25n7aC4 M", -4.3),
    63: ("28n7aD#4 M", -3.6),
    66: ("31n7aF#4 M", -2.4),
    70: ("35n7aA#4 M", -10),
    73: ("19m2aC#5", -2.9),
    79: ("25m2aG5", -7.1),
    82: ("28m2aA#5", -9.2),
}


def source(m):
    # Keep E5 in the same section as C#5. F#5 and G#5 share the G5 take.
    return min(takes, key=lambda r: abs(r - m))


@lru_cache(None)
def sample(root):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        rate, raw = wavfile.read(library / (takes[root][0] + ".wav"))
    assert rate == SR and raw.dtype == np.int16
    return raw / 32768


def bowed(m, length, v1, v2, desk, rng):
    root = source(m)
    x = sample(root)
    hzratio = 2 ** ((m - root - (takes[root][1] + rng.uniform(-1.9, 1.9)) * 0.01) / 12)
    # Start the quiet bow just before its pulse. Each change of direction
    # overlaps the previous note. A fresh position avoids looped vibrato.
    lead = rng.uniform(0.093, 0.124)
    fadein = min(0.32, 0.118 + length * 0.018)
    fadeout = min(0.4, 0.122 + length * 0.015)
    gate = length * dt
    t = np.arange(round(SR * (lead + gate + 0.6 * fadeout))) / SR
    pos = rng.uniform(0.12, min(1.35, len(x) / SR - t[-1] * hzratio - 0.02))
    idx = pos * SR + np.arange(len(t)) * hzratio
    assert idx[-1] < len(x) - 2
    x = np.stack([ndimage.map_coordinates(ch, [idx], order=3) for ch in x.T], axis=1)
    # Smooth the very largest level shifts within a take but retain the grain.
    energy = ndimage.uniform_filter1d((x * x).mean(1), size=round(SR * 0.24))
    x /= np.maximum(0.08, np.sqrt(energy))[:, None] ** 0.64
    # A close, quiet seat in the stereo field. No reverb or delay.
    pan = {"violin": -0.25, "viola": 0.13, "cello": 0.23}[desk]
    x = 0.60 * x + 0.40 * x.mean(1, keepdims=True)
    x *= np.sqrt([1 - pan, 1 + pan])
    x /= np.std(x)
    phase = np.clip((t - lead) / gate, 0, 1)
    vel = v1 + (v2 - v1) * (0.5 - 0.5 * np.cos(np.pi * phase))
    vel *= 1 + rng.uniform(0.08, 0.22) * np.sin(np.pi * phase) ** 2
    env = (vel / 78) ** 1.52
    env *= np.sin(0.5 * np.pi * np.clip(t / fadein, 0, 1)) ** 2
    env *= np.sin(0.5 * np.pi * np.clip((t[-1] - t) / fadeout, 0, 1)) ** 2
    color = signal.sosfilt(signal.butter(2, 1900 + max(v1, v2) * 36, fs=SR, output="sos"), x, axis=0)
    return color * env[:, None], round(SR * lead), round(pos * SR), root


def render():
    rng = np.random.default_rng(104051)
    events = []
    track = np.zeros((size, 2))
    for tick, p, length, velocity, hand, j, count in piano:
        assert 0 <= tick < 512 and length > 0
        # The bass reaches the downbeat first, the melody (including its
        # rubato) remains within 20 ms. Only the first attack is at frame zero.
        delay = (
            (-3 if hand == "left" else 6)
            + rng.uniform(-5, 5)
            + (j - count + 1) * rng.uniform(3, 5)
            + (4 if tick % 16 in (10, 13) else 0)
        )
        frame = max(0, tick * u + round(delay * SR * 0.001))
        if tick == 0 and p == "F#2":
            frame = 0
        if tick == 0 and p == "C#3":
            frame = round(SR * 0.004)
        gate = length * dt * rng.uniform(0.986, 1.008)
        rel = (0.036 + min(0.071, gate * 0.049)) * rng.uniform(0.91, 1.09)
        events.append(
            dict(
                tick=tick,
                frame=frame,
                part="piano",
                voice=hand,
                note=p,
                midi=midi(p),
                duration_ticks=length,
                velocity=velocity,
                gate=gate,
                release=rel,
            )
        )
    for tick, p, length, v1, v2, desk in bows:
        x, a, pos, root = bowed(midi(p), length, v1, v2, desk, rng)
        frame = tick * u - a
        track[frame : frame + len(x)] += x
        events.append(
            dict(
                tick=tick,
                frame=frame,
                part="strings",
                voice=desk,
                note=p,
                midi=midi(p),
                duration_ticks=length,
                velocity=v1,
                velocityEnd=v2,
                source=takes[root][0],
                sourceFrame=pos,
            )
        )
    x = track
    x[:] = signal.sosfilt(signal.butter(2, 53, fs=SR, btype="highpass", output="sos"), x, axis=0)
    x *= min(0.87 / np.max(np.abs(x)), 10 ** (-29 / 20) / np.std(x[: 512 * u]))
    wavfile.write(here / "strings.wav", SR, x.astype(np.float32))
    return sorted(events, key=lambda e: (e["tick"], e["frame"]))


if __name__ == "__main__":
    (here / "events.json").write_text(json.dumps(render()))
