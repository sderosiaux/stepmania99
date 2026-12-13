"""Post-render performance checks. Use the same interpreter as piano.py."""

import json
from pathlib import Path

import numpy as np
from part import performance, step
from scipy.io.wavfile import read

from piece import B, N, Z, sr, tune

out = Path(__file__).resolve().parent
rate, y = read(out / "piano.wav", mmap=True)
events = json.loads((out / "performance.json").read_text())
assert [(a, b) for a, b, *_ in events] == [(a, b) for a, b, *_ in performance()]
assert rate == sr and y.shape == (N, 2) and np.isfinite(y).all()


def rms(x):
    return float(10 * np.log10(1e-14 + np.mean(x * x)))


def block(a, b):
    return y[round(Z + a * B) : round(Z + b * B)]


print("Peak", np.max(abs(y)), "mono correlation", np.corrcoef(y.T)[0, 1])
print("Piano sustain at transition boundaries, by beat")
for k in [16, 24, 63, 64, 71, 72, 95, 96, 104, 112, 128, 144, 150, 151, 152, 181, 184, 191, 192, 208, 216, 223]:
    beats = [round(rms(z), 1) for z in np.split(block(k - 1, k + 1), 8)]
    print(k, beats)
    if k not in (104, 216):
        assert max(beats[3:5]) > -46
print("Quiet exposed cello bars", rms(block(105, 107)), rms(block(217, 219)))
assert rms(block(105, 107)) < -41 and rms(block(217, 219)) < -41
print("Pitch deviation in cents", max(abs(f[-1]) for f in events))
print("Attack timing in ms", np.percentile([f[-2] for f in events], [0, 25, 50, 75, 100]))
print("Pedal lifts, key lengths", np.percentile([f[3] - f[2] for f in events], [0, 25, 50, 75, 100]))
assert np.max(abs(y)) < 1 and np.max(abs(y[-551:])) < 0.003
assert min(f[3] - f[2] for f in events) >= -0.001
assert max(f[3] for f in events) <= 3.65
assert max(abs(f[-1]) for f in events) <= 5
assert max(abs(f[-2]) for f in events) < 35
for t, m, d, v, g, lag, h in performance():
    if h == "R":
        for a, p, length in tune:
            if max(t, a) < min(t + d / step, a + length) - 0.3:
                # Give at least a whole step to the bowed theme in this register.
                assert abs(p - m) != 1, (t // 16, t % 16, m, p)
