"""Build What Remains, the published second arrangement, in the staging directory.

The chart reads drum events generated directly from the percussion part. In
chart-only mode it needs no sample banks, native toolchain or Python packages.
"""

import argparse
import subprocess
import sys
from pathlib import Path


def run(script, *args):
    path = Path(__file__).resolve().parent / script
    subprocess.run([sys.executable, path.name, *args], cwd=path.parent, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chart-only", action="store_true")
    args = parser.parse_args()

    if args.chart_only:
        run("drums/part.py")
        run("steps.py")
        return

    run("drums/drums.py")
    run("strings/strings.py")
    run("strings/verify.py")
    run("acoustic/piano.py")
    run("acoustic/verify.py")
    run("synth.py")
    run("performance.py")
    run("choir.py")
    run("atmosphere.py")
    run("mix.py")
    run("master.py")
    run("steps.py")
    run("tests.py")


if __name__ == "__main__":
    main()
