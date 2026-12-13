"""Recurring sixteen-bar theme and its resolution."""

from score import LANES, Score

s = Score()


def play(line, *holds):
    pat = "".join(line.split())
    assert len(pat) == 16
    s.bar(
        " ".join(pat[i : i + 2] for i in range(0, 16, 2)),
        *((ix, int(lane), d) for ix, d in holds for lane in LANES[pat[ix]]),
    )


# The same six-note contour returns when the bass enters and in the last eight seconds.
play("1--2 --3- --4- 3-2-")
play("4--3 --2- --1- 2-3-")
play("A-12 --3- --4- 3-2-")
play("A-43 --1- 4-2- 3142")


def call(glass):
    play("A342 A232 1241 B423" if glass else "A312 A-32 1-4- B-23")


def reply(glass):
    play("A213 A323 4314 B132" if glass else "A243 A-23 4-1- B432")


call(False)
reply(False)
call(False)
play("A243 A-13 4-2- 3---")
# Two audible gate closures then an answer. Let the rolling snare emerge first.
play("A--- --B- ---- 4-3-", (0, 4), (6, 5))
play("A--- --B- ---- 4-2-", (0, 4), (6, 5))
play("A--- --B- ---- 4-3-", (0, 4), (6, 5))
play("1-2- 3-4- 1234 23--")
call(True)
reply(True)
call(True)
play("A243 A-13 4124 B143")
play("A--- ---- ---- ----", (0, 8))
