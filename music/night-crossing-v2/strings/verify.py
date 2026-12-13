"""Check the bow transitions, solo intonation, and vocal space in Night Crossing V2.
Run after rendering the piano, vocals and strings. The pitch overlap check
uses the exact melody.json and vocals/voice.json used by the step chart.
"""

from strings import out, lines, bridges, sr, N, u, B, Z, db
from scipy.io import wavfile
import numpy as np
import json


def check_intervals():
    # The soloist can cross other desks but should not get stuck one semitone
    # from another line. The lower desks keep the order bass, cello, viola, violins.
    melody = json.loads((out.parent / "melody.json").read_text())
    voice = json.loads((out.parent / "vocals/voice.json").read_text())
    harmony = []
    for i, part in enumerate(lines):
        for t, end, m in part:
            assert t < end and 29 <= m <= 77
            for role, events, tolerance in [
                ("piano", melody, 4.0),
                ("voice", voice, 1.75),
                ("ensemble", harmony, 1.75),
            ]:
                for tick, pitch, dur in events:
                    if abs(pitch - m) == 1:
                        overlap = min(end, tick + dur) - max(t, tick)
                        assert overlap < tolerance, (role, i, max(t, tick) / 16, m, pitch, overlap)
        harmony.extend((t, m, end - t) for t, end, m in part)
    for bar in (64, 72, 80, 112, 120, 144, 152, 168, 176, 208, 212, 216, 232, 240, 248):
        assert any(t < bar * 16 <= t + length for t, _, length in harmony)
    assert not any(t < 124 * 16 and t + d > 121 * 16 for t, _, d in harmony)


def check_render():
    rate, z = wavfile.read(out / "strings.wav", mmap=True)
    assert rate == sr and z.shape == (N, 2)
    assert z.dtype == np.float32 and np.isfinite(z).all() and np.max(np.abs(z)) < 1
    assert not z[:Z].any() and not z[-sr:].any()
    for a, b in bridges:
        region = z[Z + a * B : Z + b * B]
        cells = region.reshape(-1, 2 * u, 2)
        rms = np.std(cells, axis=(1, 2))
        loss = db(np.std(region.mean(1)) / np.std(region))
        print(
            a,
            b,
            "min,med,max dB RMS",
            *(db(f) for f in (rms.min(), np.median(rms), rms.max())),
            "mono loss",
            loss,
        )
        assert db(rms.min()) > -42 and loss > -2.2
    for b in [80, 176, 216]:
        jump = Z + b * B
        print(
            b,
            "last two beats to first two beats",
            *[db(np.std(v)) for v in np.split(z[jump - B // 2 : jump + B // 2], 4)],
        )
    assert db(np.std(z[Z + 122 * B : Z + 124 * B])) < -76
    errors = []
    for t, end, m in lines[1]:
        if t < 248 * 16 or end - t < 5:
            continue
        section = z[Z + t * u + u : Z + end * u - u].mean(1)
        harmonics = np.arange(1, 7)
        h = 440 * 2 ** ((m - 69) / 12)
        n = 131072
        spec = abs(np.fft.rfft(section * np.hanning(len(section)), n=n))
        cents = np.arange(-75, 76)
        power = np.interp(2 ** (cents[:, None] / 1200) * harmonics * h * n / sr, np.arange(len(spec)), spec)
        error = int(cents[np.argmax(np.sqrt(power).sum(1))])
        errors.append(error)
        print("cello", t / 16, m, "deviation", error, "cents")
    print("Median absolute pitch error", np.median(np.abs(errors)), "cents")
    assert np.median(np.abs(errors)) < 14


if __name__ == "__main__":
    check_intervals()
    check_render()
