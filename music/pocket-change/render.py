"""Build Pocket Change (Live Mix) in a working copy. The chart needs only score.py and Python."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

from score import Score


def chart():
    s = Score()

    def duo(k, a, b, d):
        return ((k, a, d), (k, b, d))

    call = "A 24 B 34 - A B 12"
    answer = "A 32 41 3 43 21 B 12"
    s.bar(call)
    s.bar(answer)
    s.bar(call)
    s.bar("A 32 41 32 A 23 A2 34")
    # Secondary dominants. Catch the sustained high answers with both hands.
    s.bar("B - A 2C - 43 A 31", *duo(0, 2, 3, 3))
    s.bar("D 12 31 24 B - A2 34", *duo(8, 2, 3, 3))
    s.bar("B 31 B1 34 2A -1 B4 32")
    s.bar("C -A 32 A B -4 14 32")
    # Two stop-time punches, a long answer, then a descending drum fill.
    s.bar("A -B - A - - 3 2", *duo(6, 1, 4, 5))
    s.bar("A -B - A - -3 14 32", *duo(6, 1, 4, 4))
    # Solo bass, then horns hand off to the original phrase.
    s.bar("A 23 A3 24 12 34 B 12")
    s.bar("A 24 B 32 1 23 A 23")
    s.bar(call)
    s.bar("A 32 41 3 1 23 14 32")
    s.bar("A 24 B 34 2 A 43 21")
    s.bar("B 1D -3 A B - - B", *duo(8, 2, 3, 4))
    s.bar("A - - - - - - -", *duo(0, 1, 4, 6))

    return s


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chart-only", action="store_true", help="Write chart.sm without rendering audio")
    args = parser.parse_args()
    s = chart()

    simfile = s.render(
        title="Pocket Change",
        artist="Astra",
        music="music.ogg",
        jacket="jacket.png",
        bpm=125,
        zero=0.12,
        level=11,
        preview=(0.09, 15.36),
    )
    # The shared writer has no subtitle field.
    simfile = simfile.replace("#ARTIST:", "#SUBTITLE:(Live Mix);\n#ARTIST:", 1)
    Path("chart.sm").write_text(simfile, encoding="utf-8")
    if args.chart_only:
        return

    # Separate processes release the sample maps and stem buffers between instruments.
    subprocess.run([sys.executable, "arrangement.py"], check=True)
    events = json.loads(Path("events.json").read_text())
    attacks = {(e["bar"], e["tick"]) for e in events}
    for i, row in enumerate(s.rows()):
        if "1" in row or "2" in row:
            assert divmod(i, 16) in attacks, f"No instrumental attack at sixteenth {i}"

    for part in ("drums", "piano", "horns", "bass", "mix", "verify"):
        subprocess.run([sys.executable, f"{part}.py"], check=True)


if __name__ == "__main__":
    main()
