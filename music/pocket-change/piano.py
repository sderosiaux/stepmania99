"""Pocket Change • dry Steinway comping. Run locally with Logic's Steinway installed.
The local EXS and CAF stay in the Logic sound library. No individual samples exported.
"""

import json
from itertools import groupby
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile
from steinway import SR, note, take

# Touch for each four-note voicing, in chart order. Give each returning phrase
# its own contour. Keep the horns out front except in the clavinet response.
touch = [
    (86, 67, 77),
    (75, 56, 88, 60),
    (81, 72, 80),
    (79, 60, 76, 69),
    (81, 64, 72),
    (84, 68, 81, 61),
    (75, 66, 72, 59),
    (70, 68, 77, 85, 64),
    (86, 74, 90, 65, 57),
    (89, 77, 85),
    (88, 76, 93),
    (86, 69, 79, 57),
    (90, 72, 81),
    (80, 64, 82, 58),
    (85, 73, 79, 86, 65),
    (80, 76, 89, 90, 69),
    (94,),
]


def comp(events):
    keys = [e for e in events if e["track"] == "piano"]
    velocities = [iter(row) for row in touch]
    piano = np.zeros((round(SR * 32.4), 2))
    fingers = np.random.default_rng(12509)
    voiced = set()
    offsets = []
    for (bar, tick), group in groupby(keys, lambda e: (e["bar"], e["tick"])):
        chord = list(group)
        assert len(chord) == 4
        level = next(velocities[bar])
        strength = np.array([e["velocity"] for e in chord])
        stop = bar in (8, 9, 15)
        for i, e in enumerate(chord):
            m = e["midi"]
            # Keep the recorded chart's spread and swing. Vary the lift, taking
            # the left hand off first, with the top note singing a little longer.
            at = round(SR * e["at"])
            gate = e["gateSec"] * ([0.94, 0.965, 0.976, 0.99] if stop else [0.89, 0.947, 0.962, 1.0])[i]
            gate *= fingers.uniform(0.977, 1.014)
            release = (0.018 if stop else 0.022) + min(gate, 0.6) * (0.016 if stop else 0.042)
            if bar == 16:
                release = 0.078 + i * 0.005
            velocity = round(
                level * (strength[i] / strength.mean()) ** 0.75
                + [-7, -1, -3, 4][i]
                + fingers.uniform(-2.5, 2.5)
            )
            x = note(m, gate, velocity, release * fingers.uniform(0.93, 1.06))
            piano[at : at + len(x)] += x
            voiced.add((m, int(np.searchsorted([40, 60, 90], velocity, side="right"))))
            offsets.append(np.argmax(abs(x).max(axis=1) > 0.1 * abs(x[:2300]).max()) / SR)
    assert all(next(row, None) is None for row in velocities)
    # Ease out the low register under the bass, with a slight left bias for the clav.
    piano = signal.sosfilt(signal.butter(2, 124, "highpass", fs=SR, output="sos"), piano, axis=0)
    piano *= np.sqrt([1.17, 0.83])
    piano *= 10 ** (-23.8 / 20) / np.sqrt(np.mean(piano**2))
    piano[-SR // 10 :] *= np.linspace(1, 0, SR // 10)[:, None]
    print(f"{len(keys)} notes, {len(keys) // 4} chords, max attack latency {1e3 * max(offsets):.2f} ms")
    assert max(offsets) < 0.005
    return piano, voiced


def check_pitch(voiced):
    errors = []
    for m, layer in sorted(voiced):
        # Verify the mono signal after playback-rate adjustment in an earlier
        # window than the one used for tuning, including string beating.
        x = take(m, layer)[: round(0.55 * SR)].mean(axis=1)
        n = 131072
        spectrum = abs(np.fft.rfft(np.hanning(len(x)) * x, n))
        f = 440 * 2 ** ((m - 69) / 12)
        low, high = round(0.93 * f * n / SR), round(1.07 * f * n / SR)
        k = np.argmax(spectrum[low:high]) + low
        assert spectrum[k] > 0.05 * spectrum.max()
        left, center, right = np.log(spectrum[k - 1 : k + 2])
        hz = (k + 0.5 * (left - right) / (left - 2 * center + right)) * SR / n
        errors.append(abs(1200 * np.log2(hz / f)))
    print(
        f"{len(voiced)} note/dynamic pairs: median {np.median(errors):.2f} cents, max {max(errors):.2f} cents"
    )
    assert max(errors) < 6


if __name__ == "__main__":
    folder = Path(__file__).resolve().parent
    src = Path("events.json")
    piano, voiced = comp(json.loads(src.read_text()))
    check_pitch(voiced)
    path = folder / "piano.wav"
    wavfile.write(path, SR, piano.astype(np.float32))
    rate, x = wavfile.read(path)
    print(
        rate,
        x.shape,
        x.dtype,
        "rms dB",
        20 * np.log10(x.std()),
        "peak dB",
        20 * np.log10(abs(x).max()),
        "L/R corr",
        np.corrcoef(x.T)[0, 1],
    )
    assert rate == SR and x.dtype == np.float32 and x.shape == (1428840, 2)
    assert np.isfinite(x).all() and abs(x).max() < 1
    assert not x[: round(0.12 * SR)].any() and abs(x[round(18.9 * SR) : round(19.32 * SR)]).max() < 0.0001
