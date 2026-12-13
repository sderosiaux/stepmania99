"""Play local Logic Steinway dry recordings in memory at 44.1 kHz."""

from functools import lru_cache
from pathlib import Path
from struct import unpack_from

import numpy as np
from scipy import signal

SR = 44100
logic = Path("/Library/Application Support/Logic")
exs = logic / "Sampler Instruments/01 Acoustic Pianos/Steinway Piano 2.exs"
caf = logic / "EXS Factory Samples/01 Acoustic Pianos/Steinway Piano_consolidated.caf"
pcm = np.memmap(caf, dtype=">i2", offset=4096, mode="r").reshape(-1, 2)


def read_zones():
    blob = exs.read_bytes()
    pos = 0
    zones = {}
    while pos < len(blob):
        typ, size = unpack_from("<II", blob, pos)
        if typ == 0x41000101:
            (group,) = unpack_from("<i", blob, pos + 172)
            if 0 <= group < 16:
                root = blob[pos + 85]
                lo, hi = blob[pos + 90 : pos + 92]
                start, end = unpack_from("<II", blob, pos + 96)
                for midi in range(lo, hi + 1):
                    zones[midi, group // 4] = root, start, end
        pos += size + 84
    return zones


zones = read_zones()


@lru_cache(maxsize=128)
def take(midi, layer):
    """Select one recorded dynamic and match it to concert pitch and stereo field."""
    root, start, end = zones[midi, layer]
    sound = pcm[start:end].astype(np.float64) / 32768
    sr = SR
    # These widely spaced mics can nearly cancel the fundamental in mono.
    # Time-align to the closest strong correlation peak, never invert polarity.
    a, b = sound[: sr // 3].T
    cross = signal.correlate(a, b, method="fft")
    lag = np.arange(-116, 117)
    corr = cross[len(a) - 1 + lag] / np.sqrt(np.dot(a, a) * np.dot(b, b))
    delay = lag[np.argmax(corr - 0.0009 * np.abs(lag))]
    if delay > 0:
        sound = np.column_stack((sound[delay:, 0], sound[:-delay, 1]))
    elif delay < 0:
        sound = np.column_stack((sound[:delay, 0], sound[-delay:, 1]))
    # Preserve hammer noise, matching the first significant attack to ~1 ms.
    attack = abs(sound[:2400]).max(axis=1)
    skip = max(0, np.argmax(attack > 0.105 * attack.max()) - 60)
    sound = sound[skip:]
    sound[:30] *= np.sin(np.linspace(0, np.pi / 2, 30))[:, None] ** 2
    sound = 0.52 * sound + 0.48 * sound.mean(axis=1, keepdims=True)
    # Logic's Steinway is a little sharp, with tuning stretch in the treble.
    # Track the strongest fundamental near the EXS root and adjust the playback rate.
    n = min(sr, len(sound))
    fftlen = 131072
    expected = 440 * 2 ** ((root - 69) / 12)
    center = expected * fftlen / sr
    lo, hi = round(0.976 * center), round(1.024 * center)
    fft = np.fft.rfft(sound[:n] * np.hanning(n)[:, None], n=fftlen, axis=0)
    power = np.sum(abs(fft) ** 2, axis=1)
    k = lo + np.argmax(power[lo:hi])
    left, center, right = np.log(power[k - 1 : k + 2])
    observed = (k + 0.5 * (left - right) / (left - 2 * center + right)) * sr / fftlen
    ratio = 440 * 2 ** ((midi - 69) / 12) / observed
    # Fractional cubic interpolation so envelopes follow the acoustic recording.
    from scipy.ndimage import map_coordinates

    positions = np.arange(0, len(sound) - 1, ratio)[None, :]
    sound = np.stack([map_coordinates(ch, positions, order=3) for ch in sound.T], axis=1)
    # Gentle gain matching avoids exaggerated jumps at sample boundaries.
    sound *= (0.19 / sound[:6000].std()) ** 0.86
    pan = np.clip((midi - 64) * 0.011, -0.22, 0.27)
    sound *= np.sqrt([1 - pan, 1 + pan])
    return sound


def note(midi, gate, velocity=80, release=0.055):
    """Return a new dry stereo float array. MIDI velocity 1–127, times in seconds.
    With one-shot samples, notes naturally end after about 2–3 seconds.
    Release is the 1/e damping time. Include the returned tail in your mix.
    """
    if gate <= 0 or release <= 0 or not 1 <= velocity <= 127:
        raise ValueError("Expected positive gate and release and MIDI velocity 1–127")
    layer = int(velocity >= 40) + int(velocity >= 60) + int(velocity >= 90)
    x = take(int(midi), layer)
    count = min(len(x), round((gate + release * 7) * SR))
    lift = np.maximum(np.arange(count) / SR - gate, 0)
    env = np.exp(-lift / release) * (velocity / 110) ** 1.34
    fade = min(count, round(0.018 * SR))
    env[-fade:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade))
    return x[:count] * env[:, None]
