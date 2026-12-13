"""Night Crossing — room depth, wide delay throws, arrangement automation and pulse."""

from piece import B, N, U, Z, sr
import numpy as np
from pathlib import Path
from scipy import signal
from scipy.io import wavfile
import subprocess as sp
import json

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
            pump(Z + U * k, min(1, g), 0.155 if 80 * 16 <= k < 232 * 16 else 0.146)
    # Suggest returning pulse underneath the held chords without a sounded kick.
    for k in range(156 * 16, 168 * 16, 4):
        pump(Z + U * k, 0.19 + (k / 16 - 156) / 20, 0.151)
    return curve[:, None]


def run():
    dry = np.zeros((N, 2), "f")
    air = dry.copy()
    room_send = dry.copy()
    echo = dry.copy()
    vocal = dry.copy()
    curve = pump_curve()

    def strip(tag, g, highpass, width, pump, near, far, delay, shelf=0):
        rate, x = wavfile.read(tag + ".wav", mmap=True)
        assert rate == sr and x.shape == dry.shape
        x = filt(x, highpass, "highpass") if highpass else x.copy()
        if tag in ("lead", "answer", "vocals/voice"):
            # The distant wordless line emerges through the last response.
            v = 1.67 if tag == "vocals/voice" else 0.745
            auto(
                x,
                [
                    (192, 1.0),
                    (193.2, v),
                    (195.15, v),
                    (195.8, 1.0),
                    (200.91, 1.0),
                    (201.2, v),
                    (203.32, v),
                    (203.9, 1.0),
                    (221.89, 1.0),
                    (222.1, v),
                    (223.81, v),
                    (224.1, 1.0),
                    (228, 1.0),
                    (228.23, v),
                    (231.6, v),
                    (232.1, 1.0),
                ],
            )
        if tag == "vocals/voice":
            x -= 0.16 * filt(x, [1980, 3740], "bandpass", 1)
            x += 0.081 * filt(x, [350, 1150], "bandpass", 1)
        if tag == "wall" or tag == "lead":
            x -= 0.084 * filt(x, [600, 1160], "bandpass", 1)
        if tag == "strings/strings":
            x -= 0.092 * filt(x, [208, 401], "bandpass", 1)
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
        if tag == "vocals/voice":
            vocal[:] += x

    strip(
        "drums/kick",
        [
            (16, 0.75),
            (31, 0.84),
            (32, 0.875),
            (57, 0.865),
            (63, 0.78),
            (72, 0.90),
            (79, 0.94),
            (80, 0.966),
            (111, 0.977),
            (118, 0.72),
            (167, 0.83),
            (175, 1.0),
            (176, 1.03),
            (207, 1.02),
            (215, 1.02),
            (216, 1.052),
            (231, 1.03),
            (232, 0.91),
            (246, 0.78),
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
            (16, 0.76),
            (31, 0.87),
            (32, 0.95),
            (62, 0.947),
            (64, 0.835),
            (72, 0.91),
            (77, 0.80),
            (78, 0.718),
            (78.97, 0.722),
            (79, 0.962),
            (80, 0.99),
            (95, 1),
            (111, 0.994),
            (119, 0.734),
            (160, 0.884),
            (168, 0.94),
            (172, 0.79),
            (174, 0.697),
            (174.96, 0.708),
            (175, 0.97),
            (176, 1.04),
            (207, 1.035),
            (212, 0.796),
            (214, 0.71),
            (214.98, 0.70),
            (215, 1.023),
            (216, 1.071),
            (231, 1.047),
            (232, 0.94),
            (248, 0.764),
        ],
        98,
        1.096,
        0.035,
        0.62,
        0.072,
        0,
        0.045,
    )
    strip(
        "low",
        [
            (0, 0.724),
            (19, 0.77),
            (32, 0.892),
            (62, 0.87),
            (64, 0.774),
            (72, 0.856),
            (79, 0.952),
            (80, 1.021),
            (111, 1.013),
            (118, 0.85),
            (128, 0.70),
            (152, 0.913),
            (165, 0.93),
            (168, 0.885),
            (175, 1.012),
            (176, 1.054),
            (207, 1.05),
            (216, 1.081),
            (231, 1.051),
            (232, 0.96),
            (247, 0.75),
            (254, 0.69),
        ],
        0,
        1,
        0.524,
        0,
        0,
        0,
    )
    strip(
        "grit",
        [
            (20, 0.54),
            (32, 0.66),
            (40, 0.70),
            (49, 0.632),
            (61, 0.62),
            (80, 0.765),
            (96, 0.665),
            (112, 0.62),
            (176, 0.729),
            (192, 0.671),
            (216, 0.688),
            (232, 0.716),
            (243, 0.586),
        ],
        142,
        1.05,
        0.42,
        0,
        0.034,
        0,
    )
    strip(
        "sequence",
        [
            (0, 0.57),
            (16, 0.89),
            (24, 0.91),
            (32, 0.858),
            (39, 0.981),
            (47, 0.921),
            (48, 0.728),
            (56, 0.661),
            (63, 0.467),
            (80, 0.77),
            (88, 0.728),
            (97, 0.635),
            (112, 0.64),
            (119, 0.4),
            (144, 0.73),
            (152, 0.514),
            (160, 0.637),
            (167, 0.779),
            (176, 0.765),
            (184, 0.65),
            (192, 0.76),
            (207, 0.776),
            (216, 0.616),
            (232, 0.816),
            (240, 0.629),
            (247, 0.477),
        ],
        200,
        1.14,
        0.273,
        0.093,
        0.416,
        0.464,
        0.12,
    )
    strip(
        "harp",
        [
            (0, 0.415),
            (11, 0.54),
            (16, 0.61),
            (28, 0.694),
            (64, 0.61),
            (113, 0.58),
            (120, 0.37),
            (128, 0.47),
            (143, 0.611),
            (151, 0.72),
            (208, 0.47),
            (216, 0.809),
            (228, 0.913),
            (232, 0.608),
            (241, 0.49),
            (250, 0.378),
        ],
        153,
        1.365,
        0.57,
        0.12,
        0.908,
        0.162,
        0.019,
    )
    strip(
        "wall",
        [
            (32, 0.773),
            (48, 0.718),
            (63, 0.665),
            (72, 0.795),
            (76, 0.614),
            (79, 0.831),
            (80, 0.787),
            (88, 0.826),
            (104, 0.854),
            (112, 0.611),
            (152, 0.748),
            (160, 0.75),
            (167, 0.864),
            (168, 0.797),
            (172, 0.69),
            (175, 0.92),
            (176, 0.932),
            (184, 0.878),
            (192, 0.85),
            (208, 0.73),
            (212, 0.678),
            (215, 0.836),
            (216, 0.861),
            (224, 0.836),
            (232, 0.632),
        ],
        145,
        1.395,
        0.685,
        0.077,
        0.615,
        0.035,
        0.114,
    )
    strip(
        "lead",
        [
            (48, 0.867),
            (56, 0.789),
            (64, 0.57),
            (71, 0.93),
            (78, 0.92),
            (80, 1.09),
            (87, 1.112),
            (88, 1.055),
            (96, 0.93),
            (103, 0.991),
            (111, 1.03),
            (152, 0.935),
            (160, 0.994),
            (167, 1.028),
            (168, 0.95),
            (175, 1.0),
            (176, 1.192),
            (184, 1.141),
            (192, 1.089),
            (200, 1.124),
            (208, 1.01),
            (212, 1.0),
            (216, 1.147),
            (224, 1.18),
        ],
        170,
        1.285,
        0.27,
        0.118,
        0.754,
        0.995,
        0.132,
    )
    strip(
        "answer",
        [
            (48, 0.65),
            (64, 0.75),
            (76, 0.604),
            (80, 0.763),
            (88, 0.666),
            (104, 0.694),
            (152, 0.719),
            (160, 0.666),
            (176, 0.761),
            (184, 0.74),
            (192, 0.553),
            (207, 0.569),
            (212, 0.597),
            (216, 0.644),
            (224, 0.674),
        ],
        160,
        1.285,
        0.331,
        0.089,
        0.545,
        0.33,
        0.047,
    )
    strip(
        "piano",
        [
            (0, 1.122),
            (8, 1.057),
            (16, 0.863),
            (32, 0.779),
            (48, 0.894),
            (56, 0.785),
            (63, 0.79),
            (64, 0.911),
            (71, 0.924),
            (72, 0.967),
            (78, 0.917),
            (80, 0.802),
            (88, 0.651),
            (96, 0.869),
            (103, 0.855),
            (104, 0.694),
            (111, 0.69),
            (112, 0.966),
            (119, 1.075),
            (120, 1.127),
            (126, 1.023),
            (128, 0.815),
            (136, 0.782),
            (142, 0.839),
            (143, 1.035),
            (144, 1.133),
            (151, 1.121),
            (152, 0.819),
            (160, 0.735),
            (167, 0.762),
            (168, 0.959),
            (172, 1),
            (176, 0.76),
            (184, 0.643),
            (192, 0.738),
            (207, 0.709),
            (208, 0.902),
            (212, 0.988),
            (215, 0.92),
            (216, 0.728),
            (231, 0.693),
            (240, 0.936),
            (248, 1.108),
            (254, 1.155),
            (255, 0.986),
        ],
        41,
        1.075,
        0.076,
        0.966,
        0.811,
        0.075,
        -0.028,
    )
    strip(
        "strings/strings",
        [
            (0, 0.62),
            (10, 0.911),
            (16, 0.849),
            (32, 0.756),
            (64, 0.95),
            (80, 0.77),
            (96, 0.784),
            (112, 0.92),
            (120, 0.78),
            (128, 0.858),
            (136, 0.90),
            (143, 1.098),
            (144, 1.08),
            (152, 0.995),
            (160, 0.884),
            (168, 0.872),
            (176, 0.821),
            (192, 0.829),
            (207, 0.765),
            (208, 0.875),
            (216, 0.786),
            (232, 0.906),
            (240, 0.894),
            (248, 1.288),
            (254, 1.31),
        ],
        77,
        1.15,
        0.202,
        0.37,
        0.992,
        0.039,
        0.08,
    )
    strip(
        "vocals/voice",
        [
            (8, 0.56),
            (16, 0.64),
            (64, 1.048),
            (72, 1.035),
            (112, 0.697),
            (128, 1.114),
            (136, 1.135),
            (144, 1.125),
            (192, 0.94),
            (207, 0.87),
            (208, 1.16),
            (212, 1.067),
            (216, 0.859),
            (231, 0.876),
            (245, 0.695),
        ],
        131,
        1,
        0.11,
        0.36,
        1.18,
        0.561,
        0.082,
    )
    strip("mist", 0.936, 70, 1.094, 0.121, 0, 0.596, 0)
    print("dry", rms(dry), flush=True)
    # Delays alternate sides in dotted eighths. Catch actual pitches in the vocal pauses.
    x = filt(echo, [330, 5830], "bandpass")
    echo[:] = 0
    for j, g in enumerate([0.282, 0.178, 0.108, 0.066, 0.035, 0.025], 1):
        d = j * 3 * U
        side = j % 2
        echo[d:, side] += g * (0.67 * x[:-d, 1 - side] + 0.33 * x[:-d, side])
        echo[d:, 1 - side] += 0.322 * g * x[:-d, 1 - side]
    del x
    air += 0.79 * echo
    chamber = room(room_send, "02 Medium Spaces/01 Rooms/02.6s Hansa Studio-OST.SDIR", 16, [158, 8490])
    dry += 0.167 * chamber
    room_send = chamber = None
    hall = room(air, "01 Large Spaces/02 Halls/03.9s Prince Hall One-OST.SDIR", 38, [226, 8020])
    air = None
    plate = room(vocal, "01 Large Spaces/03 Plate Reverbs/2.6s_Vocal Plate.SDIR", 53, [270, 8500])
    vocal = None
    wet = hall * 0.34 + echo + plate * 0.334
    hall = plate = echo = None
    wet *= 1 - 0.49 * curve
    auto(
        wet,
        [
            (0, 1.18),
            (13, 1.142),
            (30, 0.88),
            (32, 0.757),
            (48, 0.854),
            (63, 0.932),
            (64, 1.038),
            (71.9, 1.06),
            (72.1, 0.411),
            (75.97, 0.401),
            (76, 0.71),
            (78.92, 0.96),
            (79.24, 0.206),
            (80, 0.922),
            (96, 0.859),
            (109, 0.953),
            (112, 1.22),
            (120, 1.018),
            (128, 1.01),
            (138, 1.055),
            (144, 1.132),
            (152, 1.211),
            (160, 1.073),
            (167.95, 1),
            (168.2, 0.418),
            (171.93, 0.447),
            (172, 0.731),
            (174.95, 1.015),
            (175.565, 0.207),
            (176, 0.923),
            (184, 0.895),
            (192, 0.911),
            (207, 0.894),
            (208, 1.03),
            (211.6, 1.028),
            (212, 0.639),
            (214.95, 0.88),
            (215.21, 0.137),
            (216, 1.008),
            (221, 0.92),
            (230, 0.92),
            (232, 1.123),
            (248, 1.12),
            (255, 1.312),
        ],
    )
    dry += wet
    del wet
    # Low bass stays mono. Tidy the octave where the accompaniment meets the hook.
    dry = filt(dry, 24, "highpass")
    dry -= 0.109 * filt(dry, [236, 505], "bandpass", 1)
    dry += 0.097 * filt(dry, 4650, "highpass", 1)
    trim(dry, 1.54)
    dry[:431] *= np.linspace(0, 1, 431)[:, None]
    assert np.isfinite(dry).all()
    wavfile.write("premix.wav", sr, dry)
    print("wet", rms(dry), abs(dry).max())


if __name__ == "__main__":
    run()
