"""Night Crossing V2 · chamber strings.
VS Chamber Orchestra CE samples by Sam Gossner and Simon Dalzell, edited by
Elan Hickler, CC0. Apple GarageBand ensemble for the bass, Logic stage IR.
Each space delimits one 4/4 bar.
Commas divide phrases at beat 3 unless /n sets the length in sixteenths.
Repeats are tied across barlines on each desk.
"""

import json
import samplebank
from piece import sr, U as u, B, Z, N, plan
from pathlib import Path
from functools import lru_cache
import warnings
import numpy as np
from scipy.io import wavfile
from scipy import signal, ndimage
from scipy.interpolate import PchipInterpolator

home = Path(
    "/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/String Ensemble"
)
out = Path(__file__).resolve().parent

assert Z + B * 256 + 5 * sr == N == 20330100


def midi(p):
    return "C C# D Eb E F F# G G# A Bb B".split().index(p[:-1]) + 12 * (int(p[-1]) + 1)


lines = [[] for _ in range(7)]


def write(b, changes, *parts):
    assert len(parts) <= len(lines)
    assert plan[b : b + len(changes)] == changes
    for desk, part in enumerate(parts):
        assert not part or len(part.split()) == len(changes), (b, desk, part)
        for j, bar in enumerate(part.split()):
            start = (b + j) * 16
            k = 0
            notes = bar.split(",")
            for idx, elem in enumerate(notes):
                key, _, span = elem.partition("/")
                d = int(span or (16 - k if idx == len(notes) - 1 else 8))
                assert d > 0
                if key != "-":
                    m = midi(key)
                    prev = lines[desk][-1] if lines[desk] else None
                    t = start + k
                    if prev and prev[1] == t and prev[2] == m:
                        prev[1] += d
                    else:
                        lines[desk].append([t, t + d, m])
                k += d
            assert k == 16, bar


# Distances. A single cello under the piano. The ninth over D gradually
# resolves to the minor third, the upper melody arrives only as a shadow.
write(
    0,
    "ddpjbbgc",
    "- - D2 D2 Bb1 - G1 C2",
    "D3 A2/11,C3 C3 Bb2 Bb2/10,D3 D3 D3 C3",
    "- -/6,E3 G3 F3 F3 F3/10,A3 G3 G3/10,E3",
    "- - - -/9,A3 D4 C4 Bb3 C4/12,-",
)
write(
    8,
    "xdpcbagh",
    "D2 - D2 C2 Bb1 A1 G1 A1",
    "A2 D3 C3 G2/10,C3 D3 C3 Bb2 A2/10,C#3",
    "F3 F3/10,E3 E3 G3 F3 F3 D3/10,G3 E3",
    "- -/8,A3 C4 C4 D4 C4 Bb3/10,D4 C#4/13,-",
)
# A pulse emerges. The viola takes the opening contour of A in slow motion.
write(
    16,
    "xxpjxxpc",
    "",
    "D3 A2 C3 Bb2 D3 F3/11,D3 C3 C3/12,-",
    "F3 F3 G3 F3 F3 A3 G3 E3",
    "A3/6,D4/4,E4 F4/8,E4/4,D4 C4 Bb3 A3/6,D4 D4/10,F4 E4 D4/6,C4/7,-",
)
write(
    24,
    "xxbjggsh",
    "",
    "A2/10,D3 D3 Bb2/10,D3 D3 G2 Bb2 A2/10,D3 C#3/12,-",
    "F3 F3 F3 F3 G3 G3/10,D3 E3 E3",
    "-/6,A3 D4 D4/10,C4 Bb3 Bb3/10,D4 D4 D4 C#4/12,-",
    "- - - -/10,F4 F4 A4 G4 E4/11,-",
)
# First drive. Keep a quiet two-bar suspension above the plucks.
write(46, "sh", "", "", "- E3/12,-", "D4 C#4/11,-")
write(62, "sh", "", "", "E3 E3/10,G3", "D4 C#4")
# First vocal. Low strings move down, followed by a high answering phrase.
write(
    64,
    "bbadggsh",
    "Bb1 - A1 D2 G1 G1 A1 A1/13,-",
    "D3 Bb2 C3/10,A2 A2/10,D3 D3 Bb2 A2 C#3/13,-",
    "F3 F3 A3 F3 G3 G3/10,Bb3 G3 E3",
    "D4 D4/10,C4 C4 D4 D4 D4/10,F4 E4 C#4/12,-",
    "- - - -/6,G4 Bb4/12,A4 G4/6,F4/4,G4 A4/10,G4 E4/6,A4/7,-",
)
# Stagger the answers among the inner desks.
write(84, "xbgh", "", "", "A3 F3 G3 E3/10,-", "- -/6,D4 D4 C#4/11,-")
write(
    88,
    "xbfcgbgc",
    "",
    "- - - - G2 Bb2 D3 C3",
    "F3 F3 A3 G3 G3 F3 G3 G3/10,E3",
    "- -/8,D4 C4 C4 Bb3 D4 D4 E4/10,D4",
)
# H in augmentation, more fragile than the piano above it.
write(
    96,
    "bacdbfgc",
    "",
    "Bb2 C3 C3/10,G2 A2 D3 C3 Bb2 C3/10,G2",
    "F3 F3 G3 F3 F3 A3 G3 G3",
    "F4/10,E4 D4/4,A4 A4/4,G4/4,E4 D4/10,A3 Bb3 C4 D4/10,Bb3 C4",
    "- - - - - - -/10,G4 G4",
)
write(
    104,
    "bxfegbsh",
    "- - - - G1 Bb1 A1 A1",
    "Bb2 A2 C3 C3 D3 D3/10,Bb2 A2 C#3",
    "F3 F3 F3 G3 G3 F3 E3 G3",
    "D4 D4/10,C4 C4 C4 Bb3 D4 D4 C#4",
    "A4 F4/10,A4 A4 G4/10,E4 F4/6,G4 A4 G4/10,E4 E4/12,-",
)
# The D pedal dissolves into a single descending voice.
write(
    112,
    "ddpjaagc",
    "D2 D2 D2 D2 A1 - G1/13,- -",
    "A2 D3 C3 Bb2 C3 A2 Bb2 C3/12,-",
    "F3 A3 G3 F3 F3/10,A3 A3 G3 E3",
    "C4 C4/10,D4 E4 D4/10,C4 C4 C4 Bb3/11,- -",
)
# Wait for the pianist. A breath leading back to the dominant.
write(126, "sh", "", "A2 A2", "E3 E3", "-/8,D4 C#4/12,-")
# Low response to the soloist. F above the two G minor bars resolves late.
write(
    128,
    "xmbfggsh",
    "D2 A1 Bb1 F1 G1 - A1 A1",
    "D3 C3 Bb2 A2 Bb2 D3 D3 C#3",
    "F3 E3 F3 F3 G3 G3/10,Bb3 A3 G3/10,E3",
    "- - -/10,D4 C4 D4/10,F4 F4 E4 E4/10,C#4",
)
write(
    136,
    "bbffccdx",
    "Bb1 - F1 F1 C2 C2 D2 D2",
    "Bb2 D3 C3 A2 G2/10,C3 C3 A2 D3",
    "F3 F3 F3 A3 G3 G3/10,E3 F3 A3",
    "D4 C4/10,D4 C4 C4/10,F4 E4 D4/10,C4 C4 D4",
    "- - - -/6,G4 G4 A4/10,G4 F4/10,E4 F4",
)
# First statement of H. Keep the piano free at the top of its phrases.
refrain = "Bb1 A1 C2 D2 Bb1 F1 G1 C2"
write(
    144,
    "bacdbfgc",
    refrain,
    "D3 C3 C3/10,G2 A2 Bb2 C3 D3 C3",
    "F3 F3 G3 F3 F3 A3 G3 G3/10,E3",
    "D4 C4 C4 D4/10,C4 D4 C4 Bb3 C4",
    "F4 F4/10,A4 G4 A4/10,F4 F4/10,A4 A4 G4/10,F4 E4/10,G4",
)
# Arp lift. Open the voicing on each weak bar, then contract for the cadence.
write(
    152,
    "bacdbfgc",
    refrain,
    "Bb2 C3 G2/10,C3 D3 D3/10,Bb2 A2 Bb2 C3",
    "F3 A3 G3 F3 F3 F3 G3 G3",
    "D4 C4/10,F4 E4 D4 D4 C4 D4 E4",
    "A4 A4 G4/10,A4 A4/10,F4 F4/10,A4 A4/10,C5 Bb4 G4",
)
write(
    160,
    "bacdgbcs",
    "Bb1 A1 C2 D2 G1 Bb1 C2 A1/14,-",
    "D3 C3 C3/10,G2 A2 Bb2 Bb2/10,D3 C3 A2/14,-",
    "F3 F3 G3 F3 G3 F3 G3 G3",
    "D4 C4 C4 D4 D4/10,Bb3 D4 E4 E4",
    "F4/10,A4 A4 G4/10,E4 F4 G4/10,A4 Bb4 G4/10,C5 D5/12,-",
)
# Euphoric return. Long lines interlock with H, no busy articulation.
write(
    176,
    "bacdbfgc",
    refrain,
    "Bb2 C3 C3/10,G2 A2 D3 C3 Bb2 C3",
    "F3 F3 G3 A3 F3 F3 G3 G3",
    "D4 C4 E4 D4 D4 C4 D4 C4/10,E4",
    "F4/10,A4 A4 G4 F4/10,A4 A4 F4 G4/10,Bb4 G4",
)
write(
    184,
    "bacdgbcs",
    "Bb1 A1 C2 D2 G1 Bb1 C2 A1",
    "D3 C3 G2 A2/10,D3 D3 Bb2/10,D3 C3 A2",
    "F3 F3 G3 F3 G3 F3 E3 E3",
    "D4 C4 C4/10,E4 D4 Bb3 D4 C4 D4",
    "F4 F4/10,A4 G4 A4/10,F4 G4/10,Bb4 A4 G4 G4/10,E4",
)
# Second pass. As the synth rises an octave, the violin answers in sixths.
write(
    192,
    "bacdbfgc",
    refrain,
    "D3 C3 C3/10,G2 A2 Bb2/10,D3 C3 D3 C3",
    "F3 A3 G3 F3 F3 A3 G3 G3/10,E3",
    "D4 C4 E4 D4 D4 C4 D4 C4",
    "A4 A4/10,F4 G4 F4/10,A4 A4 A4/10,C5 Bb4 G4/10,E4",
)
cadence = "Bb1 D2 F1 C2 G1 Bb1 C2 A1"
write(
    200,
    "bxfcgbch",
    cadence,
    "Bb2 A2 C3 C3 D3 D3/10,Bb2 G2/10,C3 D3/7,C#3",
    "F3 F3 A3 G3 G3 F3 G3 G3",
    "D4 D4 C4 C4/10,E4 D4 D4 C4 D4/7,C#4",
    "F4/10,A4 A4 A4/10,F4 G4 G4/10,Bb4 Bb4 G4 E4/12,-",
)
# Break the pattern, mirror the singer in a slow descending third.
write(
    208,
    "bbff",
    "Bb1 - F1 F1/12,-",
    "D3 Bb2 C3 A2",
    "F3 F3 F3/10,A3 A3",
    "D4 D4/10,C4 C4 F4/10,-",
    "- -/10,A4 A4/6,G4/4,A4 C5/6,A4/6,-",
)
# Final return. Save the highest register for the last eight bars.
write(
    216,
    "bacdbfgc",
    refrain,
    "D3 C3 G2/10,C3 D3 D3/10,Bb2 A2 Bb2 C3",
    "F3 F3 G3 A3 F3 F3 G3 G3",
    "D4 C4 E4 D4 D4 C4 Bb3/10,D4 E4",
    "F4/10,A4 A4 G4 F4/10,A4 Bb4/10,A4 C5 Bb4/10,G4 G4",
)
write(
    224,
    "bxfcgbch",
    cadence,
    "Bb2 A2 C3 C3/10,G2 Bb2 D3 C3 D3/7,C#3",
    "F3 F3 A3 G3 G3 F3 G3 G3/10,E3",
    "D4 D4/10,F4 F4 E4 D4 D4 E4 E4/10,C#4",
    "Bb4/10,A4 A4/10,C5 C5 C5/10,G4 Bb4/10,D5 D5/10,Bb4 C5 A4/10,G4",
)
# Pull the upper voices away, leaving the orchestral pedal from the intro.
write(
    232,
    "xbfcxbgc",
    "D2 Bb1 F1 C2 - - - -",
    "A2 Bb2 C3 C3 D3 Bb2 Bb2 C3",
    "F3 F3 A3 G3 F3 F3 G3 G3/10,E3",
    "D4 D4 C4 C4 D4 D4/10,C4 Bb3 C4/12,-",
    "F4/10,A4 A4 F4 G4/13,- - - - -",
)
write(
    240,
    "xxpjgbsh",
    "",
    "A2 D3 C3 Bb2 G2 Bb2 A2 A2/12,-",
    "F3 F3 G3 F3 G3 F3/10,D3 E3 E3/10,-",
    "- - - - - - -/8,D4 C#4/12,-",
)
# H returns to the cello alone. Let its last D ring past the last bar.
write(248, "dbacgbhx", "", "F3/5,E3/2,D3 A3/10,F3 C3/10,F3 E3/6,G3/4,E3 D3/10,Bb2 Bb2/6,D3 E3/10,C#3 D3")
lines[1][-1][1] += 9


# Parts that cross an arrangement boundary have their own pickup and release.
# Keep some desks empty for whole phrases to leave the pluck, voice and piano room.
def carry(i, b, part):
    assert 0 <= i < len(lines) and 0 <= b < b + len(part.split()) <= len(plan)
    write(b, plan[b : b + len(part.split())], *([""] * i + [part]))


carry(2, 32, "F3 F3/10,D3 D3/10,-")
carry(3, 32, "D4 D4/6,A3 Bb3 D4 C4/10,-")
carry(3, 38, "-/10,C4 C4 D4 D4/10,-")
carry(1, 42, "-/10,D3 D3 G2 Bb2 A2 C#3 D3/10,-")
carry(3, 44, "Bb3 Bb3/10,D4")
carry(2, 48, "F3 E3 F3 F3/10,-")
carry(3, 48, "D4 A3 Bb3 D4/10,-")
carry(2, 54, "F3 F3 F3 F3 A3 G3 G3 F3")
carry(3, 56, "-/6,D4 D4 C4 C4 Bb3 Bb3/10,D4")
carry(1, 58, "-/10,C3 G2 Bb2 D3 A2 A2/10,C#3")
# The first pair of gates uncovers the inner player rather than stopping all strings.
# The C# on the A dominant reaches D with the first drop.
carry(1, 72, "D3 Bb2 C3 G2 D3 Bb2 A2 A2/10,C#3 D3/10,-")
carry(2, 72, "F3 F3 E3 G3 F3 G3 E3 G3 F3 F3/10,-")
carry(3, 72, "D4 D4 E4 C4 D4 Bb3 D4 C#4 D4 D4/10,C4 C4 C4/10,-")
carry(4, 76, "A4 G4 G4 E4 F4 F4 A4 G4/10,-")
# The tail of the descending E reaches through the piano entrance at bar 120.
# Keep the two solo bars in the middle entirely exposed.
carry(2, 120, "F3/11,-")
carry(1, 124, "-/11,G2 Bb2")
carry(3, 125, "-/11,Bb3")
# At the second build the lower players sustain together. The upper players
# successively release to reveal the ascending line against the final roll.
carry(0, 168, "Bb1 Bb1/12,- - - D2 G1 A1 A1")
carry(1, 168, "D3 Bb2 C3 G2/10,C3 D3 D3 D3 A2/10,C#3")
carry(2, 168, "F3 F3 G3 E3 F3 G3 G3 G3/10,E3")
carry(3, 168, "D4 D4/10,C4 C4 C4 A3 Bb3 D4 C#4")
carry(4, 168, "F4/10,A4 A4 G4 G4/10,E4 F4 G4 A4 A4/10,G4")
# When the singer recedes into the stereo field, the lower strings
# continue the phrase on F and E, and the suspended fourth resolves.
carry(1, 212, "C3 G2 A2 C#3")
carry(2, 212, "G3 G3 E3 E3")
carry(3, 212, "E4 C4 D4 C#4")
carry(4, 212, "- -/8,G4 G4 G4/10,E4")
# Lower a last D behind the returning cello, then let it go alone.
carry(0, 246, "A1 A1 D2/11,-")
carry(2, 254, "-/10,A3 A3")
carry(0, 255, "D2")

# The top string first answers, then leads. The long replies are derived from
# the piano's F E D A head. They move to their own rhythm across the drop.
carry(5, 5, "-/11,F4 E4/6,D4 E4/10,-")
carry(5, 11, "-/10,G4 F4/10,E4 F4 D4 E4/10,-")
carry(5, 19, "-/12,F4 F4/10,E4 D4/10,A4 G4 E4/6,-")
carry(5, 26, "-/10,F4 F4/10,A4 G4/11,-")
carry(5, 35, "-/10,F4 A4 G4/10,F4 E4 E4/6,D4 F4/12,-")
carry(5, 42, "-/8,F4 F4/10,D4 G4/10,F4 D4 E4/10,-")
carry(5, 50, "-/10,F4 F4 D4 G4/10,F4 E4/12,-")
carry(5, 59, "-/10,E4 G4 F4/10,A4 G4 E4/12,-")
carry(5, 66, "-/11,A4 F4/9,-")
carry(5, 71, "-/12,E4 F4/10,D4 F4 G4 E4/10,D4 C4/10,-")
carry(5, 78, "-/10,D5 C#5/9,A4 A4/12,-")
carry(5, 85, "-/12,F4 G4 E4/10,-")
carry(5, 91, "-/10,E4 G4/12,F4 D4 G4 E4/10,-")
carry(5, 100, "-/8,A4 A4/10,C5 Bb4 G4/6,-")
carry(5, 110, "-/10,D5 C#5/9,A4 A4/10,F4 F4/10,-")
carry(5, 116, "-/10,C5 A4 G4 E4/8,-")
# After the solo, brief responses inhabit the gaps between breaths.
carry(5, 126, "-/10,D4 E4/10,-")
carry(5, 129, "-/10,E4 F4/5,-")
carry(5, 133, "-/12,D4 E4/6,-")
carry(5, 142, "-/12,A4 A4/11,-")
carry(5, 145, "-/10,F4 G4/10,E4 A4/10,-")
carry(5, 149, "-/10,C5 Bb4/10,A4 G4 E4/10,-")
carry(5, 154, "-/8,E5 D5/10,A4 F4 A4/10,C5 D5 C5/9,-")
carry(5, 161, "-/10,C5 E5 D5/10,A4 Bb4/10,D5 D5/10,C5 C5/10,G4 A4")
carry(5, 168, "Bb4/10,A4 F4 E4 G4 A4/10,F4 G4/10,Bb4 D5 C#5/9,A4 Bb4/10,A4 F4/9,-")
carry(5, 181, "-/10,C5 D5 C5 A4/10,F4 A4/10,-")
carry(5, 188, "-/10,Bb4 A4 G4/10,C5 A4 A4/12,-")
carry(5, 196, "-/8,D5 C5 Bb4/10,G4 E4/10,-")
carry(5, 203, "-/11,C5 D5 C5/10,Bb4 C5 A4/10,-")
# A descending answer emerges only in the rest after the last sung F.
carry(5, 211, "-/13,A4 G4 E4/10,G4 A4/10,D5 C#5/9,A4 A4/10,-")
carry(5, 219, "-/10,A4 D5 C5/10,-")
carry(5, 225, "-/10,F5 E5 E5/10,C5 D5 F5/10,D5 E5 D5/7,C#5 A4/12,-")
carry(5, 236, "-/6,F4 F4/10,D4 G4 E4 D4/10,-")
carry(5, 243, "-/10,F4 G4 F4/10,D4 E4/10,-")
# Tremolo bow rates come from the recorded players. Attack in the middle of
# the phrase and carry a common pitch into the start of the following bar.
carry(6, 30, "-/10,E4 E4 F4/9,-")
carry(6, 60, "-/10,D4 D4 D4 A3 Bb3/12,-")
carry(6, 76, "-/6,A3 Bb3 D4 E4 F4/9,-")
carry(6, 108, "-/10,D4 D4 D4 E4 F4/10,-")
carry(6, 139, "-/11,C4 C4 C4 A3 A3 F4/10,-")
carry(6, 148, "-/10,F4 F4 G4 E4 D4/11,-")
carry(6, 158, "-/10,D4 E4 F4 F4 E4 D4/12,-")
carry(6, 165, "-/10,D4 E4 E4 F4 F4 G4 G4 A4 G4 G4 E4 F4 F4/10,-")
carry(6, 205, "-/6,D4 E4 E4 D4/10,-")
carry(6, 212, "-/10,C4 C4 D4 E4 F4/9,-")
carry(6, 228, "-/8,D4 D4 E4 E4 F4/12,-")
for i, part in enumerate(lines):
    tied = []
    for t, end, m in sorted(part):
        if tied:
            assert tied[-1][1] <= t, (i, t / 16, m, tied[-1])
        if tied and t == tied[-1][1] and m == tied[-1][2]:
            tied[-1][1] = end
        else:
            tied.append([t, end, m])
    lines[i] = tied

# Local sample centres measured with tuning.py. Prefer the sustained mezzo
# takes on exposed notes, stronger bows for the two full-band sections.
takes = {
    29: ("06m9b", -12.7, "06f9b", -6.4),
    32: ("09m9b", -24.1, "09f9b", -17.7),
    40: ("05n7a", -15.4),
    41: ("06f7a", -11),
    43: ("08n7a", 0.6, "08f7a", 6.8),
    45: ("10n7a", -4, "10f7a", 1.1),
    48: ("13n7a", -8.4),
    51: ("16n7a", -11.2),
    52: ("17f7a", -10.7),
    54: ("19n7a", -10.4, "19f7a", -7),
    57: ("22n7a", 9.3, "22f7a", 6),
    60: ("25n7a", -3.2, "25f7a", -3.6),
    63: ("28n7a", -2.4, "28f7a", 1.2),
    66: ("31n7a", -3.5, "31f7a", -7.5),
    69: ("34f7a", -10.3),
    70: ("35n7a", -11.6),
    73: ("19m2a", -8.3, "19f2a", -11),
    79: ("25m2a", -0.8, "25f2a", -0.8),
    82: ("28m2a", -8.5, "28f2a", -2.0),
    85: ("31m2a", -1.2, "31f2a", 7.8),
}


@lru_cache(None)
def take(code):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        rate, x = wavfile.read(next(home.glob(code + "*.wav")))
    assert rate == sr and x.dtype == np.int16 and x.shape[1] == 2
    x = x.astype(float) / 32768.0
    # Take most of the room mics out of the bass. Give the upper sections
    # some native spread, with mono centre preserved even in the M takes.
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) * 0.5
    width = np.clip(0.52 * mid.std() / side.std(), 0.22, 0.85)
    side *= width
    x = np.stack((mid + side, mid - side), axis=1)
    energy = ndimage.uniform_filter1d((x * x).mean(1), size=round(sr * 0.21))
    x /= np.maximum(0.045, np.sqrt(energy))[:, None] ** 0.69
    # Cache the cubic interpolator coefficients once per take.
    return np.stack([ndimage.spline_filter1d(ch, order=3) for ch in x.T])


rng = np.random.default_rng(482112)

# Continuous dynamics across ties, with a different high point each phrase.

curve = np.array(
    [
        (0, 0.26),
        (1.3, 0.42),
        (2, 0.37),
        (3.4, 0.42),
        (5.5, 0.54),
        (7.9, 0.31),
        (8.4, 0.39),
        (10.5, 0.51),
        (12, 0.45),
        (14.6, 0.58),
        (15.9, 0.39),
        (16, 0.36),
        (18.5, 0.45),
        (20, 0.33),
        (22.4, 0.52),
        (24, 0.38),
        (26.7, 0.44),
        (28, 0.36),
        (30.7, 0.58),
        (31.97, 0.35),
        (32.56, 0.43),
        (34.79, 0.18),
        (35.86, 0.25),
        (37.55, 0.44),
        (39.61, 0.36),
        (40.66, 0.22),
        (42.78, 0.29),
        (44.83, 0.45),
        (46, 0.34),
        (47.76, 0.55),
        (48.51, 0.35),
        (50.73, 0.43),
        (52.76, 0.38),
        (54.2, 0.24),
        (56.74, 0.46),
        (58.26, 0.33),
        (60.5, 0.52),
        (62, 0.47),
        (63.38, 0.66),
        (64.18, 0.43),
        (65.6, 0.58),
        (67.9, 0.45),
        (68.8, 0.65),
        (69.7, 0.73),
        (70.5, 0.62),
        (71.48, 0.67),
        (72.18, 0.56),
        (73.41, 0.39),
        (75.74, 0.52),
        (76.11, 0.49),
        (78.16, 0.69),
        (79.37, 0.53),
        (79.89, 0.61),
        (80.37, 0.58),
        (82.4, 0.35),
        (84, 0.22),
        (86.6, 0.46),
        (88, 0.26),
        (90.3, 0.37),
        (92, 0.33),
        (94.4, 0.51),
        (96, 0.42),
        (98.6, 0.64),
        (100, 0.51),
        (102.5, 0.68),
        (104, 0.57),
        (106.8, 0.72),
        (108, 0.66),
        (110.8, 0.85),
        (112, 0.60),
        (114.4, 0.70),
        (116, 0.46),
        (117.5, 0.51),
        (119.92, 0.28),
        (120.84, 0.06),
        (124.49, 0.09),
        (126, 0.25),
        (127.6, 0.38),
        (128, 0.32),
        (130.5, 0.52),
        (132, 0.45),
        (134.6, 0.61),
        (136, 0.49),
        (138.7, 0.68),
        (140, 0.62),
        (142.4, 0.79),
        (144, 0.65),
        (146.7, 0.84),
        (148, 0.74),
        (151.1, 0.96),
        (152, 0.82),
        (154.5, 0.96),
        (156, 0.86),
        (158.7, 1.02),
        (160, 0.91),
        (162.7, 1.07),
        (164, 0.94),
        (166.77, 1.03),
        (167.65, 0.89),
        (168.29, 0.73),
        (169.39, 0.62),
        (171.33, 0.72),
        (172.4, 0.76),
        (174.7, 1.08),
        (175.47, 0.89),
        (175.83, 0.73),
        (176.35, 0.95),
        (178.7, 1.03),
        (180, 0.91),
        (182.7, 1.07),
        (184, 0.93),
        (186.6, 1.04),
        (188, 0.95),
        (191, 1.07),
        (192, 0.95),
        (194.6, 1.08),
        (196, 0.96),
        (198.7, 1.11),
        (200, 0.96),
        (202.6, 1.09),
        (204, 0.96),
        (206.6, 1.1),
        (207.81, 0.67),
        (208.22, 0.46),
        (209.4, 0.51),
        (210.6, 0.58),
        (211.65, 0.48),
        (212.55, 0.64),
        (213.79, 0.69),
        (214.64, 0.95),
        (215.39, 0.77),
        (215.91, 0.72),
        (216.3, 0.984),
        (218.6, 1.1),
        (220, 0.98),
        (222.7, 1.12),
        (224, 1.0),
        (226.8, 1.15),
        (228, 1.04),
        (230.5, 1.13),
        (232, 0.76),
        (234.6, 0.86),
        (236, 0.57),
        (238.7, 0.63),
        (240, 0.42),
        (242.7, 0.49),
        (244, 0.33),
        (246.7, 0.45),
        (248, 0.46),
        (249, 0.63),
        (250, 0.48),
        (251.6, 0.61),
        (252.5, 0.49),
        (253.8, 0.59),
        (254.5, 0.52),
        (255.3, 0.61),
        (256.5, 0.09),
        (257.5, 0.0),
        (259, 0.0),
    ]
)
dynamic = PchipInterpolator(*curve.T)

catalog = json.loads((out / "pitch.json").read_text())
banks = {}
for name, (root, cents, begin, stop) in catalog.items():
    # The second partial dominates the spectrum of a few soft instruments.
    cents -= round(cents / 1200) * 1200
    family = {"LLVln": "solo", "ViolaEns": "viola", "Violas": "trem", "VlnEns": "violin", "susvib": "cello"}[
        name.split("_")[0]
    ]
    loud = name.endswith("_f.wav") or "_v2" in name or "_v3" in name
    banks.setdefault((family, loud), {})[root] = (name, cents, begin, stop)


@lru_cache(None)
def chamber(name):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        fs, x = wavfile.read(samplebank.home / name)
    assert x.ndim == 2 and x.shape[1] == 2
    x = x.astype(float)
    x /= np.max(abs(x))
    x = signal.sosfilt(signal.butter(2, 63, fs=fs, btype="highpass", output="sos"), x, axis=0)
    # Broad dynamics come from the individual desks, preserving the player's
    # natural vibrato and the small-scale energy changes in each bow.
    weight = np.sqrt(np.maximum(1e-7, ndimage.uniform_filter1d((x * x).mean(1), size=round(fs * 0.32))))
    x /= np.maximum(np.percentile(weight, 62) * 0.38, weight)[:, None] ** 0.66
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) * 0.5
    side *= np.clip(0.58 * mid.std() / (side.std() + 1e-10), 0.30, 1.25)
    return fs, np.stack([ndimage.spline_filter1d(ch, order=3) for ch in (mid + side, mid - side)])


def readbow(family, m, loud, connected, sec, prior, after, lead, duration, solo):
    if family == "bass":
        root = min([29, 32, 40], key=lambda i: abs(i - m))
        row = takes[root]
        name, cents = row[-2:] if loud else row[:2]
        src = take(name)
        fs, begin, stop = sr, 0.10, src.shape[1] / sr - 0.15
    else:
        bank = banks[family, loud and family != "trem"]
        root = min(bank, key=lambda i: abs(i - m))
        name, cents, begin, stop = bank[root]
        fs, src = chamber(name)
    hz = fs * 2 ** ((m - root - (cents + rng.uniform(-1.8, 1.8)) * 0.01) / 12)
    # The outgoing and incoming player share a small portamento. Keep it
    # short on semitone resolutions and let the larger shifts sing.
    dt = sec - lead
    shift = 0.0
    if prior is not None:
        strength = 0.135 if solo else 0.026
        drift = np.clip(prior - m, -4, 4) * strength
        shift = drift * np.clip((0.067 - dt) / 0.107, 0, 1) ** 2
    if after is not None:
        drift = np.clip(after - m, -4, 4) * (0.087 if solo else 0.016)
        shift += drift * np.clip((dt - duration + 0.066) / 0.124, 0, 1) ** 2
    # Preserve the vibrato of each real take rather than adding an LFO.
    idx = hz * sec if np.ndim(shift) == 0 else hz / sr * np.cumsum(1.0 + shift * 0.05776)

    def read(pos):
        assert pos[0] >= 0 and pos[-1] < src.shape[1], (name, pos[0], pos[-1], src.shape[1])
        return np.stack([ndimage.map_coordinates(ch, [pos], order=3, prefilter=False) for ch in src], 1)

    # The first note uses a real bow onset. A tied note starts in the
    # sustained body of a take. Very long pedal points change bows off-grid.
    start = max(0.002, begin - 0.058) if not connected else begin + rng.uniform(0.32, 1.4)
    limit = (stop - 0.15) * fs
    if idx[-1] < limit - start * fs:
        if connected:
            start = rng.uniform(start, min(stop - 0.15 - idx[-1] / fs, start + 3.65))
        v = read(idx + start * fs)
    else:
        v = np.zeros((len(sec), 2))
        a = 0
        cross = round(sr * rng.uniform(0.32, 0.48))
        ramp = np.sin(np.linspace(0, np.pi / 2, cross))
        while a < len(sec):
            b = min(len(sec), np.searchsorted(idx, idx[a] + limit - start * fs))
            assert b - a > cross
            chunk = read(idx[a:b] - idx[a] + start * fs)
            if a:
                chunk[:cross] *= ramp[:, None]
            if b < len(sec):
                chunk[-cross:] *= ramp[::-1, None]
            v[a:b] += chunk
            if b == len(sec):
                break
            a = b - cross
            start = begin + rng.uniform(0.31, 1.24)
    v /= max(1e-9, np.std(v))
    return v


# The string leader is always a real solo violin. At the climaxes more
# players double the melody, arriving a fraction behind the principal.
desks = [
    (0.12, 0.675),
    (0.33, 0.864),
    (0.19, 0.641),
    (-0.06, 0.669),
    (-0.42, 0.575),
    (-0.18, 0.928),
    (0.16, 0.338),
]


def play(i, t, end, m, previous, following):
    pan, level = desks[i]
    bar = t / 16
    cellist = i == 1 and (bar < 2 or bar >= 248)
    if cellist:
        pan, level = 0.14, 1.28
    solo = cellist or i == 5
    family = ["bass", "cello", "viola", "viola", "violin", "solo", "trem"][i]
    if i == 5 and m < 55:
        family = "viola"
    if i == 0 and m >= 36:
        family = "cello"
    if i == 2 and m < 51:
        family = "cello"
    if i == 3 and m >= 64:
        family = "violin"
    if i == 4 and (64 <= bar < 72 or 128 <= bar < 144 or 208 <= bar < 212):
        level *= 0.63
    if i == 5 and (64 <= bar < 72 or 128 <= bar < 144 or 208 <= bar < 212):
        level *= 0.659
    if i == 6 and (166 <= bar < 176 or 212 <= bar < 216):
        level *= 1.24
    if i == 5 and bar >= 224:
        level *= 0.852
    previous_pitch = previous[2] if previous and previous[1] == t else None
    next_pitch = following[2] if following and following[0] == end else None
    joined = previous_pitch is not None
    leaving = next_pitch is not None
    power = float(dynamic((t + end) / 32))
    strong = power > rng.uniform(0.655, 0.88)
    duration = (end - t) * u / sr
    if joined:
        overlap = (0.068 if solo else 0.121) * rng.uniform(0.82, 1.15)
        offset = rng.uniform(-0.018, 0.015) if solo else rng.uniform(-0.047, 0.032)
        lead = overlap - offset
    else:
        lead = rng.uniform(0.079, 0.154) if solo else rng.uniform(0.132, 0.249)
    at = max(0, t * u - round(sr * lead))
    lead = (t * u - at) / sr
    release = (0.077 if solo else 0.139) * rng.uniform(0.85, 1.18) if leaving else rng.uniform(0.31, 0.64)
    frames = end * u - at + round(sr * release)
    sec = np.arange(frames) / sr
    portion = np.clip((sec - lead) / duration, 0, 1)
    # Each line moves with its own pressure and bow. The soloist's dynamic
    # is more independent from the accompaniment at each re-entry.
    speed = rng.uniform(0.69, 1.39)
    bow = np.sin(np.pi * portion**speed)
    natural = 1 + rng.uniform(0.078, 0.228) * bow + rng.uniform(-0.092, 0.092) * (2 * portion - 1)
    dyn = dynamic((at + np.arange(frames)) / B)
    if i == 6:
        natural *= 0.54 + 0.62 * portion
    if solo:
        local = 0.78 * dyn + 0.22 * power * (0.90 + 0.20 * bow)
    else:
        local = 0.68 * dyn + 0.32 * dynamic((at + np.arange(frames)) / B + rng.uniform(-0.19, 0.13))
    y = readbow(family, m, strong, joined, sec, previous_pitch, next_pitch, lead, duration, solo)
    if i == 5 and m >= 55:
        # A more intimate instrument in the opening and a full section later.
        v = readbow("violin", m, strong and power > 0.86, True, sec, None, None, lead, duration, False)
        alpha = np.clip(0.10 + (0.98 if 152 <= bar < 232 else 0.53) * local, 0.19, 1.17)
        y = np.cos(alpha)[:, None] * y + np.sin(alpha)[:, None] * v
    # Bow pressure moves harmonics in and out during a swell.
    bright = signal.sosfilt(signal.butter(2, 6900 if i < 5 else 8400, fs=sr, output="sos"), y, axis=0)
    dark = signal.sosfilt(signal.butter(2, 1280 if i < 4 else 1890, fs=sr, output="sos"), y, axis=0)
    y = dark + (bright - dark) * np.clip(local * 0.7 + 0.17 * bow + 0.081, 0.19, 1.0)[:, None]
    if i == 5:
        y -= 0.193 * signal.sosfilt(
            signal.butter(1, [1940, 3870], fs=sr, btype="bandpass", output="sos"), y, axis=0
        )
    if i == 0 or cellist:
        y = 0.63 * y + 0.37 * y.mean(1, keepdims=True)
    y *= np.sqrt([1 - pan, 1 + pan])
    y /= np.std(y)
    fade = 2 * overlap if joined else min(0.27, 0.115 + duration * 0.066)
    q = np.minimum(1, sec / fade)
    r = np.minimum(1, (sec[-1] - sec) / (release * (1.96 if leaving else 1.32)))
    env = (
        natural
        * np.sin(0.5 * np.pi * q) ** (1 if joined else 1.47)
        * np.sin(0.5 * np.pi * r) ** (1 if leaving else 1.74)
    )
    return at + Z, y * (env * local * level * rng.uniform(0.947, 1.052))[:, None]


windows = [
    (0, 8),
    (8, 16),
    (16, 32),
    (32, 48),
    (48, 60),
    (60, 64),
    (64, 68),
    (68, 72),
    (72, 76),
    (76, 79),
    (79, 80),
    (80, 96),
    (96, 112),
    (112, 120),
    (120, 124),
    (124, 128),
    (128, 136),
    (136, 144),
    (144, 152),
    (152, 168),
    (168, 172),
    (172, 175),
    (175, 176),
    (176, 192),
    (192, 208),
    (208, 212),
    (212, 215),
    (215, 216),
    (216, 232),
    (232, 240),
    (240, 248),
    (248, 256),
]
bridges = [(60, 81), (110, 120), (144, 154), (167, 177), (206, 217), (230, 256)]


def db(x):
    return round(float(20 * np.log10(max(1e-8, x))), 2)


def main():
    samplebank.ready()
    for t in range(256 * 16):
        sounding = [m for part in lines[:5] for a, b, m in part if a <= t < b]
        assert sounding == sorted(set(sounding)), (t / 16, sounding)
    track = np.zeros((N, 2), "f")
    for i, line in enumerate(lines):
        print("desk", i, len(line), max(b - a for a, b, m in line), flush=True)
        for j, (t, end, m) in enumerate(line):
            pre = None if j == 0 else line[j - 1]
            post = None if j == len(line) - 1 else line[j + 1]
            a, y = play(i, t, end, m, pre, post)
            track[a : a + len(y)] += y
    # Fuse the desks with asymmetrical, short early stage reflections. The
    # large concert hall and its long tails are provided by the main mixer.
    ir = Path("/Library/Audio/Impulse Responses/Apple/03 Small Spaces/01 Rooms/01.0s Live Stage-OST.SDIR")
    import subprocess

    raw = subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(ir), "-ar", str(sr), "-ac", "2", "-f", "f32le", "-"]
    )
    impulse = np.frombuffer(raw, "<f4").reshape(-1, 2).copy()
    impulse[:220] *= np.linspace(0.0, 1.0, 220)[:, None]
    stage = np.zeros_like(track)
    for ch in [0, 1]:
        stage[:, ch] = signal.oaconvolve(track[:, ch] * 0.62 + track[:, 1 - ch] * 0.38, impulse[:, 1 - ch])[
            :N
        ]
    # Discard only FFT round-off outside the physical support of the hall.
    assert np.max(abs(stage[:Z])) < 0.0001 and np.max(abs(stage[-sr:])) < 0.0001
    stage[:Z] = 0
    stage[-sr:] = 0
    track += stage * (0.198 * np.std(track) / np.std(stage))
    track *= 10 ** (-17.6 / 20) / np.std(track[Z + 176 * B : Z + 208 * B])
    mask = abs(track) > 0.75
    track[mask] = np.sign(track[mask]) * (0.75 + 0.218 * np.tanh((abs(track[mask]) - 0.75) / 0.218))
    assert (
        np.isfinite(track).all() and np.max(abs(track)) < 1 and not track[-sr:].any() and not track[:Z].any()
    )
    assert track.shape == (N, 2) and track.dtype == np.float32
    for a, b in bridges:
        floor = min(np.std(track[Z + k * u : Z + (k + 2) * u]) for k in range(16 * a, 16 * b, 2))
        print("bridge", a, b, db(floor))
        assert floor > 1e-4
    print("peak", db(np.max(abs(track))), "rms", db(np.std(track)), "mono", db(np.std(track.mean(1))))
    for a, b in windows:
        y = track[Z + int(a * B) : Z + b * B]
        print(
            a,
            b,
            "rms",
            db(np.std(y)),
            "correlation",
            round(np.corrcoef(y.T)[0, 1], 2),
            "peak",
            db(np.max(abs(y))),
        )
    wavfile.write(out / "new.wav", sr, track)
    (out / "new.wav").replace(out / "strings.wav")


if __name__ == "__main__":
    main()
