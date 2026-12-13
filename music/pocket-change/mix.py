"""Pocket Change (Live Mix). Room sends, fader rides and matched playback master."""

import json
import subprocess
from pathlib import Path

import numpy as np
from bass import HERE, SR, N, eq, filt, rms
from scipy import ndimage, signal
from scipy.io import wavfile

ROOMS = Path("/Library/Audio/Impulse Responses/Apple/03 Small Spaces/01 Rooms")
FFMPEG = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
TARGET = -14.42


def amp(db):
    return 10 ** (db / 20)


def db(value):
    return 20 * np.log10(np.maximum(value, 1e-9))


def decode(path):
    data = subprocess.check_output(FFMPEG + ["-i", str(path), "-ar", str(SR), "-ac", "2", "-f", "f32le", "-"])
    return np.frombuffer(data, "<f4").reshape(-1, 2).astype(float)


def read(path):
    rate, x = wavfile.read(path)
    assert rate == SR and x.shape == (N, 2) and np.isfinite(x).all(), path
    return x.astype(float)


def send(x, name, delay, hp, lp):
    # Use only the reflections of the stereo room. Feed both channels with
    # a little crossfeed so sound on the left reaches the right wall too.
    ir = decode(ROOMS / name)
    ir[:130] *= np.sin(np.linspace(0, np.pi / 2, 130))[:, None] ** 2
    ir = filt(ir, [hp, lp], "bandpass")
    ir /= np.sqrt(np.sum(ir * ir, axis=0))
    x = 0.62 * x + 0.38 * x.mean(axis=1, keepdims=True)
    n = round(delay * SR)
    wet = signal.oaconvolve(x, ir, axes=0)[: N - n]
    return np.pad(wet, ((n, 0), (0, 0)))


def smooth(x, milliseconds):
    return ndimage.uniform_filter1d(x, round(milliseconds * SR * 0.001), axis=0)


def elapse(b):
    return round((0.12 + 1.92 * b) * SR)


def ride(x, values, ms=75):
    # Phrase fader moves, smoothed across the bar line.
    out = np.zeros(N)
    for b, v in values.items():
        out[elapse(b) : elapse(b + 1)] = v
    return x * amp(smooth(smooth(out, ms), ms))[:, None]


def print_levels(name, x):
    print(
        f"{name:12s}  RMS {db(rms(x)):6.2f}  peak {db(abs(x).max()):6.2f}  L/R {np.corrcoef(x.T)[0, 1]:5.3f}"
    )


def mix():
    kick, snare, metals, percussion = (
        read(HERE / (name + ".wav")) for name in ("kick", "snare", "cymbals", "percussion")
    )
    bass = read(HERE / "bass.wav")
    piano = read(HERE / "piano.wav")
    horns = read(HERE / "horns.wav")
    clav = read(HERE / "clav.wav")

    # Seat the kit. Very little of the kick in the room, more snare and overheads.
    kick = eq(filt(kick, 42, order=4), 62, 0.92, 1.68) * amp(4.52)
    snare = eq(snare, 192, 1.8, -1.35) * amp(4.05)
    metals = eq(metals, 12960, 0.95, 1.44) * amp(3.55)
    percussion *= amp(3.60)
    kit = kick + snare + metals + percussion
    kit_room = send(
        0.11 * kick + 0.88 * snare + 0.51 * metals + 0.68 * percussion,
        "00.8s Drum Booth One-OST.SDIR",
        0.005,
        162,
        9500,
    )
    kit += kit_room * amp(-13.5)
    # Parallel kit compression thickens the tails, keeping the dry attack.
    parallel = np.tanh(kit * 5) * 0.2
    kit = 0.81 * kit + 0.235 * parallel

    # Roll a little weight out of the low mids when the horns are in.
    bass = eq(eq(bass, 93, 0.78, 1.35), 340, 0.82, -1.6)
    bass = ride(bass, {8: 0.55, 9: 0.65, 10: 0.85, 11: 0.46, 16: 0.44})
    piano = eq(eq(piano, 441, 0.89, -1.8), 2420, 0.67, -0.78) * amp(-0.4)
    piano = ride(piano, {1: 0.38, 3: -0.65, 4: -0.45, 5: -0.64, 7: -0.9, 10: 1.3, 11: 0.66, 15: -1.0})
    # Keep the original clav comp behind the section except for its answer.
    clav = filt(clav, [207, 6100], "bandpass") * amp(-3.25)
    clav = ride(clav, {1: 0.72, 10: 2.45, 11: 1.6})
    horns = eq(eq(horns, 1610, 0.69, -2.5), 3550, 0.94, -1.45)
    horns = eq(horns, 510, 0.81, 1.12) * amp(-1.5)
    horns = ride(
        horns,
        {0: 0.7, 1: 1, 2: 1, 3: -0.4, 4: -0.6, 5: -0.25, 7: -0.65, 9: 0.6, 12: 1, 14: 0.7, 15: -1, 16: -0.2},
    )

    room = send(
        horns + 0.67 * piano + 0.17 * clav + 0.11 * bass + 0.24 * kit,
        "01.0s Live Stage-OST.SDIR",
        0.009,
        212,
        8100,
    ) * amp(-11.50)
    x = bass + kit + horns + piano + clav + room
    # Ease the presence peak shared by the snare and trumpet. Shape the arc
    # from the first call to the bridge, the break and the return.
    x = eq(x, 2660, 0.67, -1.18)
    x = ride(
        x,
        {
            0: -0.33,
            1: -0.56,
            2: -0.38,
            3: 0.2,
            4: 0.22,
            5: 0.31,
            6: 0.24,
            7: 0.61,
            8: -0.06,
            9: -0.21,
            10: -0.39,
            11: -0.11,
            12: 0.18,
            13: 0.26,
            14: 0.5,
            15: 0.25,
            16: -0.23,
        },
        110,
    )
    x[-round(0.2 * SR) :] *= np.cos(np.linspace(0, np.pi / 2, round(0.2 * SR)))[:, None] ** 2
    for name, y in locals().copy().items():
        if isinstance(y, np.ndarray):
            print_levels(name, y)
    return x


def glue(mix):
    # Linked bus compressor at about 1.2:1. Average across a full kick cycle,
    # then hold through the note. The rhythmic stops still fall to silence.
    key = filt(mix, 76)
    power = np.mean(key * key, axis=1)
    env = np.maximum(0, smooth(power, 42)) ** 0.5
    env = signal.lfilter([1 - np.exp(-1 / (0.058 * SR))], [1, -np.exp(-1 / (0.058 * SR))], env)
    gr = np.logaddexp(0, (db(env) + 19) / 1.65) * 1.65 * 0.145
    print("Bus reduction dB (median, p95, maximum)", np.round(np.percentile(gr, [50, 95, 100]), 2))
    return mix * amp(0.25 - gr[:, None])


def master(x, gain, ceiling):
    x = x * amp(gain)
    # Brief lookahead, stereo-linked gain. The last two dB of peaks use
    # a soft knee to suppress intersample overs while preserving the snare.
    peak = ndimage.maximum_filter1d(np.max(abs(x), axis=1), round(0.008 * SR))
    excess = np.maximum(db(peak) - ceiling + 0.36, 0)
    gr = smooth(smooth(excess, 3.6), 2.7)
    gr = 0.7 * gr + 0.3 * smooth(ndimage.maximum_filter1d(gr, round(0.032 * SR)), 19)
    x *= amp(-gr[:, None])
    p = amp(ceiling)
    knee = p * 0.78
    x = np.sign(x) * (
        np.minimum(abs(x), knee) + (p - knee) * np.tanh(np.maximum(abs(x) - knee, 0) / (p - knee))
    )
    print("Limiter p99.9, max dB", np.round(np.percentile(gr, [99.9, 100]), 2))
    return x


def render(x):
    wav = HERE / "master.wav"
    ogg = HERE / "music.ogg"
    wavfile.write(wav, SR, x.astype("<f4"))
    subprocess.run(
        FFMPEG
        + [
            "-i",
            str(wav),
            "-c:a",
            "libvorbis",
            "-q:a",
            "8",
            "-metadata",
            "artist=Astra",
            "-metadata",
            "genre=Funk",
            "-metadata",
            "album=Astra Originals",
            "-metadata",
            "track=4",
            "-metadata",
            "title=Pocket Change (Live Mix)",
            str(ogg),
        ],
        check=True,
    )
    p = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-i",
            str(ogg),
            "-af",
            "loudnorm=I=-14.4:TP=-1:LRA=11:print_format=json",
            "-f",
            "null",
            "-",
        ],
        check=True,
        stderr=subprocess.PIPE,
        text=True,
    )
    stats = json.loads(p.stderr[p.stderr.rindex("{") : p.stderr.rindex("}") + 1])
    i, tp, lra = [float(stats[f"input_{k}"]) for k in ("i", "tp", "lra")]
    print(f"Vorbis q8  {i:.2f} LUFS  {tp:.2f} dBTP  LRA {lra:.2f} LU")
    return i, tp


if __name__ == "__main__":
    x = glue(mix())
    gain, ceiling = -0.28, -1.35
    for _ in range(6):
        y = master(x, gain, ceiling)
        i, tp = render(y)
        if abs(i - TARGET) < 0.06 and -1.55 < tp <= -1.04:
            break
        gain += TARGET - i
        ceiling += np.clip(-1.23 - tp, -0.95, 0.8)
        ceiling = min(-0.67, ceiling)
    assert abs(i - TARGET) < 0.18 and tp <= -1.0
    assert decode(HERE / "music.ogg").shape == (N, 2)
    print_levels("Master", y)
