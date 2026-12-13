"""Rebuild Sunshower (Resonance Mix) from the score in a disposable working directory."""

import argparse
import subprocess
import sys
from pathlib import Path


def run(script, cwd="."):
    subprocess.run([sys.executable, script], cwd=cwd, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chart-only", action="store_true", help="Build chart.sm without audio dependencies")
    args = parser.parse_args()
    run("steps.py")
    if args.chart_only:
        return
    Path("project/sun/proto").mkdir(exist_ok=True)
    run("../prototype.py", "project/sun/proto")
    run("project/beat/beat.py")
    run("project/solo/solo.py")
    run("song.py", "project/sun")
    run("strings/strings.py")
    run("guitar/guitar.py")
    run("grand.py")
    run("soundboard.py")
    run("mix.py")
    run("master.py")
    run("check.py")


if __name__ == "__main__":
    main()
