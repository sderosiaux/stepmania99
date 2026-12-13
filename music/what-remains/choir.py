"""Distant open vowels over a French horn. Slightly staggered breathing lets
multiple takes trade the same held line behind the orchestral desks."""

import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
from instrument import A, bus, hz, level, ramp, store, timed
from scipy import ndimage, signal
from scipy.io import wavfile

from piece import U, Z, sr
from strings.scoremap import notes

warnings.filterwarnings("ignore", category=wavfile.WavFileWarning)
here = A / "Vocals/Solo Vocals/Sustain/Amanda Sustain/Amanda Aa"
brass = Path(
    "/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/French Horns/French Horns_nA_sus_mf"
)
vowels = {57: "A2", 60: "C3", 64: "E3", 67: "G3", 71: "B3", 74: "D4", 77: "F4"}
horns = {
    48: "C3",
    49: "C#3",
    50: "D3",
    52: "E3",
    54: "F#3",
    56: "G#3",
    58: "A#3",
    60: "C4",
    62: "D4",
    64: "E4",
    66: "F#4",
    68: "G#4",
    70: "A#4",
}


@lru_cache(None)
def get(m, take, wind):
    name = horns if wind else vowels
    k = min(name, key=lambda i: abs(i - m))
    path = brass / f"HO-4L_nA_sus_mf_{name[k]}.wav" if wind else here / f"Amanda Aa {take} {name[k]}.wav"
    rate, y = wavfile.read(path)
    y = y.astype(float)
    if y.ndim > 1:
        y = y.mean(axis=1)
    x = signal.sosfilt(signal.butter(2, [112 if wind else 175, 5790], btype="bandpass", fs=rate, output="sos"), y)
    seg = x[round(0.5 * rate) : round(rate * 2.4)]
    # Recenter note without flattening the intonation of the performance.
    target = rate / hz(k)
    ac = signal.correlate(seg, seg, "full", "fft")[len(seg) - 1 :]
    a = int(target * 0.95)
    b = int(target * 1.055)
    j = a + np.argmax(ac[a:b])
    off = 0.5 * (ac[j - 1] - ac[j + 1]) / (ac[j - 1] - 2 * ac[j] + ac[j + 1])
    w = sr / hz(m)
    speed = (j + off) / w
    return x / level(seg), speed, rate


rng = np.random.default_rng(550823)
breath = bus()
warm = bus()


def play(bar, score, g, wind=False):
    events = notes(bar, score)
    for idx, (t, m, d) in enumerate(events):
        for j in range(1 if wind else 3):
            y, speed, rate = get(m, 1 + (j + idx) % 3, wind)
            ahead = sr * rng.uniform(0.08, 0.22)
            start = Z + t * U - int(ahead)
            dur = d * U
            n = int(dur + ahead + sr * rng.uniform(0.15, 0.37))
            r = timed(n)
            inc = speed * 2 ** ((rng.uniform(-0.052, 0.052) + 0.025 * np.sin(r * 7 + 1.33 * j)) / 12)
            off = np.cumsum(inc)
            readin = rng.uniform(0.116, 0.54) * rate
            if off[-1] + readin >= len(y) - 10:
                # Long notes are handed to a new breath in the same vowel.
                left = np.interp(off + readin, np.arange(len(y)), y)
                begin = max(0.32, len(y) / rate - 0.88 - readin / rate) / speed
                gain = ramp((r - begin) / 0.43)
                right = np.interp(off - off[min(n - 1, round(begin * sr))] + 0.52 * rate, np.arange(len(y)), y)
                x = left * np.sqrt(1 - gain) + right * np.sqrt(gain)
            else:
                x = ndimage.map_coordinates(y, [off + readin], order=3)
            swell = np.maximum(0, np.sin(np.pi * r / r[-1])) ** 1.45
            envelope = ramp(r / (0.079 + ahead / sr)) * ramp((r[-1] - r) / (0.36 if wind else 0.391))
            envelope *= 0.74 + 0.291 * swell + 0.056 * np.sin(5.7 * r + j)
            vec = (x / level(x) * envelope * g * rng.uniform(0.934, 1.052)).astype("f")
            if wind:
                warm[start : start + n] += vec[:, None] * np.sqrt([0.71, 1.29])
            else:
                breath[start : start + n] += vec[:, None] * np.sqrt([1.61 - j * 0.58, 0.39 + j * 0.58]) * 0.587


# A lower sixth answers the first entrance of the pluck. The horn turns the
# same interval upside down as the string voices climb into the suspension.
def horn(b, s, g):
    play(b, s, g, True)


horn(14, "-/6,D4 B3 C4 G3/8,-", 0.041)
horn(28, "Ab3/12,C4 Ab3 D4 B3 C4/14,-", 0.061)
horn(34, "-/6,G3 Eb4 C4/10,Bb3 Ab3 Bb3 G3/10,-", 0.077)
horn(42, "G3/6,C4 D4/10,Eb4 F4 Eb4/10,C4 D4 B3 C4/10,-", 0.088)
horn(50, "-/10,G3 Eb4 C4 C4 D4 F4/10,-", 0.086)
horn(58, "C4/10,Ab3 F3 C4 G3 D4 B3 C4/14,-", 0.089)
horn(66, "G3/6,C4 C4 G3 C4/10,D4 F4 D4/10,B3 C4/6,Eb4 D4/10,C4 G3 C4/12,-", 0.096)
horn(84, "C4 C4/10,G3 G3 B3 C4/10,-", 0.083)
horn(116, "-/8,Bb3 Eb4 F4 D4 C4/10,Ab3 F3 G3/10,-", 0.047)
horn(124, "C4 F4 D4 B3 C4 C4/10,-", 0.067)
horn(130, "Ab3 C4 D4 F4 G4 D4 Eb4 C4/12,-", 0.079)
horn(140, "C4 D4 C4 B3 C4/10,Ab3 Eb4 G4 F4/10,-", 0.088)
horn(148, "C4 D4 B3 G3 C4/12,-", 0.07)
horn(169, "-/10,Eb4 C4 Ab3 Bb3 Eb4 F4 D4/10,-", 0.084)
horn(179, "C4 Ab3 F4 D4 B3 C4/12,-", 0.079)
horn(188, "C4 F4 D4 B3 C4/10,G3 Eb4/12,-", 0.087)
horn(200, "F4 C4 G3 C4/10,Eb4 Ab3 C4 D4 B3 C4/12,-", 0.106)
# A distant, wordless C anticipates the melody in the first climb. The full
# answer is reserved for the latter development, with contrary motion in the coda.
play(60, "-/8,Ab4 C4 D4 D4 Eb4/8,-", 0.042)
play(68, "G4 G4 F4 D4 Eb4 D4/10,C4 C4/11,-", 0.064)
play(92, "-/6,G4 Eb4 F4 D4 Eb4/10,D4 C4/8,-", 0.054)
play(118, "-/6,F4 D4 C4 C4/8,-", 0.031)
play(124, "Eb4 F4 D4 D4 C4/10,-", 0.053)
play(133, "-/8,F4 G4 Bb4 G4 Eb4 C4/11,-", 0.063)
play(140, "F4 F4 G4 D4 F4/14,-", 0.077)
play(145, "Eb4 G4 F4 G4 G4 D4 D4 Eb4 Eb4/9,-", 0.095)
play(160, "F4 C4 Eb4 G4 Eb4 F4 D4 D4 Eb4/10,-", 0.079)
play(172, "-/6,Eb4 G4 F4 D4 C4 C4/11,-", 0.087)
play(180, "Ab4 F4 G4 D4 C4/11,-", 0.081)
play(188, "Eb4 F4 D4 D4 Eb4 G4 Eb4 C4/11,-", 0.089)
play(198, "F4 D4 C4 F4 G4 G4 Ab4 F4 G4 F4 Eb4 D4 C4/12,-", 0.1)
store("choir", breath)
store("brass", warm)
