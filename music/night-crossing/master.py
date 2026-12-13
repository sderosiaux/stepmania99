"""Night Crossing. One gain for the entire track. Stereo master and game export."""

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


def make(target=-12.85):
    rate, x = read("premix.wav")
    assert rate == sr and x.shape == (20330100, 2)
    y = np.tanh(x * 0.71) * 0.81
    write("master.wav", sr, y)
    pre = measure("master.wav")
    y *= 10 ** ((target - pre[0]) / 20)
    peaks = ndimage.maximum_filter1d(np.max(abs(y), axis=1), 2001)
    gain = ndimage.uniform_filter1d(np.minimum(1.0, 0.827 / (peaks + 1e-10)), 1401)
    y *= gain[:, None]
    write("master.wav", sr, y)
    tags = [
        "-metadata",
        "title=Night Crossing",
        "-metadata",
        "artist=Astra",
        "-metadata",
        "album=Astra Originals",
        "-metadata",
        "genre=Trance",
        "-metadata",
        "track=1",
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
