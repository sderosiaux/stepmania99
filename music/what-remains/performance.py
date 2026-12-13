"""What Remains V2. A continuous solo, held harmonic voices and a dark, moving inner pedal."""

from itertools import groupby

import numpy as np
from instrument import bank, bus, curve, hz, line, ramp, store, timed

from piece import B, Z, chords, plan, sr, tune
from strings.scoremap import notes


def solo():
    y = bus()

    def theme_at(a, b, shape, seed, transpose=0, pan=0, amp=0.61, vel=0.81):
        seq = [[t, m + transpose, d] for t, m, d in tune if a * 16 <= t < b * 16]
        line(seq, y, shape, seed, pan, amp, vel)

    # Hints of a voice penetrate the pattern over the first 48 bars. Answer its falling fourth.
    theme_at(22, 32, [(22, 0.198), (23, 0.12), (28, 0.22), (31, 0.39)], 20, 0, -0.27, 0.39, 0.2)
    theme_at(
        36,
        64,
        [(36, 0.326), (39, 0.22), (46, 0.407), (52, 0.621), (57, 0.414), (62, 0.578), (63, 0.475)],
        22,
        0,
        0.097,
        0.464,
        0.54,
    )
    # The first return stays in the string register. The second half widens.
    theme_at(
        76,
        104,
        [(76, 0.71), (80, 0.617), (85, 0.74), (88, 0.81), (94, 0.83), (96, 0.51), (102, 0.224)],
        23,
        0,
        -0.04,
        0.567,
        0.77,
    )
    # During the climb a low shadow gradually locks into the high violins.
    theme_at(
        132, 151, [(132, 0.115), (137, 0.21), (144, 0.478), (148, 0.67), (150, 0.58)], 29, -12, 0.04, 0.486, 0.456
    )
    # Bend the leading tone into the unseen C before blooming into the fifth.
    seq = notes(150, "B4 B4")
    seq += [[t, m, d] for t, m, d in tune if 152 * 16 <= t < 184 * 16]
    # B remains suspended through 151. The upper lead does not interrupt the strings on 150.
    seq[0][0] += 10
    seq[0][2] -= 10
    arc = [
        (150.625, 0.18),
        (151, 0.28),
        (151.5, 0.374),
        (151.84, 0.34),
        (151.99, 0.51),
        (152, 0.93),
        (153, 0.874),
        (156, 0.886),
        (161, 0.98),
        (165, 0.903),
        (167.94, 0.72),
        (168, 0.91),
        (172, 0.98),
        (176, 0.962),
        (180, 1.04),
        (182, 0.98),
        (183.72, 0.71),
        (184, 0.27),
    ]
    line(seq, y, arc, 37, 0.03, 0.628, 0.95)
    # A lower layer enters in slow waves, then descends into a distant answer after the release.
    theme_at(
        156,
        184,
        [(156, 0.33), (162, 0.67), (168, 0.65), (175, 0.74), (182, 0.8), (184, 0.38)],
        39,
        -12,
        -0.2,
        0.32,
        0.57,
    )
    theme_at(
        184, 192, [(184, 0.29), (185, 0.09), (188, 0.164), (190, 0.37), (191.95, 0.62)], 41, 0, 0.21, 0.46, 0.44
    )
    theme_at(
        192,
        216,
        [
            (192, 1.016),
            (195, 0.91),
            (200, 1.047),
            (204, 0.976),
            (207, 0.936),
            (208, 0.696),
            (212, 0.443),
            (215, 0.213),
        ],
        44,
        0,
        -0.019,
        0.656,
        1.04,
    )
    theme_at(192, 208, [(192, 0.61), (198, 0.704), (204, 0.803), (207.95, 0.46)], 46, -12, 0.23, 0.376, 0.69)
    store("solo", y)


# The upper four voices keep their inversions throughout the entire score. A held pitch may
# belong to as many as four successive chords. The desk has to move only if its pitch changes.
voicings = {
    "c": (48, 55, 63, 67),
    "a": (48, 56, 63, 68),
    "j": (48, 56, 63, 68),
    "e": (51, 58, 63, 67),
    "i": (51, 58, 63, 67),
    "b": (50, 58, 62, 65),
    "k": (50, 58, 62, 65),
    "g": (50, 55, 58, 67),
    "f": (48, 56, 60, 65),
    "l": (48, 55, 60, 67),
    "s": (50, 55, 60, 67),
    "h": (50, 55, 59, 65),
    "d": (50, 56, 62, 65),
}
drape = [
    (0, 0.00),
    (1.8, 0.21),
    (7, 0.23),
    (11, 0.34),
    (15, 0.57),
    (19, 0.43),
    (24, 0.52),
    (32, 0.72),
    (37, 0.49),
    (43, 0.675),
    (48, 0.79),
    (53, 0.672),
    (57, 0.75),
    (61, 0.88),
    (63.8, 0.77),
    (64, 0.696),
    (66, 0.63),
    (68, 0.7),
    (70, 0.98),
    (71, 0.84),
    (71.92, 0.64),
    (72.24, 0.91),
    (77, 0.69),
    (85, 0.73),
    (90, 0.87),
    (94, 0.83),
    (98, 0.571),
    (101, 0.493),
    (103, 0.331),
    (105, 0.037),
    (108, 0.013),
    (111, 0.27),
    (115, 0.256),
    (121, 0.326),
    (126, 0.398),
    (132, 0.46),
    (137, 0.543),
    (141, 0.618),
    (145, 0.82),
    (148, 0.945),
    (150, 0.876),
    (151.5, 0.548),
    (151.86, 0.642),
    (152.2, 1),
    (158, 0.751),
    (164, 0.88),
    (167.85, 0.704),
    (168.38, 0.89),
    (174, 0.84),
    (180, 0.943),
    (182, 0.927),
    (183.75, 0.735),
    (184.44, 0.48),
    (186.4, 0.31),
    (188, 0.35),
    (190, 0.58),
    (191.51, 0.84),
    (191.83, 0.776),
    (192.4, 1),
    (195, 0.787),
    (201, 0.96),
    (206, 0.98),
    (208, 0.744),
    (213, 0.48),
    (216, 0.235),
    (219, 0.083),
    (221, 0.113),
    (222.84, 0.21),
    (224, 0),
]


def beds():
    satin = bus()
    undertow = bus()
    rng = np.random.default_rng(31492)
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
                    (0, 0),
                    (14, 0.16),
                    (24, 0.62),
                    (36, 0.923),
                    (63, 0.88),
                    (64, 0.31),
                    (68, 0.86),
                    (71, 0.45),
                    (72, 0.974),
                    (96, 0.847),
                    (104, 0.01),
                    (126, 0.08),
                    (136, 0.46),
                    (146, 0.88),
                    (149, 0.79),
                    (150, 0.21),
                    (151.8, 0.055),
                    (152.06, 1),
                    (183.5, 0.996),
                    (184, 0.34),
                    (185, 0.13),
                    (189, 0.34),
                    (191, 0.837),
                    (192, 1),
                    (208, 0.79),
                    (216, 0.11),
                    (220, 0),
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
                        (0, 0.69),
                        (13, 0.82),
                        (19, 0.78),
                        (24, 0.24),
                        (32, 0.19),
                        (62, 0.24),
                        (63.6, 0.72),
                        (67, 0.48),
                        (69, 0.686),
                        (71.36, 0.51),
                        (72, 0.22),
                        (95, 0.17),
                        (98, 0.47),
                        (103, 0.79),
                        (128, 0.79),
                        (144, 0.87),
                        (148, 1.14),
                        (150, 1.0),
                        (151.4, 0.59),
                        (151.86, 0.21),
                        (152, 0.16),
                        (183, 0.24),
                        (184.2, 0.74),
                        (189, 0.76),
                        (191, 0.84),
                        (192, 0.2),
                        (208, 0.32),
                        (213, 0.56),
                        (216, 0.44),
                        (222, 0.46),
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
        assert bars == 224
        print("desk", voice, flush=True)
    store("satin", satin)
    store("undertow", undertow)


if __name__ == "__main__":
    solo()
    beds()
