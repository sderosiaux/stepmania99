"""What Remains — single, keyboard. Source time is in sixteenths.
The melody and accents are fixed. At the joins between rolls, refinger only
accompaniment notes to clear the solo, the held keys and the previous blow.
"""

import json
from pathlib import Path

from score import LANES, Score

from piece import beats, bpm, motto, sec, tune

home = Path(__file__).parent
drums = json.loads((home / "drums/hits.json").read_text())
hits = {
    b: {t % 16 for t, r, g in drums if t // 16 == b and r in ("kick", "tom", "snare")} for b in range(224)
}
N = 224 * 16
voice = {}


def melody(start, stop, lanes):
    notes = [(t, d) for t, p, d in tune if start * 16 <= t < stop * 16]
    lanes = "".join(lanes.split())
    assert len(notes) == len(lanes), (start, len(notes), lanes)
    for (t, d), k in zip(notes, lanes):
        voice[t] = (k, d)


# Relative pitch within each breath. Start a new register at the answer.
melody(0, 16, "1 43 2 1  4 32 1   1 43 2 32  124 3 23 1")
melody(16, 32, "42 1  4 32 32 1")
melody(32, 64, "4 32 2 1  2 1  243 2 3 1  43 2 3 1")
melody(72, 96, "143 23 2 1  4 32 43 2 3 1  143 23 4 21 4 32 2 1")
melody(96, 104, "42 12 43 2  32 21 4 2")
melody(104, 112, "1 43 2 32  3 42 32 1")
song = "143 23 41 21   43 21 43 21   243 21 43 321   123 43 323 1"
for b in (112, 152, 168, 192):
    melody(b, b + 16, song)
melody(128, 136, "243 21 3 23  4 321 43 21")
melody(136, 144, "243 212 23 43   123 43 323 13")
melody(144, 151, "32 34 3 124 4 3")
melody(184, 192, "43 2 1 32 3 43 323 1")
melody(208, 216, "143 23 41 21  4 32 1")
melody(216, 224, "243 21 43 32  14 32 13 2")
assert len(voice) == len(tune)

# Accompaniment fingers may move, unlike the notes of the written melody.
base = ["-"] * N
jumps = {}
holds = {}
fixed = {t: k for t, (k, d) in voice.items()}


def pair(k):
    return {"1": "13", "2": "24", "3": "13", "4": "14"}[k]


def accent(b, k, keys=None):
    t = b * 16 + k
    jumps[t] = keys or (pair(fixed[t]) if t in fixed else "23")


def hold(t, n, both=False):
    holds[t] = (jumps[t] if both else fixed[t], n)


def sustain(start, stop):
    for t, (k, d) in voice.items():
        if start * 16 <= t < stop * 16 and d >= 6:
            hold(t, d - 2)


for a, z in ((0, 16), (104, 136), (136, 144), (184, 190), (216, 224)):
    sustain(a, z)
# Soft punctuation at the first turn. The final cadence lands on both hands.
accent(223, 0, "24")
hold(223 * 16, 15, True)


def line(b, text, positions=None):
    text = "".join(text.split())
    assert len(text) == 16, (b, text)
    for i, k in enumerate(text):
        if positions is None or i in positions:
            base[b * 16 + i] = k


# Tom pickups and the first pluck. The alternating three-sixteenth grouping
# stays audible above the bass's offbeats.
plucks = ("1324 1324 1324 1324", "1423 1423 1423 1423")


def pluck(b, positions):
    line(b, plucks[b % 2], positions)
    for j, n in zip(motto(b), ("134231", "1324312")[b % 2]):
        t = b * 16 + j
        if t not in voice:
            base[t] = n


for b in range(16, 32):
    mask = hits[b].copy()
    mask.update(motto(b))
    if b >= 24:
        mask.update(range(0, 16, 2))
    pluck(b, mask)
    if b >= 20:
        accent(b, 0, "14" if b in (20, 24) else None)
    if b >= 24:
        accent(b, 12)
for b in (22, 23):
    hold(b * 16, 4)
for b, k in ((28, 6), (29, 10), (30, 10)):
    accent(b, k)

# Broken 3+3+3+3+2 phrase, answered with two-beat staircases.
for b in range(32, 64):
    cut = (
        {0, 4, 6}
        if b == 63
        else set(range(0, 16, 2))
        if b == 62
        else set(range(16))
        - (
            {1, 5, 13, 15}
            if b in (32, 34, 36, 38, 40, 44, 46, 48, 52, 60)
            else {1, 9}
            if b in (33, 37, 41, 45, 49, 53, 61)
            else set()
        )
    )
    pluck(b, cut)
    if b == 58:
        base[b * 16 + 1] = "-"
    if b == 63:
        for i in range(8, 16):
            base[b * 16 + i] = "-"
    accent(b, 0, "14" if b % 8 == 0 else None)
    if b < 62:
        accent(b, 6 if b % 2 == 0 else 11, "24" if b % 2 == 0 else "13")
        if b in (35, 43, 47, 51, 55, 56, 57, 58, 59):
            accent(b, 12 if b % 2 == 0 else 4)
for b, k in ((36, 6), (37, 10), (52, 6), (52, 14), (53, 6), (60, 10)):
    accent(b, k)
for b in (38, 46, 54, 60, 61, 62):
    hold(b * 16, 4)
    for i in (1, 3):
        base[b * 16 + i] = "-"
for b in range(64, 68):
    for k, chord in zip((0, 6, 12), ("14", "23", "14")):
        accent(b, k, chord)
        if k < 12:
            hold(b * 16 + k, 4, True)
roll = "1324 2314 2314 1324"
for b in (68, 69, 70, 71, 190, 191):
    line(b, roll if b in (70, 191) else "1234 3241 4231 2341", beats(b))
    accent(b, 0, "13" if b == 190 else "14")
    if b in (68, 69, 190):
        accent(b, 8, "23")
    if b == 68:
        accent(b, 4, "23")
        accent(b, 8, "14")
        accent(b, 12, "23")

# Techno riff. An answering run of toms closes each four-bar group.
dark = ("1324 3142 1324 3124", "2134 2143 1234 3241", "1423 1423 4123 4213", "1234 2143 4213 4321")
for b in range(72, 96):
    k = b % 4
    off = {1, 5, 13} if k == 0 else {1, 9} if k == 1 else set()
    if b in (84, 85, 92, 93):
        off = {1} if b == 84 else set()
    if b == 95:
        off = {1, 3, 5, 9}
    line(b, dark[k], set(range(16)) - off)
    accent(b, 0, "14" if b % 8 == 0 else None)
    if b != 95:
        accent(b, 12)
        if (b % 4 == 0 and b != 92) or b in (85, 86, 93, 94):
            accent(b, 4)
for b, k in (
    (76, 6),
    (76, 14),
    (77, 6),
    (77, 10),
    (82, 6),
    (83, 10),
    (84, 10),
    (88, 6),
    (88, 14),
    (89, 6),
    (89, 10),
    (91, 10),
    (92, 6),
    (93, 10),
):
    accent(b, k)
for b in (78, 86, 90, 94):
    hold(b * 16, 5)
    for k in (1, 3, 4, 5):
        base[b * 16 + k] = "-"
    jumps.pop(b * 16 + 4, None)
for b in (76, 88):
    jumps[b * 16] = "13"
    jumps.pop(b * 16 + 4, None)

# The same line of 36 attacks is heard first without any accompaniment.
# Let the high note ring over its first two offbeats. The bass rejoins
# eight sixteenths into the bar. Each new wave adds a brighter subdivision.
sky = (
    "1234 2134 2314 3214",
    "2314 3214 2341 3241",
    "4321 3241 3241 2314",
    "2134 2314 3124 3214",
    "1324 2134 2314 3241",
    "3214 3214 2314 3214",
    "4123 4213 4123 4213",
    "2134 2314 3241 3241",
    "2134 2134 2314 3214",
    "2341 3241 2341 3214",
    "4312 3421 4312 3421",
    "3214 3214 2134 2314",
    "1324 2314 3241 4321",
    "4312 3412 3241 2314",
    "3124 3214 2314 3214",
    "1324 2314 4321 3241",
)
for wave, start in enumerate((112, 152, 168, 192)):
    for j, text in enumerate(sky):
        b = start + j
        # These jumps stay precisely in place even in the quiet statement.
        if j in (0, 8):
            accent(b, 0)
        if j in (0, 4, 8):
            accent(b, 6, "14")
            hold(b * 16 + 6, 6)
        if j in (2, 6, 10, 13, 15):
            accent(b, 0)
        if j in (0, 4, 8):
            accent(b, 14)
        if j in (3, 7):
            accent(b, 10)
        if not wave:
            continue
        gaps = set()
        if j in (0, 4, 8):
            gaps = {5, 7, 9, 11}
        if wave == 1 and j in (1, 5, 9, 11):
            gaps.update((1, 5, 13))
        if j in (2, 6, 10) and (j == 2 or wave == 1):
            gaps.update((1, 3, 5, 7))
            hold(b * 16, 6)
        if j == 15:
            gaps = {1, 3, 5}
        if j in (3, 7):
            gaps.update((1, 9) if wave < 3 else (9,))
        if j in (10, 13):
            gaps.update((1,))
        if j == 11:
            gaps.update((5,))
        line(b, text, set(range(16)) - gaps)
        if j in (1, 5, 9):
            accent(b, 0)
        if j in (1, 3, 5, 7, 9, 11, 12, 13, 14):
            accent(b, 12)
        if j in (1, 5, 9):
            accent(b, 4, "13")
        if wave >= 2 and j in (3, 6, 7, 10, 11, 13, 14):
            accent(b, 4, "14")
        if wave == 3 and j in (1, 5, 9, 11, 14):
            accent(b, 8, "23")
        if j in (6, 10) and wave >= 2:
            accent(b, 8, "13")
        if j == 15:
            hold(b * 16, 5)
for start in (112, 152, 168, 192):
    accent(start + 12, 4, "24")
    accent(start + 12, 8, "13")
# Side drums under the rising melody. Keep clear of toms on a soft release.
for b in range(136, 150):
    line(b, roll, hits[b])
    for k in hits[b]:
        t = 16 * b + k
        if t in voice and (b < 146 or k in (0, 6)):
            accent(b, k)
    if b >= 148:
        accent(b, 0, "14")
for b in (144, 145):
    hold(16 * b, 6)
hold(148 * 16, 6)
for i in (1, 3, 5):
    base[148 * 16 + i] = "-"
accent(150, 0, "13")
hold(150 * 16, 10, True)


# Strip away one subdivision at a time, then let the cello close.
for start in (96, 208):
    for i in range(8):
        b = start + i
        mask = hits[b].copy()
        if i < 5:
            mask.update(range(0, 16, 2))
        if i == 0:
            mask.update(range(1, 16, 2))
        if i == 1:
            mask.update((3, 7, 11, 15))
        if i == 2:
            mask.update((7, 11))
        line(b, sky[i], mask)
        if i != 7 or start == 96:
            accent(b, 0)
        if i < 3:
            accent(b, 12)
        if i >= 3 and 16 * b in voice:
            hold(b * 16, min(voice[b * 16][1] - 1, 8 if i < 6 else 14))
for k in (6, 14):
    accent(208, k)
accent(209, 0, "14")
for t, (key, n) in holds.items():
    assert 3 <= n <= voice.get(t, ("", 16))[1]
    for i in range(1, n):
        if t + i in jumps:
            if t + i in voice:
                raise AssertionError((t, i))
            del jumps[t + i]


# Determine literal keys, or nearest playable fingering for a roll.
def solve():
    allkeys = "1234"
    locks = [set() for _ in range(N)]
    for t, (keys, d) in holds.items():
        for n in range(t + 1, min(N, t + d + 2)):
            locks[n].update(keys)
            if n < t + d:
                for key in keys:
                    locks[n].add(str(((int(key) - 1) ^ 1) + 1))
    # A state remembers the last two hits and the run length on each hand.
    # Keep the lowest-cost path into each state, then commit at unique joins.
    ways = {("", 0, 0, ""): (0, [])}
    out = []
    for t, target in enumerate(base):
        if t in jumps:
            preferred = jumps[t]
            assert fixed.get(t, "") in preferred, (t, preferred, fixed.get(t))
            choices = [(preferred, 0)]
        elif t in fixed:
            choices = [(fixed[t], 0)]
        elif target != "-":
            choices = [
                (k, 0 if k == target else (4 if abs(int(k) - int(target)) == 1 else 5)) for k in allkeys
            ]
        else:
            choices = [("", 0)]
        new = {}
        for keys, penalty in choices:
            if locks[t].intersection(keys):
                continue
            for (prev, left_run, r, old), (cost, path) in ways.items():
                if any(k in prev for k in keys):
                    continue
                ll = left_run + 1 if "1" in keys or "2" in keys else 0
                rr = r + 1 if "3" in keys or "4" in keys else 0
                if max(ll, rr) > 3:
                    continue
                extra = penalty
                if max(ll, rr) == 3:
                    extra += 6
                if len(keys) == 1 and keys in old:
                    extra += 4
                if len(keys) == 1 and prev and min(ll, rr) == 0 and max(ll, rr) == 2:
                    extra += 1
                state = (keys, ll, rr, prev)
                if state not in new or cost + extra < new[state][0]:
                    new[state] = (cost + extra, path + [keys])
        assert new, (t // 16, t % 16, choices, locks[t], ways.keys())
        ways = new
        if len(ways) == 1:
            state = next(iter(ways))
            out += ways[state][1]
            ways[state] = (0, [])
    out += min(ways.values())[1]
    return out


keys = solve()
score = Score()
enc = {s: k for k, s in LANES.items()}
for b in range(224):
    code = "".join(enc[s] for s in keys[b * 16 : b * 16 + 16])
    data = [(t % 16, int(k), d) for t, (s, d) in holds.items() if t // 16 == b for k in s]
    score.bar(" ".join(code[i : i + 2] for i in range(0, 16, 2)), *data)
for t, p, d in tune:
    assert voice[t][0] in keys[t]
    for b in (152, 168, 192):
        if 112 <= t // 16 < 128:
            assert keys[t] == keys[t + (b - 112) * 16]
for b in list(range(16)) + list(range(104, 136)) + [151] + list(range(184, 190)) + list(range(216, 224)):
    assert all(bool(keys[t]) == (t in voice) for t in range(16 * b, 16 * b + 16))
for b in (68, 69, 70, 71, 190, 191):
    assert [i for i in range(16) if keys[b * 16 + i]] == beats(b)
for b in range(64, 68):
    assert holds[b * 16] == ("14", 4) and holds[b * 16 + 6] == ("23", 4)
    assert keys[b * 16 + 12] == "14" and b * 16 + 12 not in holds
assert holds[150 * 16] == ("13", 10) and holds[223 * 16] == ("24", 15)
assert not any(row != "0000" for row in score.rows()[151 * 16 : 152 * 16])
# Each arrow starts with an actual instrument. Also works before rendering
# the synth, in which case pattern.json has not been created yet.
events = home / "pattern.json"
if events.exists():
    attacks = set(voice) | {t for t, r, g in drums} | {n[0] for n in json.loads(events.read_text())}
    assert all(t in attacks for t, k in enumerate(keys) if k)
# At 140 BPM, 94 rows fit in a half-open 10-second interval.
peak, count_bar = max((sum(map(len, keys[i : i + 94])), i // 16) for i in range(N))
assert 105 <= peak <= 113
s = score.render(
    title="What Remains",
    artist="Astra",
    music="music.ogg",
    jacket="jacket.png",
    bpm=bpm,
    zero=sec(0),
    level=11,
    preview=(258, 19),
)
if __name__ == "__main__":
    (home / "chart.sm").write_text(s, encoding="utf-8")
    print(f"{sum(map(len, keys))} arrows, peak {peak / 10:.1f}/s from bar {count_bar}")
