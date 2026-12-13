"""Regression checks for this version. Measure decoded audio independently of the score."""

from levels import block, db, fetch
import numpy as np
from piece import B, N, U, Z, sec, sr
import soundfile as sf
from scipy import signal


def bridge(x, b, beats=1):
    i = Z + B * b
    span = 4 * U * beats
    return x[i - span : i + span]


def contrast(x):
    assert x.shape == (N, 2) and np.isfinite(x).all()
    mono = x.mean(1)
    assert abs(x).max() < 1 and db(mono) - db(x) > -3

    def bandpass(a, b):
        return signal.sosfilt(signal.butter(4, [a, b], fs=sr, btype="bandpass", output="sos"), mono).astype(
            "f"
        )

    low = bandpass(25, 120)
    body = bandpass(250, 3100)
    levels = {}
    for b in [80, 176, 216]:
        rows = []
        for z in [x, low, body]:
            a, c = np.split(bridge(z, b), 2)
            rows.append(round(db(c) - db(a), 2))
        lo = min(db(u) for u in np.split(bridge(x, b, 4), 16))
        print("drop", b, round(sec(16 * b), 3), "gain overall/bass/mids dB", rows, "minimum dBFS", lo)
        assert lo > -28 and rows[1] > 9 and -5 < rows[2] < 7.5
        levels[b] = dict(change=rows, minimum=lo)
    for b in [
        16,
        32,
        48,
        64,
        72,
        76,
        96,
        104,
        112,
        120,
        128,
        136,
        144,
        152,
        160,
        168,
        172,
        184,
        192,
        208,
        212,
        232,
        240,
        248,
    ]:
        lo = min(db(z) for z in np.split(bridge(x, b, 2), 8))
        assert lo > -37, (b, lo)
    assert db(block(x, 120, 4)) < db(block(x, 176, 4)) - 7
    assert db(block(x, 248, 4)) < db(block(x, 216, 4)) - 7
    return levels


if __name__ == "__main__":
    y, fs = sf.read("music.ogg", dtype="float32")
    assert fs == sr
    measurements = contrast(y)
    assert db(y[-512:]) < -65
    m = fetch("master")
    for b in (16, 64, 80, 112, 120, 152, 168, 176, 192, 208, 216, 240):
        ref = bridge(m, b).mean(1)
        held = bridge(y, b).mean(1)
        lags = signal.correlate(held, ref, method="fft")
        assert lags.argmax() == len(ref) - 1, b
