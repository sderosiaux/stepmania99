"""Pocket Change • fingerstyle bass from the original 139 events.
Requires the installed GarageBand Fingerstyle Electric Bass. Inputs stay local.
"""

import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import ndimage, signal
from scipy.io.wavfile import write

SR = 44100
N = round(32.4 * SR)
HERE = Path(__file__).resolve().parent
BANK = Path(
    "/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/Fingerstyle Electric Bass"
)
ROOTS = {
    31: "G1",
    33: "A1",
    35: "B1",
    36: "C2",
    38: "D2",
    40: "E2",
    43: "G2",
    45: "A2",
    47: "B2",
    48: "C3",
    50: "D3",
    52: "E3",
}


def rms(x):
    return np.mean(x * x) ** 0.5


def eq(x, f, q, boost):
    a = 10 ** (boost / 40)
    w = 2 * np.pi * f / SR
    s = np.sin(w) / (2 * q)
    c = -2 * np.cos(w)
    return signal.lfilter([1 + s * a, c, 1 - s * a], [1 + s / a, c, 1 - s / a], x, axis=0)


def filt(x, f, kind="highpass", order=2):
    return signal.sosfilt(signal.butter(order, f, btype=kind, fs=SR, output="sos"), x, axis=0)


@lru_cache(None)
def aiff(path):
    data = path.read_bytes()
    assert data[8:12] == b"AIFF"
    q = data.index(b"COMM") + 8
    assert data[q : q + 2] == b"\0\1" and data[q + 6 : q + 12] == bytes.fromhex("0010400eac44")
    p = data.index(b"SSND")
    count = int.from_bytes(data[p + 4 : p + 8], "big") - 8
    offset = int.from_bytes(data[p + 8 : p + 12], "big")
    return np.frombuffer(data[p + 16 + offset : p + 16 + count], ">i2") / 32768.0


def tuning(y, root, window=0.19):
    # Correct the centre of the first few hundred ms. Several low-string
    # takes run 15 to 30 cents sharp. Their pitch naturally settles in time.
    f0 = 440 * 2 ** ((root - 69) / 12)
    y = y[round(0.012 * SR) : round((window + 0.012) * SR)]
    n = 65536
    spectrum = abs(np.fft.rfft(y * np.hanning(len(y)), n))
    cents = np.arange(-50.0, 51.0)
    harmonics = f0 * 2 ** (cents[:, None] / 1200) * np.arange(1, 11)
    power = np.interp(harmonics * n / SR, np.arange(len(spectrum)), spectrum)
    return cents[(power**1.5).sum(axis=1).argmax()]


@lru_cache(None)
def take(root, layer, held):
    x = aiff(BANK / f"IBFILA1{ROOTS[root]}X0{layer}.aif")[:SR]
    env = ndimage.uniform_filter1d(x * x, 85)
    anchor = np.argmax(env > 0.07 * env.max())
    assert 0.011 * SR < anchor < 0.016 * SR
    cents = tuning(x[anchor:], root, 0.38 if held else 0.15)
    return x, anchor, cents


def release(path, speed):
    y = filt(aiff(path), [410, 7200], "bandpass")
    peak = np.argmax(ndimage.uniform_filter1d(y * y, 180))
    x = np.interp(peak + np.arange(-700, 3900) * speed, np.arange(len(y)), y, left=0, right=0)
    x *= np.sin(np.linspace(0, np.pi / 2, 4600)) ** 0.25 * np.exp(-np.arange(4600) / 2200.0)
    x[-350:] *= np.linspace(1, 0, 350)
    return x / rms(x)


def play(notes):
    assert len(notes) == 139
    rng = np.random.default_rng(73582)
    u = rng.uniform
    out = np.zeros(N)
    noise = np.zeros(N)
    last = {}
    takes = set()
    shifts = sorted(BANK.glob("5IFNFX*.aif"))
    shifts_used = 0
    seen_slides = set()
    for i, ev in enumerate(notes):
        b, k, m, d, vel = (ev[key] for key in ("bar", "tick", "midi", "gateSec", "velocity"))
        t0 = round(ev["at"] * SR)
        pop = ev["role"] == "pop"
        held = d > 0.26
        stop = b in (8, 9, 15)
        slide = ev.get("slide", 0)
        if slide:
            seen_slides.add((b, k))
        following = notes[i + 1] if i < len(notes) - 1 else None
        gap = following["at"] - ev["at"] - d if following else 0.7
        accent = k == 0 or stop or k in (6, 8, 10) and vel >= 0.88
        # Alternate fingers and neighbouring positions for repeated figures.
        root = min(ROOTS, key=lambda n: abs(m - n) + u(0, 0.85))
        layers = [5, 6, 7] if pop or accent else [4, 5, 6] if vel > 0.86 else [3, 4, 5]
        layer = int(rng.choice([z for z in layers if z != last.get(root) and (root != 31 or z != 6)] or [7]))
        last[root] = layer
        takes.add((root, layer))
        x, anchor, offset = take(root, layer, held)
        # Place the string's first full pluck on the written timestamp, keeping
        # the quiet finger noise that precedes the transient by a few ms.
        rel = min(0.057 if held else u(0.026, 0.041), max(0.011, gap - 0.004))
        lead = round(0.009 * SR)
        t = np.arange(-lead, round((d + rel) * SR)) / SR
        age = np.maximum(t, 0)
        pitch = 100 * (m - root) - offset + u(-2.6, 2.6) + slide * 100 * np.exp(-age / 0.026)
        if held:
            pitch += 5.4 * np.clip((age - 0.13) * 6, 0, 1) * np.sin(2 * np.pi * 5.1 * age)
        pos = np.cumsum(2 ** (pitch / 1200))
        pos += anchor - pos[lead]
        assert pos[0] >= 0 and pos[-1] < len(x) - 1
        y = ndimage.map_coordinates(x, [pos], order=3)
        y[:115] *= np.sin(np.linspace(0, np.pi / 2, 115)) ** 2
        end = np.clip((age - d + 0.006) / (rel + 0.006), 0, 1)
        y *= (1 - end) ** 2 * (1 + 2 * end)
        # Emphasise the string fundamental without adding an oscillator.
        f0 = 440 * 2 ** ((m - 69) / 12)
        y = eq(y, f0, 1.45, 5.6 if m < 40 else 3.5)
        body = y[lead : lead + round(min(d, 0.122) * SR)]
        y *= 0.18 / rms(body)
        # A parallel, lightly driven amp supplies the upper midrange bite.
        bite = filt(y, [410, 5250], "bandpass")
        y += (0.132 if pop else 0.092) * np.tanh(14 * bite)
        y += (0.112 if pop else 0.057) * np.tanh(26 * filt(y, 1990)) * np.exp(-age / 0.047)
        y = 0.54 * np.tanh(y / 0.54)
        # Preserve upstrokes and let the longer roots decay under the horns.
        y *= np.exp(-age / (2.25 if held else 1.16))
        y *= vel * u(0.957, 1.045) * (1.065 if accent else 1) * (1.043 if pop else 1)
        y[-81:] *= np.linspace(1, 0, 81)
        out[t0 - lead : t0 - lead + len(y)] += y
        if following and abs(m - following["midi"]) >= 5 and gap > 0.033 and not stop:
            # Actual hand-shift noises under selected jumps between positions.
            start = t0 + round(d * SR) - 700
            z = release(rng.choice(shifts), u(0.94, 1.05))
            noise[start : start + len(z)] += z * u(0.0012, 0.0027)
            shifts_used += 1
    assert len(seen_slides) == 6
    out = filt(out + noise, 34)
    out = eq(out, 246, 0.84, -2.0)
    out = eq(out, 1290, 0.75, 1.6)
    out *= 10 ** (-20.0 / 20) / rms(out)
    assert np.max(abs(out)) < 0.96 and np.isfinite(out).all()
    print(len(notes), "notes,", len(takes), "takes,", len(seen_slides), "slides,", shifts_used, "hand shifts")
    print("RMS, peak dBFS", 20 * np.log10([rms(out), np.max(abs(out))]))
    return np.column_stack([out, out])


if __name__ == "__main__":
    src = Path("events.json")
    notes = [e for e in json.loads(src.read_text()) if e["track"] == "bass"]
    bass = play(notes)
    write(HERE / "bass.wav", SR, bass.astype("<f4"))
