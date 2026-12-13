"""Master the full-length Resonance Mix and tag the Vorbis export."""

import json
import subprocess as sp

import numpy as np
from scipy import ndimage
from scipy.io.wavfile import read, write

sr = 44100
ff = ["ffmpeg", "-nostdin", "-v", "error", "-y"]
credit = "Piano: Salamander Grand Piano v3, Alexander Holm, CC BY 3.0, FreePats SFZ+FLAC (20200602). Samples retuned, edited and mixed. https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html | https://creativecommons.org/licenses/by/3.0/"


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


def make(target):
    title = "Sunshower (Resonance Mix)"
    out = "master.wav"
    rate, x = read("full.wav")
    assert rate == sr and x.shape == (17129700, 2)
    y = np.tanh(x * 0.625) * 0.81
    write(out, sr, y)
    pre = measure(out)
    y *= 10 ** ((target - pre[0]) / 20)
    peaks = ndimage.maximum_filter1d(np.max(abs(y), axis=1), 2001)
    gain = ndimage.uniform_filter1d(np.minimum(1.0, 0.816 / (peaks + 1e-10)), 1401)
    y *= gain[:, None]
    write(out, sr, y)
    tags = [
        "-metadata",
        "title=" + title,
        "-metadata",
        "artist=Astra",
        "-metadata",
        "album=Astra Originals",
        "-metadata",
        "track=3",
        "-metadata",
        "comment=" + credit,
    ]
    sp.run(ff + ["-i", out, "-c:a", "libvorbis", "-q:a", "8"] + tags + ["music.ogg"], check=True)
    stats = measure("music.ogg")
    print(title, "input", pre, "limiter", gain.min(), "Vorbis", stats, flush=True)
    assert abs(stats[0] - target) < 0.13 and stats[1] < -1


if __name__ == "__main__":
    make(-14.04)
