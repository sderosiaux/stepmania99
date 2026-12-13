"""Sunshower, bowed score incl. basses. Each space delimits a bar.
A comma changes note after eight ticks unless /n sets a duration.
Identical notes on the same desk are tied, even across sections.
"""

import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import ndimage, signal
from scipy.interpolate import PchipInterpolator
from scipy.io import wavfile

home = Path("/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/String Ensemble")
out = Path(__file__).resolve().parent
sr = 44100
u = 4725
B = 16 * u
Z = 4 * u
N = 17129700
assert Z + B * 224 + 4 * sr == N


def midi(p):
    return "C C# D D# E F F# G G# A A# B".split().index(p[:-1]) + 12 * (int(p[-1]) + 1)


lines = [[] for _ in range(5)]


def write(b, *parts):
    for desk, part in enumerate(parts):
        for j, bar in enumerate(part.split()):
            start = (b + j) * 16
            k = 0
            for elem in bar.split(","):
                key, _, span = elem.partition("/")
                d = int(span or (16 - k if elem == bar.split(",")[-1] else 8))
                assert d > 0
                if key != "-":
                    m = midi(key)
                    prev = lines[desk][-1] if lines[desk] else None
                    t = start + k
                    assert prev is None or prev[1] <= t
                    if prev and prev[1] == t and prev[2] == m:
                        prev[1] += d
                    else:
                        lines[desk].append([t, t + d, m])
                k += d
            assert k == 16, bar


# Preludio. A low D to C# counterline; held E changes colour across three chords.
write(
    0,
    "D2 E2 F#1 C#2 D2 A1 B1 C#2",
    "A2 B2 C#3 E3/10,C#3 D3 C#3 B2 G#2/10,C#3",
    "-/6,F#3 G#3 A3/10,G#3 G#3 A3 A3 F#3/10,A3 G#3",
    "-/10,E4 E4 E4/8,C#4 B3 C#4/10,E4 E4/10,C#4 D4 C#4",
    "- - - -/10,B4 A4 A4/10,G#4 F#4 F#4/12,-",
)
write(
    8,
    "F#1 - D2 - A1 - E2 C#2",
    "F#2 C#3/10,E3 D3 D3/10,C#3 A2 C#3/10,E3 E3 C#3",
    "A3 A3/10,G#3 F#3 A3 A3 A3/12,B3 B3 G#3",
    "C#4 C#4/10,E4 E4/6,D4 C#4 C#4 E4 E4 F#4/10,G#4",
    "- - -/8,A4 A4 B4/6,A4 G#4/10,F#4 G#4 -",
)
# Primo crescendo. The first four bars of the melody at half-speed in violas.
write(
    16,
    "",
    "F#2/10,C#3 D3 C#3 B2/10,G#2 F#2 A2/10,D3 B2 C#3",
    "A3 A3 E3/10,A3 E3 A3 F#3 F#3 G#3",
    "C#4/6,E4/6,F#4 F#4/4,A4/4,G#4/4,F#4 E4/6,C#4/6,B3 B3/4,G#3/4,B3/4,C#4 C#4/10,B3 A3/6,D4 C#4/6,B3 C#4",
    "- - - - E4 E4/10,F#4 F#4 F#4/10,G#4",
)
write(
    24,
    "F#1 D2 - - F#1 D2 B1 C#2",
    "C#3 D3/10,E3 E3/10,C#3 B2 C#3 D3/10,A2 B2 C#3",
    "A3 A3 A3 G#3/10,B3 A3 A3 F#3 G#3",
    "C#4 C#4/12,D4 E4 E4 C#4 D4 D4/10,C#4 B3/6,C#4",
    "F#4 F#4/10,A4 A4/10,B4 B4/6,G#4 A4/10,C#5 C#5/10,A4 B4/10,F#4 F#4/12,-",
)
# Night to daylight. Open thirds under the piano. Stagger the resolutions.
write(
    32,
    "",
    "D3 E3/10,B2 C#3 C#3/10,E3 D3 C#3 B2 E3/10,B2",
    "F#3 G#3 A3 G#3 F#3/10,A3 A3 F#3 G#3",
    "C#4/10,E4 E4 E4/10,C#4 B3 A3/6,C#4 C#4 D4/10,C#4 B3",
    "- - - -/8,E4 F#4 E4 F#4 E4",
)
write(
    40,
    "D2 E2 F#1 - D2 - B1 E2",
    "A2/10,D3 E3 C#3/10,F#3 E3 D3 E3/10,C#3 B2 B2/10,E3",
    "A3 G#3 A3 B3 A3 A3 F#3/10,A3 G#3",
    "E4 E4 C#4/10,E4 E4 C#4/10,B3 C#4 D4 B3/6,C#4",
    "F#4 F#4/6,G#4 F#4 G#4 F#4 A4 A4/10,F#4 F#4/6,E4",
)
# Answer opens into a five-note arch, leaving room for the gates.
write(
    48,
    "D2 E2 F#1 C#2 D2 A1 B1 E2/14,-",
    "D3 B2 C#3 E3 D3/10,C#3 A2 B2 E3/14,-",
    "F#3 G#3 A3 G#3 A3 A3 F#3 G#3/14,-",
    "C#4 B3 E4 E4 C#4/10,E4 E4 D4 E4/14,-",
    "A4/10,B4 C#5/10,B4 A4/6,C#5 B4/10,G#4 A4/10,C#5 E5/10,C#5 D5/10,B4 B4/6,G#4/6,-",
)


def rise(b):
    write(b, "F#1 D2 E2/14,-", "C#3 D3 E3/14,-", "A3 A3 G#3/14,-", "C#4 E4 E4/8,F#4/6,-", "F#4 A4 B4/8,C#5/6,-")


rise(60)
# Refrain. Inside voices hold E and A while the lower line moves in sixths.
daybass = "D2 E2 F#1 C#2 D2 A1 B1 E2"
write(
    64,
    daybass,
    "D3 E3 C#3 C#3/10,E3 D3 C#3 B2/10,D3 E3",
    "A3 G#3 A3 G#3 F#3 A3 A3 G#3",
    "C#4/10,B3 B3 C#4 E4 C#4 C#4 D4/10,C#4 B3",
    "F#4 F#4/6,E4 E4/6,F#4 G#4 A4 A4 F#4 F#4/10,E4",
)
write(
    72,
    daybass,
    "A2 B2 C#3 E3 D3/12,E3 E3 B2 E3/10,B2",
    "F#3 G#3 A3 G#3 A3 A3 F#3/10,A3 G#3",
    "C#4/10,E4 E4 C#4 B3 C#4 C#4 D4 B3/10,E4",
    "A4 G#4/10,B4 A4/10,F#4 E4/10,G#4 F#4/10,A4 B4/6,A4 A4/6,F#4 G#4",
)
write(
    80,
    daybass,
    "D3/10,A2 B2 C#3/10,F#3 E3 D3 C#3/10,A2 B2/10,D3 E3",
    "A3 G#3 A3 B3 A3 A3 F#3 G#3",
    "E4 E4 C#4 E4 C#4/10,E4 C#4 D4 E4",
    "F#4/10,A4 B4/10,G#4 A4/10,C#5 B4/10,G#4 A4/10,F#4 E4/10,A4 A4/10,F#4 F#4/6,G#4",
)
# A last diminished response to the six-note hook recedes before the break.
write(
    88,
    "F#1 D2 A1 G#1 B1 D2 E2/12,-",
    "C#3 D3 C#3 B2/10,E3 D3 A2 B2/10,-",
    "A3 A3 E3 E3/10,G#3 F#3 F#3 E3/14,-",
    "C#4/6,E4/6,F#4 F#4/4,A4/4,G#4/4,F#4 E4/6,C#4/6,B3 B3/4,G#3/4,B3/4,C#4 D4/10,C#4 A3/6,D4 C#4/6,B3/8,-",
    "- - - - A4 F#4 F#4/6,E4/7,-",
)
# Return from the solo: a line sinks beneath the high chime, then widens.
write(
    128,
    "D2 E2 F#1 C#2 D2 E2 F#1 C#2/14,-",
    "D3 C#3 A2 G#2 A2 B2 C#3 C#3/13,-",
    "- - A3 G#3 F#3 G#3 A3 G#3/14,-",
    "A3 B3 C#4 B3 C#4 B3 E4 E4/13,-",
    "- - - - E4 E4/10,G#4 F#4 G#4/12,-",
)
write(
    140, "D2 E2 F#1 C#2", "D3 E3 C#3 E3", "A3 G#3 A3 G#3", "C#4 B3 C#4 B3", "F#4/6,E4 E4/6,G#4 F#4/6,A4 G#4/6,B4"
)
# Flight. F# is held as the harmony changes beneath the soloist.
resolve = "F#1 D2 A1 G#1 B1 D2 E2 C#2"
write(
    144,
    resolve,
    "C#3 D3 C#3 B2 B2/10,D3 D3 E3 C#3",
    "A3 A3 A3 G#3 F#3 F#3 G#3 G#3",
    "C#4 C#4/10,D4 C#4 E4 D4 C#4/10,D4 B3 C#4",
    "F#4 F#4 E4/10,A4 B4/10,G#4 A4 A4/10,F#4 F#4/6,E4 F#4",
)
write(
    152,
    resolve,
    "F#2/10,C#3 D3/10,A2 A2 B2/10,E3 D3 D3/10,A2 B2 C#3/14,-",
    "A3 F#3 E3 G#3 A3 A3 G#3 G#3/14,-",
    "E4 D4/10,C#4 C#4 B3 D4 C#4 E4 F#4/14,-",
    "A4 A4/10,F#4 E4/10,A4 G#4/10,B4 B4/10,F#4 F#4/6,A4 G#4/10,B4 C#5/12,-",
)
rise(164)
# Full theme. Broad countermotion under the tumbling lead.
uplift = "D2 E2 F#1 C#2 D2 E2 A1 E2"
write(
    168,
    uplift,
    "A2 B2 C#3 E3 D3/10,A2 B2 C#3 B2/10,E3",
    "F#3 G#3 A3 G#3 F#3 G#3 A3 G#3",
    "C#4 B3 C#4 B3 C#4 B3 C#4 B3",
    "A4/10,F#4 E4 E4/10,F#4 G#4/10,E4 F#4 F#4/6,G#4 A4 B4/10,G#4",
)
write(
    176,
    uplift,
    "D3 E3 F#3 E3 D3 E3 C#3 B2",
    "A3 G#3 A3 B3 A3 G#3 A3 G#3",
    "E4 E4 C#4/10,E4 E4 C#4 B3 E4 E4",
    "F#4/10,A4 G#4/10,B4 A4/10,C#5 B4/10,G#4 A4/10,F#4 G#4/10,B4 C#5 B4/10,G#4",
)
write(
    184,
    daybass,
    "D3/10,A2 B2 C#3 C#3/10,E3 D3 E3/10,C#3 B2 E3",
    "F#3 G#3 A3 G#3 A3 A3 A3/10,F#3 G#3",
    "C#4 B3 E4 E4 C#4 C#4 D4 E4",
    "A4/10,F#4 G#4/10,B4 A4/10,C#5 B4/10,G#4 F#4/10,A4 A4/10,E4 F#4 F#4/6,G#4",
)
# Echoes. Move the tune to the upper desk, answer an octave lower.
write(
    192,
    "F#1 D2 A1 E2 F#1 D2 B1 C#2",
    "C#3 D3 C#3 B2 C#3 D3 B2 C#3",
    "A3 A3 A3 G#3 A3 F#3 F#3 G#3",
    "E4 D4 C#4 B3 C#4 D4 D4 C#4",
    "F#4/10,A4 A4/10,F#4 E4/10,B4 B4/10,G#4 A4/10,C#5 C#5/10,A4 B4/10,F#4 F#4/10,G#4",
)
write(
    200,
    "- - - - F#1 D2 B1 C#2",
    "F#2 D3 C#3 B2 A2 D3 B2 G#2/10,C#3",
    "A3 F#3 E3 E3 F#3 A3 A3 G#3",
    "C#4/6,E4/6,F#4 F#4/4,A4/4,G#4/4,F#4 E4/6,C#4/6,B3 B3/4,G#3/4,B3/4,C#4 C#4 E4/10,D4 C#4/6,B3 C#4",
    "- - - - E4 F#4 F#4 F#4/13,-",
)
# Coda: opening inversion returns, the cello finishes the pianist's fragments.
write(
    208,
    "D2 E2 F#1 C#2 D2 A1 B1 C#2",
    "A2 B2 C#3 E3/10,C#3 D3/10,E3 E3/10,C#3 B2 C#3",
    "F#3 G#3 A3 G#3 A3 A3 F#3 G#3",
    "C#4/10,E4 E4 E4/10,C#4 B3 C#4 C#4 D4 C#4",
    "- - - -/10,E4 F#4 E4 F#4 F#4/10,-",
)
write(
    216,
    "F#1 D2 A1 E2 B1 D2 C#2 F#1 F#1/6,-",
    "C#3/6,E3/6,F#3 F#3/4,A3/4,G#3/4,F#3 E3/6,C#3/6,B2 B2/4,G#2/4,B2/4,C#3 D3 A2/10,D3 C#3 F#2 F#2/8,-",
    "A3 - A3 G#3 F#3 F#3 G#3 A3/12,-",
    "C#4 C#4/10,D4 E4 E4 D4 C#4 C#4 C#4 C#4/4,-",
    "- - - -/10,F#4 F#4 E4 F#4/8,G#4 F#4 F#4/3,-",
)

# Local sample centres measured in cents. Prefer the sustained mezzo
# takes on exposed notes, stronger bows for the two full-band sections.
takes = {
    29: ("06m9b", -12.7, "06f9b", -6.4),
    32: ("09m9b", -24.1, "09f9b", -17.7),
    40: ("05n7a", -15.4),
    41: ("06f7a", -11),
    43: ("08n7a", 0.6, "08f7a", 6.8),
    45: ("10n7a", -4, "10f7a", 1.1),
    48: ("13n7a", -8.4),
    51: ("16n7a", -11.2),
    52: ("17f7a", -10.7),
    54: ("19n7a", -10.4, "19f7a", -7),
    57: ("22n7a", 9.3, "22f7a", 6),
    60: ("25n7a", -3.2, "25f7a", -3.6),
    63: ("28n7a", -2.4, "28f7a", 1.2),
    66: ("31n7a", -3.5, "31f7a", -7.5),
    69: ("34f7a", -10.3),
    70: ("35n7a", -11.6),
    73: ("19m2a", -8.3, "19f2a", -11),
    79: ("25m2a", -0.8),
}


@lru_cache(None)
def take(code):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        rate, x = wavfile.read(next(home.glob(code + "*.wav")))
    assert rate == sr and x.dtype == np.int16 and x.shape[1] == 2
    x = x.astype(float) / 32768.0
    # Take most of the room mics out of the bass. Give the upper sections
    # some native spread, with mono centre preserved even in the M takes.
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) * 0.5
    width = np.clip(0.52 * mid.std() / side.std(), 0.22, 0.85)
    side *= width
    x = np.stack((mid + side, mid - side), axis=1)
    energy = ndimage.uniform_filter1d((x * x).mean(1), size=round(sr * 0.21))
    x /= np.maximum(0.045, np.sqrt(energy))[:, None] ** 0.69
    # Cache the cubic interpolator coefficients once per take.
    return np.stack([ndimage.spline_filter1d(ch, order=3) for ch in x.T])


rng = np.random.default_rng(928141)

# Continuous dynamics across ties, with a different high point each phrase.
curve = np.array(
    [
        (0, 0.36),
        (2.7, 0.58),
        (4, 0.50),
        (6.7, 0.68),
        (8, 0.55),
        (11.7, 0.68),
        (13.3, 0.62),
        (15.9, 0.78),
        (16, 0.71),
        (18.5, 0.79),
        (20, 0.68),
        (23, 0.76),
        (24, 0.73),
        (26, 0.83),
        (28, 0.76),
        (31, 0.91),
        (32, 0.62),
        (35, 0.72),
        (36, 0.65),
        (39, 0.77),
        (40, 0.72),
        (43, 0.83),
        (44, 0.76),
        (47, 0.88),
        (48, 0.75),
        (51, 0.90),
        (52, 0.79),
        (55.6, 0.96),
        (60, 0.68),
        (62.85, 1.02),
        (64, 0.88),
        (66.5, 0.99),
        (68, 0.88),
        (70.8, 1),
        (72, 0.92),
        (74.5, 1.05),
        (76, 0.96),
        (79, 1.08),
        (80, 0.92),
        (82.7, 1.07),
        (84, 0.98),
        (86.5, 1.09),
        (88, 0.75),
        (90, 0.80),
        (92, 0.65),
        (93, 0.70),
        (94.9, 0.24),
        (128, 0.42),
        (130.5, 0.62),
        (132, 0.58),
        (135.7, 0.83),
        (140, 0.71),
        (143.9, 1.03),
        (144, 0.93),
        (146, 1.05),
        (148, 0.94),
        (151, 1.06),
        (152, 0.96),
        (155, 1.09),
        (156, 0.99),
        (159.8, 1.12),
        (164, 0.71),
        (166.85, 1.09),
        (168, 0.98),
        (171, 1.08),
        (172, 0.97),
        (175, 1.09),
        (176, 1.01),
        (179, 1.12),
        (180, 1.01),
        (183, 1.13),
        (184, 1.02),
        (186.8, 1.14),
        (188, 1.05),
        (190.8, 1.13),
        (192, 0.85),
        (195, 0.91),
        (196, 0.77),
        (199, 0.88),
        (200, 0.74),
        (202.5, 0.8),
        (205, 0.68),
        (207.6, 0.61),
        (208, 0.54),
        (210.6, 0.66),
        (212, 0.53),
        (214.7, 0.61),
        (216, 0.44),
        (217, 0.58),
        (219, 0.44),
        (220.5, 0.54),
        (221.5, 0.42),
        (222.7, 0.54),
        (223.25, 0.51),
        (224, 0.23),
        (224.7, 0.02),
    ]
)
dynamic = PchipInterpolator(*curve.T)
desks = [(0.055, 0.78), (0.29, 1.0), (0.10, 0.79), (-0.17, 0.77), (-0.39, 0.74)]


def play(i, t, end, m, previous, following):
    pan, level = desks[i]
    reach = previous and previous[1] == t
    leave = following and following[0] == end
    power = dynamic((t + end) / 32)
    forte = power > rng.uniform(0.79, 1.04)
    allowed = [r for r in takes if r not in ((40, 51, 70) if forte else (41, 52, 69))]
    root = min(allowed, key=lambda n: abs(m - n))
    row = takes[root]
    code, cents = row[-2:] if forte or root == 57 and end - t >= 31 else row[:2]
    source = take(code)
    rate = 2 ** ((m - root - (cents + rng.uniform(-1.5, 1.5)) * 0.01) / 12)
    duration = (end - t) * u / sr
    lead = rng.uniform(0.085, 0.128) if reach else rng.uniform(0.09, 0.17)
    # No anticipation out of the gates or into the solo.
    at = max(0 if t == 0 else -Z, t * u - round(sr * lead))
    if t in (60 * 16, 64 * 16, 128 * 16, 140 * 16, 164 * 16, 168 * 16):
        at = t * u
    lead = (t * u - at) / sr
    release = rng.uniform(0.129, 0.175) if leave else rng.uniform(0.25, 0.42)
    frames = end * u - at + round(sr * release)
    sec = np.arange(frames) / sr
    phase = np.clip((sec - lead) / duration, 0, 1)
    # A tiny slide from the previous pitch on exposed small interval changes.
    scoop = 0 if not reach else np.clip(previous[2] - m, -3, 3) * rng.uniform(1.2, 3.2)
    idx = sr * rate * (sec + 0.000577623 * scoop * 0.087 * (1 - np.exp(-sec / 0.087)))

    def read(p):
        return np.stack([ndimage.map_coordinates(ch, [p], order=3, prefilter=False) for ch in source], 1)

    if idx[-1] < source.shape[1] - 0.25 * sr:
        start = rng.uniform(0.13 * sr, min(3.8 * sr, source.shape[1] - idx[-1] - 0.04 * sr))
        y = read(idx + start)
    else:
        # Long pedal notes change bow off the beat, using uninterrupted audio
        # from a different position with an equal-power overlap.
        limit = source.shape[1]
        y = np.zeros((frames, 2))
        a = 0
        cross = round(sr * 0.58)
        while a < frames:
            pos = rng.uniform(0.15, 0.33) * sr
            b = min(frames, np.searchsorted(idx, idx[a] + limit - pos - 8))
            v = read(idx[a:b] - idx[a] + pos)
            ramp = np.linspace(0, np.pi / 2, cross)
            if a:
                v[:cross] *= np.sin(ramp)[:, None]
            if b < frames:
                v[-cross:] *= np.cos(ramp)[:, None]
            y[a:b] += v
            if b == frames:
                break
            a = b - cross
    y = y * 0.65 + y.mean(1, keepdims=True) * 0.35 if i < 2 else y
    y = signal.sosfilt(
        signal.butter(2, [31 if i == 0 else 57, 1480 + power * 3270], fs=sr, btype="bandpass", output="sos"),
        y,
        axis=0,
    )
    y *= np.sqrt([1 - pan, 1 + pan])
    y /= np.std(y)
    swell = rng.uniform(0.10, 0.31)
    arch = 1 + swell * np.sin(np.pi * phase ** rng.uniform(0.72, 1.45)) ** 2
    arch *= 1 + rng.uniform(-0.11, 0.11) * (2 * phase - 1)
    fade = min(0.31, (0.175 if reach else 0.22) + duration * 0.038)
    env = arch * np.sin(0.5 * np.pi * np.minimum(1, sec / fade)) ** 1.5
    env *= np.sin(0.5 * np.pi * np.minimum(1, (sec[-1] - sec) / (release * 1.68))) ** 1.5
    return at + Z, y * (env * level * rng.uniform(0.93, 1.07))[:, None]


mute = [(56, 60), (63, 64), (95, 128), (136, 140), (160, 164), (167, 168)]


def db(x):
    return round(float(20 * np.log10(max(1e-8, x))), 2)


def main():
    for t in range(225 * 16):
        sounding = [m for part in lines for a, b, m in part if a <= t < b]
        assert sounding == sorted(set(sounding)), (t // 16, sounding)
    track = np.zeros((N, 2), "f")
    for i, line in enumerate(lines):
        print(i, len(line), max(b - a for a, b, m in line), flush=True)
        for j, (t, end, m) in enumerate(line):
            assert all(t >= b * 16 or end <= a * 16 for a, b in mute)
            pre = None if j == 0 else line[j - 1]
            post = None if j == len(line) - 1 else line[j + 1]
            a, y = play(i, t, end, m, pre, post)
            track[a : a + len(y)] += y
    for a in range(0, N, B):
        seg = track[a : a + B]
        seg *= dynamic((np.arange(len(seg)) + a - Z) / B)[:, None]
    for a, b in mute:
        k = Z + a * B
        track[k - 2 * u : k] *= np.cos(np.linspace(0, np.pi / 2, 2 * u))[:, None] ** 2
        track[k : Z + b * B] = 0
    track *= min(0.92 / np.max(abs(track)), 10 ** (-18 / 20) / np.std(track[Z + 168 * B : Z + 192 * B]))
    wavfile.write(out / "strings.wav", sr, track)
    rate, x = wavfile.read(out / "strings.wav", mmap=True)
    assert x.shape == (N, 2) and rate == 44100 and x.dtype == np.float32
    assert np.isfinite(x).all() and np.max(abs(x)) < 1 and not x[-sr:].any() and not x[:Z].any()
    assert all(not x[Z + a * B : Z + b * B].any() for a, b in mute)
    print("peak", db(np.max(abs(x))), "rms", db(np.std(x)), "mono", db(np.std(x.mean(1))))
    for a, b in [
        (0, 8),
        (8, 16),
        (16, 32),
        (32, 48),
        (48, 56),
        (60, 63),
        (64, 88),
        (88, 95),
        (128, 136),
        (140, 144),
        (144, 160),
        (164, 167),
        (168, 192),
        (192, 208),
        (208, 216),
        (216, 224),
    ]:
        y = x[Z + a * B : Z + b * B]
        print(
            a,
            b,
            "rms",
            db(np.std(y)),
            "correlation",
            round(np.corrcoef(y.T)[0, 1], 2),
            "peak",
            db(np.max(abs(y))),
        )


if __name__ == "__main__":
    main()
