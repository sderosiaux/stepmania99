import numpy as np
import warnings
import pathlib
from scipy.io import wavfile
from scipy import signal

warnings.simplefilter("ignore", wavfile.WavFileWarning)
base = pathlib.Path(
    "/Library/Application Support/Logic/Alchemy Samples/Vocals/Solo Vocals/Sustain/Amanda Sustain/Amanda Aa"
)


def read(p):
    fs, x = wavfile.read(p)
    x = x.astype(float) / (2 ** (8 * x.itemsize - 1) if x.dtype.kind == "i" else 1)
    if x.ndim == 2:
        x = x.mean(axis=-1)
    return fs, x


def pitch(x, fs):
    a = signal.correlate(x, x, mode="full", method="fft")[len(x) - 1 :]
    m = signal.find_peaks(a[: fs // 90], height=0.53 * a[0])[0]
    if not len(m):
        return 0
    i = m[np.argmax(a[m])]
    i = i + (a[i + 1] - a[i - 1]) / (2 * (2 * a[i] - a[i - 1] - a[i + 1]))
    return 69 + 12 * np.log2(fs / i / 440)


if __name__ == "__main__":
    for p in sorted(base.glob("*.wav")):
        fs, x = read(p)
        mids = np.arange(0.04, len(x) / fs - 0.04, 0.04)
        chunks = np.array([x[int(t * fs) - 1764 : int(t * fs) + 1764] for t in mids])
        pitches = np.array([pitch(c, fs) for c in chunks])
        db = 10 * np.log10(np.maximum(1e-9, np.mean(chunks**2, axis=1)))
        good = db > max(db) - 10
        med = np.median(pitches[good])
        order = np.abs(pitches - med) < 1
        print(
            p.stem[10:],
            "%.2fs %d  vol:%.1f, stable %.2f…%.2fs, pitch:%.2f ± %.2f, onset: "
            % (
                len(x) / fs,
                fs,
                np.median(db[good]),
                *(mids[good & order][[0, -1]]),
                med,
                np.std(pitches[order & good]),
            ),
            " ".join(f"{f - med:+.1f}" if abs(f - med) < 1 else "-" for f in pitches[:15]),
        )
