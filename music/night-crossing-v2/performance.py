"""Night Crossing · long phrases over the pulse instruments. The opening
four notes surface between the solo replies, then lose their attack in the coda."""

from instrument import bank, line, store, timed, bus, hz, ramp, curve
from piece import B, Z, chords, plan, sr
import json
import numpy as np
from pathlib import Path
from itertools import groupby


def leads():
    y = bus()
    # The pulse score holds all lead onsets. The small note-off gaps written for
    # a pluck disappear when legato connects a group. Leave the real breaths alone.
    raw = [
        (t, m, round(d + 0.32))
        for t, role, m, d, g in json.loads(Path("pattern.json").read_text())
        if role == "lead"
        and not (72 * 16 <= t < 80 * 16 or 168 * 16 <= t < 176 * 16 or 212 * 16 <= t < 216 * 16)
    ]

    def sing(a, b, arc, seed, gain, colour, lower=False):
        sequence = []
        for t, m, d in raw:
            if a * 16 <= t < b * 16:
                sequence.append([t, m - (12 if lower else 0), d])
        assert sequence and all(t[0] < u[0] for t, u in zip(sequence, sequence[1:]))
        for j, (t, m, d) in enumerate(sequence[:-1]):
            delta = sequence[j + 1][0] - t
            if delta <= d + 1 or delta <= 6:
                sequence[j][2] = delta
        line(sequence, y, arc, seed, 0.21 if lower else -0.047, gain, colour)

    sing(48, 64, [(48, 0.4), (52, 0.52), (56, 0.69), (61, 0.79), (63.7, 0.58)], 201, 0.547, 0.55)
    first = [
        (80, 0.833),
        (84, 0.734),
        (87.8, 0.816),
        (88, 0.867),
        (92, 0.901),
        (96, 0.791),
        (100, 0.746),
        (104, 0.84),
        (108, 0.873),
        (111, 0.754),
        (112, 0.345),
    ]
    sing(80, 112, first, 205, 0.641, 0.76)
    sing(88, 112, first, 206, 0.245, 0.42, True)
    # The lead first appears without a kick as a shadow behind the grand, widening
    # with each answer. Low A hangs over the pickup just long enough to meet F.
    opening = [(152, 0.39), (155, 0.56), (160, 0.634), (163, 0.75), (166, 0.88), (167.88, 0.59)]
    sing(152, 168, opening, 207, 0.623, 0.767)
    sing(156, 168, opening, 208, 0.235, 0.46, True)
    second = [
        (176, 0.947),
        (180, 0.875),
        (184, 0.938),
        (189, 0.965),
        (192, 0.88),
        (195, 0.864),
        (200, 1),
        (204, 0.886),
        (207, 0.869),
        (208, 0.549),
    ]
    sing(176, 208, second, 213, 0.659, 1.046)
    sing(176, 208, second, 214, 0.307, 0.643, True)
    last = [(216, 1.035), (221, 0.947), (225, 1.071), (228, 0.998), (231, 0.925), (232, 0.75)]
    sing(216, 232, last, 216, 0.697, 1.03)
    sing(216, 232, last, 217, 0.313, 0.691, True)
    # A single reed catches the leading note from the gate chord and releases
    # into each downbeat. These are continuations, not extra rhythmic attacks.
    for i, (b, p, g) in enumerate([(79, 69, 0.177), (175, 76, 0.183), (215, 73, 0.182)]):
        line(
            [(b * 16, p, 16)],
            y,
            [(b, 0.69), (b + 0.64, 0.521), (b + 0.94, 0.665), (b + 1.27, 0.125)],
            227 + i,
            0.27 * (-1) ** i,
            g,
            0.391,
        )
    store("solo", y)


# The same F-E-D-A shape occurs in the three different inversions of D minor.
# Sustain common tones across the bar line even as the bass takes a different root.
voicings = {
    "d": (50, 57, 64, 65),
    "x": (50, 57, 62, 65),
    "b": (50, 57, 62, 65),
    "f": (48, 57, 60, 65),
    "a": (48, 57, 60, 65),
    "c": (48, 55, 62, 64),
    "e": (48, 55, 60, 64),
    "g": (50, 55, 58, 65),
    "m": (48, 55, 60, 64),
    "s": (50, 57, 62, 64),
    "h": (52, 55, 61, 64),
    "p": (48, 55, 60, 64),
    "j": (50, 58, 62, 65),
}
drape = [
    (0, 0.039),
    (3, 0.146),
    (7.51, 0.25),
    (12, 0.383),
    (15.87, 0.521),
    (21, 0.412),
    (25, 0.544),
    (32, 0.687),
    (38, 0.559),
    (42, 0.7),
    (48, 0.77),
    (54, 0.632),
    (58, 0.705),
    (62, 0.73),
    (64, 0.451),
    (68, 0.346),
    (71, 0.529),
    (72, 0.685),
    (74.8, 0.546),
    (76, 0.683),
    (78, 0.844),
    (79, 0.73),
    (79.87, 0.61),
    (80.23, 0.918),
    (85, 0.743),
    (92, 0.813),
    (97, 0.76),
    (102, 0.829),
    (108, 0.891),
    (110, 0.74),
    (112, 0.536),
    (117, 0.291),
    (119, 0.186),
    (120.6, 0.033),
    (124, 0.006),
    (126, 0.076),
    (128, 0.223),
    (133, 0.242),
    (136, 0.361),
    (141, 0.388),
    (143, 0.46),
    (145, 0.394),
    (150, 0.535),
    (152, 0.696),
    (156, 0.765),
    (160, 0.843),
    (164, 0.867),
    (167, 0.922),
    (168.3, 0.758),
    (171, 0.695),
    (173, 0.835),
    (174.7, 0.949),
    (175.49, 0.638),
    (175.96, 0.731),
    (176.17, 1.021),
    (179, 0.849),
    (187, 0.93),
    (191, 0.837),
    (193, 0.923),
    (198, 0.934),
    (201, 0.862),
    (205, 0.966),
    (207, 0.832),
    (208, 0.496),
    (209, 0.269),
    (210, 0.295),
    (211.91, 0.501),
    (213, 0.674),
    (214.71, 0.881),
    (215.48, 0.633),
    (215.85, 0.691),
    (216.21, 1.069),
    (219, 0.921),
    (223.8, 1.016),
    (226, 0.944),
    (230, 0.991),
    (232, 0.758),
    (236, 0.597),
    (240, 0.449),
    (246, 0.331),
    (248, 0.207),
    (251, 0.138),
    (253, 0.216),
    (255, 0.184),
    (256, 0.01),
]


def beds():
    satin = bus()
    undertow = bus()
    rng = np.random.default_rng(47491)
    for voice in range(5):
        pedal = voice == 4
        pitches = [chords[c][0] if pedal else voicings[c][voice] for c in plan]
        bars = 0
        for key, group in groupby(pitches):
            count = len(list(group))
            end = bars + count
            # Sustains begin just before the new chord. Pedal speaks a shade later in the low end.
            ahead = round(rng.uniform(0.097, 0.31) * sr) if not pedal else round(0.036 * sr)
            release = round((0.51 if not pedal else 0.136) * sr)
            a = Z + bars * B - ahead
            d = Z + end * B + release - a
            t = timed(d)
            ep = (a - Z) / B + t * sr / B
            strength = curve(ep, drape)
            intensity = strength * (0.89 + 0.094 * np.cos(t * 2.87 + bars) + 0.06 * np.sin(t * 1.173 + voice))
            swell = ramp(t / (ahead / sr * 1.63)) * ramp((t[-1] - t) / (release / sr * 1.26))
            vibrato = 0.038 * np.sin(3.73 * t + rng.random() * 6.28) + 0.014 * np.sin(t * 15 + voice)
            pitch = hz(key + (vibrato if not pedal else 0.17 * vibrato))
            # Inner pulse develops over the climb, without retriggering the held chords.
            q = np.cos(2 * np.pi * (ep * 4 + 0.012 * voice))
            ripple = 0.64 + 0.36 * (0.5 - 0.5 * q) ** 1.4
            lift = curve(
                ep,
                [
                    (0, 0.01),
                    (12, 0.08),
                    (24, 0.5),
                    (32, 0.78),
                    (48, 0.95),
                    (63, 0.79),
                    (64, 0.14),
                    (71, 0.24),
                    (76, 0.83),
                    (79, 0.33),
                    (80, 0.96),
                    (110, 0.866),
                    (117, 0.36),
                    (122, 0),
                    (136, 0.055),
                    (148, 0.273),
                    (156, 0.549),
                    (165, 0.92),
                    (169, 0.37),
                    (174, 0.843),
                    (175.5, 0.253),
                    (176, 0.99),
                    (207, 0.934),
                    (208, 0.26),
                    (210, 0.12),
                    (214, 0.797),
                    (215.23, 0.28),
                    (216, 1.0),
                    (231, 0.92),
                    (244, 0.44),
                    (249, 0.07),
                    (256, 0.0),
                ],
            )
            shape = 1 + lift * (ripple - 1)
            sweep = 0.82 + 0.148 * np.sin(t * 2.37 + voice) + 0.152 * np.sin(t * 3.279 + bars)
            cutoff = 280 + 3900 * intensity**2.12 * sweep * shape**2.2 + pitch * 0.64
            pan = [-0.42, 0.31, -0.68, 0.68, 0][voice]
            if pedal:
                cutoff = np.minimum(625, 128 + intensity**1.5 * 341 * sweep)
                weight = curve(
                    ep,
                    [
                        (0, 0.47),
                        (10, 0.714),
                        (16, 0.691),
                        (24, 0.25),
                        (32, 0.218),
                        (61, 0.265),
                        (64, 0.84),
                        (71, 0.836),
                        (72, 0.71),
                        (76, 0.95),
                        (78.76, 0.977),
                        (79.64, 0.667),
                        (80, 0.22),
                        (110, 0.21),
                        (116, 0.41),
                        (120, 0.653),
                        (126, 0.572),
                        (133, 0.77),
                        (145, 0.87),
                        (153, 0.999),
                        (165, 0.839),
                        (168, 0.743),
                        (172, 0.92),
                        (174, 0.959),
                        (175.56, 0.588),
                        (176, 0.17),
                        (207, 0.207),
                        (208, 0.741),
                        (211, 0.86),
                        (214, 0.897),
                        (215.64, 0.554),
                        (216, 0.207),
                        (233, 0.252),
                        (245, 0.379),
                        (250, 0.44),
                        (255, 0.71),
                    ],
                )
                gain = swell * intensity * 0.352 * weight
            else:
                gain = swell * intensity * shape**1.58 * [0.232, 0.218, 0.196, 0.165][voice]
            ctrl = np.column_stack(
                [
                    pitch,
                    gain,
                    cutoff,
                    0.62 + intensity * 0.859 if not pedal else intensity * 0.17,
                    0.8 - 0.35 * intensity + 0.137 * np.sin(t * 3.96 + voice),
                    1.43 + 0.19 * np.sin(t * 1.968),
                ]
            )
            x = bank(ctrl, 1, rng.random() * 50.0)
            if pedal:
                undertow[a : a + d] += x.mean(1)[:, None]
            else:
                satin[a : a + d] += x * np.sqrt([1 - pan, 1 + pan])
            bars = end
        assert bars == 256
        print("desk", voice, flush=True)
    store("satin", satin)
    store("undertow", undertow)


if __name__ == "__main__":
    leads()
    beds()
