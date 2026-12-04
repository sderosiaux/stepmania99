# Arcade: game spec

Nine keyboard micro-games behind one key, each built on the four arrows of the rhythm game and each testing or training one ability: reaction, sight, memory, inner tempo, speed, two-handed control, vocabulary, and the main game itself under roguelite pressure.

This file is the design contract for the agents that build the arcade. Part A holds the rules every game shares. Part B has one section per game. Anything a game section does not say, Part A decides. Anything neither says is an open question (end of file), not a free choice.

---

# Part A: the arcade

## A1. Concept

A mosaic of nine tiles in the desktop app and the web build. Each tile is a short game with one rule set, one number to beat, and a history that remembers when you played. Three of them are instruments (the number is the point), two are record ladders, four are progression games with unlocks.

| Tile | Family | One line |
|---|---|---|
| Reflex | instrument | An arrow pops up in its column, press it (exists) |
| Vision | instrument | Read the center arrow and spot the flash at the edge, in a fraction of a second |
| Tempo | instrument / ladder | Keep the beat after the metronome stops |
| Memory | ladder | Repeat a growing sequence of arrows |
| Ramp | ladder | An endless stream that speeds up until you break |
| Run | progression | A roguelite of chart sections with cards between floors |
| Siege | progression | The chart attacks the core from four sides |
| Split | progression | One orb per hand, catch gems and dodge walls in time |
| Words | progression | Type the translation before the word lands, English and French |

## A2. Player fantasy

"My hands and eyes are instruments, and this is the lab where I tune them." Mechanically: the same four arrows mean something different in every room. In Reflex they answer a light, in Tempo they replace a metronome, in Siege they aim, in Split they place, in Memory they recall.

## A3. Design principles

1. **One rule per game, learnable in one try.** The intro card explains the rule in two sentences at most. If a game needs a third sentence, the rule is wrong.
2. **The arrows keep their meaning.** ← ↓ ↑ → are always the same keys (arrows or S D K L, a dance pad too), always in that left-to-right order, always in their lane colors (pink, cyan, green, orange). A game may place them differently (Siege puts them on four sides, Vision on a ring) but the direction of a key never contradicts the side of the screen where its target is. The one exception is designed: Split's Swap (B8), announced a bar ahead, is the arcade's only rule inversion.
3. **Under two minutes per attempt, except the three long games.** Reflex, Vision, Tempo, Memory, Ramp and a Split track fit a coffee break. Run, Siege and Words are the long sessions (5 to 15 minutes).
4. **Every number has a history.** Each finished attempt is kept with its date and time. Instruments show by time of day; ladders show the best and the last runs; progression games show unlocks.
5. **Measurement games never lie about time.** A reaction is measured from the frame that drew the stimulus to the event timestamp of the press. A rhythm tap is measured on the audio clock with the player's calibrated offset. No game may time anything with `setTimeout` or with the frame a press was processed in.
6. **Progression adds rules.** As a ladder or progression game advances, the player meets a new pattern kind, an inverted rule or a new verb. Speed alone never counts as a new stage.

## A4. Entry and navigation

- **Key:** the physical key `KeyQ` on song select (solo only, as Reflex today). On an AZERTY keyboard that key is labelled **A**, and the player calls the arcade "the A menu". Every label that names this key reads the layout (`navigator.keyboard.getLayoutMap()` where available, `Q` otherwise).
- **Visible entry:** an `Arcade` button in the song-select header, next to Jukebox, showing that key label. The arcade is now a real feature, not an easter egg.
- **Deep links:** `?arcade` opens the mosaic after the title screen; `?arcade=<tile id>` opens a game's intro card; `?reflex` keeps working and opens Reflex.
- **Mosaic:** 3 × 3 tiles. Rows: Reflex, Vision, Memory / Tempo, Ramp, Split / Run, Siege, Words. Arrow keys move the selection, Enter opens the game's intro card, Esc returns to song select.
- **Esc everywhere:** in the short games (Reflex, Vision, Memory, Tempo), Esc during an attempt stops it, not saved. The games with music (Ramp, Run, Siege, Split) and Words open a pause card first, as gameplay does; Esc on it stops the attempt (not saved; in Run it counts as losing the run). On an intro or results card, Esc returns to the mosaic.
- **Focus lost:** games timed against frames (Reflex, Vision, Memory) drop the attempt. Tempo drops it too: resuming in silence would need a cue the game forbids, and resuming with new clicks would hide a second attempt inside the first. The games with music (Ramp, Run, Siege, Split) pause, as gameplay does, including when focus is already gone as the song starts. Words pauses.

## A5. Tile anatomy

Each tile shows the game name, its one-line rule, an animated glyph in lane colors (a few seconds of loop, CSS only), and one status line:

- instruments: best and usual (median of the last 10), plus "new" if never played;
- ladders: best, with the date it was set;
- progression games: stars / rank / tier, whatever the game's progression unit is.

The selected tile is lifted and glows; the others stay dim. No tile is locked.

## A6. Shared screen flow

`mosaic → intro card → attempt → results card → (again | mosaic)`

- **Intro card:** title, the rule in at most two sentences, keys, the game's options if it has any (tier, direction, start checkpoint) chosen with ← →, and the history panel.
- **Results card:** the attempt's number large, its comparison (new best / vs usual / first run), the two or three secondary stats that explain it, the history panel, `Enter` again, `Esc` back.
- **History panel:** per game. Instruments: per input (keyboard / pad), best, median by time of day (night 0-6, morning 6-12, afternoon 12-18, evening 18-24), last 4 attempts with date and hour. Ladders and progression games: best, last 4 attempts, progression state.

Reflex already follows this flow; it is the reference implementation.

## A7. Shared laws

| Law | Applies to | Rule |
|---|---|---|
| Lane input | all but Words | Lanes come from the game's input manager: keyboard arrows, S D K L, dance pad. Each press carries its event timestamp and its source. |
| Frame timing | Reflex, Vision, Memory | A stimulus counts as shown from the rAF timestamp of the frame that draws it. |
| Audio timing | Tempo, Ramp, Run, Siege, Split | Times are song time on the audio output clock; presses are mapped through it with the settings' offset. |
| Judgment | Tempo, Ramp, Run, Siege | The game's windows: 22.5 / 45 / 90 / 135 / 180 ms. Great or better keeps a combo, unless a game says otherwise. |
| Sources | instruments | Keyboard and pad attempts are stored apart and never compared. |
| Records | all | Arcade attempts never touch song records, play counts or personal levels. |
| Protocol | all | A game's rules and numbers are its protocol. Changing them means a new storage key, never two protocols mixed in one history. |
| Saved data | all | Each game stores under `sm99.arcade.<game>.v1` (Reflex keeps `sm99.reflex.v3`). Data is checked on load; anything malformed is dropped, never repaired. |

## A8. Art direction (shared)

- Same world as the game: synthwave background, neon extruded arrows, bloom, the four lane colors. Night and Focus effects settings apply.
- Each game adds one signature element and nothing else: Vision the mask burst, Tempo the silent ring, Memory the four sockets, Ramp the stage banner, Run the floor map, Siege the core, Split the two orbs, Words the falling glass cards.
- Text is DOM over the canvas, as in the game (Orbitron numbers, Chakra Petch text). Big numbers are for the one number that matters.

## A9. Sound (shared)

- Sound effects come from the game's existing set (`assist-clap`, `ui-*`, `combo-break`, `mine-explode`, `clear-fanfare`…) plus one new primitive: **lane tones**, four short synthesized notes of a major-seventh chord, one per lane (← C, ↓ E, ↑ G, → B), used by Memory and Tempo's polyrhythm tier.
- Only Run, Siege, Split and Ramp have music. The others are silent or clicked: music would give a rhythm to lean on.

## A10. Technical constraints that shape design

- Runs in the Electron desktop app (Chromium) and in a desktop browser. Keyboard first; pad where the game says so. Not designed for touch.
- One WebGL stage for the whole app; a game adds its own objects to it and removes them when it leaves.
- 60 Hz or 120 Hz displays: anything timed in frames (Vision) measures the refresh rate first.
- `localStorage` only; no server.

## A11. Delivery

One pull request. The shell (mosaic, card flow, history panel, storage helper, lane tones, the layout-aware key label, a helper to play a chart outside song select) lands first; then each game is built against it, in parallel, in its own files. Each game ships with tests for its rules and a screenshot of each of its screens.

---

# Part B: the games

Every section follows the same order: concept, loop, controls, rules, progression, representative situations, feedback, failure, numbers and storage, edge cases, validation, contract.

## B1. Reflex (exists)

No change to the rules. It moves under the arcade: Esc on its card returns to the mosaic, its tile shows best and usual, its storage stays `sm99.reflex.v3`. Its history must survive the move intact.

---

## B2. Vision

**Concept.** Read a tiny arrow at the center and notice a flash at the edge, both shown for a few frames and then covered by a mask. The display time shrinks while you succeed and grows when you fail; your number is the shortest time at which you still get both right.

**Fantasy.** "I take in the whole screen in one glance."

**Loop.** `fixate → flash (center arrow + edge target) → mask → answer center → answer edge → display time adapts → next`

**Controls.** Two presses per trial, in this order: the center arrow's direction, then the side where the edge target appeared (← left, → right, ↑ top, ↓ bottom). No time limit on answers. Keyboard only (a pad would add a foot delay that has nothing to do with sight).

**Rules.**
- **Trial.** A fixation dot shows for a random 500 to 1000 ms. Then, for D frames, the center shows a small white arrow (direction drawn at random) and one of four ring positions shows the target, a white star. Then all five positions show a mask (scrambled arrow fragments) for 200 ms. Then the screen asks.
- **White only.** The center arrow is white, not lane-colored: color would give the direction away.
- **Success.** Both answers right. A trial with one wrong answer is a failure.
- **Staircase.** D starts at 16 frames at 60 Hz (the same 267 ms at any refresh rate). Two successes in a row lower D; one failure raises it. The step is 3 frames until the second reversal, then 1 frame. D never goes below 1 frame.
- **End.** After 8 reversals, or 60 trials. The **threshold** is the mean display time, in ms, over the last 6 reversals.
- **Honest frames.** Before the first trial, the game measures the refresh interval (median of 60 frames). For each trial, it checks the time between the frame that showed the stimulus and the frame that showed the mask, and the gaps right after each of them (a late frame shows there). Anything more than half a frame off: the trial is discarded and repeated silently at the same D, not counted. After 30 replays the attempt stops, unsaved, and says the display keeps dropping frames.
- **Steps in frames.** D moves in frames, so a step is ~17 ms at 60 Hz and ~4 ms at 240 Hz. On very high refresh rates the staircase converges more slowly (simulated at 240 Hz: about one attempt in five ends at the 60-trial cap with fewer than 8 reversals; the threshold then averages the reversals there are, and the card says so). Each attempt stores its refresh rate; history is not split by rate.

**Progression.** Four levels, chosen on the intro card; the next one unlocks when a threshold at or under 120 ms is reached on the current one.

| Level | What changes | What the player must learn |
|---|---|---|
| 1 Focus | center arrow only, no ring | read direction at a glance |
| 2 Split | ring target at 30 % of screen height from center | split attention without moving the eyes |
| 3 Clutter | 16 dim distractor shapes around the ring; the target is the only star | find the odd one out at the edge |
| 4 Wide | ring at 45 % of screen height, clutter on | the far edge of the field |

**Representative situations.** First trial at 267 ms: easy, both read clearly. Around trial 15 the display is ~80 ms and the center arrow starts to feel like a guess; the mask makes it impossible to "look again". On level 3, the first clutter trial usually fails: the eye catches a distractor first.

**Feedback.** After the two answers: center and ring position flash green or red; the current display time shows small at the bottom ("83 ms"). No score until the end. The mask is the signature: a short burst of fragments in the lane colors.

**Failure.** None. Every attempt ends with a threshold.

**Numbers and storage.** Number: threshold in ms (lower is better), per level. History per level, per time of day (an instrument). Store each attempt with date, level, refresh rate, threshold, trial count, discarded-trial count.

**Edge cases.** Window resized mid-attempt: drop the attempt (positions changed). Refresh rate under 50 Hz: refuse to start and say why. A key pressed during the flash or the mask: ignored (answers open after the mask), judged by its own timestamp even when read later. A window too narrow for the level's ring: refuse to start and say why. A dark field covers the backdrop during attempts, so a target never sits on the sun.

**Validation.** PASS: two attempts on the same level within a day give thresholds within 20 % of each other. PASS: level 2 thresholds are clearly higher than level 1 for the same player. FAIL: thresholds move with frame drops (check the discarded count).

**Contract.** Display times are counted in frames and checked against measured frame times. The mask is mandatory. The center arrow is never colored.

---

## B3. Tempo

**Concept.** Eight clicks give the tempo, then silence. Keep tapping on the beat that no longer plays. Every tap is judged against the invisible grid; the first tap out of the Great window ends the attempt. Your number is how many silent beats you held.

**Fantasy.** "I am the metronome."

**Loop.** `listen → tap along → silence → tap → see early/late → correct → hold or break`

**Controls.** Any lane key is a tap (keyboard or pad). In the polyrhythm tier, ← ↓ are the left hand's stream and ↑ → the right hand's.

**Rules.**
- **Intro.** 8 clicks (accent on beats 1 and 5). Taps during the intro are judged and shown but do not count.
- **Silence.** From beat 9, nothing plays. The grid continues. Each tap is matched to the nearest grid beat of the tier's pattern and judged with the game's windows, offset applied.
- **Break.** The attempt ends on the first tap outside Great (more than 90 ms off), a second tap matched to a beat already tapped, or a grid beat that passes 90 ms without a tap.
- **Clear.** 128 silent beats held clears the tier; the attempt ends there.
- **Correction is the game.** Feedback after each tap shows how early or late it was. The player sees drift coming (late, late, later) and corrects before it breaks.

**Progression.** Eight tiers. Holding 64 silent beats on a tier unlocks the next. Each tier changes what "the beat" is:

| Tier | Pattern | Why it is different |
|---|---|---|
| 1 Pulse | 100 BPM, every beat | learn the game |
| 2 Fast | 150 BPM, every beat | shorter intervals, less time to correct |
| 3 Slow | 60 BPM, every beat | surprise: slow is harder, long intervals drift more |
| 4 Eighths | 100 BPM clicks, tap eighth notes | subdivide in your head |
| 5 Offbeat | 100 BPM clicks, tap between them | hold a beat against the one you heard |
| 6 Accelerando | intro speeds from 100 to 120 BPM, continue at 120 | land on a tempo you only heard twice |
| 7 Swing | tap swung eighths (2:1) | an uneven grid |
| 8 Three over two | left hand 3 per bar, right hand 2 per bar, two lane tones in the intro | two clocks at once |

**Representative situations.** Tier 1, first attempt: break around beat 20, three "late" in a row before it. Tier 3: the player who held 128 at tier 2 breaks at 30 and understands that slow is its own skill. Tier 5: the first offbeat taps land on the beat out of habit.

**Feedback.** A large ring at the center pulses with each click during the intro and stays dark in silence. Each tap flashes the ring in the judgment's color and drops a dot on an early / late track under it (like the calibration screen). The silent-beat count is the big number. On a break, the ring cracks and the card says where: "beat 41, 96 ms late".

**Failure.** The break ends the attempt. Retry is instant (Enter).

**Numbers and storage.** Number: silent beats held, per tier. Secondary: mean offset (early or late tendency) and tempo drift over the last 8 taps ("slowing down 2.1 %"). History per tier, per input, with date and hour. Store tier, beats held, offsets of the silent taps.

**Edge cases.** No tap at all after the intro: break at beat 9 + 90 ms. Taps faster than the pattern: the extra tap matches a beat already tapped, break. Calibration offset changed mid-session: applies from the next attempt. A break is stored rounded away from zero (90.04 ms is kept as 90.1), so a stored break is always past the window. Focus lost: the attempt is dropped (see A4).

**Tier details as built.** Swing is 100 BPM with soft clicks on the swung offbeats during the intro. Three over two is a 2-beat bar at 100 BPM: the right hand on the beats, the left at 0, ⅔ and 1⅓ of the bar, each hand's lane tone in the intro. Accelerando's intro runs 100, 104, 108, 112, 116, 120, 120 BPM. Every grid point counts as a beat (an eighth note on Eighths, each tap of either hand on Three over two), so clearing Slow takes about two minutes.

**Validation.** PASS: a player holds 32 silent beats on tier 1 within three attempts. PASS: most players hold fewer beats on tier 3 than on tier 2. FAIL: breaks feel random rather than announced by the early / late track.

**Contract.** No visual or audio cue on the beat during silence, ever. Judging on the audio clock with the offset, like gameplay.

---

## B4. Memory

**Concept.** The board plays a sequence of arrows with their tones; you play it back. Each round adds one arrow. Your number is the longest sequence you repeated.

**Fantasy.** "I hold a melody of arrows in my head."

**Loop.** `watch and listen → repeat → round +1 → (new rule appears) → repeat`

**Controls.** Lane keys. Untimed answers, but no more than 3 s between two presses.

**Rules.**
- **Board.** Four dim arrow sockets in a row, lane order, fixed positions. A step lights its socket and plays its lane tone. No music.
- **Accumulation.** Round n plays round n−1's sequence plus one new arrow at the end. The first round has 3 arrows.
- **Random, with idioms.** New arrows are random, except that 1 in 5 additions completes a short idiom when it can (a staircase ←↓↑→, a trill ←→←→, a reversal). No lane three times in a row before round 8.
- **Grouping.** The call leaves a slightly longer gap every 4 arrows, so a long sequence reads as groups.
- **Mistake.** A wrong arrow, or 3 s without a press, costs one of 3 lives; the correct arrow flashes, then the same round plays again.
- **End.** 0 lives.

**Progression (within an attempt, by sequence length).** The rules widen as the sequence grows; the player meets each change once, at a fixed length:

| From length | Change |
|---|---|
| 8 | the call plays 10 % faster, then another 10 % every 4 lengths |
| 10 | **Reverse rounds**: every third round is announced by the sockets turning white and a falling tone; play it backwards. The next round goes forward again |
| 14 | **Jumps**: a step can light two sockets at once; press both within 80 ms |

**Across attempts.** Reaching length L unlocks starting a later attempt at L − 4 (chosen on the intro card), so a strong player does not replay the trivial rounds.

**Representative situations.** Round 1 (3 arrows) to 7: pure recall, easy. Length 10: the first white board; most players fail it once, then understand. Length 14: the first jump lands inside a group and breaks the chunk the player had built.

**Feedback.** Socket lights and tones during the call; your press lights its socket with the same tone; a wrong press buzzes and the socket that was due flashes. The length is the big number; lives are three small pips.

**Failure.** Three lives; a mistake replays the round.

**Numbers and storage.** Number: longest sequence repeated. Secondary: reverse rounds passed, mistakes. Best and last 4 attempts. Store date, start length, best length, mistakes.

**Edge cases.** A press during the call: ignored. A second key within 80 ms of the last right step: a mistake only when it is not the step now due (a stray finger); the next right step, however fast, is right, since answers are judged on order and never on timing. The 3 s limit starts when the call's last light goes out. A suspended audio context is woken by the key that starts the round, which waits for it.

**Numbers as built.** 600 ms per step in the call, a 320 ms gap every 4 arrows, a 1.3 s announce before a reverse round, a 1.7 s pause after a mistake. From length 14, one addition in four is a jump (the 14th arrow always is). Each lost life is stored with its length and kind (wrong, late, jump, double); stored lengths above 999 are treated as damage.

**Validation.** PASS: a new player reaches length 8 on a second attempt. PASS: the reverse round is understood from the board turning white and the falling tone, without reading. FAIL: players lose their first life to timeouts (3 s is too short).

**Contract.** Answers are judged on order only, never on timing. No music. Sockets never move.

---

## B5. Ramp

**Concept.** An endless stream of arrows in the game's own scrolling playfield. Every 8 bars the tempo rises 5 % and the stream gets new kinds of patterns. Your number is the stage you reached.

**Fantasy.** "How fast can I really read?"

**Loop.** `read and hit → stage up (faster, new pattern kind) → life drains → break`

**Controls.** Lane keys, keyboard or pad. The normal gameplay keys apply (pause, quit).

**Rules.**
- **Stream.** Sixteenth notes (4 per beat) generated without a song, over a click track (kick on every beat, accent on each stage change).
- **Stage.** 8 bars (32 beats). Stage n runs at `100 × 1.05^n` BPM.
- **Pattern kinds by stage.** 0-4: single notes, no lane twice in a row. 5-9: plus a jump on every beat. 10-14: plus two-note jacks. 15 and up: plus occasional hands (three arrows).
- **Life.** The game's life bar and life rules, no refill between stages. The attempt ends when life is empty.
- **Rate setting ignored.** Always 1.0×; scroll speed is the player's own setting.

**Progression.** Every 5 stages reached unlocks starting there (checkpoints 0, 5, 10, 15…) on the intro card. The best stage is kept per checkpoint start, because starting fresh at stage 15 is harder than arriving there warm.

**Representative situations.** Stage 0 to 4: a warm-up for him. Stage 10 (~163 BPM, 10.9 notes/s): the first jacks interrupt the stream reading. Stage 15+ (~208 BPM): hands appear, the life bar starts to move.

**Feedback.** The playfield and HUD of the game. A stage banner on each change ("STAGE 11 · 171 BPM"), background energy rising with the stage. On the break: the stage, the BPM and the notes per second reached.

**Failure.** Life at zero ends the attempt.

**Numbers and storage.** Number: stage reached. Secondary: BPM and notes per second at the break, accuracy. Best per checkpoint, last 4 attempts.

**Edge cases.** Pause: allowed (the clock stops), as in gameplay; Esc on the pause card stops the attempt, not saved. A generated pattern must never ask for the same lane faster than a sixteenth at the current tempo (no impossible jacks), nor complete a four-note trill. The player's No hands / No mines never apply (the stream is played as written).

**Numbers as built.** One bar of clicks before the first note. From stage 10, one two-note jack per bar; from stage 15, one hand every other bar. 40 stages are generated from the start checkpoint; a stored stage past them is damage. The beat is the assist clap, the stage accent the grade slam (no kick sample exists, and A9 allows no new sound but lane tones). Notes per second is BPM × 4 / 60 (a jump counts once).

**Validation.** PASS: the break is caused by speed, not by a pattern that feels unfair. PASS: an attempt from stage 0 lasts 3 to 6 minutes for a strong player.

**Contract.** Generated stream, no song. Arcade attempts never reach personal levels or records.

---

## B6. Run

**Concept.** A roguelite of the main game. Seven floors: six sections of real charts from your library, then a full chart as the boss. Your life bar carries from floor to floor. Between floors you pick one card out of three: boons that keep you alive, or pacts that make the run harder and multiply your score.

**Fantasy.** "I'm pushing my luck through my own library."

**Loop.** `pick a chart (1 of 2) → play its section → pick a card (1 of 3) → next floor → … → boss`

**Controls.** Gameplay keys during floors. On the map and card screens: ← → to choose, Enter to confirm (↑ confirms too, one second after the screen comes up, for a dance pad).

**Rules.**
- **Comfort level R.** The median level of the last 20 charts the player cleared with grade A or better (from the score book), using the personal level when it exists, the chart's level otherwise. Fewer than 5 such charts: R = 6.
- **Floors.** Target levels: R−1, R−1, R, R, R+1, R+1, and the boss at R+1. Ascension adds 1 to every floor. No target goes under level 1. The intro card shows the range the chosen Ascension gives.
- **Route choice.** Each floor offers two charts near the target level, from two songs not played yet in this run, each shown with title, level and its personal weak patterns when known ("jacks, hands"). When only one fresh song is left, it comes first, next to the nearest song already played; when none is left, every song is back. Choosing is a decision about your own weaknesses.
- **One chart per difficulty.** A song can hold two charts under one difficulty name (an Edit is read as a Medium). A loaded song is searched by difficulty, which finds the first one, so only that one is offered, counted for R and played.
- **Section.** 40 s of the chart, cut on measure boundaries, starting where the note density reaches the chart's median. Played once, no loop, failing allowed.
- **As written.** Floors play the chart as written: the player's No hands and No mines settings never apply. Clean Sweep's mine removal does.
- **Life.** Starts at the game's initial life, carries across floors, no refill except from cards.
- **Death.** Life at zero ends the run. Esc in the pause menu abandons the run, which counts as a death on the current floor. Between floors (route, loading, cards) Esc asks first and a second Esc abandons the same way; while it asks, any other key, ↑ included, only takes the question back.
- **Score.** Sum of the floors' scores × the run's multiplier (starts at 1).

**Cards.** Starting pool of 8, plus 4 unlocked over runs. A card's text is one line.

| Card | Kind | Effect | Lasts |
|---|---|---|---|
| Second Wind | boon | +25 life | now |
| Shield | boon | the next miss, boo, or Great or Good that Glass makes cost life costs no life and keeps the combo; up to 3 charges. A plain Good, a freeze NG and a mine are not absorbed | until used |
| Steady Hands | boon | Great, Good and Boo cost no life and keep the combo. Misses, freeze NGs and mines still cost | next floor |
| Clean Sweep *(unlock)* | boon | mines removed; every 50 combo gives +5 life | next floor |
| Overdrive | pact | music at 1.1× | next floor; ×1.25 for the run |
| Sudden | pact | notes appear only in the 55 % of the field nearest the receptors | next floor; ×1.2 for the run |
| No Regen | pact | no judgment gives life: Marvelous, Perfect, Great and held freezes. Under Vampire, Marvelous still does; cards still heal | rest of the run; ×1.3 |
| Glass | pact | only Perfect and better keep the combo, and a Great or a Good costs 5 life (a Boo's cost: a worse hit never costs less than a better one) | rest of the run; ×1.4 |
| Vampire *(unlock)* | pact | Marvelous gives double life; a miss costs double | rest of the run; ×1.2 |
| Hidden *(unlock)* | pact | notes vanish in the 40 % of the field nearest the receptors | next floor; ×1.2 for the run |
| All In *(unlock)* | pact | the multiplier doubles; life drops to 30 if it is higher (never a heal); offered once per run | now |
| Breather | boon | the next floor's target level is one lower | next floor |

Glass and Steady Hands carry a life cost because in this game the combo counts for neither the score (a percentage of judgments) nor the life (a fixed change per judgment, 0 for a Good). A card that only moved the line that keeps the combo would change nothing.

No Regen blocks every judgment that heals, not only Marvelous and Perfect: a Great (+0.5) and a held freeze (+1) heal too, and the matrix needs Vampire's Marvelous to be the only judgment left that heals.

Sudden and Hidden are measured from the receptors. Read as "bottom 55 %" and "top 40 %" of the screen, they would turn into each other between the flat layout (receptors at the top) and the tilted one (receptors at the bottom).

**Offer.** Three cards from the pool, at least one boon and one pact when the pool has both. Never offered: a rest-of-the-run pact already in force, All In once taken, Shield at 3 charges.

**Interaction matrix.**

| A | B | Result |
|---|---|---|
| Shield | Glass | a charge takes what Glass does to a Great or a Good: no 5 life lost, the combo goes on, the hit counts as a plain hit. The safe way to take a big multiplier |
| No Regen | Vampire | Vampire's Marvelous becomes the only judgment that heals: high risk, high payoff |
| Sudden | Overdrive | less reading time twice over; a floor that ends many runs |
| Steady Hands | Glass | Steady Hands wins for its floor: a Great keeps the combo and costs nothing. Glass is back on the next floor |
| Steady Hands | Shield | on that floor no charge goes to a Great, a Good or a Boo; a miss still takes one |
| Breather | route choice | trade a lower target for picking the chart that matches your strengths |
| All In | Second Wind | greed, then a heal to survive it |
| All In | life under 30 | All In costs no life then: a free ×2, offered once per run |

**Meta progression.** Stars: one per floor cleared, three for the boss. Every 10 stars unlocks the next card (fixed order: Clean Sweep, Vampire, Hidden, All In). Beating the boss unlocks the next Ascension, up to 5.

**Representative situations.** Floor 1, life 50, offered Shield / Overdrive / Second Wind: a cautious player takes Shield, a greedy one Overdrive. Floor 4 with No Regen taken on floor 2: life is 38 and only goes down until a card heals it; every boo and miss is permanent. Boss at ×2.18 (Glass, No Regen, Sudden) with two Shield charges: a full chart at R+1 where the first two Greats, Goods, boos or misses cost nothing and every Great or Good after them costs 5 life; clearing it adds the boss's score, multiplied like every floor's.

**Feedback.** A floor map between floors: seven dots, current position, life bar, multiplier, active cards as small neon tiles with their charges. In play, the game's HUD plus shield pips and a multiplier badge. A death shows the floor, the card that hurt most (the last pact taken) and the stars earned.

**Failure.** Death ends the run; stars earned so far are kept.

**Numbers and storage.** Number: run score. Secondary: floors reached, multiplier, cards taken. Best per Ascension, last 4 runs, stars, unlocks, highest Ascension. The run in progress is not saved: closing the app mid-run loses it, and so does leaving the arcade mid-floor. Neither records a run or a death.

**Edge cases.** Library too small for a target level: take the nearest level available and say why on the route screen: nothing at that level in the library, every chart at that level is in a song already played this run, or the only ones left failed to load. A chart that fails to load: replace it with the other route; its song is not offered again in this run, and if both routes fail two other charts are offered. Rate setting: ignored; only Overdrive changes rate.

**Validation.** PASS: players take at least one pact in most runs. PASS: a run lasts 8 to 12 minutes. FAIL: one card is taken in nearly every run (dominant strategy).

**Contract.** Real charts from the library, played as written, real judging, real life rules, each changed only by the cards above. Arcade floors never reach personal levels or song records.

---

## B7. Siege

**Concept.** The notes of a chart become enemies that rush the core from the four sides of the screen, left notes from the left, up notes from the top. Hit each one when it touches the core's ring. Kills give experience; each level-up pauses the song and offers three upgrades.

**Fantasy.** "I'm the turret at the center of the song."

**Loop.** `enemies approach on four sides → hit on arrival → XP → level-up → pick an upgrade → the next wave plays differently`

**Controls.** Lane keys aim at their side. **Space** fires a shockwave (from the Shockwave upgrade). On the level-up screen: ← ↑ → pick one of three upgrades (presses in its first 0.7 s don't pick: they were meant for enemies). **Esc** opens a pause card; Enter, or ↑ once the card has been up 1 s (a pad has no Enter), resumes after the 3-2-1; Esc again stops the song, which is not saved.

**Rules.**
- **Arena.** The core is a neon ring at the center. Each side is a lane: ← left, → right, ↑ top, ↓ bottom. Enemies are the lane's arrow, in its color, traveling straight to the ring along their side's axis.
- **Arrival.** Every enemy takes 1.6 s from the screen edge to the ring and arrives exactly at its note's time.
- **Hit.** Press its side's key as it touches the ring; judged with the game's windows. Great or better destroys it cleanly. Good and Boo destroy it but chip the core: Good −2, Boo −5. Miss: the enemy crashes into the core (−10, as in the game).
- **Holds.** An enemy with a tail: hold the key until the tail reaches the ring.
- **Mines.** Friendly satellites: pressing that side while one touches the ring hurts the core.
- **Core.** The game's life rules (50 of 100 to start, Marvelous and Perfect +1, Great +0.5, miss −10, dropped hold −8, mine −10) except Good and Boo, which chip it as above. Shown as the ring's fill; the ring flashes when the core loses some. Empty: defeat.
- **Score.** Per enemy, the judgment's accuracy weight × 10: Marvelous 1000, Perfect 980, Great 650, Good 250, Boo and miss 0. A hold's tail held to the end adds 1000.
- **Kills by upgrades.** An enemy destroyed by Pierce, Shockwave or Turret counts as a Great: it keeps the combo, gives 1 XP and 650 points (a hold's tail counts as held). It scores less than a Marvelous you hit yourself, so firing Shockwave at notes you could read costs points. The wreck leaves play at once: a press near it goes to the next enemy on that side.
- **XP.** Marvelous 3, Perfect 2, Great 1. Level-up at 30, 70, 120, 180, 250… XP.
- **Level-up.** The song pauses, three upgrades show on ← ↑ →, the player picks one, the game's 3-2-1 resume follows. A level reached once no enemy is left to come offers nothing: the level counts, no upgrade is taken.

**Upgrades.** Starting pool of 5, plus 2 unlocked by rank.

| Upgrade | Effect | Stacks |
|---|---|---|
| Pierce | a Marvelous also destroys the next enemy on that side if it is within 120 ms | 3 (150, 180 ms) |
| Shockwave | 1 charge per 40 combo, up to 2: Space destroys every enemy in the inner quarter of every side (the last 400 ms of the path) | 2 (charge every 30 combo) |
| Plating | +20 core max and heal 20 | 3 |
| Slow Field | enemies visually slow over the last 30 % of their path (timing unchanged: more reading time near the ring). The last 30 % of the path takes 45 % of the travel time (60 % at II). Shockwave's inner quarter is measured on the visible path, so Slow Field also widens its reach in time: 400 → 600 → 800 ms | 2 |
| Overcharge | Marvelous scores double; Good and Boo hurt the core twice as much (−4, −10) | 1 |
| Turret *(rank 2)* | the side with the most misses so far, among the sides that still have enemies coming, defends itself for its next 24 enemies, each shot 200 ms before its time (outside every window, so no press can have judged it first). The card names the side. Offered only when such a side exists | 1 per level-up |
| Leech *(rank 3)* | holds heal 1 per beat held | 2 |

**Interaction matrix.**

| A | B | Result |
|---|---|---|
| Pierce | jacks in the chart | fast repeated notes on one side become one press |
| Shockwave | dense bursts (jumps from two sides) | Space rescues the part of the song you can't read |
| Overcharge | Slow Field | more reading time makes the risk of Overcharge affordable |
| Turret | your weak side | the game names the weakness (most misses) and covers it for a while |
| Leech | hold-heavy charts | chart choice starts to matter |

**Song choice and rank.** An attempt is one song. The intro card offers 3 random songs from the current rank's band (chart levels 3-5 at rank 1, 5-7, 7-9, 9-11, 11+ at rank 5). Clearing a song gives stars (1 cleared, 2 at 90 %+, 3 full combo); every 6 stars raises the rank.

**Representative situations.** First song, rank 1, a level 4 chart: the cross layout reads easily; the first level-up comes a minute in. Rank 3, a level 8 chart with jumps from two sides at once: the first Shockwave saves the song. A chart with long holds after picking Leech twice: the core heals through the hard part.

**Feedback.** Hits burst at the ring in the judgment color; misses explode on the core and shake the camera. XP fills a thin arc around the ring; level-up flashes it white. Upgrade cards are neon tiles with one line each.

**Failure.** Empty core ends the song in defeat; nothing is gained but the attempt is kept in history.

**Numbers and storage.** Number: score per song. Secondary: accuracy, level reached, upgrades taken. Stars, rank, unlocks, best per song, last 4 attempts. Stars, rank and bests are read from the saved attempts. The store keeps the last 500 attempts, plus any older one that holds a chart's best stars or best score, so a record never drops off. A save the browser refuses (storage full or blocked): the results still show, marked not saved.

**Edge cases.** A chart with no notes on a side: that side stays empty. Rate setting: ignored. Pause during a level-up: the choice waits. A level reached while pausing (a turret's kill): Enter goes straight to its choice, and the 3-2-1 comes once, after the pick. Lane presses and Space just before a pause are judged at their own time, before the clock stops. A defeat found while pausing ends the song as any defeat, with the tape-stop. Focus lost while the song loads: it starts paused.

**Validation.** PASS: a player who knows the game reads the cross layout without misses on a level 4 chart within two songs. PASS: choices at level-up are not always the same upgrade. FAIL: Shockwave is pressed whenever charged, regardless of the song (it should be saved for bursts).

**Contract.** Every enemy is a note of a real chart, judged on the audio clock with the offset. An enemy's side always matches its key.

---

## B8. Split

**Concept.** Two orbs at the bottom of four columns: the left hand moves one between the two left columns, the right hand moves the other between the two right columns. Gems and walls fall in time with the music. Be under every gem, never under a wall.

**Fantasy.** "My hands are two players."

**Loop.** `read both halves → place each orb → catch / dodge → the halves ask for different things at the same time`

**Controls.** ← puts the left orb in column 1, ↓ in column 2; ↑ puts the right orb in column 3, → in column 4. An orb stays where it was put. Keyboard or pad.

**Rules.**
- **Position, not taps.** What counts is where an orb is when an object reaches its line. A press counts from its event timestamp; a press the game handles after that instant was already settled moves the orb from the settled instant on.
- **Gem.** Orb in its column on arrival: caught. A move into the gem's column within 50 ms of its arrival is a **sharp catch** (bonus). A press handled late is never sharp: it did not move the orb when it was pressed.
- **Wall.** Orb in its column on arrival: hit, one of 3 lives lost. A long wall hits an orb that enters its column at any point before its end.
- **Always solvable.** In one half, a wall and a gem never share a column at the same time (a long wall covers its whole length) and two walls never overlap. Around every wall the half keeps the **minimum gap**, an eighth note and at least 120 ms of song time: the wall arrives at least that long after the end of the half's previous object, and no gem lands in the wall's column less than that after the wall's end. The gap is measured in ms as well as in beats because the field scrolls in song time, and old gimmick charts fake warps with huge BPMs (`#BPMS:0=120,8=60000,12=120` fits four beats in 4 ms).
- **Generation.** From a library chart: a note in lane c becomes a gem in column c, one gem per half and row (an orb is in one column). From track 4, each row gets at most one wall, with the chance in the table below: in the other column of a gem's half, or, in a half with no note on that row, in the column mirroring the other half's gem. A chart's empty half (under 20 % of its notes) gets that wall twice as often. From track 7, holds become long walls in their own column. A wall that would break a rule above is not drawn, and a hold that can't be a long wall stays a gem at its head. Which note of a later row becomes its half's gem is drawn later, so the gap after a wall is checked against every note of the wall's lane.
- **End.** The song ends with a life left (stars), or 3 lives are lost.

**Progression.** A track is a library chart: a song, a difficulty and a level. A song can hold two charts of one difficulty (an Edit reads as Medium), and the level on the card is always the chart played. Track 1 is a chart of the library's lowest level. Clearing a track opens the next one: a chart of the cleared level + 1, or of the next level up when the library has none at that level. Past the library's highest level, new tracks stay at that level while their numbers keep counting, so the rules that come with the track number arrive in order whatever levels the library holds. A track keeps its chart and its walls (seeded by the track): a retry replays the same rows.

| Tracks | Wall chance per row | Change |
|---|---|---|
| 1-3 | none | gems only: learn to place |
| 4-6 | 30 % | walls on some rows |
| 7-9 | 35 % | long walls (from holds): stay out for their whole length |
| 10+ | 40 % | **Swap**: for about 8 bars at a time, the colors of the halves swap and the left hand's keys move the right orb. Announced over the bar before by the columns' colors crossing over, a rising tone (C E G B, one per beat) and a SWAP banner; the way back by the colors crossing back, a falling tone and SWAP BACK over the Swap's last bar |

**Swap edges.** A gem that lands just after an edge is drawn in its new key's color, but a press before the edge still uses the old mapping, so a player who follows the color early moves the other orb. No orb ever has to move within one beat (and 250 ms) of an edge, on either side. In each half, every move, from the end of one object to the arrival of the next object that needs the other column, lies entirely before that quiet zone or entirely after it. The orbs start in the outer columns, so a first object in an inner column needs a move from the start of the track. The plan is 8 bars as usual from the bar of the first object, then 8 bars swapped, 8 as usual, and so on; each edge goes on a quiet whole beat near its planned place:
- the start on the quiet beat nearest the planned one (the later one on a tie), at least 2 bars after the previous Swap's end (or the first bar), before the last object, and with a quiet end available;
- the end on the quiet beat nearest 8 bars after the start, at most 4 bars away, so a Swap lasts 4 to 12 bars;
- the next Swap is planned 8 bars after this one's end.

Where no quiet start is left, the track has no more Swaps. A dense chart gets fewer Swaps (on the tracked charts about half of the planned ones are played), never one that asks for a move at its edge. The announcement moves with the edge: always the bar before the start, and the last bar before the end.

**Representative situations.** Track 1: gems on the beat, both hands mirror each other. Track 5: a wall on the left while a gem comes on the right, the left hand learns to stay. Track 10: the first Swap; almost everyone loses a life in its first bar and then gets it.

**Feedback.** Orbs glow in their half's colors; a catch sparkles, a sharp catch rings; a wall hit cracks the orb and dims the screen for a moment. Stars add up: 1 when the song ends with a life left, 2 with that and at least 90 % of the gems, 3 with both and no wall hit. Tracks 1-3 have no wall, so 2 stars there are 3.

**Failure.** Three lives; a lost track keeps its best stars.

**Numbers and storage.** Number: stars per track, gems caught. Next track, best per track, last 4 attempts. Saved data is checked on load. An attempt or a best the game could not have produced is dropped, never repaired: stars that don't match the gems and hits, a finished track with no life left, an unfinished one with a life left (leaving a track is not saved), a best of 2 or 3 stars under 90 % of the gems or of 1 star at 90 % or more.

**Edge cases.** A chart with notes only in one half: walls are drawn more often in the empty half so both hands work. Holding two keys of one half: the last one pressed wins. A track that starts while the window is shown but not focused starts paused, as when focus is lost. A chart with BPM gimmicks: the gaps hold in ms. A dense chart may get few Swaps, or none.

**Validation.** PASS: track 5 is cleared by a new player within three attempts. PASS: players say the Swap was surprising and fair. FAIL: losses come from unreadable rows (two objects too close) rather than from the hands' independence.

**Contract.** Generated from real songs and charts on the audio clock. The solvability rules are never broken.

---

## B9. Words

**Concept.** Word cards fall in three slots. Type the translation and press Enter before a card lands. Words you miss come back more often; words you know come back rarely. English to French, French to English, or mixed.

**Fantasy.** "A translator under fire."

**Loop.** `read a card → type → Enter → card shatters (or shakes) → the word's memory updates → faster cards`

**Controls.** The whole keyboard. Text input supports dead keys and composition (AZERTY ^ + e = ê). Enter (on the main keys or the keypad) submits; Tab or ↓ moves to the next card on screen; Esc pauses.

**Rules.**
- **Direction.** Chosen on the intro card: EN→FR, FR→EN, Mixed. A card shows its source language flag, its word and its part of speech. A FR→EN noun card also shows the gender, and "pl." when the noun is plural in French ("lunettes · noun · f. pl.").
- **Matching.** Case does not matter, nor the spaces at the ends, nor how many spaces sit between two words (non-breaking ones included): "l' eau" is "l'eau". Exact accents: **Perfect**. Right letters, wrong or missing accents: **Good** (half points, a correct spelling is shown for a second). English verbs are accepted with or without "to". Every entry has a list of accepted translations. Entries that show the same card (same word, same part of speech, and on FR→EN nouns the same gender) accept each other's answers; an answer never comes from another part of speech: "light" the noun takes "lumière", never "légère".
- **French articles.** A French noun is accepted bare, or with an article that fits the form typed: le or un for a masculine singular, la or une for a feminine singular, l' before a vowel, les or des for a noun plural in French ("les lunettes"). A singular never takes les or des. Each form has its own gender: "le copain", "la copine". Month names take no article ("mai", never "le mai"). Before an h, mute or aspirated, both l' and le / la are accepted ("le homme" passes: a known compromise), and a Good there shows the noun without its article.
- **Wrong submit.** The card shakes, the input clears, the card keeps falling. Enter with no card on screen does nothing.
- **Landing.** A card that lands costs one of 3 lives and shows its answer for 2 s.
- **Speed.** A card takes 12 s to fall at first; every 10 words cleared, falls get 1.1 times faster. One card at a time until word 10, then two (the second comes half a fall after the first), three from word 20 (a third of a fall apart). An empty screen gets its next card 0.7 s later.
- **Memory of words.** Each word has a box 0 to 5 per direction. Right: up one box. Landed or abandoned: back to 0. A card is a due word 70 % of the time (the lowest boxes, the longest unseen first) and a new word from the current tier 30 % of the time.

**Progression.** Three tiers of vocabulary by frequency: the 300 most common words, the next 700, the next 1000. A tier unlocks when 80 % of the previous one is at box 3 or more in at least one direction. The intro card shows tier mastery as a bar.

**Representative situations.** First run, EN→FR, tier 1: "house", "to eat", "always" fall slowly; the player meets the accent rule on "déjà". Mixed direction, word 25: three cards on screen, one French one English, and the player has to switch keyboards in their head. A week later: the words lost last time return first.

**Feedback.** Cards are glass panels with neon edges. While typing, the input glows when what you typed can still become an accepted answer and turns red when it cannot. The glow never gives the gender away: an article of the other gender glows too, and the gender is judged at Enter. A right answer shatters the card into particles; Perfect in cyan, Good in green with the correct spelling. Lives are three shards.

**Failure.** Three lives. The attempt's learning is kept (boxes updated) even when it ends early.

**Numbers and storage.** Number: words cleared. Secondary: accuracy, words moved up, new words met. Per word and direction: box and last seen date. Best and last 4 attempts per direction.

**Edge cases.** A word with the same spelling in both languages ("table"): skipped in mixed mode. A new card never shows a word already on screen, nor a word that answers a card on screen or that a card on screen answers ("woman" never falls next to "femme"); the same holds against the last 4 cards drawn. Two cards with the same answer on screen: Enter clears the lowest, an exact spelling before an accent slip. The vocabulary file fails to load: the tile and the intro card say so and the game can't start; each return to the mosaic tries the file again. Storage refuses a run: its results still show, marked not saved.

**Content.** About 2000 entries: English headword, part of speech, accepted French translations, accepted English translations for the French side, frequency rank. A French noun gives the gender of each form and which forms are plural in French. Epicene forms (élève, prof, ado) are written masculine, and only the masculine article is accepted for them. Written for this repo and checked by a second pass (see Settled questions).

**Validation.** PASS: after 5 runs, words missed in the first run are answered faster. PASS: the accent rule is understood from the Good feedback without explanation. FAIL: the prefix glow makes the game trivial (it would show answers letter by letter: it only says right or wrong so far, never the next letter).

**Contract.** Text input through a real input element (composition events), never by mapping key codes to letters. The prefix glow never reveals a letter, nor a gender.

---

# Edge cases shared by all games

- A game left mid-attempt by the app closing: the attempt is lost, never half-saved (Run included).
- Night effects: lane colors turn grey; every game must still be readable from shape and position alone.
- A pad unplugged mid-attempt: lanes still work from the keyboard; the attempt's source is the one used most.
- Two games never run at once; leaving a game removes everything it added to the stage.

# Unknowns and design risks

- **Run balance.** Card multipliers and the comfort level R are first guesses. Risk: one card dominates. Validation: log the cards taken per run for the first 20 runs.
- **Siege readability at high density.** Four sides at once may be unreadable above level 9. Mitigation in the spec: rank bands; validate before raising them.
- **Vision threshold for unlocks (120 ms).** A guess. Validate on the first attempts and adjust before shipping.
- **Words content quality.** Wrong translations would teach mistakes. Every entry is checked by a second pass before it ships.

# Prototype plan

1. Shell: mosaic, cards, history, storage, lane tones, key label, play-a-chart helper; Reflex moved in. Proves the flow.
2. Each game's smallest playable: one tier, one level or one track, no meta progression. Proves its core rule is fun.
3. Then progression per game.

# Validation of the arcade as a whole

- PASS: from the mosaic, a player starts any game and understands its rule from the intro card alone.
- PASS: each tile's status line changes after one attempt.
- FAIL: two games feel like the same game with different art.

# Implementation contract (all games)

1. Never time a stimulus or a press with timers or processing time: frame timestamps for visual stimuli, the audio clock for anything on a beat, event timestamps for presses.
2. Never write to song records, play counts, the run log or personal levels from the arcade.
3. Never change a game's protocol without a new storage key.
4. Never let a key's direction contradict the side of the screen where its target is, except during Split's announced Swap.
5. Never leave objects on the stage or listeners on the window after leaving a game.
6. Every game ships with tests for its rules and its saved-data checks.

# Settled questions

- **Words vocabulary:** written for this repo. About 2000 frequent entries (English headword, part of speech, accepted French translations with gender for nouns, accepted English translations for the French side, frequency rank), authored by one agent and checked entry by entry by a second, independent one. No outside data, no outside license.
- **"English & French":** both translation directions (EN→FR, FR→EN, mixed), chosen on the intro card. The interface stays in English like the rest of the app.
