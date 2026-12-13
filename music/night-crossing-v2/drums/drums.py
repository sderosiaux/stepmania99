"""Night Crossing V2. Brush the first drop with metal, open the second
into a wider room, and answer the last one on low toms. Mallet rolls carry
the sound across breaks without moving the attacks in the shared score.
"""

from collections import Counter
from functools import lru_cache

import numpy as np
from drumkit import (
    SR,
    B,
    U,
    Z,
    add,
    center,
    db,
    decay,
    eq,
    fade,
    gain,
    pan,
    percussion,
    pulse,
    rms,
    rng,
    run,
    sat,
    shift,
    soften_peaks,
    take,
    tau,
    tilt,
    window,
)
from scipy import signal


@lru_cache(None)
def plate(t60):
    # Diffuse late field following a few non-mirrored early reflections.
    t = window(round(t60 * SR))
    ir = rng.normal(size=(len(t), 2))
    ir *= np.clip((t - 0.022) / 0.032, 0, 1) * np.exp(-6.9078 * t / t60)
    for j, d in enumerate((0.014, 0.018, 0.022, 0.025, 0.028, 0.031, 0.039, 0.042)):
        ir[round(d * SR), j % 2] += 5.8 * (1 - 0.08 * j) * (-1 if j % 3 else 1)
    return tilt(ir, [325, 7500], "bandpass")


def room(x, t60, amount):
    # Normalize the return by energy, preserving the dynamic shape.
    y = signal.fftconvolve(x, plate(t60), axes=0)
    y *= amount * np.sqrt(np.sum(x * x) / np.sum(y * y))
    y[: len(x)] += x
    return fade(y)


@lru_cache(None)
def backbeat(i, space):
    # Pull the hands further apart on the final two returns. A short
    # snare bloom keeps the offbeat moving when the kick drops away.
    x = np.zeros((int(0.41 * SR), 2))
    for j, (kind, g, pitch, p, d, v) in enumerate(
        (
            ("hand", 1, 0.32, -0.51, 0, 0.106),
            ("wide", 0, 2.05, 0.65, 0.0081, 0.105),
            ("wide", 0, 1.31, -0.19, 0.0169, 0.127),
        )
    ):
        y = take(39, g, 100 + (i * 5 + 7 * j) % 25, pitch + (0.6, -0.21, 0.34)[space], kind)
        y = eq(eq(tilt(y, 580), 1860, 1.15, -2.9), 5400, 0.78, 1.65)
        add(
            x,
            gain(pan(center(decay(y, 0.026, 0.074), 0.74), p * (0.84, 1.12, 1)[space]), v),
            d * (0.86, 1.07, 1.16)[space],
        )
    # Short, compressed centre in front of three wide claps.
    y = tilt(center(take(40, 1, 109 + 3 * (i % 6), (1.57, 1.02, 0.89)[space]), 0.32), 156)
    y = eq(eq(y, 205, 1.8, -2.5), 3470, 0.93, 4.8)
    add(x, gain(decay(y, 0.018, (0.047, 0.081, 0.065)[space]), 0.185))
    t = window(len(x))
    grain = tilt(center(rng.normal(size=x.shape), 0.62), [880, 9200], "bandpass")
    env = 0
    for d in (0, 0.008, 0.016, 0.024):
        env = env + (t >= d) * np.exp((d - t) / (0.004 if d < 0.024 else 0.046))
    add(x, gain(grain * env, 0.05))
    y = 0.61 * x + 0.54 * sat(3.15 * x, 0.41)
    return room(gain(fade(sat(y, 0.82)), 0.208), (0.745, 1.183, 0.931)[space], (0.28, 0.40, 0.361)[space])


@lru_cache(None)
def snare_roll(i, drag, velocity):
    # Alternate the two sticks and add short double strokes on the accents.
    x = take((14, 86, 38, 10, 14, 86)[i % 6], 1, velocity + (i * 5) % 13, 0.38)
    x = eq(eq(tilt(center(x, 0.42), 137), 192, 1.4, -2.2), 3970, 0.75, 4.2)
    x = gain(decay(x, 0.026, 0.086), 0.269)
    wire = tilt(take(40, 1, velocity + 5 + (i * 5) % 9, 0.72), 680)
    add(x, gain(decay(wire, 0.014, 0.052), 0.138), 0.0013)
    hand = tilt(take(39, 1, 108 + (i % 3) * 5, 1.12, "hand"), 1460)
    add(x, gain(decay(hand, 0.012, 0.024), 0.041), 0.004)
    if drag:
        y = tilt(center(take([38, 14, 86, 10][(i + 1) % 4], 1, 62 + (i * 5) % 17, 1.84), 0.42), 230)
        add(x, pan(gain(decay(y, 0.007, 0.025), 0.125), -0.43), 0.026)
        add(x, pan(gain(decay(wire, 0.011, 0.022), 0.077), 0.37), 0.046)
    return room(gain(fade(sat(x * 1.28, 1.05)), 0.254 if not drag else 0.266), 0.69, 0.33)


@lru_cache(None)
def offbeat(i):
    y = take((46, 94, 22, 18)[i % 4], (12, 13, 12, 13)[i % 4], 76 + ((i * 7) % 39), 0.17, length=0.51)
    y = eq(eq(tilt(y, 1880), 5050, 1.84, -2.25), 10750, 0.81, 2.35)
    y = gain(decay(center(y, 0.89), 0.048, 0.16), 0.070)
    # Alternate the opening angle of two pairs and let the brass ring.
    bite = tilt(take((42, 18)[i % 2], 8, 81 + i % 6 * 7, 0.5), 3800)
    add(y, gain(decay(center(bite, 0.66), 0.006, 0.020), 0.042, 0.026))
    return fade(gain(sat(y, 0.297), 0.072))


@lru_cache(None)
def top(i):
    v = 45 + (i * 13) % 66
    y = take((42, 18, 90, 44)[i % 4], 8 + (i % 3 == 1), v, 1.45, length=0.145)
    y = eq(tilt(center(y, 0.77), 2650), 12000, 0.87, -1.1)
    y = gain(decay(y, 0.006, 0.032), 0.0202)
    return fade(gain(sat(y, 0.19), 0.021))


@lru_cache(None)
def tom(i, large, damp, dynamic):
    # Centre notes D3, A2, D2. Two distant players flank a closer stroke,
    # reinforced by a decaying resonant membrane on orchestral accents.
    j = i % 3
    pitch = (4.57, 4.79, 2.57)[j] - 0.32 * dynamic
    skins = ((24, 96, 48), (23, 95, 47), (19, 91, 43))[j]

    def skin(v, q):
        return take(skins[i // 3], 4 - j, v, pitch + q, length=1.04)

    y = eq(tilt(skin(36 + dynamic * 22 + i * 2, 0.0), 48), 2760, 0.8, 3.2)
    y = pan(center(y, 0.48), (-0.34, 0.29, 0.012)[j])
    if large:
        x = gain(y, 0.195)
        for d, p, v, q in ((0.013, -0.59, 89, -0.85), (0.021, 0.60, 107, 0.36)):
            far = tilt(skin(v, q), [119, 3600], "bandpass")
            add(x, pan(gain(center(far, 0.36), 0.092), p), d)
        t = window(len(x))
        phase = tau * ((146.832, 110, 73.416)[j] * t + 0.85 * (1 - np.exp(-t / 0.047)))
        deep = (np.sin(phase) + 0.33 * np.sin(1.514 * phase) + 0.14 * np.sin(2.052 * phase)) * np.exp(
            -t / 0.205
        )
        add(x, gain(fade(deep, 0.004), 0.124))
        x = decay(x, 0.075, 0.39)
        if damp:
            x = decay(tilt(x, 2440, "lowpass"), 0.054, 0.185)
        x = gain(sat(x, 0.83), 0.225)
        return room(x, 1.64 if damp else 1.22, 0.5 if damp else 0.41)
    y = tilt(y, 85)
    return room(gain(sat(gain(decay(y, 0.032, 0.057 if damp else 0.091), 0.21), 0.66), 0.181), 0.63, 0.25)


@lru_cache(None)
def other(role, i):
    if role == "crash":
        y = take((49, 57)[i % 2], 5 + i % 2, 90 + 3 * i, -1.1, length=1.48)
        y = eq(tilt(y, 750), 4350, 0.9, -2.4)
        return gain(decay(y, 0.19, 0.87), 0.049)
    if role == "ride":
        y = take(53 if i == 0 else [51, 99, 107][i % 3], 7, 68 + 4 * i, 1.75, length=0.66)
        y = eq(tilt(y, 1130), 2870, 1, -1.8)
        return pan(gain(decay(y, 0.035, 0.249), 0.031), -0.25)
    return percussion(role, i)


# One breathing tempo around a locked dance kick. Drift is per player and
# phrase, so a weak stroke follows the same motion as its accent.
touch_rng = np.random.default_rng(471)


def gesture(tick, role, i, roll):
    b, k = divmod(tick, 16)
    if role == "kick":
        return 0.0, 1.0
    if role == "reverse":
        return 0.0, 0.81
    if role in ("ride", "hat", "open", "shaker", "tamb"):
        hand = 0.65 if role in ("hat", "shaker") else -0.48
        slip = 0.0032 * np.sin(b * 0.79 + hand) + 0.0014 * np.sin(tick * 0.176 + hand)
        velocity = 1 + 0.068 * np.sin(b * 0.799 + hand) + touch_rng.normal(0, 0.051)
        if k % 2:
            slip += 0.0033 + 0.0015 * np.cos(b * 1.7)
        if role == "ride":
            slip -= 0.0021
        if role == "tamb":
            slip += 0.0029
        return slip + touch_rng.normal(0, 0.00119), velocity
    if role == "snare" and not roll:
        return 0.00085 + 0.0015 * np.cos(1.8 * b + 0.36 * k) + touch_rng.normal(
            0, 0.00055
        ), 1 + touch_rng.normal(0, 0.019)
    if role in ("tom", "snare", "ghost"):
        feel = 0.0004 if k % 4 == 0 else 0.00117
        slip = feel * ((-0.59 if i % 2 else 0.77) + touch_rng.normal(0, 0.66))
        return slip, 1 + touch_rng.normal(0, 0.024)
    return touch_rng.normal(0, 0.0016), 1 + touch_rng.normal(0, 0.037)


def render(score, kick, kit):
    count = Counter()
    for tick, role, v, p in score:
        b, k = divmod(tick, 16)
        i = count[role]
        count[role] += 1
        d = 0.0
        if role == "kick":
            y = pulse(round(p.get("cut", 0), 3))
        elif role == "snare":
            if p.get("roll"):
                # Crescendo through actual velocity layers. Less upward
                # transposition keeps the drum's shell and stick recognizable.
                touch = int(np.clip(round(v * 6), 1, 6))
                drag = (k in (0, 8) and b in (77, 78, 172, 173, 174, 213, 214)) or (b == 212 and k in (7, 12))
                stroke = snare_roll(i % 12, drag, 28 + 14 * touch)
                rise = 0.61 if b < 152 else 0.49 if b < 212 else 0.57
                y = pan(shift(stroke, rise * p.get("pitch", 0.0)), 0.126 * (-1) ** i)
                if 76 <= b <= 78 or 172 <= b <= 174 or 212 <= b <= 214:
                    y = tilt(y, 3700 + 9000 * min(v, 1), "lowpass")
                d = 0.0005 + (0.0008 if k % 2 else 0)
            else:
                space = 0 if b < 152 else 1 if b < 212 else 2
                y = backbeat(i % 9, space) / 0.834
                if p.get("dark"):
                    y = tilt(y, 13000 - 11600 * p["dark"], "lowpass")
                d = 0.0011
        elif role == "open":
            y = pan(decay(offbeat(i % 19), 0.166 * p["length"], 0.046), p["pan"]) / 0.147
            d = 0.0005 + rng.uniform(0, 0.0011)
        elif role == "hat":
            y = pan(top(i % 15), p["pan"]) / 0.068
            d = (0.0036 if k % 2 else 0) + rng.uniform(0, 0.0017)
        elif role == "reverse":
            n = p["span"] * U
            y = tilt(other("crash", i % 8)[:n][::-1], 1760)
            y = fade(y * np.linspace(0, 1, n)[:, None] ** 1.5, 0.004, 0.003)
            y = y * (0.073 / rms(y[-U:]))
        elif role == "tom":
            large = b in (63, 79, 175, 212, 215) or (b in (72, 73, 74, 75, 168, 169, 170, 171) and k < 12)
            damp = b in (63, 79, 175) or 72 <= b < 76 or 168 <= b < 172
            y = tom(p["size"] + 3 * (i % 3), large, damp, int(np.clip(round(v * 3.45), 0, 3)))
        elif role == "ride":
            y = other(role, 0 if p["bell"] else 1 + i % 10)
            d = 0.0014
        elif role == "crash":
            y = other(role, i % 8)
            if p.get("short"):
                y = decay(y, 0.064, 0.138)
            elif b in (112, 119, 247):
                y = tilt(y, 7250, "lowpass") * 0.81
            elif k == 0 and b in (80, 176, 216):
                # Three shades of crash over the identical downbeat gesture.
                left = take(97, 5, 92, -0.55, length=2.23)
                right = take(105, 6, 101, 1.37, length=2.35)
                pair = ((0.72, 0.25), (0.76, 0.95), (0.23, 0.89))[(80, 176, 216).index(b)]
                x = np.zeros((int(2.37 * SR), 2))
                add(x, y * 0.86)
                for hand, src in enumerate((left, right)):
                    if (b, hand) == (216, 1):
                        src = shift(src, -1.86)
                    z = gain(fade(tilt(src, [680, 12600], "bandpass"), 0.018, 0.283), 0.044, 0.194)
                    add(x, pair[hand] * pan(center(z, 0.52), (-0.64, 0.58)[hand]), (0.001, 0.011)[hand])
                y = fade(x, 0.00009, 0.17)

        else:
            y = other(role, i % 12)
            if role == "rim":
                y = pan(y, p["pan"])
            if "echo" in p:
                y = pan(tilt(y, 3640, "lowpass"), p["echo"])
            if role in ("shaker", "tamb"):
                d = -0.007 if k % 2 else -0.011
            else:
                d = 0.0039 if k % 2 else 0.0006
            d += rng.uniform(-0.001, 0.002)
        offset, g = gesture(tick, role, i, p.get("roll", False))
        d += offset
        v *= g
        dest = kick if role == "kick" else kit
        n = Z + tick * U + round(d * SR)
        if b in (16, 80, 176, 216) and k == 0:
            n = max(n, Z + tick * U)
        dest[n : n + len(y)] += v * y

    transitions(kit)
    soften_peaks(kit)
    assert not kick[: Z + 16 * B].any() and not kick[Z + 248 * B :].any()
    assert not kit[: Z + 13 * B].any() and not kit[Z + 251 * B :].any()
    for a, b in [(65, 67), (121, 141), (209, 211), (251, 256)]:
        assert db(rms(kit[Z + a * B : Z + b * B])) < -52
    for b in (16, 32, 64, 72, 80, 112, 120, 152, 160, 168, 176, 208, 212, 216, 232, 248):
        ticks = np.split(kit[Z + b * B - 8 * U : Z + b * B + 4 * U], 12)
        print("bridge", b, *[round(db(rms(t))) for t in ticks])
        assert min(rms(t) for t in ticks) > 0.00001
    for b in (80, 176, 216):
        pos = Z + b * B
        assert not kick[pos - 4 * U : pos].any()
        assert abs(kick[pos : pos + 12]).max() > 0.02
        assert db(rms(kit[pos - 4 * U : pos])) > -38


# Sustained gestures only. The charted accents stay in the shared score.
# Two felt mallets alternate at independently drifting speed. Excite
# actual velocity layers at each pass and let the previous one ring.
mallet_rng = np.random.default_rng(1821)


@lru_cache(None)
def skin_tuning(note, group, velocity):
    # The pitch of the struck skin rises with force. Measure each layer
    # instead of pulling the roll almost a semitone sharp as it grows.
    x = take(note, group, velocity, length=1.04).mean(axis=1)[:16000]
    mag = abs(np.fft.rfft(x * np.hanning(len(x)), SR * 4))
    base = (np.argmax(mag[200:390]) + 200) / 4
    return base


@lru_cache(80)
def mallet(material, hand, colour, layer, pitch):
    v = 19 + layer * 14 + hand * 5
    if material == "bronze":
        n = (97, 105)[hand]
        x = take(n, 5 + hand, v, -1.88 + 0.31 * colour, length=1.53)
        x = tilt(x, [745, 3800 + layer * 1360], "bandpass")
        # A soft mallet picks up the body, not the brittle stick transient.
        x = fade(x, 0.073, 0.38)
        y = decay(x, 0.14, 0.52)
    else:
        # Tune from the recorded skin, for each velocity and hand. Do not
        # quantize these rolls to the pitch grid of the shorter drum hits.
        rack, floor = (23, 95)[hand], (19, 91)[hand]

        def tone(note, group, cents):
            source = take(note, group, v, length=1.24)
            rate = pitch * 2 ** (cents / 1200) / skin_tuning(note, group, v)
            q = np.arange(0, len(source) - 1, rate)
            idx = np.arange(len(source))
            return np.stack([np.interp(q, idx, ch) for ch in source.T], axis=1)

        x = tilt(tone(rack, 3, 1.9 * colour), [66, 394 + 129 * layer], "bandpass")
        z = tilt(tone(floor, 2, -2.4 * colour), [60, 513 + 96 * layer], "bandpass")
        add(x, z * 0.54, 0.019)
        y = decay(fade(x, 0.035, 0.19), 0.093, 0.211)
    return pan(center(gain(y, 0.065, 0.29), 0.90 if material == "bronze" else 0.47), (-0.41, 0.32)[hand])


def bow(kit, material, start, apex, db_peak, side=0, open_end=0.07, pitch=0):
    # Crescendi are continuous below the rests. Their actual maximum
    # precedes the landing slightly so a struck crash can take over.
    n = round(B * (apex - start))
    offset = Z + round(start * B)
    t = 0.0
    i = 0
    dur = n / SR
    x = np.zeros((n + 2 * SR, 2))
    while t < dur - open_end:
        hand = i % 2
        r = t / dur
        weight = np.sin(np.clip(r * 0.5, 0, 0.5) * np.pi) ** 1.72
        v = weight * (0.84 + 0.15 * hand) * mallet_rng.uniform(0.84, 1.17)
        layer = int(np.clip(round(1.1 + v * 4 + mallet_rng.uniform(-1, 1)), 0, 5))
        y = mallet(material, hand, int(mallet_rng.integers(-2, 3)), layer, pitch)
        add(x, pan(y, side) * v, t)
        period = 0.095 - 0.033 * r if material == "bronze" else 0.123 - 0.041 * r
        t += period * (0.927 if hand else 1.073) * mallet_rng.uniform(0.935, 1.065)
        i += 1
    # Keep a slow dynamic arc in the roll and smooth out low-mode beating.
    knots = np.arange(0, len(x), U)
    level = np.array([rms(x[max(0, k - 2 * U) : k + 2 * U]) for k in knots])
    g = max(level) * 0.185
    contour = (g / (level + g)) ** 0.56
    x *= np.interp(np.arange(len(x)), knots, contour)[:, None]
    x = room(fade(x, 0.104, 0.21), 2.15, 0.51)
    scale = max(rms(x[k : k + U * 2]) for k in range(0, n + 3 * U, U))
    if material == "skin":
        # Leave the vocal or kick enough room for the new chord to speak.
        x = decay(x, dur - 0.016, 0.126)
    kit[offset : offset + len(x)] += x * (10 ** (db_peak / 20) / scale)


def transitions(kit):
    # Soft heads on suspended cymbals. The left/right arcs follow the response
    # to the sung line. Let the full piano solo and most of its answer ring alone.
    for start, apex, level, side in [
        (13.55, 16.1, -39, -0.25),
        (29.96, 32.09, -33, 0.27),
        (45.21, 48.26, -35, -0.17),
        (61.5, 63.47, -36, 0.21),
        (70.54, 71.93, -37, -0.26),
        (74.73, 76.09, -34, 0.23),
        (77.35, 78.93, -33, -0.11),
        (79.03, 80.06, -29.4, 0.32),
        (94.56, 96.07, -35, -0.21),
        (109.26, 111.87, -35, 0.22),
        (116.85, 118.99, -40, -0.32),
        (141.95, 143.94, -45, 0.27),
        (148.26, 152.11, -42, -0.24),
        (156.61, 160.03, -38, 0.22),
        (164.4, 168.07, -34, -0.17),
        (170.23, 172.13, -33, 0.23),
        (173.36, 174.97, -31, 0.15),
        (175.17, 176.09, -27, -0.24),
        (182.63, 184.04, -36, 0.34),
        (190.31, 191.98, -34, -0.22),
        (204.53, 207.85, -35, -0.17),
        (211.44, 212.25, -42, 0.27),
        (212.36, 215.11, -32, -0.22),
        (215.06, 216.06, -28, 0.21),
        (222.1, 224.14, -33, 0.34),
        (229.4, 232.17, -33, -0.19),
        (238.43, 240.12, -37, 0.25),
        (245.39, 247.26, -41, -0.34),
    ]:
        bow(kit, "bronze", start, apex, level, side)

    # Subdued mallet rolls. A2 is common to D minor, the suspended dominant
    # and its resolution. On the last ascent the pulse rises G to A.
    for start, apex, level, pitch in [
        (14.51, 15.98, -35, 110),
        (30.64, 31.97, -35, 110),
        (62.65, 63.62, -39, 110),
        (74.44, 75.93, -33, 98.0),
        (78.3, 78.97, -32, 110),
        (79.34, 79.91, -34, 110),
        (110.54, 111.99, -36, 110),
        (158.91, 160.00, -39, 98.0),
        (166.64, 167.95, -33, 110),
        (170.67, 171.90, -32, 98.0),
        (174.35, 175.18, -31, 110),
        (175.32, 175.96, -30, 110),
        (213.31, 214.11, -32, 98.0),
        (214.51, 215.97, -28, 110),
        (230.22, 231.99, -34, 110),
        (246.28, 247.13, -39, 110),
    ]:
        bow(kit, "skin", start, apex, level, -0.08, 0.129, pitch)

    # Carry only the already struck metal past a boundary. Transients are
    # not replayed in the vocal or the piano breaks.
    for bar, level, side in [
        (63.875, -40, -0.37),
        (79, -34, -0.19),
        (119, -38, 0.29),
        (175.375, -33, 0.32),
        (207.92, -38, -0.22),
        (215, -32, 0.16),
        (247, -41, -0.32),
    ]:
        src = take(105, 6, 96, -5.2, length=2.58)
        body = fade(tilt(src, [438, 7790], "bandpass"), 0.152, 0.485)
        body = room(gain(body, 10 ** (level / 20), 0.43), 2.17, 0.61)
        i = Z + round(bar * B)
        kit[i : i + len(body)] += pan(body, side)


if __name__ == "__main__":
    run(render)
