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

A global `offsetMs` (real ms) compensates for the audio/input setup and applies to judging and drawing, never to Assist Tick (the music and claps share the same audio output pipe). Because players switch between built-in speakers, wired headphones/DACs and Bluetooth earbuds (AirPods), `AudioOutputTracker` detects the active default audio output (via CoreAudio `SPAudioDataType` in Electron and `MediaDevices` enumeration/`devicechange` events), remembers a separate offset per device in `sm99.device-offsets.v1`, and swaps `offsetMs` + snaps `OutputClock` automatically whenever the output changes. The calibration screen measures it audio-only first — claps on the audio clock, taps on their event timestamps, median after IQR rejection — so display latency never biases the tap test. Once 24 taps land (or via visual check), the claps keep playing while arrows scroll onto receptors using the exact gameplay clock (`songTimeAt - offset`), letting the player confirm sync with their eyes open and nudge ±5 ms before applying.

Community simfiles also disagree with each other on `#OFFSET` and MP3 padding by tens of milliseconds, so a second per-song offset (`sm99.song-offsets.v1`, song ms) shifts judging, drawing and Assist Tick for that song alone. When 40 or more hits are off by 8 ms or more, the results screen suggests adjusting that song's offset instead of drifting the global hardware offset. During solo play, `T` toggles Assist Tick and `Shift+[` / `Shift+]` nudges the song offset live without automatic drift.

`U` on song select opens Sync song, which finds that offset on a loop of about 8 seconds, in three steps.

- Listen: quarter-note claps on the chart's beat grid, on the same `AudioContext` as the music, so Bluetooth and display latency cancel out. The ear gets within 20 to 30 ms this way. Closer than that, the clap and the kick fuse and you cannot tell which one leads, and 22.5 ms is the whole Marvelous window.
- Tap: the player taps the beat they hear, 24 times, through the gameplay input queue. The median of 24 taps spread 15 ms apart is good to about ±4 ms. The screen shows nothing that follows the grid while they tap, not even where each tap landed. The correction is proposed and the player applies it.
- Check: red quarter notes scroll on the gameplay clock at the new offset and are judged like in a song. It confirms the offset and proposes none.

The tap is blind because a player who sees the grid taps partly to it. If a share `w` of their timing comes from the music and the rest from the arrows, a pass reads `w` times the real error, and a constant personal bias `b` ends up in the offset as `b / w`. With `w` near zero the offset keeps moving. The live Auto-sync did that: it moved the arrows every 16 hits and the player followed them. With nothing to look at, `w` is 1 and one pass is enough. When a pass with arrows disagrees with a centered blind pass at the same offset, the song is in sync and the difference comes from the eyes: that is for the global offset. `w` is a model, it was not measured on a player, and the 20 to 30 ms and ±4 ms figures come from published work on hearing and tapping, not from a measurement made here.

The loop is a whole number of measures long and restarts on the scheduling clock, 30 ms early (the lead `play()` starts with), so the next lap begins where the last one ends. The restart can still be one frame late: taps in the first 600 ms of a lap stay out of the pass.

## Rendering: Three.js stage, DOM HUD

Canvas 2D couldn't do bloom, depth or particles at 60 fps. The playfield (extruded instanced arrows, shader holds, instanced hit bursts, compacted GPU points with sub-range buffer uploads) and a beat-synced background run in WebGL with a 4x MSAA HalfFloat `EffectComposer` and `UnrealBloomPass`. "Highway" mode is a camera setting, and Classic 2D view offers both Upscroll and Downscroll.

Text (judgment, combo, score, menus) is DOM over the canvas: crisp at any DPI, animated with WAAPI on transform and opacity. One WebGL context lives for the whole session; screens never create their own.

Dark theme on purpose: additive neon bloom only reads on a dark background.

The skyline uses a single sRGB texture shared by the menus, gameplay and results. The shader works in linear color. Rail lights move on the beat, while the buildings brighten with combo energy. The note lanes stay darker in play. Reduced motion keeps the harbor still, Focus uses a plain gradient, and Night skips the background pass entirely.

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
