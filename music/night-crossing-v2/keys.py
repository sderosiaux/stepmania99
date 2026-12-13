"""The same four notes, first inside a low voicing, later as the heartbeat of the drop."""

from piece import A, H, U, airy, beacon, chord, coda, gated, refrain, solo, sr
import numpy as np
import json
from pathlib import Path


def score():
    step = U / sr
    rng = np.random.default_rng(573198)
    rows = {}
    lines = []

    def strike(b, k, m, d, v, g=1, late=0, front=False):
        t = b * 16 + k
        lag = late + rng.uniform(-0.004, 0.004) + (0.004 * np.sin(t * 0.39) if airy(b) else 0)
        if front:
            lines.append([t, m, d])
            lag += 0.002
        v = round(v + rng.uniform(-2.1, 2.1))
        key = (t, m)
        obj = (t, m, d * step, v, g, lag)
        if key in rows:
            old = rows[key]
            if old[3] * old[4] > v * g:
                obj = old
            obj = (*obj[:2], max(d * step, old[2]), *obj[3:])
        rows[key] = obj

    def play(b, line, v, g=1, oct=0):
        for i, (t, m, d) in enumerate(line):
            strength = v + (4 if t in (0, 10) and d > 3 else -4 if d < 2 else 0)
            strike(b, t, m + oct, d, strength, g, front=True)

    def bed(b, v=47, g=0.94, style=0):
        r, ch = chord(b)
        upper = [m for m in ch if m > r + 12]
        intervals = [r, upper[0], upper[1], upper[2]]
        times = [[0, 0, 0, 0], [0, 4, 8, 12], [0, 3, 6, 12], [0, 0, 7, 10]][style]
        for j, (k, m) in enumerate(zip(times, intervals)):
            strike(
                b,
                k,
                m,
                max(3.1, 13.8 - k),
                v + (3 if not j else -j),
                g * (0.89 if j else 1),
                -0.012 + j * 0.006,
            )

    for b in range(256):
        r, ch = chord(b)
        j = b % 8
        if b < 16:
            if b < 8:
                play(b, beacon[j], 54 + (j % 4) * 2, 1.21)
            else:
                if j in (0, 4):
                    play(b, beacon[0], 56, 1.01, 12)
                elif j in (1, 5):
                    play(b, [(4, 77, 4.7), (10, 74, 5.7)], 53, 1.08)
                elif j in (2, 6):
                    play(b, [(0, 72, 5.6), (7, 74, 2.6), (10, 79, 6.6)], 55, 1.06)
                elif j == 3:
                    play(b, [(4, 76, 4.6), (10, 72, 5)], 49)
                else:
                    play(b, [(4, 73, 6), (12, 69, 2.6)], 53)
            if b in (0, 2, 4, 6):
                strike(b, 0, r, 18, 41, 0.88, -0.013)
                strike(b, 0, ch[0], 11, 36, 0.74, 0.008)
            if b >= 8:
                bed(b, 41, 0.78, 3 if j % 2 == 0 else 0)
        elif b < 32 and not j % 2:
            bed(b, 48, 0.76)
        elif 48 <= b < 64:
            if b >= 56:
                play(b, A[j], 67, 0.92)
            elif j % 2 == 0:
                play(b, A[j][0:4], 61, 0.87)
        elif 64 <= b < 72:
            bed(b, 45, 0.88, 3 if b % 2 == 0 else 1)
            if j in (1, 3, 5, 7):
                play(b, [(7, ch[2] + 12, 2.65), (10, ch[1] + 12, 5.7)], 58, 1.01)
        elif gated(b):
            for k, d in [(0, 5), (7, 4)]:
                for n, m in enumerate([r + 12, ch[1], ch[-1] + (0 if not k else 12)]):
                    strike(b, k, m, d - 0.03, 72 + n * 6, 0.965, 0.003 * n)
            play(b, [(12, ch[3] + 12, 1.55), (14, ch[2] + 12, 1.68)], 77)
        elif b in (79, 175, 215):
            for k in [0, 3, 6] if b == 175 else [0]:
                strike(b, k, 45, 2, 78, 1.04)
                strike(b, k, {0: 81, 3: 79, 6: 76}[k], 2, 85, 1.20)
        elif 88 <= b < 96:
            play(b, A[j], 73, 0.91)
        elif 96 <= b < 104:
            play(b, H[j], 74, 1.15)
            bed(b, 51, 0.67)
        elif 104 <= b < 112:
            play(b, A[j] if j != 3 else [(0, 76, 5.7), (6, 74, 3.5), (10, 72, 5.4)], 72, 0.94)
        elif 112 <= b < 120:
            if j % 2 == 0:
                play(b, beacon[j], 58, 1.17, 12)
            elif j in (1, 3):
                play(b, beacon[j], 55, 1.17, 12)
            elif j == 5:
                play(b, [(2, 72, 3.65), (7, 69, 6.76)], 56, 1.08)
            else:
                play(b, [(0, 67, 7.96)], 55, 1.13)
            bed(b, 45, 0.87, 0)
        elif b < 128 and b >= 120:
            bed(b, 46, 0.94, [0, 2, 3, 1, 0, 3, 0, 1][j])
            play(b, solo[j], 57 + 3 * (j > 2), 1.28)
        elif 128 <= b < 144:
            bed(b, (43 if b < 136 else 50), 0.95, [2, 3, 1, 2, 1, 3, 0, 2][j])
            if b in (129, 131, 133, 135):
                play(b, [(8, ch[2] + 12, 2.5), (11, ch[3] + 12, 2.6), (14, ch[2] + 12, 1.7)], 61)
            if b in (136, 138, 140, 142):
                strike(b, 0, ch[1] + 12, 11, 56, 0.92)
            if b == 143:
                play(b, [(6, 69, 2.6), (9, 72, 2.5), (12, 74, 1.7), (14, 76, 1.7)], 68, 1.16)
        elif 144 <= b < 152:
            play(b, H[j], 67 + j, 1.10)
            bed(b, 52 + j, 0.94, 2 if j in (0, 2, 4) else 1)
        elif 152 <= b < 168:
            if b < 160:
                bed(b, 62, 0.85, 0)
            else:
                play(b, refrain(b), 72, 0.85)
        elif 176 <= b < 208 or 216 <= b < 232:
            if b >= 192:
                play(b, refrain(b), 74, 0.94)
            if 184 <= b < 192 or b >= 216:
                for t, m in [(2, ch[1]), (5, ch[2]), (9, ch[3]), (13, ch[1])]:
                    strike(b, t, m, 1.52, 62, 0.65, 0.007)
        elif 208 <= b < 212:
            bed(b, 48, 0.94, 3)
            if j % 2:
                play(b, [(9, 69, 2.7), (12, 72, 3.6)], 56, 1.04)
        elif 240 <= b < 248:
            if j % 2 == 0:
                play(b, beacon[j], 58, 1, 12)
            else:
                play(b, beacon[j], 55, 1, 12)
        elif b >= 248:
            play(b, coda[j], 59 if j < 4 else 54, 1.08)
            bed(b, 42, 0.955, [0, 3, 1, 2, 3, 0, 1, 0][j])
            if b == 255:
                for i, m in enumerate([38, 45, 53, 57, 62, 69]):
                    strike(b, 0, m, 20, 52 if m in (38, 62) else 44, 0.93, -0.014 + 0.006 * i)

    # What starts as a small falling countermelody becomes the pianist's reply
    # in the spaces left by the singer. Chimes at the top have more pedal than bass.
    def reply(b, k, m, d, v, dt=0):
        strike(b, k, m, d, v, 0.856, late=dt + 0.009)

    for a in (12, 28, 44, 60, 108, 236):
        for j, (pos, index) in enumerate(
            [(5, 3), (10, 1), (16, 2), (23, 1), (29, 0), (32, 1), (42, 2), (48, 1)]
        ):
            b = a + pos // 16
            p = chord(b)[1][index] + 12
            if b == 63 and pos % 16 >= 8:
                continue
            reply(b, pos % 16, p, 3.6 if j in [1, 4, 6] else 5.1, 45 + (j % 3) * 3 + (7 if a >= 44 else 0))
    # Stagger the piano's exit. Keep the tail under the change of percussion.
    for start in (76, 172, 212):
        for j in range(3):
            b = start + j
            r, ch = chord(b)
            strike(b, 0, r, 15, 55 + j * 4, 0.79, -0.009)
            for k, ix in ((0, 0), (6, 2), (12, 3)):
                reply(b, k, ch[ix] + (12 if k == 12 else 0), 5.4, 49 + j * 4)
        # The last broken voicing stretches over the suspended dominant.
        b = start + 3
        for n, (k, p) in enumerate([(0, 33), (3, 52), (6, 57), (9, 61), (11, 64), (14, 69)]):
            reply(b, k, p, 16 - k, 51 + int(n * 2.6), -0.014 + 0.0019 * n)
        for n, p in enumerate([chord(b + 1)[0], *chord(b + 1)[1][:3]]):
            strike(b + 1, 0, p, 8.9, 65 - n * 0.8, 0.856, -0.011 + 0.005 * n)
    # Small hand noises, resonances and deliberate passing notes now overlap
    # the empty barlines that used to suppress the full instrument.
    for b, k, m, d, v in [
        (63, 9, 64, 3, 45),
        (63, 12, 61, 4, 43),
        (64, 0, 62, 7, 48),
        (71, 9, 61, 3, 45),
        (71, 13, 64, 5, 51),
        (111, 14, 60, 4, 43),
        (118, 11, 65, 4, 46),
        (119, 8, 64, 4, 49),
        (119, 12, 67, 4, 45),
        (120, 0, 62, 7, 52),
        (127, 12, 61, 4, 44),
        (143, 0, 50, 15, 51),
        (151, 14, 67, 2, 55),
        (152, 0, 65, 7, 54),
        (167, 10, 64, 5, 49),
        (175, 10, 73, 4, 58),
        (207, 9, 64, 7, 49),
        (208, 0, 65, 8, 49),
        (211, 12, 64, 5, 48),
        (229, 13, 57, 6, 49),
        (230, 0, 60, 8, 51),
        (231, 7, 57, 5, 52),
        (231, 12, 61, 4, 51),
        (232, 0, 62, 8, 51),
        (239, 11, 64, 5, 45),
        (240, 0, 62, 6, 47),
        (247, 13, 64, 4, 44),
    ]:
        if (b * 16 + k, m) not in rows:
            reply(b, k, m, d, v)
    Path("melody.json").write_text(json.dumps(lines))
    return sorted(rows.values())


def release(t, m, gate):
    b = t // 16
    k = t % 16
    if gated(b):
        return gate + 0.008, 0.069
    if b == 255:
        return 3.68, 0.51
    sustain = (16 - k) * U / sr + 0.068 + 0.019 * np.sin(0.87 * b)
    if b in (79, 119, 127, 143, 175, 207, 215):
        return max(gate + 0.048, sustain), 0.22 if m > 54 else 0.139
    if m >= 53 and b < 255 and m % 12 in {p % 12 for p in chord(b + 1)[1]}:
        sustain += 0.107 if airy(b) else 0.046
    if airy(b):
        if m > 65 and gate < 0.264 and k < 10:
            sustain = min(sustain, 0.66)
        return max(gate, sustain), 0.163 if m < 55 else 0.23
    return max(gate, min(sustain, 0.87 if m > 65 else 1.82)), 0.144


if __name__ == "__main__":
    print(len(score()))
