"""Pocket Change, horn arrangement.
Reads the Mac's GarageBand single notes directly into memory via FFmpeg. No sample exports.
"""

import json
import re
import subprocess
from collections import defaultdict
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io.wavfile import write
from scipy.ndimage import map_coordinates, uniform_filter1d

lib = Path("/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files")
SR = 44100
u = np.random.default_rng(16272).uniform


def rms(x, axis=None):
    return np.sqrt(np.mean(x * x, axis=axis))


def read(p):
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(p),
            "-t",
            "1.65",
            "-ar",
            str(SR),
            "-ac",
            "2",
            "-f",
            "f32le",
            "-",
        ]
    )
    return np.frombuffer(raw, "<f4").reshape((-1, 2)).astype("float64")


def source_midi(p):
    # Yamaha sax labels middle C as C3. Orchestral banks label it C4.
    letter, sharp, octave = re.search(r"([A-G])(#?)([0-6])(?:X[1-3])?$", p.stem).groups()
    base = 2 if p.parent.name == "Alto Sax" else 1
    return (int(octave) + base) * 12 + "C D EF G A B".index(letter) + bool(sharp)


def measure_cents(x, root):
    # Estimate ensemble pitch from all partials, including recordings whose fundamental is weak.
    n = 32768
    y = np.linalg.norm(np.fft.rfft(x * np.hanning(len(x))[:, None], n=n, axis=0), axis=1)
    cents = np.arange(-76, 77)
    hz = 440 * 2 ** ((root - 69 + cents / 100) / 12)
    harmonics = np.arange(1, 10)
    mag = np.interp(hz[:, None] * harmonics * n / SR, np.arange(len(y)), y)
    score = mag.sum(axis=1)
    weights = score**7
    return np.average(cents, weights=weights)


def onset(x):
    # Six millisecond stereo RMS, first clear tongue relative to the initial body.
    env = np.sqrt(np.maximum(0, uniform_filter1d(np.mean(x * x, axis=1), round(0.006 * SR))))
    return int(np.argmax(env >= 0.34 * env[: round(0.105 * SR)].max()))


@lru_cache(None)
def note(p):
    x = read(p)
    x = signal.sosfilt(signal.butter(2, [125, 13500], "bandpass", fs=SR, output="sos"), x, axis=0)
    start = onset(x)
    return x, start


def file_for(part, mid, hold, strong, b, k):
    if part == "alto":
        files = (lib / "Alto Sax").glob("YTAS*")
    else:
        brass = "Trombones" if part == "bone" else "Trumpets"
        art = ("nA_sus_" if hold else "stac_") + (("ff" if part == "bone" else "f") if strong else "mf")
        files = (lib / brass / (brass + "_" + art + ("" if hold else "1"))).glob("*.wav")
    # Alternate neighbour recordings on repeated chromatic turns.
    prefer_high = (b + k) % 3 == 0
    if hold and part == "trumpet" and mid == 77:
        prefer_high = b != 15
    return min(files, key=lambda p: (abs(mid - source_midi(p)), source_midi(p) * (-1 if prefer_high else 1)))


def render(part, mid, dur, fall, strong, b, k):
    hold = dur > 0.22 or b == 4 and k == 11
    p = file_for(part, mid, hold, strong, b, k)
    x, anchor = note(p)
    base = source_midi(p)
    speed = 2 ** ((mid - base) / 12)
    duration = max(0.068, min(0.35 if hold else 0.132, dur * 0.9))
    span = round(duration * speed * SR)
    cents = measure_cents(x[anchor : anchor + span], base)
    assert abs(cents) < 54, (p, cents)
    # Keep each player's natural pitch movement around a corrected centre.
    cents_offset = -cents + u(-3.4, 3.4)
    release = u(0.039, 0.055) if dur < 0.12 else u(0.055, 0.081)
    if hold:
        release = u(0.073, 0.101)
    t = np.arange(-round(anchor / speed), round((dur + release) * SR)) / SR
    pitch = cents_offset - u(4, 21) * np.exp(-np.maximum(0, t) / 0.012)
    if hold:
        pitch += u(3, 7) * np.sin(t * np.pi * u(9.3, 11.3)) * np.clip((t - 0.15) * 5, 0, 1)
    if fall:
        sweep = np.clip((t - dur + 0.082) / 0.106, 0, 1)
        pitch += 100 * fall * u(0.92, 1.09) * sweep**2
    pos = np.cumsum(speed * 2 ** (pitch / 1200))
    pos += anchor - pos[np.searchsorted(t, 0)]
    assert pos[-1] < len(x) - 1
    y = np.column_stack([map_coordinates(c, [pos], order=3, mode="nearest") for c in x.T])
    # Shape note-offs with air after the written gate. Longer hits swell again after their attack.
    rel = np.clip((t - dur + 0.011) / (release + 0.011), 0, 1)
    amp = (1 - rel) ** 2 * (1 + 2 * rel)
    if hold:
        amp *= (
            1 + 0.24 * np.exp(-np.maximum(0, t) / 0.067) - 0.11 * np.sin(np.pi * np.clip(t / dur, 0, 1) * 1.5)
        )
    elif dur < 0.12:
        amp *= 1 - 0.18 * np.clip(t / dur, 0, 1)
    amp[:100] *= np.sin(np.linspace(0, np.pi / 2, 100)) ** 2
    y *= amp[:, None]
    # Narrow the recorded room and correct the original mic balance. Preserve stereo attacks.
    body = (t > 0) & (t < dur)
    y /= rms(y[body], 0)
    mono = y.mean(axis=1, keepdims=True)
    y = mono + (y - mono) * (0.38 if part != "alto" else 0.55)
    y /= rms(y[body], 0)
    # Partial levelling keeps differences between the soft and accented attacks.
    hit = y[(t >= 0) & (t < min(0.085, dur))]
    y /= np.clip(rms(hit), 0.68, 1.35) ** 0.47
    actual = onset(y)
    error = measure_cents(y[actual : actual + round(duration * SR)], mid)
    if abs(error) > 6:
        # Recheck the audible, centred signal. Its harmonic balance can differ from the raw take.
        cursor = np.arange(len(y)) * 2 ** (-0.90 * error / 1200)
        corrected = np.column_stack([map_coordinates(c, [cursor], order=3, mode="constant") for c in y.T])
        corrected[-100:] *= np.linspace(1, 0, 100)[:, None]
        new_onset = onset(corrected)
        new_error = measure_cents(corrected[new_onset : new_onset + round(duration * SR)], mid)
        if abs(new_error) < abs(error):
            y, actual, error = corrected, new_onset, new_error
    return y, actual, error, p.name, anchor / SR


def main():
    loc = Path(__file__).resolve().parent
    src = Path("events.json")
    groups = defaultdict(list)
    for ev in json.loads(src.read_text()):
        if ev["track"] == "horns":
            groups[ev["bar"], ev["tick"]].append(ev)
    assert len(groups) == 96
    out = np.zeros((round(SR * 32.4), 2))
    stats = []
    for (b, k), chord in sorted(groups.items()):
        notes = sorted(set(e["midi"] for e in chord))
        assert len(chord) == len(notes) + 1 and sum(e["midi"] == notes[-1] for e in chord) == 2
        dur = chord[0]["gateSec"]
        # One line on the pickups, solo sax answers, scored close harmony on the big hits.
        solo = len(notes) == 1
        sax = b in (1, 3, 11) or b == 5 and k < 8 or b == 13 and k < 8 or b == 6 and k < 9
        players = {
            1: ["alto" if sax else "trumpet"],
            3: ["bone", "alto", "trumpet"],
            4: ["bone", "alto", "second", "trumpet"],
        }[len(notes)]
        fall = chord[0].get("bend", 0)
        accented = k in (0, 3, 6, 8, 10) or dur > 0.15
        strong = (not solo and (accented or b in [8, 9, 15])) or (solo and dur > 0.125)
        if b in (0, 12) and k == 3:
            strong = True
        if b == 2 and k in (7, 10) or b == 4 and k == 11:
            strong = False
        for part, mid in zip(players, notes):
            entries = [e for e in chord if e["midi"] == mid]
            at = np.mean([e["at"] for e in entries])
            y, on, error, filename, delay = render(part, mid, dur, fall, strong, b, k)
            level = {"trumpet": 1, "alto": 0.72, "bone": 0.75, "second": 0.64}[part]
            pan = {"trumpet": 0.028, "alto": -0.31, "bone": 0.285, "second": -0.14}[part]
            if solo:
                pan = -0.12 if sax else 0.046
                level = (1.11 if sax else 1.05) * (0.86 if dur < 0.11 else 1)
                if k in (3, 7, 11, 15):
                    level *= 1.065
            else:
                level *= 0.89 if b != 16 else 0.81
                level *= entries[0]["velocity"] / (0.68 * 0.86 if part == "trumpet" else 0.78 * 0.86)
            # Keep the ensemble rhythm close to the existing swung timing.
            drift = (
                u(-0.0018, 0.0018)
                + {"trumpet": -0.0009, "bone": 0.0022, "alto": 0.0009, "second": 0.0015}[part]
            )
            pos = round((at + drift) * SR) - on
            y *= level * u(0.95, 1.045) * np.sqrt([1 - pan, 1 + pan])
            out[pos : pos + len(y)] += y
            stats.append((b, k, mid, part, filename, delay * 1000, error, ((pos + on) / SR - at) * 1000))
    assert len(stats) == 159 and np.isfinite(out).all()
    # Headroom for the mix bus. No ambience, compression or saturation printed here.
    out /= rms(out, 0)
    out *= 0.81 / np.max(np.abs(out))
    write(loc / "horns.wav", SR, out.astype("<f4"))
    print("Notes, hits, frame count", len(stats), len(groups), len(out))
    print("Channel RMS dB", 20 * np.log10(rms(out, 0)), "correlation", np.corrcoef(out.T)[0, 1])
    for n, label in [(5, "input onset ms"), (6, "pitch cents, incl. bends"), (7, "attack offset ms")]:
        values = np.array([row[n] for row in stats])
        print(label, "min, median absolute, max", np.min(values), np.median(abs(values)), np.max(values))
    for row in sorted(stats, key=lambda e: abs(e[6]), reverse=True)[:10]:
        print("%02d.%02d %d %s %s onset %.1f ms pitch %+.2f cents attack %+.2f ms" % row)


if __name__ == "__main__":
    main()
