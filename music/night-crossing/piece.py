"""Night Crossing. Bar 0 starts two beats in. Ticks are sixteenths, C4=60."""

sr = 44100
U = 4900
B = 16 * U
Z = 8 * U
N = Z + 256 * B + 5 * sr
bpm = 135


def sec(t):
    return (Z + U * t) / sr


chords = {
    "d": (38, [50, 57, 60, 64, 65, 69]),
    "x": (38, [50, 57, 62, 65, 69]),  # Dm9, Dm
    "b": (34, [50, 53, 58, 60, 65, 69]),  # Bbmaj9
    "f": (29, [48, 53, 57, 60, 65, 69]),
    "a": (33, [48, 53, 57, 60, 65, 69]),  # F, F/A
    "c": (36, [48, 55, 60, 64, 67, 74]),
    "e": (40, [48, 55, 60, 64, 67, 72]),  # Cadd9, C/E
    "g": (31, [50, 55, 58, 62, 65, 69]),
    "m": (33, [48, 52, 57, 60, 64, 67]),  # Gm9, Am7
    "s": (33, [52, 55, 57, 62, 64, 69]),
    "h": (33, [49, 52, 57, 61, 64, 67]),  # A7sus4, A7
    "p": (38, [48, 55, 60, 64, 67, 72]),
    "j": (38, [50, 53, 58, 62, 65, 69]),
}  # C/D, Bb/D
plan = "".join(
    """
ddpjbbgc xdpcbagh xxpjxxpc xxbjggsh
xxbbffcc xxbbggsh xdbbggaa xbfcgbsh
bbadggsh bbccdgsh xbfcxbgh xbfcgbgc
bacdbfgc bxfegbsh ddpjaagc xdcegbsh
xmbfggsh bbffccdx bacdbfgc bacdbfgc
bbccdgsh bacdbfgc bacdgbcs bacdbfgc
bxfcgbch bbffccsh bacdbfgc bxfcgbch
xbfcxbgc xxpjgbsh dbacgbhx
""".split()
)
plan = plan[:160] + "bacdgbcs" + plan[160:]
assert len(plan) == 256, len(plan)


def chord(bar):
    return chords[plan[bar]]


def tune(lines):
    return [
        [
            (t, int(p), (ts[i + 1] if i + 1 < len(ts) else end) - t - 0.32)
            for i, (t, p) in enumerate(zip(ts, notes))
        ]
        for ts, notes, end in lines
    ]


a = [0, 3, 5, 7, 12, 14]
A = tune(
    [
        (a, [69, 74, 76, 77, 76, 74], 16),
        ([0, 6, 10, 13], [72, 69, 65, 69], 16),
        (a, [69, 72, 74, 77, 76, 74], 16),
        ([0, 6, 8, 12], [76, 72, 67, 72], 15),
        (a, [69, 74, 76, 77, 81, 79], 16),
        ([0, 4, 7, 12, 14], [77, 74, 72, 70, 69], 16),
        ([0, 3, 5, 7, 14], [67, 70, 72, 74, 70], 16),
        ([0, 6, 10, 13], [69, 64, 67, 69], 16),
    ]
)
p = ([0, 5, 7, 10], [77, 76, 74, 81], 18)
q = [2, 4, 8, 12, 14]
u = [0, 6, 9, 12]
H = tune(
    [
        p,
        (q, [79, 77, 72, 74, 76], 16),
        (u, [76, 79, 76, 72], 16),
        ([0, 10, 13], [74, 69, 72], 16),
        p,
        (q, [79, 77, 72, 76, 77], 16),
        (u, [79, 77, 74, 70], 16),
        ([0, 8, 11, 14], [72, 67, 72, 76], 16),
        p,
        (q, [84, 81, 77, 76, 77], 16),
        (u, [79, 76, 72, 76], 16),
        ([0, 8, 11, 14], [81, 77, 76, 74], 16),
        ([0, 5, 7, 10], [70, 72, 74, 79], 18),
        (q, [77, 74, 70, 69, 70], 16),
        (u, [72, 76, 79, 76], 16),
        ([0, 7, 9, 12], [74, 69, 72, 69], 16),
    ]
)


def refrain(b, *, vary=True):
    # Prolong the resolution across the next bar on the final turn.
    j = (b - 152) % 16 if b < 168 else (b - 216) % 16 if b >= 216 else (b - 176) % 16
    line = H[j]
    if plan[b] == "h":
        line = [(t, 73 if m == 72 else m, d) for t, m, d in line]
    # In the last chorus the lead reaches the sixth before settling.
    if vary and b >= 216:
        variants = {
            217: [79, 77, 81, 79, 77],
            219: [81, 77, 72],
            221: [84, 81, 77, 76, 77],
            223: [79, 76, 72, 76],
            225: [84, 81, 77, 76, 74],
            227: [79, 76, 74, 72],
            230: [79, 76, 72, 76],
            231: [74, 69, 73, 76],
        }
        if b in variants:
            line = [(t, n, d) for (t, m, d), n in zip(line, variants[b], strict=True)]
    return line


def gated(b):
    return b in (*range(72, 76), *range(168, 172))


def rolling(b):
    return b in (76, 77, 78, 172, 173, 174, 212, 213, 214)


def airy(b):
    return b < 16 or 64 <= b < 72 or 112 <= b < 168 or 208 <= b < 212 or b >= 240


beacon = tune(
    [
        ([0, 5, 7, 10], [65, 64, 62, 69], 18),
        ([4, 11], [65, 62], 16),
        ([0, 6, 9], [64, 67, 64], 18),
        ([4, 10], [62, 57], 15),
        ([0, 5, 7, 10], [65, 64, 62, 69], 18),
        ([4, 10, 13], [70, 69, 65], 16),
        ([0, 7, 10], [62, 65, 67], 17),
        ([4, 12], [64, 60], 16),
    ]
)
solo = tune(
    [
        ([0, 5, 7, 10], [65, 64, 62, 69], 17),
        ([3, 7, 10, 14], [72, 69, 65, 62], 16),
        ([0, 6, 9, 12], [64, 67, 72, 76], 17),
        ([3, 7, 12], [74, 72, 67], 16),
        ([0, 5, 7, 10], [70, 69, 67, 74], 18),
        ([2, 5, 10, 13], [72, 70, 65, 62], 16),
        ([0, 8, 11, 14], [64, 67, 69, 74], 16),
        ([0, 8, 13], [73, 69, 64], 16),
    ]
)
coda = tune(
    [
        ([0, 5, 7, 10], [77, 76, 74, 81], 18),
        ([4, 9], [77, 74], 16),
        ([0, 6, 9, 12], [72, 69, 65, 69], 16),
        ([0, 6, 10], [67, 64, 60], 15),
        ([0, 5, 7, 10], [70, 69, 67, 74], 18),
        ([4, 10], [70, 65], 16),
        ([0, 6, 10], [64, 67, 61], 16),
        ([0], [62], 20),
    ]
)
