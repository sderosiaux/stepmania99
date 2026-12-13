"""Compose the drum part and validate its score without loading samples."""

import json
from collections import Counter
from pathlib import Path

BEAT = range(0, 16, 4)
score = []


def hit(b, k, r, v, **p):
    assert 0 <= k < 16 and 0 <= b < 224 and v > 0
    score.append((16 * b + k, r, round(float(v), 5), p))


def roll(b, steps, lo, hi, pitch=-1, rise=0, drags=()):
    # Paired stick strokes with a leading hand on the strong subdivisions.
    step = 1 / max(1, len(steps) - 1)
    for j, k in enumerate(steps):
        w = j * step if j < len(steps) - 1 or j == 0 else 1.0
        a = (1, 0.75, 0.92, 0.81)[k % 4] * (1, 0.97, 1, 0.92)[k // 4]
        hit(b, k, "snare", (lo + (hi - lo) * w) * a, roll=True, pitch=pitch + rise * w, drag=k in drags)


def fill(b, line):
    for k, s, v in line:
        if s in ("s", "d"):
            hit(b, k, "snare", v, roll=True, drag=s == "d")
        elif s == "g":
            hit(b, k, "ghost", v)
        else:
            hit(b, k, "tom", v, size=s)


def swell(b, k, d, v):
    hit(b, k, "reverse", v, span=d)


def pulse_floor(b, amp=1, back=0.84, hat=0.147, motion=1, cut=0, until=16):
    for j, k in enumerate(BEAT):
        if k >= until:
            break
        hit(b, k, "kick", amp * (1, 0.993, 1, 0.99)[j], cut=cut)
        if j % 2 and back:
            hit(b, k, "snare", back * (1 if j == 1 else 0.968), dark=cut)
        if hat:
            index = (j + 3 * b) % 4
            hit(
                b,
                k + 2,
                "open",
                hat * (1, 0.94, 1.04, 0.91)[index],
                length=(1.04, 0.72, 1.17, 0.89)[index],
                pan=0.12,
            )
        if motion >= 1 and k in ((0, 8) if b % 2 else (4, 12)) or motion >= 3:
            hit(b, k + 3, "hat", (0.065, 0.061, 0.071, 0.076)[j], pan=-0.37)
        if motion >= 2 and ((j + b) % 2 == 1 or motion >= 4):
            hit(b, k + 1, "hat", (0.048, 0.065, 0.050, 0.062)[j], pan=0.39)
        if motion >= 5:
            hit(b, k, "hat", 0.063 if j % 2 == 0 else 0.043, pan=0.06)


def marching(b, v):
    # A low reply to the held chords. The meter stays firmly 4/4.
    for k, c in ((0, 1), (6, 0.94), (12, 0.83)):
        hit(b, k, "tom", v * c, size={0: 2, 6: 1, 12: 0}[k], damp=True)


def sand(b, v):
    for k, a in enumerate(
        (0.79, 0.41, 0.58, 0.95, 0.51, 0.44, 1, 0.67, 0.83, 0.52, 0.43, 0.98, 0.51, 0.63, 0.95, 0.66)
    ):
        hit(b, k, "shaker", v * a)


def spark(b, v):
    for k in ((2, 7, 10, 15), (2, 5, 8, 14), (3, 6, 11, 14), (2, 6, 9, 13))[b % 4]:
        hit(b, k, "tamb", v * (1 if k % 2 == 0 else 0.81))


def bronze(b, v, dbl=False):
    for k in range(0, 16, 2 if dbl else 4):
        hit(b, k, "ride", v * (1, 0.46, 0.83, 0.58)[(k // 2) % 4], bell=k == 0 and b % 4 == 0)


def stick(b, v, shift=0):
    for k, a in (
        ((3, 0.90), (7, 0.66), (10, 1)),
        ((1, 0.61), (6, 1), (11, 0.86), (15, 0.72)),
        ((3, 0.87), (9, 0.80), (11, 1)),
        ((2, 0.79), (5, 0.65), (7, 0.91), (13, 0.73)),
    )[(b + shift) % 4]:
        hit(b, k, "rim", a * v, pan=0.51 if k < 8 else -0.42)


def strike(b, k, v, short=False, cut=0, size=2):
    hit(b, k, "kick", v, cut=cut)
    hit(b, k, "tom", v * 0.89, size=size, large=True)
    hit(b, k, "snare", v * 0.93, roll=short, drag=True, pitch=-1.35)
    hit(b, k, "crash", v * (0.79 if short else 1.22), short=short)


def arrange():
    # The string prelude leads to a distant processional beat.
    for b in range(16, 20):
        j = b - 16
        for k in ((0,), (0, 12), (0, 6, 12), (0, 6, 10, 12, 14))[j]:
            hit(
                b,
                k,
                "tom",
                (0.46 + 0.095 * j) * (1 if k == 0 else 0.82),
                size=2 if k == 0 else int(k >= 10),
                large=True,
            )
    for b in range(20, 32):
        w = (b - 20) / 11
        pulse_floor(
            b,
            0.71 + 0.29 * w,
            0.46 + 0.36 * w if b >= 24 else 0,
            0.065 + 0.070 * w if b >= 24 else 0,
            int(b >= 28),
            cut=0.85 * (1 - w) ** 1.7,
        )
        if b < 24:
            marching(b, 0.47)
        if 22 <= b < 24:
            for k in [2, 6, 10, 14]:
                hit(b, k, "hat", 0.048, pan=0.11)
        if b >= 28:
            stick(b, 0.31)
    roll(23, [8, 10, 12, 13, 14, 15], 0.18, 0.45, -2, 1.5, [12])
    hit(24, 0, "crash", 0.57)
    fill(27, [(7, "g", 0.24), (11, 0, 0.39), (14, 1, 0.48), (15, 2, 0.53)])
    swell(31, 8, 8, 0.59)
    roll(31, [7, 9, 10, 11, 13, 14, 15], 0.26, 0.66, -1.2, 1.9, [7, 13])

    # Open the top over two sixteen-bar phrases, then pull it back in bar 62.
    for b in range(32, 62):
        j = b - 32
        pulse_floor(b, motion=1 + j // 8)
        if j % 8 == 0:
            hit(b, 0, "crash", 0.9 if j % 16 == 0 else 0.62)
        if j < 8 or 16 <= j < 24:
            stick(b, 0.40, 1)
        if 4 <= j < 12 or j >= 18:
            sand(b, 0.86)
        if j >= 12 and j < 20:
            spark(b, 0.72)
        if j >= 24:
            bronze(b, 0.86)
    fill(35, [(7, "g", 0.25), (13, "g", 0.21), (15, "s", 0.43)])
    fill(39, [(9, 0, 0.51), (11, 1, 0.48), (13, "g", 0.21), (14, 2, 0.64)])
    swell(43, 12, 4, 0.41)
    fill(47, [(7, "d", 0.43), (10, 0, 0.53), (11, 1, 0.64), (13, "s", 0.52), (14, "s", 0.56), (15, "s", 0.70)])
    fill(51, [(3, "g", 0.23), (11, "g", 0.28), (14, 0, 0.47)])
    roll(55, [9, 10, 13, 14, 15], 0.41, 0.71, -0.6, 1.55, [13])
    swell(55, 12, 4, 0.60)
    fill(59, [(7, "g", 0.24), (9, 0, 0.48), (11, 0, 0.54), (13, 1, 0.62), (15, 2, 0.65)])
    pulse_floor(62, 0.97, 0.71, 0, 0, 0.08)
    pulse_floor(63, 0.83, 0.49, 0, 0, 0.31, 8)
    fill(63, [(0, 2, 0.54), (6, 1, 0.57)])

    # Three orchestral impacts, then double the subdivision twice.
    for b in range(64, 68):
        for j, k in enumerate((0, 6, 12)):
            strike(b, k, (0.94 + 0.02 * (b - 64)) * (1, 0.95, 0.98)[j], True, 0.07 if j == 2 else 0, (2, 1, 2)[j])
    for b in range(68, 71):
        j = b - 68
        roll(
            b,
            range(0, 16, 4 >> j),
            0.54 + 0.13 * j,
            0.69 + 0.14 * j,
            -2.5 + 1.6 * j,
            1.9 if j < 2 else 3.2,
            [0, 8],
        )
        for k in BEAT if j == 0 else (0, 8) if j == 1 else (0,):
            hit(b, k, "tom", 0.77 - 0.09 * j, size=2 if k % 8 == 0 else 1, large=True)
            hit(b, k, "kick", 0.93 - 0.12 * j, cut=0.07 + 0.21 * j)
    swell(70, 8, 8, 0.74)
    strike(71, 0, 1, True)

    # Low-pitched and restrained at first, evolving toward an open ride.
    for b in range(72, 104):
        j = b - 72
        if b == 103:
            strike(b, 0, 0.87)
            continue
        if j >= 24:
            w = (j - 24) / 7
            pulse_floor(
                b,
                1 - 0.28 * w,
                0.82 - 0.54 * w if j < 29 else 0,
                0.139 - 0.089 * w if j < 30 else 0,
                max(0, 3 - (j - 24)),
                cut=0.82 * w,
                until=8 if j == 30 else 16,
            )
            if j < 28:
                sand(b, 0.91 - 0.58 * w)
            if j == 24:
                hit(b, 0, "crash", 0.79)
            continue
        pulse_floor(b, motion=2 + j // 8)
        if j % 8 == 0:
            hit(b, 0, "crash", 1 if j % 16 == 0 else 0.82)
        if j < 8 or j >= 16:
            stick(b, 0.5, 2)
        if 4 <= j < 20:
            sand(b, 0.97)
        if j >= 12:
            bronze(b, 0.94, j >= 20)
        if j >= 20:
            spark(b, 0.84)
        if j in [0, 2, 4, 6]:
            marching(b, 0.31)
    fill(75, [(7, 0, 0.44), (10, 1, 0.48), (13, "g", 0.25), (15, 2, 0.63)])
    roll(79, [7, 10, 11, 13, 14, 15], 0.36, 0.68, -1.9, 2.6, [7, 13])
    swell(79, 8, 4, 0.61)
    fill(83, [(7, "g", 0.26), (11, "d", 0.42), (14, "s", 0.58)])
    fill(87, [(9, 0, 0.45), (10, 1, 0.59), (11, 2, 0.66), (13, "s", 0.51), (15, "s", 0.69)])
    swell(91, 12, 4, 0.47)
    fill(95, [(7, "g", 0.31), (10, "d", 0.59), (11, "s", 0.49), (13, 0, 0.59), (14, 1, 0.67), (15, 2, 0.76)])
    fill(99, [(10, 0, 0.42), (13, 1, 0.37), (15, 2, 0.56)])

    # Rest under the strings, then start the measured orchestral crescendo.
    for b in range(136, 144):
        j = b - 136
        for k in ((0,), (12,), (0,), (6, 12), (0, 12), (0, 6), (0, 6, 12), (0, 6, 12, 14))[j]:
            hit(
                b,
                k,
                "tom",
                (0.43 + 0.074 * j) * (0.92 if k else 1),
                size=2 if k != 6 else 1,
                large=True,
                damp=True,
            )
    for b in range(144, 150):
        j = b - 144
        roll(
            b,
            range(0, 16, 4 >> (j // 2)),
            0.33 + 0.098 * j,
            0.46 + 0.108 * j,
            -3 + 0.9 * j,
            1.12 if j < 5 else 2.5,
            (0, 8, 12) if j < 4 else (0, 8),
        )
        for k in ((0, 12), (0, 6), (0, 6, 12), (0, 6, 12), (0, 8), (0,))[j]:
            hit(b, k, "tom", 0.61 + 0.055 * j, size=2 if k != 6 else 1, large=True)
    swell(149, 8, 8, 0.86)
    strike(150, 0, 1.0)

    # Two long crescendos beneath the strings. A final eight bars with no
    # pulse, the last two reserved for a snare roll and one beat of resonance.
    for b in range(152, 184):
        j = (b - 152) % 16
        second = b >= 168
        pulse_floor(
            b,
            back=0.845 + 0.027 * second,
            hat=0.147 + 0.004 * second,
            motion=3 + int(j >= 4) + int(j >= 12 or second),
        )
        if j % 8 == 0:
            hit(b, 0, "crash", 1.09 if j == 0 else 0.82)
        if j < 12 or j >= 14:
            sand(b, 0.98 + 0.035 * second)
        if 4 <= j < 12:
            stick(b, 0.48, int(second))
        if j >= 8 or second:
            bronze(b, 0.9 + 0.052 * second, j >= 12 or second and j >= 8)
        if j >= 12 or second and j >= 4:
            spark(b, 0.89)
    fill(155, [(11, 0, 0.42), (14, 1, 0.62)])
    roll(159, [9, 10, 13, 14, 15], 0.41, 0.73, -0.4, 1.5, [9])
    swell(159, 8, 4, 0.57)
    fill(163, [(3, "g", 0.26), (7, "g", 0.24), (14, "d", 0.53)])
    fill(167, [(7, 0, 0.47), (9, 1, 0.56), (11, 2, 0.62), (13, "s", 0.51), (14, "s", 0.62), (15, "d", 0.73)])
    swell(167, 12, 4, 0.73)
    fill(171, [(10, "s", 0.46), (13, "g", 0.24), (15, 0, 0.52)])
    fill(175, [(7, "g", 0.27), (10, 0, 0.46), (11, 1, 0.58), (13, "d", 0.62), (15, 2, 0.72)])
    swell(179, 12, 4, 0.55)
    roll(183, [7, 9, 10, 11, 13, 14, 15], 0.38, 0.82, 0.22, 2.1, [7, 13])
    swell(183, 8, 8, 0.84)
    strike(184, 0, 1.03)
    roll(190, range(0, 16, 2), 0.47, 0.79, -1.94, 1.87, [0, 8])
    roll(191, range(12), 0.77, 1.05, 0.0, 3.75, [0, 8])
    swell(191, 4, 8, 0.85)

    # Last reprise and slow withdrawal of the drum voices.
    for b in range(192, 208):
        j = b - 192
        pulse_floor(b, back=0.87, hat=0.154, motion=5)
        if j % 8 == 0:
            hit(b, 0, "crash", 1.12)
        bronze(b, 1.0, j >= 8)
        if j < 4 or j >= 8:
            spark(b, 0.94)
        if 4 <= j < 12 or j >= 14:
            stick(b, 0.48, 3)
        sand(b, 1.02)
    fill(195, [(7, "g", 0.25), (10, "d", 0.44), (13, 0, 0.53), (15, 1, 0.64)])
    roll(199, [9, 10, 11, 13, 14, 15], 0.52, 0.8, 0.1, 1.93, [13])
    swell(199, 8, 4, 0.7)
    fill(203, [(3, "g", 0.28), (7, 0, 0.48), (10, 1, 0.57), (14, 2, 0.62)])
    fill(207, [(7, "d", 0.47), (9, "s", 0.55), (10, "s", 0.63), (13, 0, 0.61), (14, 1, 0.67), (15, 2, 0.79)])
    hit(208, 0, "crash", 1.0)
    for b in range(208, 215):
        j = b - 208
        w = j / 7
        pulse_floor(
            b,
            1 - 0.32 * w,
            0.81 - 0.48 * w if j < 6 else 0,
            0.14 - 0.078 * w if j < 5 else 0,
            max(0, 4 - j),
            cut=0.86 * w,
            until=8 if j == 6 else 16,
        )
        if j < 4:
            sand(b, 0.89 - 0.57 * w)
        if j < 2:
            bronze(b, 0.82 - 0.56 * w)
    hit(215, 0, "kick", 0.59, cut=0.77)
    hit(215, 0, "tom", 0.57, size=2, large=True, damp=True)


arrange()
score.sort(key=lambda h: h[0])
hits = [h[:3] for h in score]
assert not [p for p, n in Counter((a, r) for a, r, v in hits).items() if n > 1]
for b in range(224):
    t = {k % 16 for k, r, v in hits if k // 16 == b}
    if b < 16 or 104 <= b < 136 or b == 151 or 185 <= b < 190 or b >= 216:
        assert not t
    if 64 <= b <= 67:
        assert t == {0, 6, 12}
    if b in (71, 103, 150, 184):
        assert t == {0}
    if b in (68, 144, 145):
        assert t.issuperset(BEAT)
    if b in (69, 190):
        assert t == set(range(0, 16, 2))
    if b in (70, 148, 149):
        assert t == set(range(16))
    if b == 191:
        assert t == set(range(12))
    q = [k % 16 for k, r, v in hits if k // 16 == b and r == "kick"]
    if 136 <= b < 150:
        assert not q
    if 20 <= b < 63 or 72 <= b < 96 or 152 <= b < 184 or 192 <= b < 208:
        assert q == list(BEAT)


def write_hits():
    out = Path(__file__).resolve().with_name("hits.json")
    out.write_text(json.dumps(hits))
    print(len(score), "events", Counter(r for a, r, v in hits))


if __name__ == "__main__":
    write_hits()
