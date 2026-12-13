"""Night Crossing V2. A tenor beneath the lead, an answering alto and a high descant.

Sustained vowels from the Logic Alchemy Tom Oh and Amanda Aa instruments.
Each phrase is a single breath. The two takes in each upper part open slightly
apart in time and register. Hold common notes through the chord changes.
"""

from vocal import base, smooth, rms, db, gain, read
from analyze import pitch
from score import notes
from piece import plan, chord, sr, U, Z, N
import numpy as np
from scipy import signal, ndimage
from scipy.io import wavfile
from functools import lru_cache

P = {
    letter + str(o): 12 + 12 * o + i
    for i, letter in enumerate("C Cs D Eb E F Fs G Ab A Bb B".split())
    for o in range(2, 6)
}
phrases = []


def phrase(part, b, k, level, score):
    """The figure after the pitch counts sixteenths. Rhythm passes unchanged to the score."""
    t = 16 * b + k
    line = []
    for token in score.split():
        key, d = token.split("/")
        d = int(d)
        if key != "-":
            p = P[key]
            if line and line[-1][1] == p and line[-1][0] + line[-1][2] == t:
                line[-1][2] += d
            else:
                line.append([t, p, d])
        t += d
    phrases.append((part, line, level))


# Beyond the acoustic piano, an answer to its first downward third.
phrase("alto", 10, 15, -36, "G4/10 E4/6 D4/17")
phrase("tenor", 13, 9, -35, "F3/7 G3/16 A3/19 D3/10")
phrase("tenor", 29, 10, -34, "G3/6 A3/32 D3/13")
phrase("alto", 45, 8, -34, "D4/24 Cs4/16 D4/14")
# The solo starts alone. The tenor crosses the bar of attacks with it.
phrase("alto", 58, 10, -30, "A4/6 G4/17 D4/14 F4/14")
phrase("tenor", 61, 7, -28, "F3/9 A3/28")
phrase("tenor", 66, 13, -34, "C4/3 A3/15 G3/12")
phrase("tenor", 70, 8, -30, "A3/24 Bb3/12 F3/16")
phrase("alto", 71, 8, -29, "E4/8 F4/10 D4/21 C4/15")
# First drop. Low vowel holds the A7's root into D minor, then lifts.
phrase("tenor", 76, 5, -24, "D3/11 G3/16 A3/35")
phrase("tenor", 80, 7, -25, "A3/9 Bb3/11 A3/21 G3/16")
phrase("alto", 78, 9, -29, "E4/13 Cs4/10 D4/27")
phrase("alto", 86, 5, -28, "D4/11 E4/16 F4/18 D4/11")
phrase("tenor", 94, 8, -28, "G3/24 F3/17 A3/12")
phrase("alto", 99, 9, -27, "D4/17 F4/22 G4/13")
phrase("tenor", 109, 5, -29, "F3/11 A3/32 D3/16")
phrase("alto", 111, 1, -32, "E4/15 F4/13")
# No harmony under the piano solo. The voices peek through a few rests.
phrase("tenor", 129, 1, -37, "A3/15 F3/16")
phrase("tenor", 134, 7, -34, "A3/25 Bb3/10")
phrase("alto", 138, 3, -35, "C4/19 F4/10 E4/6")
phrase("tenor", 141, 10, -31, "G3/6 A3/32 Bb3/13")
phrase("alto", 143, 10, -31, "F4/22 C4/25")
# Second ascent. Sustained descant above the human reply. The arrival is
# the only time the three desks sing at once before the final phrase.
phrase("alto", 149, 9, -31, "A4/6 G4/21 E4/11 F4/19")
phrase("tenor", 155, 3, -29, "D3/13 F3/31 G3/16")
phrase("alto", 158, 7, -29, "D4/11 E4/14 F4/23")
phrase("high", 162, 9, -29, "G4/7 A4/16 G4/16 F4/11")
phrase("tenor", 165, 11, -26, "F3/5 G3/16 A3/16 Bb3/18")
phrase("alto", 167, 8, -26, "E4/8 D4/22 F4/10 G4/14")
phrase("high", 169, 8, -28, "F4/8 E4/25 G4/7 A4/9")
phrase("alto", 172, 5, -25, "F4/11 D4/16 E4/27")
phrase("tenor", 173, 10, -25, "G3/6 A3/32 Bb3/13")
phrase("high", 175, 1, -24, "A4/29 C5/18 G4/11")
phrase("alto", 176, 0, -25, "F4/31 E4/17 D4/13")
phrase("tenor", 179, 6, -27, "A3/11 F3/31 G3/18")
phrase("high", 182, 10, -25, "D5/6 C5/16 A4/17 F4/15")
phrase("alto", 186, 4, -24, "G4/12 F4/15 D4/20 F4/13")
phrase("tenor", 189, 7, -27, "F3/9 G3/16 A3/16 Bb3/12")
# Keep the lead's answers and the suspended voice at 208 free.
phrase("alto", 195, 14, -28, "D4/10 F4/23 G4/11")
phrase("tenor", 198, 11, -29, "G3/20 F3/18")
phrase("alto", 204, 11, -29, "D4/13 F4/8 G4/12 E4/17")
# Last wave. Close positions open out to a sixth after the first beat.
phrase("tenor", 211, 8, -26, "F3/8 G3/32 A3/17")
phrase("high", 212, 8, -25, "G4/15 E4/10 D4/12 E4/7")
phrase("alto", 214, 5, -25, "A3/27 Bb3/16 C4/17")
phrase("tenor", 215, 6, -24, "E3/10 F3/32 G3/13")
phrase("high", 215, 8, -24, "E4/8 F4/16 A4/16 G4/9 E4/7")
phrase("alto", 218, 7, -24, "C4/10 D4/24 F4/21")
phrase("high", 219, 7, -24, "A4/17 F4/9 C5/15")
phrase("tenor", 221, 3, -26, "F3/13 G3/32 F3/12")
phrase("high", 223, 8, -25, "G4/8 F4/16 A4/22 C5/9")
phrase("alto", 225, 2, -25, "D4/14 F4/16 E4/16")
phrase("tenor", 227, 5, -26, "G3/27 Bb3/11 F3/5 G3/12")
phrase("alto", 230, 9, -27, "E4/23 F4/16 D4/15")
# A distant return leaves the final cello alone.
phrase("tenor", 235, 4, -31, "G3/12 A3/12 F3/18")
phrase("alto", 242, 10, -34, "G4/6 F4/17 D4/29")
phrase("tenor", 246, 2, -34, "A3/30 D3/12")


def check():
    """Leave a breath between lines. Two sixteenths of suspension are intentional."""
    last = {}
    for desk, events, _ in phrases:
        assert events[0][0] >= last.get(desk, 0) + 3, (desk, events[0])
        last[desk] = events[-1][0] + events[-1][2]
        others = notes + [e for role, line, _ in phrases if role != desk for e in line]
        for t, p, d in events:
            for b in range(t // 16, (t + d - 1) // 16 + 1):
                overlap = min(t + d, (b + 1) * 16) - max(t, b * 16)
                root, keys = chord(b)
                assert overlap <= 2 or p % 12 in [z % 12 for z in keys + [root]], (desk, b, plan[b], p)
            for a, q, r in others:
                if abs(q - p) == 1:
                    assert min(a + r, t + d) - max(t, a) <= 1, (desk, t / 16, p, q)


male = {48: "Oh C2", 53: "Oh F2", 57: "Oh A2", 60: "Oh C3", 65: "Oh F3"}
female = {57: "A2", 60: "C3", 64: "E3", 67: "G3", 71: "B3", 74: "D4"}


@lru_cache(None)
def take(key, desk, variant):
    if desk == "tenor":
        name = male[key]
        directory = "Solo Tom Mixed" if key in (53, 60) else "Solo Tom Oh"
        rate, x = read(base.parents[1] / "Tom Sustain" / directory / f"Solo Tom {name}.wav")
    else:
        if key == 57 and variant == 1:
            variant = "RR1"
        rate, x = read(base / f"Amanda Aa {variant} {female[key]}.wav")
    assert rate == sr
    x = signal.sosfilt(
        signal.butter(2, [92 if desk == "tenor" else 163, 8700], btype="bandpass", output="sos", fs=sr), x
    )
    grid = np.arange(0.072, len(x) / sr - 0.07, 0.055)
    deviation = np.array([pitch(x[round(t * sr) - 1950 : round(t * sr) + 1950], sr) - key for t in grid])
    # Preserve the motion of the vowel and compensate only for the slow drift of each recording.
    valid = abs(deviation) < 0.72
    assert sum(valid) > 20
    drift = ndimage.gaussian_filter1d(deviation[valid], 2.1)
    return x, grid[valid], drift


def render(desk, events, idx):
    gen = np.random.default_rng(4216 + events[0][0] + 103 * idx)
    origin = events[0][0]
    anticip = gen.uniform(0.113, 0.21)
    lead = round(anticip * sr)
    duration = (events[-1][0] + events[-1][2] - origin) * U / sr
    release = gen.uniform(0.168, 0.266)
    T = np.arange(-lead, round((duration + release) * sr)) / sr
    timing = [(t - origin) * U / sr + gen.uniform(-0.024, 0.028) for t, p, d in events]
    controls = np.full_like(T, events[0][1], dtype=float)
    color = np.ones_like(T)
    for j, (t, p, d) in enumerate(events):
        start = timing[j]
        if j:
            delta = p - events[j - 1][1]
            controls += delta * smooth(T, start - 0.083 - 0.009 * abs(delta), start + 0.06)
            color *= 1 - gen.uniform(0.04, 0.134) * np.exp(-(((T - start + 0.035) / 0.104) ** 2))
        color += (
            gen.uniform(0.07, 0.22)
            * np.maximum(0, np.sin(np.pi * np.clip((T - start) / (d * U / sr), 0, 1))) ** 2
        )
    controls += gen.uniform(-0.047, 0.047) + 0.031 * np.sin(T * gen.uniform(3.87, 5.29) + gen.random() * 6)
    controls += (
        gen.uniform(0.047, 0.104)
        * np.sin(T * gen.uniform(28, 33) + gen.random() * 6 + 0.36 * np.sin(T * 3.34))
        * smooth(T, 0.31, 0.76)
    )
    controls -= 0.078 * smooth(T, 0.194, -anticip) + 0.16 * smooth(T, duration - 0.137, duration + release)
    color *= smooth(T, -anticip, gen.uniform(0.096, 0.182)) * smooth(T, T[-1], duration - 0.232)
    color *= (
        0.744
        + 0.251 * np.maximum(0, np.sin(np.pi * T / duration))
        + 0.077 * np.sin(2.86 * T + gen.random() * 6)
    )
    y = np.zeros_like(T)
    bounds = [0] + [lead + round(s * sr) for s in timing[1:]] + [len(T)]
    for j, (t, p, d) in enumerate(events):
        overlap = round(0.111 * sr)
        a = bounds[j] - (overlap if j else 0)
        b = bounds[j + 1] + (overlap if j + 1 < len(events) else 0)
        for key in sorted(male if desk == "tenor" else female, key=lambda k: abs(p - k)):
            var = 0 if desk == "tenor" else 1 + (idx + j + origin // 16) % 3
            wave, grid, drift = take(key, desk, var)
            points = np.cumsum(2.0 ** ((controls[a:b] - key) / 12))
            limit = (len(wave) - points[-1]) / sr - 0.154
            if limit > 0.132:
                break
        assert limit > 0.132 and abs(p - key) <= 3, (key, p, origin / 16, d)
        off = gen.uniform(0.132, limit) * sr
        slow = np.interp((points + off) / sr, grid, drift)
        points = off + np.cumsum(2.0 ** ((controls[a:b] - key - 0.86 * slow) / 12))
        assert points[-1] < len(wave)
        z = ndimage.map_coordinates(wave, [points], order=3)
        z /= rms(z)
        if j:
            window = 2 * overlap
            u = smooth(np.linspace(0.0, 1.0, window), 0, 1)
            left = y[a : a + window]
            right = z[:window]
            corr = np.clip(np.mean(left * right) / rms(left) / rms(right), -0.65, 1.0)
            z[:window] = ((1 - u) * left + u * right) / np.sqrt(1 - 2 * u * (1 - u) * (1 - corr))
        y[a:b] = z
    return Z + origin * U - lead, y * color


def assemble():
    master = np.zeros((N, 2), "f")
    for desk, line, g in phrases:
        takes = [render(desk, line, i) for i in range(1 if desk == "tenor" else 2)]
        a = min(i for i, x in takes)
        b = max(i + len(x) for i, x in takes)
        y = np.zeros((b - a, 2))
        pan = {"tenor": [0.17], "alto": [-0.82, 0.35], "high": [0.89, -0.42]}[desk]
        for (i, x), w in zip(takes, pan):
            y[i - a : i - a + len(x)] += x[:, None] * np.sqrt([1.0 - w, 1.0 + w])
        master[a:b] += y * (gain(g) / rms(y))
    assert np.isfinite(master).all() and abs(master).max() < 0.97
    wavfile.write("harmony.wav", sr, master)
    print("harmony peak dBFS", db(np.max(abs(master))))


if __name__ == "__main__":
    check()
    assemble()
