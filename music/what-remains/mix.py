"""What Remains — room depth, wide delay throws, arrangement automation and pulse."""

import json
import subprocess as sp
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

from piece import B, N, U, Z, sr

IR = Path("/Library/Audio/Impulse Responses/Apple")
ff = ["ffmpeg", "-nostdin", "-v", "error", "-y"]


def rms(x):
    return np.sqrt(np.mean(x * x) + 1e-13)


def filt(x, cut, kind="lowpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, fs=sr, btype=kind, output="sos"), x, axis=0).astype("f")


def trim(x, secs):
    n = round(sr * secs)
    x[-n:] *= np.linspace(1, 0, n, dtype="f")[:, None]


def spread(x, w):
    d = (x[:, 0] - x[:, 1]) * (0.5 * w - 0.5)
    x[:, 0] += d
    x[:, 1] -= d


def room(x, name, ms, cut):
    raw = sp.check_output(ff + ["-i", str(IR / name), "-ar", str(sr), "-ac", "2", "-f", "f32le", "-"])
    ir = np.frombuffer(raw, "<f4").reshape(-1, 2).copy()
    i = np.argmax(np.abs(ir).max(1) > 0.15 * np.max(abs(ir)))
    ir = ir[i:]
    trim(ir, 0.09)
    ir = filt(ir, cut, "bandpass")
    ir[:370] *= np.linspace(0.04, 1, 370)[:, None]
    wet = np.zeros_like(x)
    n = round(sr * ms * 0.001)
    for c in (0, 1):
        src = x[:, c] * 0.78 + x[:, 1 - c] * 0.22
        wet[n:, c] = signal.oaconvolve(src, ir[:, c])[: len(x) - n]
    spread(wet, 1.19)
    wet *= rms(x) / rms(wet)
    return wet


def auto(x, pts):
    if isinstance(pts, (float, int)):
        x *= pts
        return x
    bars, val = zip(*pts)
    assert np.all(np.diff(bars) > 0)
    for a in range(0, len(x), 15 * sr):
        b = min(len(x), a + 15 * sr)
        x[a:b] *= np.interp((np.arange(a, b) - Z) / B, bars, val).astype("f")[:, None]
    return x


def pump_curve():
    curve = np.zeros(N, "f")

    def pump(i, amt, d):
        t = np.arange(-300, U * 4) / sr
        env = np.where(t < 0, np.clip((t + 0.0068) / 0.0068, 0, 1), np.exp(-((np.abs(t) / d) ** 2.31)))
        curve[i - 300 : i + 4 * U] = np.maximum(curve[i - 300 : i + 4 * U], env * amt)

    for k, role, g in json.loads(Path("drums/hits.json").read_text()):
        if role == "kick":
            pump(Z + U * k, min(1, g), 0.148 if 72 * 16 <= k < 208 * 16 else 0.146)
    return curve[:, None]


def run():
    dry = np.zeros((N, 2), "f")
    air = dry.copy()
    room_send = dry.copy()
    echo = dry.copy()
    curve = pump_curve()

    def strip(tag, g, highpass, width, pump, near, far, delay, shelf=0):
        rate, x = wavfile.read(tag + ".wav", mmap=True)
        assert rate == sr and x.shape == dry.shape
        x = filt(x, highpass, "highpass") if highpass else x.copy()
        if tag == "wall" or tag == "solo":
            x -= 0.098 * filt(x, [733, 1310], "bandpass", 1)
        if tag == "strings/strings":
            x -= 0.092 * filt(x, [208, 401], "bandpass", 1)
        if tag == "solo":
            # Duck the glare of the lead in the presence range of the strings and vocal.
            x -= 0.186 * filt(x, [1940, 3270], "bandpass", 1)
        if tag == "satin":
            x -= 0.17 * filt(x, [270, 580], "bandpass", 1)
        if tag == "sequence":
            x -= 0.161 * filt(x, [680, 1100], "bandpass", 1)
        if tag == "acoustic/piano":
            x -= 0.126 * filt(x, [175, 379], "bandpass", 1)
        if tag == "grit":
            x = filt(x, 4080)
        if shelf:
            x += shelf * filt(x, 3870, "highpass", 1)
        if width != 1:
            spread(x, width)
        auto(x, g)
        if pump:
            x *= 1 - pump * curve
        dry[:] += x
        if near:
            room_send[:] += near * x
        if far:
            air[:] += far * x
        if delay:
            echo[:] += delay * x

    strip(
        "drums/kick",
        [
            (16, 0.666),
            (24, 0.779),
            (32, 0.904),
            (61, 0.913),
            (63, 0.771),
            (64, 0.887),
            (71, 0.96),
            (72, 1),
            (95, 0.98),
            (103, 0.72),
            (149, 0.78),
            (150, 0.91),
            (152, 1.078),
            (183, 1.063),
            (184, 0.834),
            (192, 1.069),
            (207, 1.048),
            (208, 0.85),
            (215, 0.54),
        ],
        0,
        1,
        0,
        0,
        0,
        0,
    )
    strip(
        "drums/kit",
        [
            (16, 0.704),
            (23, 0.808),
            (32, 0.938),
            (48, 0.926),
            (62, 0.917),
            (64, 0.764),
            (68, 0.801),
            (70, 0.73),
            (71, 0.895),
            (72, 0.983),
            (95, 1.01),
            (103, 0.815),
            (136, 0.711),
            (144, 0.688),
            (149, 0.706),
            (150, 0.884),
            (152, 1.012),
            (184, 0.97),
            (190, 0.77),
            (191, 0.71),
            (192, 1.007),
            (208, 0.91),
            (216, 0.664),
        ],
        101,
        1.132,
        0.016,
        0.538,
        0.154,
        0,
        0.077,
    )
    # The sub and its sustain take turns as the kick disappears. Keep the fundamental mono.
    strip(
        "low",
        [
            (0, 0.72),
            (20, 0.826),
            (32, 0.915),
            (61, 0.931),
            (64, 0.894),
            (68, 0.78),
            (72, 0.96),
            (95, 0.954),
            (104, 0.741),
            (148, 0.836),
            (152, 0.965),
            (183, 0.966),
            (192, 0.979),
            (208, 0.892),
        ],
        0,
        1,
        0.575,
        0,
        0,
        0,
    )
    strip(
        "undertow",
        [
            (0, 0.63),
            (14, 0.788),
            (25, 0.72),
            (52, 0.79),
            (63, 0.947),
            (68, 0.97),
            (71.82, 0.796),
            (72, 0.743),
            (91, 0.759),
            (102, 0.852),
            (126, 0.825),
            (142, 0.759),
            (149, 0.737),
            (151.56, 0.54),
            (152, 0.693),
            (183, 0.78),
            (190, 0.838),
            (192, 0.714),
            (207, 0.735),
            (223, 0.767),
        ],
        26,
        1,
        0.59,
        0,
        0,
        0,
    )
    strip(
        "grit",
        [
            (16, 0.56),
            (34, 0.618),
            (47, 0.702),
            (52, 0.638),
            (72, 0.742),
            (82, 0.68),
            (97, 0.64),
            (103, 0.579),
            (146, 0.52),
            (152, 0.612),
            (167, 0.572),
            (192, 0.673),
            (208, 0.515),
        ],
        124,
        1.055,
        0.47,
        0.129,
        0.039,
        0.094,
        0.092,
    )
    # Picked and bowed ostinatos are filtered separately from the sustained chord.
    strip(
        "sequence",
        [
            (16, 0.63),
            (31, 0.672),
            (32, 0.722),
            (42, 0.636),
            (56, 0.622),
            (64, 0.731),
            (68, 0.766),
            (72, 0.778),
            (79, 0.646),
            (96, 0.572),
            (103, 0.479),
            (148, 0.481),
            (152, 0.499),
            (168, 0.536),
            (184, 0.554),
            (190, 0.694),
            (192, 0.521),
            (208, 0.672),
            (216, 0.476),
        ],
        184,
        1.234,
        0.28,
        0.326,
        0.263,
        0.509,
        0.156,
    )
    strip(
        "wall",
        [
            (48, 0.854),
            (58, 0.98),
            (64, 0.943),
            (67, 0.948),
            (72, 1.056),
            (76, 0.957),
            (90, 1.06),
            (96, 0.751),
            (150, 0.716),
            (152, 1.097),
            (160, 1.035),
            (184, 1.069),
            (192, 1.049),
            (208, 0.781),
        ],
        163,
        1.35,
        0.43,
        0.188,
        0.372,
        0.112,
        0.104,
    )
    strip("call", 1.03, 165, 1.215, 0.243, 0.268, 0.676, 0.552, 0.081)
    strip(
        "satin",
        [
            (0, 0.31),
            (10, 0.535),
            (17, 0.72),
            (23, 0.82),
            (34, 0.946),
            (46, 0.901),
            (60, 0.824),
            (64, 0.782),
            (71, 0.887),
            (72, 1.075),
            (89, 1.103),
            (98, 0.862),
            (104, 0.44),
            (120, 0.631),
            (134, 0.69),
            (143, 0.791),
            (149, 0.744),
            (151.82, 0.723),
            (152, 1.036),
            (160, 1.044),
            (176, 1.115),
            (184, 0.74),
            (189, 0.725),
            (192, 1.082),
            (207, 1.018),
            (213, 0.83),
            (219, 0.39),
        ],
        145,
        1.33,
        0.536,
        0.23,
        0.433,
        0.123,
        0.13,
    )
    strip(
        "solo",
        [
            (22, 0.836),
            (46, 0.86),
            (62, 0.914),
            (72, 0.736),
            (78, 0.779),
            (88, 0.742),
            (94, 0.68),
            (98, 0.624),
            (105, 0.565),
            (132, 0.43),
            (144, 0.458),
            (150, 0.467),
            (151.84, 0.51),
            (152, 0.703),
            (161, 0.653),
            (168, 0.627),
            (178, 0.619),
            (183, 0.605),
            (185, 0.575),
            (190, 0.557),
            (192, 0.656),
            (200, 0.632),
            (207, 0.652),
            (209, 0.495),
            (215, 0.454),
        ],
        158,
        1.226,
        0.239,
        0.21,
        0.527,
        0.768,
        0.097,
    )
    strip(
        "answer",
        [
            (40, 0.741),
            (55, 0.846),
            (72, 1.137),
            (77, 0.841),
            (94, 0.731),
            (152, 0.597),
            (168, 0.536),
            (184, 0.607),
            (192, 0.538),
            (207, 0.508),
        ],
        171,
        1.273,
        0.351,
        0.218,
        0.367,
        0.351,
        0.057,
    )
    # Give the melody priority even under the lead. Do not expand the cello just because a kick stops.
    strip(
        "strings/strings",
        [
            (0, 1.904),
            (8, 1.925),
            (15, 1.598),
            (22, 1.474),
            (33, 1.557),
            (49, 1.452),
            (63, 1.163),
            (75, 1.453),
            (88, 1.277),
            (96, 1.38),
            (100, 1.614),
            (104, 2.166),
            (108, 2.065),
            (112, 1.846),
            (119, 1.601),
            (125, 1.532),
            (128, 1.436),
            (136, 1.326),
            (144, 1.218),
            (150, 1.223),
            (152, 1.239),
            (160, 1.18),
            (168, 1.168),
            (181, 1.146),
            (183, 1.24),
            (185, 1.784),
            (188, 1.637),
            (191, 1.402),
            (192, 1.242),
            (199, 1.162),
            (207, 1.174),
            (208, 1.291),
            (214, 1.626),
            (216, 2.05),
            (221, 2.234),
            (223, 1.803),
        ],
        49,
        1.093,
        0.116,
        0.423,
        0.807,
        0.042,
        0.121,
    )
    strip(
        "acoustic/piano",
        [
            (0, 0.89),
            (10, 0.763),
            (17, 0.819),
            (24, 0.941),
            (36, 0.771),
            (58, 0.857),
            (67, 0.931),
            (71, 1.038),
            (72, 0.941),
            (79, 0.797),
            (95, 0.778),
            (99, 0.982),
            (104, 0.836),
            (111, 0.792),
            (119, 0.757),
            (127, 0.745),
            (136, 0.666),
            (144, 0.684),
            (149, 0.778),
            (151.69, 1.024),
            (153, 0.887),
            (162, 0.772),
            (177, 0.846),
            (183, 0.938),
            (186, 0.897),
            (191, 0.924),
            (193, 0.83),
            (201, 0.894),
            (208, 0.837),
            (216, 0.917),
            (223, 0.883),
        ],
        73,
        1.116,
        0.16,
        0.623,
        0.748,
        0.205,
        0.076,
    )
    strip(
        "choir",
        [
            (60, 0.729),
            (70, 0.885),
            (81, 0.762),
            (98, 0.632),
            (127, 0.718),
            (139, 0.659),
            (147, 0.776),
            (151, 0.767),
            (156, 0.769),
            (165, 0.817),
            (181, 0.776),
            (189, 0.686),
            (192, 0.812),
            (200, 0.928),
            (208, 0.833),
        ],
        223,
        1.289,
        0.155,
        0.314,
        1.117,
        0.307,
        0.071,
    )
    strip(
        "brass",
        [
            (0, 0.648),
            (29, 0.73),
            (43, 0.947),
            (55, 0.914),
            (63, 0.673),
            (71, 0.78),
            (72, 0.958),
            (77, 0.843),
            (110, 0.673),
            (129, 0.617),
            (144, 0.678),
            (151, 0.754),
            (160, 0.691),
            (183, 0.769),
            (190, 0.724),
            (200, 0.763),
            (210, 0.671),
        ],
        135,
        1.04,
        0.211,
        0.571,
        0.85,
        0.118,
        0.088,
    )
    strip("mist", 0.92, 77, 1.213, 0.147, 0.098, 0.548, 0.04)
    print("dry", rms(dry), flush=True)
    x = filt(echo, [382, 5610], "bandpass")
    echo[:] = 0
    # Dotted-eighth motifs occupy the holes in the phrase. A quieter straight delay restores
    # the original left-right location. Lower the cutoff on subsequent repeats.
    for j, (tick, g) in enumerate([(3, 0.259), (5, 0.079), (6, 0.139), (9, 0.081), (12, 0.049), (15, 0.028)]):
        delay = tick * U
        ch = (tick // 3) % 2
        z = filt(x, 4380 - 391 * j, "lowpass", 1)
        echo[delay:, ch] += g * (0.751 * z[:-delay, 1 - ch] + 0.249 * z[:-delay, ch])
        echo[delay:, 1 - ch] += 0.305 * g * z[:-delay, 1 - ch]
        del z
    del x
    air += 0.718 * echo
    near = room(room_send, "02 Medium Spaces/01 Rooms/02.0s Prince Hall One-OST.SDIR", 15, [168, 8630])
    room_send = None
    dry += 0.207 * near
    del near
    hall = room(air, "01 Large Spaces/02 Halls/06.6s Botta Church-OST.SDIR", 47, [210, 7660])
    air = None
    # Move reverb behind an attack, then expose the tail in each breath. No cuts on the hall.
    wet = hall * 0.354 + echo
    del hall
    echo = None
    wet *= 1 - 0.419 * curve
    auto(
        wet,
        [
            (0, 1.276),
            (15, 1.198),
            (22, 1.02),
            (33, 0.798),
            (46, 0.928),
            (63, 0.9),
            (65, 0.818),
            (68, 1.013),
            (71.7, 1.064),
            (73, 0.871),
            (90, 0.914),
            (96, 1.038),
            (104, 1.21),
            (112, 1.186),
            (130, 1.053),
            (141, 0.964),
            (148, 0.935),
            (150, 0.972),
            (151.48, 1.168),
            (152.46, 0.864),
            (168, 0.891),
            (182, 0.957),
            (185, 1.12),
            (189, 0.952),
            (191.69, 1.008),
            (192.33, 0.868),
            (206, 0.944),
            (210, 1.047),
            (216, 1.171),
            (222, 1.226),
            (223, 1.321),
        ],
    )
    dry += wet
    dry = filt(dry, 24, "highpass")
    dry -= 0.146 * filt(dry, [196, 436], "bandpass", 1)
    dry += 0.103 * filt(dry, 5035, "highpass", 1)
    trim(dry, 1.92)
    dry[:655] *= np.linspace(0, 1, 655)[:, None]
    assert np.isfinite(dry).all()
    wavfile.write("premix.wav", sr, dry)
    print("wet", rms(dry), abs(dry).max())


if __name__ == "__main__":
    run()
