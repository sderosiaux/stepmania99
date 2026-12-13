"""The two arrangements share one chart and differ in their instruments."""

import argparse
from pathlib import Path
import subprocess
import sys

import steps


def run(name):
    script = Path(name)
    subprocess.run([sys.executable, script.name], cwd=script.parent, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chart-only", action="store_true")
    args = parser.parse_args()
    second = Path("performance.py").exists()
    if not args.chart_only:
        run("drums/drums.py")
        run("strings/strings.py")
        run("vocals/vocal.py")
        if second:
            run("vocals/harmony.py")
        run("vocals/verify.py")
        run("grand.py")
        run("soundboard.py")
        run("synth.py")
        if second:
            run("strings/verify.py")
            run("performance.py")
        run("atmosphere.py")
        run("mix.py")
        run("master.py")
        if second:
            run("tests.py")
    steps.write_chart("Night Crossing (V2)" if second else "Night Crossing", args.chart_only)


if __name__ == "__main__":
    main()
