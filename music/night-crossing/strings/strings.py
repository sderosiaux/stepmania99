"""Night Crossing · dry orchestral stem. Each space delimits one 4/4 bar.
Commas divide phrases at beat 3 unless /n sets the length in sixteenths.
Repeats are tied across barlines on each desk.
"""

from piece import sr, U as u, B, Z, N, plan
from pathlib import Path
from functools import lru_cache
import warnings
import numpy as np
from scipy.io import wavfile
from scipy import signal, ndimage
from scipy.interpolate import PchipInterpolator

home = Path(
    "/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/String Ensemble"
)
out = Path(__file__).resolve().parent

assert Z + B * 256 + 5 * sr == N == 20330100


def midi(p):
    return "C C# D Eb E F F# G G# A Bb B".split().index(p[:-1]) + 12 * (int(p[-1]) + 1)


lines = [[] for _ in range(5)]


def write(b, changes, *parts):
    assert plan[b : b + len(changes)] == changes
    for desk, part in enumerate(parts):
        assert not part or len(part.split()) == len(changes), (b, desk, part)
        for j, bar in enumerate(part.split()):
            start = (b + j) * 16
            k = 0
            notes = bar.split(",")
            for idx, elem in enumerate(notes):
                key, _, span = elem.partition("/")
                d = int(span or (16 - k if idx == len(notes) - 1 else 8))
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


# Distances. A single cello under the piano. The ninth over D gradually
# resolves to the minor third, the upper melody arrives only as a shadow.
write(
    0,
    "ddpjbbgc",
    "- - D2 D2 Bb1 - G1 C2",
    "D3 A2/11,C3 C3 Bb2 Bb2/10,D3 D3 D3 C3",
    "- -/6,E3 G3 F3 F3 F3/10,A3 G3 G3/10,E3",
    "- - - -/9,A3 D4 C4 Bb3 C4/12,-",
)
write(
    8,
    "xdpcbagh",
    "D2 - D2 C2 Bb1 A1 G1 A1",
    "A2 D3 C3 G2/10,C3 D3 C3 Bb2 A2/10,C#3",
    "F3 F3/10,E3 E3 G3 F3 F3 D3/10,G3 E3",
    "- -/8,A3 C4 C4 D4 C4 Bb3/10,D4 C#4/13,-",
)
# A pulse emerges. The viola takes the opening contour of A in slow motion.
write(
    16,
    "xxpjxxpc",
    "",
    "D3 A2 C3 Bb2 D3 F3/11,D3 C3 C3/12,-",
    "F3 F3 G3 F3 F3 A3 G3 E3",
    "A3/6,D4/4,E4 F4/8,E4/4,D4 C4 Bb3 A3/6,D4 D4/10,F4 E4 D4/6,C4/7,-",
)
write(
    24,
    "xxbjggsh",
    "",
    "A2/10,D3 D3 Bb2/10,D3 D3 G2 Bb2 A2/10,D3 C#3/12,-",
    "F3 F3 F3 A3 G3 G3/10,D3 E3 E3/13,-",
    "-/6,A3 D4 D4/10,C4 Bb3 Bb3/10,D4 D4 D4 C#4/12,-",
    "- - - -/10,F4 F4 A4 G4 E4/11,-",
)
# First drive. Only a quiet two-bar suspension remains above the plucks.
write(46, "sh", "", "", "- E3/12,-", "D4 C#4/11,-")
write(62, "sh", "", "", "E3 E3/10,G3", "D4 C#4")
# First vocal. Low strings move down, followed by a high answering phrase.
write(
    64,
    "bbadggsh",
    "Bb1 - A1 D2 G1 G1 A1 A1/13,-",
    "D3 Bb2 C3/10,A2 A2/10,D3 D3 Bb2 A2 C#3/13,-",
    "F3 F3 A3 F3 G3 G3/10,Bb3 G3 E3/14,-",
    "D4 D4/10,C4 C4 D4 D4 D4/10,F4 E4 C#4/12,-",
    "- - - -/6,G4 Bb4/10,A4 G4/6,F4/4,G4 A4/10,G4 E4/6,A4/7,-",
)
# The downbeat starts empty. Stagger the answers among the inner desks.
write(84, "xbgh", "", "", "A3 F3 G3 E3/10,-", "- -/6,D4 D4 C#4/11,-")
write(
    88,
    "xbfcgbgc",
    "",
    "- - - - G2 Bb2 D3 C3",
    "F3 F3 A3 G3 G3 F3 G3 G3/10,E3",
    "- -/8,D4 C4 C4 Bb3 D4 D4 E4/10,D4",
)
# H in augmentation, more fragile than the piano above it.
write(
    96,
    "bacdbfgc",
    "",
    "Bb2 C3 C3/10,G2 A2 D3 C3 Bb2 C3/10,G2",
    "F3 F3 G3 F3 F3 A3 G3 G3",
    "F4/10,E4 D4/4,A4 A4/4,G4/4,E4 D4/10,A3 Bb3 C4 D4/10,Bb3 C4",
    "- - - - - - -/10,G4 G4",
)
write(
    104,
    "bxfegbsh",
    "- - - - G1 Bb1 A1 A1",
    "Bb2 A2 C3 C3 D3 D3/10,Bb2 A2 C#3",
    "F3 F3 F3 G3 G3 F3 E3 G3",
    "D4 D4/10,C4 C4 C4 Bb3 D4 D4 C#4",
    "A4 F4/10,A4 A4 G4/10,E4 F4/6,G4 A4 G4/10,E4 E4/12,-",
)
# The D pedal dissolves into a single descending voice.
write(
    112,
    "ddpjaagc",
    "D2 D2 D2 D2 A1 - G1/13,- -",
    "A2 D3 C3 Bb2 C3 A2 Bb2 C3/12,-",
    "F3 A3 G3 F3 F3/10,A3 A3 G3 E3/12,-",
    "C4 C4/10,D4 E4 D4/10,C4 C4 C4 Bb3/11,- -",
)
# Wait for the pianist. A breath leading back to the dominant.
write(126, "sh", "", "A2 A2", "E3 E3", "-/8,D4 C#4/12,-")
# Low response to the soloist. F above the two G minor bars resolves late.
write(
    128,
    "xmbfggsh",
    "D2 A1 Bb1 F1 G1 - A1 A1",
    "D3 C3 Bb2 A2 Bb2 D3 D3 C#3",
    "F3 E3 F3 F3 G3 G3/10,Bb3 A3 G3/10,E3",
    "- - -/10,D4 C4 D4/10,F4 F4 E4 E4/10,C#4",
)
write(
    136,
    "bbffccdx",
    "Bb1 - F1 F1 C2 C2 D2 D2",
    "Bb2 D3 C3 A2 G2/10,C3 C3 A2 D3",
    "F3 F3 F3 A3 G3 G3/10,E3 F3 A3",
    "D4 C4/10,D4 C4 C4/10,F4 E4 D4/10,C4 C4 D4",
    "- - - -/6,G4 G4 A4/10,G4 F4/10,E4 F4",
)
# First statement of H. Keep the piano free at the top of its phrases.
refrain = "Bb1 A1 C2 D2 Bb1 F1 G1 C2"
write(
    144,
    "bacdbfgc",
    refrain,
    "D3 C3 C3/10,G2 A2 Bb2 C3 D3 C3",
    "F3 F3 G3 F3 F3 A3 G3 G3/10,E3",
    "D4 C4 C4 D4/10,C4 D4 C4 Bb3 C4",
    "F4 F4/10,A4 G4 A4/10,F4 F4/10,A4 A4 G4/10,F4 E4/10,G4",
)
# Arp lift. Open the voicing on each weak bar, then contract for the cadence.
write(
    152,
    "bacdbfgc",
    refrain,
    "Bb2 C3 G2/10,C3 D3 D3/10,Bb2 A2 Bb2 C3",
    "F3 A3 G3 F3 F3 F3 G3 G3",
    "D4 C4/10,F4 E4 D4 D4 C4 D4 E4",
    "A4 A4 G4/10,A4 A4/10,F4 F4/10,A4 A4/10,C5 Bb4 G4",
)
write(
    160,
    "bacdgbcs",
    "Bb1 A1 C2 D2 G1 Bb1 C2 A1/14,-",
    "D3 C3 C3/10,G2 A2 Bb2 Bb2/10,D3 C3 A2/14,-",
    "F3 F3 G3 F3 G3 F3 G3 G3/13,-",
    "D4 C4 C4 D4 D4/10,Bb3 D4 E4 E4/13,-",
    "F4/10,A4 A4 G4/10,E4 F4 G4/10,A4 Bb4 G4/10,C5 D5/12,-",
)
# Euphoric return. Long lines interlock with H, no busy articulation.
write(
    176,
    "bacdbfgc",
    refrain,
    "Bb2 C3 C3/10,G2 A2 D3 C3 Bb2 C3",
    "F3 F3 G3 A3 F3 F3 G3 G3",
    "D4 C4 E4 D4 D4 C4 D4 C4/10,E4",
    "F4/10,A4 A4 G4 F4/10,A4 A4 F4 G4/10,Bb4 G4",
)
write(
    184,
    "bacdgbcs",
    "Bb1 A1 C2 D2 G1 Bb1 C2 A1",
    "D3 C3 G2 A2/10,D3 D3 Bb2/10,D3 C3 A2",
    "F3 F3 G3 F3 G3 F3 E3 E3",
    "D4 C4 C4/10,E4 D4 Bb3 D4 C4 D4",
    "F4 F4/10,A4 G4 A4/10,F4 G4/10,Bb4 A4 G4 G4/10,E4",
)
# Second pass. As the synth rises an octave, the violin answers in sixths.
write(
    192,
    "bacdbfgc",
    refrain,
    "D3 C3 C3/10,G2 A2 Bb2/10,D3 C3 D3 C3",
    "F3 A3 G3 F3 F3 A3 G3 G3/10,E3",
    "D4 C4 E4 D4 D4 C4 D4 C4",
    "A4 A4/10,F4 G4 F4/10,A4 A4 A4/10,C5 Bb4 G4/10,E4",
)
cadence = "Bb1 D2 F1 C2 G1 Bb1 C2 A1"
write(
    200,
    "bxfcgbch",
    cadence,
    "Bb2 A2 C3 C3 D3 D3/10,Bb2 G2/10,C3 D3/7,C#3",
    "F3 F3 A3 G3 G3 F3 G3 G3",
    "D4 D4 C4 C4/10,E4 D4 D4 C4 D4/7,C#4",
    "F4/10,A4 A4 A4/10,F4 G4 G4/10,Bb4 Bb4 G4 E4/12,-",
)
# Break the pattern, mirror the singer in a slow descending third.
write(
    208,
    "bbff",
    "Bb1 - F1 F1/12,-",
    "D3 Bb2 C3 A2/13,-",
    "F3 F3 F3/10,A3 A3/13,-",
    "D4 D4/10,C4 C4 F4/10,-",
    "- -/10,A4 A4/6,G4/4,A4 C5/6,A4/6,-",
)
# Final return. Save the highest register for the last eight bars.
write(
    216,
    "bacdbfgc",
    refrain,
    "D3 C3 G2/10,C3 D3 D3/10,Bb2 A2 Bb2 C3",
    "F3 F3 G3 A3 F3 F3 G3 G3",
    "D4 C4 E4 D4 D4 C4 Bb3/10,D4 E4",
    "F4/10,A4 A4 G4 F4/10,A4 Bb4/10,A4 C5 Bb4/10,G4 G4",
)
write(
    224,
    "bxfcgbch",
    cadence,
    "Bb2 A2 C3 C3/10,G2 Bb2 D3 C3 D3/7,C#3",
    "F3 F3 A3 G3 G3 F3 G3 G3/10,E3",
    "D4 D4/10,F4 F4 E4 D4 D4 E4 E4/10,C#4",
    "Bb4/10,A4 A4/10,C5 C5 C5/10,G4 Bb4/10,D5 D5/10,Bb4 C5 A4/10,G4",
)
# Pull the upper voices away, leaving the orchestral pedal from the intro.
write(
    232,
    "xbfcxbgc",
    "D2 Bb1 F1 C2 - - - -",
    "A2 Bb2 C3 C3 D3 Bb2 Bb2 C3",
    "F3 F3 A3 G3 F3 F3 G3 G3/10,E3",
    "D4 D4 C4 C4 D4 D4/10,C4 Bb3 C4/12,-",
    "F4/10,A4 A4 F4 G4/13,- - - - -",
)
write(
    240,
    "xxpjgbsh",
    "",
    "A2 D3 C3 Bb2 G2 Bb2 A2 A2/12,-",
    "F3 F3 G3 F3 G3 F3/10,D3 E3 E3/10,-",
    "- - - - - - -/8,D4 C#4/12,-",
)
# H returns to the cello alone. Let its last D ring past the last bar.
write(248, "dbacgbhx", "", "F3/5,E3/2,D3 A3/10,F3 C3/10,F3 E3/6,G3/4,E3 D3/10,Bb2 Bb2/6,D3 E3/10,C#3 D3")
lines[1][-1][1] += 9

# Local sample centres measured with tuning.py. Prefer the sustained mezzo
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
        (0, 0.26),
        (1.3, 0.42),
        (2, 0.37),
        (3.4, 0.42),
        (5.5, 0.54),
        (7.9, 0.31),
        (8.4, 0.39),
        (10.5, 0.51),
        (12, 0.45),
        (14.6, 0.58),
        (15.9, 0.39),
        (16, 0.36),
        (18.5, 0.45),
        (20, 0.33),
        (22.4, 0.52),
        (24, 0.38),
        (26.7, 0.44),
        (28, 0.36),
        (30.7, 0.58),
        (31.9, 0.14),
        (46, 0.22),
        (47, 0.33),
        (48, 0.08),
        (62, 0.24),
        (63.5, 0.54),
        (64, 0.48),
        (65.6, 0.58),
        (67.9, 0.45),
        (68.8, 0.65),
        (69.7, 0.86),
        (70.5, 0.74),
        (71.4, 0.82),
        (72, 0.12),
        (84, 0.33),
        (86.6, 0.46),
        (88, 0.26),
        (90.3, 0.37),
        (92, 0.33),
        (94.4, 0.51),
        (96, 0.42),
        (98.6, 0.64),
        (100, 0.51),
        (102.5, 0.68),
        (104, 0.57),
        (106.8, 0.72),
        (108, 0.66),
        (110.8, 0.85),
        (112, 0.60),
        (114.4, 0.70),
        (116, 0.46),
        (117.5, 0.51),
        (119.95, 0.06),
        (126, 0.19),
        (127.6, 0.38),
        (128, 0.32),
        (130.5, 0.52),
        (132, 0.45),
        (134.6, 0.61),
        (136, 0.49),
        (138.7, 0.68),
        (140, 0.62),
        (142.4, 0.79),
        (144, 0.65),
        (146.7, 0.84),
        (148, 0.74),
        (151.1, 0.96),
        (152, 0.82),
        (154.5, 0.96),
        (156, 0.86),
        (158.7, 1.02),
        (160, 0.91),
        (162.7, 1.07),
        (164, 0.94),
        (167.5, 1.14),
        (168, 0.34),
        (176, 0.88),
        (178.7, 1.03),
        (180, 0.91),
        (182.7, 1.07),
        (184, 0.93),
        (186.6, 1.04),
        (188, 0.95),
        (191, 1.07),
        (192, 0.95),
        (194.6, 1.08),
        (196, 0.96),
        (198.7, 1.11),
        (200, 0.96),
        (202.6, 1.09),
        (204, 0.96),
        (206.6, 1.1),
        (207.9, 0.72),
        (208, 0.61),
        (209.4, 0.69),
        (210.6, 0.87),
        (211.9, 0.33),
        (216, 0.97),
        (218.6, 1.1),
        (220, 0.98),
        (222.7, 1.12),
        (224, 1.0),
        (226.8, 1.15),
        (228, 1.04),
        (230.5, 1.13),
        (232, 0.76),
        (234.6, 0.86),
        (236, 0.57),
        (238.7, 0.63),
        (240, 0.42),
        (242.7, 0.49),
        (244, 0.33),
        (246.7, 0.45),
        (248, 0.46),
        (249, 0.63),
        (250, 0.48),
        (251.6, 0.61),
        (252.5, 0.49),
        (253.8, 0.59),
        (254.5, 0.52),
        (255.3, 0.61),
        (256.5, 0.09),
        (257.5, 0.0),
        (259, 0.0),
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
    if t in entrances:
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


mute = [(32, 46), (48, 62), (72, 84), (120, 126), (168, 176), (212, 216)]
entrances = {b * 16 for a, b in mute}
windows = [
    (0, 16),
    (16, 32),
    (32, 64),
    (64, 72),
    (80, 96),
    (96, 112),
    (112, 120),
    (120, 128),
    (128, 136),
    (136, 144),
    (144, 152),
    (152, 168),
    (176, 192),
    (192, 208),
    (208, 212),
    (216, 232),
    (232, 240),
    (240, 248),
    (248, 256),
]


def db(x):
    return round(float(20 * np.log10(max(1e-8, x))), 2)


def main():
    for t in range(257 * 16):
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
    track *= min(0.92 / np.max(abs(track)), 10 ** (-18 / 20) / np.std(track[Z + 176 * B : Z + 208 * B]))
    wavfile.write(out / "strings.wav", sr, track)
    rate, x = wavfile.read(out / "strings.wav", mmap=True)
    assert x.shape == (N, 2) and rate == 44100 and x.dtype == np.float32
    assert np.isfinite(x).all() and np.max(abs(x)) < 1 and not x[-sr:].any() and not x[:Z].any()
    assert all(not x[Z + a * B : Z + b * B].any() for a, b in mute)
    print("peak", db(np.max(abs(x))), "rms", db(np.std(x)), "mono", db(np.std(x.mean(1))))
    for a, b in windows:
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
