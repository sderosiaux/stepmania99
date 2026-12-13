"""What Remains. Tick 0 is the downbeat and unit is a sixteenth."""

from strings.scoremap import plan as plan
from strings.scoremap import tune as tune

sr = 44100
U = 4725
B = 16 * U
Z = 8 * U
N = Z + 224 * B + 5 * sr
bpm = 140


def sec(t):
    return (Z + t * U) / sr


chords = {
    "c": (36, [48, 55, 60, 63, 67, 72]),
    "a": (32, [48, 51, 56, 60, 63, 68]),
    "e": (39, [51, 58, 63, 67, 70, 75]),
    "b": (34, [50, 53, 58, 62, 65, 70]),
    "g": (31, [50, 55, 58, 62, 67, 70]),
    "d": (38, [50, 53, 56, 62, 65, 68]),
    "f": (29, [48, 53, 56, 60, 65, 68]),
    "h": (31, [50, 55, 59, 62, 65, 71]),
    "s": (31, [50, 55, 60, 62, 67, 72]),
    "i": (31, [51, 55, 58, 63, 67, 70]),
    "j": (36, [48, 51, 56, 60, 63, 68]),
    "k": (38, [50, 53, 58, 62, 65, 70]),
    "l": (39, [48, 55, 60, 63, 67, 72]),
}


def chord(b):
    return chords[plan[b]]


def gate(b):
    return 64 <= b < 68


def beats(b):
    if b in (68,):
        return [0, 4, 8, 12]
    if b in (69, 190):
        return list(range(0, 16, 2))
    if b in (70,):
        return list(range(16))
    if b in (71, 150):
        return [0]
    if b == 191:
        return list(range(12))
    return []


def motto(b):
    return [0, 3, 6, 9, 12, 14] if b % 2 == 0 else [0, 2, 4, 6, 8, 11, 14]
