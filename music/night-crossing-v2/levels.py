from piece import B, Z
import numpy as np
from pathlib import Path
from scipy.io.wavfile import read


def db(x):
    return round(10 * np.log10(np.mean(x * x) + 1e-11), 1)


def fetch(key):
    return read(key + ".wav", mmap=True)[1]


def block(s, b, n=4):
    return s[Z + b * B : Z + (b + n) * B]


if __name__ == "__main__":
    paths = "drums/kick drums/kit low grit sequence harp wall lead answer solo satin undertow piano strings/strings vocals/voice vocals/harmony mist premix master".split()
    data = {k: fetch(k) for k in paths if Path(k + ".wav").exists()}
    print("  b", " ".join(k.split("/")[-1][:4].rjust(4) for k in data))
    for b in [
        0,
        8,
        16,
        24,
        32,
        40,
        48,
        56,
        64,
        72,
        76,
        80,
        88,
        96,
        104,
        112,
        116,
        120,
        128,
        136,
        144,
        152,
        160,
        164,
        168,
        172,
        176,
        184,
        192,
        200,
        208,
        212,
        216,
        224,
        232,
        240,
        248,
        252,
    ]:
        v = [db(block(x, b)) for x in data.values()]
        print("%3d" % b, *[("%4d" % round(w) if w > -72 else "   -") for w in v])
