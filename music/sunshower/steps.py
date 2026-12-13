"""Sunshower (Resonance Mix), keyboard Hard 11, SDKL.
Four groups of four sixteenths per line, one bar per play(). A = SL, B = DK.
Holds in ticks apply to the whole chord. Chart and arrangement share bar zero.
"""

from pathlib import Path

from score import LANES, Score

from hook import s as hook_score
from solo_score import steps as solo_steps

hook = hook_score.bars
s = Score()


def play(line, *holds):
    pat = "".join(line.split())
    assert len(pat) == 16, (len(s.bars), line)
    s.bar(
        " ".join(pat[k : k + 2] for k in range(0, 16, 2)),
        *((i, int(lane), d) for i, d in holds for lane in LANES[pat[i]]),
    )


def section(m):
    assert len(s.bars) == m, (len(s.bars), m)


# The piano gives us the first half of the question, then only the end of the reply.
for warm in (False, True):
    play(("A" if warm else "1") + "--2 --3- ---- ----", (6, 3))
    play("---- ---- --1- 2-3-")
    play(("A" if warm else "1") + "--- ---- --2- ----", (0, 7), (10, 4))
    play("---3 ---- --1- ----" if not warm else "---3 ---- --2- ----", (3, 5))

# Pickup at tick 3 belongs to the arp. First let it go across the snare.
section(8)
play("A--2 --3- 1-4- 2-3-")
play("1--2 --4- 1-3- 2-4-")
play("A-32 1-3- 1-4- 2-3-")
play("1-32 1-4- 2-3- 1-2-")
play("A-31 B-4- 1-3- B-4-")
play("1-31 B-4- 1-3- B-4-")
play("A-31 B-4- 1-3- B-4-")
play("1-31 B-4- 2-3- 1423")


# The glass synth climbs on 0,6,10. Its three landing keys survive the extra hats.
def prism(full, outro=False):
    for j in range(8):
        if full and not (outro and j >= 4):
            if j % 4 in (0, 2):
                play("A-32 1423 1241 B-13")
            elif j % 4 == 1:
                play("A231 4-23 1241 B-42")
            elif j == 3:
                play("A312 4-23 2142 3142")
            else:
                play("A312 4-23 2143 1243")
        elif j % 2 == 0:
            play("A-32 1-23 1-4- B-43" if j >= 4 else "A-32 1-2- 134- B-4-")
        elif j == 7:
            play("1-32 4-2- 1-42 3413" if not outro else "1-32 4-2- 1-4- B413")
        elif j % 4 == 1:
            play("1-32 4-23 1-4- B-43" if j >= 4 else "1-32 4-2- 134- B-4-")
        else:
            play("1-32 4-2- 134- B-12")


section(16)
prism(False)
prism(True)


# B. The first ascent S D K L stretches over ticks 0 6 9 11.
# K D S D turns into K D K L the second time. D S D on the weak
# sixteenths leads up to K in bar three. Keep each finger in all six statements.
def answer(start):
    section(start)
    light = start == 32
    doubled = start == 40
    rolling = start == 72
    bright = start >= 80
    last = start == 184
    for repeat in (False, True):
        if light:
            play("A--- 3-2- 13-4 ----", (0, 4), (11, 4))
        elif doubled:
            play("A-32 142- 13-4 B-1-")
        elif rolling:
            play("A312 A321 2324 B-13")
        elif bright:
            play("A324 1324 1324 B413")
        else:
            play("A-32 142- 1324 B-13")

        if not repeat:
            if light:
                play("1-3- 42-- 3-1- B-4-")
            elif doubled:
                play("1-32 4B-4 3214 B-4-")
            elif bright:
                play("A234 1234 3214 B41-")
            elif rolling:
                play("A231 4234 3214 B-14")
            else:
                play("A-31 42-4 3214 B-1-")

            if light:
                play("3--- --42 -1-2 3-1-", (0, 5))
            elif doubled:
                play("B-14 3-42 3142 3-1-")
            elif bright:
                play("B413 1242 3142 3413")
            elif rolling:
                play("B412 A342 3142 3-1-")
            else:
                play("B-14 3-42 3142 3-13")

            if light:
                play("4-1- 3-2- 4-1- --43", (10, 3))
            elif doubled:
                play("A-12 342- 431- B-43")
            elif bright:
                play("A231 3424 2314 B-42")
            elif rolling:
                play("A231 3424 231- --3-", (10, 3))
            else:
                play("A-12 342- 431- 4232")
        else:
            if light:
                play("1-3- 42-- 1-3- 4---")
            elif doubled:
                play("1-32 4B-4 1232 A-2-")
            elif bright:
                play("A234 1234 1232 A23-")
            elif rolling:
                play("A231 4234 1232 A-32")
            else:
                play("A-31 42-4 1232 A-2-")

            if light:
                play("4--- 1-3- 42-1 ----", (0, 4), (11, 3))
            elif doubled:
                play("4-23 413- 42-1 B-4-")
            elif bright:
                play("A231 4231 4231 B142")
            elif rolling:
                play("A243 A231 4231 B-42")
            else:
                play("4-23 413- 4231 B-42")

            if light:
                play("1-4- 2-34 1324 3-12")
            elif doubled:
                play("A-34 213- 4123 1423")
            elif last:
                play("A341 2134 1324 B143")
            elif bright:
                play("A324 2134 1321 4-2-")
            elif rolling:
                play("A341 2134 1324 1323")
            else:
                play("A-34 213- 4123 1423")


answer(32)
answer(40)

# A high suspended voice descends against the motor rhythm. Release the
# sixteenths as the bass thins. Freeze both chords where the gate takes over.
section(48)
for j in range(2):
    play("A213 4-32 143- B-42")
    play("4-12 4-32 143- B413")
for j in range(2):
    play("4--- --3- 1-2- B-4-", (0, 5))
    play("A--- --3- --2- ----", (0, 5), (6, 3), (10, 4))


def gate(second):
    section(160 if second else 56)
    for i in range(4):
        play("A--- --B- ---- 4-2-" if i % 2 else "A--- --B- ---- 4-3-", (0, 4), (6, 5))
    play("1-2- 3-4- 1-2- 3-4-" if second else "1--- 2--- 3--- 4---")
    play("1-2- 3-4- 1-2- 3-4-")
    play("1234 1234 1234 1232")
    if second:
        play("A--B --D- C--- ----")
    else:
        play("A--- ---- ---- ----", (0, 3))


gate(False)
answer(64)
answer(72)
answer(80)

section(88)
for j in range(2):
    play("A-32 1-4- ---- B-3-", (6, 5))
    play("1-32 4-31 2-3- B-2-")
play("A--- --4- ---- 2-3-", (0, 4), (6, 5))
play("1--2 --31 --3- 2-1-")
play("A--- --4- ---- --2-", (0, 4), (6, 5))
play("B--- ---- ---- ----", (0, 6))

section(96)
keys = str.maketrans("SDKL", "1234")
symbols = {v: k for k, v in LANES.items()}
solo = [(t, *solo_steps[t]) for t in sorted(solo_steps)]
for j in range(32):
    pat, holds = ["-"] * 16, []
    for tick, chord, length in solo:
        if tick // 16 != j:
            continue
        pat[tick % 16] = symbols["".join(sorted(chord.translate(keys)))]
        if length:
            holds.append((tick % 16, length))
    play("".join(pat), *holds)

section(128)
s.bars.extend(hook[:16])


# Flight. After the long opening SL, let K D S descend. The second pass
# keeps the descent but the new piano fills the first half of the bar.
def flight(bright):
    section(152 if bright else 144)
    if bright:
        play("A324 1324 3124 B142")
        play("A342 A231 2141 B-14")
        play("B413 1421 324- --2-", (10, 3))
        play("A231 2431 4231 B413")
        play("A213 142- 3142 C423")
        play("A314 2431 2341 B-14")
        play("B413 2431 4214 1232")
        play("A231 4231 4234 1423")
    else:
        play("A--- ---- 3-24 B1-3", (0, 8))
        play("A-42 1-3- 214- B-14")
        play("B-14 3-21 324- ----", (10, 4))
        play("4-12 4-31 42-1 4132")
        play("A-13 4-2- --4- 1-32", (6, 3))
        play("A-13 2-31 234- B-14")
        play("B-14 2-31 421- 32-3")
        play("A-21 4-31 4234 1423")


flight(False)
flight(True)
gate(True)

# Full theme. Recall the exact two bars and the higher ending, then answer
# with the lower voice on 0/6/10. Leave air at the end of each four bars.
for i in range(2):
    section(168 + i * 8)
    s.bars.extend(hook[12:14])
    if i == 0:
        play("A342 A-3- --4- B-23", (6, 3))
        play("A243 A-13 4124 B142")
    else:
        play("A342 A-B4 1241 B423")
        play("A243 A-1- --2- 3142", (6, 3))
    s.bars.extend(hook[12:14])
    if i == 0:
        play("A312 A-32 1-4- B-23")
        play("A243 A-13 4124 B142")
    else:
        play("A342 A-B4 1241 B423")
        play("A243 A-13 4124 B142")

answer(184)
section(192)
prism(True, True)

# The piano reappears below the ripples. Peel the drums away in stages.
for j in range(2):
    play("A-32 1-43 1-3- B-42")
    play("1-32 4-31 2-4- B-13")
play("A-32 1-4- 2-3- B-4-")
play("1-32 4-3- 1-4- B-2-")
play("A-32 1-4- 2-3- B-4-")
play("A-32 1-3- ---- ----", (6, 4))

section(208)
play("A--2 --3- --4- --2-")
play("4--3 --2- --1- --3-")
play("A--2 --3- --4- --2-")
play("4--3 --1- --2- --3-")
play("1--2 --3- ---- ----")
play("4--3 --2- ---- ----")
play("1--2 --3- ---- ----")
play("4--3 --1- ---- ----", (6, 3))
section(216)
play("1--2 --3- ---- ----", (6, 7))
play("--4- --3- ---- 2---", (6, 4), (12, 3))
play("3--- ---- --1- ----", (0, 7), (10, 5))
play("2--- --1- ---- ----", (0, 5), (6, 7))
play("1--- --2- --3- ----", (0, 5), (10, 4))
play("4--- ---- ---- ----", (0, 10))
play("1--- --2- --3- ----", (0, 5), (10, 4))
play("A--- ---- ---- ----", (0, 14))
section(224)
assert s.bars[128:144] == hook[:16]
assert s.bars[144][1] == hook[16][1]
chart = s.render(
    title="Sunshower",
    artist="Astra",
    music="music.ogg",
    jacket="jacket.png",
    bpm=140,
    zero=3 / 7,
    level=11,
    preview=(239.5, 15),
)
chart = chart.replace("#TITLE:Sunshower;", "#TITLE:Sunshower;\n#SUBTITLE:(Resonance Mix);")
Path("chart.sm").write_text(chart, encoding="utf-8")
