"""Check all bridges, pitch centres on exposed strings, and downmix safety."""

import numpy as np
from scipy.io import wavfile

from strings import B, N, Z, db, out, sr, tune, u


def run():
    rate, z = wavfile.read(out / "strings.wav", mmap=True)
    assert rate == sr and z.shape == (N, 2)
    for a, b in [(0, 16), (14, 24), (60, 76), (95, 108), (148, 154), (181, 193), (208, 224)]:
        seg = z[Z + a * B : Z + b * B]
        cells = seg.reshape(-1, 2 * u, 2)
        rms = np.std(cells, axis=(1, 2))
        print(
            a,
            b,
            "min,med,max dB RMS",
            *(db(f) for f in (rms.min(), np.median(rms), rms.max())),
            "mono loss",
            db(np.std(seg.mean(1)) / np.std(seg)),
        )
    for a, m, d in tune:
        if not 105.5 <= a / 16 < 109 and not 217.5 <= a / 16 < 221:
            continue
        region = z[Z + a * u + u : Z + (a + d) * u - u].mean(1)
        h = 440 * 2 ** ((m - 69) / 12)
        s = abs(np.fft.rfft(region * np.hanning(len(region)), n=131072))
        c = np.arange(-75, 76)
        p = np.interp(2 ** (c[:, None] / 1200) * np.arange(1, 7) * h * 131072 / sr, np.arange(len(s)), s)
        err = c[np.argmax(np.sqrt(p).sum(1))]
        print("cello", a / 16, m, "deviation", err, "cents")


if __name__ == "__main__":
    run()
