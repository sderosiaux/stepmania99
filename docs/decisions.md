# Decisions

Why the game is built the way it is. The code shows what; this file keeps the reasons and the options we turned down.

## Clock: the audio output, mapped onto performance.now()

Song time is read from `AudioContext.getOutputTimestamp()`, which pairs the sample leaving the speakers with a `performance.now()` value. We keep `ctx = perf + k`, low-pass `k` with a display-rate-independent 400 ms time constant (ignoring duplicate reads within the same OS audio render quantum), snap immediately as soon as a real hardware timestamp replaces the cold-resume `currentTime - latency` fallback, and snap when it jumps > 25 ms (device change, resume). A running context keeps its converged `k` across songs. The music, the assist clap and the announcer cues are all started on that one context timeline.

What it replaced: `currentTime` read directly (quantized to render quanta, ahead of the speakers by the output latency), plus a `setTimeout` that started the music after the countdown and switched the game from the performance clock to the audio clock. That switch was hidden by a default offset of -180 ms.

Measured in headless Chrome: song time moves by exactly the frame delta (error under 0.004 ms per frame) and never goes backwards.

## Judging: event timestamps, not frames

Each key event is judged at its own `KeyboardEvent.timeStamp` (or validated `Gamepad.timestamp`), mapped through the clock above. Connected gamepads are polled on a 2 ms sub-frame timer (500 Hz) so two arrows stepped within one 16.7 ms video frame never overwrite each other's shared `Gamepad.timestamp`, and optional ITG-style release debounce (`0–40 ms`) absorbs dance-pad contact bounce with zero press latency. Frame rate has no effect on a judgment. Misses are declared 25 ms late on a per-lane clock, so pressing one lane never strips the 25 ms input grace from the other three lanes. Re-pressing a temporarily released active hold re-grips the hold without early-Booing a tap past its tail, and an optional Tight (`noBoo`) window drops the 135–180 ms Way-Off trap for dense streams.

This replaces the planned 240 Hz fixed-step loop. A fixed step would quantize inputs that already carry exact timestamps.

An in-page bot sending key events at computed times got 165/165 Marvelous with a mean offset of +0.39 ms, the same as its own timer lateness.

## Rules: StepMania J4 windows, DDR freeze semantics

- Tap windows: 22.5 / 45 / 90 / 135 / 180 ms. Great or better keeps the combo.
- Freezes: a release is forgiven for 250 ms if you press again. Rolls must be re-tapped every 500 ms. Each freeze is also judged OK or NG and counts toward the score, the combo and the AAA/AAAA conditions.
- Mines explode when pressed within 90 ms or held while they pass.
- `#OFFSET` puts beat 0 at `-OFFSET` seconds. A STOP freezes after the notes on its beat, a DELAY before them. The old parser had both of these wrong.

## Global hardware offset and per-song chart offset

A global `offsetMs` (real ms) compensates for the audio/input setup and applies to judging and drawing, never to Assist Tick (the music and claps share the same audio output pipe). Because players switch between built-in speakers, wired headphones/DACs and Bluetooth earbuds (AirPods), `AudioOutputTracker` detects the active default audio output (via CoreAudio `SPAudioDataType` in Electron and `MediaDevices` enumeration/`devicechange` events), remembers a separate offset per device in `sm99.device-offsets.v1`, and swaps `offsetMs` + snaps `OutputClock` automatically whenever the output changes. The calibration screen measures it audio-only first — claps on the audio clock, taps on their event timestamps, median after IQR rejection — so display latency never biases the tap test. The visual check that follows moves the arrows and leaves the offset alone. It used to move both: a player who lined the arrows up with the claps put the delay of the screen into the judge.

Community simfiles also disagree with each other on `#OFFSET` and MP3 padding by tens of milliseconds, so a second per-song offset (`sm99.song-offsets.v1`, song ms) shifts judging, drawing and Assist Tick for that song alone. During solo play, `T` toggles Assist Tick and `Shift+[` / `Shift+]` nudges the song offset live without automatic drift.

`U` on song select opens Sync song, which finds that offset on a loop of about 8 seconds, in three steps.

- Listen: quarter-note claps on the chart's beat grid, on the same `AudioContext` as the music, so Bluetooth and display latency cancel out. The ear gets within 20 to 30 ms this way. Closer than that, the clap and the kick fuse and you cannot tell which one leads, and 22.5 ms is the whole Marvelous window.
- Tap: the player taps the beat they hear, 24 times, through the gameplay input queue. The median of 24 taps spread 15 ms apart is good to about ±4 ms. The screen shows nothing that follows the grid while they tap, not even where each tap landed. The correction is proposed and the player applies it.
- Check: red quarter notes scroll on the gameplay clock at the new offset and are judged like in a song. It confirms the offset and proposes none.

The tap is blind because a player who sees the grid taps partly to it. If a share `w` of their timing comes from the music and the rest from the arrows, a pass reads `w` times the real error, and a constant personal bias `b` ends up in the offset as `b / w`. With `w` near zero the offset keeps moving. The live Auto-sync did that: it moved the arrows every 16 hits and the player followed them. With nothing to look at, `w` is 1 and one pass is enough. When a pass with arrows disagrees with a centered blind pass at the same offset, the song is in sync and the difference comes from the eyes: that is for the judge, not for the song. `w` was a model until we measured it on one player, at 0.09 ("The judge goes to the player", below). The 20 to 30 ms and ±4 ms figures come from published work on hearing and tapping, not from a measurement made here.

The loop is a whole number of measures long and restarts on the scheduling clock, 30 ms early (the lead `play()` starts with), so the next lap begins where the last one ends. The restart can still be one frame late: taps in the first 600 ms of a lap stay out of the pass.

## In sync with its own audio

Charts are off their music all by themselves. In a library of 877 songs, 606 gave a steady reading, and their sound comes from 36 ms before the arrows to 15 ms after them (10th to 90th percentile). For nearly one in four that is further than the Marvelous window. A player who goes by ear is judged early or late for it, differently on each song, and no global offset can follow.

So the game listens (`core/sync-reading.ts`). It lays the arrows of a chart over one another and looks for the place where the sound jumps. It knows within a millisecond, or it says nothing: 457 songs out of the 877 get the ✓. Three things say it is right. Charts generated along with their music read 0 ± 1 ms. Packs timed for In The Groove read +9, a bias that community knows well. And the eighth notes, left out of the reading, agree with it on 429 songs out of 434.

A song is played with the player's offset if they gave one, else with the measured one, else with what its file calls for. That last rule is for MP3s. StepMania plays the silence an encoder puts before the music, and at a constant bit rate an empty first frame as well. Chrome skips both, and 78 files of that library ran 25 to 51 ms ahead of their charts. We did not put the silence back into the audio: charts written with recent tools do not count it, and nine songs of ours that were in sync would have moved by 51 ms. The sound decides, and the rule serves only when it is too blurred to tell.

A song whose tempo is slightly off drifts, and one offset cannot fix that. It is left as it is, without the mark. This is not the live Auto-sync coming back: that one followed the player, this one reads the file.

## Arrows drawn ahead of the screen

A frame is seen 16 to 43 ms after it is drawn, and the delay changes from one run to the next. Arrows were that late on the music. They are now drawn for the moment they will be seen. The delay is read from the player's own presses (`render/display-delay.ts`), and the visual check in Calibrate adds what their eyes call for.

The answer to a press cannot be drawn ahead. An arrow would cross its receptor and already be past it when the hit takes it away, and a hit must not look like a miss. So it waits on the receptor for those two or three frames. Hit early or on time, it disappears there. Hit late, it has left by what it is late.

Against the delay itself, a `desynchronized` canvas is refused on macOS. Chrome's queue of frames can stay one or two frames longer after a hitch, and starting frames one at a time keeps it short (`electron/main.ts`). All these figures were read in a hidden window. The hit log records what they are in real play.

The arcade games with a field of their own keep drawing it as they did: their histories are compared on the same picture.

## Every hit is kept

The results screen knew every hit of a run, then forgot them. They go to a small database on the machine, with what they were measured against: offsets, audio output, delay of the screen, lead of the arrows (`ui/hit-log.ts`). It is there for what one run cannot tell: how spread a player's hits usually are, and where they usually land.

## The judge goes to the player

A player hits a little early or late, always by about as much. The results screen used to offer to move the song's offset for it. That takes the arrows along with the judge. Whoever goes by the arrows follows them, and lands just as early as before.

We asked one player which it was, in a blind test: 484 arrows, with the music secretly moved by up to 40 ms against them. The hits moved by 9 % of what the music did, give or take 13. With no music at all they landed in the same place, 11 ms before the arrow.

So the screen offers to move the judge and nothing else (`judgeMs`). What the player sees and hears stays as it was, which leaves nothing to follow, and the offer is right whether they go by the music or by the arrows. It comes past 20 ms only. That far off it is a screen, a keyboard or a headset, and no practice undoes it. Closer, it is a habit. On the hits of that test the judge would have turned 76 % of Marvelous into 87, and the player said no: they want to lose the habit, and a judge that follows it would keep it. The center is the median of the last five runs on the same output, three at least. One song that is off does not move it, and it goes back on the arrows once the hits do.

The same test settled Sync song. Moving a click until it fell on the beat, by ear alone, the player was within 3 ms of what the game reads in the file, on average over six songs. Tapping, they were on time on a bare clap and 18 ms late on music, on each of the six (13 to 25). Calibration plays claps, so Sync song counted the hand as an error of the song, in every song. A pass on a ✓ song now measures the hand, and it comes off the others.

Hand and eyes then pull 29 ms apart, so we tried the music 30 and 60 ms sooner against the arrows, 18 passages in all. It made nobody clearly steadier, and the arrows stay on the beat of the file. Asked to use the music as much as the arrows, the player lost 9 points of Marvelous.

## Hidden practice: help that goes away in steps

The player of the blind test felt stuck, and the records agreed: in two months the share of Marvelous had not moved, while big mistakes went down by a third each month. They put it down to watching the arrows instead of feeling the beat, and the test said the same. When an arrow shows the exact moment to press, there is nothing to learn to do without it.

So Hidden takes the arrows away a little at a time (`core/blind.ts`): 50 ms more for 16 arrows in a row at Perfect or better, 50 ms back for three slips within 16, and nothing in between. The first rule came from a model of that player, and the model was too kind. On a whole song they missed one arrow in ten, twice what it expected, and the rule kept them on the first step. This one was chosen by replaying those 2430 arrows. It settles where one arrow in ten gets away, and moves every 4 seconds or so.

An arrow stays in sight for 150 ms at least. That is counted from the edge of the screen: the flat field goes on past it, and counting from its far end left a third of the time promised.

The place where arrows vanish glides to its new value more slowly than they travel, or one already gone would come back to sight. The time without arrows takes the place of the score, as in the hold drill.

Whether it makes anyone steadier with the arrows in sight, we do not know yet. The hit log keeps these runs apart, with how long the arrows were gone, to compare ordinary runs from before and after.

## Progress: one number, level by level

A player who wants an AAAA asks what to work on. The answer is how far from the arrow their hits land, early or late alike: the root mean square of the hits. At 6.5 ms, a song of 1000 arrows comes out all Marvelous more than one time in two. At 12 ms it never does.

The number was σ at first, the spread alone. Someone who always hits 11 ms early can have a small σ and no chance of an AAAA, and the page would have told them they were there. For centered hits the two are the same.

It also reaches back before the hit log. A record kept two scores, and the last run of each chart the marks of what went wrong. When both come from the same run, a single count of Marvelous, Perfect and Great adds up. That was so for 107 of the 114 records of the player of the blind test. Each judgment then stands for where such hits land, measured on 5,900 real ones. Tried on 18 passages where the truth is known, it was 0.6 ms off on average. σ cannot be told that way: 10 ms early with a spread of 17 gives the same counts as centered with a spread of 20.

These older songs are written down the first time the page opens, as playing one of them again wipes the marks of its old run. They are on the curve, but they pass no step. Part of what they show is not the player's doing, as songs were not in sync with their audio before version 1.5.0.

Hits land farther off on harder levels, so there is one curve per group of levels. A single one would go down on any day of easy songs. For the same reason the steps start low. On an easy chart there is nothing to read, and what is left is the beat. Hard songs alone had not helped: on levels 10 and 11 that player was 33 ms off in November, and 33 in December.

From the second step on, the distance to hold comes from the length of the songs at that level: at 9 ms, 130 arrows make an AAAA one time in five. The first step is a place to start from. It also wants 64 beats held in silence on Tempo's Slow, because a player who leans on the arrows can land close to them and still have no beat of their own. We do not know how close anyone can get by training. The last steps are a goal, not a forecast.

It has to be held three days in a row, as one good evening proves little. A day counts for the median of its songs, and only once it is over. Counted as it went, the first song of the third day opened the next step, and the second one closed it again. Once passed, a step is saved. It must not be lost with a pack that was removed, or in another time zone.

Only whole songs count, at their own speed. Hidden and the hold drill are exercises, and the curve is there to tell what they do to ordinary play.

The page picks the songs, because hardly anyone knows the easy charts of their own library. The one to learn by heart stays the same until the player asks for another. The new song beside it changes each time, as how close one lands on a song known by heart says little of the next. A step whose levels have no song to play gives way to the next one that has some. With only the songs that come with the game, that is the last one.

## Rendering: Three.js stage, DOM HUD

Canvas 2D couldn't do bloom, depth or particles at 60 fps. The playfield (extruded instanced arrows, shader holds, instanced hit bursts, compacted GPU points with sub-range buffer uploads) and a beat-synced background run in WebGL with a 4x MSAA HalfFloat `EffectComposer` and `UnrealBloomPass`. "Highway" mode is a camera setting, and Classic 2D view offers both Upscroll and Downscroll.

Text (judgment, combo, score, menus) is DOM over the canvas: crisp at any DPI, animated with WAAPI on transform and opacity. One WebGL context lives for the whole session; screens never create their own.

Dark theme on purpose: additive neon bloom only reads on a dark background.

The skyline uses a single sRGB texture shared by the menus, gameplay and results. The shader works in linear color. The lights on the rail follow the music, and the buildings brighten with combo energy. The note lanes stay darker in play. Reduced motion keeps the harbor still, Focus uses a plain gradient, and Night skips the background pass entirely.

## Feel: a hit is read on the lanes, a run is felt around them

A hit puts two things on the lanes. Its receptor lights up, brighter when the press was exact, inside one ring that stays in the column. It is the same at any combo and any scroll speed.

We tried a lot more: two rings, sparks, the arrow breaking into pieces, all of it growing with the combo and the scroll speed. It was tuned at C500, early in a combo. At C750 with 400 behind you, the same quarter note got 3.5 times the energy and one of its rings was wider than the field. In that situation 24 % of the receptors' row was burnt white, against 14 % before any of it and 6 % now. The better you played, the less you could see. So nothing a hit puts on the lanes may grow with the run.

A hit also has to look like a hit. The pieces of the arrow kept its color and most of its speed, so they carried on past the receptor, which is what a miss looks like: after a good hit, the player thought they had missed. Nothing a hit sets off goes that way any more.

Nothing the player times against moves. The camera was on springs for a day, the receptors bounced on a press, and speed opened the Highway's lens. It looked safe on paper, since the camera moved the whole field at once and a note kept its distance to its receptor. But you aim at a place on the screen, and on a mine or a lost combo that place jumped by about 50 px, against 15 before. The camera is now placed when the window changes size, and left alone: a shock shakes the city. The precision bar stays put too, where it used to hop by 2 px with each FAST or SLOW above it. `tests/unit/render/landmarks.test.ts` sends every event through the real stage and expects the receptors, the lanes and the notes on the same pixels.

What a long combo earns is behind the lanes. The line of light on the rail is the music, and on each half beat it leaves an echo that rises over the water and the city. The combo decides how many there are: 9 at 100, 16 at 400, 24 at 1,600. They hide the city little by little, and fall when the combo does. Each 100 sends a crest of gold up through them. Low notes are at the edges of the screen, high ones next to the lanes, so what moves most is farthest from the eyes. Before that there was a neon dancer beside the lanes, playing the chart with you. A figure that moves gets looked at, however good it is. An abstract shape made of the song can be felt without looking.

None of it reaches the game. `tests/unit/core/effects-neutral.test.ts` plays one chart with everything on, then again in Focus, and expects the same judgments, score and life.

There is one score, and nothing to fire. We had a second score that the combo multiplied, and a gauge on Space that doubled it for a few bars. Space was a fifth key in a game of four arrows, and something to decide while reading the chart. Without it, the second score only mixed what the score and the combo already say.

The music follows the run through how much of the recording gets through, since a song comes without stems: lows and air open with the combo, the top closes near death, a lost combo dulls it for a moment. Only filters are allowed there. A compressor looks ahead, and Chrome's would put the music 6 ms behind the chart. Measured on an `OfflineAudioContext`, the chain is identical to the input sample for sample at rest, and moves a drum hit by 0.3 ms at worst during play. The line on the rail listens on a branch of its own, late by what the output is late, so it moves with what you hear on a Bluetooth headset too.

## Still possible: how long a player holds

A score says how a run went once it is over. During the run, someone who works on precision asks what they can still get, and how long they can keep this up. The grades already answer both. AAAA is only Marvelous and AAA is Perfect or better, so the best grade still possible drops at the first Perfect, then at the first Great, and the place in the song where it drops is how long the player held. One idea covers both questions, in words the player knows.

The farthest hold of each grade is kept per chart (`sm99.held.v1`), under the rule of the records: alone, at normal speed, no autoplay. Runs left or restarted count too. Working on a hold means starting over at the first slip, and a best kept only for finished songs would miss most of that work.

It sits in the right column, off the lanes, and asks for nothing. Passing a best sends the same crest up the skyline as a 100 combo.

## Hold drill: back to the passage that got away

Someone who starts a song over at each slip practices its first ten seconds. The drill goes back to a checkpoint, so the tries go where the arrows get away.

The checkpoints had to follow the player. At one slip every 63 arrows, the best of the player this was made for on a 12, a whole song takes about five minutes and 35 tries, six of them at the hardest place. At one slip every 12 arrows, a fixed passage of 4 bars would take more than fifty. So a passage held at the first try makes the next one twice as long, 8 bars at most, and three slips halve it, down to half a bar. These figures come from playing the rules against real charts with random slips.

Going back gives back what the run had at the checkpoint, combo and judgments included. The first version started each try from zero, and losing a combo of 200 to one slip read as losing the whole run. What adds up now is one clean take of the song, and a slip costs its passage and no more. The time held on the right still starts from zero: it is how long the player really went without a slip.

The checkpoint is a mark on the song meter. It was a gold line across the lanes at first, scrolling with the arrows, and it broke the player's focus each time it went by: only arrows belong there.

It stops dead. A first version kept the music going and looped it on the bar line, and we dropped it before it reached the game: what helps at that moment is to read by how much the press was off. The field stands still at the time of the press, so the arrow is as far from its receptor as the press was from the beat. The music starts again while the field runs back, which leaves 1.7 s between a slip and the next arrow.

Two things are saved, per chart and grade (`sm99.drill.v1`), at normal speed only: the longest hold, and how often an arrow got away in the last drill of the whole song, to compare the next one with. Records, play counts and personal levels never see a drill.

## Simfiles: .sm and .ssc only

The custom `.stp` format was dropped; nothing loaded it. `.ssc` is preferred when a folder has both, because it carries per-chart timing and delays.

## Multiplayer: the server owns the attack rule

One arrow per 15 combo, enforced by the server with a per-player milestone that resets when the combo breaks. Before this, the client attacked every 10 combo while the server wanted 50 and subtracted it, so no attack ever arrived. The client now sends its combo right before an attack, so the server judges the current value. `ATTACK_CONFIG.comboThreshold` and `ATTACK_COMBO_STEP` are pinned together by a test.

## Sound and announcer

`scripts/generate-sfx.mjs` masters the cues into `public/sfx/` and writes the manifest. `scripts/sound-design.mjs` synthesizes the UI, transition and gameplay sounds at 44.1 kHz. The title and menu share a 120 BPM pulse. Starting a chart gets a much shorter flourish so the first notes have died back when Ready lands. The calibration clap and the menu loop are independent of these cues.

The English announcer uses Gemini TTS. We keep the dry voice centered, with a quiet detuned double and short stereo reflections. Each combo threshold alternates two performances across runs. One ElevenLabs crowd recording underlies the title, 500 combo and clear fanfare. All processing runs offline. The runtime only needs the bundled MP3s and the manifest.

The manifest records the reverb tail separately so the music can come back when the last word ends. Combo calls dip the song less than an outro, and muted speech leaves music alone. A new line fades the previous one out, for example when the final arrow also earns a combo. The welcome runs on the audio clock, survives scrolling into a preview and yields to gameplay.

The title preloads just the theme, sting, welcome and select cue. Browsers can decode the tracks while the audio context is suspended. In that case Play music, a lane key or Enter resumes the context on a user gesture. Enter keeps any running loop and adds the welcome once. Shared chart links still skip the announcement.

The wheel keeps the previous track and its beat until the next preview has decoded. Moving the cursor cancels the pending handover immediately, including during the preview delay. A failed preview returns to the menu music. A chart marked `#MUSIC:virtual` is an intentional silent drill. A failed download during play is labeled separately.

## Still true from the first version

TypeScript strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. No UI framework: the screens are small and the hot path is WebGL.

## My level: a second scale, learned from where runs break

The chart's own level stays as written. A personal level sits next to it, on the same scale, and says how hard the chart is for this player.

The reason is in the play history. On 42 logged runs, the original level ranks charts by break rate (good, boo, miss) with a Spearman correlation of 0.56: community packs don't share a scale, and a level can't know which patterns a given player handles. The personal level reaches 0.78 on the same runs, each chart rated by a model that never saw it.

A chart is cut into windows of about 64 notes, each described by seven numbers: speed, jacks, jumps, hands, holds that pin the other finger of the hand, stamina, rhythm changes. Lanes 0-1 are one hand and 2-3 the other, as on S D K L. A run logs its breaks per window, and a logistic regression learns the break rate from the seven numbers, so the weights are the player's own. A chart's risk is the predicted rate over its hardest quarter of windows: a long easy chart with one wall should rate as the wall. Risks are then ranked across the library and read on the distribution of the original levels. A 12 keeps its usual weight, and a player who gets better at everything sees no drift, because only the relative cost of patterns moves a chart.

We turned down a fixed formula in the style of Etterna's MSD: it is not personal and its weights would be guesses. Regressing each chart's best score was the other candidate, with 38 points to fit 7 weights where windows give about 800.

There is no personal level below 10 usable runs and 150 breaks. Autoplay, practice, battles, other rates and No hands are not logged: a No hands run played jumps where the windows describe hands. No mines runs are logged, since mines are not among the seven numbers and a mine hit is not a break. A failed run counts the windows before the one it died in. A feature can change (bump `PATTERNS_VERSION`) without losing the run log, which stores breaks per window and no features; changing the window size would lose it.

## Reflex drill: a reaction time, not a rhythm

Q on song select (or `?reflex`) opens a drill: one arrow at a time pops up after a random wait, and the player presses its direction. A song lets every note be anticipated, so it can't say how fast someone sees and answers. The drill can: the wait is 600 ms plus an exponential draw (mean 900 ms, capped at 3.5 s), so having waited a while makes the arrow no more likely to come now.

Each arrow shows anywhere in its own column of a 2:1 box, columns in lane order (← ↓ ↑ →). The first version put arrows anywhere on screen: an ↑ low on the screen or a ↓ high up got pressed the wrong way, so the test measured that confusion more than reaction. The box keeps its shape in any window, so the eye travels the same distances in a wide one.

Each run opens with 4 warm-up arrows, one per direction, announced on screen and never saved. The first two runs played were each about 45 ms slower over their first half than their second: without a warm-up, the opening arrows measure getting into the task, not the reaction.

A run's number is the median over all 24 counted arrows, with a wrong arrow or a miss counted as infinitely slow. The median of right answers alone would reward guessing; a mean lets one daydream outweigh twenty good reactions. A press under 100 ms after the arrow is a guess and counts as a false start.

The arrow counts as shown from the rAF timestamp of the frame that draws it, the press at its event timestamp. The difference also holds the display pipeline and the input latency, a few tens of ms that stay the same on one screen and controller. So runs are compared with earlier runs on the same input (keyboard or pad, kept with each run), never with outside reaction-time figures.

The protocol is fixed on purpose: runs are kept to compare days and times of day. Changing it (arrow count, warm-up, wait law, placement) means a new storage key, not two tests mixed in one history: columns went from `sm99.reflex.v1` to `v2`, the warm-up to `v3`.

## Arcade: eight games beside the game, never inside its records

The arcade (design in `docs/arcade/GAME_SPEC.md`) lives in `src/arcade/`, one folder per game, behind a shell that gives each open game a layer and the stage. A game draws its own frames while it is open and the menu backdrop stops: each one times something (a stimulus frame, a tap on the audio clock), and a second loop drawing the stage would make that timing depend on which loop ran first.

Arcade charts go through `playChart`, not through song select's flow, because that flow records scores, plays and personal levels. A generated stream, a 40-second section with cards, or a chart played at Overdrive's 1.1x is not the chart as written, and one such run would move a personal level fitted on real runs. The player's rate setting does not apply there either; only a game can ask for a rate.

Every option the arcade added to GameController, the score reducer, the judge and the playfield is optional, and its absence leaves normal play exactly as it was. Tests check both sides.

A game's saved data is its protocol: rules and numbers change, the storage key changes. Saves never throw: a refused write returns false and the game says "Not saved", because a save runs inside a frame loop and an exception there would freeze the screen.

Hotkeys stay bound to physical keys (`KeyboardEvent.code`), so the hands do the same thing on any layout. Labels on screen read the layout (Keyboard Map API in Chromium, US names elsewhere), so a player on AZERTY sees A on the arcade's key.
