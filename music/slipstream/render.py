"""Build Slipstream in a working copy. The chart needs only score.py and Python."""

import argparse
import runpy
from pathlib import Path

from score import Score


def chart():
    s = Score()
    # S carries the kick, D+K the backbeat. Keep the three rising stabs and syncopated response.
    call = "C -4 B 41 -3 1 B 3"
    reply = "C 4 B1 -2 4 1 B 3"
    rise = "C 4 B 2 -C -1 B 24"
    high = "C 4 B1 -2 3 14 B A"
    turn = "A -3 2 24 1 14 B 3"
    roll = "A -2 3 1 2 C B1 23"
    for bar in [call, reply, call, rise, call, high, turn, roll]:
        s.bar(bar)
    # Wide lead chords left to decay before the ascending snare pickup.
    s.bar("D - - - - - - -", (0, 2, 12), (0, 4, 12))
    s.bar("C - - - - 1 2 34", (0, 1, 8), (0, 3, 8))
    lift = "C 4 B 2 -C -4 B 4"
    end = "A -2 3 1 2 C B1 -"
    for bar in [call, high, call, lift, turn, end]:
        s.bar(bar)
    s.bar("A - - - - - - -", (0, 1, 9), (0, 4, 9))

    return s


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chart-only", action="store_true", help="Write chart.sm without rendering audio")
    args = parser.parse_args()
    s = chart()

    simfile = s.render(
        title="Slipstream",
        artist="Astra",
        music="music.ogg",
        jacket="jacket.png",
        bpm=172,
        zero=60 / 172,
        level=11,
        preview=(60 / 172, 32 * 60 / 172),
    )
    Path("chart.sm").write_text(simfile, encoding="utf-8")
    if args.chart_only:
        return

    events = runpy.run_path("song.py")["events"]
    attacks = {(bar - 1, tick) for _, bar, tick, *_ in events}
    for i, row in enumerate(s.rows()):
        if "1" in row or "2" in row:
            assert divmod(i, 16) in attacks, f"No instrumental attack at sixteenth {i}"


if __name__ == "__main__":
    main()
