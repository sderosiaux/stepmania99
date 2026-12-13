"""Check bass timing and intonation, master length, stop-time gaps and Vorbis levels."""

import json
import subprocess
from pathlib import Path

import numpy as np
from bass import HERE, SR, N, rms, tuning
from mix import TARGET, db, decode, read
from scipy import ndimage, signal


def check_notes(path):
    notes = [e for e in json.loads(path.read_text()) if e["track"] == "bass"]
    assert len(notes) == 139
    x = read(HERE / "bass.wav")
    assert (x[:, 0] == x[:, 1]).all()
    x = x[:, 0]
    offsets, cents, slides = [], [], []
    for e in notes:
        m, d = e["midi"], e["gateSec"]
        t0 = round(e["at"] * SR)
        y = x[t0 - round(0.007 * SR) : t0 + round(d * SR)]
        env = ndimage.uniform_filter1d(y * y, 85)
        above = env > 0.07 * env.max()
        # A preceding sixteenth can still ring at the window's left edge.
        # Require a fresh upward crossing, close to the intended attack.
        edges = np.flatnonzero(np.diff(above.astype(int)) == 1) + 1
        assert len(edges) > 0 and rms(y) > 0.071
        offsets.append(min(edges / SR - 0.007, key=abs) * 1000)
        err = tuning(x[t0:], m, min(0.4, d - 0.015))
        (slides if e.get("slide") else cents).append(err)
    worst = max(abs(np.array(offsets)))
    print(f"{len(notes)} bass notes, max onset deviation {worst:.3f} ms")
    print(
        "Pitch deviation in cents, straight notes (median absolute / max absolute), scoops",
        np.median(np.abs(cents)),
        max(np.abs(cents)),
        slides,
    )
    assert worst < 1.25 and len(slides) == 6
    assert max(np.abs(cents)) < 14 and max(np.abs(slides)) < 24


def check_master():
    wav = read(HERE / "master.wav")
    path = HERE / "music.ogg"
    info = json.loads(
        subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)])
    )
    (stream,) = info["streams"]
    assert (stream["codec_name"], stream["sample_rate"], stream["channels"], stream["duration_ts"]) == (
        "vorbis",
        str(SR),
        2,
        N,
    )
    ogg = decode(path)
    assert ogg.shape == wav.shape == (N, 2)
    assert np.max(np.abs(ogg)) < 1.0 and np.max(np.abs(wav)) < 1.0
    assert np.corrcoef(wav.ravel(), ogg.ravel())[0, 1] > 0.995
    print("Decoded", stream["codec_name"], ogg.shape, stream["sample_rate"], "Hz", N / SR, "s")
    assert db(rms(ogg[: round(0.09 * SR)])) < -72
    assert db(rms(ogg[-round(0.04 * SR) :])) < -68
    for bar, first, end in [(8, 2.3, 2.92), (9, 2.3, 2.92), (15, 12.9, 13.8)]:
        gap = ogg[round((1 + bar * 16 + first) * 0.12 * SR) : round((1 + bar * 16 + end) * 0.12 * SR)]
        print(f"Bar {bar + 1} rest {db(rms(gap)):.1f} dBFS")
        assert db(rms(gap)) < -34
    ff = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-i",
            str(path),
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
    stats = json.loads(ff.stderr[ff.stderr.rindex("{") : ff.stderr.rindex("}") + 1])
    i, tp, lra = [float(stats[f"input_{key}"]) for key in ("i", "tp", "lra")]
    direct = db(np.max(abs(signal.resample_poly(ogg, 4, 1, axis=0))))
    print(f"{i:.2f} LUFS, {tp:.2f} dBTP, LRA {lra:.2f} LU, 4x peak {direct:.2f} dBFS")
    assert abs(i - TARGET) <= 0.18 and max(tp, direct) <= -1


if __name__ == "__main__":
    src = Path("events.json")
    check_notes(src)
    check_master()
