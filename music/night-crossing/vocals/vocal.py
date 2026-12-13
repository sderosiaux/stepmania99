"""Amanda, Night Crossing. A dry, centered soloist.

Do not rearticulate every note. Render a phrase along one continuous pitch
curve and align adjacent recordings by waveform at each portamento. The
singer's own pitch motion, formants and dynamics remain in each recording.
"""

import json
from score import notes, groups
from piece import B, N, U, Z, sr
import os
from analyze import read, base
import numpy as np
from scipy import signal
from scipy.io import wavfile
from functools import lru_cache

rng = np.random.default_rng(197706)


def rms(x):
    return np.sqrt(np.mean(np.square(x)))


def db(x):
    return 20 * np.log10(max(x, 1e-10))


def gain(x):
    return 10.0 ** (x / 20.0)


def ease(u):
    u = np.clip(u, 0.0, 1.0)
    return u * u * (3 - 2 * u)


def smooth(t, a, b):
    return ease((t - a) / (b - a))


# Root pitches verified via autocorrelation, recording numbers ordered by tone.
root = {62: 64, 64: 64, 65: 64, 67: 67, 69: 71, 70: 71, 72: 71, 74: 74, 76: 77, 77: 77, 79: 79}
name = {64: "E3", 67: "G3", 71: "B3", 74: "D4", 77: "F4", 79: "G4"}
order = {64: [1, 2, 3], 67: [3, 1, 2], 71: [3, 1, 2], 74: [2, 3, 1], 77: [3, 1, 2], 79: [2, 1, 3]}


@lru_cache(None)
def sample(key, n):
    fs, x = read(base / f"Amanda Aa {n} {name[key]}.wav")
    assert fs == sr
    x = signal.sosfilt(signal.butter(2, 120, btype="highpass", output="sos", fs=sr), x)
    x = signal.sosfilt(signal.butter(3, 11100, btype="lowpass", output="sos", fs=sr), x)
    return x


def render(line):
    origin = line[0][0]
    n = len(line)
    duration = (line[-1][0] + line[-1][2] - origin) * U / sr
    start = origin * U + Z
    # The first audible consonant-free attack is soft and slightly anticipated.
    lead = int(sr * rng.uniform(0.02, 0.05)) if origin % 16 else 0
    T = np.arange(-lead, round((duration + 0.075) * sr)) / sr
    timing = np.array([(t - origin) * U / sr for t, p, d, v in line])
    timing[1:] += rng.uniform(-0.011, 0.014, n - 1)
    pitches = [p for t, p, d, v in line]
    centers = [0] + [lead + int((t - 0.017) * sr) for t in timing[1:]] + [len(T)]
    overlap = round(sr * 0.035)
    target = np.full_like(T, pitches[0], dtype=float)
    shade = np.full_like(T, line[0][3], dtype=float)
    vib = rng.uniform(4.72, 5.25)
    phase = 2 * np.pi * (vib * T + 0.09 * np.sin(T * 3.0) + 0.20 * np.sin(T * 1.2) + rng.uniform())
    depth = np.zeros_like(T)
    for i, (tick, p, d, v) in enumerate(line):
        t = timing[i]
        if i:
            delta = p - pitches[i - 1]
            glide = 0.059 + 0.007 * abs(delta) + rng.uniform(-0.01, 0.012)
            target += delta * smooth(T, t - glide * 0.83, t + glide * 0.17)
            shade += (v - line[i - 1][3]) * smooth(T, t - 0.066, t + 0.062)
            target += np.sign(delta) * 0.064 * np.exp(-(((T - t - 0.043) / 0.043) ** 2))
            shade -= rng.uniform(0.7, 1.9) * np.exp(-(((T - t + 0.045) / 0.044) ** 2))
        end = timing[i + 1] if i + 1 < n else duration
        depth += rng.uniform(0.13, 0.21) * smooth(T, t + 0.11, t + 0.47) * smooth(T, end + 0.03, end - 0.13)
        shade += rng.uniform(0.45, 1.45) * np.sin(np.pi * np.clip((T - t) / (end - t), 0, 1)) ** 1.5
    # Vibrato blooms on held notes. Small fall into the release.
    target += depth * np.sin(phase)
    target += 0.028 * np.sin(2 * np.pi * T * 1.07)
    target -= rng.uniform(0.23, 0.56) * smooth(T, 0.121, -0.04)
    # The G4 pickup before bar 140 has only two sixteenths to speak.
    # Lift the recorded scoop from take 3 gently before its leap to C5.
    if origin == 139 * 16 + 14:
        target += 0.205 * smooth(T, 0.183, 0.119)
    target -= rng.uniform(0.21, 0.58) * smooth(T, duration - 0.17, duration + 0.075)
    shade += 0.7 * np.sin(np.pi * T / duration) + 0.27 * np.sin(phase + 0.3)
    envelope = (
        gain(shade)
        * smooth(T, T[0], rng.uniform(0.085, 0.145))
        * smooth(T, T[-1], duration - rng.uniform(0.16, 0.32))
    )
    voice = np.zeros_like(T)
    for i, (tick, p, d, v) in enumerate(line):
        key = root[p]
        variant = rng.choice(order[key], p=[0.48, 0.39, 0.13])
        if not i and key == 77:
            variant = rng.choice([1, 3])
        x = sample(key, variant)
        a = centers[i] - overlap if i else 0
        b = centers[i + 1] + overlap if i + 1 < n else len(T)
        coords = np.cumsum(2.0 ** ((target[a:b] - key) / 12))
        if i:
            coords += rng.uniform(0.46, 3.33) * sr
        assert coords[-1] < len(x)

        # Linear interpolation at four times source rate would be costly,
        # so directly use cubic Hermite interpolation.
        def resample(pts):
            j = pts.astype(int)
            w = pts - j
            k, center, m, o = x[j - 1], x[j], x[j + 1], x[j + 2]
            return center + 0.5 * w * (
                m - k + w * (2 * k - 5 * center + 4 * m - o + w * (3 * (center - m) + o - k))
            )

        if i:
            # Phase-match the sustained vowel over a short central window.
            pad = round(sr * 0.006)
            sl = slice(overlap - pad, overlap + pad)
            prev = voice[a:b][sl]
            pos = coords[overlap]
            period = round(sr / 440 * 2 ** ((69 - key) / 12))
            shifts = np.arange(-period, period + 1)
            test = np.interp(
                (coords[sl][None, :] + shifts[:, None]) - int(pos) + 1700,
                np.arange(3400),
                x[int(pos) - 1700 : int(pos) + 1700],
            )
            cor = (test * prev[None, :]).mean(axis=1) / np.sqrt((test**2).mean(axis=1))
            coords += shifts[np.argmax(cor)]
        y = resample(coords)
        y /= rms(y)
        if i:
            L = 2 * overlap
            z = voice[a : a + L]
            corr = np.clip(np.mean(z * y[:L]) / (rms(z) * rms(y[:L])), 0, 1)
            w = ease(np.linspace(0, 1, L))
            z[:] = (z * (1 - w) + y[:L] * w) / np.sqrt(1 - 2 * (1 - corr) * w * (1 - w))
            voice[a + L : b] = y[L:]
        else:
            voice[:b] = y
    return start - lead, voice * envelope


if __name__ == "__main__":
    with open("voice.json", "w") as out:
        json.dump(notes, out)
    master = np.zeros(N, np.float32)
    for title, a, b, goal, lines in groups:
        audio = [render(line) for line in lines]
        level = rms(np.concatenate([y for _, y in audio]))
        adjusted = []
        for t, y in audio:
            y *= gain(goal) / level
            assert not master[t : t + len(y)].any()
            master[t : t + len(y)] = y
            adjusted.append(y)
        region = master[Z + a * B : Z + b * B]
        whole = np.concatenate(adjusted)
        print(
            "%s [%d–%d] phrase RMS %.2f, section RMS %.2f, peak %.2f"
            % (title, a, b - 1, db(rms(whole)), db(rms(region)), db(np.max(abs(whole)))),
            flush=True,
        )
    wavfile.write("voice-new.wav", sr, np.column_stack([master, master]))
    os.replace("voice-new.wav", "voice.wav")
