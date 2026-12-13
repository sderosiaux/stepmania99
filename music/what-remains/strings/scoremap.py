"""What Remains. Chords by bar, primary melody in [sixteenth, MIDI, sixteenths].
c Cm, a Ab, e Eb, b Bb, g Gm, d Ddim, f Fm, h G7, s Gsus4,
i Eb/G, j Ab/C, k Bb/D, l Cm/Eb. Bar 151 leaves the melody at rest over the sustained dominant.
"""

theme = "ccaaiibbffllafsh"
plan = (
    "ccjjiibbffccassh"  # 0
    "ccccaaggccccaash"  # 16
    "ccccaaigccccffsh"  # 32
    "ccccaabbccffassh"  # 48
    "ccccsshh"  # 64
    "ccccaaggccffassh"  # 72
    "ccaaiish"  # 88
    "ccaaiibbffllafsh"  # 96
    + theme  # 112
    + "ffaabbggllaafksh"  # 128
    "faibsshh"  # 144
    + theme * 2  # 152
    + "ffllafsh"  # 184
    + theme  # 192
    + "ccaaiibbffllashc"  # 208
)
assert len(plan) == 224


def midi(p):
    return "C Db D Eb E F Gb G Ab A Bb B".split().index(p[:-1]) + 12 * (int(p[-1]) + 1)


def notes(b, text):
    """A bare note fills the bar, or half a bar before a comma. Tie repetitions."""
    result = []
    for j, bar in enumerate(text.split()):
        t = (b + j) * 16
        end = t + 16
        items = bar.split(",")
        for k, item in enumerate(items):
            key, _, length = item.partition("/")
            d = int(length or (end - t if k + 1 == len(items) else 8))
            assert d > 0, bar
            if key != "-":
                p = midi(key)
                if result and result[-1][0] + result[-1][2] == t and result[-1][1] == p:
                    result[-1][2] += d
                else:
                    result.append([t, p, d])
            t += d
        assert t == end, bar
    return result


# An upward sixth, then the long leaning second. Three attempts, each one higher.
song = """G4/6,Eb5/8,D5 D5/6,C5/4,D5 Eb5/12,G4 C5/10,Bb4
Bb4/6,G5/8,F5 F5/6,Eb5/4,D5 F5/12,Eb5 D5/10,Bb4
C5/6,Ab5/8,G5 G5/6,F5/4,Eb5 G5/12,F5 Eb5/6,D5/4,C5
Bb4/4,C5/4,Eb5 F5/10,Eb5 D5/6,C5/4,D5 B4/12,-"""
tune = []


def phrase(b, text):
    tune.extend(notes(b, text))


phrase(
    0,
    """-/8,G3 Eb4/12,D4 D4/8,C4 C4/10,Bb3
Bb3/6,G4 F4/10,Eb4 D4 D4/10,-
-/6,C4 Ab4/10,G4 G4/8,Eb4 D4/10,C4
Bb3/4,C4/4,Eb4 D4 C4/10,D4 B3/12,-""",
)
phrase(22, "D4/10,Bb3 G3/12,-")
phrase(28, "-/6,Eb4 D4/10,C4 D4/10,C4 B3/10,-")
phrase(36, "-/6,Eb4 D4/10,C4 Bb3 G3/11,-")
phrase(46, "C4 B3/12,-")
phrase(52, "C4/6,Ab4/8,G4 G4/6,Eb4 F4 D4/12,-")
phrase(60, "Eb4/10,D4 C4 D4 B3/9,-")
phrase(76, "G4/6,Eb5/8,D5 D5/6,C5/4,D5 Bb4 G4/10,-")
phrase(82, "-/6,Ab4 G4/10,F4 Eb4/10,D4 C4 D4 B3/9,-")
phrase(88, "G4/6,Eb5/8,D5 D5/6,C5/4,D5 Eb5 C5/10,Bb4 Bb4/6,G5 F5/10,Eb5 D5 B4/12,-")
phrase(96, "C5/10,G4 Eb4/10,G4 Ab4/12,G4 G4/8,Eb4 F4/10,Eb4 D4/10,Bb3 F4 D4/8,-")
phrase(104, "-/6,C3 Ab3/10,G3 G3/6,Eb3 D3/10,C3 C3/10,Eb3 F3/10,Eb3 D3/10,C3 B2/12,-")
phrase(112, song)
phrase(
    128,
    """C5/6,Ab5/8,G5 G5/6,F5/4,Eb5 Eb5/10,F5 G5/10,Ab5
Bb5 F5/6,Eb5/4,D5 G5/10,F5 D5/10,Bb4
C5/6,G5/8,F5 Eb5/6,D5/4,Eb5 F5/10,G5 Ab5/10,G5
F5/6,G5/4,Ab5 Bb5/10,Ab5 G5/6,F5/4,G5 D5/10,F5""",
)
phrase(144, "Ab5/10,G5 Ab5/10,Bb5 Bb5/6,G5 F5/6,G5/4,Bb5 C6 C6 B5/10,-")
phrase(152, song)
phrase(168, song)
phrase(184, "-/6,Ab4/8,G4 G4/10,F4 Eb4 D4/10,C4 C4/10,Eb4 F4/10,Eb4 D4/6,C4/4,D4 B3/12,-")
phrase(192, song)
phrase(208, "G4/6,Eb5/8,D5 D5/6,C5/4,D5 Eb5/10,G4 C5/10,Bb4 Bb4/6,G4 F4/10,Eb4 D4 D4/10,-")
phrase(216, "C3/6,Ab3/8,G3 G3/6,F3/4,Eb3 G3/10,F3 Eb3/10,D3 C3/10,Eb3 D3/10,C3 B2/12,D3 C3")
assert all(a + d <= b for (a, p, d), (b, q, e) in zip(tune, tune[1:]))
