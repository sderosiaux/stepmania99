# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy", "soundfile"]
# ///
"""Rebuild an Astra arrangement or just its StepMania chart, outside the pack."""

import argparse
from importlib.util import find_spec
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from typing import NamedTuple

HERE = Path(__file__).resolve().parent
ENGINE = HERE / "engine"
SCORE = HERE.parent / "skills/stepmania-stepper/scripts/score.py"


class Arrangement(NamedTuple):
    title: str
    # Later source directories replace individual files in earlier ones.
    layers: tuple[str, ...]


NIGHT_V2 = Arrangement("Night Crossing", ("night-crossing", "night-crossing-v2"))
RELEASES = {
    "night-crossing": NIGHT_V2,
    "what-remains": Arrangement("What Remains", ("what-remains",)),
    "sunshower": Arrangement("Sunshower", ("sunshower",)),
    "pocket-change": Arrangement("Pocket Change", ("pocket-change",)),
    "slipstream": Arrangement("Slipstream", ("slipstream",)),
}
ARCHIVE = {"night-crossing-v1": Arrangement("Night Crossing", ("night-crossing",))}
# Keep explicit version commands working. "all" renders each arrangement once.
SONGS = {**RELEASES, **ARCHIVE, "night-crossing-v2": NIGHT_V2}


def stage(source, work):
    """Overlay only source files, keeping stems and local banks out of the work tree."""
    for path in source.rglob("*"):
        if path.suffix in {".py", ".cpp", ".json"} and path.is_file():
            destination = work / path.relative_to(source)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, destination)


def check_audio_requirements(song):
    """Fail before downloading an archive or spending minutes mixing an unexportable track."""
    tools = ["ffmpeg", "node", "rsvg-convert"]
    if song == "pocket-change":
        tools.append("ffprobe")
    if song in {"night-crossing-v2", "what-remains"}:
        tools.append("clang++")
    missing = [tool for tool in tools if not shutil.which(tool)]
    if missing:
        raise SystemExit("Missing audio or cover tools: " + ", ".join(missing))
    packages = ["numpy", "scipy"]
    if song not in {"slipstream", "pocket-change"}:
        packages.append("soundfile")
    missing = [package for package in packages if find_spec(package) is None]
    if missing:
        raise SystemExit(f"Missing {', '.join(missing)}. Try uv run music/render.py {song}")
    if song != "slipstream":
        libraries = [
            "/Library/Application Support/Logic/EXS Factory Samples",
            "/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files",
            "/Library/Audio/Impulse Responses/Apple",
        ]
        if song in {"night-crossing", "night-crossing-v2", "what-remains"}:
            libraries.append("/Library/Application Support/Logic/Alchemy Samples")
        for path in libraries:
            if not Path(path).is_dir():
                raise SystemExit(
                    f"{song} needs the local sound library at {path}. Use --chart-only to skip audio."
                )


def instruments(song, work, cache):
    if song in {"sunshower", "pocket-change"}:
        shutil.copyfile(ENGINE / "steinway.py", work / "steinway.py")
    if song in {"pocket-change", "slipstream"}:
        return
    sounds = cache / "sounds"
    if not (sounds / "SalamanderGrandPiano-SFZ+FLAC-V3+20200602/samples/C4v6.flac").is_file():
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run([sys.executable, ENGINE / "samples.py"], cwd=cache, check=True)
    (work / "sounds").symlink_to(sounds, target_is_directory=True)

    if song in {"night-crossing-v2", "what-remains"}:
        for name in ("instrument.py", "reeds.cpp"):
            shutil.copyfile(ENGINE / name, work / name)
        stage(ENGINE / "strings", work / "strings")
        takes = cache / "takes"
        takes.mkdir(exist_ok=True)
        (work / "strings/takes").symlink_to(takes, target_is_directory=True)


def render(song, args):
    title, layers = SONGS[song]
    source = layers[-1]
    print(f"Rendering {title} ({' + '.join(layers)})", flush=True)
    with TemporaryDirectory(prefix=f"astra-{song}-") as folder:
        work = Path(folder)
        for layer in layers:
            stage(HERE / layer, work)
        shutil.copyfile(SCORE, work / "score.py")
        files = {"chart.sm": "song.sm"}
        if args.chart_only:
            command = [sys.executable, "-S", "render.py", "--chart-only"]
        else:
            check_audio_requirements(source)
            command = [sys.executable, "render.py"]
            instruments(source, work, args.cache.expanduser().resolve())
            files["music.ogg"] = "music.ogg"

        env = dict(
            os.environ,
            PYTHONOPTIMIZE="0",
            PYTHONPATH=str(work),
            PYTHONDONTWRITEBYTECODE="1",
            SALAMANDER=str(work / "sounds"),
        )
        subprocess.run(command, cwd=work, env=env, check=True)
        if not args.chart_only:
            subprocess.run(["node", ENGINE / "jacket.mjs", source], cwd=work, check=True)
            files["jacket.png"] = "jacket.png"
            if args.master:
                files["master.wav"] = "master.wav"

        dest = args.output.expanduser() / song
        dest.mkdir(parents=True, exist_ok=True)
        for src, filename in files.items():
            shutil.copyfile(work / src, dest / filename)
        print(f"Wrote {dest}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("song", choices=[*SONGS, "all"])
    parser.add_argument(
        "--output", type=Path, default=HERE / "out", help="Parent of the generated song folders"
    )
    parser.add_argument(
        "--cache", type=Path, default=Path.home() / ".cache/stepmania99", help="Downloaded sample banks"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--chart-only", action="store_true", help="Write just song.sm using standard Python")
    mode.add_argument("--master", action="store_true", help="Also keep the uncompressed master.wav")
    args = parser.parse_args()
    for song in [*RELEASES, *ARCHIVE] if args.song == "all" else [args.song]:
        render(song, args)


if __name__ == "__main__":
    main()
