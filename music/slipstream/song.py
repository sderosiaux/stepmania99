"""Slipstream. Original 172 BPM miniature, written in sixteenths. Synthesis, arrangement and mix."""

import subprocess

import numpy as np
from scipy import signal
from scipy.io import wavfile

sr = 44100
bpm = 172
step = 60 / bpm / 4
zero = 4 * step
length = round(sr * (260 * step + 1.78))
rand = np.random.default_rng(315)
tau = 2 * np.pi
tracks = {
    n: np.zeros((length, 2))
    for n in ("kick", "snare", "breaks", "tops", "bass", "keys", "pad", "lead", "wash", "room", "echo")
}
events = []


def pitch(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def time(d):
    return np.arange(round(d * sr)) / sr


def filt(x, cut, kind="lowpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, kind, fs=sr, output="sos"), x, axis=0)


def dust(t, lo, hi):
    x = filt(rand.normal(size=len(t)), [lo, hi], "bandpass")
    return x / np.std(x)


def env(t, a, gate, r):
    return np.minimum(1, t / a) * np.minimum(1, np.maximum(0, (gate + r - t) / r))


def put(bus, pos, x, v, pan=0, ms=0, label="", note="", dur=""):
    i = round((zero + pos * step + ms * 0.001) * sr)
    if x.ndim == 1:
        x = x[:, None]
    stop = min(i + len(x), length)
    tracks[bus][max(0, i) : stop] += v * x[max(0, -i) : stop - i] * np.sqrt([1 - pan, 1 + pan])
    events.append((round(i / sr, 6), 1 + pos // 16, pos % 16, bus, label, note, dur, round(v, 4), pan))


def kick(p, v=1):
    t = time(0.305)
    phi = tau * (45 * t + 3.6 * (1 - np.exp(-t / 0.018)) + 0.36 * (1 - np.exp(-t / 0.0015)))
    x = np.sin(phi) * np.exp(-t / 0.091) + 0.21 * np.sin(phi * 2) * np.exp(-t / 0.044)
    x += 0.14 * dust(t, 1800, 6900) * np.exp(-t / 0.004)
    x = np.tanh(1.85 * x) * env(t, 0.0004, 0.239, 0.061)
    put("kick", p, x, 0.82 * v, label="punch")


def snare(p, v=1, ghost=False, pan=0):
    t = time(0.295 if not ghost else 0.15)
    f = (194 if not ghost else 218) + rand.uniform(-5, 5)
    a = tau * (f * t + 1.7 * (1 - np.exp(-t / 0.009)))
    rim = np.sin(a) * np.exp(-t / 0.044) + 0.35 * np.sin(1.57 * a) * np.exp(-t / 0.027)
    snap = 0.55 * dust(t, 1350, 11100) * np.exp(-t / 0.047)
    wire = 0.41 * dust(t, 570, 4200) * np.exp(-t / 0.067)
    crack = 0.55 * dust(t, 3300, 12200) * np.exp(-t / 0.004)
    x = np.tanh(1.35 * (0.99 * rim + snap + wire + crack)) * env(t, 0.0003, 0.11 if ghost else 0.227, 0.04)
    if ghost:
        x = filt(x, 5300)
    put(
        "breaks" if ghost else "snare",
        p,
        x,
        0.67 * v,
        pan,
        rand.uniform(0, 3) if ghost else 0.7,
        "ghost" if ghost else "backbeat",
    )
    if not ghost:
        for i in range(3):
            clap = (dust(t, 860, 5600) * np.exp(-t / (0.024 + 0.017 * i))) * env(t, 0.0006, 0.17, 0.08)
            put("snare", p, clap, 0.083 * v, (-0.4, 0.43, -0.12)[i], (5, 11, 18)[i], "clap")


def hat(p, v, op=False):
    t = time(0.225 if op else 0.092)
    x = 0.74 * dust(t, 7800, 15700) + 0.21 * dust(t, 4700, 9000)
    a = tau * t * rand.uniform(0.97, 1.025)
    for k in [4973, 8260, 9367, 10250, 11151, 13600]:
        x += 0.15 * np.sin(a * k)
    x *= env(t, 0.00045, 0.133 if op else 0.048, 0.043) * np.exp(-t / (0.061 if op else 0.017))
    put(
        "tops",
        p,
        x,
        v * 0.135,
        0.32 if op else -0.24,
        rand.uniform(-1, 1) + (2.8 if p % 2 else 0),
        "open" if op else "tick",
    )


def china(p, v):
    t = time(0.94)
    x = np.column_stack([dust(t, 5600, 14900) + 0.42 * dust(t, 2700, 4500) for _ in range(2)])
    x *= (np.exp(-t / 0.238) * env(t, 0.002, 0.68, 0.23))[:, None]
    put("wash", p, x, v * 0.086, label="splash")


def swell(p, n, v):
    t = time(n * step)
    x = np.column_stack([dust(t, 2300, 9200) * 0.68 + dust(t, 900, 3500) * 0.46 for _ in range(2)])
    x *= (env(t, 0.1, n * step - 0.065, 0.058) * (t / (n * step)) ** 2)[:, None]
    put("wash", p, x, v * 0.075, label="lift", dur=n)


def low(p, n, d, v=1, bend=0):
    t = time(d * step + 0.055)
    f = pitch(n)
    phi = (
        tau * (t * f + 0.076 * (1 - np.exp(-t / 0.02)))
        + tau * (pitch(n + bend) - f) * np.maximum(0, t - d * step + 0.08) ** 2 / 0.16
    )
    sub = 0.76 * np.sin(phi) + 0.24 * np.sin(phi * 2 + 0.15) + 0.1 * np.sin(phi * 3)
    movement = 0.58 + 0.4 * np.sin(tau * (0.52 * t + 0.33 * p / 16))
    reed = (
        (np.sin(2.01 * phi) + np.sin(1.986 * phi)) * 0.23
        + 0.33 * np.sin(3 * phi + 0.85 * np.sin(phi))
        + 0.09 * np.sin(phi * 6)
    )
    x = np.tanh(1.36 * sub + 0.57 * movement * reed)
    x *= env(t, 0.009, d * step - 0.034, 0.077) * (1 - 0.21 * t / (d * step))
    put("bass", p, x, v * 0.473, label="glide" if bend else "sub", note=n, dur=d)


def keys(p, ns, d, v):
    t = time(d * step + 0.275)
    for i, n in enumerate(ns):
        a = tau * t * pitch(n)
        x = np.sin(a + 1.27 * np.exp(-t / 0.101) * np.sin(2.003 * a) + 0.13 * np.sin(1.003 * a))
        x += 0.31 * np.sin(2.004 * a) + 0.119 * np.sin(3.002 * a + 0.7)
        x *= np.exp(-t / 0.582) * env(t, 0.004, d * step, 0.241)
        put("keys", p, x, v * 0.115, -0.49 + 0.98 * i / (len(ns) - 1), i * 0.9, "tines", n, d)


def pad(p, ns, d, v):
    t = time(d * step + 0.29)
    x = np.zeros((len(t), 2))
    for i, n in enumerate(ns):
        a = tau * t * pitch(n)
        for j, r in enumerate([0.9974, 1.0034]):
            phi = a * r + 0.02 * np.sin(tau * t * rand.uniform(1.7, 3.0))
            for h, g in enumerate([1.0, 0.43, 0.23, 0.128, 0.073, 0.04], 1):
                x[:, j] += g * np.sin(h * phi + rand.uniform(-1.38, 1.38))
    x *= (env(t, 0.129, d * step - 0.059, 0.287) * (0.83 + 0.16 * np.cos(t * 4.0)))[:, None]
    put("pad", p, x, 0.068 * v, label="air", note="/".join(map(str, ns)), dur=d)


def lead(p, n, d, v=1, wide=False):
    t = time(d * step + 0.12)
    phi = tau * pitch(n) * (t - 0.00023 * (1 - np.exp(-t / 0.011))) + 0.031 * np.sin(tau * 5.1 * t)
    # Fast glass transient over a soft triangular core and a pair of chorus voices
    bite = np.exp(-t / 0.096)
    amp = 0.54 + 0.46 * bite if wide else 0.33 + 0.67 * np.exp(-t / 0.145)
    amp *= env(t, 0.0028, d * step - 0.026, 0.104)
    y = (
        np.sin(phi + 0.56 * bite * np.sin(phi * 2.001))
        + 0.225 * np.sin(phi * 2 + 0.37)
        + 0.098 * np.sin(3 * phi)
    )
    y += 0.11 * np.sin(4.012 * phi) * bite + 0.11 * np.sin(5.002 * phi) * bite
    x = []
    for det in [0.9953, 1.0049]:
        side = 0.31 * np.sin(phi * det + 0.2) + 0.12 * np.sin(phi * det * 2)
        if wide:
            side += 0.42 * np.sin(phi * 0.5 * det) + 0.16 * np.sin(phi * 1.5 * det)
        x.append(amp * (y + side))
    put("lead", p, np.column_stack(x), v * 0.224, label="chorus" if wide else "glass", note=n, dur=d)


# Voicings leave room between the bass and the major ninths.
F = (30, [52, 56, 57, 61, 68])
D = (26, [54, 57, 61, 64, 69])
A = (33, [52, 56, 59, 61, 64])
E = (28, [52, 56, 59, 61, 66])
B = (35, [54, 57, 61, 62, 66])
C = (25, [53, 59, 62, 68])
chords = [F, D, A, E, F, D, B, C, D, E, F, D, A, E, B, C, F]
call = [(0, 73, 2.7), (3, 76, 2), (6, 78, 2.55), (9, 76, 3.25), (14, 73, 1.58)]
reply = [(0, 69, 4), (5, 66, 1.45), (7, 69, 0.93), (8, 73, 4.1), (14, 71, 1.25)]
rise = [(0, 71, 3.55), (6, 68, 2.47), (9, 71, 2.5), (14, 69, 0.96), (15, 71, 1)]
high = [(0, 69, 4), (5, 66, 1.45), (7, 69, 0.93), (8, 73, 2.51), (11, 76, 2.35), (14, 78, 1.57)]
turn = [(0, 74, 2.43), (3, 73, 1.91), (6, 71, 1.57), (8, 66, 1.51), (11, 69, 1.42), (14, 71, 1.52)]
drop = [
    (0, 68, 2.59),
    (3, 65, 2.09),
    (6, 61, 1.5),
    (8, 65, 1.67),
    (10, 68, 1.67),
    (12, 71, 1),
    (13, 73, 1),
    (14, 74, 1),
    (15, 76, 1),
]
lift = [(0, 71, 3.55), (6, 68, 2.47), (9, 71, 1.73), (11, 73, 1.83), (14, 76, 2)]
end = [
    (0, 68, 2.59),
    (3, 65, 2.09),
    (6, 61, 1.5),
    (8, 65, 1.67),
    (10, 68, 1.67),
    (12, 71, 0.99),
    (13, 68, 0.95),
]
tune = [
    call,
    reply,
    call,
    rise,
    call,
    high,
    turn,
    drop,
    [(0, 78, 11.85)],
    [(0, 76, 7.88), (10, 68, 1.75), (12, 71, 1.41), (14, 73, 1), (15, 76, 1)],
    call,
    high,
    call,
    lift,
    turn,
    end,
    [(0, 66, 8.7), (0, 73, 8.7)],
]
swell(-4, 4, 0.69)
for m, (root, voicing) in enumerate(chords):
    p = m * 16
    rest = m in (8, 9)
    last = m == 16
    dur = 9 if last else 12 if m == 8 else 8 if m == 9 else 13 if m == 15 else 16
    pad(p, voicing, dur, 0.97 if rest else 0.82)
    keys(p, voicing, dur if rest or last else 5, 1.13 if rest else 0.94)
    if rest or last:
        low(p, root, dur, 0.83 if rest else 0.96)
    else:
        keys(p + (8 if m % 2 else 9), voicing[1:], 3, 0.72)
        low(p, root, 5.6)
        if m in (1, 5, 11):
            low(p + 7, root + 12, 1.74, 0.68)
            low(p + 10, root, 5.63, 0.97)
        elif m in (3, 13):
            low(p + 6, root + 7, 2.5, 0.76)
            low(p + 9, root, 3.67)
            low(p + 14, root + 4, 1.72, 0.77, 1)
        elif m in (7, 15):
            low(p + 6, root + 12, 1.78, 0.77)
            low(p + 8, root + 7, 1.9, 0.9)
            low(p + 10, root, 3.51 if m == 15 else 5.68)
        else:
            low(p + 7, root + 7, 2.8, 0.78)
            low(p + 10, root, 3.78)
            low(p + 14, root + 12, 1.66, 0.67, -5)
    for k, n, d in tune[m]:
        lead(p + k, n, d, 0.87 if last else 1.00 if d >= 2.0 else 0.84, rest or m >= 10)
    if m in (0, 4, 10, 14, 16):
        china(p, 1.07 if m == 10 else 0.7)
    if m == 8:
        continue
    if m == 9:
        swell(p + 9, 7, 0.99)
        for k, v in [(10, 0.26), (12, 0.42), (14, 0.58), (15, 0.72)]:
            snare(p + k, v, True)
        continue
    kick(p)
    if last:
        continue
    for k in (4, 12):
        snare(p + k, 0.97 if k == 4 else 1)
    kick(p + (9 if m in (3, 13) else 10), 0.92)
    if m in (5, 7, 11, 15):
        kick(p + 6, 0.67)
    if m in (1, 3, 5, 11, 13):
        kick(p + 14, 0.57)
    ghosts = [(7, 0.32), (9, 0.17), (13, 0.13), (15, 0.23)]
    if m in (3, 5, 11, 13):
        ghosts = [(3, 0.17), (7, 0.34), (11, 0.33), (13, 0.21)]
    if m in (6, 14):
        ghosts = [(3, 0.32), (5, 0.18), (7, 0.27), (11, 0.42), (15, 0.26)]
    if m in (7, 15):
        ghosts = [(3, 0.24), (7, 0.3), (8, 0.48), (11, 0.25), (13, 0.4)]
    if m == 7:
        ghosts.extend([(14, 0.53), (15, 0.72)])
    for k, v in ghosts:
        snare(p + k, v, True, 0.22 if k % 4 == 3 else -0.22)
    pattern = [0.60, 0.17, 0.93, 0.31, 0.52, 0.24, 0.78, 0.29, 0.86, 0.14, 0.74, 0.35, 0.58, 0.23, 1, 0.24]
    for k, v in enumerate(pattern):
        if (m == 15 and k >= 14) or (m < 4 and k % 2 == 1):
            continue
        hat(
            p + k,
            v * rand.uniform(0.89, 1.065),
            k == 2 or (k == 14 and m not in (7, 15)) or (k == 8 and m >= 10),
        )
    if m in (3, 7, 13):
        swell(p + 10, 6, 0.56)
# Mono-compatible ducking and delay, generated diffuse stereo chamber impulse.
duck = np.ones(length)
for sec, _, _, bus, *_ in events:
    if bus != "kick":
        continue
    i = int(sec * sr)
    t = time(0.232)
    c = 1 - 0.63 * np.minimum(1, t / 0.0015) * np.exp(-np.maximum(0, t - 0.036) / 0.058)
    duck[i : i + len(t)] = np.minimum(duck[i : i + len(t)], c)
for bus, v in [("bass", 1.0), ("keys", 0.52), ("pad", 0.68), ("lead", 0.17)]:
    tracks[bus] *= (1 - (1 - duck) * v)[:, None]
for bus, x in tracks.items():
    tracks[bus] = filt(x, 24 if bus in ("kick", "bass") else 117, "highpass")
delay = filt(filt(tracks["lead"] + 0.49 * tracks["keys"], 460, "highpass"), 4980)
for j in range(1, 5):
    i = round(step * 3 * sr * j)
    tracks["echo"][i:] += delay[:-i, ::-1] * 0.199 * 0.46 ** (j - 1) * ([1, 0.31] if j % 2 else [0.28, 1.0])
dry = sum(
    tracks[bus] * send
    for bus, send in [
        ("lead", 0.29),
        ("snare", 0.17),
        ("keys", 0.23),
        ("pad", 0.29),
        ("tops", 0.07),
        ("echo", 0.21),
    ]
)
t = time(1.4)
for j in range(2):
    h = dust(t, 420, 6400) * np.exp(-t / 0.234) * env(t, 0.025, 0.93, 0.42)
    h /= np.sqrt(np.sum(h * h))
    for ms, amp in [(21, 0.39), (34, 0.31), (47, 0.23), (75, 0.19)]:
        h[round((ms + rand.uniform(-4, 4)) * sr / 1000)] += amp
    tracks["room"][:, j] = signal.fftconvolve(dry[:, j], h)[:length]
mix = sum(tracks.values())
gain = 0.882 / np.max(np.abs(mix))
fade = np.minimum(1, np.arange(length)[::-1] / (0.39 * sr))[:, None]


def save(path, x):
    x = x * gain * fade
    print(path, "peak/rms", round(20 * np.log10(abs(x).max()), 2), round(10 * np.log10(np.mean(x * x)), 2))
    assert abs(x).max() < 1
    wavfile.write(path, sr, np.rint(32767 * x).astype("int16"))


save("master.wav", mix)
# The released master uses unity gain, with no second loudness pass.
subprocess.run(
    [
        "ffmpeg",
        "-nostdin",
        "-loglevel",
        "error",
        "-y",
        "-i",
        "master.wav",
        "-c:a",
        "libvorbis",
        "-q:a",
        "7",
        "-metadata",
        "artist=Astra",
        "-metadata",
        "title=Slipstream",
        "-metadata",
        "genre=Liquid drum & bass",
        "-metadata",
        "album=Astra Originals",
        "-metadata",
        "track=5",
        "music.ogg",
    ],
    check=True,
)
