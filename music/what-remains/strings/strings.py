"""What Remains V2 · chamber and symphonic strings.
The first violin steps back for two cello features. Other desks enter
successively on the approach to the climax, dispersing into the coda.
"""

import json
import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
import samplebank
from scipy import ndimage, signal
from scipy.interpolate import PchipInterpolator
from scipy.io import wavfile
from scoremap import notes, plan, theme, tune

home = Path("/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/String Ensemble")
out = Path(__file__).resolve().parent
sr = 44100
u = 4725
B, Z = 16 * u, 8 * u
N = Z + B * 224 + 5 * sr
lines = [[] for _ in range(7)]


def write(b, changes, *parts):
    assert plan[b : b + len(changes)] == changes
    assert len(parts) <= 5
    for desk, part in enumerate(parts):
        assert not part or len(part.split()) == len(changes), (b, desk, part)
        lines[desk].extend([t, t + d, m] for t, m, d in notes(b, part))


# One voice lifts out of the low chord. On the second ascent the inner
# voices move against it, leaving half a bar before the next inhalation.
write(
    0,
    "ccjjiibb",
    "C2 - C2 C2 G1 - Bb1 -",
    "C3 C3 Ab2 Ab2/10,C3 Bb2 Bb2 D3 Bb2",
    "Eb3 G3 F3/10,Eb3 Eb3 Eb3 Eb3/10,G3 F3 F3/10,-",
    "- -/6,C4 Bb3 Ab3/10,- -/6,Bb3 Bb3 Bb3/11,- -",
)
write(
    8,
    "ffccassh",
    "F2 - C2 C2 Ab1 G1 G1 G1",
    "C3 F3 Eb3 G2/10,C3 C3 D3 G2 G2",
    "Ab3 C4 C4/10,Bb3 G3 Ab3 G3 G3/10,F3 D3",
)
# Dark low strings rise from the first pulse. Thin out to passing replies.
write(
    16, "ccccaagg", "", "C3 G2 Eb3/10,D3 C3 C3 Ab2 Bb2 D3/9,-", "- -/10,Eb3 G3 G3/10,Eb3 F3/10,Eb3 Eb3 G3/8,- -"
)
write(
    24,
    "ccccaash",
    "",
    "G2/10,C3 D3 Eb3 C3/10,G2 Ab2 C3 G2/10,D3 G2/10,-",
    "G3 G3 Bb3 G3 Eb3 Ab3 G3 F3/10,-",
    "- -/8,C4 D4 C4/10,Bb3 Ab3 C4/10,- - -",
)
write(36, "aaig", "", "Ab2 C3 Bb2 G2/10,-", "Eb3 Ab3/10,Eb3 Eb3 D3/10,-")
write(46, "sh", "", "", "G3 D3/10,-")
write(52, "aabb", "", "", "Eb3 F3/10,Eb3 F3 Bb3/12,-", "Ab3 C4 D4 -")
write(60, "assh", "", "Ab2 G2 D3 G2", "Ab3 G3 G3 F3")
# The violins echo the electronics in pairs.
write(76, "aagg", "", "", "Eb3 F3/10,Eb3 D3 D3/10,-", "C4 C4/10,Ab3 Bb3 Bb3/10,-")
write(82, "ffassh", "", "C3 F3 C3 D3 G2 G2/9,-", "Ab3 C4 Ab3 G3 G3/12,F3 D3/10,-")
write(
    88,
    "ccaaiish",
    "",
    "C3 Eb3 Ab2 C3 Bb2 Eb3 D3 G2/10,D3",
    "G3 G3/10,Bb3 C4 Ab3 G3 Bb3 G3 G3/10,F3",
    "Eb4 C4 Eb4 Eb4/10,C4 D4/10,Eb4 G4 C4/10,D4 D4",
)
write(
    96,
    "ccaaiibb",
    "C2 - Ab1 Ab1 G1 - Bb1 Bb1",
    "Eb3 C3 C3 Eb3 Bb2 Bb2 D3 Bb2/10,-",
    "G3 G3 Eb3 Ab3 G3 G3 F3 F3",
    "Eb4/10,C4 C4 C4 C4/8,- - - -/6,Bb3 Bb3/10,-",
)
# The last violins depart gradually behind the cellist.
write(110, "sh", "-/10,G1 G1", "", "-/12,G3 G3/10,F3")
# Exposition. The viola answers the rising sixth two measures late.
write(
    112,
    "ccaaiibb",
    "C2 C2 Ab1 - G1 G1 Bb1 Bb1",
    "C3 G2/10,C3 C3 Ab2/10,C3 Eb3 Bb2 F3 D3/10,Bb2",
    "Eb3 Eb3/10,G3 Ab3 Eb3/10,Ab3 G3 G3/10,Bb3 Bb3 F3",
    "- - -/6,C4 C4 Bb3/6,Eb4 Eb4 G4/10,F4 D4/10,Bb3",
)
write(
    120,
    "ffllafsh",
    "F2 F2 Eb2 Eb2 Ab1 F2 G1 G1",
    "C3 Ab2/10,C3 C3 G2/10,C3 C3 Ab2 D3 D3/10,G2",
    "Ab3 Ab3/10,F3 G3 G3/10,Eb3 Ab3 C4 G3 G3/10,F3",
    "C4 C4/10,Eb4 D4/10,Eb4 Eb4/10,C4 Eb4 F4 D4 D4",
    "- -/6,F4 G4 G4/10,F4 G4/10,Ab4 Ab4/10,G4 G4 G4/13,-",
)
# Development. Two new lines pull the melody upwards. The lower strings
# exchange leaping sixths while the second violins sustain the sixth above.
write(
    128,
    "ffaabbgg",
    "F2 F2 Ab1 Ab1 Bb1 Bb1 G1 G1",
    "C3 Ab2/10,C3 C3 Eb3 F3/10,D3 Bb2 D3 D3/10,Bb2",
    "Ab3 F3 Ab3/10,G3 Ab3 Bb3 F3 G3/10,Bb3 G3",
    "C4 C4/10,Ab3 C4 Eb4 D4/10,F4 D4 D4 D4",
    "F4/6,C5 C5/10,Ab4 G4/10,Ab4 C5 Bb4/6,D5 Bb4 G4/6,Bb4 G4",
)
write(
    136,
    "llaafksh",
    "Eb2 Eb2 Ab1 Ab1 F2 D2 G1 G1",
    "G2/10,C3 C3 Eb3 Ab2 C3 Bb2 D3 G2/10,D3",
    "G3 G3/10,Bb3 Ab3 C4 Ab3 F3 G3 G3/10,F3",
    "Eb4 C4 C4/10,Eb4 Eb4 F4 D4 C4 D4",
    "G4/6,Eb5 G4/10,Bb4 C5 C5/10,Eb5 Ab4/6,C5 D5 C5/10,D5 G4/10,B4",
)
# Hold the dominant after the theme rests. The fifth desk carries the leading
# tone to C while the tremolo passes the upper G to the returning soloist.
write(
    144,
    "faibsshh",
    "F2 Ab1 G1 Bb1 G1 G1 G1 G1",
    "C3 Eb3 Eb3 F3 D3 G2 D3 G2",
    "Ab3 C4 Bb3 Bb3 C4 G3 G3 G3",
    "F4 Eb4 G4 F4 G4/10,C5 D5 G4 F4",
    "C5 Eb5 D5 Bb4/6,D5 Eb5/6,D5 G5 G5/6,D5/4,B4 B4",
)


# Three passes of the same tune. Hold the cello back, then give it the
# leaping motif while the violins respond. Keep low octaves clear of bass.
def return_song(b, version):
    write(
        b,
        theme[:8],
        ("", "- - Ab1 - G1 - Bb1 -", "C2 C2 Ab1 Ab1 G1 G1 Bb1 Bb1")[version],
        (
            "Eb3 C3 Ab2 C3 Bb2 Eb3 D3 Bb2",
            "G2/6,Eb3 D3/10,C3 C3 Ab2/10,C3 Bb2 Eb3 F3 D3/10,Bb2",
            "G2 C3 Eb3 C3 Bb2/10,Eb3 Eb3/10,G3 F3 Bb2/10,D3",
        )[version],
        "G3 G3/10,Eb3 Ab3 Ab3/10,Eb3 G3 Bb3 Bb3 F3",
        (
            "C4 Eb4 C4 Eb4/10,C4 Eb4 D4/10,Eb4 F4 D4",
            "Eb4 C4 Eb4 C4 Bb3/10,Eb4 G4 F4/10,D4 D4",
            "Eb4 C4 C4/10,Eb4 Eb4/10,C4 D4/10,Eb4 G4 F4 D4",
        )[version],
        (
            "C5/6,- - - - -/6,G4 Bb4 G4/10,Bb4 F4",
            "-/6,G4 G4 G4/10,- -/4,Ab4 G4/6,Eb5 C5/10,Bb4 Bb4 F4",
            "-/6,G4 G4/10,Bb4 Ab4/12,- -/4,Ab4 G4/6,Eb5 Bb4 Bb4 F4",
        )[version],
    )
    write(
        b + 8,
        theme[8:],
        ("", "F2 - Eb2 - Ab1 F2 G1 G1/12,-", "F2 F2 Eb2 Eb2 Ab1 F2 G1 G1/12,-")[version],
        (
            "C3 F3 C3 G2/10,C3 Eb3 C3 D3 G2/12,-",
            "C3/6,Ab3 F3/10,Eb3 C3 C3/10,G2 Ab2 C3 D3 G2/12,-",
            "C3/10,F3 F3 C3 G2/10,C3 Eb3 C3 D3 D3/10,G2/4,-",
        )[version],
        (
            "Ab3 Ab3 G3 G3/10,Eb3 Ab3 Ab3 G3 G3/10,F3/4,-",
            "C4 Ab3/10,F3 G3 G3/10,Eb3 Ab3 F3 G3 G3/10,F3/4,-",
            "Ab3 Ab3/10,C4 G3 G3/10,Bb3 Ab3 Ab3/10,F3 G3 G3/10,F3/4,-",
        )[version],
        (
            "C4 C4/10,Eb4 Eb4 C4 C4 Eb4 D4 D4/12,-",
            "F4 F4 Eb4 C4 Eb4 C4/10,Eb4 D4 D4/12,-",
            "C4 F4 D4/10,Eb4 Eb4 C4/10,Eb4 F4 D4 D4/12,-",
        )[version],
        (
            "F4 Ab4 G4 F4/10,G4 G4 Ab4 G4 G4/12,-",
            "Ab4/6,C5 C5/10,Ab4 Bb4 G4 G4/10,Ab4 Ab4/10,G4 G4 G4/12,-",
            "Ab4/6,C5 C5/10,Ab4 Bb4/10,C5 G4/10,Ab4 G4 Ab4 C5/6,G4 G4/12,-",
        )[version],
    )


return_song(152, 0)
return_song(168, 1)
write(
    184,
    "ffllafsh",
    "",
    "C3 Ab2 Eb3 C3 C3 F3 D3 G2",
    "-/6,F3 Ab3 G3 G3/10,Eb3 Ab3 Ab3 G3 G3/10,F3",
    "- -/6,C4 C4 Bb3/10,- - -/10,C4 D4 D4",
)
return_song(192, 2)
write(
    208,
    "ccaaiibb",
    "C2 C2 Ab1 - G1 - Bb1/12,- -",
    "G2 C3 C3 Ab2 Bb2 Eb3 D3 Bb2",
    "Eb3 G3 Ab3 Eb3/10,Ab3 G3 G3 F3 F3",
    "Eb4 C4 C4 Eb4/10,C4 Bb3 Bb3/12,- - -",
)


# A different instrument picks up each release. Keep the melody and its rests
# untouched, let the accompanying voices cross the arrangement boundaries.
def carry(i, b, part):
    lines[i].extend([t, t + d, m] for t, m, d in notes(b, part))


carry(0, 16, "C2 C2/10,-")
carry(3, 14, "-/6,G4 G4 G4 G4/10,Eb4 D4/10,C4 C4 C4 C4/10,-")
carry(4, 20, "-/8,Eb4 Eb4 D4 D4/10,-")
carry(3, 30, "C4 D4 C4 C4/10,Eb4 G4 G4/6,Eb4 Eb4/6,-")
carry(2, 40, "G3 G3/10,Eb3 Eb3 C4 Ab3 Ab3/10,-")
carry(3, 45, "-/12,G4 G4 D4 Eb4 Eb4/10,C4 C4 C4/10,-")
carry(2, 56, "F3 F3/10,Ab3 G3 G3/10,Eb3")
carry(3, 57, "-/6,C4 Eb4 Eb4/8,-")
carry(3, 61, "-/10,G4 G4/10,F4 D4 C4 C4/10,Eb4 Eb4 G4 G4 G4/10,F4 D4 D4/10,B3 C4 C4/10,Eb4 G4 G4/10,Eb4")
carry(2, 64, "Eb3 Eb3/10,G3 G3 G3/10,Eb3 D3 D3/10,G3 G3 G3 G3 G3/10,Eb3 Eb3 Eb3/10,G3")
carry(1, 66, "C3 C3/10,G2 G2 G2 D3 G2 C3 G2/10,-")
carry(4, 67, "-/12,C5 C5 C5/10,D5 D5 D5/10,-")
carry(2, 80, "Eb3 G3")
carry(3, 79, "-/10,Bb3 C4 Eb4/8,-")
carry(0, 104, "C2 C2/6,-")
carry(3, 104, "C4 C4/10,-")
carry(4, 101, "-/10,G4 F4 F4 Eb4 Eb4/6,-")
carry(3, 108, "-/10,C4 C4 G3 G3/10,B3 C4 C4/8,-")
carry(2, 109, "-/6,F3")
carry(0, 184, "F2 F2/6,-")
carry(4, 184, "Ab4/6,-")
carry(4, 188, "-/8,Eb4 F4 G4 G4/6,B4 C5/6,-")
carry(0, 190, "G1 G1")
carry(3, 214, "-/8,Bb3 Bb3 C4 C4/8,-")
carry(0, 216, "F2 F2/10,-")
carry(3, 221, "-/8,G3 G3 G3")
carry(0, 223, "C2")
# Short Italian bow tremolos. Let their rate emerge from the recorded
# performance instead of retriggering a static patch on a subdivision.
carry(6, 61, "-/8,G3 G3 G3 G3/8,-")
carry(6, 68, "G3 G3 G3 D4/10,F4 Eb4 Eb4/6,-")
carry(6, 134, "-/8,D4 D4/10,G4 G4 Eb4 Eb4/6,-")
carry(6, 140, "-/10,C4 D4 G4 G4 F4 Eb4 D4 D4 G4 G4 G4 G4 G4 G4/10,-")
carry(6, 181, "-/12,Ab3 G3 G3 F3 F3/8,-")
carry(6, 188, "-/6,C4 C4 C4 D4 Eb4 Eb4/10,-")
carry(6, 204, "-/6,G4 Ab4 G4 G4 G4 G4/6,-")
for t, p, d in tune:
    lines[1 if 104 <= t // 16 < 112 or t // 16 >= 216 else 5].append([t, t + d, p])
for line in lines:
    line.sort()
    assert all(a[1] <= b[0] for a, b in zip(line, line[1:]))
# Tie common tones even across barlines and section markers. The chart melody
# is left exactly as written, including the rests.
for i, line in enumerate(lines):
    if i == 5:
        continue
    tied = []
    for a, b, m in line:
        if (
            tied
            and a == tied[-1][1]
            and m == tied[-1][2]
            and not (i == 1 and (104 <= a / 16 < 112 or a / 16 >= 216))
        ):
            tied[-1][1] = b
        else:
            tied.append([a, b, m])
    lines[i] = tied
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
    79: ("25m2a", -0.8, "25f2a", -0.8),
    82: ("28m2a", -8.5, "28f2a", -2.0),
    85: ("31m2a", -1.2, "31f2a", 7.8),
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


rng = np.random.default_rng(482112)

# Continuous dynamics across ties, with a different high point each phrase.

curve = np.array(
    [
        (0, 0.26),
        (1.45, 0.53),
        (2, 0.48),
        (3.62, 0.29),
        (4.72, 0.51),
        (5.28, 0.48),
        (7.85, 0.19),
        (8.2, 0.23),
        (9.44, 0.58),
        (11.84, 0.35),
        (12.45, 0.42),
        (14.65, 0.62),
        (15.67, 0.36),
        (16.24, 0.42),
        (18.7, 0.47),
        (19.85, 0.33),
        (22.42, 0.51),
        (23.86, 0.26),
        (24.1, 0.34),
        (26.5, 0.43),
        (27.85, 0.38),
        (29.6, 0.49),
        (30.4, 0.46),
        (31.85, 0.13),
        (36, 0.28),
        (37.46, 0.44),
        (39.96, 0.15),
        (46, 0.28),
        (46.82, 0.48),
        (47.84, 0.20),
        (52, 0.27),
        (53.42, 0.55),
        (55.96, 0.21),
        (60, 0.34),
        (62.56, 0.62),
        (63.84, 0.44),
        (64.51, 0.51),
        (66.48, 0.40),
        (68.32, 0.54),
        (70.55, 0.73),
        (71.32, 0.55),
        (71.84, 0.61),
        (72.2, 0.66),
        (74.8, 0.42),
        (76, 0.41),
        (77.42, 0.70),
        (79.84, 0.21),
        (82, 0.31),
        (83.5, 0.64),
        (85.9, 0.47),
        (86.63, 0.59),
        (87.86, 0.20),
        (88, 0.37),
        (89.57, 0.66),
        (91.85, 0.49),
        (92.66, 0.82),
        (94.62, 0.70),
        (95.78, 0.46),
        (96, 0.59),
        (97.92, 0.41),
        (98.7, 0.61),
        (99.55, 0.47),
        (100.46, 0.50),
        (101.52, 0.36),
        (102.48, 0.54),
        (103.56, 0.29),
        (104.24, 0.24),
        (105.36, 0.67),
        (107.8, 0.31),
        (109.53, 0.63),
        (111.63, 0.31),
        (112, 0.37),
        (112.74, 0.64),
        (113.43, 0.58),
        (115.76, 0.44),
        (116.72, 0.79),
        (117.38, 0.72),
        (119.65, 0.54),
        (120.85, 0.87),
        (121.43, 0.77),
        (123.72, 0.56),
        (125.45, 0.82),
        (126.95, 0.74),
        (127.85, 0.38),
        (128, 0.54),
        (128.82, 0.89),
        (129.6, 0.71),
        (132.23, 0.99),
        (133.83, 0.79),
        (134.52, 0.91),
        (135.86, 0.62),
        (136.74, 0.92),
        (137.63, 0.77),
        (139.24, 0.94),
        (140.14, 0.86),
        (141.18, 1.05),
        (142.64, 0.96),
        (143.62, 0.75),
        (144.47, 0.91),
        (145.57, 1.02),
        (146.44, 0.93),
        (147.39, 0.99),
        (148.43, 1.12),
        (149.11, 1.05),
        (150.39, 1.22),
        (150.66, 1.10),
        (151.23, 0.74),
        (151.74, 0.84),
        (152.2, 0.93),
        (152.8, 0.97),
        (155.77, 0.80),
        (156.8, 1.04),
        (159.73, 0.81),
        (160.89, 1.05),
        (163.85, 0.87),
        (165.53, 1.02),
        (167.75, 0.74),
        (168, 0.82),
        (168.79, 1.04),
        (171.74, 0.80),
        (172.7, 1.07),
        (175.59, 0.84),
        (176.86, 1.09),
        (179.75, 0.87),
        (181.46, 1.04),
        (182.59, 0.95),
        (183.7, 0.56),
        (184.19, 0.36),
        (184.83, 0.62),
        (185.47, 0.54),
        (187.75, 0.35),
        (189.38, 0.60),
        (190.72, 0.50),
        (191.39, 0.69),
        (191.85, 0.75),
        (192.25, 0.87),
        (192.77, 1.08),
        (195.71, 0.85),
        (196.77, 1.12),
        (199.65, 0.88),
        (200.79, 1.18),
        (203.72, 0.92),
        (205.39, 1.15),
        (206.65, 1.03),
        (207.92, 0.54),
        (208.72, 0.82),
        (211.84, 0.42),
        (212.75, 0.60),
        (213.82, 0.37),
        (214.48, 0.43),
        (215.86, 0.28),
        (216.09, 0.29),
        (216.83, 0.64),
        (217.77, 0.48),
        (218.29, 0.56),
        (220, 0.31),
        (221.52, 0.46),
        (222.63, 0.31),
        (223.32, 0.33),
        (224.1, 0.06),
        (224.51, 0.0),
        (228.0, 0.0),
    ]
)
dynamic = PchipInterpolator(*curve.T)
catalog = json.loads((out / "pitch.json").read_text())
banks = {}
for name, (root, cents, begin, stop) in catalog.items():
    # The second partial dominates the spectrum of a few soft instruments.
    cents -= round(cents / 1200) * 1200
    family = {"LLVln": "solo", "ViolaEns": "viola", "Violas": "trem", "VlnEns": "violin", "susvib": "cello"}[
        name.split("_")[0]
    ]
    loud = name.endswith("_f.wav") or "_v2" in name or "_v3" in name
    banks.setdefault((family, loud), {})[root] = (name, cents, begin, stop)


@lru_cache(None)
def chamber(name):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        fs, x = wavfile.read(samplebank.home / name)
    assert x.ndim == 2 and x.shape[1] == 2
    x = x.astype(float)
    x /= np.max(abs(x))
    x = signal.sosfilt(signal.butter(2, 63, fs=fs, btype="highpass", output="sos"), x, axis=0)
    # Broad dynamics come from the individual desks, preserving the player's
    # natural vibrato and the small-scale energy changes in each bow.
    weight = np.sqrt(np.maximum(1e-7, ndimage.uniform_filter1d((x * x).mean(1), size=round(fs * 0.32))))
    x /= np.maximum(np.percentile(weight, 62) * 0.38, weight)[:, None] ** 0.66
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) * 0.5
    side *= np.clip(0.58 * mid.std() / (side.std() + 1e-10), 0.30, 1.25)
    return fs, np.stack([ndimage.spline_filter1d(ch, order=3) for ch in (mid + side, mid - side)])


def readbow(family, m, loud, connected, sec, prior, after, lead, duration, solo):
    if family == "bass":
        root = min([29, 32, 40], key=lambda i: abs(i - m))
        row = takes[root]
        name, cents = row[-2:] if loud else row[:2]
        src = take(name)
        fs, begin, stop = sr, 0.10, src.shape[1] / sr - 0.15
    else:
        bank = banks[family, loud and family != "trem"]
        root = min(bank, key=lambda i: abs(i - m))
        name, cents, begin, stop = bank[root]
        fs, src = chamber(name)
    hz = fs * 2 ** ((m - root - (cents + rng.uniform(-1.8, 1.8)) * 0.01) / 12)
    # The outgoing and incoming player share a small portamento. Keep it
    # short on semitone resolutions and let the larger shifts sing.
    dt = sec - lead
    shift = 0.0
    if prior is not None:
        strength = 0.135 if solo else 0.026
        drift = np.clip(prior - m, -4, 4) * strength
        shift = drift * np.clip((0.067 - dt) / 0.107, 0, 1) ** 2
    if after is not None:
        drift = np.clip(after - m, -4, 4) * (0.087 if solo else 0.016)
        shift += drift * np.clip((dt - duration + 0.066) / 0.124, 0, 1) ** 2
    # Preserve the vibrato of each real take rather than adding an LFO.
    idx = hz * sec if np.ndim(shift) == 0 else hz / sr * np.cumsum(1.0 + shift * 0.05776)

    def read(pos):
        assert pos[0] >= 0 and pos[-1] < src.shape[1], (name, pos[0], pos[-1], src.shape[1])
        return np.stack([ndimage.map_coordinates(ch, [pos], order=3, prefilter=False) for ch in src], 1)

    # The first note uses a real bow onset. A tied note starts in the
    # sustained body of a take. Very long pedal points change bows off-grid.
    start = max(0.002, begin - 0.058) if not connected else begin + rng.uniform(0.32, 1.4)
    limit = (stop - 0.15) * fs
    if idx[-1] < limit - start * fs:
        if connected:
            start = rng.uniform(start, min(stop - 0.15 - idx[-1] / fs, start + 3.65))
        v = read(idx + start * fs)
    else:
        v = np.zeros((len(sec), 2))
        a = 0
        cross = round(sr * rng.uniform(0.32, 0.48))
        ramp = np.sin(np.linspace(0, np.pi / 2, cross))
        while a < len(sec):
            b = min(len(sec), np.searchsorted(idx, idx[a] + limit - start * fs))
            assert b - a > cross
            chunk = read(idx[a:b] - idx[a] + start * fs)
            if a:
                chunk[:cross] *= ramp[:, None]
            if b < len(sec):
                chunk[-cross:] *= ramp[::-1, None]
            v[a:b] += chunk
            if b == len(sec):
                break
            a = b - cross
            start = begin + rng.uniform(0.31, 1.24)
    v /= max(1e-9, np.std(v))
    return v


# The string leader is always a real solo violin. At the climaxes more
# players double the melody, arriving a fraction behind the principal.
desks = [(0.12, 0.66), (0.33, 0.77), (0.19, 0.62), (-0.06, 0.59), (-0.42, 0.60), (-0.18, 1.24), (0.16, 0.329)]


def play(i, t, end, m, previous, following):
    pan, level = desks[i]
    bar = t / 16
    cellist = i == 1 and (104 <= bar < 112 or bar >= 216)
    if cellist:
        pan, level = 0.14, 1.28
    solo = cellist or i == 5
    family = ["bass", "cello", "viola", "viola", "violin", "solo", "trem"][i]
    if i == 5 and m < 55:
        family = "viola"
    if i == 0 and m >= 36:
        family = "cello"
    if i == 2 and m < 51:
        family = "cello"
    if i == 3 and m >= 64:
        family = "violin"
    if i == 4 and 150.4 <= bar < 153:
        level *= 1.35
    if i == 6 and 146 <= bar < 152:
        level *= 1.22
    previous_pitch = previous[2] if previous and previous[1] == t else None
    next_pitch = following[2] if following and following[0] == end else None
    joined = previous_pitch is not None
    leaving = next_pitch is not None
    power = float(dynamic((t + end) / 32))
    strong = power > rng.uniform(0.655, 0.88)
    duration = (end - t) * u / sr
    if joined:
        overlap = (0.068 if solo else 0.121) * rng.uniform(0.82, 1.15)
        offset = rng.uniform(-0.018, 0.015) if solo else rng.uniform(-0.047, 0.032)
        lead = overlap - offset
    else:
        lead = rng.uniform(0.079, 0.154) if solo else rng.uniform(0.132, 0.249)
    at = max(0, t * u - round(sr * lead))
    lead = (t * u - at) / sr
    release = (0.077 if solo else 0.139) * rng.uniform(0.85, 1.18) if leaving else rng.uniform(0.31, 0.64)
    frames = end * u - at + round(sr * release)
    sec = np.arange(frames) / sr
    portion = np.clip((sec - lead) / duration, 0, 1)
    # Each line moves with its own pressure and bow. The soloist's dynamic
    # is more independent from the accompaniment at each re-entry.
    speed = rng.uniform(0.69, 1.39)
    bow = np.sin(np.pi * portion**speed)
    natural = 1 + rng.uniform(0.078, 0.228) * bow + rng.uniform(-0.092, 0.092) * (2 * portion - 1)
    dyn = dynamic((at + np.arange(frames)) / B)
    if i == 6:
        natural *= 0.54 + 0.62 * portion
    if solo:
        local = 0.78 * dyn + 0.22 * power * (0.90 + 0.20 * bow)
    else:
        local = 0.68 * dyn + 0.32 * dynamic((at + np.arange(frames)) / B + rng.uniform(-0.19, 0.13))
    y = readbow(family, m, strong, joined, sec, previous_pitch, next_pitch, lead, duration, solo)
    if i == 5 and m >= 55:
        # A more intimate instrument in the opening and a full section later.
        v = readbow("violin", m, strong and power > 0.86, True, sec, None, None, lead, duration, False)
        alpha = np.clip(0.10 + (0.98 if bar >= 112 else 0.60) * local, 0.19, 1.17)
        y = np.cos(alpha)[:, None] * y + np.sin(alpha)[:, None] * v
    # Bow pressure moves harmonics in and out during a swell.
    bright = signal.sosfilt(signal.butter(2, 6900 if i < 5 else 8400, fs=sr, output="sos"), y, axis=0)
    dark = signal.sosfilt(signal.butter(2, 1280 if i < 4 else 1890, fs=sr, output="sos"), y, axis=0)
    y = dark + (bright - dark) * np.clip(local * 0.7 + 0.17 * bow + 0.081, 0.19, 1.0)[:, None]
    if i == 5:
        y -= 0.193 * signal.sosfilt(
            signal.butter(1, [1940, 3870], fs=sr, btype="bandpass", output="sos"), y, axis=0
        )
    if i == 0 or cellist:
        y = 0.63 * y + 0.37 * y.mean(1, keepdims=True)
    y *= np.sqrt([1 - pan, 1 + pan])
    y /= np.std(y)
    fade = 2 * overlap if joined else min(0.27, 0.115 + duration * 0.066)
    q = np.minimum(1, sec / fade)
    r = np.minimum(1, (sec[-1] - sec) / (release * (1.96 if leaving else 1.32)))
    env = (
        natural
        * np.sin(0.5 * np.pi * q) ** (1 if joined else 1.47)
        * np.sin(0.5 * np.pi * r) ** (1 if leaving else 1.74)
    )
    return at + Z, y * (env * local * level * rng.uniform(0.947, 1.052))[:, None]


windows = [
    (0, 16),
    (16, 32),
    (32, 60),
    (60, 64),
    (64, 68),
    (68, 72),
    (72, 76),
    (76, 96),
    (96, 104),
    (104, 112),
    (112, 128),
    (128, 144),
    (144, 150),
    (150, 151),
    (151, 152),
    (152, 168),
    (168, 184),
    (184, 190),
    (190, 192),
    (192, 208),
    (208, 216),
    (216, 224),
]


def db(x):
    return round(float(20 * np.log10(max(1e-8, x))), 2)


def main():
    samplebank.ready()
    for t, m, d in tune:
        assert [t, t + d, m] in lines[1 if 104 <= t // 16 < 112 or t // 16 >= 216 else 5], (t, m, d)
    for m in [67, 71, 55]:
        assert any(a <= 151 * 16 and b >= 152 * 16 and p == m for row in lines for a, b, p in row), m
    track = np.zeros((N, 2), "f")
    for i, line in enumerate(lines):
        print("desk", i, len(line), max(b - a for a, b, m in line), flush=True)
        for j, (t, end, m) in enumerate(line):
            pre = None if j == 0 else line[j - 1]
            post = None if j == len(line) - 1 else line[j + 1]
            a, y = play(i, t, end, m, pre, post)
            track[a : a + len(y)] += y
    # Fuse the desks with asymmetrical, short early stage reflections. The
    # large concert hall and its long tails are provided by the main mixer.
    ir = Path("/Library/Audio/Impulse Responses/Apple/03 Small Spaces/01 Rooms/01.0s Live Stage-OST.SDIR")
    import subprocess

    raw = subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(ir), "-ar", str(sr), "-ac", "2", "-f", "f32le", "-"]
    )
    impulse = np.frombuffer(raw, "<f4").reshape(-1, 2).copy()
    impulse[:220] *= np.linspace(0.0, 1.0, 220)[:, None]
    stage = np.zeros_like(track)
    for ch in [0, 1]:
        stage[:, ch] = signal.oaconvolve(track[:, ch] * 0.62 + track[:, 1 - ch] * 0.38, impulse[:, 1 - ch])[:N]
    # Discard only FFT round-off outside the physical support of the hall.
    assert np.max(abs(stage[:Z])) < 0.0001 and np.max(abs(stage[-sr:])) < 0.0001
    stage[:Z] = 0
    stage[-sr:] = 0
    track += stage * (0.198 * np.std(track) / np.std(stage))
    track *= 10 ** (-17 / 20) / np.std(track[Z + 168 * B : Z + 184 * B])
    mask = abs(track) > 0.75
    track[mask] = np.sign(track[mask]) * (0.75 + 0.218 * np.tanh((abs(track[mask]) - 0.75) / 0.218))
    assert np.isfinite(track).all() and np.max(abs(track)) < 1 and not track[-sr:].any() and not track[:Z].any()
    assert track.shape == (N, 2) and track.dtype == np.float32
    for a, b in [(14, 22), (60, 76), (95, 108), (148, 154), (181, 193), (208, 224)]:
        floor = min(np.std(track[Z + k * u : Z + (k + 2) * u]) for k in range(16 * a, 16 * b, 2))
        print("bridge", a, b, db(floor))
        assert floor > 1e-4
    print("peak", db(np.max(abs(track))), "rms", db(np.std(track)), "mono", db(np.std(track.mean(1))))
    for a, b in windows:
        y = track[Z + int(a * B) : Z + b * B]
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
    wavfile.write(out / "new.wav", sr, track)
    (out / "new.wav").replace(out / "strings.wav")


if __name__ == "__main__":
    main()
