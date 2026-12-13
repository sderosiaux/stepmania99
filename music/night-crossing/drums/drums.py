"""Night Crossing. The original club mix with tight drums and gated breaks.

The drum score, Logic sampler and kick are shared with the second arrangement.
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
    tilt,
    window,
)


@lru_cache(None)
def backbeat(i):
    x = np.zeros((int(0.39 * SR), 2))
    for j, (kind, g, pitch, p, d, v) in enumerate(
        (
            ("wide", 0, 0.4, 0.53, 0, 0.093),
            ("hand", 1, 1.8, -0.54, 0.0076, 0.086),
            ("wide", 0, 2.6, 0.14, 0.0149, 0.097),
        )
    ):
        y = take(39, g, 99 + (i * 7 + 5 * j) % 25, pitch, kind)
        y = eq(eq(tilt(y, 690), 1360, 1.4, -2.8), 6100, 0.86, 4.1)
        add(x, gain(pan(center(decay(y, 0.022, 0.068), 0.82), p), v), d)
    y = tilt(center(take(40, 1, 113 + 5 * (i % 3), 1.58), 0.39), 158)
    y = eq(eq(y, 218, 1.8, -2.7), 3850, 0.93, 3.9)
    add(x, gain(decay(y, 0.016, 0.042), 0.154))
    # Band-limited handclap burst, retriggering behind the double.
    t = window(len(x))
    grain = tilt(center(rng.normal(size=x.shape), 0.65), [1160, 9400], "bandpass")
    env = 0
    for d in [0, 0.008, 0.016, 0.024]:
        env = env + (t >= d) * np.exp((d - t) / (0.004 if d < 0.024 else 0.039))
    add(x, gain(grain * env, 0.081))
    y = 0.63 * x + 0.48 * sat(3.2 * x, 0.45)
    return gain(fade(sat(y, 0.815)), 0.207)


@lru_cache(None)
def snare_roll(i):
    # Consistent strike envelope at alternate stick positions.
    x = take([38, 14, 86, 10][i % 4], 1, 96 + (i * 3) % 24, 1.06)
    x = tilt(center(x, 0.44), 145)
    x = eq(eq(x, 191, 1.4, -5.4), 4600, 0.75, 6.1)
    x = gain(decay(x, 0.009, 0.042), 0.233)
    wire = tilt(take(40, 1, 95 + (i * 5) % 30, 2.2), 770)
    add(x, gain(decay(wire, 0.016, 0.032), 0.177), 0.001)
    hand = tilt(take(39, 1, 110 + (i % 3) * 5, 1.74, "hand"), 1320)
    add(x, gain(decay(hand, 0.012, 0.021), 0.086), 0.003)
    return gain(fade(sat(x * 1.27, 1.05)), 0.278)


@lru_cache(None)
def offbeat(i):
    # Half-open top with a pitched closed hat underneath the attack.
    y = take((46, 94, 22, 18)[i % 4], (12, 13, 12, 13)[i % 4], 95 + ((i * 5) % 23), -0.24, length=0.34)
    y = eq(eq(tilt(y, 2710), 7250, 2, -2.6), 11900, 0.82, 1.2)
    y = gain(decay(center(y, 0.78), 0.026, 0.117), 0.067)
    bite = tilt(take(42, 8, 109 + i % 4 * 5, 1.2), 4450)
    add(y, gain(decay(center(bite, 0.54), 0.006, 0.018), 0.058, 0.024))
    return fade(gain(sat(y, 0.308), 0.073))


@lru_cache(None)
def top(i):
    v = 75 + (i * 13) % 43
    y = take((42, 18, 90, 44)[i % 4], 8 + (i % 3 == 1), v, 0.87, length=0.145)
    y = eq(tilt(center(y, 0.74), 3980), 11000, 0.87, -1.8)
    y = gain(decay(y, 0.006, 0.025), 0.0202)
    return fade(gain(sat(y, 0.19), 0.021))


@lru_cache(None)
def other(role, i):
    if role == "tom":
        j = i % 3
        y = take((48, 47, 43)[j], 4 - j, 95 + 3 * i, (3.24, 5.42, 6.11)[j])
        y = eq(tilt(y, 71), 3210, 0.84, 4.4)
        y = pan(center(y, 0.6), (-0.35, 0.09, 0.38)[j])
        return gain(sat(gain(decay(y, 0.031, 0.053), 0.197), 0.59), 0.18)
    if role == "crash":
        y = take((49, 57)[i % 2], 5 + i % 2, 90 + 3 * i, -1.1, length=1.48)
        y = eq(tilt(y, 1190), 4350, 0.9, -2.2)
        return gain(decay(y, 0.13, 0.44), 0.049)
    if role == "ride":
        y = take(53 if i == 0 else [51, 99, 107][i % 3], 7, 68 + 4 * i, 1.75, length=0.66)
        y = eq(tilt(y, 1830), 2870, 1, -1.8)
        return pan(gain(decay(y, 0.027, 0.136), 0.031), -0.25)
    return percussion(role, i)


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
                y = shift(snare_roll(i % 8), p.get("pitch", 0.0))
                d = 0.0005 + (0.0008 if k % 2 else 0)
            else:
                y = backbeat(i % 9) / 0.82
                if "dark" in p:
                    y = tilt(y, 12300 - 10500 * p["dark"], "lowpass")
                d = 0.0011
        elif role == "open":
            y = pan(decay(offbeat(i % 12), 0.153 * p["length"], 0.018), p["pan"]) / 0.151
            d = 0.0006 + rng.uniform(0, 0.0013)
        elif role == "hat":
            y = pan(top(i % 15), p["pan"]) / 0.069
            d = (0.0046 if k % 2 else 0) + rng.uniform(0, 0.0021)
        elif role == "reverse":
            n = p["span"] * U
            y = tilt(other("crash", i % 8)[:n][::-1], 2020)
            y = fade(y * np.linspace(0, 1, n)[:, None] ** 1.7, 0.004, 0.003)
            y = y * (0.073 / rms(y[-U:]))
        elif role == "tom":
            y = other(role, p["size"] + 3 * (i % 3))
        elif role == "ride":
            y = other(role, 0 if p["bell"] else 1 + i % 10)
            d = 0.0014
        elif role == "crash":
            y = other(role, i % 8)
            if p.get("short"):
                y = decay(y, 0.036, 0.052)
        else:
            y = other(role, i % 12)
            if role == "rim":
                y = pan(y, p["pan"])
            if "echo" in p:
                y = pan(tilt(y, 3900, "lowpass"), p["echo"])
            if role in ("shaker", "tamb"):
                d = -0.007 if k % 2 else -0.011
            else:
                d = 0.0039 if k % 2 else 0.0006
            d += rng.uniform(-0.001, 0.002)
        dest = kick if role == "kick" else kit
        n = Z + tick * U + round(d * SR)
        dest[n : n + len(y)] += v * y

    gates = [
        (0, 0, 16),
        (79, 2, 80),
        (119, 5, 160),
        (175, 8, 176),
        (208, 0, 212),
        (215, 2, 216),
        (248, 0, 256),
    ]
    for b, k, end in gates:
        a = Z + b * B + k * U
        for y in [kick, kit]:
            y[a - 1024 : a] *= np.linspace(1, 0, 1024)[:, None]
            y[a : Z + end * B] = 0
    kit *= 1.062
    soften_peaks(kit)
    for y in (kick, kit):
        for b, k, end in gates:
            assert not y[Z + b * B + k * U : Z + end * B].any()


if __name__ == "__main__":
    run(render)
