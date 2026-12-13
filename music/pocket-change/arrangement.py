"""Pocket Change (Live Mix). Instrumental score and synthesized clavinet.

Bars and sixteenths are zero-based. The live players share the swung grid
and performed timing of the first recording. Only the clavinet still needs
its original oscillator, filtered pluck noise and slapback.
"""

import json
from pathlib import Path

import numpy as np
from numpy import exp, pi, sin
from scipy import signal
from scipy.io import wavfile

SR = 44100
BPM = 125
tick = 15 / BPM
pre = tick
n = round(32.4 * SR)
rand = np.random.default_rng(53591)
u = rand.uniform
events = []
clavinet = np.zeros((n, 2))


def event(track, bar, k, gain, lag=0, duration=None, pitches=None, role=None, **articulation):
    start = pre + (16 * bar + k) * tick + 0.009 * (k % 2) + lag
    events.append(
        dict(
            bar=bar,
            tick=k,
            track=track,
            role=role or track,
            at=round(start, 6),
            midi=pitches,
            gateSec=duration,
            velocity=round(gain, 4),
            **articulation,
        )
    )
    return round(start * SR)


def skip_noise(seconds, layers=1):
    """Advance the original shared random stream without synthesizing unused parts.

    The synth drew its noise before each timing or velocity variation. Omitting
    those draws would change the feel of the band and even the clavinet tone.
    """
    rand.standard_normal(size=layers * round(seconds * SR))


def kick(b, k, v):
    skip_noise(0.37)
    event("kick", b, k, v, lag=0 if k == 0 else u(-0.0015, 0.0015))


def snare(b, k, v):
    ghost = v < 0.65
    rand.random()  # head tuning
    skip_noise(0.32, 3)
    event("snare", b, k, v, 0.006 + u(-0.002, 0.002), role="ghost" if ghost else "snare")
    if not ghost:
        skip_noise(0.32, 2)  # stereo slaps


def hat(b, k, v, length=0.047):
    rand.random(24)  # frequency and phase of 12 partials
    skip_noise(min(0.77, length * 5), 2)
    event("cymbals", b, k, v, u(-0.003, 0.0015), length, role="open" if length > 0.1 else "hat")


def crash(b, k, v):
    skip_noise(1.49, 3)
    event("cymbals", b, k, v, role="crash")


def tom(b, k, v):
    skip_noise(0.35)
    event("percussion", b, k, v, role="tom")


def shaker(b, k, v):
    skip_noise(0.064, 2)
    event("percussion", b, k, v, -0.016 + u(-0.002, 0.002), role="shaker")


def bass(b, k, m, d, v=1, glide=0):
    dur = d * tick
    pop = m >= 45 and v > 0.88
    rand.random()  # pick position
    skip_noise(dur + 0.13, 2)
    event(
        "bass",
        b,
        k,
        v * (0.88 if pop else 1),
        0.002 + u(-0.001, 0.001),
        dur,
        m,
        role="pop" if pop else "pluck",
        slide=glide,
    )


def keys(b, k, notes, d, v):
    dur = d * tick
    for i, m in enumerate(notes):
        rand.random()  # tuning
        skip_noise(dur + 0.48)
        event("piano", b, k, v * u(0.92, 1.04), 0.0018 * i + 0.001, dur, m)


def brass(b, k, notes, d, v=1, bend=0):
    # Double the top line, then average its two attack times for the lead trumpet.
    if isinstance(notes, int):
        notes = [notes]
    dur = d * tick
    for i, m in enumerate(notes):
        lead = i == len(notes) - 1
        for _ in range(2 if lead else 1):
            rand.random(4)  # tuning, vibrato frequency and phase, pitch scoop
            skip_noise(dur + 0.18)
            rand.random()  # tongue attack
            gain = (0.68 if lead else 0.78) * v * (0.86 if len(notes) > 1 else 1)
            event(
                "horns",
                b,
                k,
                gain,
                u(-0.001, 0.004),
                dur,
                m,
                role="trumpet" if lead else "section",
                bend=bend,
            )


def time(sec):
    return np.arange(round(sec * SR)) / SR


def filt(x, cut, mode="bandpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, btype=mode, fs=SR, output="sos"), x, axis=0)


def noise(t, lo, hi):
    x = filt(rand.normal(size=len(t)), [lo, hi])
    return x / np.std(x)


def gate(t, att, end, rel):
    return (1 - exp(-t / att)) * exp(np.minimum(0, end - t) / rel)


def clav(b, k, notes, d=0.54, v=1):
    if isinstance(notes, int):
        notes = [notes]
    dur = d * tick
    for i, m in enumerate(notes):
        t = time(dur + 0.067)
        f = 440 * 2 ** ((m - 69) / 12)
        p = 2 * pi * f * t + 0.22 * (1 - exp(-t / 0.008))
        center = (1500 + u(-220, 320)) * (0.5 + 0.76 * exp(-t / 0.056))
        x = 0
        for h in range(1, min(24, int(14900 / f))):
            shade = 0.45 + 1.34 * exp(-(((np.log(f * h / center)) / 0.5) ** 2))
            x += sin(0.19 * pi * h) * sin(0.33 * pi * h) * sin(p * h + 0.2) * shade / h**0.88
        x += 0.14 * noise(t, 1550, 6720) * exp(-t / 0.007)
        x = np.tanh(x * 1.5) * gate(t, 0.00075, dur, 0.009) * exp(-t / 0.133)
        gain = v / (len(notes) ** 0.48)
        pos = event("clav", b, k, gain, 0.0008 * i - 0.001, dur, m)
        x[-218:] *= np.linspace(1, 0, 218)
        clavinet[pos : pos + len(x)] += gain * x[:, None] * np.sqrt([1 - 0.41, 1 + 0.41])


# Dorian pocket, a borrowed bVI, then secondary dominants into a stop-time call.
Dm = [53, 60, 64, 69]
G = [53, 59, 64, 69]
Em = [55, 58, 62, 65]
A = [55, 58, 61, 65]
Bb = [53, 57, 60, 62]
Am = [55, 60, 64, 71]
D = [54, 60, 64, 69]
Gm = [53, 58, 62, 69]
Ealt = [56, 62, 67, 72]
Aalt = [55, 61, 65, 72]
Eb = [55, 61, 65, 70]
Dend = [53, 59, 64, 69]
chords = [
    [(0, Dm, 4.3), (6, Dm, 1.2), (10, [57, 60, 64, 69], 2.45)],
    [(0, G, 2.4), (5, G, 1.32), (8, [52, 59, 65, 69], 3.7), (14, G, 0.72)],
    [(0, Dm, 4.3), (6, Dm, 1.2), (10, [57, 60, 64, 69], 2.45)],
    [(0, Em, 3.6), (5, Em, 1.4), (8, A, 2.7), (12, Aalt, 2.57)],
    [(0, Bb, 6.7), (7, [57, 60, 62, 65], 2.4), (11, Bb, 2.69)],
    [(0, Am, 3.74), (6, Am, 1.17), (8, D, 4.3), (14, D, 1.45)],
    [(0, Gm, 4.2), (6, Gm, 1.7), (9, [57, 58, 62, 65], 3.4), (14, Gm, 0.84)],
    [(0, Ealt, 2.4), (3, Ealt, 1.56), (6, Ealt, 1.6), (8, Aalt, 3.23), (12, Aalt, 1.85)],
    [(0, Bb, 0.74), (3, Bb, 0.72), (6, [57, 60, 62, 65], 4.95), (12, Bb, 0.76), (14, Bb, 0.64)],
    [(0, Aalt, 0.74), (3, Aalt, 0.72), (6, [58, 61, 65, 67], 4.0)],
    [(0, Dm, 2.5), (6, Dm, 1.24), (10, Dm, 2.44)],
    [(0, [53, 57, 60, 64], 3.2), (5, G, 1.5), (8, G, 3.45), (13, G, 0.74)],
    None,
    None,
    [(0, Em, 4.3), (6, Em, 1.2), (8, A, 1.3), (10, Aalt, 2.58), (14, Aalt, 1.5)],
    [(0, Dm, 2.3), (3, Dm, 1.3), (6, Dm, 0.88), (8, Eb, 3.87), (14, Eb, 0.72)],
    [(0, Dend, 6.35)],
]
lowD = [
    (0, 38, 1.89),
    (3, 45, 0.77),
    (6, 50, 0.7),
    (7, 48, 1.2, 0.79),
    (9, 45, 0.58, 0.75),
    (10, 48, 1.39),
    (12, 38, 1.45),
    (14, 41, 0.62, 0.85),
    (15, 42, 0.69, 0.82),
]
lowG = [
    (0, 43, 1.87),
    (3, 38, 0.84),
    (5, 40, 0.69, 0.78),
    (6, 43, 1.4),
    (9, 41, 1.3),
    (11, 38, 0.73, 0.87),
    (13, 35, 0.63),
    (14, 36, 0.69, 0.8),
    (15, 37, 0.7, 0.84),
]
basslines = [
    lowD,
    lowG,
    lowD[:-2] + [(14, 38, 0.67), (15, 39, 0.71, 0.82)],
    [
        (0, 40, 1.42),
        (2, 46, 0.81),
        (3, 50, 1.24),
        (5, 43, 1.41),
        (7, 34, 0.64, 0.77),
        (8, 33, 1.65),
        (10, 45, 0.62),
        (11, 43, 0.71),
        (12, 40, 0.84),
        (14, 33, 1.2),
    ],
    [
        (0, 34, 3.1, 1, -2),
        (4, 41, 1.2),
        (6, 45, 0.64, 0.75),
        (7, 46, 1.7, 1, -1),
        (10, 41, 0.63),
        (11, 38, 1.42),
        (13, 34, 1.26),
        (15, 32, 0.7, 0.78),
    ],
    [
        (0, 33, 1.52),
        (3, 40, 0.72),
        (4, 43, 0.85),
        (6, 45, 1.02),
        (8, 38, 1.62),
        (10, 45, 0.72),
        (11, 48, 1.19),
        (13, 42, 0.76),
        (14, 38, 0.64),
        (15, 33, 0.64, 0.76),
    ],
    [
        (0, 31, 2.3),
        (3, 38, 0.74),
        (5, 41, 0.69),
        (6, 43, 1.44),
        (9, 46, 1.6),
        (11, 41, 0.67),
        (12, 38, 0.68),
        (14, 43, 1.38, 1, -3),
    ],
    [
        (0, 40, 1.26),
        (3, 40, 0.81),
        (5, 47, 0.76, 0.86),
        (6, 52, 1.18),
        (8, 33, 1.32),
        (10, 40, 0.71),
        (11, 43, 0.67),
        (12, 45, 1.26),
        (14, 33, 0.63),
        (15, 36, 0.75),
    ],
    [(0, 34, 0.74), (3, 41, 0.69), (6, 46, 4.94, 1, -2), (12, 34, 0.71), (14, 36, 0.59)],
    [(0, 33, 0.76), (3, 40, 0.83), (6, 45, 4.0, 1, -1)],
    [
        (0, 38, 1.43),
        (2, 45, 0.61),
        (3, 50, 0.76),
        (5, 48, 0.66),
        (6, 45, 1.33),
        (8, 38, 0.7),
        (9, 41, 0.6, 0.84),
        (10, 43, 0.71),
        (11, 44, 0.66),
        (12, 45, 1.38),
        (14, 38, 0.74),
        (15, 42, 0.73),
    ],
    [
        (0, 43, 1.84),
        (3, 50, 0.66),
        (5, 48, 0.68),
        (6, 47, 0.63),
        (7, 45, 0.72),
        (8, 43, 1.42),
        (10, 41, 0.67),
        (11, 40, 0.7),
        (13, 35, 0.69),
        (14, 36, 0.74),
        (15, 37, 0.8),
    ],
    lowD,
    lowG[:-3] + [(13, 38, 0.68), (14, 39, 0.69), (15, 40, 0.58)],
    [
        (0, 40, 1.45),
        (3, 46, 0.63),
        (6, 50, 0.72),
        (7, 46, 0.63),
        (8, 33, 1.37),
        (10, 45, 0.68),
        (11, 43, 0.6),
        (12, 42, 0.7),
        (13, 41, 0.68),
        (14, 40, 0.72),
        (15, 37, 0.78),
    ],
    [(0, 38, 1.43), (3, 45, 0.8), (6, 50, 0.7), (8, 39, 3.85), (14, 39, 0.74)],
    [(0, 38, 6.3, 1.1, -2)],
]
for b, line in enumerate(basslines):
    for note in line:
        bass(b, *note)
    for k, voicing, length in chords[b] or chords[b - 12]:
        keys(b, k, voicing, length, 1 if k in [0, 6, 8, 10] else 0.83)

# Foreground melody. First three ascending pickups always played as a unit.
for b in [0, 2, 12, 14]:
    brass(b, 3, 69, 0.76)
    brass(b, 6, 72, 0.61)
    brass(b, 7, 74, 1.5, 0.96)
    if b != 14:
        brass(b, 10, [69, 72, 77], 1.56, 1.08)
        brass(b, 12, [65, 69, 76], 1.36, 0.94, -0.94)
    else:
        brass(b, 10, [67, 73, 77], 1.46)
        brass(b, 12, 76, 0.82)
        brass(b, 13, 73, 0.65)
        brass(b, 14, 72, 0.64)
        brass(b, 15, 69, 0.63)
for b in [1, 13]:
    for k, m, d in [(0, [65, 71, 74], 1.42), (2, 71, 0.64), (3, 69, 1.25), (5, 67, 2.13)]:
        brass(b, k, m, d, bend=-1.5 if k == 5 else 0)
for k, m, d in [
    (0, [67, 70, 76], 1.32),
    (2, 74, 0.67),
    (3, 70, 1.32),
    (5, 67, 1.5),
    (8, 65, 1.31),
    (10, 67, 0.69),
    (11, 70, 1.3),
    (13, 72, 0.63),
    (14, 73, 0.67),
    (15, 76, 0.69),
]:
    brass(3, k, m, d)
for b, line in {
    4: [(0, [69, 72, 77], 3.72), (7, 74, 1.52), (10, 72, 0.63), (11, [65, 69, 72], 2.08), (14, 69, 1.48)],
    5: [
        (2, 67, 0.67),
        (3, 69, 1.72),
        (6, 72, 0.74),
        (7, 76, 0.6),
        (8, [66, 72, 76], 3.39),
        (12, 74, 0.71),
        (14, 72, 1.38),
    ],
    6: [
        (0, [65, 69, 70], 1.49),
        (3, 69, 0.62),
        (5, 70, 0.61),
        (6, 74, 1.42),
        (9, [70, 74, 77], 2.38),
        (12, 76, 0.66),
        (14, 74, 0.61),
        (15, 72, 0.62),
    ],
    7: [
        (0, [68, 74, 79], 1.32),
        (3, [67, 74, 80], 1.28),
        (6, [68, 74, 83], 1.3),
        (8, [67, 73, 81], 2.39),
        (11, 79, 0.63),
        (12, 77, 0.78),
        (13, 76, 0.69),
        (14, 73, 0.8),
        (15, 69, 0.7),
    ],
    8: [
        (0, [62, 69, 72], 0.72),
        (3, [65, 72, 74], 0.79),
        (6, [69, 74, 77], 4.98),
        (12, 74, 0.78),
        (14, 72, 0.77),
    ],
    9: [(0, [61, 67, 72], 0.72), (3, [65, 67, 73], 0.71), (6, [67, 73, 76], 3.99)],
    11: [(8, 65, 1.22), (10, 67, 0.69), (11, 69, 1.41), (13, 71, 0.67), (14, 72, 0.64), (15, 76, 0.71)],
    13: [(8, 71, 1.18), (10, 74, 0.61), (11, 76, 1.24), (13, 77, 0.71), (14, 76, 0.69), (15, 74, 0.71)],
    15: [
        (0, [65, 69, 74], 1.22),
        (3, [65, 69, 76], 0.88),
        (6, [69, 72, 77], 0.78),
        (8, [67, 73, 77], 3.93),
        (14, [65, 70, 73], 0.8),
    ],
    16: [(0, [65, 71, 76, 81], 6.32)],
}.items():
    for k, m, d in line:
        brass(b, k, m, d, 1.04, -1.5 if b == 16 or b == 4 and k == 0 else 0)

for b in [0, 2, 12, 14]:
    for k, m in [(2, 57), (5, [60, 64]), (8, 65), (9, 62), (11, 60), (13, 57)]:
        clav(b, k, m, 0.51, 0.86)
for b in [1, 13]:
    for k, m in [(1, 59), (4, 62), (7, 65), (8, 71), (9, 69), (10, 67), (11, 65), (13, 62), (14, 59)]:
        clav(b, k, m, 0.59, 1.16 if b == 1 and 8 <= k <= 14 else 0.79)
for b, line in {
    3: [(1, 55), (4, 58), (6, 62), (9, 61), (12, 65)],
    4: [(2, 58), (3, 60), (5, 62), (6, 65), (8, 69), (9, 65), (12, 62), (13, 60), (15, 58)],
    5: [(1, 60), (4, 64), (5, 67), (9, 66), (10, 64), (11, 60), (13, 57), (15, 54)],
    6: [(1, 55), (2, 58), (4, 62), (7, 65), (8, 69), (10, 65), (11, 62), (13, 58)],
    7: [(2, 62), (4, 64), (5, 67), (7, 68), (9, 69), (10, 67)],
    10: [(1, 57), (4, 60), (5, 62), (7, 65), (8, 64), (11, 62), (13, 60), (14, 57)],
    11: [(1, 53), (2, 57), (4, 60), (5, 62), (7, 65), (9, 62), (12, 59)],
    15: [(2, 57), (5, 60)],
}.items():
    for k, m in line:
        clav(b, k, m, 0.58, 1.1 if b in [10, 11] else 0.84)
for b in range(17):
    if b in [8, 9, 15, 16]:
        for k in {8: [0, 3, 6, 12, 14], 9: [0, 3, 6], 15: [0, 3, 6, 8, 14], 16: [0]}[b]:
            kick(b, k, 0.94 if k == 3 else 1)
            if k in [3, 6, 8, 14] or b == 16:
                snare(b, k, 0.94)
            if (b, k) in [(8, 6), (9, 6), (15, 8)]:
                hat(b, k, 0.87, 0.23)
            elif b == 16:
                crash(b, k, 0.84)
            else:
                hat(b, k, 0.83, 0.075)
        if b == 9:
            snare(b, 11, 0.44)
            snare(b, 12, 0.97)
            for k in (13, 14, 15):
                tom(b, k, 0.93)
        if b == 15:
            hat(b, 2, 0.64)
            snare(b, 5, 0.39)
        continue
    kicks = [
        [0, 3, 6, 10],
        [0, 6, 9, 11],
        [0, 3, 6, 10],
        [0, 3, 8, 11],
        [0, 7, 11],
        [0, 3, 6, 8, 11],
        [0, 6, 9, 14],
        [0, 3, 6, 8, 12],
        [0],
        [0],
        [0, 3, 6, 8, 12],
        [0, 3, 6, 8, 11],
        [0, 3, 6, 10],
        [0, 6, 9, 11],
        [0, 3, 6, 8, 10],
    ][b]
    for k in kicks:
        kick(b, k, 1 if k in [0, 6, 8, 10] else 0.83)
    for k in [4, 12]:
        snare(b, k, 1 if k == 4 else 1.06)
    for k in [2, 7, 10] if b in [1, 5, 11, 13] else [5, 9, 13]:
        snare(b, k, u(0.25, 0.39))
    for k in range(0, 16, 2):
        opened = k == 14 and b in [0, 2, 4, 6, 11, 12] or k == 6 and b in [1, 3, 13]
        hat(b, k, (0.78 if k % 4 else 0.53) * u(0.89, 1.08), 0.184 if opened else 0.049)
    for k in [1, 7, 11, 15]:
        if k != 15 or b in [1, 3, 5, 7, 13]:
            hat(b, k, 0.29, 0.029)
    if b in [4, 5, 6, 7, 12, 13, 14]:
        for k in range(1, 16, 2):
            shaker(b, k, u(0.56, 0.92))
    if b in [0, 4, 12]:
        crash(b, 0, 0.51 if b == 0 else 0.69)
    if b in [3, 7, 14]:
        tom(b, 13, 0.64)
        tom(b, 15, 0.81)
    if b == 7:
        snare(b, 14, 0.67)


def room(x, duration):
    t = time(duration)
    ir = rand.normal(size=(len(t), 2)) * exp(-6.91 * t[:, None] / duration)
    ir[:490] = 0
    ir = filt(ir, [320, 7100])
    ir /= np.sqrt(np.sum(ir**2, axis=0))
    return signal.oaconvolve(x, ir, axes=0)[:n]


# Five stereo room impulses preceded the clavinet in the original mix.
for duration in (0.467, 0.467, 0.467, 0.467, 0.78):
    skip_noise(duration, 2)

clavinet *= 0.229
shift = int(SR * 0.11)
clavinet[shift:] += 0.118 * filt(clavinet[:-shift, ::-1], [310, 3750])
clavinet += 0.136 * room(clavinet, 0.467)
clavinet = filt(clavinet, 83, "highpass")
wavfile.write("clav.wav", SR, clavinet.astype(np.float32))
Path("events.json").write_text(json.dumps(sorted(events, key=lambda e: e["at"]), indent=2))
