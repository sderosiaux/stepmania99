"""Night Crossing • SDKL. Each space separates quarter notes. Tuples hold all notes at the specified tick for the given duration."""

from pathlib import Path
import json
from score import Score, LANES
from piece import A, H, refrain

root = Path(__file__).resolve().parent
s = Score()


def bar(line, *holds):
    parts = line.split()
    assert len(parts) == 4 and all(len(p) == 4 for p in parts), (len(s.bars), line)
    pattern = "".join(parts)
    notes = []
    for t, d in holds:
        assert pattern[t] != "-"
        notes.extend((t, int(k), d) for k in LANES[pattern[t]])
    s.bar(" ".join(pattern[j : j + 2] for j in range(0, 16, 2)), *notes)


def at(b):
    assert len(s.bars) == b, (b, len(s.bars))


# Beacon. K D S L returns in the upper register and again when the singer takes the line.
def beacon(chord=False):
    bar(("C" if chord else "3") + "--- -2-1 --4- ----", (10, 7))


def intro():
    beacon()
    bar("---- 3--- ---1 ----", (4, 6))
    bar("2--- --4- -2-- ----", (9, 8))
    bar("---- 2--- --1- ----", (4, 5))
    beacon()
    bar("---- 4--- --3- -2--", (4, 5))
    bar("1--- ---3 --4- ----", (10, 6))
    bar("---- 2--- ---- 1---", (4, 7))
    beacon(True)
    bar("---- 3--- --2- -1--", (13, 15))
    bar("2--- ---3 --4- ----", (10, 6))
    bar("---- 3--- --1- ----", (4, 4))
    beacon(True)
    bar("---- 3--- --2- ----", (10, 5))
    bar("1--- ---2 --4- ----", (10, 6))
    bar("---- 3--- ---- 2---", (4, 6))


# Pluck on 0,3,6. Add the snare, then the bass answering each kick in threes.
pluck = [
    "1--3 2-4- 1--3 2-4-",
    "1--3 2-4- 1--3 2-4-",
    "1--3 2-4- 1--3 2-4-",
    "1--3 2-4- 1--4 2-3-",
    "1-23 D-3- 1-23 D-3-",
    "1-23 D-3- 1-23 D-3-",
    "1-23 D-3- 1-23 D-3-",
    "1-23 D-3- 1-24 B-4-",
    "A-23 D-3- 1423 D-3-",
    "1423 D-3- 1423 D-3-",
    "1423 D-3- 1423 D-3-",
    "1423 D-3- 1324 B-43",
    "A-23 D13- 1423 D13-",
    "1423 D13- 1423 D13-",
    "1423 D13- 1423 D13-",
    "1423 D13- 1423 4132",
]
# The high pluck and open hats ride over two interlocking four-note rolls.
_pulse = [
    "A-23 D13- 1423 D134",
    "1423 D134 1423 D13-",
    "1423 D13- 1423 D134",
    "1423 D134 1324 B143",
    "A-24 B134 1324 B13-",
    "3124 B143 2134 B142",
    "3124 B143 2134 B142",
    "3124 B13- 1324 B-13",
    "A-23 D134 1423 D134",
    "1423 D134 1423 D13-",
    "1423 D134 1423 D134",
    "1423 D13- 1324 B-4-",
    "A-24 B134 1324 B13-",
    "3124 B143 2134 B142",
    "3124 B143 2134 B142",
    "3124 B13- 1324 3123",
]
# A. S D K L climb on 0/3/5/7. Descending K D response turns up on the third call.
tease = [
    "A-32 4314 2-31 D-3-",
    "1423 D134 1423 D13-",
    "A-32 4314 2-31 D-3-",
    "1423 D134 1423 D13-",
    "A-32 4314 2-31 D-3-",
    "1423 D134 1423 D13-",
    "A-32 4314 2-31 D-3-",
    "1423 D134 1423 4132",
    "A-32 4314 2-41 B-2-",
    "C-42 3-2- 4-13 42-3",
    "A-32 4314 2-41 B-2-",
    "D-31 4-32 A-42 C-2-",
    "A-32 4314 2-31 D-3-",
    "A-31 B-42 1-43 D-1-",
    "A-32 4314 2-31 4-2-",
    "B-41 3-1- 4-32 -41-",
]
a_stream = [
    "A-32 4314 2314 C-24",
    "C241 3421 4312 324-",
    "A-32 4314 2314 C-23",
    "D132 4132 A324 C24-",
    "A-32 4314 2313 D-32",
    "A321 B412 3413 D-13",
    "A-32 4314 2314 C-24",
    "B413 2413 4132 1412",
]
# H. K D S L / K D S D K. The answer broadens, then turns up to L in bar 12.
h_stream = [
    "C421 4231 43D1 3424",
    "1431 B413 A324 B134",
    "C241 3241 2342 C-24",
    "B413 2413 2413 4214",
    "C421 4231 43D1 3424",
    "1431 B413 A324 C241",
    "D132 4132 4213 A324",
    "B413 2413 1432 4132",
    "C421 4231 43D1 3421",
    "2342 C423 D132 A32-",
    "D132 4132 4132 C42-",
    "A324 1324 C412 A31-",
    "A324 1243 13D1 3421",
    "2342 C423 D132 A32-",
    "B413 2431 2412 C424",
    "B413 2431 4232 A32-",
]


def gate():
    for j in range(4):
        bar("A--- ---B ---- 4-2-" if j < 2 else "C--- ---D ---- 3-1-", (0, 5), (7, 4))


def build(b):
    at(b)
    if b == 76:
        bar("A--- B--- A--- B---")
        bar("1-3- 2-4- 1-3- 2-4-")
    if b == 172:
        bar("A-3- 2-4- 1-3- 2-4-")
        bar("1-3- 2-4- 1324 2413")
    if b == 212:
        bar("A--- 3--B --4- 2-3-")
        bar("1-3- 2-4- 132- 4132")
    bar("1342 1342 1324 1323")
    bar("A--B --C- ---- ----" if b == 172 else "A--- ---- ---- ----")


# Vocal lines relax into long single gestures, leaving room for the piano's replies.
def first_voice():
    bar("3--- -2-1 --4- ----", (10, 14))
    bar("---- ---2 --1- --4-")
    bar("--3- ---- ---- -2--", (2, 10))
    bar("1--- ---4 --3- ----", (0, 9), (10, 5))
    bar("---1 ---2 ---- 3---", (7, 4))
    bar("4--- ---2 --1- ----", (0, 10))
    bar("4--- 3--- 2--- --1-", (8, 5))
    bar("--2- ---4 --3- ----", (10, 5))


def reply():
    bar("--3- ---- 2--4 --2-")


def solo():
    beacon()
    bar("---4 ---3 --2- --1-")
    bar("1--- --2- -3-- 4---", (12, 4))
    bar("---3 ---2 ---- 1---", (7, 4))
    bar("3--- -2-1 --4- ----", (10, 6))
    bar("--4- -3-- --2- -1--", (5, 4))
    bar("1--- ---- 2--3 --4-", (0, 7))
    bar("3--- ---- 2--- -1--", (0, 7))


def suspension(late=False):
    bar("4--- -3-2 --1- ----", (10, 11))
    if late:
        bar("---- --2- -4-- 3---")
    else:
        bar("---- --2- -4-- ----", (9, 4))
    bar("4--- ---- 3--- --2-", (0, 7), (8, 5))
    if late:
        bar("-1-- ---- -2-- 3---", (1, 8))
    else:
        bar("-1-- ---- ---- --2-", (1, 7))


def bridge():
    bar("1--2 ---- 4--- ----", (8, 9))
    reply()
    beacon()
    bar("--3- 2--- 2--4 --2-")
    bar("---1 ---2 ---- 3---", (7, 4))
    bar("4--- ---- 2--4 --2-", (0, 7))
    bar("4--- ---3 ---- 1---", (0, 6), (12, 11))
    bar("---- ---- 2--4 --2-")
    suspension()
    bar("2--- --4- ---3 ----", (0, 5))
    bar("4--- ---- -3-- -2--", (0, 8))
    bar("1--- ---- ---- ----", (0, 20))
    bar("---- --1- -2-- 3-4-")


def descent():
    bar("C-4- 12-1 3-4- 1-2-")
    bar("1-4- B-1- 4-23 41--")
    bar("2-4- 1-4- 32-- 4-1-")
    bar("3-4- 2-3- 4-1- 3-2-")
    bar("C--- 42-1 3-4- 1---")
    bar("1-3- 4--2 4--- 3---")
    bar("1--- 2--3 1-4- 2---")
    bar("C--- ---- ---- ----", (0, 7))


def quiet_h(saw):
    if saw:
        bar("C--- -2-1 --D- ----", (0, 4), (10, 7))
    else:
        beacon(True)
    bar("--3- 2--- 1--- 2-3-")
    bar(("C" if saw else "3") + "--- --4- -3-- 1---", (0, 5))
    bar(("D" if saw else "2") + "--- ---- --1- -2--", (0, 9))
    if saw:
        bar("C--- -2-1 --D- ----", (0, 4), (10, 7))
    else:
        beacon(True)
    bar("--3- 2--- 1--- 3-4-")
    bar(("D" if saw else "4") + "--- --3- -2-- 1---", (0, 5))
    bar(("B" if saw else "2") + "--- ---- 1--2 --3-", (0, 7))


def soaring():
    bar("C--- 42-1 --D- ----", (10, 6))
    bar("--4- C--- 2--- 1-2-")
    bar("D--- 1-3- -1-- 3-2-")
    bar("A--- 2--4 3--2 --1-")
    bar("A--- 42-3 --D- 3---")
    bar("--4- C-1- 2--3 A-2-")
    bar("B--1 4-3- 14-2 C-2-")
    bar("B-4- 3-41 32-4 C---")


def coda():
    # 240–247. First the rolling bass recedes, then hats and kick vanish beneath the piano.
    bar("C-43 42-1 3-41 B-4-")
    bar("1-24 C-2- 4-31 D-3-")
    bar("B-13 2-41 32-- 4-1-")
    bar("3-4- 2-3- 4-1- 3-2-")
    bar("C--- 42-1 3-4- 1---")
    bar("1--- 4--- 2-3- 42--")
    bar("1--- 2--3 1-4- 2---")
    bar("4--- 2--- ---- 1---", (4, 7))
    bar("C--- -2-1 --4- ----", (10, 10))
    bar("---- 3--2 -41- ----", (10, 11))
    bar("4--- --3- -1-- 3---")
    bar("3--- --2- --1- ----", (10, 4))
    bar("4--- 13-2 --4- ----", (4, 19), (10, 7))
    bar("---- 3--- --1- ----", (4, 5))
    bar("2--- --4- --1- ----", (10, 4))
    bar("A--- ---- ---- ----", (0, 15))


def phrase(bars):
    for p in bars:
        bar(p)


def drop_a(full=False, alt=False):
    for j, p in enumerate(a_stream):
        if j == 3 and alt:
            p = "D132 4132 4123 4132"
        if not full:
            p = "".join(
                "-"
                if i
                in [
                    [1, 2, 11],
                    [3, 7, 11, 15],
                    [1, 2, 11],
                    [5, 9, 15],
                    [1, 2, 11],
                    [3, 9, 15],
                    [1, 2, 11],
                    [5, 9],
                ][j]
                else x
                for i, x in enumerate(p.replace(" ", ""))
            )
            p = " ".join(p[k : k + 4] for k in [0, 4, 8, 12])
        bar(p)


def drop_h(b, count=16):
    at(b)
    for j, p in enumerate(h_stream[:count]):
        if j in (3, 11) and b in (96, 176, 192):
            if j == 3:
                bar("B--- 4-1- 2413 4214", (0, 3))
                continue
            if j == 11:
                bar("A--- 2-4- C412 A312", (0, 3))
                continue
        if j == 7 and b == 96:
            p = "B-1- 4-3- 1432 4132"
        if b == 176 and j == 6:
            p = "D-32 4132 4213 A-24"
        if j == 15:
            p = "B413 2431 4232 A324" if b != 216 else "B413 2431 4232 A323"
        if j == 15 and b == 192:
            p = "B-1- 4-31 4232 A323"
        if b == 192 and j in (1, 2):
            # The three vocal entries double a closing descent across these downbeats.
            p = "1431 B--- A324 B134" if j == 1 else "C--- 4241 2342 C-24"
            bar(p, (4 if j == 1 else 0, 3))
            continue
        if b == 192 and j == 7:
            p = "B-1- 4-3- 1432 4132"
        if b == 192 and j == 9:
            p = "2-42 C423 D132 A32-"
        if b == 192 and j == 10:
            p = "D132 4132 41D- C42-"
        if b == 216 and j == 11:
            p = "A324 1324 C412 A312"
        if b == 216 and j == 6:
            bar("D--- 3132 4213 A324", (0, 3))
            continue
        if b == 216 and j == 12:
            p = "A324 C243 13D1 3421"
        if b == 216 and j == 13:
            p = "D342 C423 D132 A32-"
        bar(p)


def make():
    intro()
    at(16)
    phrase(pluck + _pulse + tease)
    at(64)
    first_voice()
    gate()
    build(76)
    drop_a()
    drop_a(True)
    drop_h(96, 8)
    drop_a(True, True)
    at(112)
    descent()
    solo()
    bridge()
    at(144)
    quiet_h(False)
    quiet_h(True)
    soaring()
    gate()
    build(172)
    drop_h(176)
    drop_h(192)
    suspension(True)
    build(212)
    drop_h(216)
    phrase(_pulse[:7] + ["3124 B13- 1324 B-1-"])
    at(240)
    coda()
    at(256)


a_keys = ["123432", "3212", "123432", "4313", "123443", "43221", "12342", "2134"]
h_keys = [
    "3214",
    "32123",
    "3431",
    "212",
    "3214",
    "32134",
    "4321",
    "2123",
    "3214",
    "43212",
    "4313",
    "4321",
    "1234",
    "43212",
    "2343",
    "2121",
]


def checks(chart_only=False):
    notes = [LANES[ch] for p, _ in s.bars for ch in p]
    pressed = {t for t, keys in enumerate(notes) if keys}
    if not chart_only:
        audible = set()
        for name in [
            "melody.json",
            "vocals/voice.json",
            "drums/hits.json",
            "pattern.json",
            "performance.json",
        ]:
            rows = json.loads((root / name).read_text())
            audible.update(t for t, *_ in rows)
            if name == "performance.json":
                continue
            if name == "drums/hits.json":
                rows = [r for r in rows if r[1] in ("kick", "tom", "snare")]
            if name == "pattern.json":
                rows = [r for r in rows if r[1] == "lead"]
            missing = {t for t, *_ in rows} - pressed
            assert not missing, (name, [divmod(t, 16) for t in sorted(missing)])
            print(name, len(rows), "attacks matched")
        assert pressed <= audible, sorted(pressed - audible)
    anchors = 0
    for start, count, mel, keys in [
        (48, 16, A, a_keys),
        (80, 16, A, a_keys),
        (104, 8, A, a_keys),
        (96, 8, H, h_keys),
        (144, 8, H, h_keys),
        (152, 16, H, h_keys),
        (176, 32, H, h_keys),
        (216, 16, H, h_keys),
    ]:
        for j in range(count):
            b = start + j
            line = refrain(b) if b >= 152 else mel[j % len(mel)]
            if b < 56:
                line = [] if b % 2 else line[:4]
            k = keys[j % len(mel)]
            if b == 107:
                line, k = [(0,), (6,), (10,)], "432"
            for a, r in zip(line, k):
                assert r in notes[b * 16 + a[0]], ("anchor", b, a[0], r, notes[b * 16 + a[0]])
                anchors += 1
    print(anchors, "melodic anchors verified")
    for t, n in enumerate(notes):
        assert not t or set(n).isdisjoint(notes[t - 1]), ("jack", divmod(t, 16))
        if t < 3:
            continue
        for hand in ["12", "34"]:
            assert any(set(hand).isdisjoint(keys) for keys in notes[t - 3 : t + 1]), (
                "hand",
                divmod(t, 16),
                hand,
            )
    for i, (p, h) in enumerate(s.bars):
        for t, k, d in h:
            after = i * 16 + t + d + 1
            assert after >= len(notes) or str(k) not in notes[after], ("release", i, t, k, d)
    peak = max(sum(map(len, notes[i : i + 90])) for i in range(len(notes)))
    assert 100 <= peak <= 110, peak
    print(sum(map(len, notes)), "keys,", peak / 10, "keys/s peak over 10s")


def write_chart(title, chart_only):
    make()
    checks(chart_only)
    simfile = s.render(
        title=title,
        artist="Astra",
        music="music.ogg",
        jacket="jacket.png",
        bpm=135,
        zero=8 / 9,
        level=11,
        preview=(310.2, 19),
    )
    (root / "chart.sm").write_text(simfile, encoding="utf-8")
