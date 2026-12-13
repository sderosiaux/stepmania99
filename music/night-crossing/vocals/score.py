"""Night Crossing. The solo line. Harmony is scored separately. All times are in sixteenths."""

import json

from piece import plan

groups = []
notes = []


def section(name, start, end, goal):
    groups.append((name, start, end, goal, []))


def sing(bar, at, *line):
    t = bar * 16 + at
    phrase = []
    for p, d, db in line:
        assert not notes or t >= notes[-1][0] + notes[-1][2]
        notes.append([t, p, d])
        phrase.append((t, p, d, db))
        t += d
    groups[-1][4].append(phrase)


section("distant I", 8, 16, -28)
sing(9, 4, (65, 6, 0), (64, 3, -1), (62, 16, -2))

section("first call", 64, 72, -17.5)
sing(64, 0, (65, 5, -2), (64, 2, -2), (62, 3, -1), (69, 15, 1))
sing(65, 14, (67, 4, -1), (65, 11, 0), (64, 3, -1), (62, 10, -2))
sing(68, 3, (67, 4, -2), (70, 5, -1), (72, 4, 0), (74, 12, 2))
sing(70, 0, (76, 4, 0), (74, 4, 1), (69, 6, 0), (67, 4, -1), (64, 9, -2))

section("distant II", 112, 120, -27)
sing(113, 4, (77, 6, 0), (76, 3, -1), (74, 16, -2))

section("return", 128, 136, -17)
sing(128, 0, (69, 3, -2), (74, 5, 0), (76, 10, 1), (72, 7, -1))
sing(130, 0, (65, 5, -2), (64, 2, -2), (62, 3, -1), (69, 8, 1), (67, 2, -1), (65, 8, -1))
sing(132, 3, (67, 4, -1), (70, 5, 0), (72, 4, 1), (74, 12, 2))
sing(134, 0, (76, 7, 1), (74, 5, 0), (69, 14, -1))

section("flight", 136, 144, -16.5)
sing(136, 0, (77, 5, 1), (76, 2, -1), (74, 3, 0), (69, 12, -1), (70, 3, -2), (74, 5, 0))
sing(138, 0, (72, 8, 0), (69, 6, -1), (67, 3, -2), (65, 8, -3))
sing(
    139, 14, (67, 2, -2), (72, 6, 0), (76, 5, 1), (74, 5, 0), (79, 9, 2), (77, 4, 0), (76, 3, -1), (74, 22, 1)
)

section("answer I", 192, 208, -24)
sing(193, 4, (65, 12, 0), (64, 16, -1), (62, 11, -2))
sing(201, 2, (69, 24, 0), (67, 6, -1), (64, 10, -2))

section("suspension", 208, 212, -17)
sing(208, 0, (77, 5, 1), (76, 2, 0), (74, 3, 0), (69, 12, -1), (70, 3, -2), (74, 5, 0))
sing(210, 0, (72, 8, 0), (69, 6, -1), (67, 3, -2), (65, 10, -2))

section("answer II", 216, 232, -24)
sing(222, 0, (62, 16, 0), (64, 13, -1))
sing(228, 4, (62, 12, -1), (65, 16, 0), (67, 15, 0), (64, 11, -1))

section("distant III", 248, 254, -26)
sing(248, 0, (65, 5, -2), (64, 2, -2), (62, 3, -1), (69, 13, 1), (67, 3, -1), (65, 14, -1))
sing(252, 4, (62, 21, -1))

if __name__ == "__main__":
    with open("voice.json", "w") as out:
        json.dump(notes, out)
    for name, a, b, g, lines in groups:
        print(name)
        for line in lines:
            print(
                " ",
                " ".join(
                    "%d.%02d%s %d%s"
                    % (
                        t // 16,
                        t % 16,
                        plan[t // 16],
                        p,
                        "+" + plan[(t + d - 1) // 16] if t // 16 != (t + d - 1) // 16 else "",
                    )
                    for t, p, d, v in line
                ),
            )
