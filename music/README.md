# Astra music workshop

The instrumental scores, performances and Hard 11 keyboard charts for [Astra Originals](../public/songs/Astra%20Originals/). Each arrangement is a Python program. You can edit a phrase, render the instruments and play the result in StepMania99. The game and its web build use the finished pack directly.

For a new session, start with the [workshop guide](WORKSHOP.md). It records what the player approved, which parts to edit and how to compare and release a mix.

## Rebuild the charts

Run these commands from the repository root. Chart generation works offline with standard Python 3.12+ and requires no audio tools or sound banks.

```sh
python3 music/render.py all --chart-only
python3 music/test_render.py
```

Each arrangement gets a `song.sm` in `music/out/<song>/`. Use `--output <directory>` to change the parent folder. Running the command again replaces the generated chart and leaves any existing audio alone. The tests regenerate every chart in a temporary directory and compare the files with the published pack.

## Render music

Start with the fully synthesized short track. Install [uv](https://docs.astral.sh/uv/), FFmpeg with libvorbis, Node.js and `rsvg-convert` from librsvg. The Python dependencies are declared in [render.py](render.py). You can also use an environment with NumPy, SciPy and SoundFile and run the script with Python.

```sh
uv run music/render.py slipstream
```

A full render writes `song.sm`, `music.ogg` and `jacket.png`. The jacket ridges come from the amplitude of that particular recording. Add `--master` to keep the uncompressed stereo WAV. Intermediate stems and native builds live in a temporary directory. Allow several GB of free space for a long track.

The other arrangements need locally installed Apple sound libraries. See [instruments](#instruments) below. With those installed, try the two arrangements on the same chart.

```sh
uv run music/render.py night-crossing-v1
uv run music/render.py night-crossing --master
```

For a local playtest, copy the three game files into a new song folder under `public/songs/<local pack>/`, then run `npm run scan-songs` and reload the game. Keep experiments outside `Astra Originals` so they stay out of its public ZIP.

## Find the parts

| Song argument | Instrumental score | Keyboard chart |
| --- | --- | --- |
| `night-crossing-v1` (archive) | [Harmony and themes](night-crossing/piece.py), [piano](night-crossing/keys.py), [solo voice](night-crossing/vocals/score.py), [drums](night-crossing/drums/drumkit.py) | [Hard 11](night-crossing/steps.py) |
| `night-crossing` (V2) | [Piano](night-crossing-v2/keys.py), [vocal harmonies](night-crossing-v2/vocals/harmony.py), [chamber strings](night-crossing-v2/strings/strings.py), [synth performance](night-crossing-v2/performance.py) | Same notes and offset as the original |
| `what-remains` | [V2 harmony and melody](what-remains/strings/scoremap.py), [piano](what-remains/acoustic/part.py), [choir](what-remains/choir.py), [synth performance](what-remains/performance.py) | [Hard 11](what-remains/steps.py) |
| `sunshower` | [Resonance Mix themes](sunshower/themes.py), [piano and cello interlude](sunshower/solo_score.py), [arrangement](sunshower/project/sun/song.py) | [Hard 11](sunshower/steps.py) |
| `pocket-change` | [Live Mix instrumental parts](pocket-change/arrangement.py) | [Hard 11](pocket-change/render.py) |
| `slipstream` | [Synthesis and arrangement](slipstream/song.py) | [Hard 11](slipstream/render.py) |

The launcher copies the score to a clean working directory. For *Night Crossing V2* it starts with `night-crossing/` and replaces only the files present in `night-crossing-v2/`. The pack ships V2. The original arrangement remains available as `night-crossing-v1`. Both editions have the same title, timing, solo voice score and step chart. The explicit `night-crossing-v2` command also works and writes to its own folder. `all` renders the five [release entries and one archive entry](render.py) once each.

### Follow a phrase through the renderer

*Night Crossing* opens with F–E–D–A. Look for MIDI pitches `65, 64, 62, 69` in [piece.py](night-crossing/piece.py). The four attacks fall on sixteenths 0, 5, 7 and 10. The [chart](night-crossing/steps.py) answers with K, D, S, L and holds the last note. The refrain passes between instruments, with one recurring hand pattern for the player.

The parts specify musical intent separately from performance. A piano note carries velocity, pedal and timing. A bowed line can tie across a bar. In both V2 arrangements, [instrument.py](engine/instrument.py) sends pitch, amplitude and filter curves to [reeds.cpp](engine/reeds.cpp). Connected notes retain oscillator phase and filter state. The mixer combines the parts and their room responses before mastering and Vorbis encoding.

Charts are authored alongside those parts using the shared [score writer](../skills/stepmania-stepper/scripts/score.py). Its digits 1–4 correspond to S D K L, letters are two-key chords and a dash leaves space. The song scripts check the chart against selected musical events. [Night Crossing V2's audio tests](night-crossing-v2/tests.py) also measure the transitions into bars 80, 176 and 216 and check the decoded mix for timing shifts.

## Instruments

- **Slipstream** synthesizes every sound locally.
- **Pocket Change** also requires `ffprobe`. All four sampled titles use Logic Pro and GarageBand instruments and Apple impulse responses at their standard macOS locations under `/Library/Application Support` and `/Library/Audio/Impulse Responses/Apple`. The arrangements read specific files, including the SoCal kit, strings and solo instruments. *Night Crossing* and *What Remains* use sustained vowels from Logic Alchemy. The Apple libraries must be installed separately.
- **Night Crossing**, **What Remains** and **Sunshower** use [Salamander Grand Piano](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The renderer downloads the FreePats SFZ+FLAC v3+20200602 archive with curl, verifies its SHA-256 and retunes, resamples and layers the piano recordings.
- **Night Crossing V2** and **What Remains** use `clang++` from Apple's command line tools and additional strings from [VS Chamber Orchestra Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) by Sam Gossner and Simon Dalzell, edited by Elan Hickler, [CC0](https://creativecommons.org/publicdomain/zero/1.0/). The loader fetches the selected takes at a fixed revision and checks their Git blob hashes.

The two downloaded libraries use about 1 GB together in `~/.cache/stepmania99/`. Set `--cache <directory>` to choose another location. The repository contains the scores, code and sample metadata. Sound banks, individual takes and impulse responses stay on the rendering machine. Keep the [instrument credits](../public/songs/Astra%20Originals/README.md#credits) with exported mixes.

## Verify all recordings

On a machine with the full instrument set, the optional audio test compares the decoded stereo samples of all five pack tracks. This avoids differences in Ogg container serial numbers. Different toolchains or library revisions can change the rendered samples.

```sh
uv run music/render.py all
ASTRA_RENDER_DIR=music/out python3 music/test_render.py
```
