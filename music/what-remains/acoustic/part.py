"""What Remains, acoustic part. The answer falls a step twice from the high note
of the violin's opening leap, then slips down a fourth. Time is in sixteenths."""

import numpy as np

from piece import U, plan, sr
from strings.scoremap import midi

# Left hand has an open fifth, then reaches over the thumb to the tenor.
# The two inversions sit above a different bass string.
LH = dict(
    c="C2 G2 Eb3 G3 C4",
    a="Ab2 Eb3 C4 Eb4 Ab4",
    j="C2 Ab2 Eb3 Ab3 C4",
    b="Bb2 F3 D4 F4 Bb4",
    f="F2 C3 Ab3 C4 F4",
    i="G2 Eb3 Bb3 Eb4 G4",
    g="G2 D3 Bb3 D4 G4",
    l="Eb2 C3 G3 C4 Eb4",
    h="G2 D3 B3 D4 G4",
    k="D2 Bb2 F3 D4 F4",
    s="G2 D3 C4 D4 G4",
)
LH = {k: [midi(i) for i in v.split()] for k, v in LH.items()}
step = U / sr


def performance():
    rng = np.random.default_rng(141247)
    score = {}

    def hit(b, k, m, d, v, hand="R", lay=0.0, g=1.0):
        t = 16 * b + k
        # The wrists move together, especially over the half cadence. The tenor anticipates
        # the right hand slightly and the melodic top note follows the chord.
        slack = 0.011 if b < 16 or 103 <= b < 136 or b >= 214 or b in (71, 151, 191) else 0.005
        sway = slack * (0.54 * np.sin(t * 0.187) + 0.43 * np.sin(t * 0.059 + 0.91) + 0.22 * np.sin(t * 0.5))
        lag = round(lay + (0.003 if hand == "R" else -0.004) + sway + rng.normal(0, 0.0026), 5)
        dv = rng.normal(0, 1.7) + 1.3 * np.sin(t * 0.73)
        strong = round(v + dv, 2)
        gate = round((d * (1 + rng.uniform(-0.09, 0.06))) * step, 4)
        if (t, m) not in score or score[t, m][3] < strong:
            score[t, m] = (t, m, gate, strong, g, lag, hand)

    def line(b, s, v, quiet=0):
        # Explicit entrance offsets, pitches and finger lengths. The pedal carries gaps.
        for item in s.split():
            at, pitches, d, *dv = item.split(".")
            notes = pitches.split("+")
            for j, n in enumerate(notes):
                under = len(notes) - 1 - j
                hit(
                    b,
                    int(at),
                    midi(n),
                    int(d),
                    v + (int(dv[0]) if dv else 0) - 9 * under,
                    lay=-0.009 * under,
                    g=1 - quiet * 0.10,
                )

    def left(b, v, pattern="0:0 4:1 8:2", soft=0):
        chord = LH[plan[b]]
        for entry in pattern.split():
            t, n = map(int, entry.split(":"))
            hit(
                b,
                t,
                chord[n],
                6.6 if not n else 5.1,
                v - [0, 5, 2, 5, 4][n],
                "L",
                g=0.83 if n == 0 else 0.89 - soft * 0.1,
            )

    def answer(b, v):
        line(b, "4.Eb5.5 10.D5.3.-4 14.C5.6.-6", v)
        line(b + 1, "6.G4.8.-10", v)

    # The cello is the first voice. High, unaccompanied echoes float away from it.
    line(1, "4.G5.6 10.Eb5.5.-5", 39)
    line(2, "4.C5.9.-3", 36)
    line(3, "12.Eb5.6", 31)
    line(5, "4.Bb4.4 8.Eb5.6.3 14.G5.5.-2", 38)
    line(6, "8.F5.4.-4 12.D5.6.-7", 39)
    line(7, "8.Bb4.9", 35)
    left(8, 34, "0:0 4:1 10:3")
    line(9, "4.C5.6 12.F4.3.-5", 40)
    left(10, 39, "0:0 4:1 12:2")
    answer(10, 44)
    left(12, 41, "0:0 4:1 10:2")
    line(12, "6.Eb5.3 10.Bb4.4.-3 14.C5.5", 45)
    left(13, 38, "0:0 6:1 10:2")
    line(13, "6.G4.6.-5 12.D5.5", 46)
    left(14, 42, "0:1 4:2")
    line(14, "4.G4+C5.6 12.D5.3.-2", 48)
    left(15, 44, "0:0 4:1 8:2")
    line(15, "6.F4+B4.6 12.D5.2.-4 14.G5.3.-6", 48)

    # Answers persist into the groove. Giving the bass away to the drums leaves room
    # for the low strings and lets the motif take on a lighter up-beat accent.
    for b in [16, 18, 20, 22]:
        left(b, 43 - 1 * (b - 16), "0:1 3:2")
    answer(16, 53)
    line(18, "2.G4+Eb5.6 10.C5.4.-4", 47)
    line(19, "6.D5.2.-5 8.Eb5.8", 43)
    line(20, "4.C5.5 10.Bb4.3.-4 14.Ab4.7.-6", 48)
    line(21, "10.C4.5", 38)
    line(22, "6.Bb4+F5.4 12.D5.6.-3", 47)
    line(23, "8.G4.6.-4 14.Bb4.4.-6", 43)
    line(24, "0.Eb4+C5.8", 50)
    line(27, "10.G4.5 14.Eb5.6.4", 43)
    line(28, "8.C5.7.-3", 43)
    line(30, "4.G4+D5.7 12.C5.3.-5", 47)
    line(31, "2.F4+B4.9", 46)
    line(32, "0.Eb4+C5.7.3", 47)
    line(36, "4.C5+G5.6 12.Eb5.4.-5", 44)
    line(37, "8.C5.6.-6", 43)
    line(38, "4.Bb4+Eb5.10", 43)
    line(39, "6.G4+D5.5.-3", 43)
    for b in [44, 52]:
        line(b, "0.C5+Ab5.8 12.Eb5.4.-6" if b == 52 else "0.C5+Ab5.8 12.F5.4.-6", 48)
        line(b + 1, "8.C5.5.-3", 42)
    line(47, "6.D5.4 10.B4.5.-3", 48)
    line(48, "0.G4+C5.8", 46)
    line(55, "10.F5.3 14.D5.4.-5", 48)
    answer(56, 52)

    # Carry the long sustained line across the three accents, the accelerating
    # drums and the first bass entry. G and D ring over both Gsus4 and G7.
    left(58, 42, "0:2 4:3")
    line(58, "4.Ab4+C5.5 12.F5.4.4", 48)
    line(59, "6.Eb5.4 12.C5.6.-4", 46)
    left(60, 40, "0:1 4:2")
    line(60, "4.C5+Ab5.6 12.Eb5.6.-5", 51)
    line(61, "4.C5+G5.6 12.D5.6.-4", 51)
    left(62, 44, "0:1 4:2")
    line(62, "4.G4+C5.6 12.G4.5.-5", 51)
    line(63, "2.F4+B4.6 10.D5.3.-4 14.B4.4.-5", 52)
    for b in (64, 66, 68, 70):
        left(b, 45 if b < 68 else 48, "0:0 4:1 8:2")
    line(64, "0.Eb4+G4+C5.11 12.G4.7.-9", 56)
    line(65, "6.Eb4+C5.6 12.G4.7.-6", 53)
    line(66, "0.G4+Eb5.9 12.C5.5.-6", 54)
    line(67, "6.Eb4+G4.4 12.C5.6.3", 51)
    line(68, "0.D4+G4.10 12.D5.5.4", 55)
    line(69, "4.G4+C5.6 10.D5.4.2 14.G5.5.6", 54)
    line(70, "4.D5+F5.8 12.B4.4.-5", 55)
    line(71, "0.G4+D5.8.4 8.F5.3 12.D5.3.-4 14.B4.3.-6", 54)
    line(72, "0.Eb4+G4+C5.12.4", 55)
    line(73, "8.G4.5.-3", 48)
    answer(74, 52)
    line(76, "0.C5+Eb5.8", 47)
    line(79, "6.D5.6 14.Bb4.4.-5", 46)
    line(80, "0.G4+C5.8", 48)
    line(83, "8.C5+F5.8", 44)
    line(84, "6.C5+Eb5.7", 47)
    line(87, "4.F4+B4.8 14.D5.3.-3", 45)
    line(88, "0.G4+C5.8", 46)
    line(92, "4.G4+Eb5.8", 47)
    line(94, "6.G4+D5.9", 49)
    line(95, "8.B4.3 12.D5.4.3", 47)
    # First descent to the solo. Piano answers each held bow with one higher
    # voice, then hangs a single high D over the cadence and recedes.
    for b in (96, 98, 100, 102):
        left(b, 42 if b < 100 else 39, "0:1 6:2")
    line(96, "4.Eb5+G5.7 12.D5.4.-3", 54)
    line(97, "6.C5.6 14.Eb5.4.-6", 47)
    line(98, "4.C5+Eb5.6 10.Ab5.5.2", 48)
    line(99, "4.G5.7 12.Eb5.5.-4", 49)
    line(100, "4.Bb4.5 12.G5.5.3", 44)
    line(101, "4.F5.4 8.Eb5.6.-4", 44)
    line(102, "6.Bb4+D5.8", 40)
    line(103, "4.F5.5 10.D5.8.-6", 40)
    # A reply in the gap after the cellist's fourth phrase.
    line(107, "12.G5.8", 31)
    line(108, "8.Eb5.5 14.C5.4.-4", 37)
    line(109, "4.Ab4.9", 35)
    line(110, "4.G4.7 12.C5.3.2", 37)
    left(111, 35, "0:0 4:1 8:2")
    line(111, "4.B4.6 10.D5.4 14.G5.4.-3", 41)
    # Two hands under the first violin. The high voice is now in the orchestra.
    for b in [112, 114, 116, 118, 120, 122]:
        left(b, 41 + (b - 112) // 2, "0:0 4:1 10:2" if b % 4 == 0 else "0:0 3:1 8:2")
        left(b + 1, 38 + (b - 112) // 2, "4:1 10:2")
    line(112, "8.Eb4.8 14.G4.5.3", 43)
    line(113, "4.C4.4.-4 8.G4.5 14.Eb4.3.-5", 42)
    line(114, "4.Eb4.5 10.C5.7.4", 42)
    line(115, "4.Eb4.6 12.C4.4.-5", 41)
    line(116, "6.Eb4+G4.6 14.Bb4.4.2", 45)
    line(117, "6.G4.9.-4", 43)
    line(118, "4.F4.6 12.Bb4.5.4", 43)
    line(119, "8.F4.5 14.D4.4.-3", 43)
    line(120, "6.C4.4 10.F4.4 14.Ab4.4.4", 45)
    line(121, "4.C5.6.2 12.Ab4.4.-4", 47)
    line(122, "8.Eb4+G4.6 14.C5.5.4", 47)
    line(123, "4.Bb4.6 12.G4.4.-6", 47)
    left(124, 46)
    left(125, 42, "0:0 6:1 12:2")
    left(126, 45, "0:0 4:1 8:2")
    left(127, 42, "0:1 4:2")
    line(124, "6.Eb4.5 12.Ab4.5.1", 46)
    line(125, "4.C5.5 10.Ab4.4.-2 14.F4.5.-6", 48)
    line(126, "4.D4+G4.7 12.D5.4.2", 45)
    line(127, "4.F4+B4.9 14.G4.4.-4", 47)

    # Narrow up to the high C, then widen down to a rolled bass cushion.
    # Maintain a syncopated three-against-four figure without doubling the melody.
    for b in range(128, 144):
        v = 45 + (b - 128) // 2
        if b % 2 == 0 or b >= 140:
            left(b, v, "0:0 3:1 6:2" if b % 4 == 0 else "0:0 4:1 10:2")
        else:
            left(b, v - 3, "2:1 8:2")
    for j, fig in enumerate(
        [
            "8.C4+F4.5 14.Ab4.4.4",
            "4.C5.5.4 10.Ab4.4 14.F4.4.-4",
            "6.Eb4+Ab4.6 12.C5.5.3",
            "4.Bb4.5 10.Ab4.3.-1 14.Eb4.3.-4",
            "6.F4.4 10.Bb4.4 14.D5.4.3",
            "4.C5.6 12.Bb4.5.-3",
            "4.D4+G4.6 10.Bb4.5.3",
            "4.D5.5 10.Bb4.4.-3 14.G4.4.-5",
            "4.Eb4.4 8.G4.5 14.C5.4.4",
            "4.Bb4.5 10.G4.4.-2 14.Eb4.3.-6",
            "4.Ab4.4 10.C5.4.4 14.Eb5.5.5",
            "4.C5.6 12.Ab4.3.-6",
            "6.C4+F4.6 12.Ab4.5.3",
            "6.F4+Bb4.7 14.F4.4.-4",
            "4.G4.4 8.C5.6.3 14.D5.4",
            "4.B4.5 10.G4.4.-4 14.F4.3.-6",
        ]
    ):
        line(128 + j, fig, 46 + j // 2)
    for b in range(144, 151):
        left(b, 52 + (b - 144) // 2, "0:0 3:1 6:2" if b < 148 else "0:0 4:1 10:2")
    line(144, "4.C4+F4.6 10.Ab4.5 14.C5.4.3", 56)
    line(145, "4.Eb4+Ab4.7 12.Eb5.6.4", 54)
    line(146, "4.G4.5 10.Bb4.4.3 14.Eb5.4.4", 55)
    line(147, "4.F4+Bb4.6 10.D5.6.3", 56)
    line(148, "0.D4+G4.8 10.C5.5 14.D5.4.2", 57)
    line(149, "4.G4+C5.7 12.G5.5.4", 56)
    line(150, "4.F4+B4.8 12.D5.4.1", 58)
    left(151, 51, "0:1 3:2")
    line(151, "4.D4.3.-4 6.G4.3 8.B4.3.1 10.D5.4.3 14.G5.6.4", 56)
    line(152, "0.G4+C5+Eb5.12.4", 61)
    # Carry a quiet trace of that cadence through the returns.
    for base in (152, 168, 192):
        peak = base == 192
        line(base + 2, "0.Eb4+Ab4+C5.9", 52)
        line(base + 4, "0.G4+Bb4.8", 54)
        line(base + 6, "0.F4+Bb4+D5.8", 52)
        line(base + 8, "0.F4+Ab4+C5.8", 55)
        line(base + 10, "0.G4+C5+Eb5.9", 54)
        if base != 168:
            line(base + 12, "0.Ab4+Eb5.6 12.C5.4.-5", 54)
            line(base + 13, "4.Ab4+F5.7", 55)
            line(base + 14, "4.G4+D5.7", 54)
            line(base + 15, "0.F4+B4.7 12.D5.4.-5", 51)
        if peak:
            line(base + 1, "6.G5.6 12.D5.4.-4", 55)
            line(base + 5, "6.Bb5.5 12.G5.4.-4", 56)
            line(base + 9, "6.C6.6 14.F5.4.-3", 59)
    line(168, "0.G4+C5+Eb5.12", 55)
    line(180, "0.C5+Eb5.8 12.Ab5.6.3", 54)
    line(181, "4.C5+F5.6 12.Ab4.4.-5", 52)
    line(182, "4.G4+D5.6 12.C5.4.-3", 52)
    line(183, "0.F4+B4.7 10.D5.4.2 14.G5.6.4", 51)
    # A short window onto the acoustic room before the final swell.
    for b in (184, 186, 188, 189, 190, 191):
        left(b, 43 + max(0, b - 188) * 3, "0:0 4:1 10:2")
    line(184, "0.Ab4+C5.6 10.F5.4 14.Eb5.4.-4", 49)
    line(185, "6.C5.6 12.Ab4.5.-3", 45)
    answer(186, 49)
    line(188, "4.C5.6 12.Eb5.5.2", 51)
    line(189, "4.Ab4+F5.7 12.C5.5.-3", 52)
    line(190, "4.C5+G5.6 10.D5.4.-4 14.C5.3.-5", 55)
    line(191, "0.G4+B4.6 8.D5.3 12.F5.3.3 14.G5.4.5", 54)
    line(192, "0.G4+C5+Eb5.12.5", 59)
    # Restate the answer across the last disappearing beats. The fifth lingers
    # above the cello. A single closing ninth, then the root.
    for b in (208, 210, 212, 214):
        left(b, 43 - (b - 208), "0:1 4:2")
    line(208, "4.Eb5.8 14.D5.6.-4", 54)
    line(209, "6.C5.6.-4 12.G4.7.-7", 50)
    line(210, "4.Ab4+Eb5.6 12.C5.5.-4", 49)
    line(211, "8.Ab4.8", 41)
    line(212, "4.Bb4+G5.6 12.Eb5.4.-4", 46)
    line(213, "4.Bb4.6 12.G4.5.-6", 43)
    line(214, "4.Bb4+F5.6 12.D5.5.-2", 42)
    line(215, "8.Bb4.6 14.F5.7.-4", 37)
    line(219, "12.G5.8", 33)
    line(220, "8.Eb5.6 14.C5.5.-5", 37)
    line(221, "8.G4.9", 33)
    line(222, "4.F4+B4.9 12.D5.6.-5", 35)
    left(223, 32, "0:0 0:1")
    line(223, "0.Eb4+G4+C5.27", 37)
    return sorted(score.values())
