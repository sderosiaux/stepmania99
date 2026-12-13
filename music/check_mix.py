"""Compare an approved Astra song folder with a release candidate without modifying either."""

import argparse
import json
from pathlib import Path
import re
import subprocess


def decoded_audio(path):
    """Compare audio at native rate. Ogg serial numbers and release tags can differ."""
    info = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=sample_rate,channels",
            "-of",
            "json",
            path,
        ]
    )
    stream = json.loads(info)["streams"][0]
    digest = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-xerror",
            "-i",
            path,
            "-map",
            "0:a:0",
            "-c:a",
            "pcm_f32le",
            "-f",
            "hash",
            "-hash",
            "sha256",
            "-",
        ],
        text=True,
    ).strip()
    return int(stream["sample_rate"]), stream["channels"], digest


def chart(folder):
    """The Lab name may include a version suffix. All timing and note data must match."""
    paths = list(folder.glob("*.sm"))
    if len(paths) != 1:
        raise ValueError(f"{folder} must contain one .sm file, found {len(paths)}")
    data = paths[0].read_text(encoding="utf-8")
    if "#MUSIC:music.ogg;" not in data or "#NOTES:" not in data:
        raise ValueError(f"{paths[0]} must reference music.ogg and include a chart")
    return re.sub(r"^#TITLE:[^;\n]*;", "#TITLE:;", data, count=1, flags=re.MULTILINE)


def compare(approved, candidate):
    if approved.resolve() == candidate.resolve():
        raise ValueError("Choose two distinct song folders")
    if chart(approved) != chart(candidate):
        raise ValueError("Charts differ beyond #TITLE. Check timing, credit, preview and notes.")
    audio = decoded_audio(approved / "music.ogg")
    if audio != decoded_audio(candidate / "music.ogg"):
        raise ValueError("Audio differs. Check the selected arrangement, sample banks and encoder.")
    return audio


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("approved", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        rate, channels, digest = compare(args.approved, args.candidate)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"{exc}\n")
    print(f"Chart and decoded audio match ({rate} Hz, {channels} channels). {digest}")
