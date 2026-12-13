"""What Remains. One gain for the entire track. Stereo master and the game export."""

import json
import subprocess as sp

import numpy as np
from scipy import ndimage, signal
from scipy.io.wavfile import read, write

sr = 44100
ff = ["ffmpeg", "-nostdin", "-v", "error", "-y"]
credit = "Astra. Piano: Salamander Grand Piano v3 by Alexander Holm, CC BY 3.0. FreePats v3+20200602, edited, retuned and mixed. https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html https://creativecommons.org/licenses/by/3.0/ | Strings: VS Chamber Orchestra CE (CC0). Includes Logic Pro and GarageBand instruments."


def measure(path):
    s = sp.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-af",
            "loudnorm=I=-14:TP=-1.1:LRA=14:print_format=json",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stderr
    d = json.loads(s[s.rfind("{") : s.rfind("}") + 1])
    return [float(d["input_" + k]) for k in ["i", "tp", "lra"]]


def make(target=-12.85):
    rate, x = read("premix.wav")
    assert rate == sr and x.shape == (17192700, 2)
    # Slow, stereo-linked glue. Soften only the loudest few dB. Keep the attack of the kick.
    env = ndimage.uniform_filter1d(np.mean(x * x, axis=1), round(sr * 0.325))
    cushion = np.minimum(1.0, (0.17 / (env + 0.00005)) ** 0.095)
    y = x * cushion[:, None]
    for j in range(0, len(x), sr * 15):
        a = max(0, j - 256)
        b = min(len(x), j + sr * 15 + 256)
        over = signal.resample_poly(y[a:b], 2, 1, axis=0)
        over = np.tanh(0.594 * over) * 0.94
        out = signal.resample_poly(over, 1, 2, axis=0)
        y[j : j + sr * 15] = out[j - a : j - a + sr * 15]
    # Never normalize individual phrases independently.
    assert np.isfinite(y).all()
    write("master.wav", sr, y)
    pre = measure("master.wav")
    y *= 10 ** ((target - pre[0]) / 20)
    peaks = ndimage.maximum_filter1d(np.max(abs(y), axis=1), 1301)
    gain = ndimage.uniform_filter1d(np.minimum(1.0, 0.82 / (peaks + 1e-10)), 919)
    y *= gain[:, None]
    write("master.wav", sr, y)
    tags = [
        "-metadata",
        "title=What Remains",
        "-metadata",
        "artist=Astra",
        "-metadata",
        "album=Astra Originals",
        "-metadata",
        "version=V2",
        "-metadata",
        "genre=Trance",
        "-metadata",
        "track=2",
        "-metadata",
        "comment=" + credit,
    ]
    print("premaster", pre, "min gain", gain.min(), flush=True)
    sp.run(ff + ["-i", "master.wav", "-c:a", "libvorbis", "-q:a", "8"] + tags + ["music.ogg"], check=True)
    stats = measure("music.ogg")
    print("Vorbis", stats, flush=True)
    assert abs(stats[0] - target) < 0.22 and stats[1] < -1


if __name__ == "__main__":
    make()
