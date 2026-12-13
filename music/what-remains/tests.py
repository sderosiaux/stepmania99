"""Regression checks for this version. Measure decoded audio independently of the score."""

import numpy as np
import soundfile as sf
from scipy import signal
from scipy.io.wavfile import read

from piece import B, N, U, Z, sec, sr


def db(x):
    return round(float(10 * np.log10(np.mean(x * x) + 1e-11)), 1)


def block(s, b, n=4):
    return s[Z + b * B : Z + (b + n) * B]


def bridge(x, b, beats=1):
    i = Z + B * b
    span = 4 * U * beats
    return x[i - span : i + span]


def contrast(x):
    assert x.shape == (N, 2) and np.isfinite(x).all()
    mono = x.mean(1)
    assert abs(x).max() < 1 and db(mono) - db(x) > -3

    def bandpass(a, b):
        return signal.sosfilt(signal.butter(4, [a, b], fs=sr, btype="bandpass", output="sos"), mono).astype("f")

    low = bandpass(25, 120)
    body = bandpass(250, 3100)
    for b in [72, 152, 192]:
        rows = []
        for z in [x, low, body]:
            a, c = np.split(bridge(z, b), 2)
            rows.append(round(db(c) - db(a), 2))
        lo = min(db(u) for u in np.split(bridge(x, b, 4), 16))
        print("drop", b, round(sec(16 * b), 3), "gain overall/bass/mids dB", rows, "minimum dBFS", lo)
        assert lo > -28 and rows[1] > 9 and -5 < rows[2] < 7.5
    for b in [16, 24, 32, 48, 64, 68, 96, 104, 112, 128, 136, 144, 150, 151, 168, 184, 208, 216]:
        lo = min(db(z) for z in np.split(bridge(x, b, 2), 8))
        assert lo > -37, (b, lo)
    assert db(block(x, 104, 4)) < db(block(x, 152, 4)) - 7
    assert db(block(x, 216, 4)) < db(block(x, 192, 4)) - 7


if __name__ == "__main__":
    y, fs = sf.read("music.ogg", dtype="float32")
    assert fs == sr
    contrast(y)
    assert db(y[-512:]) < -65
    fs, m = read("master.wav", mmap=True)
    assert fs == sr and m.shape == y.shape
    for b in (16, 64, 72, 104, 151, 152, 184, 192, 216):
        ref = bridge(m, b).mean(1)
        held = bridge(y, b).mean(1)
        lags = signal.correlate(held, ref, method="fft")
        assert lags.argmax() == len(ref) - 1, b
