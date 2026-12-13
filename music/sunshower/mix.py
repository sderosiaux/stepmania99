"""Resonance Mix. Separate space for piano, strings and guitar. Keep time in samples throughout."""

import json
import subprocess as sp
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

from project.sun.ensemble import B, U, filt, rms, sr

IR = Path("/Library/Audio/Impulse Responses/Apple")
ff = ["ffmpeg", "-nostdin", "-v", "error", "-y"]
Z = 4 * U


def get(f):
    fs, y = wavfile.read(f + ".wav", mmap=True)
    assert fs == sr and y.ndim == 2 and y.dtype == np.float32
    return y


def trim(x, secs):
    n = round(sr * secs)
    x[-n:] *= np.linspace(1, 0, n, dtype="f")[:, None]


def spread(x, w):
    offset = (x[:, 0] - x[:, 1]) * (0.5 * w - 0.5)
    x[:, 0] += offset
    x[:, 1] -= offset
    return x


def room(x, name, ms):
    ir = sp.check_output(ff + ["-i", str(IR / name), "-ar", str(sr), "-ac", "2", "-f", "f32le", "-"])
    ir = np.frombuffer(ir, "<f4").reshape(-1, 2).copy()
    i = np.argmax(np.abs(ir).max(1) > 0.15 * np.max(abs(ir)))
    ir = ir[i:]
    trim(ir, 0.09)
    ir = filt(ir, [230, 7900], "bandpass")
    ir[:330] *= np.linspace(0.04, 1, 330)[:, None]
    wet = np.zeros_like(x)
    n = round(sr * ms * 0.001)
    for c in (0, 1):
        src = x[:, c] * 0.76 + x[:, 1 - c] * 0.24
        wet[n:, c] = signal.oaconvolve(src, ir[:, c])[: len(x) - n]
    spread(wet, 1.18)
    wet *= rms(x) / rms(wet)
    return wet


long_n = Z + 224 * B + 4 * sr


def auto(x, pts):
    if isinstance(pts, (float, int)):
        x *= pts
        return x
    bars, val = zip(*pts)
    for a in range(0, len(x), 20 * sr):
        b = min(len(x), a + 20 * sr)
        x[a:b] *= np.interp((np.arange(a, b) - Z) / B, bars, val).astype("f")[:, None]
    return x


def duck_curve():
    y = np.zeros(long_n, "f")
    t = np.arange(-310, U * 4) / sr
    env = np.where(t < 0, np.clip((t + 0.007) / 0.007, 0, 1), np.exp(-((np.abs(t) / 0.133) ** 2.1)))
    for k, kind, g in json.loads(Path("project/beat/hits.json").read_text()):
        if kind == "kick":
            i = Z + U * k
            y[i - 310 : i + 4 * U] = np.maximum(y[i - 310 : i + 4 * U], env * min(1, g * 1.1))
    return y


def mix():
    n = long_n
    pump = duck_curve()
    main = np.zeros((n, 2), "f")
    hall = main.copy()
    wood = main.copy()
    echo = main.copy()

    def track(name, f, gain, cutoff, width, pump_amt, near, far, delay=0, high=0):
        x = get(f).copy()
        if name == "strings":
            y = get("project/solo/strings")
            i = Z + B * 96
            x[i : i + len(y)] += y * 1.65
        if name == "synthpad":
            # Only the clipped chords and stop-time stabs keep the original synth pad.
            for a, b in [(0, 56), (60, 63), (64, 136), (140, 160), (164, 167), (168, 224)]:
                x[Z + a * B : Z + b * B] = 0
            x[Z + 224 * B :] = 0
        if name == "lead":
            # Timbre opens behind the guitarist on the later returns.
            dark = x - filt(x, 1710, order=2)
            auto(
                dark,
                [
                    (0, 0.73),
                    (15, 0.37),
                    (16, 0.08),
                    (22, 0.45),
                    (30, 0.04),
                    (40, 0.49),
                    (54, 0.28),
                    (56, 0.04),
                    (63, 0.15),
                    (64, 0.52),
                    (79, 0.14),
                    (86, 0.05),
                    (88, 0.59),
                    (128, 0.32),
                    (138, 0.20),
                    (140, 0.09),
                    (144, 0.55),
                    (158, 0.12),
                    (160, 0.18),
                    (167, 0.12),
                    (168, 0),
                    (182, 0.16),
                    (192, 0.24),
                    (202, 0.66),
                ],
            )
            x -= dark
            del dark
        if name == "arp":
            x -= 0.30 * filt(x, 2550, "highpass", 1)
        if name == "guitar":
            # Soften the 2 kHz pick edge while keeping the fundamentals of the response.
            x -= 0.12 * filt(x, [580, 1150], "bandpass", 1)
            x -= 0.326 * filt(x, [1380, 3960], "bandpass", 1)
            x *= 0.873
        if name == "piano":
            x *= 0.963
            x -= 0.065 * filt(x, [228, 435], "bandpass", 1)
        x = auto(x, gain)
        if cutoff:
            x = filt(x, cutoff, "highpass")
        if high:
            x += high * filt(x, 3400, "highpass", 1)
        if width != 1:
            spread(x, width)
        if pump_amt:
            x *= 1 - pump_amt * pump[:, None]
        main[:] += x
        if near:
            wood[:] += near * x
        if far:
            hall[:] += far * x
        if delay:
            echo[:] += delay * x

    base = "project/sun/"
    track(
        "kick",
        "project/beat/kick",
        [
            (0, 0.71),
            (15, 0.77),
            (16, 0.815),
            (48, 0.825),
            (63, 0.925),
            (64, 0.90),
            (87, 0.90),
            (95, 0.67),
            (128, 0.74),
            (132, 0.81),
            (140, 0.92),
            (168, 0.94),
            (192, 0.88),
            (208, 0.66),
        ],
        0,
        1,
        0,
        0,
        0,
    )
    track(
        "kit",
        "project/beat/kit",
        [
            (0, 0.89),
            (59, 0.95),
            (61.6, 0.87),
            (62, 0.721),
            (62.96, 0.735),
            (63, 0.91),
            (64, 1.0),
            (87, 0.99),
            (95, 0.76),
            (128, 0.88),
            (138.5, 0.91),
            (139, 0.768),
            (139.90, 0.765),
            (140, 0.98),
            (164, 0.92),
            (166, 0.733),
            (166.96, 0.74),
            (167, 0.985),
            (168, 1.04),
            (192, 0.93),
            (211, 0.74),
        ],
        115,
        1.12,
        0,
        0.53,
        0.071,
        0,
        0.02,
    )
    track(
        "bass",
        base + "bass",
        [
            (0, 0),
            (7, 0),
            (8, 1.04),
            (31, 1.1),
            (55, 1.09),
            (56, 1.045),
            (64, 1.235),
            (94, 0.95),
            (128, 0.89),
            (143.93, 0.89),
            (144, 1.24),
            (159, 1.26),
            (160, 1.07),
            (167, 1.02),
            (168, 1.275),
            (192, 1.17),
            (208, 0.93),
        ],
        0,
        1,
        0.56,
        0,
        0,
    )
    track("synthpad", base + "chords", 0.62, 127, 1.29, 0.4, 0.068, 0.24)
    track(
        "piano",
        "piano",
        [
            (0, 1.52),
            (6, 1.39),
            (8, 1.16),
            (26, 0.83),
            (31.88, 0.82),
            (32, 1.15),
            (39, 1.10),
            (40, 0.76),
            (47, 0.81),
            (56, 0.977),
            (60, 0.95),
            (64, 0.86),
            (72, 0.76),
            (80, 0.64),
            (87, 0.625),
            (88, 1.08),
            (95, 1.1),
            (96, 1.25),
            (104, 1.15),
            (112, 1.05),
            (120, 1.025),
            (127, 1.04),
            (128, 1.14),
            (132, 1.06),
            (136, 0.951),
            (139, 0.957),
            (140, 1.05),
            (143.94, 1.03),
            (144, 0.75),
            (152, 0.68),
            (159, 0.69),
            (160, 0.95),
            (164, 0.87),
            (167, 1.02),
            (168, 0.845),
            (176, 0.80),
            (184, 0.69),
            (191, 0.66),
            (200, 1.08),
            (208, 1.24),
            (215, 1.385),
            (216, 1.16),
            (222, 1.09),
            (223, 1.025),
        ],
        43,
        1.05,
        0.044,
        0.99,
        0.80,
        0.048,
        -0.04,
    )
    track(
        "strings",
        "strings/strings",
        [
            (0, 0.48),
            (4, 0.80),
            (8, 0.98),
            (16, 1.26),
            (24, 0.92),
            (32, 1),
            (40, 0.92),
            (48, 1.26),
            (55, 1.23),
            (60, 0.99),
            (64, 1.24),
            (72, 1.15),
            (80, 1.046),
            (87, 0.99),
            (88, 1.04),
            (94, 0.91),
            (96, 0.825),
            (106, 0.96),
            (112, 1.10),
            (120, 1.08),
            (127, 1.02),
            (128, 1.24),
            (132, 1.22),
            (140, 1.19),
            (144, 1.18),
            (152, 1.04),
            (164, 1.03),
            (168, 1.12),
            (184, 1.06),
            (192, 1.12),
            (208, 1.23),
            (214, 1.01),
            (217, 1.02),
            (221, 0.90),
            (223, 0.82),
        ],
        70,
        1.09,
        0.18,
        0.46,
        1.12,
        0,
        0.13,
    )
    track(
        "guitar",
        "guitar/guitar",
        [
            (40, 1.06),
            (44, 0.995),
            (47, 1.04),
            (64, 1.26),
            (71, 1.245),
            (72, 1.015),
            (80, 0.805),
            (87, 0.88),
            (144, 1.31),
            (151, 1.28),
            (152, 0.96),
            (159, 0.96),
            (168, 0.93),
            (176, 0.83),
            (184, 1.12),
            (191, 1.14),
        ],
        117,
        1.13,
        0.065,
        0.53,
        0.84,
        0.93,
        0.0,
    )
    track(
        "arp",
        base + "arp",
        [
            (0, 0.12),
            (8, 0.68),
            (16, 0.74),
            (23, 0.81),
            (24, 0.70),
            (31, 0.69),
            (32, 0.28),
            (40, 0.35),
            (48, 0.64),
            (54, 0.66),
            (56, 0.35),
            (64, 0.66),
            (71, 0.66),
            (72, 0.62),
            (80, 0.66),
            (95, 0.35),
            (144, 0.62),
            (152, 0.7),
            (168, 0.68),
            (186, 0.67),
            (192, 0.64),
            (212, 0.21),
        ],
        221,
        1.28,
        0.164,
        0.12,
        0.52,
        0.31,
    )
    track(
        "lead",
        base + "lead",
        [
            (0, 0.51),
            (16, 0.80),
            (31, 0.82),
            (32, 0.13),
            (40, 0.07),
            (47.93, 0.081),
            (48, 0.48),
            (55, 0.48),
            (56, 0.84),
            (61, 0.68),
            (64, 0.122),
            (70, 0.145),
            (72, 0.27),
            (79, 0.354),
            (80, 0.43),
            (87, 0.446),
            (88, 0.43),
            (128, 0.59),
            (135, 0.58),
            (136, 0.76),
            (139, 0.70),
            (140, 0.81),
            (143.95, 0.85),
            (144, 0.161),
            (151, 0.19),
            (152, 0.376),
            (159, 0.433),
            (160, 0.70),
            (167, 0.48),
            (168, 0.531),
            (176, 0.55),
            (183, 0.54),
            (184, 0.39),
            (191, 0.37),
            (192, 0.72),
            (199, 0.66),
        ],
        156,
        1.32,
        0.21,
        0.082,
        0.63,
        0.73,
    )
    track(
        "shimmer",
        base + "shimmer",
        [
            (0, 0.15),
            (64, 0.145),
            (72, 0.27),
            (80, 0.32),
            (88, 0.32),
            (128, 0.485),
            (132, 0.504),
            (136, 0.579),
            (139, 0.586),
            (140, 0.72),
            (143.93, 0.76),
            (144, 0.21),
            (152, 0.31),
            (168, 0.37),
            (176, 0.279),
            (184, 0.34),
        ],
        187,
        1.35,
        0.28,
        0.13,
        0.47,
        0.22,
    )
    track(
        "fx",
        base + "fx",
        [
            (0, 0.28),
            (15, 0.48),
            (55, 0.57),
            (64, 0.73),
            (90, 0.46),
            (96, 0.30),
            (126, 0.41),
            (140, 0.58),
            (166, 0.65),
            (168, 0.795),
            (192, 0.55),
            (216, 0.3),
        ],
        172,
        1,
        0.12,
        0,
        0.41,
    )
    # One close room for the musicians. A separate distant return for guitar and bows.
    m = filt(echo, [297, 5120], "bandpass")
    echo = None
    delay = np.zeros_like(m)
    for z, g, left, r in [
        (3, 0.303, 0.34, 1.0),
        (6, 0.182, 1.0, 0.28),
        (8, 0.088, 0.52, 1.0),
        (12, 0.091, 1.0, 0.30),
        (15, 0.039, 0.27, 1.0),
    ]:
        i = U * z
        delay[i:] += (m[:-i, ::-1] * 0.78 + m[:-i] * 0.22) * np.array([left * g, r * g], dtype="f")
    del m
    hall += delay * 0.85
    early = room(wood, "02 Medium Spaces/01 Rooms/02.6s Hansa Studio-OST.SDIR", 14)
    wood = None
    main += early * 0.206
    del early
    far = room(hall, "01 Large Spaces/02 Halls/03.9s Prince Hall One-OST.SDIR", 36)
    hall = None
    wet = far * 0.328 + delay
    del far, delay
    wet *= 1 - pump[:, None] * 0.22
    auto(
        wet,
        [
            (0, 1.235),
            (12, 1.04),
            (36, 0.94),
            (52, 1.06),
            (55.85, 1),
            (56, 0.49),
            (59.95, 0.50),
            (60, 0.82),
            (62.9, 1.03),
            (63.27, 0.29),
            (64, 1.15),
            (88, 1),
            (95, 1.15),
            (96, 1.02),
            (104, 0.85),
            (112, 0.98),
            (124, 1.13),
            (127, 1.235),
            (128, 1.04),
            (135.88, 1.02),
            (136, 0.44),
            (139, 0.47),
            (140, 1.02),
            (152, 0.97),
            (159.83, 0.99),
            (160, 0.425),
            (164, 0.64),
            (166, 1),
            (167.6, 0.32),
            (168, 1.055),
            (191, 0.99),
            (209, 1.06),
            (216, 1.13),
            (223, 1.27),
            (224, 1.29),
        ],
    )
    main += wet
    main = filt(main, 25, "highpass")
    main -= 0.069 * filt(main, [185, 410], "bandpass", 1)
    main += 0.089 * filt(main, 5080, "highpass", 1)
    trim(main, 1.26)
    main[:620] *= np.linspace(0, 1, 620)[:, None]
    return main


if __name__ == "__main__":
    raw = mix()
    assert np.isfinite(raw).all()
    wavfile.write("full.wav", sr, raw)
